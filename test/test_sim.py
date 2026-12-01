"""The Python simulator mirrors sim.js: hot draws of the water consumers run the fresh-water station."""
from __future__ import annotations

import importlib.util
import random
import unittest
from pathlib import Path
from unittest.mock import patch

SIM = Path(__file__).resolve().parents[1] / "custom_components" / "heating_panel" / "sim.py"
_spec = importlib.util.spec_from_file_location("heating_panel_sim", SIM)
sim_module = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(sim_module)


class HotShareTest(unittest.TestCase):
    def test_shower_hot_share_runs_the_station_and_counts_once(self):
        with patch.object(random, "random", return_value=0.99):  # no random taps, flushes or washbasin use
            sim = sim_module.HeatingSim()
            sim.s["tap"] = 0
            sim.minutes = 418  # the shower runs 07:00-07:10
            sim.tick()
        self.assertEqual(sim.s["showerFlow"], 9.0)
        self.assertGreater(sim.s["fwFlow"], 0)
        self.assertLess(sim.s["fwFlow"], 9.0)
        self.assertGreater(sim.s["vfw"], 0)
        self.assertAlmostEqual(sim.s["waterMainsFlow"], 9.0)

    def test_without_hot_draws_the_station_idles(self):
        with patch.object(random, "random", return_value=0.99):
            sim = sim_module.HeatingSim()
            sim.s["tap"] = 0
            sim.minutes = 598  # the washing machine (cold only) starts at 10:00
            sim.tick()
        self.assertEqual(sim.s["washerFlow"], 8.0)
        self.assertEqual(sim.s["fwFlow"], 0.0)


if __name__ == "__main__":
    unittest.main()
