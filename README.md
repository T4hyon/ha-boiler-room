# Heating Panel for Home Assistant

An animated hydraulic schematic of your heating system as a Home Assistant sidebar panel:
pumps with speed rings, valves, buffer and DHW tanks with temperature gradients, solar
thermal, PV, boilers and heat pumps, with pipes that show flow direction and temperature.

> Status: early prototype (v0.3). Tested in Home Assistant Core 2026.11.3 using the demo
> simulator and a separate unassigned layout. No live heating devices have been tested.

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
  "pipeStyle": { "cornerRadius": 8, "hopRadius": 9, "bridgeMerge": 24 }, // optional
  "slots": { "buffer_top": { "label": "Buffer top" } },  // optional label overrides
  "components": [
    { "id": "pump_fw", "type": "pump", "x": 260, "y": 250, "more": "pump_fw",
      "props": { "on": "$pump_fw", "speed": { "$": "pump_fw_speed", "scale": 0.01 }, "dir": "up" } },
    { "id": "fws", "type": "hx", "x": 420, "y": 160, "props": { "primary": "$pump_fw" } }
  ],
  "pipes": [
    // drawn in order; a later pipe jumps over earlier ones it crosses
    { "from": "pump_fw.out", "to": "fws.primaryIn", "t": "$buffer_top", "active": "$pump_fw", "radius": 4 },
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
  "sensorPos": { "top": 0.15 },                                 // optional sensor heights (0 = top, 1 = bottom);
                                                               // defaults top 0.2, mid 0.5, bottom 0.82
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
| `collector`, `radiator`, `tap` | `in`, `out` (tap: `in` only; `props.mirror` moves it to the right) |
| `valve2` | `in`, `out`, rotated by `props.dir` |
| `checkvalve` | `in`, `out`; `props.dir` rotates, `props.mirror` swaps sides before rotation |
| `meter` | `in`, `out`, rotated by `props.dir`; register stays upright |
| `watersource` | `out` on the right, at a height set by `props.kind` |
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
cross without meeting normally get a hop on the later pipe; shared endpoints do not hop.

### Domestic water supply and metering

In the designer, open **Water supply** for the three source presets, the check valve and
water meter. Select **water** as the kind of a cold-water pipe: it uses fixed light blue
(`#79c9f3`) instead of `t`, dims when idle, and still animates dots using `active` and `speed`.

| Component | Props and slots |
|---|---|
| `watersource` — house connection | `kind: "mains"` (default); optional `p` (pressure) and `t` (temperature) |
| `watersource` — well | `kind: "well"`; optional `level` (m; `mm`, `cm`, `in` and `ft` are converted, negative depths are shown as is) and `pumpOn` (on/off; shows the pump status ring) |
| `watersource` — cistern | `kind: "cistern"`; optional `fill` (0–100%) |
| `checkvalve` | Arrow points from `in` to `out`. Use an existing `valve2` for each shut-off, with its `open` slot. |
| `meter` | `reading` (cumulative volume); optional `flow`, `today`, `month`, `error` and `scan`. `showToday` and `showMonth` independently enable the corresponding chips. |

Every source draws its name; `label` replaces the default (`Mains`, `Well` or `Cistern`), e.g.
`"label": "Netz"`. On a source or check valve, optional `active` takes the same forms as a
pipe's `active` and animates the short internal pipe with the connected line. Without it,
that pipe stays idle, except in a well whose pump is running.

Bind cumulative readings and period totals in `mL`, `L`, `m³`/`m3`, `ft³`, `CCF`, or
`gal` (US gallons; `imp gal` is also supported). Rates can use those volume units per `s`,
`min`, `h` or `d`, e.g. `L/min` or `gal/d`. Unitless and literal values are treated as m³ or L/min respectively.
A meter is always read-only: click it to see the sample time, rate and
bound period totals. The seven-day chart uses daily Home Assistant Recorder statistics
for a directly bound register (normally a `total_increasing` water sensor). Today is
partial; missing days are not zero. Without suitable statistics the chart is omitted.

**Camera readers (e.g. AI-on-the-edge-device):** Bind the accepted cumulative register,
not the raw OCR candidate. Only accepted samples should advance the register and the
utility-meter entities used for Today and Month. The panel always shows
the bound register's value. Bind optional `error` to a binary problem sensor, or use a
mapping/comparison to turn a reader-specific status into a boolean (`true` = rejected). While
the reader reports an error, the register's digits (the last accepted value) are dimmed,
**Read error** is shown and meter motion stops. With no usable register value, the register
shows `–`.

**Freshness** is off by default. Set `freshness` (seconds) to show **Stale**, which
takes precedence over Read error, once the reader has not been heard from for that long.
The reader was last heard from at the newest of these times: the state of the optional
`scan` slot (bound to the reader's last-scan timestamp entity), and the `last_updated` and
`last_reported` times of the `scan`, `error` and `reading` entities. Home Assistant updates
`last_updated` only when the state changes. A register alone therefore looks stale whenever no
water is used, so bind `scan` (or a status entity that changes on every round) before you
enable freshness, and set the window above the scan interval. Use an accepted flow sensor,
or leave the rate blank; an absent rate is not a measured zero.

The simulator has separate mains and well shut-offs and a **mains-only** meter. A
non-return valve after the meter, on the mains branch upstream of the join, keeps well
water from flowing back into the mains. Try it in the preview: close the
mains shut-off before opening the well shut-off. The demo shows both a cold tap and the
DHW cold feed, but the upstream meter cannot separate hot-water use from other mains draw.
This is a schematic, not a plumbing design or a backflow interlock. The diagram does not
make a physical connection safe; verify mains separation and backflow protection against
local requirements with a qualified installer.

### Pipe corners and bridges

Set `pipeStyle` at the top level to style all pipes and wires. Settings are non-negative
numbers in drawing units, not entity bindings. A pipe or wire can override each setting:

| Layout (`pipeStyle`) | Per pipe | Default and effect |
|---|---|---|
| `cornerRadius` | `radius` | `0` keeps sharp corners. Try `8` for rounded turns. The actual radius is limited to half of each adjoining segment and reduced further as needed to keep crossings, tees and bridges clear. |
| `hopRadius` | `hopRadius` | `9` sets the height and half-length of a single hop when there is room. Hops shrink near ends or neighbouring hops. `0` disables hops. |
| `bridgeMerge` | `bridgeMerge` | Twice the effective hop radius plus `1`. Successive crossings on the same straight run merge into one wider bridge when their spacing is at or below this distance. The bridge rises like a hop, runs straight at hop height over every crossed pipe, then descends. `0` keeps distinct crossings separate. |

These settings change the drawn path (including flow dots), not port connections or waypoints.

A pipe or wire can instead use `pts: [[x, y], …]` for an exact orthogonal route before styling. Existing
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

## Layout designer

A standalone editor for `layout.json`. It needs no Home Assistant and no server: it is a
single HTML file that also works offline from disk.

```bash
node src/build.js        # writes dist/designer.html
open dist/designer.html  # or double-click it; any static web host works too
```

The designer opens with the demo system (or with your last drawing, which it keeps in the
browser's local storage). *New*, *Demo*, *Open…*, *Paste…* and dropping a file ask first
when the drawing has changes that you have not downloaded or copied yet.

![Designer: grouped palette with search; the buffer tank selected, with − / + steppers, the Grid / 1 px switch and sensor positions](docs/designer.jpg)
![Designer test mode: pumps and valves switched on, pipes show flow](docs/designer-test.jpg)

1. **Import**: *Open…* reads a `layout.json` file (you can also drop the file onto the
   page), *Paste…* takes the JSON text, *Demo* loads the demo system, *New* starts empty.
2. **Draw**:
   - Add parts from the palette: click one, or drag it onto the drawing. The palette is
     grouped in flow order: *Heat & energy sources* (boiler, heat pump, solar collector,
     PV panel, PV heater controller), *Storage & vessels* (storage tank, expansion vessel),
     *Pumps*, *Valves* (3-way, mixing, zone), *Heat transfer & consumers* (plate heat
     exchanger, radiator / heating circuit, tap), *Sensors & displays* (temperature badge,
     pressure gauge) and *Piping & layout* (junction, housing). All sections start open;
     click a section title to fold it. *Search parts* filters all sections by name (also
     e.g. `dhw`, `gas`, `tee`); <kbd>Esc</kbd> clears it.
   - Drag parts to move them; they snap to the grid (5, 10 or 20 units, or *Snap* off).
   - Connect by dragging from a port dot to another port. Open ports are amber. Drop on
     the edge of a tank to connect at that height (`buffer.left@0.33`). Drop on a pipe to
     add a junction (tee) there; the two halves keep the pipe's route until you move one of
     their ends. Dragging a junction moves it. To start a pipe from a junction, select it and
     drag its + handle (works on touch screens too), or <kbd>Alt</kbd>+drag the junction.
   - Select a pipe to steer it. Drag a ◆ on a segment to add a bend (`via`), drag a ● to
     move a bend, and double-tap it to remove it. Drag an end ring to reconnect that end.
   - Dragging a housing also moves the parts and bends inside its frame.
   - Pipes with an absolute route (`pts`) keep their points when parts move; edit them in
     the pipe's raw JSON.
3. **Properties**: the side panel shows the fields of the selected part or pipe: id, label,
   bindings (`$slot` or an expression such as `{ "$": "mixer", "gt": 0 }`), tank sensors,
   coils and heating rod, rotation, mirroring, pipe style overrides, and the raw JSON. With
   nothing selected it shows layout-wide pipe style, drawing size, *Fit to content*, header,
   chips and slot labels. Clear a pipe style field to inherit its default.
   - Positions and sizes (x, y, tank and housing `w`/`h`, coil `y`/`turns`/`pitch`, heating
     rod `y`, tank sensor positions, and the position of a pipe end on a tank side) have
     − / + buttons. These, the arrow keys and the mouse wheel (while the field has focus)
     step by one grid unit (coil `turns` by 1), so the result lies on the grid: a coil or tank
     port moves to the next grid line, even when the value is a fraction of the tank height.
     The note next to a fraction field shows the distance in drawing units. Switch *steps*
     to *1 px* for pixel-precise steps (each visit starts with grid steps), or hold
     <kbd>Alt</kbd> for a single 1 px step. You can still type any value; a decimal comma works too.
   - Tank sensors: *Sensor positions* sets the height of each sensor (`sensorPos`, 0 = top,
     1 = bottom). With the tank selected, you can also drag a sensor reading (badge or side
     style) up or down on the drawing; it snaps to the grid unless *Snap* is off.
4. **Test mode**: click pumps, valves, the boiler, the heat pump or a tap to switch them.
   Pipes show flow through their `active` expressions. Every input is listed with a test
   value you can change. Test values are not exported.
5. **Validation**: the list under the properties shows the same errors and warnings as the
   panel, plus parts outside the drawing area. Click a message to select the part.
6. **Export**: *Download* saves `layout.json`, *Copy* puts the JSON on the clipboard.

Shortcuts: <kbd>Delete</kbd> delete, <kbd>R</kbd> rotate (pump, shut-off valve, check
valve, water meter), <kbd>M</kbd> mirror (heat exchanger, tap, boiler side, check valve), <kbd>Ctrl</kbd>+<kbd>D</kbd> duplicate, arrow keys
nudge, <kbd>Ctrl</kbd>+<kbd>Z</kbd> / <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd> undo /
redo, <kbd>Ctrl</kbd>+wheel or pinch to zoom, <kbd>T</kbd> toggles test mode. Shift+drag on
an empty area selects a group. On a touch screen, drag on an empty area to pan.

**Load it into Home Assistant:** save the file as `/config/heating_panel/layout.json` (for
example with the File editor add-on), then press *Reload layout file* in the panel's setup
mode or call `heating_panel.reload`. Entities are not assigned in the designer: new parts
get slot names such as `$pump_1`, and you assign entities to them in the panel's setup
mode. Duplicated parts get fresh slot names (`$pump_2`, `$burner_2`), so each copy is
assigned on its own. Renaming a slot in the designer means assigning it again in Home Assistant.

## Development

```bash
node --test                    # layout, designer and panel lifecycle tests (Node.js 18+)
python3 -m unittest discover -s test  # config entry lifecycle against stubbed HA core (no HA install)
node src/build.js              # builds the panel bundle + dist/preview.html + dist/gallery.html + dist/designer.html
open dist/preview.html         # panel in a mock HA shell, with simulator, setup mode and layout editor
open dist/designer.html        # standalone layout designer
docker compose -f dev/docker-compose.yml up -d # real HA at http://localhost:8123
```

For a real-HA smoke test:

1. Create a local test user, add **Heating Panel** under **Settings → Devices & services**
   with **Simulator** enabled, and open **Heating**. Check that readings and flow animations
   change. At phone width, scroll horizontally to see the whole drawing.
2. In setup mode, assign a different entity to a slot. Edit the layout under `dev/config/`
   and call `heating_panel.reload` from **Developer tools → Actions**. Check that the open
   panel updates without refreshing, then restart HA and verify that the assignment remains.
3. Use **Configure** on the integration to change read-only mode and display units and
   toggle the simulator off and back on. Check the result in the open panel.
4. Watch `docker compose -f dev/docker-compose.yml logs -f` for errors, then run
   `docker compose -f dev/docker-compose.yml down`. HA's standard custom-integration
   warning is expected. The container's configuration persists under `dev/config/`.

The read-only setting affects controls in this panel, not entity permissions elsewhere in HA.
The diagram still rebuilds its SVG when displayed values change; performance on wall tablets
has not been tested.

```
custom_components/heating_panel/   integration (Python) + frontend/heating-panel.js (generated)
src/components.js                  SVG component library: state → SVG
src/panel-core.js                  <heating-panel> web component: slots, setup mode, motion engine
src/designer-model.js              designer editing model (no DOM; shared with the tests)
src/designer-ui.js                 designer page: drawing, pointer input, panels
src/sim.js                         simulator for the preview (mirrors sim.py)
src/demo-layout.json               demo system, also shipped as default_layout.json
dev/                               docker-compose test server
```

## Roadmap

- [ ] First test against a real system (read-only)
- [x] Port-referenced pipes (`from`/`to` ports, automatic routing, junctions)
- [x] Standalone layout designer (static web app; import/export)
- [ ] Housing `members` and topology-derived flow
- [ ] Designer embedded in the panel (save directly)
- [ ] Automation rules (part 2)
- [ ] Publish to the Marketplace

See `CLAUDE.md` for design decisions and the reasoning behind them.

## License

This project is licensed under the [MIT License](LICENSE).
