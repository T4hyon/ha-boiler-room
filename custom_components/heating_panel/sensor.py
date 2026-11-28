"""Simulated sensors."""
from __future__ import annotations

from homeassistant.components.sensor import SensorDeviceClass, SensorEntity, SensorStateClass
from homeassistant.const import PERCENTAGE, UnitOfPower, UnitOfPressure, UnitOfTemperature

from .entity import SimEntity

from .const import DOMAIN

TEMPS = [
    ("collector", "Collector", "col"), ("buffer_top", "Buffer top", "bt"), ("buffer_mid", "Buffer middle", "bm"),
    ("buffer_bottom", "Buffer bottom", "bb"), ("dhw_top", "DHW top", "dt"), ("dhw_bottom", "DHW bottom", "db"),
    ("boiler", "Boiler", "boil"), ("hp_flow", "Heat pump flow", "hpf"), ("hp_return", "Heat pump return", "hpr"),
    ("outdoor", "Outdoor", "out"), ("flow", "Heating flow", "flow"), ("return", "Heating return", "ret"),
    ("fw_hot", "Fresh water hot", "fwHot"), ("fw_cold", "Fresh water cold", "fwCold"),
    ("fw_return", "Fresh water primary return", "fwRet"), ("fw_circ", "Circulation return", "fwCirc"),
]


async def async_setup_entry(hass, entry, async_add_entities):
    """Entities exist only when the simulator is enabled in the options."""
    if hass.data[DOMAIN].sim is None:
        return
    sim = hass.data[DOMAIN].sim
    ents: list[SensorEntity] = [TempSensor(sim, k, n, f) for k, n, f in TEMPS]
    ents += [CopSensor(sim), SunSensor(sim), PvSensor(sim), TimeSensor(sim)]
    ents += [PressureSensor(sim, "pressure_heating", "Heating circuit pressure", "ph"),
             PressureSensor(sim, "pressure_solar", "Solar circuit pressure", "ps")]
    ents += [SpeedSensor(sim, k, n, f) for k, n, f in (
        ("pump_solar_speed", "Solar pump speed", "vsol"),
        ("pump_heating_speed", "Heating pump speed", "vhc"),
        ("pump_boiler_speed", "Boiler pump speed", "vboil"),
        ("fw_pump_speed", "Fresh water pump speed", "vfw"),
    )]
    ents += [ShareSensor(sim)]
    ents += [FlowSensor(sim), RodSensor(sim)]
    async_add_entities(ents)


class TempSensor(SimEntity, SensorEntity):
    _attr_device_class = SensorDeviceClass.TEMPERATURE
    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_native_unit_of_measurement = UnitOfTemperature.CELSIUS
    _attr_suggested_display_precision = 1

    def __init__(self, sim, key, name, field):
        super().__init__(sim, "sensor", key, name)
        self._field = field

    @property
    def native_value(self):
        return round(self.sim.s[self._field], 1)


class CopSensor(SimEntity, SensorEntity):
    _attr_state_class = SensorStateClass.MEASUREMENT

    def __init__(self, sim):
        super().__init__(sim, "sensor", "hp_cop", "Heat pump COP")

    @property
    def native_value(self):
        return round(self.sim.s["cop"], 2)


class SunSensor(SimEntity, SensorEntity):
    _attr_native_unit_of_measurement = PERCENTAGE

    def __init__(self, sim):
        super().__init__(sim, "sensor", "sun", "Irradiance")

    @property
    def native_value(self):
        return round(self.sim.s["sun"] * 100)


class PvSensor(SimEntity, SensorEntity):
    _attr_device_class = SensorDeviceClass.POWER
    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_native_unit_of_measurement = UnitOfPower.WATT

    def __init__(self, sim):
        super().__init__(sim, "sensor", "pv_power", "PV power")

    @property
    def native_value(self):
        return round(self.sim.s["pv"])


class TimeSensor(SimEntity, SensorEntity):
    def __init__(self, sim):
        super().__init__(sim, "sensor", "sim_time", "Simulation time")

    @property
    def native_value(self):
        return self.sim.sim_time


class SpeedSensor(SimEntity, SensorEntity):
    _attr_native_unit_of_measurement = PERCENTAGE
    _attr_state_class = SensorStateClass.MEASUREMENT

    def __init__(self, sim, key, name, field):
        super().__init__(sim, "sensor", key, name)
        self._field = field

    @property
    def native_value(self):
        return round(self.sim.s[self._field])


class PressureSensor(SimEntity, SensorEntity):
    _attr_device_class = SensorDeviceClass.PRESSURE
    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_native_unit_of_measurement = UnitOfPressure.BAR
    _attr_suggested_display_precision = 2

    def __init__(self, sim, key, name, field):
        super().__init__(sim, "sensor", key, name)
        self._field = field

    @property
    def native_value(self):
        return round(self.sim.s[self._field], 2)


class FlowSensor(SimEntity, SensorEntity):
    _attr_native_unit_of_measurement = "L/min"
    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_suggested_display_precision = 1

    def __init__(self, sim):
        super().__init__(sim, "sensor", "fw_flow", "Fresh water flow")

    @property
    def native_value(self):
        return round(self.sim.s["fwFlow"], 1)


class RodSensor(SimEntity, SensorEntity):
    _attr_device_class = SensorDeviceClass.POWER
    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_native_unit_of_measurement = UnitOfPower.WATT

    def __init__(self, sim):
        super().__init__(sim, "sensor", "rod_power", "Heating rod power")

    @property
    def native_value(self):
        return round(self.sim.s["rod"])


class ShareSensor(SimEntity, SensorEntity):
    _attr_native_unit_of_measurement = PERCENTAGE
    _attr_state_class = SensorStateClass.MEASUREMENT

    def __init__(self, sim):
        super().__init__(sim, "sensor", "hp_pv_share", "Heat pump PV share")

    @property
    def native_value(self):
        return round(self.sim.s["hpPv"] * 100)
