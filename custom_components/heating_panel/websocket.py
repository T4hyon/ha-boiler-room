"""Websocket API used by the panel."""
from __future__ import annotations

import voluptuous as vol

from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.dispatcher import async_dispatcher_connect

from .const import DEFAULT_SETTINGS, DOMAIN, SIGNAL_UPDATED
from .transfer import ProjectError


def _mgr(hass: HomeAssistant):
    return hass.data.get(DOMAIN)


@callback
def async_register(hass: HomeAssistant) -> None:
    websocket_api.async_register_command(hass, ws_get)
    websocket_api.async_register_command(hass, ws_subscribe)
    websocket_api.async_register_command(hass, ws_set_binding)
    websocket_api.async_register_command(hass, ws_reload)
    websocket_api.async_register_command(hass, ws_set_settings)
    websocket_api.async_register_command(hass, ws_editor_load)
    websocket_api.async_register_command(hass, ws_editor_save)
    websocket_api.async_register_command(hass, ws_transfer_catalog)
    websocket_api.async_register_command(hass, ws_export)
    websocket_api.async_register_command(hass, ws_import)


@websocket_api.websocket_command({vol.Required("type"): "heating_panel/get"})
@callback
def ws_get(hass, connection, msg):
    mgr = _mgr(hass)
    if mgr is None:
        connection.send_error(msg["id"], "not_loaded", "Heating panel is not set up")
        return
    connection.send_result(msg["id"], mgr.snapshot())


@websocket_api.websocket_command({vol.Required("type"): "heating_panel/subscribe"})
@callback
def ws_subscribe(hass, connection, msg):
    @callback
    def forward(snapshot) -> None:
        connection.send_message(websocket_api.event_message(msg["id"], snapshot))

    connection.subscriptions[msg["id"]] = async_dispatcher_connect(hass, SIGNAL_UPDATED, forward)
    connection.send_result(msg["id"])
    # During an options reload, wait for the new manager to publish its snapshot.
    if (mgr := _mgr(hass)) is not None:
        forward(mgr.snapshot())


@websocket_api.websocket_command(
    {
        vol.Required("type"): "heating_panel/set_binding",
        vol.Required("slot"): str,
        vol.Optional("entity_id"): vol.Any(None, str),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_set_binding(hass, connection, msg):
    mgr = _mgr(hass)
    if mgr is None:
        connection.send_error(msg["id"], "not_loaded", "Heating panel is not set up")
        return
    await mgr.async_set_binding(msg["slot"], msg.get("entity_id"))
    connection.send_result(msg["id"])


@websocket_api.websocket_command({vol.Required("type"): "heating_panel/reload"})
@websocket_api.require_admin
@websocket_api.async_response
async def ws_reload(hass, connection, msg):
    mgr = _mgr(hass)
    if mgr is None:
        connection.send_error(msg["id"], "not_loaded", "Heating panel is not set up")
        return
    await mgr.async_load_layout()
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): "heating_panel/set_settings",
        **{vol.Optional(key): bool for key in DEFAULT_SETTINGS},
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_set_settings(hass, connection, msg):
    """Navigation settings of the project (tabs, gates, tiles) in panel.json; shared by all users."""
    mgr = _mgr(hass)
    if mgr is None:
        connection.send_error(msg["id"], "not_loaded", "Heating panel is not set up")
        return
    try:
        await mgr.async_set_settings({key: msg[key] for key in DEFAULT_SETTINGS if key in msg})
    except (ProjectError, OSError) as err:
        connection.send_error(msg["id"], "save_failed", str(err))
        return
    connection.send_result(msg["id"])


async def _editor(hass, connection, msg, method, *args):
    mgr = _mgr(hass)
    if mgr is None:
        connection.send_error(msg["id"], "not_loaded", "Heating panel is not set up")
        return
    try:
        result = await getattr(mgr, method)(*args)
    except (ProjectError, OSError, ValueError, RecursionError) as err:
        connection.send_error(msg["id"], "editor_failed", str(err))
        return
    connection.send_result(msg["id"], result)


@websocket_api.websocket_command({vol.Required("type"): "heating_panel/editor_load"})
@websocket_api.require_admin
@websocket_api.async_response
async def ws_editor_load(hass, connection, msg):
    await _editor(hass, connection, msg, "async_editor_load")


@websocket_api.websocket_command({
    vol.Required("type"): "heating_panel/editor_save",
    vol.Required("layout"): dict,
    vol.Required("revision"): str,
    vol.Required("loaded"): [str],
})
@websocket_api.require_admin
@websocket_api.async_response
async def ws_editor_save(hass, connection, msg):
    await _editor(hass, connection, msg, "async_editor_save", msg["layout"], msg["revision"], msg["loaded"])


async def _transfer(hass, connection, msg, method, *args):
    mgr = _mgr(hass)
    if mgr is None:
        connection.send_error(msg["id"], "not_loaded", "Heating panel is not set up")
        return
    try:
        result = await getattr(mgr, method)(*args)
    except (ProjectError, OSError, ValueError, RecursionError) as err:
        connection.send_error(msg["id"], "transfer_failed", str(err))
        return
    connection.send_result(msg["id"], result)


@websocket_api.websocket_command({vol.Required("type"): "heating_panel/transfer_catalog"})
@websocket_api.require_admin
@websocket_api.async_response
async def ws_transfer_catalog(hass, connection, msg):
    await _transfer(hass, connection, msg, "async_transfer_catalog")


@websocket_api.websocket_command({
    vol.Required("type"): "heating_panel/export",
    vol.Required("kind"): vol.In(("project", "bindings")),
    vol.Optional("tabs"): [str],
    vol.Optional("drawings"): [str],
    vol.Optional("include_bindings", default=False): bool,
})
@websocket_api.require_admin
@websocket_api.async_response
async def ws_export(hass, connection, msg):
    await _transfer(hass, connection, msg, "async_export", msg["kind"], msg.get("tabs"),
                    msg.get("drawings"), msg["include_bindings"])


@websocket_api.websocket_command({
    vol.Required("type"): "heating_panel/import",
    vol.Required("bundle"): dict,
    vol.Required("mode"): vol.In(("merge", "replace")),
    # Omit the token for a read-only preview; applying requires a current preview token.
    vol.Optional("token"): str,
})
@websocket_api.require_admin
@websocket_api.async_response
async def ws_import(hass, connection, msg):
    await _transfer(hass, connection, msg, "async_import", msg["bundle"], msg["mode"], msg.get("token"))
