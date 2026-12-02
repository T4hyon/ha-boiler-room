const assert = require('node:assert/strict');
const test = require('node:test');

globalThis.HTMLElement = class {};
globalThis.customElements = { get: () => true };
require('../src/components.js');
require('../src/panel-core.js');
require('../src/designer-model.js');
require('../src/sim.js');
const { HC, HeatingPanelLib: Lib, HPDesigner: D, HeatingSim } = globalThis;

test('water source variants and rotated inline fittings keep their native port geometry with snap off', () => {
  const ed = new D.Editor(D.blankLayout());
  ed.grid = 1;
  for (const [kind, y] of [['mains', 61], ['well', 23], ['cistern', 87]]) {
    const c = ed.component(ed.addComponent(`watersource:${kind}`, 10, 20));
    assert.equal(c.type, 'watersource');
    assert.equal(c.props.kind, kind);
    assert.deepEqual(HC.resolvePort(c, 'out'), { point: [164, 20 + y], dir: 'right' });
  }
  const valve = ed.addComponent('checkvalve', 10, 20);
  assert.equal(D.canMirror(ed.component(valve)), false);
  assert.equal(ed.mirror(valve), false);
  for (let i = 0; i < 3; i++) ed.rotate(valve);
  assert.equal(ed.component(valve).props.dir, 'up');
  assert.deepEqual(HC.resolvePort(ed.component(valve), 'in'), { point: [50, 100], dir: 'down' });
  assert.deepEqual(HC.resolvePort(ed.component(valve), 'out'), { point: [50, 20], dir: 'up' });
  const meter = ed.addComponent('meter', 10, 20);
  ed.rotate(meter);
  assert.deepEqual(HC.resolvePort(ed.component(meter), 'out'), { point: [76, 210], dir: 'down' });
  const shutoff = ed.addComponent('valve2', 10, 20);
  assert.equal(D.canMirror(ed.component(shutoff)), false);
  assert.equal(ed.mirror(shutoff), false);
  ed.rotate(shutoff);
  assert.deepEqual(HC.resolvePort(ed.component(shutoff), 'in'), { point: [40, 20], dir: 'up' });
  const mirrored = { type: 'valve2', x: 0, y: 0, props: { mirror: true } };
  assert.deepEqual(HC.resolvePort(mirrored, 'in'), { point: [0, 50], dir: 'left' });
  assert.equal(HC.valve2({ mirror: true }), HC.valve2());
  assert.deepEqual(HC.resolvePort({ type: 'checkvalve', x: 0, y: 0, props: { mirror: true } }, 'in'), { point: [0, 40], dir: 'left' });
  assert.equal(HC.checkvalve({ mirror: true }), HC.checkvalve());
  assert.deepEqual(HC.resolvePort({ type: 'checkvalve', x: 0, y: 0, props: { dir: 'left' } }, 'in'), { point: [80, 40], dir: 'right' });
});

test('sources draw an English default name that props.label replaces', () => {
  assert.match(HC.watersource(), />Mains<\/text>/);
  assert.doesNotMatch(HC.watersource(), /Netz/);
  assert.match(HC.watersource({ label: 'Netz' }), />Netz<\/text>/);
  assert.match(HC.watersource({ kind: 'well' }), />Well<\/text>/);
  assert.match(HC.watersource({ kind: 'cistern', label: 'Zisterne' }), />Zisterne<\/text>/);
});

test('optional active animates the internal stub of sources and check valves; default stays idle', () => {
  const live = /class="hc-flow"/;
  assert.doesNotMatch(HC.watersource(), live);
  assert.match(HC.watersource({ active: true }), live);
  assert.doesNotMatch(HC.watersource({ kind: 'cistern', fill: 50 }), live);
  assert.match(HC.watersource({ kind: 'cistern', fill: 50, active: true }), live);
  assert.doesNotMatch(HC.watersource({ kind: 'well', pumpOn: false }), live);
  assert.match(HC.watersource({ kind: 'well', pumpOn: true }), live);
  assert.doesNotMatch(HC.watersource({ kind: 'well', pumpOn: true, active: false }), live);
  assert.doesNotMatch(HC.checkvalve(), live);
  assert.match(HC.checkvalve({ active: true }), live);
  assert.match(HC.checkvalve({ active: true, dir: 'left' }), live);
});

test('well pump art has no SVG ids, so identical sources can share cached art', () => {
  const well = HC.watersource({ kind: 'well', level: 2.8, pumpOn: true });
  assert.doesNotMatch(well, /\bid="/);
  assert.doesNotMatch(well, /url\(#/);
  assert.equal(HC.watersource({ kind: 'well', level: 2.8, pumpOn: true }), well);
  assert.match(HC.pump({ on: true }), /<radialGradient id="pg\d+"/);
});

test('well level shows negative depths and the converted distance in metres', () => {
  assert.match(HC.watersource({ kind: 'well', level: -2.8 }), />-2\.8 m</);
  assert.match(HC.watersource({ kind: 'well', level: -2.8 }), /<path d="M19 55 /);
  assert.doesNotMatch(HC.watersource({ kind: 'cistern', fill: -5 }), /%</);
});

test('water slots are optional except the cumulative register, and water pipes ignore temperature', () => {
  const slots = Lib.deriveSlots({ components: [
    { id: 'm', type: 'meter', props: { reading: { $: 'register' }, flow: '$rate', today: '$today', error: '$problem' } },
    { id: 'w', type: 'watersource', props: { kind: 'well', pumpOn: '$well_pump', level: '$depth' } },
  ], pipes: [{ kind: 'water', active: '$pipe_on', t: '$ignored' }] });
  assert.deepEqual([...slots.values()].map(({ key, kind, optional }) => [key, kind, optional]), [
    ['register', 'waterVolume', false], ['rate', 'waterRate', true], ['today', 'waterVolume', true],
    ['problem', 'any', true], ['well_pump', 'binary', true], ['depth', 'number', true], ['pipe_on', 'binary', false],
  ]);
});

test('normalises volume and rate without substituting zero for invalid readings', () => {
  const { waterValue } = Lib;
  assert.equal(waterValue('1437', 'L', 'waterVolume'), 1.437);
  assert.equal(waterValue(128.437, 'm³', 'waterVolume'), 128.437);
  assert.ok(Math.abs(waterValue(1, 'gal', 'waterVolume') - .003785411784) < 1e-12);
  assert.equal(waterValue(2, 'imp gal/min', 'waterRate'), 9.09218);
  assert.ok(Math.abs(waterValue(3.6, 'm³/h', 'waterRate') - 60) < 1e-12);
  assert.equal(waterValue(0, 'L/min', 'waterRate'), 0);
  assert.equal(waterValue('unknown', 'L', 'waterVolume'), null);
  assert.equal(waterValue(' ', 'L', 'waterVolume'), null);
  assert.equal(waterValue(1, 'bar', 'waterRate'), null);
  assert.equal(waterValue(1500, 'mL', 'waterVolume'), .0015);
  assert.ok(Math.abs(waterValue(1, 'ft³', 'waterVolume') - .028316846592) < 1e-12);
  assert.ok(Math.abs(waterValue(2, 'CCF', 'waterVolume') - 5.6633693184) < 1e-12);
  assert.ok(Math.abs(waterValue(1, 'ft³/min', 'waterRate') - 28.316846592) < 1e-9);
  assert.equal(waterValue(60, 'mL/s', 'waterRate'), 3.6);
  assert.ok(Math.abs(waterValue(1440, 'gal/d', 'waterRate') - 3.785411784) < 1e-12);
  assert.ok(Lib.KINDS.waterVolume.test('sensor.m', { state: '1', attributes: { unit_of_measurement: 'CCF' } }));
  assert.ok(Lib.KINDS.waterRate.test('sensor.f', { state: '1', attributes: { unit_of_measurement: 'mL/s' } }));
});

test('the bound register is the accepted value: a reader error dims it but never hides it', () => {
  const props = { reading: 128.437, flow: 6.4, today: .148 };
  const opened = Lib.meterSample({ ...props, error: true }, 1000, 2000);
  assert.equal(opened.props.quality, 'error');
  assert.equal(opened.props.reading, 128.437);
  assert.equal(opened.props.timestamp, 1000);
  assert.equal(opened.props.flow, null);
  assert.equal(opened.props.today, .148);
  const cleared = Lib.meterSample(props, 1000, 3000);
  assert.equal(cleared.props.quality, 'ok');
  assert.equal(cleared.props.reading, 128.437);
  assert.equal(cleared.props.flow, 6.4);
  assert.equal(Lib.meterSample({ reading: null, error: true }, 1000, 2000).props.quality, 'unavailable');
  assert.equal(Lib.meterSample({ reading: null }, null).props.reading, null);
  const art = HC.meter(opened.props);
  assert.match(art, /<g opacity="0.55">[\s\S]*00128<tspan fill="#79c9f3">\.437/);
  assert.match(art, /Read error/);
});

test('freshness is opt-in and Stale takes precedence over a reader error', () => {
  const props = { reading: 128.437, flow: 0 };
  const off = Lib.meterSample(props, 1000, 1e12);
  assert.equal(off.deadline, null);
  assert.equal(off.props.quality, 'ok');
  assert.equal(Lib.meterSample({ ...props, freshness: 0 }, 1000, 1e12).props.quality, 'ok');
  const fresh = Lib.meterSample({ ...props, freshness: 10 }, 1000, 5000);
  assert.equal(fresh.deadline, 11000);
  assert.equal(fresh.props.quality, 'ok');
  assert.equal(Lib.meterSample({ ...props, freshness: 10, error: true }, 1000, 11000).props.quality, 'stale');
  assert.equal(Lib.meterSample({ ...props, freshness: 10 }, null, 1e12).props.quality, 'ok');
});

test('register preserves high readings, highlights decimals, and animates only with a healthy positive rate', () => {
  assert.match(HC.meter({ reading: 1234567.432, flow: 6.4, dir: 'down' }), /1234567<tspan fill="#79c9f3">\.432/);
  assert.match(HC.meter({ reading: 0, flow: 0 }), /0\.0 L\/min/);
  assert.doesNotMatch(HC.meter({ reading: 0, flow: 0 }), /class="hc-rot hc-spin"/);
  assert.match(HC.meter({ reading: 10, flow: 6 }), /class="hc-rot hc-spin"/);
  assert.doesNotMatch(HC.meter({ reading: 10, flow: 6, quality: 'stale' }), /class="hc-rot hc-spin"/);
  assert.match(HC.meter({ reading: 10, quality: 'error' }), /Read error/);
  assert.match(HC.meter(), /Unavailable/);
});

test('daily chart data uses HA calendar dates across DST and preserves missing vs. zero', () => {
  const now = new Date('2025-03-30T23:15:00Z'); // Mar 31 in Berlin
  const rows = [
    { start: Date.parse('2025-03-28T23:00:00Z'), change: 0 },
    { start: Date.parse('2025-03-29T23:00:00Z'), change: null },
    { start: Date.parse('2025-03-30T22:00:00Z'), change: .123 },
  ];
  const days = Lib.meterDays(rows, now, 'Europe/Berlin');
  assert.equal(days.length, 7);
  assert.deepEqual(days.slice(-3), [
    { date: 'Mar 29, 2025', value: 0, partial: false },
    { date: 'Mar 30, 2025', value: null, partial: false },
    { date: 'Mar 31, 2025', value: .123, partial: true },
  ]);
  assert.deepEqual(Lib.meterDays([], now, 'Europe/Berlin'), []);
});

test('the simulator meter advances for mains draw and not for well draw', () => {
  const sim = new HeatingSim();
  const before = sim.s.waterReading;
  sim.tick();
  assert.ok(sim.s.waterReading > before);
  sim.call('switch', 'turn_off', { entity_id: 'switch.heating_water_mains' });
  sim.call('switch', 'turn_on', { entity_id: 'switch.heating_water_well' });
  const atSwitch = sim.s.waterReading;
  sim.tick();
  assert.equal(sim.s.waterMainsFlow, 0);
  assert.ok(sim.s.waterWellFlow > 0);
  assert.equal(sim.s.waterReading, atSwitch);
});
