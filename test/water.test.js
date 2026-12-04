const assert = require('node:assert/strict');
const test = require('node:test');

globalThis.HTMLElement = class {};
globalThis.customElements = { get: () => true };
require('../src/components.js');
require('../src/heating-flow.js');
require('../src/panel-core.js');
require('../src/designer-model.js');
require('../src/sim.js');
const { HC, HeatingPanelLib: Lib, HPDesigner: D, HeatingSim } = globalThis;

test('water source variants and rotated inline fittings keep their native port geometry with snap off', () => {
  const ed = new D.Editor(D.blankLayout());
  ed.grid = 1;
  for (const [kind, y] of [['mains', 61], ['cistern', 87]]) {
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

test('new wells have evenly spaced grid outlets matching the artwork and retain their level display', () => {
  const ed = new D.Editor(D.blankLayout());
  ed.grid = 20;
  const id = ed.addComponent('watersource:well', 100, 160);
  assert.deepEqual(ed.component(id).props, { kind: 'well', outlets: 1 });
  assert.equal(ed.setWellOutletCount(id, 3), true);
  const c = ed.component(id);
  assert.deepEqual(ed.portsOf(c).map(({ name, point, dir }) => [name, point, dir]), [
    ['out', [160, 160], 'up'], ['out2', [200, 160], 'up'], ['out3', [240, 160], 'up'],
  ]);
  const art = HC.watersource({ ...c.props, level: -2.8 });
  for (const x of [60, 100, 140]) assert.match(art, new RegExp(`M${x} 30V0`));
  assert.match(art, />-2\.8 m</);
  assert.doesNotMatch(art, /scale\(\.48\)/);
  for (const n of [0, 2.5, '2', HC.MAX_WELL_OUTLETS + 1]) assert.equal(ed.setWellOutletCount(id, n), false);
  assert.equal(HC.resolvePort(c, 'out4'), null);
  assert.deepEqual(ed.portsOf(c).map(({ name, optional }) => [name, optional]), [['out', false], ['out2', true], ['out3', true]]);
  assert.deepEqual(Lib.prepareDrawing(ed.cur).warnings, [`port "${id}.out": open end; no pipe is connected.`], 'the first outlet is required');
  assert.notEqual(ed.connectToPoint(`${id}.out`, [160, 60]), -1);
  assert.deepEqual(Lib.prepareDrawing(ed.cur).warnings, [], 'further cover outlets may stay unused');
  const invalid = { ...c, props: { kind: 'well', outlets: '$not_a_slot' } };
  assert.match(Lib.prepareDrawing({ ...ed.cur, components: [invalid] }).warnings[0], /"outlets" must be a whole number/);
  assert.equal(Lib.resolveProps(invalid, () => 2).outlets, '$not_a_slot');
  assert.equal(Lib.deriveSlots({ components: [invalid] }).size, 0);
});

const liveNozzles = (art) => [...art.matchAll(/<path class="hc-flow"[^>]*d="M(\d+) 30V0"/g)].map((m) => +m[1]);

test('each well cover outlet animates with its own attached pipe, not with a shared well flag', () => {
  const L = { ...D.blankLayout(), components: [
    { id: 'well', type: 'watersource', x: 100, y: 200, props: { kind: 'well', outlets: 3 } },
    { id: 'house_pump', type: 'pump', x: 120, y: 100, props: { on: '$house' } },
    { id: 'garden_pump', type: 'pump', x: 200, y: 20, props: { on: '$garden' } },
  ], pipes: [
    { from: 'well.out', to: 'house_pump.in', kind: 'water', active: '$house' },
    { from: 'well.out2', to: 'garden_pump.in', kind: 'water', active: '$garden' },
  ] };
  const { errors, pipes } = Lib.prepareDrawing(L);
  assert.deepEqual(errors, []);
  const well = L.components[0];
  const art = (house, garden) => {
    const resolve = (v) => Lib.resolveBinding(v, (k) => ({ house, garden })[k]);
    const { livePorts } = Lib.pipeStates(pipes, new Map(), resolve);
    return HC.watersource(Lib.drawProps(well, Lib.resolveProps(well, () => null), { livePorts }));
  };
  assert.deepEqual(liveNozzles(art(true, false)), [60]);
  assert.deepEqual(liveNozzles(art(false, true)), [100]);
  assert.deepEqual(liveNozzles(art(true, true)), [60, 100]);
  assert.deepEqual(liveNozzles(art(false, false)), []);
  const shared = { ...well, props: { ...well.props, active: true, pumpOn: true } };
  assert.deepEqual(liveNozzles(HC.watersource(Lib.drawProps(shared, Lib.resolveProps(shared, () => null), { livePorts: new Map() }))), [],
    'a well-wide flag does not animate cover outlets');
});

test('the demo well feeds a separate pump part from its cover outlet', () => {
  const demo = require('../src/demo-project.json');
  const water = demo.drawings.water;
  const well = water.components.find(({ id }) => id === 'water_well');
  assert.ok(HC.validWellOutlets(well.props.outlets));
  assert.equal(well.props.pumpOn, undefined);
  const outlet = water.pipes.find(({ from }) => from === 'water_well.out');
  const pump = water.components.find(({ id }) => id === outlet.to.split('.')[0]);
  assert.equal(pump.type, 'pump');
  assert.deepEqual(Lib.prepareDrawing(water).warnings, []);
  const { pipes } = Lib.prepareDrawing(water);
  for (const rate of [0, 4.2]) {
    const val = (k) => ({ water_well_flow: rate, water_well_open: true, water_cold_flow: 4.2 })[k] ?? 0;
    const comps = water.components.map((c) => ({ c, p: Lib.resolveProps(c, val) }));
    const flow = Lib.automaticFlow(water, pipes, comps);
    const { livePorts } = Lib.pipeStates(pipes, new Map(), (v) => Lib.resolveBinding(v, val), Lib.consumerFeeds(comps), flow);
    const p = Lib.drawProps(well, Lib.resolveProps(well, val), { livePorts, flow });
    assert.deepEqual(liveNozzles(HC.watersource(p)), rate ? [60] : []);
    assert.equal(Lib.resolveBinding(pump.props.on, val), rate > 0);
  }
});

test('removing well outlets protects connected pipes and undo restores count and routes', () => {
  const ed = new D.Editor(D.blankLayout());
  ed.grid = 20;
  const id = ed.addComponent('watersource:well', 100, 200);
  ed.setWellOutletCount(id, 3);
  const refs = ['out', 'out2', 'out3'].map((name) => `${id}.${name}`);
  for (const ref of refs) assert.notEqual(ed.connectToPoint(ref, [ed.resolveRef(ref).point[0], 60]), -1);
  const before = Lib.prepareDrawing(ed.cur);
  assert.deepEqual(before.errors, []);
  assert.deepEqual(before.pipes.map(({ pts }) => pts[0]), [[160, 200], [200, 200], [240, 200]]);
  assert.equal(ed.setWellOutletCount(id, 2), false);
  assert.equal(ed.pipes.length, 3);
  assert.equal(ed.setWellOutletCount(id, 2, { removePipes: true }), true);
  assert.deepEqual(ed.pipes.map(({ from }) => from), refs.slice(0, 2));
  assert.equal(ed.resolveRef(refs[2]), null);
  assert.deepEqual(Lib.prepareDrawing(ed.cur).errors, []);
  ed.undo();
  assert.deepEqual(Lib.prepareDrawing(ed.cur).pipes, before.pipes);
  assert.equal(ed.setWaterSourceKind(id, 'cistern'), false);
  assert.equal(ed.setWaterSourceKind(id, 'cistern', { removePipes: true }), true);
  assert.deepEqual(ed.pipes.map(({ from }) => from), refs.slice(0, 1));
});

test('removing a well outlet also detects a point-based pipe ending there', () => {
  const ed = new D.Editor({ ...D.blankLayout(), components: [
    { id: 'well', type: 'watersource', x: 100, y: 120, props: { kind: 'well', outlets: 2 } },
  ], pipes: [{ pts: [[200, 80], [200, 120]], kind: 'water' }] });
  assert.equal(ed.setWellOutletCount('well', 1), false);
  assert.equal(ed.setWellOutletCount('well', 1, { removePipes: true }), true);
  assert.deepEqual(ed.pipes, []);
  ed.undo();
  assert.equal(ed.pipes.length, 1);
});

test('legacy wells keep their side outlet and render their resolved pump binding', () => {
  const c = { id: 'legacy', type: 'watersource', x: 10, y: 20, props: { kind: 'well', pumpOn: '$well_pump' } };
  assert.deepEqual(HC.portNames(c), ['out']);
  assert.deepEqual(HC.resolvePort(c, 'out'), { point: [164, 43], dir: 'right' });
  for (const on of [true, false]) {
    const art = HC.watersource(Lib.resolveProps(c, () => on));
    assert.match(art, /viewBox="0 0 154 124"/);
    assert.match(art, /M77 92V23H154/);
    assert.match(art, /scale\(\.48\)/);
    assert.equal(/class="hc-flow"/.test(art), on);
  }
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
