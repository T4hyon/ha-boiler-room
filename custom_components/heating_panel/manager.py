"""Holds layout (or project), bindings and options; notifies open panels on changes.

Two ways to store what the panel shows, in the folder of the configured layout file
(default /config/heating_panel/):

- a project: panel.json (tabs, home tab, navigation settings, header, slot labels) plus
  one file per drawing, drawings/<id>.json.
- a plain layout: the layout file alone, shown as one tab. Used while panel.json is absent,
  or when panel.json is the demo project ("demo": true) installed on first start.
"""
from __future__ import annotations

import asyncio
import json
import logging
import re
import shutil
import time
from hashlib import sha256
from pathlib import Path
from stat import S_IMODE
from tempfile import NamedTemporaryFile, mkdtemp
from typing import Any

from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import entity_registry
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.storage import Store

from .const import (
    CONF_LAYOUT_FILE,
    CONF_PRESSURE_UNIT,
    CONF_READ_ONLY,
    CONF_TEMP_UNIT,
    CONF_TITLE,
    DEFAULT_LAYOUT_FILE,
    DEFAULT_SETTINGS,
    DEFAULT_TITLE,
    SIGNAL_UPDATED,
    STORAGE_KEY,
    STORAGE_VERSION,
)
from .sim import HeatingSim
from .transfer import (
    BINDINGS_FORMAT,
    PROJECT_FORMAT,
    SAFE_ID,
    ProjectError,
    catalog,
    check_project,
    export_project,
    plan_import,
    validate_bundle,
    validate_drawing,
)

_LOGGER = logging.getLogger(__name__)
HERE = Path(__file__).parent
PROJECT_FILE = "panel.json"
DRAWINGS_DIR = "drawings"
BACKUP_DIR = ".backup"
BACKUPS_KEPT = 10
BACKUP_NAME = re.compile(r"\d{8}-\d{6}-\w+")


def _json_error(name: str, err: json.JSONDecodeError) -> str:
    return f"{name} is not valid JSON: {err.msg} (line {err.lineno}, column {err.colno})."


def _write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    _replace_bytes(path, (json.dumps(data, indent=2, ensure_ascii=False) + "\n").encode())


def _replace_bytes(path: Path, data: bytes) -> None:
    tmp = NamedTemporaryFile(dir=path.parent, delete=False)
    staging = Path(tmp.name)
    try:
        with tmp:
            tmp.write(data)
        staging.chmod(S_IMODE(path.stat().st_mode) if path.exists() else 0o644)
        staging.replace(path)
    finally:
        staging.unlink(missing_ok=True)


def _json_object(data: bytes) -> dict | None:
    """The JSON object in a file's bytes, or None if they do not hold one."""
    try:
        value = json.loads(data.decode("utf-8"))
    except (ValueError, RecursionError):
        return None
    return value if isinstance(value, dict) else None


def _editor_drawing(data: bytes) -> dict | None:
    """A drawing file's content if the designer can open it (its checkDrawing), else None."""
    value = _json_object(data)
    if value is None or not isinstance(value.get("components"), list):
        return None
    pipes = value.get("pipes")
    return value if pipes is None or isinstance(pipes, list) else None


def _same_json(data: bytes | None, value: dict | None) -> bool:
    """Whether a file's bytes already hold value; None stands for no file on either side."""
    if data is None or value is None:
        return data is value
    return _json_object(data) == value


def _refuse_link(path: Path) -> None:
    if path.is_symlink():
        raise ProjectError(
            f"{path} is a symbolic link. Project transfer does not follow links, so it never reads "
            "or changes files outside the project folder. Replace the link with the real file or folder."
        )


def _check_file(path: Path) -> None:
    _refuse_link(path)
    if path.exists() and not path.is_file():
        raise ProjectError(
            f"{path} is not a regular file. Project transfer reads and writes only regular JSON files; "
            "rename or remove it."
        )


def _valid_settings(saved: Any) -> dict[str, bool]:
    saved = saved if isinstance(saved, dict) else {}
    return {k: saved[k] if isinstance(saved.get(k), bool) else default for k, default in DEFAULT_SETTINGS.items()}


class PanelManager:
    """Single source of truth for what the panel shows."""

    def __init__(self, hass: HomeAssistant, options: dict[str, Any]) -> None:
        self.hass = hass
        self.options = options
        self.layout: dict | None = None
        self.errors: list[str] = []
        self.bindings: dict[str, str] = {}
        self.is_project = False
        # A project hides the layout file that exists next to it (shown as a notice).
        self.layout_ignored = False
        self.sim: HeatingSim | None = None
        self._store: Store = Store(hass, STORAGE_VERSION, STORAGE_KEY)
        self._write_lock = asyncio.Lock()

    # ---------------------------------------------------------------- paths
    @property
    def layout_file(self) -> str:
        return self.options.get(CONF_LAYOUT_FILE) or DEFAULT_LAYOUT_FILE

    @property
    def layout_path(self) -> Path:
        return Path(self.hass.config.path(self.layout_file))

    @property
    def project_path(self) -> Path:
        return self.layout_path.parent / PROJECT_FILE

    @property
    def project_file(self) -> str:
        return str(Path(self.layout_file).parent / PROJECT_FILE)

    @property
    def settings(self) -> dict[str, bool]:
        """Navigation settings from panel.json; a plain layout has only the defaults."""
        project = self.layout if self.is_project and isinstance(self.layout, dict) else {}
        return _valid_settings(project.get("settings"))

    # ---------------------------------------------------------------- loading
    async def async_load(self) -> None:
        stored = await self._store.async_load()
        self.bindings = dict((stored or {}).get("bindings", {}))
        if self.sim is not None and stored is None:
            # first start with the simulator: pre-assign the simulated entities
            self.bindings = await self.hass.async_add_executor_job(
                lambda: json.loads((HERE / "sim_bindings.json").read_text(encoding="utf-8"))
            )
            await self._save()
        await self._async_read_layout()

    async def async_load_layout(self) -> None:
        """Reload the project or layout file and notify open panels."""
        async with self._write_lock:
            await self._async_read_layout()
            self.notify()

    async def _async_read_layout(self) -> None:
        """Read panel.json, or the layout file when there is no project or only the demo."""

        def _read() -> tuple[dict | None, list[str], bool, bool]:
            try:
                if not self.project_path.exists() and not self.layout_path.exists():
                    self._install_demo()
                has_layout = self.layout_path != self.project_path and self.layout_path.exists()
                if self.project_path.exists():
                    layout, errors = self._read_project()
                    if not (has_layout and isinstance(layout, dict) and layout.get("demo") is True):
                        return layout, errors, True, has_layout
                text = self.layout_path.read_text(encoding="utf-8")
            except OSError as err:
                return None, [f"Cannot read {self.layout_file}: {err}"], False, False
            try:
                return json.loads(text), [], False, False
            except json.JSONDecodeError as err:
                return None, [_json_error(self.layout_file, err)], False, False

        self.layout, self.errors, self.is_project, self.layout_ignored = await self.hass.async_add_executor_job(_read)

    def _install_demo(self) -> None:
        """First start: copy the demo project (panel.json + drawings) into the folder.

        Its panel.json is marked "demo": true, so a layout file deployed later is shown instead.
        """
        folder = self.layout_path.parent
        src = HERE / "default_project"
        (folder / DRAWINGS_DIR).mkdir(parents=True, exist_ok=True)
        for drawing in (src / DRAWINGS_DIR).glob("*.json"):
            target = folder / DRAWINGS_DIR / drawing.name
            if not target.exists():
                shutil.copyfile(drawing, target)
        shutil.copyfile(src / PROJECT_FILE, self.project_path)
        _LOGGER.info("Created %s from the demo project", self.project_path)

    def _read_project(self) -> tuple[dict | None, list[str]]:
        """panel.json with the drawings its tabs show filled in under "drawings"."""
        try:
            project = json.loads(self.project_path.read_text(encoding="utf-8"))
        except json.JSONDecodeError as err:
            return None, [_json_error(self.project_file, err)]
        if not isinstance(project, dict):
            return None, [f"{self.project_file} must be a JSON object."]
        errors: list[str] = []
        drawings: dict[str, Any] = {}
        tabs = project.get("tabs")
        for tab in tabs if isinstance(tabs, list) else []:
            ref = tab.get("drawing") if isinstance(tab, dict) else None
            if not isinstance(ref, str) or not SAFE_ID.fullmatch(ref) or ref in drawings:
                continue
            path = self.project_path.parent / DRAWINGS_DIR / f"{ref}.json"
            name = str(Path(self.project_file).parent / DRAWINGS_DIR / f"{ref}.json")
            if not path.exists():
                continue  # the panel reports the tab without its drawing
            try:
                drawings[ref] = json.loads(path.read_text(encoding="utf-8"))
            except json.JSONDecodeError as err:
                errors.append(_json_error(name, err))
            except OSError as err:
                errors.append(f"Cannot read {name}: {err}")
        return {**project, "drawings": drawings}, errors

    # ---------------------------------------------------------------- bindings
    async def async_set_binding(self, slot: str, entity_id: str | None) -> None:
        async with self._write_lock:
            if entity_id:
                self.bindings[slot] = entity_id
            else:
                self.bindings.pop(slot, None)
            await self._save()
            self.notify()

    # ---------------------------------------------------------------- panel settings
    async def async_set_settings(self, changes: dict[str, bool]) -> None:
        """Change navigation settings (known keys only) in panel.json and notify open panels."""
        async with self._write_lock:
            await self._async_write_settings(changes)
            await self._async_read_layout()
            self.notify()

    async def _async_write_settings(self, changes: dict[str, bool]) -> None:
        changes = {k: bool(v) for k, v in changes.items() if k in DEFAULT_SETTINGS}
        if not self.is_project:
            raise ProjectError(
                f"{self.layout_file} is one drawing, shown as one tab. Tabs, gates and tiles "
                f"need a project ({self.project_file}); add tabs in the designer."
            )

        def _write() -> None:
            try:
                project = json.loads(self.project_path.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError) as err:
                raise ProjectError(f"Cannot read {self.project_file}: {err}") from err
            if not isinstance(project, dict):
                raise ProjectError(f"{self.project_file} must be a JSON object.")
            project["settings"] = {**_valid_settings(project.get("settings")), **changes}
            _write_json(self.project_path, project)

        await self.hass.async_add_executor_job(_write)

    # ---------------------------------------------------------------- layout editor
    @property
    def _editor_scope(self) -> str:
        # Never apply an overwrite to another folder after an integration options reload.
        return sha256(str(self.layout_path).encode()).hexdigest()

    def _editor_files(self) -> dict[Path, bytes | None]:
        """Capture the layout, project index and entire editable drawing library."""
        folder = self.project_path.parent / DRAWINGS_DIR
        _refuse_link(folder)
        if folder.exists() and not folder.is_dir():
            raise ProjectError(f"{folder} must be a directory.")
        paths = {self.layout_path, self.project_path}
        paths.update(path for path in folder.glob("*.json") if SAFE_ID.fullmatch(path.stem))
        files = {}
        for path in sorted(paths):
            _check_file(path)
            files[path] = path.read_bytes() if path.exists() else None
        return files

    def _editor_revision(self, files: dict[Path, bytes | None]) -> str:
        items = [
            (str(path.relative_to(self.project_path.parent)), sha256(data).hexdigest() if data is not None else None)
            for path, data in sorted(files.items())
        ]
        return f"{self._editor_scope}:{sha256(json.dumps(items).encode()).hexdigest()}"

    def _editor_can_write_plain(self, files: dict[Path, bytes | None]) -> bool:
        panel = files[self.project_path]
        return self.layout_path != self.project_path and (panel is None or (_json_object(panel) or {}).get("demo") is True)

    def _editor_plain(self, files: dict[Path, bytes | None]) -> bool:
        """Whether the editor shows the plain layout file instead of the project."""
        return files[self.layout_path] is not None and self._editor_can_write_plain(files)

    def _editor_library(self, files: dict[Path, bytes | None]) -> dict[Path, dict | None]:
        """Every drawing file, parsed if the designer can open it (else None)."""
        return {
            path: _editor_drawing(data)
            for path, data in files.items()
            if path.parent != self.project_path.parent and data is not None
        }

    def _editor_view(self, files: dict[Path, bytes | None]) -> dict:
        """The document the editor opens for these files; unreadable drawings become warnings."""

        def read(path: Path) -> dict:
            data = files[path]
            value = _json_object(data) if data is not None else None
            if value is None:
                raise ProjectError(f"{path.name} must contain a readable JSON object.")
            return value

        warnings = []
        if self._editor_plain(files):
            layout, loaded = read(self.layout_path), []
        else:
            library = self._editor_library(files)
            layout = read(self.project_path)
            layout["drawings"] = {path.stem: value for path, value in library.items() if value is not None}
            loaded = sorted(layout["drawings"])
            warnings = [
                f"{DRAWINGS_DIR}/{path.name} is not a drawing the editor can open (a JSON object with a "
                '"components" list). The editor leaves it out, and saving keeps the file unchanged.'
                for path, value in library.items() if value is None
            ]
        return {"layout": layout, "revision": self._editor_revision(files), "loaded": loaded, "warnings": warnings}

    async def async_editor_load(self) -> dict:
        async with self._write_lock:
            return await self.hass.async_add_executor_job(lambda: self._editor_view(self._editor_files()))

    async def async_editor_save(self, layout: dict, revision: str, loaded: list[str]) -> dict:
        async with self._write_lock:
            result = await self.hass.async_add_executor_job(self._editor_save, layout, revision, loaded)
            if not result.get("conflict"):
                await self._async_read_layout()
                self.notify()
            return result

    def _editor_save(self, layout: dict, revision: str, loaded_ids: list[str]) -> dict:
        """Save the editor's document; loaded_ids are the drawings of its last load or save result."""
        if revision.partition(":")[0] != self._editor_scope:
            raise ProjectError("The configured layout file changed. Reload the editor before saving.")
        files = self._editor_files()
        current = self._editor_revision(files)
        if revision != current:
            return {"conflict": True, "revision": current}

        can_write_plain = self._editor_can_write_plain(files)
        folder = self.project_path.parent / DRAWINGS_DIR
        # Only drawings the editor loaded, and can still open, may be replaced or removed.
        loaded = {folder / f"{key}.json" for key in loaded_ids} & {
            path for path, value in self._editor_library(files).items() if value is not None
        }
        updates: dict[Path, dict | None] = {}
        if "tabs" in layout:
            panel = {k: v for k, v in layout.items() if k not in ("demo", "drawings", "settings")}
            # Navigation settings belong to the panel settings window, not the designer.
            on_disk = files[self.project_path]
            current_panel = (_json_object(on_disk) or {}) if on_disk is not None else {}
            if "settings" in current_panel:
                panel["settings"] = current_panel["settings"]
            drawings = layout.get("drawings")
            validate_bundle({"format": PROJECT_FORMAT, "panel": panel, "drawings": drawings})
            if not panel["tabs"]:
                raise ProjectError("The panel needs at least one tab.")
            names = {path.name for path in folder.iterdir()} if folder.exists() else set()
            folded = {name.casefold() for name in names}
            for key, drawing in drawings.items():
                name = f"{key}.json"
                if name not in names and name.casefold() in folded:
                    raise ProjectError(f"Drawing file {name} has a name that differs only in case from another file.")
                if files.get(folder / name) is not None and folder / name not in loaded:
                    raise ProjectError(
                        f"{DRAWINGS_DIR}/{name} already exists, but the editor did not load it. "
                        "Change this drawing's id (file) and save again; the existing file stays unchanged."
                    )
                updates[folder / name] = drawing
            # Only publish the new index once its drawings are in place.
            updates[self.project_path] = panel
            updates.update({path: None for path in loaded if path not in updates})
            ids = sorted(drawings)
        else:
            if not can_write_plain:
                raise ProjectError("The panel now shows a project instead of a plain layout. Reload the editor before saving.")
            validate_drawing("layout", layout)
            updates[self.layout_path] = layout
            ids = []

        changes = {}
        for path, value in updates.items():
            previous = files.get(path)
            if value is None:
                if previous is not None:
                    changes[path] = None
                continue
            # Compare JSON values without treating a boolean as equal to a number.
            if previous is not None and json.dumps(_json_object(previous), sort_keys=True) == json.dumps(value, sort_keys=True):
                continue
            changes[path] = (json.dumps(value, indent=2, ensure_ascii=False, allow_nan=False) + "\n").encode()
        if not changes:
            return {"revision": current, "loaded": ids}

        backup_root = self.project_path.parent / BACKUP_DIR
        _refuse_link(backup_root)
        backup_root.mkdir(exist_ok=True)
        backup = Path(mkdtemp(prefix=time.strftime("%Y%m%d-%H%M%S-"), dir=backup_root))
        try:
            for path, data in files.items():
                if data is not None:
                    copy = backup / path.relative_to(self.project_path.parent)
                    copy.parent.mkdir(parents=True, exist_ok=True)
                    copy.write_bytes(data)
        except OSError:
            shutil.rmtree(backup, ignore_errors=True)
            raise

        # External editors do not share our lock. Check again immediately before publishing.
        latest = self._editor_revision(self._editor_files())
        if latest != current:
            shutil.rmtree(backup)
            return {"conflict": True, "revision": latest}
        applied = {}
        try:
            for path, data in changes.items():
                if data is None:
                    path.unlink()
                else:
                    path.parent.mkdir(parents=True, exist_ok=True)
                    _replace_bytes(path, data)
                applied[path] = files.get(path)
        except OSError:
            self._restore_files(applied)
            raise
        self._prune_backups(backup_root)
        # Use the bytes we wrote rather than accepting a later edit as the new baseline.
        saved = {**files, **changes}
        saved = {path: data for path, data in saved.items() if data is not None or path.parent != folder}
        if "tabs" in layout and self._editor_plain(files):
            # A plain layout became a project: the editor now gets the whole drawing library.
            return self._editor_view(saved)
        return {"revision": self._editor_revision(saved), "loaded": ids}

    @staticmethod
    def _prune_backups(root: Path) -> None:
        """Keep the newest BACKUPS_KEPT editor backups."""
        try:
            backups = sorted(
                path for path in root.iterdir()
                if BACKUP_NAME.fullmatch(path.name) and path.is_dir() and not path.is_symlink()
            )
        except OSError as err:
            _LOGGER.warning("Cannot remove old backups in %s: %s", root, err)
            return
        for path in backups[:-BACKUPS_KEPT]:
            shutil.rmtree(path, ignore_errors=True)

    # ---------------------------------------------------------------- transfer
    def _read_library(self, *, importing: bool = False) -> tuple[dict | None, dict, list[str]]:
        """Read the current project as files, including unreferenced drawings.

        Files whose content cannot be read are reported in the returned problems. Such a
        drawing stays listed as None; such a panel.json or plain layout file makes the panel
        None, and its problem comes first.
        """
        problems: list[str] = []

        def read(path: Path) -> dict | None:
            _check_file(path)
            try:
                data = json.loads(path.read_text(encoding="utf-8"))
            except (OSError, ValueError, RecursionError) as err:
                problems.append(f"Cannot read {path.name}: {err}")
                return None
            if not isinstance(data, dict):
                problems.append(f"{path.name} must contain a JSON object.")
                return None
            return data

        folder = self.project_path.parent / DRAWINGS_DIR
        drawings: dict = {}
        panel = read(self.project_path) if self.project_path.exists() else {}
        plain = panel is not None and self.layout_path != self.project_path and self.layout_path.exists() and (
            not panel or panel.get("demo") is True
        )
        drawing = read(self.layout_path) if plain else None
        if importing or not plain:
            _refuse_link(folder)
            for path in sorted(folder.glob("*.json")):
                if SAFE_ID.fullmatch(path.stem):
                    drawings[path.stem] = read(path)
        if plain:
            panel = None
            if drawing is not None:
                key = "main"
                while key.casefold() in {item.casefold() for item in drawings}:
                    key += "_"
                panel = {k: drawing[k] for k in ("header", "slots") if k in drawing}
                panel.update(version=1, tabs=[{"id": "main", "drawing": key, "title": drawing.get("title") or "Main"}])
                drawings[key] = {k: v for k, v in drawing.items() if k not in ("header", "slots")}
        if panel is not None:
            panel.pop("drawings", None)
        return panel, drawings, problems

    def _read_exportable(self) -> tuple[dict, dict, list[str]]:
        """The current project without the parts a bundle cannot carry, and why they are left out."""
        panel, drawings, problems = self._read_library()
        if not panel:
            raise ProjectError(problems[0] if panel is None else "There is no project or layout to export.")
        panel, drawings, left_out = check_project(panel, drawings)
        return panel, drawings, problems + left_out

    async def async_transfer_catalog(self) -> dict:
        async with self._write_lock:
            return catalog(*await self.hass.async_add_executor_job(self._read_exportable))

    async def async_export(self, kind: str, tabs: list | None, drawing_ids: list | None,
                           include_bindings: bool) -> dict:
        async with self._write_lock:
            if kind == "bindings":
                bundle = {"format": BINDINGS_FORMAT, "bindings": dict(self.bindings)}
            else:
                panel, drawings, _ = await self.hass.async_add_executor_job(self._read_exportable)
                bundle = export_project(panel, drawings, self.bindings, tabs=tabs,
                                        drawing_ids=drawing_ids, include_bindings=include_bindings)
            validate_bundle(bundle)
            return bundle

    async def async_import(self, bundle: dict, mode: str, token: str | None = None) -> dict:
        async with self._write_lock:
            validate_bundle(bundle)
            project = bundle["format"] == PROJECT_FORMAT
            panel, drawings, problems = await self.hass.async_add_executor_job(
                lambda: self._read_library(importing=True)
            ) if project else ({}, {}, [])
            if panel is None and mode == "merge":
                raise ProjectError(
                    f"{problems[0]} Add / merge keeps the current project, so it cannot run while that "
                    "file is unreadable. Fix the file, or use Replace, which keeps a copy of any "
                    "unreadable file it overwrites or removes."
                )
            # Keep registered entities that are not currently providing a state (e.g. unloaded).
            registry = entity_registry.async_get(self.hass)

            def exists(entity_id: str) -> bool:
                return self.hass.states.get(entity_id) is not None or registry.async_get(entity_id) is not None

            next_panel, files, next_bindings, preview = plan_import(
                bundle, mode, panel or {}, drawings, self.bindings, exists, problems
            )
            if token is None:
                return preview
            if token != preview["token"]:
                raise ProjectError("The import or target changed. Preview the import again before applying it.")
            originals = await self.hass.async_add_executor_job(
                self._write_import_files, next_panel, files
            ) if project else {}
            try:
                if next_bindings != self.bindings:
                    await self._store.async_save({"bindings": next_bindings})
                    self.bindings = next_bindings
            except Exception:
                await self.hass.async_add_executor_job(self._restore_files, originals)
                raise
            if project:
                await self._async_read_layout()
            self.notify()
            return preview

    def _write_import_files(self, panel: dict, drawings: dict) -> dict:
        """Write panel.json and the drawings (None removes one); return what to restore.

        An unreadable file is kept as <name>.broken-<timestamp> before it is replaced or removed.
        """
        folder = self.project_path.parent / DRAWINGS_DIR
        _refuse_link(folder)
        names = {path.name for path in folder.iterdir()} if folder.exists() else set()
        folded = {name.casefold() for name in names}
        changes = {}
        for key in sorted(drawings):
            name = f"{key}.json"
            if name not in names and name.casefold() in folded:
                raise ProjectError(f"Drawing file {name} has a name that differs only in case from another file.")
            changes[folder / name] = drawings[key]
        changes[self.project_path] = panel
        originals = {}
        for path, value in list(changes.items()):
            _check_file(path)
            data = path.read_bytes() if path.exists() else None
            if _same_json(data, value):
                del changes[path]
            else:
                originals[path] = data
        stamp = time.strftime("%Y%m%d-%H%M%S")
        applied = {}
        try:
            for path, value in changes.items():
                if originals[path] is not None and _json_object(originals[path]) is None:
                    copy = path.with_name(f"{path.name}.broken-{stamp}")
                    _replace_bytes(copy, originals[path])
                    applied[copy] = None
                if value is None:
                    path.unlink(missing_ok=True)
                else:
                    _write_json(path, value)
                applied[path] = originals[path]
        except (OSError, ValueError):
            self._restore_files(applied)
            raise
        return applied

    @staticmethod
    def _restore_files(originals: dict) -> None:
        for path, data in reversed(list(originals.items())):
            if data is None:
                path.unlink(missing_ok=True)
            else:
                _replace_bytes(path, data)

    async def _save(self) -> None:
        await self._store.async_save({"bindings": self.bindings})

    # ---------------------------------------------------------------- state for the panel
    def units(self) -> dict[str, str]:
        """Display units for the panel; 'auto' follows the HA unit system."""
        t = self.options.get(CONF_TEMP_UNIT, "auto")
        if t == "auto":
            t = self.hass.config.units.temperature_unit
        p = self.options.get(CONF_PRESSURE_UNIT, "auto")
        if p == "auto":
            p = "psi" if str(self.hass.config.units.pressure_unit) == "psi" else "bar"
        return {"temp": {"°C": "C", "°F": "F", "K": "K"}.get(str(t), "C"), "pressure": p}

    def snapshot(self) -> dict[str, Any]:
        return {
            "units": self.units(),
            "title": self.options.get(CONF_TITLE) or DEFAULT_TITLE,
            "read_only": bool(self.options.get(CONF_READ_ONLY, True)),
            "layout_file": self.project_file if self.is_project else self.layout_file,
            "project": self.is_project,
            "ignored_layout_file": self.layout_file if self.layout_ignored else None,
            "layout": self.layout,
            "bindings": self.bindings,
            "settings": dict(self.settings),
            "errors": self.errors,
        }

    @callback
    def notify(self) -> None:
        async_dispatcher_send(self.hass, SIGNAL_UPDATED, self.snapshot())
