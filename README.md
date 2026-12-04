# Heating Panel for Home Assistant

An animated hydraulic schematic of your heating system as a Home Assistant sidebar panel:
pumps with speed rings, valves, buffer and DHW tanks with temperature gradients, solar
thermal, PV, boilers and heat pumps, with pipes that show flow direction and temperature.
Large systems can be split into tabs (for example *Home*, *Central station*, *Substation*),
linked by gates at pipe ends and summary tiles.

> Status: early prototype (v0.3). Tested in Home Assistant Core 2026.11.3 using the demo
> simulator and a separate unassigned layout. No live heating devices have been tested.

## How it works

```
/config/heating_panel/panel.json         tabs, home tab, navigation settings, header
/config/heating_panel/drawings/<id>.json one file per drawing: components, pipes, inputs ("slots")
            +                             no entity ids, so drawings can be shared
entity assignments                       chosen in the panel's setup mode, stored by HA
            ↓
heating_panel integration ──websocket──▶ panel in the browser ──▶ SVG
```

- **Project files**: plain JSON in your config folder. As a Home Assistant admin, use
  [Edit layout](#edit-in-home-assistant) in the Heating panel to edit and save directly.
  If you edit the files externally, press *Reload layout file* (or call `heating_panel.reload`).
  Either way, every open panel updates without a restart.
- **Plain layout**: a single `layout.json` (one drawing) still works as before and is shown
  as one tab, as long as there is no `panel.json` of your own next to it (the demo
  `panel.json` gives way to it). See
  [Tabs, drawings and navigation](#tabs-drawings-and-navigation) for turning it into a project.
- **Slots**: every `"$name"` in the layout is an input. The panel works out what kind of
  entity each slot needs (temperature, on/off, %, power…) and offers a filtered picker.
- **Read-only option**: the panel shows values but switches nothing. Admins can still edit
  the layout and assign its slots. Use read-only for a first test against a real system.
- **Simulator option**: creates a demo heating system with simulated entities, so you can
  try it without any hardware.

## Back up or move a project and its entity links

The drawing files contain slot names such as `$flow_temp`, not entity IDs. Setup mode
links each slot to an entity in Home Assistant's `/config/.storage/heating_panel.bindings`.
That mapping is shared across drawings: two drawings using the same slot name use the
same entity. Copying the project folder alone does not copy the links.

As a Home Assistant admin, open the Heating panel's cog menu → **Export & import**:

- **Download project** creates one `heating-panel-project.json` bundle. Choose the whole
  project (including unused draft drawings) or select tabs and drawings. Selecting a tab
  includes its drawing; selecting a drawing includes all tabs that show it. Gates and
  tiles pointing to omitted tabs are kept but won't navigate unless those tabs exist on
  the target. Leave **Include entity links** unchecked to share without the saved entity
  IDs; check it to include links for the selected drawings and the shared panel header.
  A standalone `layout.json` is exported as a one-tab project. Drawing files that cannot
  be read or are invalid, and tabs that show them, are left out and listed in the dialog.
- **Download links only** creates `bindings.json` with the entire mapping, including
  links no current drawing uses. Keep this file private if it contains personal entity IDs.
- To restore on another HA instance, choose either file and **Preview import**. **Add /
  merge** keeps existing items not in the file and overwrites conflicts listed in the
  preview. It keeps existing panel-wide settings and slot labels, filling in missing
  metadata from the file. **Replace** replaces the project's tabs and drawings, including
  removing drawings not in the file. A bundle with only draft drawings (no tabs) must be
  merged, and the dialog selects **Add / merge** for it: it adds just those drawings as
  drafts and leaves the current tabs, the demo's included, and panel settings unchanged.
  A bundle with no links leaves assignments untouched. When replacing with a bundle
  that includes links, only slots used by that bundle have their assignments replaced;
  replacing with `bindings.json` replaces all links without changing the project files.
- Review the additions, overwrites and removals, then apply. The preview flags entity IDs
  not found on the target. Their links are kept so they can work when the entities are
  added, or be reassigned in Setup. No restart is required.
- Problems in the current project, such as a tab whose drawing file is missing or a
  draft that is not valid JSON, do not block an import. A merge lists them in the
  preview and keeps them, except tabs with an invalid or duplicate ID, which it drops.
  A merge is refused while `panel.json` (or a plain `layout.json`) cannot be read.
  **Replace** does not depend on the current files, so it also restores a damaged
  project: it removes unreadable drafts not in the file. Before it overwrites or removes
  a file that cannot be read, it keeps a copy next to it as `<name>.broken-<timestamp>`.
- While the demo project created on first start is shown, the dialog suggests
  **Replace**. A merge of a bundle with tabs into the demo keeps none of its tabs,
  drawings, header or slot labels, only drafts its tabs do not show.
- Project transfer does not follow symbolic links. A linked `panel.json`, drawing file
  or `drawings` folder is refused with its path; replace the link with the real file.

## Install

### Home Assistant Marketplace (2026.11 or newer)

1. As an administrator, open **Settings → Marketplace → Add from link**. Connect
   GitHub when prompted.
2. Add [`T4hyon/ha-boiler-room`](https://github.com/T4hyon/ha-boiler-room). If asked
   for a type, choose **Integration**.
3. Find **Heating Panel** in the list, open it and select **Install**. If it is not
   listed, clear the search and any filters (including **Installed**) and check that
   the repository is listed under **Add from link → Added from links**.

After installation, **Settings → Updates** shows new versions and release notes.
Add-from-link repositories are checked via the GitHub connection every 48 hours;
no webhook is needed. Restart Home Assistant after installing an update. To receive
pre-releases, open the repository's device under **Settings → Devices & services →
Marketplace**, enable its disabled **Pre-release** entity, then turn on the switch.

### Manual alternative

Copy `custom_components/heating_panel` into `/config/custom_components/`, then
restart Home Assistant. For manual updates, replace that folder with the new version.
Keep your project files in `/config/heating_panel/`, not inside the integration folder.

### Set up Heating Panel

If setup did not open after installation, go to **Settings → Devices & services →
Add integration → Heating Panel**. On first start (no `panel.json` and no `layout.json`
yet), the integration creates a demo project in `/config/heating_panel/`: a *Home* tab
of tiles, a *Heating* schematic and a *Water* schematic, with their drawings in
`drawings/`. Its `panel.json` is marked `"demo": true`: once you put a `layout.json`
(or the configured layout file) there, the panel shows that instead. A project you
save in the designer has no demo mark.

Open **Heating** in the sidebar, click the wrench (admin only) and assign your entities.

## Options

| Option | Default | Meaning |
|---|---|---|
| Sidebar title | `Heating` | Name in the sidebar and panel header |
| Layout file | `heating_panel/layout.json` | Path relative to `/config`. Its folder also holds `panel.json` and `drawings/`; while a `panel.json` without the demo mark exists, the layout file is not read |
| Read-only | on | Clicking a component shows its values instead of opening controls |
| Temperature unit | auto | `°C`, `°F` or `K` for all labels; auto = Home Assistant unit system |
| Pressure unit | auto | `bar` or `psi`; auto = Home Assistant unit system |
| Simulator | off | Adds the simulated demo system (`sensor.heating_*`, `switch.heating_*`, …) |

Incoming values are converted to °C and bar internally (from °F, K, mbar, hPa, kPa, Pa, psi), so
colours and limits work regardless of how a sensor reports. **Limits in the layout file
(`min`, `max`, `relief`, `scaleMax`) are always in bar; temperatures in °C.**

## Tabs, drawings and navigation

A **project** splits the panel into tabs. It is stored in the folder of the layout file
(default `/config/heating_panel/`):

```jsonc
// panel.json
{
  "version": 1,
  "home": "home",                                   // the tab the panel opens first
  "tabs": [
    { "id": "home", "title": "Home", "icon": "mdi:home-thermometer", "drawing": "home" },
    { "id": "central", "title": "Central station", "icon": "mdi:fire", "drawing": "central" },
    { "id": "sub", "title": "Substation", "drawing": "substation" }
  ],
  "settings": { "tabs": true, "gates": true, "tiles": true },   // written by the settings window
  "header": { "clock": "$sim_time", "auto": "$auto" },          // optional, for all tabs
  "slots": { "buffer_top": { "label": "Buffer top" } }          // optional label overrides
}
```

![Demo project in the panel: the Home tab with summary tiles, the tab bar (Home, Heating, Water) at the top](docs/panel-tabs.jpg)
![The Heating tab, opened through a tile: breadcrumb back to Home, and the Cold water gate to the Water tab at the end of the cold-water pipe](docs/panel-gate.jpg)

Each tab shows a **drawing** from the library, `drawings/<id>.json`, which has the
format of a plain layout (below) plus an optional `title`. Several tabs may show the same
drawing; drawings that no tab shows are drafts. Tab and drawing ids use letters, digits,
`_` and `-`.

- **Inputs are shared**: a `$slot` is assigned once in setup mode and shows the same entity
  in every tab. A pump drawn in two tabs with the same `$slot` is the same pump.
- **Addresses**: each tab has its own address, `/heating/<tab id>` (`/heating` opens the
  home tab), so tabs can be bookmarked and the browser's back button works.
- **Tabs** appear at the top of the panel, like the tabs of Home Assistant's dashboards
  and Energy page, when there are two or more.
- **Gates** (`gate`) mark where a pipe continues in another tab. Connect a pipe to the
  gate's `port`; the gate shows the target tab's title (or its own `label`) and a live
  reading (`value` with an optional `unit`, or a temperature `t` that also colours the stub).
  On a domestic water pipe, `"kind": "water"`, `"hotwater"` or `"circulation"` draws the stub in
  that pipe's colour instead.
  `dir` sets the way it points (`right`, `down`, `left`, `up`).
- **Tiles** (`tile`) summarise a tab, typically on the home tab: a `title` (default: the
  target tab's title), up to six `rows` `{ "label", "value", "unit" }` and an optional
  `status` dot (`true`/`false`, `"ok"`, `"warn"`, `"alarm"`, or a colour such as
  `{ "tc": "$buffer_top" }`).
- Clicking a gate or tile opens its tab (`props.tab`); a breadcrumb with a back arrow then
  leads back the same way.
- **Panel settings** (cog icon, admins): switch the tab bar, gate links and tile links on
  or off. With the tab bar off, other tabs show a *Home › tab* breadcrumb. The settings are
  saved in `panel.json` and apply to all users. A plain layout has a single tab, so there
  the window explains how to make it a project instead of showing the switches. Both
  offer [Export & import](#back-up-or-move-a-project-and-its-entity-links).

`unit` of a gate or tile value: `°C`, `bar` and `W` follow the panel's display units (and
`W` becomes `kW` from 1000 W). For a value bound to a `$slot`, the units the panel converts
do too: `°F` and `K` show as temperatures, `mbar`, `hPa`, `kPa`, `Pa` and `psi` as pressures,
and `kW` as power. Any other text is shown as is. Left out, the unit of the assigned entity
is used.

**From a plain layout to a project:** open the layout in the [designer](#layout-designer),
add a tab (*+ Tab*) and save into the same folder (*Save*, or *Download* and copy the files
there). The layout becomes drawing `main` (`drawings/main.json`) shown by tab `main`, and
its `header` and `slots` move into `panel.json`. `layout.json` stays as it is: once your
`panel.json` exists, the panel reads that instead, and setup mode and the settings window
show a notice that the layout file is not shown. To go back, delete `panel.json`.

Each drawing is a file of its own: `panel.json` has no `"drawings"`, and drawings are read
only from `drawings/<id>.json`.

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

This is the format of a plain `layout.json` and of each drawing in `drawings/`.

**Component types:** see the port table below. `more` names the slot whose entity opens
when the component is clicked.

**Boilers (`boiler`):** set `fuel` to `"oil"` (default), `"gas"`, `"pellet"` or
`"wood gasification"`. All use the same `flow` and `return` ports on `side: "right"`
(default) or `"left"`, so changing the fuel does not move or disconnect pipes. Bind `on`
for the burner, `tFlow` / `tRet` for supply / return temperatures, and `flow` to animate
water movement independently of the burner. Pellet and wood gasification boilers have additional optional bindings:

| Fuel | Prop | Input |
| --- | --- | --- |
| `pellet` | `pelletLevel` | Pellet store level, 0–100 from a `%` entity |
| `wood gasification` | `tFlue` | Flue gas temperature, displayed in the panel's temperature unit |
| `wood gasification` | `burnPhase` | Text/state entity reporting `heating up`, `burning` or `burning out` (case-insensitive; spaces, `_` or `-` between words) |

For other controller states, map them to these values, for example
`"burnPhase": { "$": "wood_phase", "map": { "Anheizen": "heating up", "Abbrand": "burning", "Ausbrand": "burning out" } }`.
Without a prop its reading is hidden; an unavailable configured reading shows `–`. The
phase is informational and does not switch the burner or animate the pipes.

**Symbol scale:** Fixed-size symbols such as pumps, valves and heat exchangers accept an
optional top-level `"scale": 75` (percent, 50–200; default 100). This resizes the whole
symbol uniformly, including its labels and value chips, and moves its ports with it. Tanks,
housings, gates, tiles, text, temperature badges and junctions are not affected. Any other
value, or a `scale` on one of those types, draws the symbol at 100% with a layout warning.
This is separate from `scale` inside a binding expression. Port-referenced pipes follow the
resized symbol; legacy `pts` pipes keep their absolute coordinates.

**Storage tanks (`tank`)** are configured, not chosen from separate symbols:

```jsonc
"props": {
  "w": 110, "h": 240, "label": "DHW 300 l",
  "cornerRadius": 32,                                          // optional, in drawing units; 0 = square
  "sensors": { "top": "$dhw_top", "bottom": "$dhw_bottom" },   // any of top / mid / bottom
  "sensorStyle": "badge",                                      // badge (inside) | side | none
  "sensorPos": { "top": 0.15 },                                 // optional sensor heights (0 = top, 1 = bottom);
                                                               // defaults top 0.2, mid 0.5, bottom 0.82
  "coils": [ { "t": "$hp_flow", "active": "$hp_dhw" },          // 0, 1 or 2 coils; y/turns/pitch optional
             { "t": "$collector", "active": "$pump_solar", "side": "right" } ],
  "heater": { "power": "$rod_power", "maxPower": 3000 },        // heating rod: "power" (W) -> ring fills by power,
                                                               // or "on" (relay) -> solid green ring
  "ports": { "flow": { "side": "left", "at": 0.33, "label": "Vorlauf", "direction": "out" } }
}
```

Only the listed sensors are drawn; the colour gradient uses those with values (one sensor = one colour).
An explicit `cornerRadius` is a literal number, capped at half the smaller body dimension. Leave it unset to
keep the original shape (horizontal radius `max(0, min(w/2 - 6, 64))`, vertical radius
further capped at half the height). Connections, coil ends and side readings follow the outline.

**Text (`text`)** puts a free label or note on the drawing. Every prop is optional and
static: the text shows as written, even when it starts with `$`.

```jsonc
"props": {
  "text": "Boiler room\nService: 0800 123",   // \n starts a new line
  "size": 14,                                   // font size in px
  "bold": true, "italic": false,
  "align": "left",                              // left | center | right
  "color": "#e6ebf1",                           // text colour
  "bg": "#1f2630",                              // background; "none" (default) = transparent
  "frame": "#9aa6b5", "frameWidth": 1.5,        // frame colour and thickness; "none" or 0 (default) = no frame
  "frameStyle": "dashed",                       // solid | dashed | dotted
  "padding": 8, "radius": 6,                    // space inside the frame, corner radius
  "w": 200                                      // optional fixed width: lines wrap to it
}
```

Colours are `#hex`, `rgb()`/`rgba()`, `hsl()`/`hsla()` or a CSS colour name; `none` works
only for `bg` and `frame`. The designer rejects any other colour value. Without `w` the box
fits the text. In the panel a text is not clickable unless it has a `more` slot.

**Part labels.** Pumps, valves (`valve3`, `mixer`, `valve2`, `valve`, `anglevalve`,
`checkvalve`), water meters, radiators, solar collectors, heat pumps, PV panels and taps
can show a name of their own next to the symbol. Parts that already draw a name (tank,
boiler, heat exchanger, gauge, vessel, filter, consumer, water source, housing) keep it.

```jsonc
"props": {
  "label": "Bathroom",        // the text; empty or absent = no label
  "labelPos": "above",        // below (default) | above | left | right
  "labelAt": [0, -80]         // optional: label centre relative to the symbol centre; wins over labelPos
}
```

The label stays upright and scales with the symbol. `labelAt` is the offset at 100% scale.
`labelPos` and `labelAt` are geometry, never bindings. In
the designer, select the part and drag its label to place it freely (it snaps to the grid
with *Snap* on and stores `labelAt`); choosing a *Label position* puts it back on that side.
A dragged label turns and mirrors with its part, so it keeps its place beside the same
side of the symbol. In the panel, clicking the label works like clicking the part, and its
value popover uses the label as its title.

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

When a symbol's ports cannot all sit on grid lines at once (for example, ports facing along the same axis
that are not a whole number of grid steps apart), the designer saves the fitted endpoints in
the component's optional `portAnchors` field. Keep this designer-generated
field when sharing or transferring a drawing to preserve those pipe endpoints.
The internal lines, stubs and nozzles of the boiler, solar collector, radiator, heat pump,
PV panel and tank are drawn to the fitted endpoints, so they meet the pipes exactly.

| Component type | Port names |
|---|---|
| `pump` | `in`, `out`, rotated by `props.dir` (`right` by default, `down`, `left`, `up`) |
| `valve3`, `mixer` | `A` (left), `B` (right), `AB` (bottom) by default. `props.dir` rotates all three ports; `props.mirror: true` swaps `A` and `B` in the valve's own orientation |
| `radiator`, `collector` | `in`, `out`, both at the left or right edge. `props.connect`: `same` side or `opposite` sides; `props.side` (`left`/`right`) places the top connection (radiator `in`, collector `out`). Defaults: radiator `opposite` + `left` (in top left, out bottom right), collector `same` + `right` |
| `tap` | `in` (`props.mirror` moves it to the right) |
| `valve2`, `checkvalve` | `in`, `out`, rotated by `props.dir` |
| `valve` | `in` (left), `out` (right). `props.dir` rotates it vertically or mirrors it for `left` so the handle stays on top |
| `anglevalve` | `in` (bottom), `out` (right). `props.dir` rotates the elbow in four steps |
| `meter` | `in`, `out`, rotated by `props.dir`; register stays upright |
| `watersource` | `out` on the right for mains, cisterns and legacy wells; wells with `props.outlets` use `out`, `out2`, … on the cover |
| `filter` | `in`, `out`, rotated by `props.dir` |
| `pressurereducer` | `in` (left), `out` (right). `props.dir` rotates it vertically or mirrors it for `left` so the bonnet stays on top |
| `drain` | `in` (at the top, faces up) |
| `consumer` | `in` (cold water); shower, bathtub and washbasin also have an optional `hot` inlet 20 units below (or, with inlets on top or bottom, right of) `in`. `props.dir` is the direction the water flows in: `right` (default) puts the inlets on the left, `down` on top, `left` on the right, `up` at the bottom; the symbol stays upright. Ports sit on multiples of 20 units |
| `boiler` | `flow`, `return`, on the side set by `props.side` (right by default) |
| `heatpump` | `flow`, `return`, `power` (wire, optional) |
| `hx` | `primaryIn`, `primaryOut`, `secondaryIn`, `secondaryOut`; `props.mirror: true` swaps sides |
| `tank` | `port.flow` (named connection under `props.ports.flow`), `left@0.33`/`right@0.33` (fraction of body height), `top@0.5`/`bottom@0.5` (fraction of body width), `coil1.in`/`coil1.out`, `coil2.in`/`coil2.out`, `heater` (wire, when fitted) |
| `pv`, `regulator` | `out` and `aux` for `pv`; `left` and `right` for `regulator` (all wires, optional) |
| `vessel` | `port`, on the side selected by `props.orientation` and `props.portSide` (bottom by default) |
| `junction` | `port`, with no preferred direction |
| `gate` | `port` on its blunt end, opposite `props.dir` (optional: a gate may stand alone) |
| `badge`, `gauge`, `housing`, `tile`, `text` | No ports |

Tank fractions run from 0 to 1, measured from the top for left/right ports and from the
left for top/bottom ports. Both named and inline fractional ports follow the rounded body.
For named ports, choose a key starting with a letter, followed by letters, digits, `_` or `-`.
Ports are static: use literal values for `side`, `at`, `label` and `direction`, not entity bindings.
A pipe can use `buffer.port.flow` even if you later change `props.ports.flow.side` or `.at`.
The optional `label` and `direction` (`"in"` or `"out"`, relative to the tank) appear at the
nozzle in both the editor and the panel. They do not control pipe flow or routing.
Existing references like `buffer.left@0.33` remain valid in layout version 1 and are listed
alongside named nozzles in the editor. Editing an inline nozzle gives it a name and updates
the pipes that share that connection. Merely opening a drawing does not change its references.
The panel draws a nozzle at every named tank port and at every inline side connection a pipe
uses, one per position. Other symbols keep their existing stubs or connector artwork. The
power ports of the PV panel (`out`, `aux`) and the heat pump (`power`) have no stub. The panel
and the designer's test mode draw a subtle nozzle only where a wire attaches; the editor marks
every port, connected or free.
Coil ports still follow the configured side and height in `props.coils` (first coil = `coil1`;
`in` is the start, `out` the end). Use literal values, not entity bindings, for geometry that
determines a port. `HC.ports` and `HC.resolvePort` in `src/components.js` define the attachment points.

For a tee or branch, add a component such as
`{ "id": "return_tee", "type": "junction", "x": 680, "y": 800 }` and end each
connecting pipe at `return_tee.port`. The junction dot is centred at `(x, y)`. Pipes that
cross without meeting normally get a hop on the later pipe; shared endpoints do not hop.

**Open ends.** A junction with only one pipe is an *open end*: the pipe goes on but is not
connected here, e.g. a line to a part of the house that is not drawn. It is drawn as an end cap
with a short dashed tail instead of a dot, in the panel and both designers. It is drawn on
purpose, so validation does not report it (a junction with no pipe at all is still an error).
In the designer, drag a pipe from a port and drop it in free space to end it open there; drag
that end onto a port later to connect it (the open end goes away). Deleting its pipe, or the
part at the pipe's other end, removes the open end too.

### Two-port valves

In the designer's **Valves** section, choose a preset by its English or German name.
The four inline presets are a single component (`valve`); change **Type** in the properties
without losing its position binding or pipe connections.

| Preset | `props.type` | Symbol |
|---|---|---|
| Ball valve (Kugelhahn) | `ball` (default) | Hollow ball; the bore turns from across the pipe (closed) to along it (open) |
| Globe valve (Durchgangsventil / Kegelventil) | `globe` | Filled dot at the seat |
| Diaphragm valve (Membranventil) | `diaphragm` | Arc over the seat |
| Control valve (Regelventil) | `control` | Diagonal adjustment arrow and an always-visible percentage |
| Angle valve (Eckventil) | — | Separate `anglevalve` component with a globe-style seat and ports at 90° |

Both components accept `actuator: "manual"` (lever or handwheel; the default), `"motor"`
(the **M** box, preselected for the Control valve preset), or `"diaphragm"` (dome).
The actuator is a drawing option, not a control command. The zone valve (`valve2`) uses
its existing `motor` switch; the check valve (`checkvalve`, Rückschlagventil) has no motor.

The zone valve's **Type** reads *Zone/shut-off valve (default)* and also lists ball,
globe/plug, diaphragm and control. Picking one of those turns the part into a `valve` of
that type: the id, `open` binding (now `position`), `color`, rotation, motor (`motor` becomes
`actuator: "motor"` or `"manual"`) and motor side stay, and so do the pipe ends. A
left-pointing valve is mirrored rather than turned, so its origin moves 20 px to keep the
ports in place. A `valve` with a manual or motor actuator lists *Zone/shut-off valve* and
converts back the same way. Both conversions are a single undo step. Drawings are unchanged
until you change the type.

The zone valve reads `open` like a valve's `position` (see below), so a converted binding
keeps its meaning: it is open above 0 % (`on`, `open`, `true` or a number up to 100) and
closed at `off`, `closed`, `false`, 0, or an unknown state such as `opening` without a
`current_position`. A zone valve without `open` is drawn open; converted to a `valve`, it gets
`"position": "open"` unless **Assume closed without a signal** is set.

Set `position` to one value or binding, for example `"position": "$radiator_valve"`.
The panel accepts `on`/`off`, `open`/`closed`, or a number from 0 to 100. HA `valve` entities
use `current_position` when reported, including while moving, or fall back to `open`/`closed`.
Binary signals draw fully open or fully closed; intermediate numbers add tint and a
percentage chip. Unlinked or unavailable valves are neutral grey. An unavailable percentage
binding shows `–%`, as does a control valve without a value. The symbol follows the attached
pipe's colour unless you set `color` explicitly.

In Manual mode, runs connected by port references through position valves animate only
while the run has demand, and stop when any valve in the run
is closed or unknown. Partial
openings slow down the flow dots. Explicit pipe `active` expressions and water-consumer
demand still gate each pipe. Pipes without either use the demand elsewhere in the run.
A valve never starts flow by itself: a run without any demand stays idle, even when open.
Flow inference stops at other components and junctions. This is a visual aid, not a
hydraulic calculation or a Home Assistant automation.

### Valve orientation and motor position

Rotate a 3-way diverting valve (`valve3`) or a mixing valve (`mixer`) in 90° steps with
`dir`: `right` (default), `down`, `left`, `up`. Set `mirror: true` to swap `A` and `B`
without moving the common port `AB`. Attached pipes follow the same named ports.

For motorised `valve2`, `valve3`, `mixer`, `valve` and `anglevalve` symbols, **Motor side**
(`motorSide`) selects `top` or `bottom` in a horizontal pose, and `left` or `right` in a
vertical pose. Leave it unset to keep the original motor position for that pose. The
**M** and percentage chips stay upright. Moving only the motor does not move the ports.

### Expansion vessel

Select **Orientation**, **Connection side** and **Display** in the standalone or Home
Assistant designer, or set these literal `vessel` props:

| Prop | Values |
|---|---|
| `orientation` | `vertical` (default) or `horizontal` |
| `portSide` | `bottom` (default) or `top` when vertical; `right` (default) or `left` when horizontal |
| `display` | `analog-digital` (default), `analog`, `digital`, or `level` (digital with a background level) |

Bind `p` to the pressure sensor as before. In `level` mode the fill rises from zero to
`scaleMax` (default 4 bar); it represents pressure, not water volume. The fill is red below
`min` or at/above `relief`, green from `min` through `max`, and amber above `max` but below
`relief`. The limits are in bar regardless of display units. An unavailable value shows a
dash with no fill. The optional `label` can still show the vessel's rated volume.

### Domestic water supply and metering

In the designer, open **Water** for the three source presets, the check valve,
water filter, pressure reducer (*Druckminderer*), water meter, drain/sewer (*Abfluss*,
*Kanal*) and the water consumers. A pipe's `kind` sets what it carries:

| `kind` | Pipe | Colour |
|---|---|---|
| `pipe` (default) | Heating water | From the temperature `t` |
| `water` | Domestic cold water | Fixed light blue (`#79c9f3`) |
| `hotwater` | Domestic hot water | Fixed light coral (`#ff9a8b`), off the heating scale |
| `circulation` | Hot-water circulation (return to the heater) | Fixed lilac (`#d6a8ff`) |
| `wire` | Power line | Amber for PV, blue for grid power (`pv` share) |

The three domestic water kinds ignore `t` (it is not a slot), dim when idle, and still animate
dots using `active` and `speed`. Choose the kind in the designer's pipe properties. Valves,
consumer inlets, taps and the fresh-water station (`hx`) draw a stub at a port with such a
pipe in that pipe's colour; with a heating pipe they keep their own colours.

| Component | Props and slots |
|---|---|
| `watersource` — house connection | `kind: "mains"` (default); optional `p` (pressure) and `t` (temperature) |
| `watersource` — well | `kind: "well"`; `outlets` (whole number from 1 to 8); optional `level` (m; `mm`, `cm`, `in` and `ft` are converted, negative depths are shown as is) |
| `watersource` — cistern | `kind: "cistern"`; optional `fill` (0–100%) |
| `checkvalve` | Arrow points from `in` to `out`. Use a separate ball valve or zone valve for shut-off. |
| `meter` | `reading` (cumulative volume); optional `flow`, `today`, `month`, `error` and `scan`. `showToday` and `showMonth` independently enable the corresponding chips. |
| `filter` | Inline water filter (e.g. a backwash filter). Optional `label` (under a horizontal filter, beside a vertical one), `active` (animates the pipe through it, like a check valve) and `status` (a dot: `ok`/`on` green, `warn` amber, `alarm`/`fault` red, or a colour). |
| `pressurereducer` | Inline pressure reducer. Optional `pOut` is a fixed setting in bar (e.g. `3`) or a pressure sensor slot. Optional `pIn` is an inlet pressure slot. Configured values appear as **In** and **Out** chips in the panel's pressure unit, with a dash if the sensor is unavailable. This is a display only; it does not set or simulate the pressure. It animates while a pipe at `in` or `out` flows, without an `active` binding of its own. |
| `drain` | Compact funnel at the end of a discharge pipe, e.g. from a valve's `out` (a drain cock, or a valve standing in for a relief valve) or from a junction. Connect the pipe to `in`. The drain animates when that pipe flows; it needs no binding of its own. In [Automatic mode](#automatic-water-flow) it takes water only through a valve with a signal in front of it. |
| `consumer` | `kind`: `toilet` (default), `dishwasher`, `washer` (washing machine), `shower`, `bathtub`, `basin` (washbasin or sink) or `garden` (outside tap). All optional: `active` (on/off, or a number such as a power sensor in W; above 0 = running), `flow` (L/min; above 0 also counts as running), `today` and `month` (water used, shown as chips like the meter's), `label` (defaults to the kind's name; `""` hides it). |

A consumer animates while it runs and shows *Running*, or *Idle* when its `active` or `flow`
reads off or 0. While a bound `active` or `flow` has no value, it shows a grey *–*; with
neither prop set, it shows no status. Chips appear only for the
props you set: `flow`, `today` (in L) and `month` (in m³), in any unit the meter accepts.
In Manual mode, a pipe without its own `active` that ends at a consumer's `in` or `hot`
port follows the consumer's `flow` if configured, otherwise its `active`. Pipes further
upstream still need a demand expression. In [Automatic mode](#automatic-water-flow), a
drawing consumer asks for water all the way back to the source. A measured zero intake
wins over `active`, so a washing machine bound by its power shows *Running* for the whole
cycle but water only while it fills.
For a power sensor, `{ "$": "washer_power", "gt": 5 }` ignores standby power.
The hot inlet draws a short stub only when a pipe is connected to it: red, or the hot-water
colour when a `hotwater` pipe feeds it.

Every source draws its name; `label` replaces the default (`Mains`, `Well` or `Cistern`), e.g.
`"label": "Netz"`. On a house connection, cistern, side-outlet well or check valve, optional
`active` takes the same forms as a pipe's `active` and animates the short internal pipe.
Without it, the stub follows the connected pipe in Automatic mode. In Manual mode it
stays idle, except when a side-outlet well's built-in pump is running. A well's cover
outlets do not use `active`: each follows its own attached pipe, so outlets feeding
separate pumps animate independently.

New wells start with one cover outlet. In either designer, select the well and use
**Add outlet** or **Remove outlet** under **Ports**. Outlets are spaced evenly across the
cover and named from left to right: `out`, `out2`, `out3`, and so on. Removal takes the
last outlet first and asks before deleting any attached pipes; the first outlet always
remains. Like the side outlet, `out` needs a pipe (otherwise validation reports an open
end); further outlets may stay unused. Draw pumps as separate parts on their respective
pipes, as the demo's water tab does. An older well without `outlets` keeps its original
right-side `out`; adding an outlet moves it to the cover without changing the name used by
port-referenced pipes. Existing `pumpOn` bindings continue to display the built-in pump, but
the designer does not offer that field for new wells.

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
mains shut-off before opening the well shut-off. The demo's *Water* tab shows a cold tap and the
DHW cold feed (a gate leads on to the fresh-water station in the *Heating* tab), but the upstream meter cannot separate hot-water use from other mains draw.
Behind a backwash filter and a pressure reducer showing a fixed 3 bar setting, the line
feeds one of each water consumer. They follow simulated
daily cycles: a shower at 07:00 and 21:30, the washing machine at 10:00 and 17:00 (bound by
its power, with its intake flow and today's water), the dishwasher at 13:00 and 20:00 (bound
by its power and intake flow), the garden tap at 18:00, the bathtub at 19:00, and random
toilet flushes and washbasin use. The pipes to both appliances follow their intake flow. Shower, bathtub and washbasin also take hot water through a gate from the *Heating* tab;
the simulator counts 60 % of their draw as fresh-water station flow, so the station and its
cold feed run with them.
This is a schematic, not a plumbing design or a backflow interlock. The diagram does not
make a physical connection safe; verify mains separation and backflow protection against
local requirements with a qualified installer.

### Automatic heating flow

In the designer, click empty space and set **Flow** to **Automatic**. This saves
`"flow": "automatic"` in that drawing (`layout.json` or `drawings/<id>.json`), not in
`panel.json`. New drawings start in Automatic; existing drawings without this setting
stay in Manual. Select a pipe in Edit or Test mode to see why it flows or is idle. In
Test mode, click pumps and valves or change their test input values to try other states.

- Use `from` and `to` port references to connect heating pipes (kind `pipe`, the default).
  A heating pipe that shares a closed loop with a `pump` is automatic: it flows only while
  that loop is open and a pump in it runs. Rotation changes the port
  locations, but the pump always pushes from `in` to `out`. A stopped or faulted pump
  blocks its passage, and a check valve passes only from `in` to `out`.
- Two-way valves pass whenever open; three-way valves connect `AB` to `A` or `B` by
  `path`. A mixer's `pos` (0–1) opens its A branch above 0 and its B branch below 1. With
  no fixed value or assigned entity, a two-way valve is assumed open, a three-way valve
  uses A, and a mixer sits at 50 % and opens both branches. **Assume closed without a
  signal** (`props.assumeClosed: true`) changes that fallback: a two-way valve is closed,
  a three-way valve passes neither branch, and a mixer sits at 0 %: the B bypass stays
  open rather than blocking both branches. For routes to a
  [drain](#automatic-water-flow), a valve in front of it is always closed without a
  signal. On an automatic network the symbol shows the assumed setting, but a missing
  percentage still reads `–%`. An assigned but
  unavailable or invalid reading blocks the passage instead of using an assumption.
- Radiators, boilers, heat pumps, collectors, filters, meters and pressure reducers pass
  through; a heat exchanger's two sides stay separate. A tank's body ports share a
  reservoir (also suitable for drawing a hydraulic separator); each coil is a separate
  circuit. Junctions join their attached pipes; crossings do not.
- Flow dots follow the pump, even when a pipe is drawn in reverse. The pump's `speed`
  (0–1, e.g. a percentage slot scaled by `0.01`) sets animation speed unless the pipe has
  its own `speed`. Where several pumps can drive one pipe, the fastest wins. An explicit
  pipe `active` still forces that pipe on or off; it does not change passage for other
  pipes. A forced-on pipe with no computed direction animates from `from` to `to`.

This is diagram logic, not a hydraulic simulation: all open parallel branches can flow,
without calculating quantities or splits. Absolute `pts` routes, wires, and heating
pipes that are not on a loop with a pump keep their manual behavior. In the demo
**Heating** tab, separate pumps drive the heating loops; the heat pump circuit (no
separate pump drawn) keeps its explicit flow conditions.

### Automatic water flow

The same drawing **Flow → Automatic** setting applies to port-connected `water`,
`hotwater` and `circulation` pipes, plus default-kind (`pipe`) pipes connected to that
network or to a water source, consumer, tap or drain. Pipe `kind` still sets the colour;
it does not establish a connection. With no open route from a supply to a drawing
endpoint, the pipe stays idle.

- **Supply:** A `watersource` of kind `mains` is available by default. To model a
  built-in supply shut-off, bind optional `props.open` to a valve or switch; a closed
  or unavailable assigned reading blocks the supply. A well or cistern needs a running
  pump in the correct direction on the path from its outlet to the endpoint (a legacy
  side-outlet well can also use its built-in `pumpOn`). A running well pump does not
  start water flow by itself; there must be demand. A fresh-water station (`hx`) passes
  cold water from `secondaryIn` to the hot network at `secondaryOut`, separately from
  its heating side. When `secondaryIn` is not drawn, the station's hot side
  (`secondaryOut`) is itself an always-available hot-water source.
- **Demand:** A consumer draws when `flow` is positive, or when `active` says it is
  running without a measured flow. A tap draws when its `flow` is positive. A `drain`
  never draws by itself: it takes water only when a valve in front of it (the first
  valve on each path back from the drain, e.g. a drain cock or a valve standing in for
  a relief valve) opens with a signal. Without a signal, such a valve counts as closed
  for the drain only; taps, consumers and heating loops behind the same valve keep the
  usual assumption. A valve that feeds nothing but drains is also drawn closed. A drain
  connected to a supply with no valve in between stays idle; a pipe's own
  `active` can still force its discharge line on. A meter, filter or pressure reducer
  passes water without starting flow. Valves and check valves follow the same rules as in
  heating. A domestic circulation loop can flow with its pump running even while
  no consumer draws; the cold supply branch stays idle unless there is demand.
- **Animation:** Dots follow the direction from supply to demand, regardless of how a
  pipe is drawn. A positive measured consumer (or tap) flow sets the speed; otherwise a
  positive meter flow on the path can set it, with a default speed for unmeasured paths.
  A pipe's `speed` can override this. `active` still forces only that pipe on or off;
  it does not change passage elsewhere. No pressure, allocation between parallel paths,
  or combined flow rate is calculated.
- **Between drawings:** A `gate` is a navigation link, not an inferred pipe across
  drawings. On the gate set **Automatic water flow** to *Supply from another drawing*
  (`waterRole: "source"`) to indicate an available source, or to *Demand in another
  drawing* (`waterRole: "sink"`) with a `flow` binding in L/min or another supported
  rate unit. With no role it neither supplies nor draws. The **Water** demo uses gates
  for the fresh-water station's cold demand and the incoming hot feed.

### Pipe corners and bridges

Set `pipeStyle` at the top level of a layout or drawing to style all of its pipes and wires. Settings are non-negative
numbers in drawing units, not entity bindings. A pipe or wire can override each setting:

| Layout (`pipeStyle`) | Per pipe | Default and effect |
|---|---|---|
| `cornerRadius` | `radius` | `0` keeps sharp corners. Try `8` for rounded turns. The actual radius is limited to half of each adjoining segment and reduced further as needed to keep crossings, tees and bridges clear. |
| `hopRadius` | `hopRadius` | `9` sets the height and half-length of a single hop when there is room. Hops shrink near ends or neighbouring hops. `0` disables hops. |
| `bridgeMerge` | `bridgeMerge` | Twice the effective hop radius plus `1`. Successive crossings on the same straight run merge into one wider bridge when their spacing is at or below this distance. The bridge rises like a hop, runs straight at hop height over every crossed pipe, then descends. `0` keeps distinct crossings separate. |

These settings change the drawn path (including flow dots), not port connections or waypoints.

A pipe or wire can instead use `pts: [[x, y], …]` for an exact orthogonal route before styling. Existing
layouts remain valid. Absolute endpoints need not name a port, which is useful for an
intentional free end such as an incoming supply line. An absolute endpoint at
a junction or exactly on a port counts as a connection for routing and validation, but not
for automatic heating flow. Auto-routed pipes do not leave or enter a junction along a side
that another attached pipe already uses. Absolute pipes claim their sides first, then routed
pipes whose leg next to the junction (up to the nearest
`via` point or the far port) has the fewest bends, so a straight main line keeps its side
even when a branch is listed before it. Routes are still drawn in list order.

Layout validation reports **errors** for dotted component ids, unknown port references,
missing `from`/`to` endpoints, unroutable pipes, and junctions with no attached pipe end.
It reports **warnings** for required fixed ports with no pipe, e.g. a pump `in` or a
`valve3` `B`. Optional ports are marked in `HC.ports`: power wires (`heatpump.power`,
`pv.out`/`pv.aux`, `regulator.left`/`right`) and a consumer's hot inlet (`hot`). Tank ports
(sides, named ports, coils, heater) depend on the tank's geometry and are never required. The panel shows warnings in a yellow banner.

## Layout designer

The same designer works inside Home Assistant and as a standalone offline editor. It
supports projects (`panel.json` + `drawings/`) and plain layouts (`layout.json`).

### Edit in Home Assistant

1. Sign in as an admin, open the **Heating** panel and click **Edit layout** in its toolbar.
   The designer opens on the current tab and loads the files from the HA config folder.
   No Samba share or file editor is needed.
2. Add and move parts, connect ports, and edit properties. **Test** uses simulated values:
   it never controls real devices. Assign entities separately in the panel's **Setup** mode.
3. Click **Save** to replace the files and update all open panels. A plain layout stays a
   single file unless you add a tab; saving the demo project makes it your own project.
   The previous files are copied to `.backup/<timestamp>/` next to `panel.json` (normally
   `/config/heating_panel/.backup/`). After each successful save, the editor keeps the newest
   10 of these backups and removes older ones. To restore a backup manually, copy those files back,
   remove any layout or drawing files that weren't in the backup, and reload the layout.
   Saving never replaces or removes a drawing file the editor did not load: a drawing file
   the editor cannot open (not valid JSON, or without a `components` list) is left out with
   a warning and stays as it is. When a plain layout becomes a project, the drawings already
   in `drawings/` are kept and open as drafts.
4. If the files changed after you opened the editor, **Reload from disk** discards your edits
   and opens that version. **Overwrite disk** saves your edits over it, with a backup; drawings
   added on disk in the meantime are kept. If the files change again before you overwrite,
   the editor asks again. Navigation settings
   still belong to the panel's settings window and are kept as they are on disk.
5. **Back to panel** asks before discarding unsaved changes. If you navigate elsewhere within
   HA, you can reopen **Edit layout** to resume the draft in that browser tab. Save before
   leaving or reloading the page; the draft is not stored on disk.

Read-only mode blocks device controls, not layout editing by Home Assistant admins.

### Standalone designer

The standalone designer is a single HTML file that works offline without Home Assistant.

```bash
node src/build.js        # writes dist/designer.html
open dist/designer.html  # or double-click it; any static web host works too
```

The standalone designer opens with the demo system (or with your last drawing, which it
keeps in the browser's local storage). *New*, *Demo*, *Open…*, *Paste…* and dropping a
file ask first when the drawing has changes that you have not downloaded or copied yet.

![Designer: ? Help in the toolbar; tab bar above the drawing (Home, Heating, Water, + Tab); grouped palette with search; the buffer tank selected, with the property tabs General, Connections, Values/Links and Style; Values/Links is open with the sensorStyle list showing "badge (default)", the sensor inputs, the inputs it shares with the Home drawing, and the sensor positions with the Grid / 1 px switch and − / + steppers](docs/designer.jpg)
![Designer test mode: pumps and valves switched on, pipes show flow; palette with Energy supplies and Water folded, Piping and Misc open](docs/designer-test.jpg)

1. **Import (standalone)**: *Open folder…* (Chrome and Edge) opens the `heating_panel` folder
   of your Home Assistant config, for example through Samba: it reads `panel.json`
   and `drawings/*.json`, or `layout.json` when there is no project yet. *Open…* reads one
   `layout.json` (you can also drop the file onto the page); a project needs
   *Open folder…*, because its drawings are separate files. *Paste…* takes the JSON text, *Demo* loads the demo
   project, *New* starts an empty plain layout.
2. **Tabs and drawings**: the bar above the drawing lists the tabs (⌂ = home tab). Click a
   tab to edit its drawing. *+ Tab* adds a tab with a new drawing of its own (a plain
   layout becomes a project with tab and drawing `main`). With nothing selected, the side
   panel shows:
   - *Tab*: title, id (the address, `/heating/<id>`), icon, the **drawing** it shows (any
     drawing of the library), *Set as home*, *Move* left/right and *Delete tab…*. A deleted
     tab's drawing stays in the library.
   - *Drawing*: title, id (the file name), size, chips and pipe style of the drawing.
   - *Drawing library*: every drawing with the tabs that show it, or *draft*. *Open*,
     *Duplicate* (a variant with the same inputs) and, for drafts, *Delete…*. *New drawing*
     adds a draft; a draft can get a tab with *Add a tab for this drawing*.
   - *All tabs*: header and slot labels.

   New parts get input names that no drawing uses yet, so they never share an entity by
   accident. To show the same device in two tabs, type the existing `$slot`, or copy the
   part (<kbd>Ctrl</kbd>+<kbd>C</kbd>) and paste it into the other drawing
   (<kbd>Ctrl</kbd>+<kbd>V</kbd>): it keeps its id, position (moved inside the drawing if
   needed) and inputs. Pasting into the drawing it came from works like *Duplicate*. The
   properties of a part list inputs that other drawings use too (*also used in: …*).
   Gates and tiles have a *tab* picker; *Open "…"* jumps to the target tab.
3. **Draw**:
   - Add parts from the palette: click one, or drag it onto the drawing. The palette has
     four sections: *Energy supplies* (oil/gas boiler, pellet boiler, wood gasification boiler,
     heat pump, solar collector, PV panel, PV heater controller, storage tank, expansion vessel, plate heat exchanger, radiator /
     heating circuit, tap), *Water* (house connection, well, cistern, water filter, pressure reducer,
     water meter, check valve, drain, toilet, dishwasher, washing machine, shower, bathtub, washbasin /
     sink, garden tap), *Piping* (junction, pump, 3-way, mixing, zone, ball, globe,
     diaphragm, control, angle and check valve, pressure gauge) and *Misc* (housing,
     text, temperature badge, gate, tile). The check valve is listed under *Water* and *Piping*.
     All sections start open; click a section title to fold it. *Search parts* filters all sections by name (also
     e.g. `dhw`, `gas`, `tee`, and German names such as `Pelletkessel`, `Holzvergaser`,
     `Kugelhahn`, `Eckventil`, `WC`, `Waschmaschine` or `Rückspülfilter`); <kbd>Esc</kbd> clears it.
   - With *Snap* on, placing or moving a single part puts each port on a grid line across its
     pipe direction (5, 10 or 20 units). That keeps directly connected ports on the same row or
     column from adding a jog. A part without ports, and the direction no port of a part crosses,
     snaps its position to the grid. When parts move together (a housing with its contents, a
     multi-selection, an arrow-key nudge of several parts, a duplicate or a paste), they move as
     one by the step that lines up the part you grab (or the first one) with the grid. All parts
     and bends keep their places relative to each other and their fitted endpoints, so straight
     runs inside the group stay straight. Rotation and mirror fit the new ports too, and a full
     turn or a second mirror puts the part back where it was. Existing drawings are not
     realigned on load; move a part on its own to align it, or turn *Snap* off to keep a free
     position.
     Give a pump, valve, meter, radiator, collector, heat pump, PV panel or tap a *label*
     in its properties and pick a *Label position*, or drag the label of the selected part
     to place it freely.
     Click a part’s painted shape to select it. The outline follows the body and its visible
     ports, leaving nearby pipes clickable. Junctions and thin valves have a small grab area.
   - Change **Symbol scale** in a fixed-size part’s properties (50–200% in steps of 25%).
     With *Snap* on, the designer refits its ports to the grid across their pipe direction.
     With *Snap* off, the symbol resizes from its current origin without refitting.
     Leave it at 100% for the original size.
   - Connect by dragging from a port marker to another port. Connected and free ports stay
     visible; required open ports are amber, and the marker highlights on hover or when
     reached by a pipe end. Fixed ports move with their component, not independently.
     Drop on the edge of a tank to connect at that height (`buffer.left@0.33`). Drop on a pipe to
     add a junction (tee) there; the two halves keep the pipe's route until you move one of
     their ends. To start a pipe from a junction or an existing tank nozzle, select it and
     drag its + handle (works on touch screens too), or <kbd>Alt</kbd>+drag it. To make a new
     tank connection directly, drag from an empty part of the tank edge.
   - Select a pipe to steer it. Drag a ◆ on a segment to add a bend (`via`), drag a ● to
     move a bend, and double-tap it to remove it. To reconnect an end, drag its ring to
     another port, tank nozzle, or tee. A blue ring shows the drop target; releasing away
     from a target leaves the original connection in place.
   - Delete a tee with exactly two connected pipes to join them. The joined pipe keeps the
     first pipe's settings (in drawing order), the bends you placed on either pipe, and the
     tee point where the route turns there. It keeps its drawn route until one of its ends
     moves. Deleting a tee with three or more pipes still removes its attached
     port-referenced pipes. A join that ends at a free end of a legacy absolute route is
     also stored as an absolute route; when deleting several tees joins one into a pipe
     between two ports, its points become fixed bends. Undo restores the previous pipes
     and tee.
   - Drag the interior of a housing to move it with the parts and bends inside its frame.
     To resize without moving anything inside, select the housing and drag an edge or
     corner. Moved edges snap to the grid when *Snap* is on (the top edge keeps the label
     row above the frame on the grid, as when placing a housing); each side is at least 30
     drawing units (or one grid step if larger). Parts fully inside the resized frame
     move with it next time.
   - Pipes with an absolute route (`pts`) keep their points when parts move; edit them in
     the pipe's raw JSON.
4. **Properties**: in both designers, a selected part shows only the tabs it needs:
   *General* (id, label, type, position, size, orientation, scale and raw JSON), *Connections*
   (ports, connection sides, tank coils and heating rod), *Values/Links* (slots, readings,
   display options and links to other drawings), and *Style* (such as colours, frames and
   text formatting). Pipes have *General* for routing, flow settings and raw JSON, and
   *Style* for corner and hop overrides. The editor remembers the last tab used for each
   part type (and for pipes) while it is open. Use the left/right arrows to switch when a
   property tab has focus.
   Bindings are still written as `$slot` or an expression such as `{ "$": "mixer", "gt": 0 }`;
   actual entity assignments remain in panel setup. With nothing selected, the side panel
   shows layout-wide pipe style, drawing size, *Fit to content*, header, chips and slot
   labels. Clear a pipe style field to inherit its default. In a list, the entry the part
   uses when the property is not set is marked, e.g. *right (default)*; choosing it removes
   the property from the layout file.
   - Radiator and solar collector: *connect* puts both connections on the `same` side or
     on `opposite` sides, *side* puts the top connection left or right. Connected pipes
     follow.
   - Positions and sizes (x, y, tank and housing `w`/`h`, tank corner radius, coil
     `y`/`turns`/`pitch`, heating rod `y`, tank sensor positions, and the position of a pipe
     end on a tank side) have
     − / + buttons. These, the arrow keys and the mouse wheel (while the field has focus)
     step by one grid unit (coil `turns` by 1), so the result lies on the grid: with *Snap* on,
     x and y line up the part's ports like a drag does, and a coil or tank
     port moves to the next grid line, even when the value is a fraction of the tank height.
     The note next to a fraction field shows the distance in drawing units. Switch *steps*
     to *1 px* for pixel-precise steps (each visit starts with grid steps), or hold
     <kbd>Alt</kbd> for a single 1 px step. You can still type any value; a decimal comma works too.
   - Tank ports: *Ports* lists named and legacy side nozzles, plus the ports supplied by
     any coils and heating rod. Select a nozzle there or on the drawing to change its side,
     position, label or flow arrow, or choose *Remove port*. *Add port* places a nozzle
     without wiring it first. Drag a nozzle around the tank edge to move it; attached pipes
     follow. With *Snap* on, positions snap to grid lines along the side, including on the
     curved ends. Port fractions use the toolbar’s *Precision* setting described below.
     Removing a nozzle, coil or heating rod with pipes asks before removing those pipes as
     part of the same undoable edit.
   - Tank corners: set *Corner radius* to change the outline, or enter `0` for square
     corners. Clear the field to restore the original outline.
   - Tank sensors: *Sensor positions* sets the height of each sensor (`sensorPos`, 0 = top,
     1 = bottom). With the tank selected, you can also drag a sensor reading (badge or side
     style) up or down on the drawing; it snaps to the grid unless *Snap* is off.
   - Coils and heating rod: with the tank selected, drag a coil (by its turns) or the heating
     rod up or down on the drawing, the same way as a sensor. A coil keeps all its turns
     inside the tank. Drag it sideways across the middle of the tank to move it to the other
     side; a straight up or down drag keeps its side. Grab the port marker or the tank edge
     instead to start a pipe there. The fields in the side panel update when you release it.
   - *Precision* in the toolbar (1–6, default 3) sets the decimal places used to show
     fractions (tank heights and tank port positions) in fields, pipe ends such as
     `buffer.left@0.333`, and hints. Only the display is rounded: positions on the grid keep
     their exact fraction, so ports and pipes stay on the grid (hover a field to see the
     stored value). Positions off the grid (*1 px* steps, <kbd>Alt</kbd>, or *Snap* off) are
     stored rounded to the precision. A value you type is stored as typed; change only the
     id or side of a pipe end and it keeps its exact fraction. Like zoom and
     grid, the setting belongs to the designer, not the layout file.
5. **Test mode**: click pumps, valves, the boiler, the heat pump, a tap or a water consumer
   to switch them, and select a pipe to see why it flows or is idle. In an
   Automatic drawing, [pumped loops](#automatic-heating-flow) and [water paths](#automatic-water-flow)
   show flow from component states; a pipe's own `active` still wins. All other pipes,
   and every pipe in a Manual drawing, follow their `active` expressions, consumer feeds
   and [two-port valve](#two-port-valves) runs as in the panel. A click
   steps a valve's position from open to 35 % to closed. A click on a consumer switches its `active`
   and `flow` on or off together. A slot that the layout compares with `gt` or `lt` gets numbers on both sides of the threshold.
   Every input is listed with a test
   value you can change. Click a gate or tile to open its tab. Test values are not exported.
6. **Validation**: the list under the properties shows the same errors and warnings as the
   panel, plus parts outside the drawing area, for the drawing on screen and then for the
   other drawings. Click a message to select the part or open the drawing.
   Open **Parts** in the sidebar for the current drawing's components, grouped by type.
   Search by name, type, or ID and use **Problems only** to show parts with errors,
   warnings, or open required ports. Select a row to centre the drawing on that part and
   edit its properties. In Home Assistant the list also flags unlinked required slots and
   links to missing, unavailable, or unknown entities; unlinked optional slots and a
   junction left open on purpose (one pipe) are not problems. **Parts** in the panel's
   setup mode highlights the part and shows its inputs for assignment.
7. **Export (standalone)**: *Save* (after *Open folder…*, or <kbd>Ctrl</kbd>+<kbd>S</kbd>) writes
   `panel.json` and one file per drawing back into the folder and removes the files of
   drawings you deleted; a plain layout is saved as `layout.json`. A plain layout is not
   saved into a folder that has a `panel.json` of your own, because the panel would not
   read it (the demo `panel.json` does not count). Saving a project drops the demo mark and
   keeps the navigation settings (`settings`) of the `panel.json` already in the folder,
   because they belong to the panel's settings window.
   *Download* saves the same files: `layout.json`, or for a project `panel.json` and one
   `<id>.json` per drawing. *Copy* puts `layout.json` on the clipboard; for a project it
   opens a window with each file to copy.

Shortcuts: <kbd>Delete</kbd> delete, <kbd>R</kbd> rotate (pump, zone, 3-way, mixing, ball,
globe, diaphragm, control, angle and check valves, water filter, pressure reducer, water meter,
water consumer, gate), <kbd>M</kbd> mirror (heat exchanger, tap, boiler side, 3-way and mixing valves),
<kbd>Ctrl</kbd>+<kbd>D</kbd> duplicate, arrow keys
nudge, <kbd>Ctrl</kbd>+<kbd>Z</kbd> / <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd> undo /
redo, <kbd>Ctrl</kbd>+wheel or pinch to zoom, <kbd>T</kbd> toggles test mode.

Selecting and panning: drag on an empty area to draw a selection box; it selects every part
completely inside (<kbd>Shift</kbd>+drag adds them to the selection). <kbd>Shift</kbd>+click or
<kbd>Ctrl</kbd>/<kbd>Cmd</kbd>+click adds a part or pipe to the selection or removes it, and a
click on an empty area clears the selection. Drag any selected part to move the whole
selection. To pan, hold <kbd>Space</kbd> and drag, drag with the middle mouse button,
<kbd>Ctrl</kbd>/<kbd>Cmd</kbd>+drag on an empty area, or scroll with two fingers on a
trackpad. On a touch screen, one finger on an empty area draws a selection box, two fingers
pan and a pinch zooms.
<kbd>?</kbd> or **? Help** in the toolbar opens a short built-in guide (adding parts,
connecting pipes, moving and rotating, multi-select, tabs and drawings, saving, shortcuts)
in both the standalone designer and the editor in Home Assistant.

**Load standalone edits into Home Assistant:** with *Open folder…* / *Save* the files
are already in place. Otherwise put the downloaded files there, for example with the
File editor add-on:
`/config/heating_panel/layout.json` (a plain layout), or `/config/heating_panel/panel.json`
and each drawing as `/config/heating_panel/drawings/<id>.json` (a project). A plain layout
replaces the demo project; next to a `panel.json` of your own it is not shown (delete that
`panel.json` to show it). Then press *Reload layout file* in the panel's setup mode or call
`heating_panel.reload`. Entities are not assigned in the designer: new parts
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

To regression-test painted selection and port dragging in Chrome, open the built
`dist/designer.html` or `dist/preview.html` in an isolated `chrome-devtools-axi` session
and run `chrome-devtools-axi run < dev/designer-outline.axi.js`. To check the properties
panel (including tab memory, keyboard navigation and editable fields), run
`chrome-devtools-axi run < dev/designer-properties.axi.js`. Both scripts load a test drawing.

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
custom_components/heating_panel/   integration (Python) + frontend/*.js (generated: the panel, and the designer it loads for admins)
src/components.js                  SVG component library: state → SVG
src/panel-core.js                  <heating-panel> web component: tabs, slots, setup mode, motion engine
src/designer-model.js              designer editing model (no DOM; shared with the tests)
src/designer-ui.js                 designer page: drawing, pointer input, panels
src/sim.js                         simulator for the preview (mirrors sim.py)
src/demo-project.json              demo project (one bundle), shipped as default_project/ (panel.json + drawings/)
dev/                               docker-compose test server
```

## Releasing

1. Set `version` in `custom_components/heating_panel/manifest.json` and add a matching
   section to `CHANGELOG.md` (for example, `## [0.4.0] - YYYY-MM-DD`). Run
   `node src/build.js` and commit any generated changes alongside them.
2. On the merged release commit, create and push the matching annotated tag:
   `git tag -a v0.4.0 -m "Heating Panel 0.4.0"` and `git push origin v0.4.0`.
3. The release workflow checks the version, runs the tests, rebuilds the integration,
   and publishes `heating_panel.zip` with notes from the matching changelog section.
   For test builds, use a manifest version and changelog heading like `0.5.0-beta.1`
   and a tag like `v0.5.0-beta.1`. These publish as GitHub pre-releases.

## Roadmap

- [ ] First test against a real system (read-only)
- [x] Port-referenced pipes (`from`/`to` ports, automatic routing, junctions)
- [x] Standalone layout designer (static web app; import/export)
- [x] Tabs with a drawing library, gates, tiles and panel settings
- [ ] Housing `members` and topology-derived flow
- [x] Designer embedded in the panel (save directly)
- [ ] Automation rules (part 2)
- [ ] Submit to the public Marketplace catalog (installation from a link is supported)

See `CLAUDE.md` for design decisions and the reasoning behind them.

## License

This project is licensed under the [MIT License](LICENSE).
