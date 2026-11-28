"""Holds layout, bindings and options; notifies open panels on changes."""
from __future__ import annotations

import json
import logging
import shutil
from pathlib import Path
from typing import Any, Callable

from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.storage import Store

from .const import (
    CONF_LAYOUT_FILE,
    CONF_PRESSURE_UNIT,
    CONF_READ_ONLY,
    CONF_TEMP_UNIT,
    CONF_TITLE,
    DEFAULT_LAYOUT_FILE,
    DEFAULT_TITLE,
    STORAGE_KEY,
    STORAGE_VERSION,
)
from .sim import HeatingSim

_LOGGER = logging.getLogger(__name__)
HERE = Path(__file__).parent


class PanelManager:
    """Single source of truth for what the panel shows."""

    def __init__(self, hass: HomeAssistant, options: dict[str, Any]) -> None:
        self.hass = hass
        self.options = options
        self.layout: dict | None = None
        self.errors: list[str] = []
        self.bindings: dict[str, str] = {}
        self.sim: HeatingSim | None = None
        self._store: Store = Store(hass, STORAGE_VERSION, STORAGE_KEY)
        self._listeners: list[Callable[[], None]] = []

    # ---------------------------------------------------------------- paths
    @property
    def layout_file(self) -> str:
        return self.options.get(CONF_LAYOUT_FILE) or DEFAULT_LAYOUT_FILE

    @property
    def layout_path(self) -> Path:
        return Path(self.hass.config.path(self.layout_file))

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
        await self.async_load_layout()

    async def async_load_layout(self) -> None:
        """(Re)read the layout file. Creates it from the demo layout if missing."""
        path = self.layout_path

        def _read() -> tuple[dict | None, list[str]]:
            if not path.exists():
                path.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(HERE / "default_layout.json", path)
                _LOGGER.info("Created %s from the demo layout", path)
            try:
                text = path.read_text(encoding="utf-8")
            except OSError as err:
                return None, [f"Cannot read {self.layout_file}: {err}"]
            try:
                return json.loads(text), []
            except json.JSONDecodeError as err:
                return None, [f"{self.layout_file} is not valid JSON: {err.msg} (line {err.lineno}, column {err.colno})."]

        self.layout, self.errors = await self.hass.async_add_executor_job(_read)
        self.notify()

    # ---------------------------------------------------------------- bindings
    async def async_set_binding(self, slot: str, entity_id: str | None) -> None:
        if entity_id:
            self.bindings[slot] = entity_id
        else:
            self.bindings.pop(slot, None)
        await self._save()
        self.notify()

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
            "layout_file": self.layout_file,
            "layout": self.layout,
            "bindings": self.bindings,
            "errors": self.errors,
        }

    def add_listener(self, cb: Callable[[], None]) -> Callable[[], None]:
        self._listeners.append(cb)

        def _remove() -> None:
            if cb in self._listeners:
                self._listeners.remove(cb)

        return _remove

    @callback
    def notify(self) -> None:
        for cb in list(self._listeners):
            cb()
