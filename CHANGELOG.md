# Changelog

All notable changes to Heating Panel are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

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
