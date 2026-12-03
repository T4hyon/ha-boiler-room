// Catalogue of components x states used by both the gallery and the SVG export.
(function (root) {
  const HC = root.HC;
  const valveStates = (render) => [
    ['open', 'Open (on)', () => render({ position: true })],
    ['closed', 'Closed (off)', () => render({ position: false })],
    ['partial', 'Partly open (35 %)', () => render({ position: 35 })],
    ['unlinked', 'Not linked', () => render({})],
    ['unavailable', 'Position unavailable', () => render({ positionMissing: true })],
  ];
  // Domestic water pipe kinds side by side.
  const domestic = (flow) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 100">${['water', 'hotwater', 'circulation']
    .map((kind, k) => `<g opacity="${flow ? 1 : 0.45}">${HC.pipePath(`M10 ${25 + 25 * k}H150`, { color: HC.mediumColor(kind), flow })}</g>`).join('')}</svg>`;
  root.HC_STATES = [
    { id: 'pump', title: 'Circulation pump', states: [
      ['off', 'Off', () => HC.pump({ on: false })],
      ['on-30', 'Running 30 %', () => HC.pump({ on: true, speed: 0.3 })],
      ['on-70', 'Running 70 %', () => HC.pump({ on: true, speed: 0.7 })],
      ['on-100', 'Running 100 %', () => HC.pump({ on: true, speed: 1 })],
      ['on-onoff', 'On/off pump (no speed signal)', () => HC.pump({ on: true })],
      ['on-down', 'Running 55 %, rotated ↓', () => HC.pump({ on: true, speed: 0.55, dir: 'down' })],
      ['fault', 'Fault', () => HC.pump({ fault: true })],
    ] },
    { id: 'valve3', title: '3-way diverting valve', states: [
      ['a', 'A ↔ AB (hot)', () => HC.valve3({ path: 'A', color: HC.tempColor(58) })],
      ['b', 'B ↔ AB (cold)', () => HC.valve3({ path: 'B', color: HC.tempColor(28) })],
      ['manual', 'Manual, no actuator', () => HC.valve3({ path: 'A', color: HC.tempColor(45), motor: false })],
      ['vertical', 'Vertical, mirrored, motor on left', () => HC.valve3({ dir: 'down', mirror: true, motorSide: 'left' })],
    ] },
    { id: 'mixer', title: 'Mixing valve (motorised)', states: [
      ['0', 'Closed – 0 %', () => HC.mixer({ pos: 0 })],
      ['40', 'Mixing – 40 %', () => HC.mixer({ pos: 0.4 })],
      ['100', 'Fully open – 100 %', () => HC.mixer({ pos: 1 })],
      ['vertical', 'Vertical, motor on right', () => HC.mixer({ pos: .4, dir: 'up', motorSide: 'right' })],
    ] },
    { id: 'valve2', title: 'Zone valve', states: [
      ['open', 'Open', () => HC.valve2({ open: true, color: HC.tempColor(50) })],
      ['closed', 'Closed', () => HC.valve2({ open: false })],
      ['motor-bottom', 'Motor below', () => HC.valve2({ motorSide: 'bottom' })],
    ] },
    ...[
      ['ball', 'Ball valve'], ['globe', 'Globe valve'], ['diaphragm', 'Diaphragm valve'], ['control', 'Control valve'],
    ].map(([type, title]) => ({ id: `valve-${type}`, title, states: valveStates((props) =>
      HC.valve({ type, actuator: type === 'control' ? 'motor' : 'manual', ...props })) })),
    { id: 'anglevalve', title: 'Angle valve', states: valveStates((props) => HC.anglevalve({ color: HC.WATER, ...props })) },
    { id: 'valve-actuators', title: 'Valve actuators and orientations', states: [
      ['motor-left', 'Motor, mirrored left', () => HC.valve({ type: 'control', actuator: 'motor', position: 60, dir: 'left' })],
      ['diaphragm-down', 'Diaphragm, downward', () => HC.valve({ type: 'globe', actuator: 'diaphragm', position: 35, dir: 'down' })],
      ['motor-angle', 'Motor, rotated angle valve', () => HC.anglevalve({ actuator: 'motor', position: 35, dir: 'up' })],
    ] },
    { id: 'buffer', title: 'Storage tank – sensor variants', states: [
      ['top', 'Top sensor only', () => HC.tank({ label: 'Buffer', sensors: { top: 52 } })],
      ['bottom', 'Bottom sensor only', () => HC.tank({ label: 'Buffer', sensors: { bottom: 31 } })],
      ['topbottom', 'Top + bottom', () => HC.tank({ label: 'Buffer', sensors: { top: 58, bottom: 29 } })],
      ['three', 'Top + mid + bottom', () => HC.tank({ label: 'Buffer', sensors: { top: 60, mid: 44, bottom: 29 } })],
      ['missing', 'Sensor without value', () => HC.tank({ label: 'Buffer', sensors: { top: 55, mid: null, bottom: 30 } })],
      ['side', 'Values beside the tank', () => HC.tank({ label: 'Buffer', sensorStyle: 'side', sensors: { top: 60, mid: 44, bottom: 29 } })],
    ] },
    { id: 'buffer2', title: 'Storage tank – coils and heating rod', states: [
      ['coil', 'Buffer, solar coil active', () => HC.tank({ label: '800 l Buffer', sensors: { top: 52, mid: 45, bottom: 38 }, coils: [{ t: 62, active: true }] })],
      ['rod', 'Rod via relay (on)', () => HC.tank({ label: '800 l Buffer', sensors: { top: 58, bottom: 34 }, heater: { on: true } })],
      ['rod-low', 'PV rod, 600 W', () => HC.tank({ label: '800 l Buffer', sensors: { top: 55, bottom: 32 }, heater: { power: 600, side: 'right' } })],
      ['rod-full', 'PV rod, 2.9 kW', () => HC.tank({ label: '800 l Buffer', sensors: { top: 62, bottom: 36 }, heater: { power: 2900, side: 'right' } })],
      ['rod-off', 'Rod off', () => HC.tank({ label: '800 l Buffer', sensors: { top: 48, bottom: 30 }, heater: { power: 0, side: 'right' } })],
      ['coilrod', 'Coil + heating rod (off)', () => HC.tank({ label: '800 l Buffer', sensors: { top: 50, bottom: 30 }, coils: [{ t: 40 }], heater: { on: false } })],
    ] },
    { id: 'dhw', title: 'Hot water tank (DHW)', states: [
      ['mono', '1 coil (monovalent)', () => HC.tank({ w: 110, h: 240, label: 'DHW 300 l', sensors: { top: 52, bottom: 33 }, coils: [{ t: 58, active: true }] })],
      ['bi-solar', '2 coils, solar active', () => HC.tank({ w: 110, h: 240, label: 'DHW 300 l', sensors: { top: 50, bottom: 36 }, coils: [{ t: 42 }, { t: 62, active: true }] })],
      ['bi-top', '2 coils, upper active', () => HC.tank({ w: 110, h: 240, label: 'DHW 300 l', sensors: { top: 58, mid: 45, bottom: 30 }, coils: [{ t: 70, active: true }, { t: 30 }] })],
      ['bi-rod', '2 coils + heating rod on', () => HC.tank({ w: 110, h: 240, label: 'DHW 300 l', sensors: { top: 61 }, coils: [{ t: 40 }, { t: 30 }], heater: { on: true, y: 0.47, side: 'right' } })],
    ] },
    { id: 'hx', title: 'Plate heat exchanger (e.g. fresh-water station)', states: [
      ['idle', 'Idle', () => HC.hx({ tPin: 48, tPout: 45, tSin: 14, tSout: 30, label: 'Fresh water' })],
      ['primary', 'Primary pump only', () => HC.hx({ primary: true, tPin: 60, tPout: 52, tSin: 14, tSout: 35, label: 'Fresh water' })],
      ['tapping', 'Hot water tapping', () => HC.hx({ primary: true, secondary: true, tPin: 60, tPout: 22, tSin: 12, tSout: 50, label: 'Fresh water' })],
      ['mirror', 'Mirrored (primary right)', () => HC.hx({ mirror: true, primary: true, secondary: true, tPin: 60, tPout: 22, tSin: 12, tSout: 50, label: 'Fresh water' })],
    ] },
    { id: 'collector', title: 'Solar collector', states: [
      ['night', 'Night', () => HC.collector({ tTop: 6, tBot: 5, sun: 0 })],
      ['stagnant', 'Sun, pump off (heating up)', () => HC.collector({ tTop: 78, tBot: 52, sun: 1 })],
      ['producing', 'Producing', () => HC.collector({ tTop: 64, tBot: 38, sun: 0.9, flow: true })],
      ['opposite', 'Opposite-side connection', () => HC.collector({ tTop: 64, tBot: 38, sun: 0.9, flow: true, connect: 'opposite' })],
    ] },
    { id: 'pv', title: 'PV panel', states: [
      ['night', 'Night', () => HC.pv({ power: 0, sun: 0 })],
      ['low', 'Cloudy – 650 W', () => HC.pv({ power: 650, sun: 0.3 })],
      ['full', 'Full sun – 5.4 kW', () => HC.pv({ power: 5400, sun: 1 })],
    ] },
    { id: 'vessel', title: 'Expansion vessel (pressure display)', states: [
      ['ok', 'Heating – 1.62 bar', () => HC.vessel({ label: '35 l', p: 1.62 })],
      ['warn', 'High – 2.70 bar', () => HC.vessel({ label: '35 l', p: 2.7 })],
      ['low', 'Too low – 0.74 bar', () => HC.vessel({ label: '35 l', p: 0.74 })],
      ['none', 'No sensor value', () => HC.vessel({ label: '35 l' })],
      ['solar', 'Solar – 3.38 bar', () => HC.vessel({ label: '25 l', color: 'white', p: 3.38, min: 2.5, max: 4.5, relief: 6, scaleMax: 8 })],
      ['analog', 'Analog only, connection on top', () => HC.vessel({ p: 1.62, display: 'analog', portSide: 'top' })],
      ['digital', 'Digital only, connection on left', () => HC.vessel({ p: 1.62, display: 'digital', orientation: 'horizontal', portSide: 'left' })],
      ['level', 'Pressure level, connection on right', () => HC.vessel({ p: 2.7, display: 'level', orientation: 'horizontal' })],
      ['sideways', 'Analog + digital, connection on left', () => HC.vessel({ p: 1.62, label: '35 l', orientation: 'horizontal', portSide: 'left' })],
    ] },
    { id: 'gauge', title: 'Pressure gauge (standalone)', states: [
      ['none', 'No sensor', () => HC.gauge({ label: 'Heating' })],
      ['ok', 'Normal – 1.65 bar', () => HC.gauge({ p: 1.65, label: 'Heating' })],
      ['warn', 'High – 2.7 bar', () => HC.gauge({ p: 2.7, label: 'Heating' })],
      ['low', 'Too low – 0.7 bar', () => HC.gauge({ p: 0.7, label: 'Heating' })],
      ['relief', 'At relief valve – 3.1 bar', () => HC.gauge({ p: 3.1, label: 'Heating' })],
      ['solar', 'Solar – 3.4 bar', () => HC.gauge({ p: 3.4, min: 2.5, max: 4.5, relief: 6, scaleMax: 8, label: 'Solar' })],
    ] },
    { id: 'regulator', title: 'PV power controller (for heating rod)', states: [
      ['off', 'No surplus', () => HC.regulator({ power: 0 })],
      ['low', '650 W', () => HC.regulator({ power: 650 })],
      ['full', '2.85 kW', () => HC.regulator({ power: 2850 })],
    ] },
    { id: 'tap', title: 'Tap (hot-water consumer)', states: [
      ['closed', 'Closed', () => HC.tap({ flow: 0, t: 45 })],
      ['open', 'Open – 9.4 L/min', () => HC.tap({ flow: 9.4, t: 49 })],
      ['mirror', 'Mirrored (inlet right)', () => HC.tap({ flow: 6.2, t: 47, mirror: true })],
    ] },
    { id: 'watersource', title: 'Water sources', states: [
      ['mains', 'House connection', () => HC.watersource({ p: 3.2, t: 12 })],
      ['well', 'Well with three outlets, two in use', () => HC.watersource({ kind: 'well', outlets: 3, level: 2.8, livePorts: ['out', 'out3'] })],
      ['well-legacy', 'Legacy well with built-in pump', () => HC.watersource({ kind: 'well', level: 2.8, pumpOn: true })],
      ['cistern', 'Cistern – 68% full', () => HC.watersource({ kind: 'cistern', fill: 68 })],
    ] },
    { id: 'checkvalve', title: 'Non-return valve', states: [
      ['right', 'Flow to the right', () => HC.checkvalve()],
      ['left', 'Flow to the left', () => HC.checkvalve({ dir: 'left' })],
      ['active', 'Water flowing', () => HC.checkvalve({ active: true })],
    ] },
    { id: 'meter', title: 'Water meter', states: [
      ['idle', 'Idle – 0.0 L/min', () => HC.meter({ reading: 128.437, flow: 0 })],
      ['flow', 'Flowing with calendar totals', () => HC.meter({ reading: 128.437, flow: 6.4, today: .148, month: 4.28, showToday: true, showMonth: true })],
      ['stale', 'Stale', () => HC.meter({ reading: 128.437, quality: 'stale' })],
      ['error', 'Read error', () => HC.meter({ reading: 128.437, quality: 'error' })],
      ['none', 'Unavailable', () => HC.meter()],
    ] },
    { id: 'pressurereducer', title: 'Pressure reducer', states: [
      ['bare', 'Without pressure readouts', () => HC.pressurereducer()],
      ['pressures', 'Inlet and outlet pressure', () => HC.pressurereducer({ pIn: 5.2, pOut: 3, active: true })],
      ['vertical', 'Vertical, inlet reading unavailable', () => HC.pressurereducer({ dir: 'down', pIn: null, pOut: 3 })],
    ]},
    { id: 'drain', title: 'Drain / sewer', states: [
      ['idle', 'Idle', () => HC.drain()],
      ['active', 'Water flowing into the drain', () => HC.drain({ active: true })],
    ]},
    { id: 'filter', title: 'Water filter', states: [
      ['idle', 'Idle', () => HC.filter({ label: 'Backwash filter' })],
      ['active', 'Water flowing', () => HC.filter({ active: true, label: 'Backwash filter' })],
      ['due', 'Cleaning due (status warn)', () => HC.filter({ status: 'warn', label: 'Backwash filter' })],
      ['down', 'Vertical (dir down), label beside', () => HC.filter({ dir: 'down', active: true, label: 'Backwash filter' })],
      ['up', 'Vertical (dir up), label beside', () => HC.filter({ dir: 'up', label: 'Backwash filter' })],
    ] },
    { id: 'consumer', title: 'Water consumers', states: [
      ['toilet', 'Toilet – idle', () => HC.consumer({ kind: 'toilet', flow: 0 })],
      ['toilet-plain', 'Toilet – no binding (no status)', () => HC.consumer({ kind: 'toilet' })],
      ['toilet-run', 'Toilet – flushing', () => HC.consumer({ kind: 'toilet', flow: 6, today: .042 })],
      ['dishwasher', 'Dishwasher – running (power 1850 W), no water intake', () => HC.consumer({ kind: 'dishwasher', active: 1850, flow: 0 })],
      ['dishwasher-unknown', 'Dishwasher – power sensor unavailable', () => HC.consumer({ kind: 'dishwasher', active: null })],
      ['washer', 'Washing machine – running with totals', () => HC.consumer({ kind: 'washer', active: true, flow: 8.5, today: .048, month: 1.35 })],
      ['washer-idle', 'Washing machine – idle, inlet on the right', () => HC.consumer({ kind: 'washer', active: 0, dir: 'left' })],
      ['shower', 'Shower – running, hot inlet', () => HC.consumer({ kind: 'shower', flow: 9 })],
      ['bathtub', 'Bathtub – filling, inlets on top', () => HC.consumer({ kind: 'bathtub', active: true, dir: 'down' })],
      ['basin', 'Washbasin – running, inlets below', () => HC.consumer({ kind: 'basin', flow: 4.5, dir: 'up' })],
      ['garden', 'Garden tap – running', () => HC.consumer({ kind: 'garden', flow: 14 })],
    ] },
    { id: 'junction', title: 'Junction (shared pipe endpoint)', states: [
      ['tee', 'Tee', () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 65">${HC.pipePath('M10 20H110 M60 20V55')}${HC.place(HC.junction(), 60, 20)}</svg>`],
    ] },
    { id: 'housing', title: 'Housing (components in one casing)', states: [
      ['top', 'Label on top', () => HC.housing({ w: 220, h: 110, label: 'Fresh-water station' })],
      ['bottom', 'Label at the bottom', () => HC.housing({ w: 220, h: 110, label: 'Solar station', labelPos: 'bottom' })],
    ] },
    { id: 'text', title: 'Text (free label)', states: [
      ['plain', 'Plain, no frame', () => HC.text({ text: 'Boiler room', size: 18, bold: true })],
      ['solid', 'Background, solid frame', () => HC.text({ text: 'Service: call 0800 123\nLast check 2026-03', bg: '#1f2630', frameWidth: 1.5 })],
      ['dashed', 'Italic, dashed frame', () => HC.text({ text: 'Planned: second buffer', italic: true, color: '#ffb020', frame: '#ffb020', frameWidth: 2, frameStyle: 'dashed' })],
      ['dotted', 'Wrapped, centred, dotted frame', () => HC.text({ text: 'Fixed width wraps long text onto several lines', w: 160, align: 'center', frameWidth: 2, frameStyle: 'dotted', bg: '#12324a' })],
    ] },
    { id: 'radiator', title: 'Radiator', states: [
      ['cold', 'Cold, no flow', () => HC.radiator({ tIn: 22, tOut: 21, flow: false })],
      ['warm', 'Warming up', () => HC.radiator({ tIn: 38, tOut: 26 })],
      ['hot', 'Hot', () => HC.radiator({ tIn: 58, tOut: 44 })],
      ['same-side', 'Same-side connection (right)', () => HC.radiator({ tIn: 50, tOut: 40, connect: 'same', side: 'right' })],
    ] },
    { id: 'boiler', title: 'Oil boiler', states: [
      ['off', 'Standby', () => HC.boiler({ on: false, tFlow: 32, tRet: 30 })],
      ['heatup', 'Burner on, pump off', () => HC.boiler({ on: true, tFlow: 62, tRet: 40 })],
      ['on', 'Burner on, pump running', () => HC.boiler({ on: true, flow: true, tFlow: 68, tRet: 45 })],
      ['afterrun', 'Pump after-run', () => HC.boiler({ on: false, flow: true, speed: 0.6, tFlow: 55, tRet: 44 })],
      ['fault', 'Fault', () => HC.boiler({ fault: true, tFlow: 40, tRet: 38 })],
    ] },
    { id: 'gasboiler', title: 'Gas boiler', states: [
      ['off', 'Standby', () => HC.boiler({ fuel: 'gas', on: false, tFlow: 30, tRet: 29 })],
      ['on', 'Burner on, pump running', () => HC.boiler({ fuel: 'gas', on: true, flow: true, tFlow: 62, tRet: 42 })],
      ['fault', 'Fault', () => HC.boiler({ fuel: 'gas', fault: true, tFlow: 35, tRet: 34 })],
    ] },
    { id: 'pelletboiler', title: 'Pellet boiler / Pelletkessel', states: [
      ['off', 'Standby', () => HC.boiler({ fuel: 'pellet', pelletLevel: 72, tFlow: 32, tRet: 30 })],
      ['on', 'Firing, low pellet level', () => HC.boiler({ fuel: 'pellet', pelletLevel: 18, on: true, flow: true, tFlow: 66, tRet: 45 })],
      ['unknown', 'Pellet level unavailable', () => HC.boiler({ fuel: 'pellet', pelletLevel: null })],
    ] },
    { id: 'woodgasifier', title: 'Wood gasification boiler / Holzvergaser', states: [
      ['heatup', 'Heating up', () => HC.boiler({ fuel: 'wood gasification', on: true, tFlow: 44, tRet: 32, tFlue: 95, burnPhase: 'heating up' })],
      ['burning', 'Burning', () => HC.boiler({ fuel: 'wood gasification', on: true, flow: true, tFlow: 77, tRet: 60, tFlue: 176, burnPhase: 'burning' })],
      ['burnout', 'Burning out', () => HC.boiler({ fuel: 'wood gasification', flow: true, tFlow: 63, tRet: 51, tFlue: 90, burnPhase: 'burning out' })],
    ] },
    { id: 'heatpump', title: 'Heat pump (monobloc)', states: [
      ['off', 'Off', () => HC.heatpump({ mode: 'off', tFlow: 28, tRet: 27, tOut: 4 })],
      ['heat', 'Heating', () => HC.heatpump({ mode: 'heat', cop: 3.8, tFlow: 39, tRet: 32, tOut: 4 })],
      ['defrost', 'Defrost', () => HC.heatpump({ mode: 'defrost', tFlow: 30, tRet: 31, tOut: -2 })],
    ] },
    { id: 'wire', title: 'Power lines (PV share)', states: [
      ['pv', '100 % PV', () => HC.wireDemo({ pv: 1 })],
      ['mixed', '70 % PV / 30 % grid', () => HC.wireDemo({ pv: 0.7 })],
      ['mixed2', '30 % PV / 70 % grid', () => HC.wireDemo({ pv: 0.3 })],
      ['grid', '100 % grid', () => HC.wireDemo({ pv: 0 })],
      ['off', 'No power', () => HC.wireDemo({ on: false })],
    ] },
    { id: 'pipe', title: 'Pipes & crossing', states: [
      ['idle', 'Idle', () => HC.crossing({})],
      ['fwd', 'Flow →, ↓', () => HC.crossing({ flowH: 1, flowV: 1 })],
      ['rev', 'Flow ←, ↑', () => HC.crossing({ flowH: -1, flowV: -1 })],
      ['water', 'Cold water, hot water, circulation (flowing)', () => domestic(1)],
      ['water-idle', 'Cold water, hot water, circulation (idle)', () => domestic(0)],
      ['open', 'Open ends (not connected)', () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 100">${HC.pipePath('M20 30H120', { color: HC.HOT_WATER })}${HC.openEnd([120, 30], 'right')}${HC.pipePath('M30 90V60', { color: HC.tempColor(40) })}${HC.openEnd([30, 60], 'up')}</svg>`],
    ] },
    { id: 'badge', title: 'Temperature labels', states: [
      ['cold', '18.4 °C', () => HC.badge({ t: 18.4, name: 'Return' })],
      ['mid', '36.0 °C', () => HC.badge({ t: 36, name: 'Buffer mid' })],
      ['hot', '64.2 °C', () => HC.badge({ t: 64.2, name: 'Flow' })],
    ] },
    { id: 'gate', title: 'Gate (pipe continues in another tab)', states: [
      ['right', 'To "Substation", 58 °C', () => HC.gate({ target: 'Substation', t: 58, link: true })],
      ['left', 'Labelled, with a value', () => HC.gate({ dir: 'left', label: 'Mains water', target: 'Home', value: 2.4, unit: 'L/min', t: 12, link: true })],
      ['water', 'On a cold-water pipe', () => HC.gate({ label: 'Cold water', target: 'Water', t: 12, kind: 'water', link: true })],
      ['down', 'Pointing down', () => HC.gate({ dir: 'down', target: 'Water', t: 45, link: true })],
      ['nolink', 'Navigation off / no value', () => HC.gate({ target: 'Heating', t: null })],
    ] },
    { id: 'tile', title: 'Tile (summary of a tab)', states: [
      ['ok', 'Status on', () => HC.tile({ target: 'Heating', rows: [{ label: 'Flow', value: 41.2, unit: '°C' }, { label: 'Return', value: 33.9, unit: '°C' }, { label: 'Pressure', value: 1.62, unit: 'bar' }], status: true, link: true })],
      ['warn', 'Warning, own title', () => HC.tile({ title: 'Hot water', target: 'Water', rows: [{ label: 'Tank top', value: 44.5, unit: '°C' }, { label: 'Tap flow', value: 7.9, unit: 'L/min' }], status: 'warn', link: true })],
      ['off', 'Off, no values yet', () => HC.tile({ target: 'Solar', rows: [{ label: 'Collector', value: null, unit: '°C' }, { label: 'PV power', value: null, unit: 'W' }], status: false })],
    ] },
  ];
})(typeof window !== 'undefined' ? window : globalThis);
