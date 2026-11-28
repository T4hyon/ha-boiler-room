"""Constants for the heating panel integration."""

DOMAIN = "heating_panel"
VERSION = "0.2.0"

URL_BASE = "/heating_panel_static"
PANEL_URL_PATH = "heating"
PANEL_COMPONENT = "heating-panel"

CONF_TITLE = "title"
CONF_LAYOUT_FILE = "layout_file"
CONF_READ_ONLY = "read_only"
CONF_SIMULATE = "simulate"

DEFAULT_TITLE = "Heating"
DEFAULT_LAYOUT_FILE = "heating_panel/layout.json"

STORAGE_KEY = f"{DOMAIN}.bindings"
STORAGE_VERSION = 1

PLATFORMS = ["sensor", "switch", "select", "number"]
