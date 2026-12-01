"""Config entry lifecycle of the integration against a minimal stand-in for HA core.

Home Assistant is not a test dependency, so the HA modules the integration imports are
replaced by small fakes. The fake config entry manager follows HA's reload semantics:
unload under the entry's setup lock, skip setup when the entry is disabled, and run
update listeners as tasks.
"""
from __future__ import annotations

import asyncio
import json
import sys
import tempfile
import types
import unittest
from enum import Enum
from functools import wraps
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
INTEGRATION_MANIFEST = ROOT / "custom_components/heating_panel/manifest.json"
sys.path.insert(0, str(ROOT))


def _module(name: str, **attrs) -> types.ModuleType:
    mod = types.ModuleType(name)
    mod.__dict__.update(attrs)
    sys.modules[name] = mod
    parent, _, child = name.rpartition(".")
    if parent:
        setattr(sys.modules[parent], child, mod)
    return mod


def _identity(fn):
    return fn


# ---------------------------------------------------------------- HA stand-ins
DATA_PANELS = "frontend_panels"


class Panel:
    def __init__(self, component_name, sidebar_title, sidebar_icon, frontend_url_path, config, require_admin):
        self.component_name = component_name
        self.sidebar_title = sidebar_title
        self.sidebar_icon = sidebar_icon
        self.frontend_url_path = frontend_url_path
        self.config = config
        self.require_admin = require_admin


def async_register_built_in_panel(
    hass, component_name, sidebar_title=None, sidebar_icon=None, frontend_url_path=None,
    config=None, require_admin=False, *, update=False, config_panel_domain=None,
):
    panels = hass.data.setdefault(DATA_PANELS, {})
    path = frontend_url_path or component_name
    if path in panels and not update:
        raise ValueError(f"Overwriting panel {path}")
    panels[path] = Panel(component_name, sidebar_title, sidebar_icon, path, config, require_admin)


def async_remove_panel(hass, frontend_url_path, *, warn_if_unknown=True):
    if hass.data.setdefault(DATA_PANELS, {}).pop(frontend_url_path, None) is not None:
        hass.panel_removals += 1


def async_panel_exists(hass, frontend_url_path):
    return frontend_url_path in hass.data.get(DATA_PANELS, {})


async def async_register_custom_panel(
    hass, frontend_url_path, webcomponent_name, sidebar_title=None, sidebar_icon=None,
    js_url=None, module_url=None, embed_iframe=False, trust_external=False, config=None,
    require_admin=False, config_panel_domain=None,
):
    custom = {"name": webcomponent_name, "module_url": module_url, "embed_iframe": embed_iframe}
    async_register_built_in_panel(
        hass, "custom", sidebar_title=sidebar_title, sidebar_icon=sidebar_icon,
        frontend_url_path=frontend_url_path, config={**(config or {}), "_panel_custom": custom},
        require_admin=require_admin,
    )


def async_dispatcher_connect(hass, signal, target):
    targets = hass.signals.setdefault(signal, [])
    targets.append(target)

    def _remove():
        if target in targets:
            targets.remove(target)

    return _remove


def async_dispatcher_send(hass, signal, *args):
    for target in list(hass.signals.get(signal, [])):
        target(*args)


def websocket_command(schema):
    def decorate(fn):
        fn.ws_type = schema["type"]
        return fn

    return decorate


def require_admin(fn):
    @wraps(fn)
    async def guarded(hass, connection, msg):
        if not connection.user.is_admin:
            connection.send_error(msg["id"], "unauthorized", "Admin required")
            return
        return await fn(hass, connection, msg)

    return guarded


def async_register_command(hass, handler):
    hass.ws_commands[handler.ws_type] = handler


class Store:
    def __init__(self, hass, version, key):
        self._hass, self._key = hass, key

    async def async_load(self):
        return self._hass.storage.get(self._key)

    async def async_save(self, data):
        self._hass.storage[self._key] = data


class HomeAssistant:
    pass


class ServiceCall:
    pass


class ConfigEntryState(Enum):
    NOT_LOADED = "not_loaded"
    LOADED = "loaded"
    SETUP_ERROR = "setup_error"


class ConfigEntry:
    def __init__(self, entry_id, data, options):
        self.entry_id = entry_id
        self.data = data
        self.options = options
        self.disabled_by = None
        self.state = ConfigEntryState.NOT_LOADED
        self.setup_lock = asyncio.Lock()
        self.update_listeners = []
        self._on_unload = []

    def add_update_listener(self, listener):
        self.update_listeners.append(listener)
        return lambda: self.update_listeners.remove(listener)

    def async_on_unload(self, func):
        self._on_unload.append(func)

    def run_on_unload(self):
        while self._on_unload:
            self._on_unload.pop()()


async def async_get_integration(hass, domain):
    manifest = json.loads(INTEGRATION_MANIFEST.read_text(encoding="utf-8"))
    assert domain == manifest["domain"]
    return types.SimpleNamespace(manifest=manifest)


_module("voluptuous", Required=lambda key: key, Optional=lambda key, **kw: key, Any=lambda *a: a, In=lambda choices: choices)
_module("homeassistant")
_module("homeassistant.components")
_module(
    "homeassistant.components.frontend",
    DATA_PANELS=DATA_PANELS,
    async_register_built_in_panel=async_register_built_in_panel,
    async_remove_panel=async_remove_panel,
    async_panel_exists=async_panel_exists,
)
_module("homeassistant.components.panel_custom", async_register_panel=async_register_custom_panel)
_module("homeassistant.components.http", StaticPathConfig=lambda *a: a)
_module(
    "homeassistant.components.websocket_api",
    websocket_command=websocket_command,
    require_admin=require_admin,
    async_response=_identity,
    async_register_command=async_register_command,
    event_message=lambda msg_id, event: {"id": msg_id, "type": "event", "event": event},
)
_module("homeassistant.config_entries", ConfigEntry=ConfigEntry)
_module("homeassistant.exceptions", HomeAssistantError=type("HomeAssistantError", (Exception,), {}))
_module("homeassistant.core", HomeAssistant=HomeAssistant, ServiceCall=ServiceCall, callback=_identity)
_module("homeassistant.loader", async_get_integration=async_get_integration)
_module("homeassistant.helpers")
_module("homeassistant.helpers.config_validation", config_entry_only_config_schema=lambda domain: None)
_module("homeassistant.helpers.entity_registry", async_get=lambda hass: types.SimpleNamespace(async_get=hass.registered_entities.get))
_module("homeassistant.helpers.event", async_track_time_interval=lambda hass, action, interval: lambda: None)
_module("homeassistant.helpers.typing", ConfigType=dict)
_module(
    "homeassistant.helpers.dispatcher",
    async_dispatcher_connect=async_dispatcher_connect,
    async_dispatcher_send=async_dispatcher_send,
)
_module("homeassistant.helpers.storage", Store=Store)

import custom_components.heating_panel as integration  # noqa: E402
from custom_components.heating_panel.const import DOMAIN, PANEL_URL_PATH, VERSION  # noqa: E402


class FakeConfigEntries:
    def __init__(self, hass):
        self.hass = hass
        self.entries: dict[str, ConfigEntry] = {}
        self.fail_setup = False
        self.unload_gate: asyncio.Event | None = None

    async def async_forward_entry_setups(self, entry, platforms):
        if self.fail_setup:
            raise RuntimeError("platform setup failed")

    async def async_unload_platforms(self, entry, platforms):
        if self.unload_gate is not None:
            await self.unload_gate.wait()
        return True

    async def async_setup(self, entry_id):
        entry = self.entries[entry_id]
        try:
            ok = await integration.async_setup_entry(self.hass, entry)
        except Exception:
            ok = False
        if not ok:
            entry.run_on_unload()
            entry.state = ConfigEntryState.SETUP_ERROR
            return False
        entry.state = ConfigEntryState.LOADED
        return True

    async def async_unload(self, entry_id):
        entry = self.entries[entry_id]
        if entry.state is not ConfigEntryState.LOADED:
            entry.state = ConfigEntryState.NOT_LOADED
            return True
        ok = await integration.async_unload_entry(self.hass, entry)
        if ok:
            entry.run_on_unload()
            entry.state = ConfigEntryState.NOT_LOADED
        return ok

    async def async_reload(self, entry_id):
        entry = self.entries[entry_id]
        async with entry.setup_lock:
            ok = await self.async_unload(entry_id)
            if not ok or entry.disabled_by:
                return ok
            return await self.async_setup(entry_id)

    async def async_set_disabled_by(self, entry_id, disabled_by):
        self.entries[entry_id].disabled_by = disabled_by
        return await self.async_reload(entry_id)

    async def async_remove(self, entry_id):
        entry = self.entries[entry_id]
        async with entry.setup_lock:
            await self.async_unload(entry_id)
        del self.entries[entry_id]

    def async_update_entry(self, entry, options):
        entry.options = options
        return [asyncio.create_task(listener(self.hass, entry)) for listener in entry.update_listeners]


class FakeConnection:
    def __init__(self):
        self.subscriptions = {}
        self.events = []
        self.results = []
        self.errors = []
        self.allow_errors = False
        self.user = types.SimpleNamespace(is_admin=True)
        self.last_result = None

    def send_message(self, msg):
        self.events.append(msg["event"])

    def send_result(self, msg_id, result=None):
        self.results.append(msg_id)
        self.last_result = result

    def send_error(self, msg_id, code, message):
        if not self.allow_errors:
            raise AssertionError(f"unexpected error {code}: {message}")
        self.errors.append((msg_id, code, message))


def _make_hass(config_dir: str):
    async def _executor(fn, *args):
        return fn(*args)

    async def _static_paths(paths):
        hass.static_paths.update((url, path) for url, path, _cache in paths)

    hass = HomeAssistant()
    hass.data = {}
    hass.signals = {}
    hass.storage = {}
    hass.states = {}
    hass.registered_entities = {}
    hass.ws_commands = {}
    hass.static_paths = {}
    hass.panel_removals = 0
    hass.config = types.SimpleNamespace(
        path=lambda *parts: str(Path(config_dir, *parts)),
        units=types.SimpleNamespace(temperature_unit="°C", pressure_unit="bar"),
    )
    hass.http = types.SimpleNamespace(async_register_static_paths=_static_paths)
    hass.services = types.SimpleNamespace(async_register=lambda domain, name, handler: None)
    hass.async_add_executor_job = _executor
    hass.config_entries = FakeConfigEntries(hass)
    return hass


class EntryLifecycleTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.hass = _make_hass(self._tmp.name)
        self.entry = ConfigEntry("entry1", {}, {"title": "Heating"})
        self.hass.config_entries.entries[self.entry.entry_id] = self.entry
        await integration.async_setup(self.hass, {})
        self.assertTrue(await self.hass.config_entries.async_setup(self.entry.entry_id))

    async def asyncTearDown(self):
        self._tmp.cleanup()

    def panel(self):
        return self.hass.data.get(DATA_PANELS, {}).get(PANEL_URL_PATH)

    async def update_options(self, options):
        await asyncio.gather(*self.hass.config_entries.async_update_entry(self.entry, options))

    async def transfer(self, command, **msg):
        conn = FakeConnection()
        await self.hass.ws_commands[f"heating_panel/{command}"](self.hass, conn, {"id": 1, **msg})
        return conn.last_result

    def test_panel_module_url_uses_manifest_version(self):
        manifest = json.loads(INTEGRATION_MANIFEST.read_text(encoding="utf-8"))
        self.assertEqual(
            self.panel().config["_panel_custom"]["module_url"],
            f"/heating_panel_static/heating-panel.js?v={manifest['version']}",
        )

    async def test_partial_export_import_with_shared_drawings_and_missing_links(self):
        mgr = self.hass.data[DOMAIN]
        panel = json.loads(mgr.project_path.read_text())
        panel["tabs"].append({"id": "another", "drawing": "water", "title": "Water again"})
        mgr.project_path.write_text(json.dumps(panel))
        library = mgr.project_path.parent / "drawings"
        draft = {"version": 1, "width": 100, "height": 100, "components": [
            {"id": "sensor", "type": "sensor", "props": {"t": {"avg": ["$inside", {"$": "outside"}]}}, "more": "detail"}
        ], "chips": [["chip", "Chip"]], "pipes": [{"kind": "water", "t": "$ignored", "active": "$active"}]}
        (library / "draft.json").write_text(json.dumps(draft))
        for slot in ("inside", "outside", "detail", "chip", "active", "ignored", "orphan"):
            await mgr.async_set_binding(slot, f"sensor.{slot}")

        all_drawings = await self.transfer("export", kind="project", include_bindings=False)
        self.assertIn("draft", all_drawings["drawings"])
        self.assertNotIn("bindings", all_drawings)
        selected = await self.transfer("export", kind="project", include_bindings=True, tabs=["water"], drawings=["draft"])
        self.assertEqual([tab["id"] for tab in selected["panel"]["tabs"]], ["water"])
        self.assertNotIn("home", selected["panel"])
        self.assertEqual(set(selected["drawings"]), {"water", "draft"})
        self.assertEqual(set(selected["bindings"]), {"inside", "outside", "detail", "chip", "active"})
        water = await self.transfer("export", kind="project", drawings=["water"], include_bindings=False)
        self.assertEqual([tab["id"] for tab in water["panel"]["tabs"]], ["water", "another"])

        self.hass.states["sensor.inside"] = object()
        self.hass.registered_entities["sensor.outside"] = object()
        selected["bindings"]["detail"] = "sensor.new_detail"
        selected["drawings"]["water"]["title"] = "Changed drawing"
        preview = await self.transfer("import", bundle=selected, mode="replace")
        self.assertIn("another", preview["tabs"]["remove"])
        self.assertEqual(preview["drawings"]["overwrite"], ["water"])
        self.assertEqual(preview["bindings"]["overwrite"], [
            {"slot": "detail", "before": "sensor.detail", "after": "sensor.new_detail"}
        ])
        self.assertEqual({row["slot"] for row in preview["missing_entities"]}, {"detail", "chip", "active"})
        self.assertEqual(mgr.bindings["detail"], "sensor.detail")
        self.assertTrue((library / "heating.json").exists())
        await self.transfer("import", bundle=selected, mode="replace", token=preview["token"])
        self.assertFalse((library / "heating.json").exists())
        self.assertEqual(mgr.layout["drawings"]["water"]["title"], "Changed drawing")
        self.assertEqual(mgr.bindings["detail"], "sensor.new_detail")
        self.assertEqual(mgr.bindings["orphan"], "sensor.orphan")
        self.assertEqual(mgr.bindings, (await mgr._store.async_load())["bindings"])

        preview = await self.transfer("import", bundle=all_drawings, mode="merge")
        self.assertIn("another", preview["tabs"]["add"])
        self.assertIn("heating", preview["drawings"]["add"])
        self.assertEqual(preview["bindings"], {"add": [], "overwrite": [], "remove": []})
        await self.transfer("import", bundle=all_drawings, mode="merge", token=preview["token"])
        self.assertEqual(mgr.bindings["detail"], "sensor.new_detail")
        self.assertTrue((library / "heating.json").exists())

    async def test_links_transfer_guards_admin_and_rejects_stale_preview(self):
        mgr = self.hass.data[DOMAIN]
        conn = FakeConnection()
        conn.allow_errors = True
        conn.user.is_admin = False
        for command in ("transfer_catalog", "export", "import"):
            await self.hass.ws_commands[f"heating_panel/{command}"](self.hass, conn, {"id": 1})
        self.assertEqual([error[1] for error in conn.errors], ["unauthorized"] * 3)
        self.assertFalse(conn.results)

        await mgr.async_set_binding("slot", "sensor.a")
        bundle = await self.transfer("export", kind="bindings", include_bindings=False)
        self.assertEqual(bundle, {"format": "heating_panel.bindings", "bindings": {"slot": "sensor.a"}})
        await mgr.async_set_binding("other", "sensor.b")
        preview = await self.transfer("import", bundle=bundle, mode="replace")
        self.assertEqual(preview["bindings"]["remove"], [{"slot": "other", "before": "sensor.b", "after": None}])
        await mgr.async_set_binding("other", "sensor.c")
        conn.user.is_admin = True
        await self.hass.ws_commands["heating_panel/import"](self.hass, conn, {
            "id": 2, "bundle": bundle, "mode": "replace", "token": preview["token"]
        })
        self.assertIn("Preview the import again", conn.errors[-1][2])
        self.assertEqual(mgr.bindings["other"], "sensor.c")
        before = mgr.project_path.read_bytes()
        preview = await self.transfer("import", bundle=bundle, mode="replace")
        await self.transfer("import", bundle=bundle, mode="replace", token=preview["token"])
        self.assertEqual(mgr.bindings, {"slot": "sensor.a"})
        self.assertEqual(mgr.project_path.read_bytes(), before)

    async def test_invalid_bundle_preview_refuses_bad_drawing_ids(self):
        mgr = self.hass.data[DOMAIN]
        bundle = await self.transfer("export", kind="project", include_bindings=False)
        bundle["drawings"]["../escape"] = bundle["drawings"]["water"]
        conn = FakeConnection()
        conn.allow_errors = True
        await self.hass.ws_commands["heating_panel/import"](self.hass, conn, {
            "id": 1, "bundle": bundle, "mode": "replace"
        })
        self.assertIn("Invalid drawing ID", conn.errors[-1][2])
        self.assertFalse((mgr.project_path.parent / "escape.json").exists())

    def break_project(self) -> Path:
        """Make the demo a real project, delete the home tab's drawing file and add an
        unreadable and an invalid draft."""
        mgr = self.hass.data[DOMAIN]
        panel = json.loads(mgr.project_path.read_text())
        del panel["demo"]
        mgr.project_path.write_text(json.dumps(panel))
        library = mgr.project_path.parent / "drawings"
        (library / "home.json").unlink()
        (library / "bad.json").write_text("{ not json")
        (library / "old.json").write_text(json.dumps({"version": 2, "width": 10, "height": 10, "components": []}))
        return library

    def assertProblemsName(self, problems, *texts):
        for text in texts:
            self.assertTrue(any(text in problem for problem in problems), f"{text!r} not in {problems}")

    async def test_export_leaves_out_and_reports_broken_parts_of_the_current_project(self):
        self.break_project()
        listing = await self.transfer("transfer_catalog")
        self.assertEqual([tab["id"] for tab in listing["tabs"]], ["heating", "water"])
        self.assertEqual([item["id"] for item in listing["drawings"]], ["heating", "water"])
        self.assertProblemsName(listing["problems"], "bad.json", "Drawing 'old'", "Tab 'home'")

        bundle = await self.transfer("export", kind="project", include_bindings=True)
        self.assertEqual([tab["id"] for tab in bundle["panel"]["tabs"]], ["heating", "water"])
        self.assertNotIn("home", bundle["panel"])
        self.assertEqual(set(bundle["drawings"]), {"heating", "water"})
        water = await self.transfer("export", kind="project", tabs=["water"], include_bindings=False)
        self.assertEqual(set(water["drawings"]), {"water"})

    async def test_import_merges_into_and_replaces_a_broken_current_project(self):
        mgr = self.hass.data[DOMAIN]
        backup = await self.transfer("export", kind="project", include_bindings=False)
        library = self.break_project()

        preview = await self.transfer("import", bundle=backup, mode="merge")
        self.assertEqual(preview["drawings"]["add"], ["home"])
        self.assertProblemsName(preview["problems"], "bad.json", "Drawing 'old'", "Tab 'home'")
        await self.transfer("import", bundle=backup, mode="merge", token=preview["token"])
        self.assertTrue((library / "home.json").exists())
        self.assertEqual((library / "bad.json").read_text(), "{ not json")
        self.assertIn("home", mgr.layout["drawings"])

        broken = b"{ not json,"
        mgr.project_path.write_bytes(broken)
        conn = FakeConnection()
        conn.allow_errors = True
        await self.hass.ws_commands["heating_panel/import"](self.hass, conn, {"id": 1, "bundle": backup, "mode": "merge"})
        self.assertIn("Cannot read panel.json", conn.errors[-1][2])
        self.assertIn("use Replace", conn.errors[-1][2])
        self.assertEqual(mgr.project_path.read_bytes(), broken)

        preview = await self.transfer("import", bundle=backup, mode="replace")
        self.assertEqual(preview["drawings"]["remove"], ["bad", "old"])
        self.assertEqual(preview["problems"], [])
        await self.transfer("import", bundle=backup, mode="replace", token=preview["token"])
        self.assertEqual(sorted(path.stem for path in library.glob("*.json")), sorted(backup["drawings"]))
        self.assertEqual(mgr.errors, [])
        self.assertEqual([tab["id"] for tab in mgr.layout["tabs"]], [tab["id"] for tab in backup["panel"]["tabs"]])
        copies = [*mgr.project_path.parent.glob("panel.json.broken-*"), *library.glob("*.json.broken-*")]
        self.assertEqual({path.name.split(".broken-")[0]: path.read_bytes() for path in copies},
                         {"panel.json": broken, "bad.json": b"{ not json"})

    async def test_merge_into_the_demo_keeps_only_drafts_it_does_not_show(self):
        mgr = self.hass.data[DOMAIN]
        library = mgr.project_path.parent / "drawings"
        draft = {"version": 1, "width": 10, "height": 10, "components": []}
        (library / "mine.json").write_text(json.dumps(draft))
        bundle = {"format": "heating_panel.project", "panel": {
            "version": 1, "home": "boiler", "header": {"clock": "$boiler_time"},
            "tabs": [{"id": "boiler", "drawing": "boiler", "title": "Boiler"}],
        }, "drawings": {"boiler": draft}}

        preview = await self.transfer("import", bundle=bundle, mode="merge")
        self.assertEqual(preview["tabs"], {"add": ["boiler"], "overwrite": [], "remove": ["heating", "home", "water"]})
        self.assertEqual(preview["drawings"], {"add": ["boiler"], "overwrite": [], "remove": ["heating", "home", "water"]})
        await self.transfer("import", bundle=bundle, mode="merge", token=preview["token"])
        self.assertEqual(json.loads(mgr.project_path.read_text()), bundle["panel"])
        self.assertEqual(sorted(path.stem for path in library.glob("*.json")), ["boiler", "mine"])
        self.assertEqual([tab["id"] for tab in mgr.layout["tabs"]], ["boiler"])

    async def test_merge_of_a_drafts_only_bundle_keeps_the_demo_and_adds_the_drafts(self):
        mgr = self.hass.data[DOMAIN]
        library = mgr.project_path.parent / "drawings"
        (library / "draft.json").write_text(json.dumps({"version": 1, "width": 10, "height": 10, "components": []}))
        bundle = await self.transfer("export", kind="project", drawings=["draft"], include_bindings=False)
        self.assertEqual(bundle["panel"]["tabs"], [])
        (library / "draft.json").unlink()
        before = mgr.project_path.read_bytes()

        conn = FakeConnection()
        conn.allow_errors = True
        await self.hass.ws_commands["heating_panel/import"](self.hass, conn, {"id": 1, "bundle": bundle, "mode": "replace"})
        self.assertIn("Import it with Add / merge", conn.errors[-1][2])

        preview = await self.transfer("import", bundle=bundle, mode="merge")
        unchanged = {"add": [], "overwrite": [], "remove": []}
        self.assertEqual((preview["tabs"], preview["panel"]), (unchanged, unchanged))
        self.assertEqual(preview["drawings"], {**unchanged, "add": ["draft"]})
        await self.transfer("import", bundle=bundle, mode="merge", token=preview["token"])
        self.assertEqual(mgr.project_path.read_bytes(), before)
        self.assertTrue((library / "draft.json").exists())
        self.assertIs(mgr.layout["demo"], True)
        self.assertEqual([tab["id"] for tab in mgr.layout["tabs"]], ["home", "heating", "water"])

    async def test_transfer_names_the_symbolic_link_it_refuses(self):
        library = self.hass.data[DOMAIN].project_path.parent / "drawings"
        link = library / "linked.json"
        link.symlink_to(library / "water.json")
        conn = FakeConnection()
        conn.allow_errors = True
        await self.hass.ws_commands["heating_panel/transfer_catalog"](self.hass, conn, {"id": 1})
        self.assertIn(f"{link} is a symbolic link", conn.errors[-1][2])
        self.assertIn("does not follow links", conn.errors[-1][2])

    async def test_the_panel_and_its_designer_are_separate_versioned_static_modules(self):
        def served(url):
            path, _, query = url.partition("?")
            base, _, name = path.rpartition("/")
            self.assertEqual(query, f"v={VERSION}")
            return Path(self.hass.static_paths[base], name)

        config = self.panel().config
        viewer, designer = served(config["_panel_custom"]["module_url"]), served(config["designer_url"])
        self.assertEqual(viewer.parent, designer.parent)
        self.assertTrue(viewer.is_file())
        self.assertTrue(designer.is_file())
        self.assertNotEqual(viewer, designer)
        await self.update_options({"title": "Boiler room"})
        self.assertEqual(self.panel().config["designer_url"], config["designer_url"])

    async def test_options_reload_keeps_the_route_and_updates_open_panels(self):
        conn = FakeConnection()
        self.hass.ws_commands["heating_panel/subscribe"](self.hass, conn, {"id": 7})
        self.assertEqual(conn.events[-1]["title"], "Heating")

        await self.update_options({"title": "Boiler room", "read_only": False})

        self.assertEqual(self.hass.panel_removals, 0)
        self.assertEqual(self.panel().sidebar_title, "Boiler room")
        self.assertEqual(self.panel().component_name, "custom")
        self.assertIs(self.entry.state, ConfigEntryState.LOADED)
        self.assertEqual(conn.events[-1]["title"], "Boiler room")
        self.assertFalse(conn.events[-1]["read_only"])

        conn.subscriptions[7]()
        await self.update_options({"title": "Heating"})
        self.assertEqual(conn.events[-1]["title"], "Boiler room")

    def replace_panel_exists(self, replacement=None):
        """Swap frontend.async_panel_exists; None removes it like HA before 2026.7."""
        frontend = sys.modules["homeassistant.components.frontend"]
        self.addCleanup(setattr, frontend, "async_panel_exists", async_panel_exists)
        if replacement is None:
            del frontend.async_panel_exists
        else:
            frontend.async_panel_exists = replacement

    async def assert_options_reload_keeps_the_route(self):
        await self.update_options({"title": "Boiler room"})
        self.assertEqual(self.hass.panel_removals, 0)
        self.assertEqual(self.panel().sidebar_title, "Boiler room")
        self.assertIs(self.entry.state, ConfigEntryState.LOADED)

    async def test_options_reload_checks_the_route_with_async_panel_exists(self):
        calls = []

        def panel_exists(hass, frontend_url_path):
            calls.append(frontend_url_path)
            return async_panel_exists(hass, frontend_url_path)

        self.replace_panel_exists(panel_exists)
        await self.assert_options_reload_keeps_the_route()
        self.assertEqual(calls, [PANEL_URL_PATH])

    async def test_options_reload_keeps_the_route_without_async_panel_exists(self):
        self.replace_panel_exists()
        await self.assert_options_reload_keeps_the_route()

    async def test_disable_removes_the_panel_and_enable_restores_it(self):
        await self.hass.config_entries.async_set_disabled_by(self.entry.entry_id, "user")
        self.assertIsNone(self.panel())
        self.assertNotIn(DOMAIN, self.hass.data)

        await self.hass.config_entries.async_set_disabled_by(self.entry.entry_id, None)
        self.assertEqual(self.panel().sidebar_title, "Heating")
        self.assertIn(DOMAIN, self.hass.data)
        self.assertIs(self.entry.state, ConfigEntryState.LOADED)

    async def test_disable_during_an_options_reload_removes_the_panel(self):
        gate = self.hass.config_entries.unload_gate = asyncio.Event()
        reload_tasks = self.hass.config_entries.async_update_entry(self.entry, {"title": "Boiler room"})
        await asyncio.sleep(0)
        disable = asyncio.create_task(
            self.hass.config_entries.async_set_disabled_by(self.entry.entry_id, "user")
        )
        await asyncio.sleep(0)
        gate.set()
        await asyncio.gather(*reload_tasks, disable)

        self.assertIsNone(self.panel())
        self.assertNotIn(DOMAIN, self.hass.data)
        self.assertIs(self.entry.state, ConfigEntryState.NOT_LOADED)

    async def test_failed_setup_during_an_options_reload_removes_the_panel(self):
        self.hass.config_entries.fail_setup = True
        await self.update_options({"title": "Boiler room"})

        self.assertIsNone(self.panel())
        self.assertNotIn(DOMAIN, self.hass.data)
        self.assertIs(self.entry.state, ConfigEntryState.SETUP_ERROR)

        self.hass.config_entries.fail_setup = False
        self.assertTrue(await self.hass.config_entries.async_reload(self.entry.entry_id))
        self.assertEqual(self.panel().sidebar_title, "Boiler room")

    async def test_removing_the_entry_removes_the_panel(self):
        await self.hass.config_entries.async_remove(self.entry.entry_id)
        self.assertIsNone(self.panel())
        self.assertNotIn(DOMAIN, self.hass.data)

    def folder(self) -> Path:
        return Path(self._tmp.name, "heating_panel")

    def subscribe(self, msg_id=3) -> FakeConnection:
        conn = FakeConnection()
        self.hass.ws_commands["heating_panel/subscribe"](self.hass, conn, {"id": msg_id})
        return conn

    async def use_plain_layout(self, layout: dict) -> None:
        """Replace the demo project with a plain layout.json and reload."""
        for path in sorted(self.folder().rglob("*"), reverse=True):
            path.rmdir() if path.is_dir() else path.unlink()
        (self.folder() / "layout.json").write_text(json.dumps(layout), encoding="utf-8")
        self.assertTrue(await self.hass.config_entries.async_reload(self.entry.entry_id))

    async def test_first_start_installs_the_demo_project_as_one_file_per_drawing(self):
        self.assertTrue((self.folder() / "panel.json").exists())
        self.assertEqual(sorted(p.name for p in (self.folder() / "drawings").iterdir()), ["heating.json", "home.json", "water.json"])
        self.assertFalse((self.folder() / "layout.json").exists())
        self.assertIs(json.loads((self.folder() / "panel.json").read_text(encoding="utf-8"))["demo"], True)
        event = self.subscribe().events[-1]
        self.assertTrue(event["project"])
        self.assertIsNone(event["ignored_layout_file"])
        self.assertEqual(event["layout_file"], "heating_panel/panel.json")
        self.assertEqual([t["id"] for t in event["layout"]["tabs"]], ["home", "heating", "water"])
        self.assertEqual(sorted(event["layout"]["drawings"]), ["heating", "home", "water"])
        self.assertEqual(event["errors"], [])

    async def test_editor_saves_a_demo_as_a_project_in_read_only_mode(self):
        mgr = self.hass.data[DOMAIN]
        panel = self.folder() / "panel.json"
        drawing = self.folder() / "drawings" / "heating.json"
        draft = drawing.with_name("draft.json")
        draft.write_bytes(drawing.read_bytes())
        original = {p.relative_to(self.folder()): p.read_bytes() for p in (panel, drawing, draft)}
        await mgr.async_set_binding("room", "sensor.room")
        subscribers = [self.subscribe(), self.subscribe()]
        loaded = await self.transfer("editor_load")
        layout = loaded["layout"]
        self.assertIn("draft", layout["drawings"])
        self.assertIs(layout["demo"], True)
        layout["drawings"]["heating"]["title"] = "Test boiler"
        layout["drawings"]["renamed"] = layout["drawings"].pop("draft")
        saved = await self.transfer("editor_save", **loaded)
        self.assertNotEqual(saved["revision"], loaded["revision"])
        on_disk = json.loads(panel.read_bytes())
        self.assertNotIn("drawings", on_disk)
        self.assertNotIn("demo", on_disk)
        self.assertFalse(draft.exists())
        self.assertTrue(draft.with_name("renamed.json").exists())
        for conn in subscribers:
            self.assertEqual(len(conn.events), 2)
            event = conn.events[-1]
            self.assertTrue(event["read_only"])
            self.assertEqual(event["bindings"], {"room": "sensor.room"})
            self.assertEqual(event["layout"]["drawings"]["heating"]["title"], "Test boiler")
        self.assertEqual(self.hass.storage["heating_panel.bindings"], {"bindings": {"room": "sensor.room"}})
        backup, = (self.folder() / ".backup").iterdir()
        for name, previous in original.items():
            self.assertEqual((backup / name).read_bytes(), previous)
        reloaded = await self.transfer("editor_load")
        self.assertEqual(reloaded["revision"], saved["revision"])
        self.assertEqual(await self.transfer("editor_save", **reloaded), saved)
        self.assertEqual(list(backup.parent.iterdir()), [backup], "no backup for a no-op")

    async def test_editor_conflict_includes_new_drafts_and_overwrite_keeps_drawings_it_did_not_load(self):
        loaded = await self.transfer("editor_load")
        self.assertEqual(loaded["loaded"], ["heating", "home", "water"])
        loaded["layout"]["tabs"][0]["title"] = "Edited locally"
        conn = self.subscribe()
        conn.allow_errors = True
        panel = self.folder() / "panel.json"
        old_panel = panel.read_bytes()
        garage = self.folder() / "drawings" / "garage.json"
        external = {"version": 1, "width": 100, "height": 80, "components": []}
        garage.write_text(json.dumps(external), encoding="utf-8")
        conflict = await self.transfer("editor_save", **loaded)
        self.assertTrue(conflict["conflict"])
        self.assertEqual(len(conn.events), 1)
        self.assertEqual(panel.read_bytes(), old_panel)
        self.assertFalse((self.folder() / ".backup").exists())
        reload = await self.transfer("editor_load")
        self.assertEqual(reload["layout"]["drawings"]["garage"], external)
        self.assertEqual(reload["revision"], conflict["revision"])

        await self.hass.ws_commands["heating_panel/set_settings"](self.hass, conn, {"id": 2, "tabs": False})
        external_panel = panel.read_bytes()
        again = await self.transfer("editor_save", layout=loaded["layout"], revision=conflict["revision"], loaded=loaded["loaded"])
        self.assertTrue(again["conflict"])
        self.assertNotEqual(again["revision"], conflict["revision"])

        clash = json.loads(json.dumps(loaded["layout"]))
        clash["drawings"]["garage"] = clash["drawings"]["home"]
        await self.hass.ws_commands["heating_panel/editor_save"](
            self.hass, conn, {"id": 3, "layout": clash, "revision": again["revision"], "loaded": loaded["loaded"]}
        )
        self.assertIn("drawings/garage.json already exists, but the editor did not load it", conn.errors[-1][2])
        self.assertEqual(json.loads(garage.read_bytes()), external)

        saved = await self.transfer("editor_save", layout=loaded["layout"], revision=again["revision"], loaded=loaded["loaded"])
        self.assertNotIn("conflict", saved)
        self.assertEqual(saved["loaded"], ["heating", "home", "water"])
        self.assertEqual(conn.events[-1]["layout"]["tabs"][0]["title"], "Edited locally")
        self.assertFalse(conn.events[-1]["settings"]["tabs"], "the editor does not own navigation settings")
        self.assertEqual(json.loads(garage.read_bytes()), external, "Overwrite keeps a drawing the editor did not load")
        backup, = (self.folder() / ".backup").iterdir()
        self.assertEqual((backup / "panel.json").read_bytes(), external_panel)

    async def test_editor_overwrite_of_a_plain_layout_keeps_a_project_saved_meanwhile(self):
        layout = {"version": 1, "width": 100, "height": 80, "components": []}
        await self.use_plain_layout(layout)
        library = self.folder() / "drawings"
        library.mkdir()
        (library / "garage.json").write_text(json.dumps(layout), encoding="utf-8")
        loaded = await self.transfer("editor_load")
        self.assertEqual((loaded["layout"], loaded["loaded"]), (layout, []))

        panel = self.folder() / "panel.json"
        panel.write_text(json.dumps({"version": 1, "tabs": [{"id": "garage", "drawing": "garage"}]}), encoding="utf-8")
        project = {"version": 1, "tabs": [{"id": "main", "drawing": "main"}], "drawings": {"main": layout}}
        conflict = await self.transfer("editor_save", layout=project, revision=loaded["revision"], loaded=loaded["loaded"])
        self.assertTrue(conflict["conflict"])
        saved = await self.transfer("editor_save", layout=project, revision=conflict["revision"], loaded=loaded["loaded"])
        self.assertEqual(saved["loaded"], ["main"])
        self.assertEqual(sorted(p.name for p in library.iterdir()), ["garage.json", "main.json"])
        self.assertEqual(json.loads(panel.read_bytes())["tabs"], project["tabs"])

    async def test_editor_saves_the_configured_plain_layout_and_can_add_tabs(self):
        layout = {"version": 1, "width": 100, "height": 80, "components": [], "header": {"clock": "$time"}}
        plain = self.folder() / "boiler.json"
        old_bytes = json.dumps(layout).encode()
        plain.write_bytes(old_bytes)
        before = await self.transfer("editor_load")
        await self.update_options({"layout_file": "heating_panel/boiler.json"})
        conn = self.subscribe()
        conn.allow_errors = True
        await self.hass.ws_commands["heating_panel/editor_save"](self.hass, conn, {"id": 5, **before})
        self.assertEqual(conn.errors[-1][:2], (5, "editor_failed"))
        self.assertIn("configured layout file changed", conn.errors[-1][2])

        loaded = await self.transfer("editor_load")
        self.assertEqual(loaded["layout"], layout)
        edited = {**layout, "title": "Boiler room"}
        saved = await self.transfer("editor_save", layout=edited, revision=loaded["revision"], loaded=loaded["loaded"])
        self.assertEqual(json.loads(plain.read_bytes()), edited)
        self.assertEqual(conn.events[-1]["layout"], edited)
        self.assertFalse((self.folder() / "layout.json").exists())
        panel = self.folder() / "panel.json"
        self.assertTrue(json.loads(panel.read_bytes())["demo"])
        backup, = (self.folder() / ".backup").iterdir()
        self.assertEqual((backup / plain.name).read_bytes(), old_bytes)

        project = {"version": 1, "tabs": [{"id": "main", "drawing": "main"}], "header": edited["header"],
                   "drawings": {"main": {k: v for k, v in edited.items() if k != "header"}}}
        unseen = self.folder() / "drawings" / "main.json"
        unseen_bytes = b'{"version": 1, "components": []}'
        unseen.write_bytes(unseen_bytes)
        conflict = await self.transfer("editor_save", layout=project, revision=saved["revision"], loaded=saved["loaded"])
        await self.hass.ws_commands["heating_panel/editor_save"](
            self.hass, conn, {"id": 6, "layout": project, "revision": conflict["revision"], "loaded": saved["loaded"]}
        )
        self.assertEqual(conn.errors[-1][:2], (6, "editor_failed"))
        self.assertIn("drawings/main.json already exists, but the editor did not load it", conn.errors[-1][2])
        self.assertEqual(unseen.read_bytes(), unseen_bytes)
        self.assertTrue(json.loads(panel.read_bytes())["demo"])

        unseen.unlink()
        promoted = await self.transfer("editor_save", layout=project, revision=saved["revision"], loaded=saved["loaded"])
        self.assertTrue(conn.events[-1]["project"])
        self.assertEqual(conn.events[-1]["ignored_layout_file"], "heating_panel/boiler.json")
        library = {"heating", "home", "main", "water"}
        self.assertEqual(set(promoted["layout"]["drawings"]), library, "promotion preserves other drawings")
        self.assertEqual(set(promoted["loaded"]), library)
        self.assertEqual(promoted["warnings"], [])
        self.assertEqual(await self.transfer("editor_load"), promoted)
        promoted["layout"]["drawings"]["main"]["title"] = "Saved twice"
        again = await self.transfer("editor_save", **promoted)
        self.assertNotIn("layout", again)
        self.assertEqual({p.stem for p in (self.folder() / "drawings").glob("*.json")}, library)
        self.assertEqual(conn.events[-1]["layout"]["drawings"]["main"]["title"], "Saved twice")

    async def test_editor_opens_without_unreadable_drawings_and_never_changes_them(self):
        broken = self.folder() / "drawings" / "broken.json"
        broken_bytes = b'{"version": 1,'
        broken.write_bytes(broken_bytes)
        stub = broken.with_name("stub.json")
        stub_bytes = b'{"version": 1, "title": "Garage", "width": 800, "height": 600}'
        stub.write_bytes(stub_bytes)
        draft = broken.with_name("draft.json")
        draft.write_bytes(broken.with_name("home.json").read_bytes())
        loaded = await self.transfer("editor_load")
        self.assertEqual(sorted(loaded["layout"]["drawings"]), ["draft", "heating", "home", "water"])
        self.assertEqual(loaded["loaded"], ["draft", "heating", "home", "water"])
        self.assertEqual(len(loaded["warnings"]), 2)
        self.assertIn("drawings/broken.json is not a drawing the editor can open", loaded["warnings"][0])
        self.assertIn("drawings/stub.json is not a drawing the editor can open", loaded["warnings"][1])

        conn = self.subscribe()
        conn.allow_errors = True
        clash = json.loads(json.dumps(loaded["layout"]))
        clash["drawings"]["broken"] = clash["drawings"]["home"]
        await self.hass.ws_commands["heating_panel/editor_save"](self.hass, conn, {"id": 4, **loaded, "layout": clash})
        self.assertIn("drawings/broken.json already exists, but the editor did not load it", conn.errors[-1][2])

        del loaded["layout"]["drawings"]["draft"]
        forged = {**loaded, "loaded": [*loaded["loaded"], "broken", "stub"]}
        await self.transfer("editor_save", **forged)
        self.assertFalse(draft.exists())
        self.assertEqual(broken.read_bytes(), broken_bytes)
        self.assertEqual(stub.read_bytes(), stub_bytes)
        self.assertEqual(len((await self.transfer("editor_load"))["warnings"]), 2)

    async def test_editor_keeps_the_newest_ten_backups_after_a_successful_save(self):
        root = self.folder() / ".backup"
        old = [root / f"2020010{day}-000000-old" for day in range(1, 10)] + [root / f"2020011{day}-000000-old" for day in range(3)]
        for path in old:
            path.mkdir(parents=True)
        (root / "notes").mkdir()
        loaded = await self.transfer("editor_load")
        loaded["layout"]["drawings"]["home"]["title"] = "Backed up"
        await self.transfer("editor_save", **loaded)
        left = sorted(path.name for path in root.iterdir())
        self.assertEqual(len(left), 11)
        self.assertIn("notes", left)
        self.assertEqual(left[:9], [path.name for path in old[3:]])
        self.assertFalse(left[9].endswith("-old"), "the new backup is kept")

    async def test_editor_rejects_non_admins_and_invalid_drawing_ids(self):
        loaded = await self.transfer("editor_load")
        panel = self.folder() / "panel.json"
        original = panel.read_bytes()
        conn = FakeConnection()
        conn.user.is_admin = False
        conn.allow_errors = True
        await self.hass.ws_commands["heating_panel/editor_load"](self.hass, conn, {"id": 1})
        await self.hass.ws_commands["heating_panel/editor_save"](self.hass, conn, {"id": 2, **loaded})
        self.assertEqual([(i, c) for i, c, _ in conn.errors], [(1, "unauthorized"), (2, "unauthorized")])
        self.assertEqual(conn.results, [])

        conn.user.is_admin = True
        loaded["layout"]["drawings"]["../escape"] = loaded["layout"]["drawings"]["home"]
        await self.hass.ws_commands["heating_panel/editor_save"](self.hass, conn, {"id": 3, **loaded})
        self.assertEqual(conn.errors[-1][:2], (3, "editor_failed"))
        self.assertIn("Invalid drawing ID", conn.errors[-1][2])
        self.assertEqual(panel.read_bytes(), original)
        self.assertFalse((self.folder() / ".backup").exists())

    async def test_editor_restores_drawings_if_the_panel_write_fails(self):
        from custom_components.heating_panel import manager

        loaded = await self.transfer("editor_load")
        loaded["layout"]["drawings"]["home"]["title"] = "New drawing title"
        conn = self.subscribe()
        conn.allow_errors = True
        panel = self.folder() / "panel.json"
        drawing = self.folder() / "drawings" / "home.json"
        original = drawing.read_bytes()
        replace = manager._replace_bytes
        old_backups = [self.folder() / ".backup" / f"2020010{day}-000000-old" for day in range(1, 10)] + [
            self.folder() / ".backup" / f"2020011{day}-000000-old" for day in range(3)
        ]
        for path in old_backups:
            path.mkdir(parents=True)

        def fail_panel(path, data):
            if path == panel:
                raise OSError("Fake disk failure")
            replace(path, data)

        with patch.object(manager, "_replace_bytes", side_effect=fail_panel):
            await self.hass.ws_commands["heating_panel/editor_save"](self.hass, conn, {"id": 1, **loaded})
        self.assertEqual(conn.errors[-1], (1, "editor_failed", "Fake disk failure"))
        self.assertEqual(drawing.read_bytes(), original)
        self.assertTrue(all(path.is_dir() for path in old_backups), "a failed save removes no backups")
        self.assertEqual(len(conn.events), 1)
        self.assertEqual((await self.transfer("editor_load"))["revision"], loaded["revision"])

    async def test_project_settings_are_written_to_panel_json_and_reach_open_panels(self):
        conn = self.subscribe()
        self.assertEqual(conn.events[-1]["settings"], {"tabs": True, "gates": True, "tiles": True})
        await self.hass.ws_commands["heating_panel/set_settings"](self.hass, conn, {"id": 4, "tabs": False, "tiles": False})
        self.assertIn(4, conn.results)
        self.assertEqual(conn.events[-1]["settings"], {"tabs": False, "gates": True, "tiles": False})
        saved = json.loads((self.folder() / "panel.json").read_text(encoding="utf-8"))
        self.assertEqual(saved["settings"], {"tabs": False, "gates": True, "tiles": False})
        self.assertEqual([t["id"] for t in saved["tabs"]], ["home", "heating", "water"], "the rest of panel.json is kept")
        self.assertNotIn("drawings", saved)

        await self.update_options({"title": "Boiler room"})
        self.assertEqual(conn.events[-1]["settings"], {"tabs": False, "gates": True, "tiles": False})

    async def test_drawings_come_only_from_their_files_and_ids_stay_inside_the_folder(self):
        project = {
            "version": 1,
            "tabs": [
                {"id": "a", "drawing": "inline"}, {"id": "b", "drawing": "file"}, {"id": "c", "drawing": "missing"},
                {"id": "d", "drawing": "../secret"}, {"id": "e", "drawing": "broken"},
            ],
            "drawings": {"inline": {"title": "in panel.json"}, "file": {"title": "in panel.json"}},
        }
        (self.folder() / "panel.json").write_text(json.dumps(project), encoding="utf-8")
        (self.folder() / "drawings" / "file.json").write_text('{"title": "from the file"}', encoding="utf-8")
        (self.folder() / "drawings" / "broken.json").write_text("{", encoding="utf-8")
        (self.folder() / "secret.json").write_text('{"title": "outside"}', encoding="utf-8")
        await self.hass.data[DOMAIN].async_load_layout()
        snapshot = self.hass.data[DOMAIN].snapshot()
        self.assertEqual(snapshot["layout"]["drawings"], {"file": {"title": "from the file"}})
        self.assertEqual(len(snapshot["errors"]), 1)
        self.assertIn("drawings/broken.json is not valid JSON", snapshot["errors"][0])

    async def test_a_plain_layout_is_used_while_there_is_no_panel_json(self):
        layout = {"version": 1, "width": 100, "height": 80, "header": {"clock": "$t"}, "slots": {"t": {"label": "Time"}},
                  "components": [], "pipes": []}
        await self.use_plain_layout(layout)
        conn = self.subscribe()
        conn.allow_errors = True
        self.assertFalse(conn.events[-1]["project"])
        self.assertEqual(conn.events[-1]["layout"], layout)
        self.assertEqual(conn.events[-1]["settings"], {"tabs": True, "gates": True, "tiles": True})

        # Navigation settings live in panel.json only; a plain layout has none to change.
        await self.hass.ws_commands["heating_panel/set_settings"](self.hass, conn, {"id": 5, "gates": False})
        self.assertNotIn(5, conn.results)
        self.assertEqual([(msg_id, code) for msg_id, code, _ in conn.errors], [(5, "save_failed")])
        self.assertIn("need a project (heating_panel/panel.json)", conn.errors[0][2])
        self.assertNotIn("settings", self.hass.storage.get("heating_panel.bindings") or {})
        self.assertFalse((self.folder() / "panel.json").exists(), "no forced migration")
        self.assertNotIn("heating_panel/create_project", self.hass.ws_commands)

        # The designer saves panel.json and drawings/ next to layout.json; then the project is read.
        drawing = {k: v for k, v in layout.items() if k not in ("header", "slots")}
        (self.folder() / "drawings").mkdir()
        (self.folder() / "drawings" / "main.json").write_text(json.dumps(drawing), encoding="utf-8")
        (self.folder() / "panel.json").write_text(json.dumps({
            "version": 1, "home": "main", "tabs": [{"id": "main", "drawing": "main"}], "header": layout["header"],
        }), encoding="utf-8")
        await self.hass.ws_commands["heating_panel/reload"](self.hass, conn, {"id": 6})
        event = conn.events[-1]
        self.assertTrue(event["project"])
        self.assertEqual(event["layout_file"], "heating_panel/panel.json")
        self.assertEqual(event["layout"]["drawings"], {"main": drawing})
        self.assertEqual(event["ignored_layout_file"], "heating_panel/layout.json", "the panel says why layout.json is not shown")

    async def test_a_layout_file_next_to_the_demo_project_is_shown_instead(self):
        layout = {"version": 1, "width": 10, "height": 10, "components": []}
        (self.folder() / "layout.json").write_text(json.dumps(layout), encoding="utf-8")
        conn = self.subscribe()
        await self.hass.ws_commands["heating_panel/reload"](self.hass, conn, {"id": 4})
        event = conn.events[-1]
        self.assertFalse(event["project"])
        self.assertEqual(event["layout"], layout)
        self.assertEqual(event["layout_file"], "heating_panel/layout.json")
        self.assertIsNone(event["ignored_layout_file"])
        self.assertTrue((self.folder() / "panel.json").exists(), "the demo stays where it is")

        # The same for a custom layout file named in the options.
        (self.folder() / "boiler.json").write_text(json.dumps({**layout, "width": 20}), encoding="utf-8")
        await self.update_options({"title": "Heating", "layout_file": "heating_panel/boiler.json"})
        event = conn.events[-1]
        self.assertFalse(event["project"])
        self.assertEqual((event["layout_file"], event["layout"]["width"]), ("heating_panel/boiler.json", 20))

    async def test_stored_settings_from_before_are_ignored_and_only_bindings_are_saved(self):
        self.hass.storage["heating_panel.bindings"] = {"bindings": {"a": "sensor.a"}, "settings": {"tabs": False}}
        self.assertTrue(await self.hass.config_entries.async_reload(self.entry.entry_id))
        conn = self.subscribe()
        self.assertEqual(conn.events[-1]["bindings"], {"a": "sensor.a"})
        self.assertEqual(conn.events[-1]["settings"], {"tabs": True, "gates": True, "tiles": True})
        await self.hass.ws_commands["heating_panel/set_binding"](self.hass, conn, {"id": 4, "slot": "b", "entity_id": "sensor.b"})
        self.assertEqual(self.hass.storage["heating_panel.bindings"], {"bindings": {"a": "sensor.a", "b": "sensor.b"}})

    async def test_unknown_or_malformed_project_settings_fall_back_to_the_defaults(self):
        project = json.loads((self.folder() / "panel.json").read_text(encoding="utf-8"))
        project["settings"] = {"tabs": "no", "gates": False, "x": True}
        (self.folder() / "panel.json").write_text(json.dumps(project), encoding="utf-8")
        await self.hass.data[DOMAIN].async_load_layout()
        self.assertEqual(self.hass.data[DOMAIN].snapshot()["settings"], {"tabs": True, "gates": False, "tiles": True})


if __name__ == "__main__":
    unittest.main()
