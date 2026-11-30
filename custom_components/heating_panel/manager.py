"""Holds layout (or project), bindings and options; notifies open panels on changes.

Two ways to store what the panel shows, in the folder of the configured layout file
(default /config/heating_panel/):

- a project: panel.json (tabs, home tab, navigation settings, header, slot labels) plus
  one file per drawing, drawings/<id>.json.
- a plain layout: the layout file alone, shown as one tab. Used while panel.json is absent,
  or when panel.json is the demo project ("demo": true) installed on first start.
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
        # A project hides the layout file that exists next to it (shown as a notice).
        self.layout_ignored = False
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
        """Navigation settings from panel.json; a plain layout has only the defaults."""
        project = self.layout if self.is_project and isinstance(self.layout, dict) else {}
        return _valid_settings(project.get("settings"))

    # ---------------------------------------------------------------- loading
    async def async_load(self) -> None:
        stored = await self._store.async_load()
        self.bindings = dict((stored or {}).get("bindings", {}))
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
            if not isinstance(ref, str) or not SAFE_ID.match(ref) or ref in drawings:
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
        if entity_id:
            self.bindings[slot] = entity_id
        else:
            self.bindings.pop(slot, None)
        await self._save()
        self.notify()

    # ---------------------------------------------------------------- panel settings
    async def async_set_settings(self, changes: dict[str, bool]) -> None:
        """Change navigation settings (known keys only) in panel.json and notify open panels."""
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
        await self.async_load_layout()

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
