"""Constants for the heating panel integration."""

DOMAIN = "heating_panel"
VERSION = "0.3.0"

URL_BASE = "/heating_panel_static"
PANEL_URL_PATH = "heating"
PANEL_COMPONENT = "heating-panel"

CONF_TITLE = "title"
CONF_LAYOUT_FILE = "layout_file"
CONF_READ_ONLY = "read_only"
CONF_SIMULATE = "simulate"
CONF_TEMP_UNIT = "temperature_unit"
CONF_PRESSURE_UNIT = "pressure_unit"

TEMP_UNITS = ["auto", "°C", "°F", "K"]
PRESSURE_UNITS = ["auto", "bar", "psi"]

DEFAULT_TITLE = "Heating"
DEFAULT_LAYOUT_FILE = "heating_panel/layout.json"

# Navigation settings of a project (panel.json "settings"): how users move between its tabs.
DEFAULT_SETTINGS = {"tabs": True, "gates": True, "tiles": True}

STORAGE_KEY = f"{DOMAIN}.bindings"
STORAGE_VERSION = 1
SIGNAL_UPDATED = f"{DOMAIN}_updated"

PLATFORMS = ["sensor", "switch", "select", "number"]
