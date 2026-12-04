# Changelog

All notable changes to Heating Panel are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

## [0.14.0] - 2026-12-04

### Added

- Automatic water flow follows open paths from mains, pumped wells or a fresh-water
  station to drawing taps and consumers, and to drains opened by a valve with a signal.
  A fresh-water station whose cold inlet is not drawn supplies its hot side by itself.
  Check valves enforce direction and running circulation pumps drive closed return
  loops. The designer explains the path or why it is idle. The Water demo uses
  automatic flow; Manual drawings and explicit pipe overrides keep their behavior.

### Changed

- In Automatic drawings, domestic water pipes (and default-kind pipes connected to
  water parts) no longer keep their manual conditions: they need a drawn supply or a
  gate with **Automatic water flow** (`waterRole`) set. Consumer feeds no longer start
  them, and valves on the path gate the computed flow; a pipe's own `active` overrides
  it without two-port valve runs applying. A water gate without `waterRole` neither
  supplies nor draws.

## [0.13.0] - 2026-12-04

### Added

- Automatic heating flow: closed loops follow running pumps and open valves, with direction
  and animation speed from the pump. The designer explains each pipe's state. New drawings
  and the Heating demo use automatic flow; existing drawings stay manual until switched.
  Explicit pipe conditions still override automatic flow. Pipes that are not on a loop
  with a pump keep their manual conditions. Unsensed valves in pumped loops show their
  assumed position without presenting it as a sensor reading.

### Changed

- Save is highlighted only when there are unsaved changes in either layout designer. Without an
  opened folder, Download is the save action and follows the same rule.

## [0.12.0] - 2026-12-03

### Added

- A searchable **Parts** list for the current drawing in the designer and panel setup. Filter to problems, including unconnected ports and (in Home Assistant) unlinked required slots and links to missing or unavailable entities, then select a part to find it on the drawing.

### Changed

- Both layout designers group selected-part properties into General, Connections,
  Values/Links and Style tabs as applicable. Pipes have General and Style tabs.
  The editor remembers the last tab used for each part type while it is open.

## [0.11.0] - 2026-12-03

### Added

- Water parts for the panel and both designers: a rotatable pressure reducer
  (*Druckminderer*) with optional inlet and outlet pressure chips, and a compact drain
  (*Abfluss*, *Kanal*) that animates when its connected discharge pipe flows.
- Pellet boilers (Pelletkessel) and wood gasification boilers (Holzvergaser) in the panel
  and both designers. Pellet models show a hopper and auger with optional pellet level;
  wood gasifiers show a fill door and firebox with optional flue temperature and burn phase.
  Changing fuel on a boiler keeps its pipe connections.
- Wells can have one to eight pipe outlets along the shaft cover. Both designers can add
  or remove them and ask before removing an attached pipe. Each outlet animates with the
  pipe connected to it. Draw new pumps as separate parts; existing wells keep their side
  outlet and any built-in pump binding.

### Changed

- The demo's well uses a cover outlet with a separate well pump on its pipe.
- Designer: dragging on an empty area now draws a selection box (it used to pan); Shift+drag
  adds to the selection. Ctrl/Cmd+click toggles a part or pipe in the selection like
  Shift+click, and a click on an empty area clears it. Pan by holding Space and dragging,
  with the middle mouse button, with Ctrl/Cmd+drag on an empty area, or by scrolling with two
  fingers. On touch screens one finger draws a selection box, two fingers pan and pinch
  zooms. Applies to the standalone designer and the editor in Home Assistant.

## [0.10.0] - 2026-12-03

### Added

- Both designers can resize fixed-size symbols from 50% to 200%. Labels, value chips and
  ports scale with the artwork, and ports refit to the grid with Snap on. Layouts store it
  as a top-level `scale` percentage; an invalid value, or a `scale` on a type that cannot
  be scaled such as a tank, draws at 100% with a layout warning.
- Storage tanks have an optional corner radius, including square corners. Existing drawings
  keep their outline by default; connections and readings follow the adjusted shape.
- Part labels: pumps, valves, water meters, radiators, solar collectors, heat pumps, PV
  panels and taps take an optional `label`. Place it `below` (default), `above`, `left` or
  `right` of the symbol with `labelPos`, or select the part in the designer and drag its
  label anywhere (`labelAt`, snapped to the grid). A dragged label turns and mirrors with
  its part; the text stays upright. Both designers edit it, and the panel draws it and
  titles the part's value popover with it. Existing drawings look the same.
- Designer: the zone valve has a **Type** field. *Zone/shut-off valve* is the default; choose
  ball, globe/plug, diaphragm or control to turn it into that valve, keeping its id, binding
  (`open` becomes `position`), rotation, motor side and pipe connections. A manual or
  motorised valve converts back to a zone valve the same way. Each change is one undo step,
  in the standalone designer and in the editor in Home Assistant.
- Domestic hot-water pipes: besides cold water (`"kind": "water"`), a pipe can carry hot
  water (`"hotwater"`, light coral) or hot-water circulation (`"circulation"`, lilac). Both
  colours stay clear of the heating temperature scale and ignore `t`. Choose the kind in the
  pipe properties of both designers; gates offer the same kinds. Consumer hot inlets, taps,
  the fresh-water station and valves draw their stubs in the colour of an attached domestic
  water pipe. The demo's hot-water and circulation lines use the new kinds.
- Open pipe ends: a junction with only one pipe is drawn as an end cap with a short dashed
  tail (the pipe goes on, but is not connected here), in the panel and both designers. In the
  designer, drag a pipe from a port and drop it in free space to end it open; dragging that end
  onto a port connects it and removes the open end, and deleting its pipe (or the part at the
  pipe's other end) removes it too. An open end is not a validation problem: no warning and
  no banner in the panel.

### Changed

- The zone valve reads `open` like a valve position, so a binding keeps its meaning when the
  type changes: `closed`, `off`, 0 and unknown states (such as `opening` without a
  `current_position`) draw it closed, and HA `valve` entities use `current_position` when
  reported. Before, any text, including `closed`, drew it open. A zone valve without `open`
  still draws open.
- Both designers manage named and legacy tank nozzles in the *Ports* list. Adding a nozzle
  uses a free grid position. Removing a connected nozzle, coil or heating rod asks before
  removing its pipes in the same undoable edit.
- A junction with exactly one pipe is no longer an error: it is an open end. A junction with
  no pipe is still an error.
- Fresh-water station and tap stubs attached to a cold-water (`water`) pipe take the water
  colour instead of their temperature colour.

### Fixed

- The internal lines of the boiler, the solar collector, the radiator and the heat pump, PV
  and tank nozzles and tank coil leads now end exactly at their ports when the designer fitted
  a port to the grid. Before, they stopped a few units off the pipe, with a grey join between
  them. The internal lines keep their place (the boiler's loop stays above the burner); only
  the stub between the body and the port jogs to the fitted height.

## [0.9.0] - 2026-12-02

### Added

- Select a housing and drag its edges or corners to resize it without moving its contents.
- Deleting a tee with exactly two pipes joins their routes and keeps the first pipe's
  settings.
- Expansion vessels can be vertical or horizontal, with the pipe on either end. The display
  can show a dial, a number, both (the default), or a number over a colour-coded pressure level.
- Both designers can rotate and mirror 3-way and mixing valves, and place the motor head on
  either side of motorised valves. The motor letter and position chips stay upright.
  Existing drawings keep their defaults and port connections.
- Text (`text`, palette *Misc*): a free label or note on the drawing with
  several lines, bold and italic, font size, alignment, text colour, background colour,
  and a frame with colour, thickness and solid, dashed or dotted style. The box fits the
  text, or wraps it to a fixed width `w`. Both designers edit it in the properties panel
  with colour pickers and reject values that are not colours; the panel shows it as
  decoration (clickable only with a `more` slot).
- Designer: **? Help** in the toolbar (or <kbd>?</kbd>) opens a short guide to the
  designer: adding parts, connecting pipes, moving and rotating, multi-select with Shift,
  tabs and drawings, saving, and keyboard shortcuts. It is available in the standalone
  designer and in the editor in Home Assistant, and replaces the *How to* list in the side
  panel.

### Changed

- Designer palette: four sections instead of nine, *Energy supplies*, *Water*, *Piping*
  and *Misc*. Search and folding work as before.
- Designer properties: lists no longer have a separate *(default)* entry. The default value
  itself is marked, e.g. *right (default)*; choosing it still leaves the property unset.

### Fixed

- The whole end ring of a selected pipe can be dragged to reconnect it, with a visible
  drop target on ports, tank nozzles, and tees.

## [0.8.0] - 2026-12-02

### Added

- Ball, globe, diaphragm, control and angle valves with selectable actuators. Their one
  position input accepts open/closed or 0–100% and gates flow through connected pipes.
  Both designers list each valve by its English and German names; the Water and Heating
  demo tabs show examples, and the simulator adds a *Radiator valve position* sensor.
  Existing zone and check valves stay unchanged.

## [0.7.0] - 2026-12-02

### Added

- Water consumers for the *Water supply* palette: toilet, dishwasher, washing machine,
  shower, bathtub, washbasin / sink and garden tap (`consumer` with `props.kind`). Each has
  an inlet `in`; shower, bathtub and washbasin have an optional hot inlet `hot`. Optional
  bindings: `active` (on/off or a number above 0, e.g. a power sensor) animates the symbol,
  `flow` and the `today`/`month` totals show chips like the water meter, and `label` names it.
  Rotate them like the check valve; the symbol stays upright and the ports stay on the grid.
- A pipe without its own `active` expression that feeds a consumer flows while water
  flows into it, in the panel and in the designer's test mode: with `flow` bound, while
  `flow` is above 0; otherwise while `active` says it runs. A consumer shows *Idle* only
  for a real off or 0, a grey *–* while a bound `active` or `flow` has no value, and no
  status without either.
- Inline water filter (`filter`) with ports `in`/`out`, rotatable, with an optional label
  (beside the symbol when vertical, clear of the pipe), `active` flow binding and `status` dot.
- Palette search also finds the water parts by German name (e.g. *WC*, *Geschirrspüler*,
  *Waschmaschine*, *Dusche*, *Badewanne*, *Waschbecken*, *Außenhahn*, *Rückspülfilter*).
- The demo's *Water* tab and simulator include one of each consumer with simulated
  running cycles, a backwash filter and a hot-water line. The simulator draws the hot
  share of shower, bathtub and washbasin through the fresh-water station.
- Designer test mode: a click on a water consumer switches its `active` and `flow`
  together, so the symbol and its feed pipe change at once. A consumer's `active` slot
  that the layout compares with `gt`/`lt` (e.g. a power threshold) gets numeric test values.

### Fixed

- Placing, moving, rotating or mirroring a part with Snap enabled puts each port on a grid
  line across its direction, so collinear connections stay straight. Parts moved or copied
  together keep their relative positions. Existing drawings stay put on load; the demo
  project now has its ports on the default 10-unit grid.
- The designer previews a water meter's daily and monthly volumes separately from its
  cumulative register, just like the simulator bindings and live panel.

## [0.6.0] - 2026-12-01

### Added

- The standalone and Home Assistant designers show every pipe and wire port, connected or
  free. Markers highlight on hover and when reconnecting a pipe end. Only existing tank
  nozzles can be repositioned independently.
- The Home Assistant panel and the designer's test mode show a subtle nozzle at each PV
  output and heat pump power input that a wire attaches to. The layout format and port
  coordinates are unchanged.
- Radiator and solar collector: a port preset puts both connections on the same side or on
  opposite sides (`props.connect`), with the top connection left or right (`props.side`).
  Selectable in the designer's properties. Connected pipes follow, and existing drawings
  keep their current connections.

### Fixed

- Every designer symbol now selects and outlines its painted shape and visible ports,
  leaving pipes in the surrounding space clickable. Small symbols retain a grab area.

## [0.5.0] - 2026-12-01

### Added

- Designer: visible tank nozzles can be dragged around the tank edge, with attached pipes
  following. Optional labels and flow arrows also show in the panel. Existing layouts keep
  their tank connections.
- Designer: drag tank coils and the heating rod up or down on the drawing, or sideways
  across the tank to the other side, like sensors.
- Designer: a *Precision* setting (decimal places, default 3) for tank heights and tank side
  positions shown in fields, pipe ends and hints. Grid positions stay exact; off-grid
  drags and pixel steps use the selected precision.

### Fixed

- Designer: tanks and other symbols with oversized selection boxes now follow their visible
  outlines, so nearby pipes can be selected.

## [0.4.0] - 2026-12-01

### Added

- Pipes can connect directly to component ports, with automatic orthogonal routing,
  optional bend points and explicit junctions. Coordinate-based pipes still work.
- A standalone layout designer with a grouped component palette, adjustable grid steps,
  configurable tank sensors, and drag-to-connect pipes.
- Home Assistant admins can open **Edit layout** and save directly in the Heating panel.
  The editor loads on demand, checks for conflicting changes before saving, and backs up
  the previous files.
- Domestic water schematics with water sources, a check valve and a water meter.
- Multiple views in one panel, with tabs, gates and tiles for navigation and a drawing
  library. The demo now includes Home, Heating and Water views.
- Export and import whole projects or selected views and drawings. Include Home Assistant
  entity links when moving your own project, or leave them out when sharing it.
- Marketplace installation from a GitHub link and release-based updates, with opt-in betas.

### Changed

- Pipe corners can be rounded, and nearby crossings merge into a single bridge for a
  cleaner drawing.

### Fixed

- Fixes from the first real Home Assistant runs: the sidebar panel now survives options
  reloads without sending open browsers away and is removed when the integration is
  disabled or deleted.

## [0.3.0] and earlier

- Initial animated heating schematics, Home Assistant entity bindings, read-only value
  popovers and a demo simulator.
