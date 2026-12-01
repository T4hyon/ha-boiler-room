# Changelog

All notable changes to Heating Panel are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- Designer: *Align to grid* lines up every part, port and bend of the open drawing with the
  grid in one undoable step. The demo project is aligned to the default 10-unit grid.

### Fixed

- Placing, moving, rotating or mirroring a part with Snap enabled puts each port on a grid
  line across its direction, so collinear connections stay straight. Parts moved or copied
  together keep their relative positions. Existing drawings stay put on load.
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
