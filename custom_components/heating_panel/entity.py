"""Shared base for simulated entities."""
from __future__ import annotations

from homeassistant.helpers.entity import Entity

from .sim import HeatingSim


class SimEntity(Entity):
    """Entity backed by the simulator; refreshes on every tick."""

    _attr_should_poll = False

    def __init__(self, sim: HeatingSim, domain: str, key: str, name: str) -> None:
        self.sim = sim
        self.entity_id = f"{domain}.heating_{key}"
        self._attr_name = name
        self._attr_unique_id = f"heating_sim_{domain}_{key}"

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(self.sim.add_listener(self.async_write_ha_state))
