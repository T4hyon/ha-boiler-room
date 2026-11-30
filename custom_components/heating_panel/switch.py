"""Simulated actuators (pumps, burner, heat pump) and the Auto mode switch."""
from __future__ import annotations

from homeassistant.components.switch import SwitchEntity

from .entity import SimEntity

from .const import DOMAIN

SWITCHES = [
    ("auto", "Auto mode", "auto"), ("pump_solar", "Solar pump", "psol"), ("pump_boiler", "Boiler pump", "pboil"),
    ("burner", "Oil burner", "burner"), ("heat_pump", "Heat pump", "hp"), ("pump_heating", "Heating circuit pump", "phc"),
    ("pump_circ", "DHW circulation pump", "pcirc"),
    ("water_mains", "Mains shut-off", "mainsOpen"), ("water_well", "Well shut-off", "wellOpen"),
]


async def async_setup_entry(hass, entry, async_add_entities):
    """Entities exist only when the simulator is enabled in the options."""
    if hass.data[DOMAIN].sim is None:
        return
    sim = hass.data[DOMAIN].sim
    async_add_entities([SimSwitch(sim, k, n, f) for k, n, f in SWITCHES])


class SimSwitch(SimEntity, SwitchEntity):
    def __init__(self, sim, key, name, field):
        super().__init__(sim, "switch", key, name)
        self._field = field

    @property
    def is_on(self) -> bool:
        return bool(self.sim.a[self._field])

    def _set(self, value: bool) -> None:
        self.sim.a[self._field] = value
        if self._field not in ("auto", "mainsOpen", "wellOpen"):
            self.sim.a["auto"] = False  # manual override
        self.sim.notify()

    async def async_turn_on(self, **kwargs) -> None:
        self._set(True)

    async def async_turn_off(self, **kwargs) -> None:
        self._set(False)
