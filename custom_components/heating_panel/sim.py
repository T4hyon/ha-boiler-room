"""Toy heating-system simulator. Mirrors sim.js used by the browser preview.

Not physics-accurate: it only produces plausible, changing numbers so the
panel has something to show. One tick = 2 simulated minutes.
"""
from __future__ import annotations

import math
import random
from typing import Callable


# Share of a shower, bathtub or washbasin draw that is hot water from the fresh-water station.
HOT_SHARE = 0.6


def _clamp(v: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, v))


class HeatingSim:
    def __init__(self) -> None:
        self.minutes = 9 * 60
        self.s = dict(col=34.0, bt=50.0, bm=40.0, bb=29.0, dt=46.0, db=31.0, boil=28.0, hpf=27.0, hpr=26.0,
                      out=3.0, flow=38.0, ret=31.0, cop=0.0, sun=0.0, pv=0.0,
                      vsol=0.0, vhc=0.0, vboil=0.0, radiatorPos=65, ph=1.6, ps=3.2,
                      rod=0.0, hpPv=0.0, tap=4, fwCirc=22.0, fwFlow=0.0, fwHot=25.0, fwCold=12.0, fwRet=25.0, vfw=0.0,
                      waterReading=128.437, waterToday=0.148, waterMainsFlow=0.0, waterWellFlow=0.0, waterColdFlow=0.0,
                      toilet=0, basin=0, toiletFlow=0.0, basinFlow=0.0, showerFlow=0.0, bathFlow=0.0, gardenFlow=0.0,
                      dishPower=0.0, dishFlow=0.0, washerPower=0.0, washerFlow=0.0, washerToday=0.0)
        self.a = dict(auto=True, psol=False, pboil=False, burner=False, hp=False, vhp="buffer", mix=50, phc=True, pcirc=False,
                      mainsOpen=True, wellOpen=False)
        self._listeners: list[Callable[[], None]] = []

    # --- listeners (entities call async_write_ha_state) ---
    def add_listener(self, cb: Callable[[], None]) -> Callable[[], None]:
        self._listeners.append(cb)
        return lambda: self._listeners.remove(cb)

    def notify(self) -> None:
        for cb in list(self._listeners):
            cb()

    # --- simple controller ("Auto mode") ---
    def control(self) -> None:
        s, a = self.s, self.a
        a["psol"] = s["col"] > s["bb"] + 3 if a["psol"] else s["col"] > s["bb"] + 7
        dhw_need = s["dt"] < 52 if (a["hp"] and a["vhp"] == "dhw") else s["dt"] < 45
        buf_need = s["bt"] < 47 if (a["hp"] and a["vhp"] == "buffer") else s["bt"] < 40
        a["hp"] = dhw_need or buf_need
        a["vhp"] = "dhw" if dhw_need else "buffer"
        a["burner"] = s["bt"] < 42 if a["burner"] else s["bt"] < 33
        a["pboil"] = a["burner"] or s["boil"] > s["bt"] + 4
        a["phc"] = s["out"] < 16
        # DHW circulation: 10 of every 30 min, 6–22 h
        a["pcirc"] = 360 <= self.minutes < 1320 and self.minutes % 30 < 10
        target = 40
        pos = _clamp((target - s["ret"]) / (s["bt"] - s["ret"]), 0, 1) if s["bt"] > s["ret"] + 1 else 1
        a["mix"] = round(pos * 100)

    def tick(self) -> None:
        s, a = self.s, self.a
        self.minutes = (self.minutes + 2) % 1440
        h = self.minutes / 60
        s["sun"] = max(0.0, math.sin(math.pi * (h - 6.5) / 12))
        s["out"] = 0.5 + 6 * s["sun"]
        s["pv"] = 6000 * s["sun"] * (0.85 + 0.15 * random.random()) if s["sun"] > 0.02 else 0.0
        if a["auto"]:
            self.control()

        # pump speeds (%): solar PWM follows the collector/buffer delta
        s["vsol"] = _clamp(30 + (s["col"] - s["bb"] - 3) * 7, 30, 100) if a["psol"] else 0.0
        s["vhc"] = _clamp(45 + (s["flow"] - 30) * 3, 35, 85) if a["phc"] else 0.0
        s["vboil"] = 100.0 if a["pboil"] else 0.0

        # collector
        s["col"] += s["sun"] * 1.7 - (s["col"] - s["out"]) * 0.012
        if a["psol"]:
            q = (s["col"] - s["bb"]) * 0.16
            s["col"] -= q
            s["bb"] += q * 0.2
            s["bm"] += q * 0.06

        # boiler
        if a["burner"]:
            s["boil"] += 2.4
        s["boil"] = min(78, s["boil"] - (s["boil"] - 18) * 0.012)
        if a["pboil"]:
            q = (s["boil"] - s["bt"]) * 0.12
            s["boil"] -= q
            s["bt"] += q * 0.16

        # heat pump
        if a["hp"]:
            sink = s["db"] if a["vhp"] == "dhw" else s["bm"]
            s["hpr"] = sink
            s["hpf"] = min(58, s["hpf"] + (sink + 7 - s["hpf"]) * 0.3)
            q = (s["hpf"] - sink) * 0.05
            if a["vhp"] == "dhw":
                s["dt"] += q * 0.7
                s["db"] += q * 0.5
            else:
                s["bm"] += q * 0.6
                s["bt"] += q * 0.45
            s["cop"] = max(1.6, 5.4 - (s["hpf"] - s["out"]) * 0.05)
        else:
            s["hpf"] += (20 - s["hpf"]) * 0.05
            s["hpr"] += (20 - s["hpr"]) * 0.05
            s["cop"] = 0.0

        # heating circuit (mixer + modulating radiator valve)
        s["radiatorPos"] = math.floor(_clamp(80 - 5 * s["out"], 35, 85) + 0.5) if a["phc"] else 0
        pos = a["mix"] / 100
        if a["phc"]:
            s["flow"] = s["ret"] + (s["bt"] - s["ret"]) * pos
            s["ret"] = s["flow"] - (s["flow"] - 21) * 0.2 * (s["radiatorPos"] / 100)
            draw = pos * (s["bt"] - s["ret"])
            s["bt"] -= draw * 0.035
            s["bm"] -= draw * 0.01
            s["bb"] += (s["ret"] - s["bb"]) * pos * 0.04
        else:
            s["flow"] += (22 - s["flow"]) * 0.05
            s["ret"] += (21 - s["ret"]) * 0.05

        # stratification, losses, hot-water draw
        s["bm"] += ((s["bt"] + s["bb"]) / 2 - s["bm"]) * 0.04
        if s["bm"] > s["bt"]:
            m = (s["bm"] + s["bt"]) / 2
            s["bt"], s["bm"] = m + 0.1, m
        if s["bb"] > s["bm"]:
            m = (s["bb"] + s["bm"]) / 2
            s["bm"], s["bb"] = m + 0.1, m
        for k in ("bt", "bm", "bb", "dt", "db"):
            s[k] -= (s[k] - 18) * 0.0015
        s["db"] += (s["dt"] - s["db"]) * 0.008
        if random.random() < 0.04:
            s["dt"] -= 1.2
            s["db"] -= 3
        s["db"] = min(s["db"], s["dt"])

        # fresh-water station: random tapping plus the hot share of the consumers; primary pump follows the flow
        if s["tap"] > 0:
            s["tap"] -= 1
        elif random.random() < 0.05:
            s["tap"] = 2 + random.randrange(5)
        supplied = a["mainsOpen"] != a["wellOpen"]
        consumers, hot_draw = self.consumers(supplied)
        tapping = s["tap"] > 0 and supplied
        if tapping or hot_draw > 0:
            s["fwFlow"] = (6 + random.random() * 6 if tapping else 0.0) + hot_draw
            s["fwHot"] = min(s["bt"] - 3, 50)
            s["fwRet"] = s["fwCold"] + 9
            s["bt"] -= 0.025 * s["fwFlow"]
            s["bb"] += (s["fwRet"] - s["bb"]) * 0.03
            s["vfw"] = _clamp(35 + s["fwFlow"] * 5, 30, 100)
        elif a["pcirc"]:
            s["fwFlow"] = 0.0
            s["vfw"] = 30.0
            s["fwHot"] += (min(s["bt"] - 4, 48) - s["fwHot"]) * 0.3
            s["fwRet"] += (s["fwHot"] - 2 - s["fwRet"]) * 0.3
            s["bt"] -= 0.01
        else:
            s["fwFlow"] = 0.0
            s["vfw"] = 0.0
            s["fwHot"] += (25 - s["fwHot"]) * 0.08
            s["fwRet"] += (25 - s["fwRet"]) * 0.08
        s["fwCirc"] += ((s["fwHot"] - 4 if a["pcirc"] else 22) - s["fwCirc"]) * 0.2

        # Only a single selected source supplies the toy circuit; this is not a hardware interlock.
        s["waterColdFlow"] = 4.2 if supplied and self.minutes % 18 < 4 else 0.0
        demand = s["waterColdFlow"] + s["fwFlow"] + consumers
        s["waterMainsFlow"] = demand if supplied and a["mainsOpen"] else 0.0
        s["waterWellFlow"] = demand if supplied and a["wellOpen"] else 0.0
        if not self.minutes:
            s["waterToday"] = 0.0
        s["waterReading"] += s["waterMainsFlow"] * 0.002
        s["waterToday"] += s["waterMainsFlow"] * 0.002

        # PV heating rod: surplus after house load and heat pump
        surplus = s["pv"] - 450 - (1800 if a["hp"] else 0)
        s["rod"] = min(3000, surplus) if (s["bt"] < 80 and surplus > 100) else 0.0
        if s["rod"]:
            s["bt"] += s["rod"] / 3000 * 0.35
            s["bm"] += s["rod"] / 3000 * 0.15
        s["hpPv"] = _clamp((s["pv"] - 450) / 1800, 0, 1) if a["hp"] else 0.0

        # pressures (bar): thermal expansion of the water + sensor noise
        s["ph"] = 1.35 + ((s["bt"] + s["bm"] + s["bb"]) / 3 - 30) * 0.012 + (random.random() - 0.5) * 0.02
        s["ps"] = 2.9 + (s["col"] - 20) * 0.012 + (0.15 if a["psol"] else 0) + (random.random() - 0.5) * 0.02

    def consumers(self, supplied: bool) -> tuple[float, float]:
        """Water consumers: fixed daily cycles and random short draws. Returns (cold, hot) flow (L/min).

        The hot share (HOT_SHARE) of shower, bathtub and washbasin comes from the fresh-water station.
        """
        s, m = self.s, self.minutes

        def within(start: int, length: int) -> bool:
            return start <= m < start + length

        if s["toilet"] > 0:
            s["toilet"] -= 1
        elif random.random() < 0.04:
            s["toilet"] = 1
        if s["basin"] > 0:
            s["basin"] -= 1
        elif 360 <= m < 1380 and random.random() < 0.06:
            s["basin"] = 1
        s["toiletFlow"] = 6.0 if supplied and s["toilet"] > 0 else 0.0
        s["basinFlow"] = 4.5 if supplied and s["basin"] > 0 else 0.0
        s["showerFlow"] = 9.0 if supplied and (within(420, 10) or within(1290, 10)) else 0.0
        s["bathFlow"] = 12.0 if supplied and within(1140, 14) else 0.0
        s["gardenFlow"] = 14.0 if supplied and within(1080, 30) else 0.0
        # Dishwasher 13:00 and 20:00, 90 min: heating phases draw 2 kW, water intake at the start of every 30 min.
        dish = m - 780 if within(780, 90) else m - 1200 if within(1200, 90) else -1
        s["dishPower"] = 0.0 if dish < 0 else 2000.0 if dish < 20 or 50 <= dish < 66 else 120.0
        s["dishFlow"] = 2.5 if supplied and dish >= 0 and dish % 30 < 2 else 0.0
        # Washing machine 10:00 and 17:00, 116 min: heating, washing, spin; intake at the start of every 40 min.
        wash = m - 600 if within(600, 116) else m - 1020 if within(1020, 116) else -1
        s["washerPower"] = 0.0 if wash < 0 else 2000.0 if wash < 20 else 500.0 if wash >= 106 else 300.0
        s["washerFlow"] = 8.0 if supplied and wash >= 0 and wash % 40 < 4 else 0.0
        if not m:
            s["washerToday"] = 0.0
        s["washerToday"] += s["washerFlow"] * 0.002
        hot = HOT_SHARE * (s["showerFlow"] + s["bathFlow"] + s["basinFlow"])
        return (s["toiletFlow"] + s["basinFlow"] + s["showerFlow"] + s["bathFlow"] + s["gardenFlow"]
                + s["dishFlow"] + s["washerFlow"] - hot), hot

    @property
    def sim_time(self) -> str:
        return f"{self.minutes // 60:02d}:{self.minutes % 60:02d}"
