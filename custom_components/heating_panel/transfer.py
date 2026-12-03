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
# Domestic water pipe kinds have a fixed colour, so their "t" is not a slot (HC.mediumColor).
WATER_PIPE_KINDS = ("water", "hotwater", "circulation")
STATIC_GEOMETRY_PROPS = {"tank": {"ports", "cornerRadius"}, "watersource": {"outlets"}}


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
            props = _items(component.get("props"))
            kind = component.get("type")
            if kind != "text":  # a text's props are all static
                static = STATIC_GEOMETRY_PROPS.get(kind, ()) if isinstance(kind, str) else ()
                walk([v for k, v in props.items() if k not in static])
            add(component.get("more"))
        for pipe in _list(drawing.get("pipes")):
            pipe = _items(pipe)
            for key in ("active", "speed", "pv", "t"):
                if key != "t" or pipe.get("kind") not in WATER_PIPE_KINDS:
                    walk(pipe.get(key))
        for chip in _list(drawing.get("chips")):
            if isinstance(chip, list) and chip:
                add(chip[0])
    return slots


def _drawing_problem(key: Any, drawing: Any) -> str | None:
    if not isinstance(key, str) or not SAFE_ID.fullmatch(key):
        return f"Invalid drawing ID: {key!r}."
    if not isinstance(drawing, dict) or not _version_one(drawing) or "tabs" in drawing:
        return f"Drawing {key!r} must be a version 1 drawing."
    if any(type(drawing.get(axis)) not in (int, float) or not drawing[axis] > 0 for axis in ("width", "height")):
        return f"Drawing {key!r} must have positive width and height."
    if not isinstance(drawing.get("components"), list):
        return f"Drawing {key!r} must contain a components list."
    return None


def validate_drawing(key: str, drawing: dict) -> None:
    if problem := _drawing_problem(key, drawing):
        raise ProjectError(problem)


def check_project(panel: dict, drawings: dict) -> tuple[dict, dict, list[str]]:
    """Split a project into the parts a bundle can carry and the problems with the rest.

    None in drawings marks a file that could not be read; its reader reports why.
    """
    problems: list[str] = []
    valid: dict = {}
    for key, drawing in drawings.items():
        if drawing is None:
            continue
        problem = _drawing_problem(key, drawing)
        if problem is None and key.casefold() in {item.casefold() for item in valid}:
            problem = f"Drawing {key!r} differs only by letter case from another drawing."
        if problem:
            problems.append(problem)
        else:
            valid[key] = drawing
    by_id = _tabs_by_id(panel, problems)
    tabs = []
    for key, tab in by_id.items():
        ref = tab.get("drawing")
        if isinstance(ref, str) and ref in valid:
            tabs.append(tab)
        else:
            problems.append(f"Tab {key!r} shows drawing {ref!r}, which is missing or invalid.")
    home = panel.get("home")
    if home is not None and (not isinstance(home, str) or home not in by_id):
        problems.append(f"Home tab {home!r} is not one of the tabs.")
    panel = {**panel, "tabs": tabs}
    if not isinstance(home, str) or home not in {tab["id"] for tab in tabs}:
        panel.pop("home", None)
    return panel, valid, problems


def _tabs_by_id(panel: dict, problems: list[str]) -> dict:
    """Tabs with a valid ID, by ID; malformed tabs and later duplicates are reported and left out."""
    tabs: dict = {}
    for tab in _list(panel.get("tabs")):
        key = _items(tab).get("id")
        if isinstance(key, str) and SAFE_ID.fullmatch(key) and key not in tabs:
            tabs[key] = tab
        else:
            problems.append(f"Invalid or duplicate tab ID: {key!r}.")
    return tabs


def catalog(panel: dict, drawings: dict, problems: list[str]) -> dict:
    return {
        "tabs": panel["tabs"],
        "drawings": [{"id": key, "title": drawing.get("title") or key} for key, drawing in drawings.items()],
        "problems": problems,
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
    if any(key in panel for key in ("drawings", "components", "pipes", "pipeStyle", "flow", "chips")):
        raise ProjectError("Drawing data belongs in the drawings section, not in the panel.")
    if not isinstance(drawings, dict) or not drawings:
        raise ProjectError("A project bundle must contain at least one drawing.")
    for key, drawing in drawings.items():
        validate_drawing(key, drawing)
    problems = check_project(panel, drawings)[2]
    if problems:
        raise ProjectError(problems[0])
    if bindings.keys() - used_slots(panel, drawings):
        raise ProjectError("A project bundle can only contain links for the slots it uses.")


def _diff(before: dict, after: dict) -> dict:
    return {
        "add": sorted(after.keys() - before.keys()),
        "overwrite": sorted(key for key in before.keys() & after.keys() if before[key] != after[key]),
        "remove": sorted(before.keys() - after.keys()),
    }


def plan_import(bundle: dict, mode: str, panel: dict, drawings: dict, bindings: dict,
                entity_exists, problems: list[str]) -> tuple[dict, dict, dict, dict]:
    """Return the proposed panel, drawing file changes (None removes a file), links and UI
    preview, without mutating inputs.

    None in drawings marks a current file that could not be read, and problems lists the
    read errors. A merge keeps the current project, so its preview reports the problems.
    A bundle without tabs only adds its drawings as drafts and leaves the panel as it is.
    Any other merge into the demo project keeps nothing of it but drafts its tabs do not show.
    """
    replace = mode == "replace"
    drafts_only = bundle["format"] == PROJECT_FORMAT and not bundle["panel"]["tabs"]
    old_tabs = _tabs_by_id(panel, [])
    kept_panel, kept_drawings = ({}, {}) if replace else (panel, drawings)
    if not replace and not drafts_only and panel.get("demo") is True:
        shown = {tab.get("drawing") for tab in old_tabs.values() if isinstance(tab.get("drawing"), str)}
        kept_panel, kept_drawings = {}, {key: value for key, value in drawings.items() if key not in shown}
    next_tabs, next_panel, next_drawings = old_tabs, panel, drawings
    if bundle["format"] == PROJECT_FORMAT:
        incoming = bundle["panel"]
        next_tabs = _tabs_by_id(kept_panel, [])
        next_tabs.update((tab["id"], tab) for tab in incoming["tabs"])
        if not next_tabs:
            raise ProjectError("This bundle has only draft drawings and no tabs. Import it with Add / merge "
                               "into a project that has tabs.")
        if not drafts_only:
            next_panel = {**incoming, **kept_panel}
            if "slots" in incoming and "slots" in kept_panel:
                next_panel["slots"] = {**_items(incoming["slots"]), **_items(kept_panel["slots"])}
            # An imported project is intentional, so it must take precedence over a legacy layout.json.
            next_panel.pop("demo", None)
            next_panel["tabs"] = list(next_tabs.values())
        next_drawings = {**kept_drawings, **bundle["drawings"]}
        folded = {key.casefold() for key in drawings}
        if any(key not in drawings and key.casefold() in folded for key in bundle["drawings"]):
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
        "problems": [] if replace else [*problems, *check_project(kept_panel, kept_drawings)[2]],
    }
    # Bind approval to the exact file, mode and current target, not just the list of IDs.
    try:
        data = json.dumps([bundle, mode, panel, drawings, bindings, preview], sort_keys=True, allow_nan=False)
    except (ValueError, RecursionError) as err:
        raise ProjectError("The transfer contains invalid or excessively nested JSON.") from err
    preview["token"] = hashlib.sha256(data.encode()).hexdigest()
    files = {key: value for key, value in next_drawings.items() if value is not None}
    files.update(dict.fromkeys(drawings.keys() - next_drawings.keys()))
    return next_panel, files, next_bindings, preview
