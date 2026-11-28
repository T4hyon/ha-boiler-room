"""Heating panel: animated heating schematic as a Home Assistant sidebar panel.

Set up under Settings → Devices & services → Add integration → "Heating Panel".
The drawing lives in a JSON file in /config (default heating_panel/layout.json);
entities are assigned to the layout's inputs in the panel's setup mode.
"""
from __future__ import annotations

import logging
from datetime import timedelta
from pathlib import Path

from homeassistant.components import frontend, panel_custom
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, ServiceCall, callback
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.event import async_track_time_interval
from homeassistant.helpers.typing import ConfigType

from . import websocket
from .const import (
    CONF_SIMULATE,
    CONF_TITLE,
    DEFAULT_TITLE,
    DOMAIN,
    PANEL_COMPONENT,
    PANEL_URL_PATH,
    PLATFORMS,
    URL_BASE,
    VERSION,
)
from .manager import PanelManager
from .sim import HeatingSim

_LOGGER = logging.getLogger(__name__)
CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Things that exist once, independent of the config entry."""
    await hass.http.async_register_static_paths(
        [StaticPathConfig(URL_BASE, str(Path(__file__).parent / "frontend"), False)]
    )
    websocket.async_register(hass)

    async def _reload(call: ServiceCall) -> None:
        mgr: PanelManager | None = hass.data.get(DOMAIN)
        if mgr:
            await mgr.async_load_layout()

    hass.services.async_register(DOMAIN, "reload", _reload)
    return True


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    options = {**entry.data, **entry.options}
    mgr = PanelManager(hass, options)
    if options.get(CONF_SIMULATE):
        mgr.sim = HeatingSim()
    hass.data[DOMAIN] = mgr
    await mgr.async_load()

    await panel_custom.async_register_panel(
        hass,
        frontend_url_path=PANEL_URL_PATH,
        webcomponent_name=PANEL_COMPONENT,
        module_url=f"{URL_BASE}/heating-panel.js?v={VERSION}",
        sidebar_title=options.get(CONF_TITLE) or DEFAULT_TITLE,
        sidebar_icon="mdi:radiator",
        require_admin=False,
    )

    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)

    if mgr.sim is not None:
        sim = mgr.sim

        @callback
        def _tick(_now) -> None:
            sim.tick()
            sim.notify()

        entry.async_on_unload(async_track_time_interval(hass, _tick, timedelta(seconds=1)))
        _LOGGER.info("Heating simulator running")

    entry.async_on_unload(entry.add_update_listener(_options_updated))
    return True


async def _options_updated(hass: HomeAssistant, entry: ConfigEntry) -> None:
    await hass.config_entries.async_reload(entry.entry_id)


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    ok = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    if ok:
        frontend.async_remove_panel(hass, PANEL_URL_PATH)
        hass.data.pop(DOMAIN, None)
    return ok
