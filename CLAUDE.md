# CLAUDE.md — Heating Panel

Context for coding sessions. Read this first; README.md covers usage and the layout format.

## What this is

A Home Assistant custom integration (`custom_components/heating_panel`) that adds a sidebar
panel showing an **animated hydraulic schematic** of a heating system: pumps, valves, storage
tanks, boilers, heat pump, solar thermal, PV, heat exchangers, with pipes that show flow
direction and temperature. Later: a layout designer and automation rules.

Owner: Sascha (embedded firmware engineer). Goal: run it on his own system first, then
publish via the Home Assistant Marketplace (formerly HACS). Work iteratively: small,
visible steps, then verify with screenshots before moving on.

## Architecture

```
/config/heating_panel/panel.json    project: tabs -> drawing ids, home, nav settings, header
/config/heating_panel/drawings/*.json  one drawing per file (components, pipes, slots). NO entity ids.
  (or a plain layout.json = one drawing, used while panel.json is absent or is the demo project, "demo": true)
            +
bindings (slot -> entity_id)        assigned in the panel's setup mode, stored via HA Store
            +
options (config entry)              title, layout_file, read_only, units, simulate
            ↓
integration (Python) ──websocket──▶ <heating-panel> web component ──▶ SVG in the browser
```

- **Rendering happens in the browser.** HA only stores and serves JSON.
- **Layout and bindings are separate on purpose**, so layouts are shareable (no personal
  entity ids) and editing the drawing never loses entity assignments.
- Websocket API (`websocket.py`): `heating_panel/get`, `/subscribe` (initial snapshot and
  updates to layout, bindings, and options), `/set_binding` (admin), `/reload` (admin),
  `/set_settings` (admin; navigation settings in panel.json), `/editor_load` and `/editor_save`
  (admin; layout designer), `/transfer_catalog`, `/export`, and `/import` (admin; portable
  projects and links). Service `heating_panel.reload`.
- Config entry + options flow (`config_flow.py`), `single_config_entry`. No YAML config.

### Frontend files (`src/`)

| File | Role |
|---|---|
| `components.js` | SVG component library. Pure functions `props → SVG string`. Units, colours, port resolution, orthogonal routing and hops. |
| `panel-core.js` | `<heating-panel>`: binding resolver, slot derivation, setup mode, validation, motion engine. |
| `sim.js` | Toy simulator for the preview. **Must mirror `custom_components/heating_panel/sim.py`.** |
| `states.js` | Gallery catalogue (component × state). |
| `demo-project.json`, `sim-bindings.json` | Demo project (one bundle) and simulator bindings; the build ships them as `default_project/` and `sim_bindings.json`. |
| `*-template.html`, `build.js` | `node src/build.js` → `custom_components/.../frontend/heating-panel.js` (panel), `frontend/heating-panel-designer.js` (designer, imported when an admin opens it), `dist/preview.html`, `dist/gallery.html`, `dist/designer.html`, `dist/svg/*`. |

`frontend/heating-panel.js`, `frontend/heating-panel-designer.js`, `default_project/` and `sim_bindings.json` in the integration
are **generated**. Edit `src/`, then rebuild.

## Design decisions (and why)

- **Atomic components + composition, not device-specific symbols.** There are too many
  hardware variants to cover with dedicated symbols. Special symbols only where the device
  has visible behaviour of its own (burner flame, heat-pump fan).
- **Internal pumps/valves are drawn as separate components**, grouped by a `housing`
  (dashed frame). Reasons: no combinatorial explosion, identical pump behaviour everywhere,
  1:1 mapping to HA entities, pumps must be graph nodes for topology-derived flow, and it
  matches how schematics are drawn.
- **Storage tank = one configurable symbol** (`tank`): sensors `{top, mid, bottom}` in any
  combination (the gradient uses those with values; one sensor = one colour), 0–2 coils,
  optional heating rod. Buffer and DHW tank are the same component; the difference
  (heating water vs drinking water) is only labelling.
- **Expansion vessel is drawn as a pressure display**: the vessel itself has no state, so
  its body *is* the gauge (rim colour red = heating, white = solar/DHW). A standalone `gauge`
  exists for pressures not tied to a vessel.
- **Pumps and heating rods: status ring.** The green ring fills with speed/power. Without a
  speed/power signal (relay), it is a solid ring. Red pulsing ring = fault. No status dot.
- **Idle = dimmed** (opacity 0.45) for every pipe without flow, including internal ones
  (boiler heat exchanger, tank coils, heat-pump stubs).
- **Power lines:** amber = PV, blue = grid, mixed = **stripes** in proportion. Never blend
  the colours: a blend reads as grey, i.e. "off". Unpowered = dark, no dots.
- **Units:** internally **°C, bar and W** for heating, **m³ and L/min** for metering. Heating values are normalised from the
  entity's unit (°F, K, mbar, hPa, kPa, Pa, psi, kW). Only the text on screen is converted
  (option: °C/°F/K, bar/psi, auto = HA unit system). Layout limits stay in bar/°C. Always
  show the full unit (`46.2°C`, not `46.2°`).
- **Motion engine:** variable-speed motion (impellers, fans, flow dots) is integrated in JS
  (`phase += rate × dt`, rate eased toward target, stable key per element). CSS animations
  with changing durations jumped on speed changes and re-renders. Constant animations
  (flames, pulses) stay CSS with clock-synced delays.
- **Missing values never crash the drawing:** an unassigned slot is `null`, shown as
  "–" in grey. A listed sensor without a value is different from "no sensor".
- **Read-only option (default on):** clicks show a value popover instead of HA's more-info.
- Naming: in code, `boiler` = fuel-fired heat generator; `tank` = storage (in German both
  are often called "Boiler").

## Layout format (current, v1)

See README.md for the full reference. Key points:
- `components[]`: `{id, type, x, y, more?, props}`. Bindings in props: `"$slot"`,
  `{ "$": slot, map|scale|eq|gt|lt }`, `{avg:[]}`, `{all:[]}`, `{any:[]}`, `{tc: …}`.
- `pipes[]`: `{from, to, via?:[[x,y],…], t, active, speed?, kind?: "pipe" | "water" | "hotwater" | "circulation" | "wire", pv?}`.
  `from` and `to` name component ports, e.g. `pump_fw.out` and `fws.primaryIn`.
  Orthogonal routes respect port directions; `via` steers them. Use a `junction` for
  a shared endpoint (no hop). By default, a later pipe hops over earlier ones it crosses.
  Legacy `{pts:[[x,y],…]}` remains supported.
- Slots are **derived** from where `$slot` is used (prop name → kind: temperature, binary,
  percent, power, pressure, number, state). This drives the filtered entity picker.
  `TYPE_PROP_KIND` overrides per component type (e.g. `tap.flow` is a number).

## Roadmap (agreed order)

1. **Port-referenced pipes** *(implemented)*. Pipes connect ports instead of coordinates:
   `{ "from": "pump_fw.out", "to": "fws.primaryIn", "via": [[x,y]] }`.
   - Port table per component type, including `dir` rotation and `mirror`. Variable
     geometry: `buffer.left@0.33` (side + height fraction), coil ports `coil1.in/out`.
   - Automatic orthogonal L/Z routing, leaving ports in their natural direction; `via`
     points to steer.
   - Explicit `junction` element for tees and branches.
   - Keep absolute `pts` working (backward compatibility, edge cases).
   - Convert the demo layout; validation reports unknown ports and open ends.
2. **Layout designer (standalone static web app)** *(implemented)*. No HA needed; shares `components.js`
   and the layout format. Palette, drag & drop, grid snap, rotate/mirror, a properties panel
   generated from the type, **connect by dragging port → port**, draggable bend points,
   junctions, housings, undo/redo, validation list, import/export (file + copy), test mode
   (click pumps/valves to see flow). Hosting: static (GitHub Pages); Docker/nginx optional.
   Entities are NOT assigned here; that stays in HA setup mode.
3. **Housing `members`** (auto-sized around member ids + padding) and **topology-derived
   heating flow** *(implemented)*: a graph from ports/pipes; pumps give direction, valves
   open/close paths. The computed active pipes and directions replace most manual `active` expressions (keep them
   as an optional override). This also powers the designer's test mode.
4. **Designer embedded in the panel** *(implemented)*: save the project (`panel.json` + `drawings/`) or
   layout file directly via websocket. Warn when the file changed underneath an open editor.
5. **Automation (part 2)**: rules like "pump X on when sensor A > …, off when sensor B
   reaches …", hysteresis, minimum run times, interlocks, priorities, fallback on
   `unavailable`, defined behaviour after restart. Run in the integration (Python), not
   the browser. Hardware safety (overheat cut-offs, frost protection) stays in hardware.
   First candidate: low-pressure notification.

Also open: replace full re-render per state change with in-place updates (performance on
wall tablets), and the first test against Sascha's real system (read-only), with his own
layout from his drawing.

## Build & test

```bash
node src/build.js                 # bundle + dist/preview.html + dist/gallery.html
open dist/preview.html            # panel in a mock HA shell (simulator, setup mode, layout editor, unit switches)
open dist/gallery.html            # all components × states
cd dev && docker compose up -d    # real HA on :8123 with the integration mounted
```

- **The integration ran in Home Assistant Core 2026.11.3** with the simulator and an
  unassigned layout. Live heating devices are still untested. For startup diagnostics,
  use `docker compose logs -f`.
- Verify visual changes with screenshots (e.g. Playwright + Chrome) at desktop width and
  about 420 px.
- When changing the simulator, change **both** `src/sim.js` and `sim.py`.
- When adding a component type: `components.js` (function + `HC` export + `HC.ports`),
  `panel-core.js` `TYPES` (+ `PROP_KIND` for new prop names), `states.js` (gallery),
  `designer-model.js` (`TITLES`, `PALETTE_GROUPS`, `SCHEMA`, `defaultProps`), README.

## Pitfalls seen so far

- Replacing code ranges by slicing between two markers deleted unrelated functions twice
  (vessel, gauge, regulator). Edit by exact function boundaries and check after edits that
  all `HC` exports still exist.
- `HC.place()` expects `viewBox="0 0 W H"`. Components must not use negative viewBox
  origins.
- Nested SVGs: gallery sizing must target `.art > svg` only.
- Pipes are drawn in list order; housings are drawn first (behind pipes) and are not clickable.

## Conventions

- Commits end with a `Co-Authored-By` line when written with Claude. English in code,
  comments and UI.
- License: MIT.
