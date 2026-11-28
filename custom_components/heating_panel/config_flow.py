"""UI setup: Settings → Devices & services → Add integration → Heating Panel."""
from __future__ import annotations

from typing import Any

import voluptuous as vol

from homeassistant.config_entries import ConfigEntry, ConfigFlow, OptionsFlow
from homeassistant.core import callback

from .const import (
    CONF_LAYOUT_FILE,
    CONF_PRESSURE_UNIT,
    CONF_READ_ONLY,
    CONF_SIMULATE,
    CONF_TEMP_UNIT,
    CONF_TITLE,
    DEFAULT_LAYOUT_FILE,
    DEFAULT_TITLE,
    DOMAIN,
    PRESSURE_UNITS,
    TEMP_UNITS,
)


def _schema(d: dict[str, Any]) -> vol.Schema:
    return vol.Schema(
        {
            vol.Required(CONF_TITLE, default=d.get(CONF_TITLE, DEFAULT_TITLE)): str,
            vol.Required(CONF_LAYOUT_FILE, default=d.get(CONF_LAYOUT_FILE, DEFAULT_LAYOUT_FILE)): str,
            vol.Required(CONF_READ_ONLY, default=d.get(CONF_READ_ONLY, True)): bool,
            vol.Required(CONF_TEMP_UNIT, default=d.get(CONF_TEMP_UNIT, "auto")): vol.In(TEMP_UNITS),
            vol.Required(CONF_PRESSURE_UNIT, default=d.get(CONF_PRESSURE_UNIT, "auto")): vol.In(PRESSURE_UNITS),
            vol.Required(CONF_SIMULATE, default=d.get(CONF_SIMULATE, False)): bool,
        }
    )


def _check(user_input: dict[str, Any]) -> dict[str, str]:
    path = user_input[CONF_LAYOUT_FILE].strip()
    if path.startswith("/") or ".." in path or not path.endswith(".json"):
        return {CONF_LAYOUT_FILE: "bad_path"}
    return {}


class HeatingPanelConfigFlow(ConfigFlow, domain=DOMAIN):
    VERSION = 1

    async def async_step_user(self, user_input: dict[str, Any] | None = None):
        await self.async_set_unique_id(DOMAIN)
        self._abort_if_unique_id_configured()
        errors: dict[str, str] = {}
        if user_input is not None:
            errors = _check(user_input)
            if not errors:
                return self.async_create_entry(title=user_input[CONF_TITLE], data=user_input)
        return self.async_show_form(step_id="user", data_schema=_schema(user_input or {}), errors=errors)

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: ConfigEntry) -> OptionsFlow:
        return HeatingPanelOptionsFlow()


class HeatingPanelOptionsFlow(OptionsFlow):
    async def async_step_init(self, user_input: dict[str, Any] | None = None):
        errors: dict[str, str] = {}
        if user_input is not None:
            errors = _check(user_input)
            if not errors:
                return self.async_create_entry(data=user_input)
        current = {**self.config_entry.data, **self.config_entry.options, **(user_input or {})}
        return self.async_show_form(step_id="init", data_schema=_schema(current), errors=errors)
