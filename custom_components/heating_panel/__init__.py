"""Heating panel: animated heating schematic as a Home Assistant sidebar panel.

Set up under Settings → Devices & services → Add integration → "Heating Panel".
The drawings live in JSON files in /config/heating_panel/: a project (panel.json with
tabs, plus drawings/<id>.json) or a plain layout.json shown as one tab. Entities are
assigned to the inputs in the panel's setup mode, once for all tabs.
"""
from __future__ import annotations

import logging
from contextvars import ContextVar
from datetime import timedelta
from pathlib import Path

from homeassistant.components import frontend, panel_custom
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, ServiceCall, callback
from homeassistant.exceptions import HomeAssistantError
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
from .manager import PanelManager, ProjectError
from .sim import HeatingSim

_LOGGER = logging.getLogger(__name__)
CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)
# An options reload unloads simulator platforms but should not remove the sidebar route.
_OPTIONS_RELOAD: ContextVar[HomeAssistant | None] = ContextVar(
    "heating_panel_options_reload", default=None
)


def _panel_exists(hass: HomeAssistant) -> bool:
    # frontend.async_panel_exists is newer than the minimum HA version in hacs.json.
    if (panel_exists := getattr(frontend, "async_panel_exists", None)) is not None:
        return panel_exists(hass, PANEL_URL_PATH)
    return PANEL_URL_PATH in hass.data.get(frontend.DATA_PANELS, {})


async def _async_register_panel(hass: HomeAssistant, title: str) -> None:
    if _OPTIONS_RELOAD.get() is hass and _panel_exists(hass):
        # Keep the route registered across the entry reload. Removing it sends open
        # browsers away from the panel even if we immediately register it again.
        panel = hass.data[frontend.DATA_PANELS][PANEL_URL_PATH]
        if panel.sidebar_title != title:
            frontend.async_register_built_in_panel(
                hass,
                panel.component_name,
                sidebar_title=title,
                sidebar_icon=panel.sidebar_icon,
                frontend_url_path=PANEL_URL_PATH,
                config=panel.config,
                update=True,
            )
        return

    await panel_custom.async_register_panel(
        hass,
        frontend_url_path=PANEL_URL_PATH,
        webcomponent_name=PANEL_COMPONENT,
        module_url=f"{URL_BASE}/heating-panel.js?v={VERSION}",
        sidebar_title=title,
        sidebar_icon="mdi:radiator",
        require_admin=False,
    )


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

    async def _create_project(call: ServiceCall) -> None:
        mgr: PanelManager | None = hass.data.get(DOMAIN)
        if mgr is None:
            raise HomeAssistantError("Heating panel is not set up")
        try:
            await mgr.async_create_project()
        except (ProjectError, OSError) as err:
            raise HomeAssistantError(str(err)) from err

    hass.services.async_register(DOMAIN, "create_project", _create_project)
    return True


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    options = {**entry.data, **entry.options}
    mgr = PanelManager(hass, options)
    if options.get(CONF_SIMULATE):
        mgr.sim = HeatingSim()
    await mgr.async_load()
    hass.data[DOMAIN] = mgr
    try:
        await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
        await _async_register_panel(hass, options.get(CONF_TITLE) or DEFAULT_TITLE)
    except Exception:
        hass.data.pop(DOMAIN, None)
        raise
    mgr.notify()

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
    token = _OPTIONS_RELOAD.set(hass)
    try:
        await hass.config_entries.async_reload(entry.entry_id)
    finally:
        _OPTIONS_RELOAD.reset(token)
        if DOMAIN not in hass.data:
            frontend.async_remove_panel(hass, PANEL_URL_PATH, warn_if_unknown=False)


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    ok = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    if ok:
        if _OPTIONS_RELOAD.get() is not hass:
            frontend.async_remove_panel(hass, PANEL_URL_PATH, warn_if_unknown=False)
        hass.data.pop(DOMAIN, None)
    return ok
