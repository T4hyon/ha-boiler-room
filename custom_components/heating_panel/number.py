"""Simulated mixing valve position."""
from __future__ import annotations

from homeassistant.components.number import NumberEntity, NumberMode
from homeassistant.const import PERCENTAGE

from .entity import SimEntity

from .const import DOMAIN


async def async_setup_entry(hass, entry, async_add_entities):
    """Entities exist only when the simulator is enabled in the options."""
    if hass.data[DOMAIN].sim is None:
        return
    async_add_entities([MixerNumber(hass.data[DOMAIN].sim)])


class MixerNumber(SimEntity, NumberEntity):
    _attr_native_min_value = 0
    _attr_native_max_value = 100
    _attr_native_step = 1
    _attr_native_unit_of_measurement = PERCENTAGE
    _attr_mode = NumberMode.SLIDER

    def __init__(self, sim):
        super().__init__(sim, "number", "mixer", "Mixing valve")

    @property
    def native_value(self) -> float:
        return self.sim.a["mix"]

    async def async_set_native_value(self, value: float) -> None:
        self.sim.a["mix"] = int(max(0, min(100, round(value))))
        self.sim.a["auto"] = False
        self.sim.notify()
