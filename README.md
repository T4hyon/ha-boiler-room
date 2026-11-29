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
    { "id": "pump_fw", "type": "pump", "x": 260, "y": 250, "more": "pump_fw",
      "props": { "on": "$pump_fw", "speed": { "$": "pump_fw_speed", "scale": 0.01 }, "dir": "up" } },
    { "id": "fws", "type": "hx", "x": 420, "y": 160, "props": { "primary": "$pump_fw" } }
  ],
  "pipes": [
    // drawn in order; a later pipe jumps over earlier ones it crosses
    { "from": "pump_fw.out", "to": "fws.primaryIn", "t": "$buffer_top", "active": "$pump_fw" },
    { "pts": [[1175,456],[1175,572]], "kind": "wire", "active": "$heat_pump",
      "pv": { "$": "hp_pv_share", "scale": 0.01 } }        // optional PV share: amber = PV, blue = grid
  ],
  "chips": [["pump_fw", "Fresh-water pump"]]       // quick-access buttons under the drawing
}
```

**Component types:** see the port table below. `more` names the slot whose entity opens
when the component is clicked. A `boiler` supports `fuel: "oil" | "gas"` and
`side: "left" | "right"`.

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

### Pipes and ports

Use `from` and `to` to name the ports that a pipe connects, as `<component id>.<port>`.
Component ids must not contain a dot; the reference splits at the first one, so the rest is
the port name (`buffer.coil1.in`). Port names are case-sensitive.
The router uses horizontal and vertical segments, leaving and approaching each port along
its outward axis. It prefers straight, L and Z routes; it adds a detour if the ports face
away. It does not avoid symbols automatically. To steer a route, add absolute drawing
coordinates in order, for example `"via": [[300, 195]]`.

| Component type | Port names |
|---|---|
| `pump` | `in`, `out`, rotated by `props.dir` (`right` by default, `down`, `left`, `up`) |
| `valve3`, `mixer` | `A` (left), `B` (right), `AB` (bottom) |
| `valve2`, `collector`, `radiator`, `tap` | `in`, `out` (tap: `in` only; `props.mirror` moves it to the right) |
| `boiler` | `flow`, `return`, on the side set by `props.side` (right by default) |
| `heatpump` | `flow`, `return`, `power` (wire, optional) |
| `hx` | `primaryIn`, `primaryOut`, `secondaryIn`, `secondaryOut`; `props.mirror: true` swaps sides |
| `tank` | `left@0.33`/`right@0.33` (fraction of body height), `top@0.5`/`bottom@0.5` (fraction of body width), `coil1.in`/`coil1.out`, `coil2.in`/`coil2.out`, `heater` (wire, when fitted) |
| `pv`, `regulator` | `out` and `aux` for `pv`; `left` and `right` for `regulator` (all wires, optional) |
| `vessel` | `port` (bottom) |
| `junction` | `port`, with no preferred direction |
| `badge`, `gauge`, `housing` | No ports |

Tank fractions run from 0 to 1, measured from the top for side ports and from the left for
top/bottom ports. Coil ports follow the configured side and height of the coil in `props.coils`
(first coil = `coil1`; `in` is the start, `out` the end). Use literal values, not entity
bindings, for geometry that determines a port. `HC.ports` and `HC.resolvePort` in
`src/components.js` define the attachment points.

For a tee or branch, add a component such as
`{ "id": "return_tee", "type": "junction", "x": 680, "y": 800 }` and end each
connecting pipe at `return_tee.port`. The junction dot is centred at `(x, y)`. Pipes that
cross without meeting still get a hop on the later pipe; shared endpoints do not hop.

A pipe or wire can instead use `pts: [[x, y], …]` for an exact orthogonal path. Existing
layouts remain valid. Absolute endpoints need not name a port, which is useful for an
intentional free end such as the demo's incoming cold-water line. An absolute endpoint at
a junction or exactly on a port still counts as a connection. Auto-routed pipes do not leave
or enter a junction along a side that another attached pipe already uses. Absolute pipes
claim their sides first, then routed pipes whose leg next to the junction (up to the nearest
`via` point or the far port) has the fewest bends, so a straight main line keeps its side
even when a branch is listed before it. Routes are still drawn in list order.

Layout validation reports **errors** for dotted component ids, unknown port references,
missing `from`/`to` endpoints, unroutable pipes, and junctions with fewer than two attached
ends. It reports **warnings** for required fixed ports with no pipe, e.g. a pump `in` or a
`valve3` `B`. Optional ports are marked in `HC.ports`: power wires (`heatpump.power`,
`pv.out`/`pv.aux`, `regulator.left`/`right`). Tank ports (sides, coils, heater) depend on
the tank's geometry and are never required. The panel shows warnings in a yellow banner.

## Development

```bash
node --test                    # routing, port geometry and layout validation (Node.js 18+)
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
- [x] Port-referenced pipes (`from`/`to` ports, automatic routing, junctions)
- [ ] Standalone layout designer (static web app; import/export)
- [ ] Housing `members` and topology-derived flow
- [ ] Designer embedded in the panel (save directly)
- [ ] Automation rules (part 2)
- [ ] Publish to the Marketplace

See `CLAUDE.md` for design decisions and the reasoning behind them.

## License

This project is licensed under the [MIT License](LICENSE).
