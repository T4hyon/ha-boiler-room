"""Simulated heat-pump diverter valve."""
from __future__ import annotations

from homeassistant.components.select import SelectEntity

from .entity import SimEntity

from .const import DOMAIN


async def async_setup_entry(hass, entry, async_add_entities):
    """Entities exist only when the simulator is enabled in the options."""
    if hass.data[DOMAIN].sim is None:
        return
    async_add_entities([ValveSelect(hass.data[DOMAIN].sim)])


class ValveSelect(SimEntity, SelectEntity):
    _attr_options = ["buffer", "dhw"]

    def __init__(self, sim):
        super().__init__(sim, "select", "valve_hp", "Heat pump diverter valve")

    @property
    def current_option(self) -> str:
        return self.sim.a["vhp"]

    async def async_select_option(self, option: str) -> None:
        self.sim.a["vhp"] = option
        self.sim.a["auto"] = False
        self.sim.notify()
