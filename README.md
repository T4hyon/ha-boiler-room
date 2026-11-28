# Heating Panel for Home Assistant

An animated hydraulic schematic of your heating system as a Home Assistant sidebar panel:
pumps with speed rings, valves, buffer and DHW tanks with temperature gradients, solar
thermal, PV, boilers and heat pumps, with pipes that show flow direction and temperature.

> Status: early prototype (v0.2). The panel runs in the browser preview. The integration
> has not yet been run inside a real Home Assistant.

## How it works

```
/config/heating_panel/layout.json   the drawing: components, pipes, inputs ("slots")
            +                        no entity ids, so layouts can be shared
entity assignments                  chosen in the panel's setup mode, stored by HA
            ↓
heating_panel integration ──websocket──▶ panel in the browser ──▶ SVG
```

- **Layout file**: plain JSON in your config folder. Edit it by hand, then press
  *Reload layout file* (or call `heating_panel.reload`). Every open panel updates
  immediately, with no restart.
- **Slots**: every `"$name"` in the layout is an input. The panel works out what kind of
  entity each slot needs (temperature, on/off, %, power…) and offers a filtered picker.
- **Read-only option**: the panel shows values but switches nothing. Use it for the
  first test against a real system.
- **Simulator option**: creates a demo heating system with simulated entities, so you can
  try it without any hardware.

## Install (manual, for now)

1. Copy `custom_components/heating_panel` into `/config/custom_components/`.
2. Restart Home Assistant.
3. *Settings → Devices & services → Add integration → Heating Panel.*
   On first start, `/config/heating_panel/layout.json` is created from the demo layout.
4. Open **Heating** in the sidebar, click the wrench (admin only) and assign your entities.

Marketplace (HACS) installation will follow once the project is published.

## Options

| Option | Default | Meaning |
|---|---|---|
| Sidebar title | `Heating` | Name in the sidebar and panel header |
| Layout file | `heating_panel/layout.json` | Path relative to `/config` |
| Read-only | on | Clicking a component shows its values instead of opening controls |
| Temperature unit | auto | `°C`, `°F` or `K` for all labels; auto = Home Assistant unit system |
| Pressure unit | auto | `bar` or `psi`; auto = Home Assistant unit system |
| Simulator | off | Adds the simulated demo system (`sensor.heating_*`, `switch.heating_*`, …) |

Incoming values are converted to °C and bar internally (from °F, K, mbar, hPa, kPa, Pa, psi), so
colours and limits work regardless of how a sensor reports. **Limits in the layout file
(`min`, `max`, `relief`, `scaleMax`) are always in bar; temperatures in °C.**

## Layout format

```jsonc
{
  "version": 1,
  "width": 1310, "height": 850,                  // drawing units
  "header": { "clock": "$sim_time", "auto": "$auto" },   // optional
  "slots": { "buffer_top": { "label": "Buffer top" } },  // optional label overrides
  "components": [
    { "id": "pump_solar", "type": "pump", "x": 260, "y": 250, "more": "pump_solar",
      "props": { "on": "$pump_solar", "speed": { "$": "pump_solar_speed", "scale": 0.01 }, "dir": "up" } }
  ],
  "pipes": [
    // drawn in order; a later pipe jumps over earlier ones it crosses
    { "pts": [[176,56],[340,56],[340,370],[450,370]], "t": "$collector", "active": "$pump_solar" },
    { "pts": [[1175,456],[1175,572]], "kind": "wire", "active": "$heat_pump",
      "pv": { "$": "hp_pv_share", "scale": 0.01 } }        // optional PV share: amber = PV, blue = grid
  ],
  "chips": [["pump_solar", "Solar pump"]]       // quick-access buttons under the drawing
}
```

**Component types:** `pump`, `valve3`, `mixer`, `valve2`, `tank`, `collector`, `radiator`,
`boiler` (`fuel: "oil" | "gas"`, `side: "left" | "right"`), `heatpump`, `pv`, `badge`.
`more` names the slot whose entity opens when the component is clicked.

**Storage tanks (`tank`)** are configured, not chosen from separate symbols:

```jsonc
"props": {
  "w": 110, "h": 240, "label": "DHW 300 l",
  "sensors": { "top": "$dhw_top", "bottom": "$dhw_bottom" },   // any of top / mid / bottom
  "sensorStyle": "badge",                                      // badge (inside) | side | none
  "coils": [ { "t": "$hp_flow", "active": "$hp_dhw" },          // 0, 1 or 2 coils; y/turns/pitch optional
             { "t": "$collector", "active": "$pump_solar", "side": "right" } ],
  "heater": { "power": "$rod_power", "maxPower": 3000 }         // heating rod: "power" (W) -> ring fills by power,
                                                               // or "on" (relay) -> solid green ring
}
```

Only the listed sensors are drawn; the colour gradient uses those with values (one sensor = one colour).

**Bindings in `props`, `t` and `active`:**

| Form | Result |
|---|---|
| `"$slot"` | state of the assigned entity (`on`/`off` → true/false, numbers parsed, kW → W) |
| `{ "$": "slot", "scale": 0.01 }` | numeric value × scale (e.g. % → 0..1) |
| `{ "$": "slot", "map": { "buffer": "A", "dhw": "B" } }` | translate states |
| `{ "$": "slot", "eq": "dhw" }` / `"gt"` / `"lt"` | comparison → true/false |
| `{ "avg": ["$a", "$b"] }` | average of available values |
| `{ "all": ["$pump", { "$": "valve", "eq": "dhw" }] }` | all true |
| `{ "any": ["$a", "$b"] }` | at least one true |
| `{ "tc": "$slot" }` | temperature → colour |

Pipes must run horizontally or vertically. Pipe attachment points per component type are
listed in `HC.ports` in `src/components.js`.

## Development

```bash
node src/build.js              # builds the panel bundle + dist/preview.html + dist/gallery.html
open dist/preview.html         # panel in a mock HA shell, with simulator, setup mode and layout editor
cd dev && docker compose up -d # real Home Assistant on http://localhost:8123 with the integration mounted
```

```
custom_components/heating_panel/   integration (Python) + frontend/heating-panel.js (generated)
src/components.js                  SVG component library: state → SVG
src/panel-core.js                  <heating-panel> web component: slots, setup mode, motion engine
src/sim.js                         simulator for the preview (mirrors sim.py)
src/demo-layout.json               demo system, also shipped as default_layout.json
dev/                               docker-compose test server
```

## Roadmap

- [ ] First test against a real system (read-only)
- [ ] Port-referenced pipes (`from`/`to` ports, automatic routing, junctions)
- [ ] Standalone layout designer (static web app; import/export)
- [ ] Housing `members` and topology-derived flow
- [ ] Designer embedded in the panel (save directly)
- [ ] Automation rules (part 2)
- [ ] Publish to the Marketplace

See `CLAUDE.md` for design decisions and the reasoning behind them.
