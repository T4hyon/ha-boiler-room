"""Holds layout (or project), bindings, panel settings and options; notifies open panels on changes.

Two ways to store what the panel shows, in the folder of the configured layout file
(default /config/heating_panel/):

- a project: panel.json (tabs, home tab, navigation settings, header, slot labels) plus
  one file per drawing, drawings/<id>.json. panel.json may also carry drawings inline under
  "drawings" (a designer download); those win over files of the same id.
- a plain layout: the layout file alone, shown as one tab. Used while panel.json is absent.
"""
from __future__ import annotations

import json
import logging
import re
import shutil
from pathlib import Path
from typing import Any

from homeassistant.core import HomeAssistant, callback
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

_LOGGER = logging.getLogger(__name__)
HERE = Path(__file__).parent
PROJECT_FILE = "panel.json"
DRAWINGS_DIR = "drawings"
# Drawing and tab ids: also file names and address parts, so no dots or slashes.
SAFE_ID = re.compile(r"^[A-Za-z0-9_-]+$")


class ProjectError(Exception):
    """A project file operation that cannot be done; the message is for the user."""


def _json_error(name: str, err: json.JSONDecodeError) -> str:
    return f"{name} is not valid JSON: {err.msg} (line {err.lineno}, column {err.colno})."


def _write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.tmp")
    tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    tmp.replace(path)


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
        # Navigation settings of a plain layout (a project keeps its own in panel.json).
        self._stored_settings: dict[str, bool] = dict(DEFAULT_SETTINGS)
        self.sim: HeatingSim | None = None
        self._store: Store = Store(hass, STORAGE_VERSION, STORAGE_KEY)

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
        if self.is_project and isinstance(self.layout, dict):
            return _valid_settings(self.layout.get("settings"))
        return dict(self._stored_settings)

    # ---------------------------------------------------------------- loading
    async def async_load(self) -> None:
        stored = await self._store.async_load()
        self.bindings = dict((stored or {}).get("bindings", {}))
        self._stored_settings = _valid_settings((stored or {}).get("settings"))
        if self.sim is not None and not self.bindings:
            # first start with the simulator: pre-assign the simulated entities
            self.bindings = await self.hass.async_add_executor_job(
                lambda: json.loads((HERE / "sim_bindings.json").read_text(encoding="utf-8"))
            )
            await self._save()
        await self._async_read_layout()

    async def async_load_layout(self) -> None:
        """Reload the project or layout file and notify open panels."""
        await self._async_read_layout()
        self.notify()

    async def _async_read_layout(self) -> None:
        def _read() -> tuple[dict | None, list[str], bool]:
            try:
                if not self.project_path.exists() and not self.layout_path.exists():
                    self._install_demo()
                if self.project_path.exists():
                    layout, errors = self._read_project()
                    return layout, errors, True
                text = self.layout_path.read_text(encoding="utf-8")
            except OSError as err:
                return None, [f"Cannot read {self.layout_file}: {err}"], False
            try:
                return json.loads(text), [], False
            except json.JSONDecodeError as err:
                return None, [_json_error(self.layout_file, err)], False

        self.layout, self.errors, self.is_project = await self.hass.async_add_executor_job(_read)

    def _install_demo(self) -> None:
        """First start: copy the demo project (panel.json + drawings) into the folder."""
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
        inline = project.get("drawings")
        inline = inline if isinstance(inline, dict) else {}
        drawings: dict[str, Any] = {}
        tabs = project.get("tabs")
        for tab in tabs if isinstance(tabs, list) else []:
            ref = tab.get("drawing") if isinstance(tab, dict) else None
            if not isinstance(ref, str) or not SAFE_ID.match(ref) or ref in drawings:
                continue
            if ref in inline:
                drawings[ref] = inline[ref]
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

    # ---------------------------------------------------------------- project
    async def async_create_project(self) -> None:
        """Turn the plain layout into a project: panel.json + drawings/main.json.

        The layout file itself stays as it is; once panel.json exists it is not read.
        """
        title = self.options.get(CONF_TITLE) or DEFAULT_TITLE
        settings = dict(self._stored_settings)

        def _create() -> None:
            if self.project_path.exists():
                raise ProjectError(f"{self.project_file} already exists.")
            try:
                layout = json.loads(self.layout_path.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError) as err:
                raise ProjectError(f"Cannot read {self.layout_file}: {err}") from err
            if not isinstance(layout, dict) or "tabs" in layout:
                raise ProjectError(f"{self.layout_file} is not a plain layout.")
            drawing_path = self.project_path.parent / DRAWINGS_DIR / "main.json"
            if drawing_path.exists():
                raise ProjectError(f"{DRAWINGS_DIR}/main.json already exists; move it away first.")
            project: dict[str, Any] = {
                "version": 1,
                "home": "main",
                "tabs": [{"id": "main", "title": str(layout.get("title") or title), "drawing": "main"}],
                "settings": settings,
            }
            for key in ("header", "slots"):
                if key in layout:
                    project[key] = layout[key]
            _write_json(drawing_path, {k: v for k, v in layout.items() if k not in ("header", "slots")})
            _write_json(self.project_path, project)

        await self.hass.async_add_executor_job(_create)
        await self.async_load_layout()

    # ---------------------------------------------------------------- bindings
    async def async_set_binding(self, slot: str, entity_id: str | None) -> None:
        if entity_id:
            self.bindings[slot] = entity_id
        else:
            self.bindings.pop(slot, None)
        await self._save()
        self.notify()

    # ---------------------------------------------------------------- panel settings
    async def async_set_settings(self, changes: dict[str, bool]) -> None:
        """Change navigation settings (known keys only) and notify open panels.

        A project keeps them in panel.json (rewritten with the change); a plain layout in
        Home Assistant's storage, next to the entity assignments.
        """
        changes = {k: bool(v) for k, v in changes.items() if k in DEFAULT_SETTINGS}
        if not self.is_project:
            self._stored_settings.update(changes)
            await self._save()
            self.notify()
            return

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
        await self.async_load_layout()

    async def _save(self) -> None:
        await self._store.async_save({"bindings": self.bindings, "settings": self._stored_settings})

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
            "layout": self.layout,
            "bindings": self.bindings,
            "settings": dict(self.settings),
            "errors": self.errors,
        }

    @callback
    def notify(self) -> None:
        async_dispatcher_send(self.hass, SIGNAL_UPDATED, self.snapshot())
