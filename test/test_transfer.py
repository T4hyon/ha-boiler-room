"""Slots a portable project uses: transfer.py mirrors deriveSlots in panel-core.js."""
from __future__ import annotations

import importlib.util
import unittest
from pathlib import Path

TRANSFER = Path(__file__).resolve().parents[1] / "custom_components" / "heating_panel" / "transfer.py"
_spec = importlib.util.spec_from_file_location("heating_panel_transfer", TRANSFER)
transfer = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(transfer)


class UsedSlotsTest(unittest.TestCase):
    def test_text_props_and_tank_geometry_are_static(self):
        drawing = {"components": [
            {"id": "note", "type": "text", "props": {"text": "$5 per kWh", "color": "$red"}, "more": "room_t"},
            {"id": "tank", "type": "tank", "props": {
                "ports": {"a": {"label": "$x"}}, "cornerRadius": "$radius", "sensors": {"top": "$tank_top"},
            }},
        ]}
        self.assertEqual(transfer.used_slots({}, {"d": drawing}), {"room_t", "tank_top"})

    def test_well_outlet_count_is_static_but_level_and_legacy_pump_are_bindings(self):
        drawing = {"components": [{"id": "well", "type": "watersource", "props": {
            "kind": "well", "outlets": "$not_a_count", "level": "$depth", "pumpOn": "$well_pump",
        }}]}
        self.assertEqual(transfer.used_slots({}, {"d": drawing}), {"depth", "well_pump"})

    def test_domestic_water_pipes_ignore_t(self):
        pipes = [{"kind": kind, "t": f"${kind}_t", "active": f"${kind}_on"} for kind in ("pipe", "water", "hotwater", "circulation")]
        self.assertEqual(transfer.used_slots({}, {"d": {"components": [], "pipes": pipes}}),
                         {"pipe_t", "pipe_on", "water_on", "hotwater_on", "circulation_on"})


if __name__ == "__main__":
    unittest.main()
