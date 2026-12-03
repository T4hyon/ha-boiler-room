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


if __name__ == "__main__":
    unittest.main()
