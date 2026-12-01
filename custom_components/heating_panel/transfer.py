"""Portable project and links files, and side-effect-free import planning."""
from __future__ import annotations

import hashlib
import json
import re
from typing import Any

PROJECT_FORMAT = "heating_panel.project"
BINDINGS_FORMAT = "heating_panel.bindings"
# Drawing and tab ids are also file names and address parts.
SAFE_ID = re.compile(r"[A-Za-z0-9_-]+")
ENTITY_ID = re.compile(r"\w+\.\w+", re.ASCII)


class ProjectError(Exception):
    """A project operation that cannot be done; the message is for the user."""


def _items(value: Any) -> dict:
    return value if isinstance(value, dict) else {}


def _list(value: Any) -> list:
    return value if isinstance(value, list) else []


def used_slots(panel: dict, drawings: dict) -> set[str]:
    """Slot names consumed by drawings (including drafts) and the project header.

    Keep the expression and field traversal aligned with deriveSlots in panel-core.js.
    Labels are metadata, not slot uses.
    """
    slots: set[str] = set()

    def add(key: Any) -> None:
        if isinstance(key, str) and key:
            slots.add(key)

    def walk(value: Any) -> None:
        if isinstance(value, str) and value.startswith("$"):
            add(value[1:])
        elif isinstance(value, list):
            for item in value:
                walk(item)
        elif isinstance(value, dict):
            if "$" in value:
                add(value["$"])
            else:
                for key in ("avg", "all", "any", "tc"):
                    expr = value.get(key)
                    if expr or isinstance(expr, (dict, list)):
                        walk(expr)
                        return
                for item in value.values():
                    walk(item)

    walk(list(_items(panel.get("header")).values()))
    for drawing in drawings.values():
        for component in _list(drawing.get("components")):
            component = _items(component)
            walk(list(_items(component.get("props")).values()))
            add(component.get("more"))
        for pipe in _list(drawing.get("pipes")):
            pipe = _items(pipe)
            for key in ("active", "speed", "pv", "t"):
                if key != "t" or pipe.get("kind") != "water":
                    walk(pipe.get(key))
        for chip in _list(drawing.get("chips")):
            if isinstance(chip, list) and chip:
                add(chip[0])
    return slots


def catalog(panel: dict, drawings: dict) -> dict:
    return {
        "tabs": panel.get("tabs", []),
        "drawings": [{"id": key, "title": drawing.get("title") or key} for key, drawing in drawings.items()],
    }


def export_project(panel: dict, drawings: dict, bindings: dict, *, tabs: list | None,
                   drawing_ids: list | None, include_bindings: bool) -> dict:
    partial = tabs is not None or drawing_ids is not None
    if partial:
        drawing_ids = set(drawing_ids or [])
        tab_ids = set(tabs or [])
        if drawing_ids - drawings.keys() or tab_ids - {tab["id"] for tab in panel["tabs"]}:
            raise ProjectError("The selection has changed. Reopen Export & import and try again.")
        selected = [tab for tab in panel["tabs"] if tab["id"] in tab_ids or tab["drawing"] in drawing_ids]
        drawing_ids.update(tab["drawing"] for tab in selected)
        drawings = {key: value for key, value in drawings.items() if key in drawing_ids}
        if not drawings:
            raise ProjectError("Select at least one tab or drawing.")
        panel = {**panel, "tabs": selected}
        if panel.get("home") not in {tab["id"] for tab in selected}:
            panel.pop("home", None)
    slots = used_slots(panel, drawings)
    if partial and "slots" in panel:
        panel["slots"] = {key: value for key, value in _items(panel["slots"]).items() if key in slots}
    bundle = {"format": PROJECT_FORMAT, "panel": panel, "drawings": drawings}
    if include_bindings:
        bundle["bindings"] = {key: value for key, value in bindings.items() if key in slots}
    return bundle


def _version_one(value: dict) -> bool:
    return type(value.get("version")) is int and value["version"] == 1


def validate_bundle(bundle: dict) -> None:
    if bundle.get("format") not in (PROJECT_FORMAT, BINDINGS_FORMAT):
        raise ProjectError("Choose a Heating Panel project bundle or bindings.json file.")
    bindings = bundle.get("bindings", {})
    if not isinstance(bindings, dict) or any(
        not isinstance(key, str) or not key or not isinstance(entity, str) or not ENTITY_ID.fullmatch(entity)
        for key, entity in bindings.items()
    ):
        raise ProjectError("Bindings must map non-empty slot names to Home Assistant entity IDs.")
    if bundle["format"] == BINDINGS_FORMAT:
        if "bindings" not in bundle or "panel" in bundle or "drawings" in bundle:
            raise ProjectError("A links-only file must contain bindings, not a project.")
        return
    panel, drawings = bundle.get("panel"), bundle.get("drawings")
    if not isinstance(panel, dict) or not _version_one(panel) or not isinstance(panel.get("tabs"), list):
        raise ProjectError("A bundle must contain a version 1 panel with a tabs list.")
    if any(key in panel for key in ("drawings", "components", "pipes", "pipeStyle", "chips")):
        raise ProjectError("Drawing data belongs in the drawings section, not in the panel.")
    if not isinstance(drawings, dict) or not drawings:
        raise ProjectError("A project bundle must contain at least one drawing.")
    for key, drawing in drawings.items():
        if not isinstance(key, str) or not SAFE_ID.fullmatch(key):
            raise ProjectError(f"Invalid drawing ID: {key!r}.")
        if not isinstance(drawing, dict) or not _version_one(drawing) or "tabs" in drawing:
            raise ProjectError(f"Drawing {key!r} must be a version 1 drawing.")
        if any(type(drawing.get(axis)) not in (int, float) or not drawing[axis] > 0 for axis in ("width", "height")):
            raise ProjectError(f"Drawing {key!r} must have positive width and height.")
        if not isinstance(drawing.get("components"), list):
            raise ProjectError(f"Drawing {key!r} must contain a components list.")
    if len({key.casefold() for key in drawings}) != len(drawings):
        raise ProjectError("Drawing IDs must not differ only by letter case.")
    ids: set[str] = set()
    for tab in panel["tabs"]:
        key, ref = _items(tab).get("id"), _items(tab).get("drawing")
        if not isinstance(key, str) or not SAFE_ID.fullmatch(key) or key in ids:
            raise ProjectError(f"Invalid or duplicate tab ID: {key!r}.")
        if not isinstance(ref, str) or ref not in drawings:
            raise ProjectError(f"Tab {key!r} refers to a drawing not in the bundle.")
        ids.add(key)
    home = panel.get("home")
    if home is not None and (not isinstance(home, str) or home not in ids):
        raise ProjectError("The bundle's home tab must be included in the bundle.")
    if bindings.keys() - used_slots(panel, drawings):
        raise ProjectError("A project bundle can only contain links for the slots it uses.")


def _diff(before: dict, after: dict) -> dict:
    return {
        "add": sorted(after.keys() - before.keys()),
        "overwrite": sorted(key for key in before.keys() & after.keys() if before[key] != after[key]),
        "remove": sorted(before.keys() - after.keys()),
    }


def plan_import(bundle: dict, mode: str, panel: dict, drawings: dict, bindings: dict,
                entity_exists) -> tuple[dict, dict, dict, dict]:
    """Return the proposed files, links and UI preview, without mutating inputs."""
    replace = mode == "replace"
    old_tabs = {tab["id"]: tab for tab in panel.get("tabs", [])}
    next_tabs, next_panel, next_drawings = old_tabs, panel, drawings
    if bundle["format"] == PROJECT_FORMAT:
        incoming = bundle["panel"]
        next_tabs = {} if replace else dict(old_tabs)
        next_tabs.update((tab["id"], tab) for tab in incoming["tabs"])
        if not next_tabs:
            raise ProjectError("A project needs at least one tab. Import by merging, or choose a bundle with tabs.")
        next_panel = {**incoming} if replace else {**incoming, **panel}
        if not replace and "slots" in incoming:
            next_panel["slots"] = {**_items(incoming["slots"]), **_items(panel.get("slots"))}
        # An imported project is intentional, so it must take precedence over a legacy layout.json.
        next_panel.pop("demo", None)
        next_panel["tabs"] = list(next_tabs.values())
        next_drawings = {**({} if replace else drawings), **bundle["drawings"]}
        known_ids = drawings.keys() | next_drawings.keys()
        if len({key.casefold() for key in known_ids}) != len(known_ids):
            raise ProjectError("Drawing IDs must not differ only by letter case from existing IDs.")

    next_bindings = bindings
    if "bindings" in bundle:
        incoming = bundle["bindings"]
        next_bindings = dict(bindings)
        if replace:
            if bundle["format"] == BINDINGS_FORMAT:
                next_bindings.clear()
            else:
                for key in used_slots(bundle["panel"], bundle["drawings"]):
                    next_bindings.pop(key, None)
        next_bindings.update(incoming)

    changes = _diff(bindings, next_bindings)
    shared_tabs = old_tabs.keys() & next_tabs.keys()
    reordered = [key for key in old_tabs if key in shared_tabs] != [key for key in next_tabs if key in shared_tabs]
    preview = {
        "tabs": _diff(old_tabs, next_tabs),
        "tab_order": list(next_tabs) if reordered else [],
        "drawings": _diff(drawings, next_drawings),
        "panel": _diff({k: v for k, v in panel.items() if k != "tabs"},
                       {k: v for k, v in next_panel.items() if k != "tabs"}),
        "bindings": {action: [{"slot": key, "before": bindings.get(key), "after": next_bindings.get(key)}
                              for key in keys] for action, keys in changes.items()},
        "missing_entities": [{"slot": key, "entity_id": entity} for key, entity in sorted(bundle.get("bindings", {}).items())
                             if not entity_exists(entity)],
    }
    # Bind approval to the exact file, mode and current target, not just the list of IDs.
    try:
        data = json.dumps([bundle, mode, panel, drawings, bindings, preview], sort_keys=True, allow_nan=False)
    except (ValueError, RecursionError) as err:
        raise ProjectError("The transfer contains invalid or excessively nested JSON.") from err
    preview["token"] = hashlib.sha256(data.encode()).hexdigest()
    return next_panel, next_drawings, next_bindings, preview
