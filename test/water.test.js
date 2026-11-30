const assert = require('node:assert/strict');
const test = require('node:test');

globalThis.HTMLElement = class {};
globalThis.customElements = { get: () => true };
require('../src/components.js');
require('../src/panel-core.js');
require('../src/designer-model.js');
require('../src/sim.js');
const { HC, HeatingPanelLib: Lib, HPDesigner: D, HeatingSim } = globalThis;

test('water source variants and rotated inline fittings keep their port directions', () => {
  const ed = new D.Editor(D.blankLayout());
  for (const [kind, y] of [['mains', 61], ['well', 23], ['cistern', 87]]) {
    const c = ed.component(ed.addComponent(`watersource:${kind}`, 10, 20));
    assert.equal(c.type, 'watersource');
    assert.equal(c.props.kind, kind);
    assert.deepEqual(HC.resolvePort(c, 'out'), { point: [164, 20 + y], dir: 'right' });
  }
  const valve = ed.addComponent('checkvalve', 10, 20);
  ed.rotate(valve);
  ed.mirror(valve);
  assert.deepEqual(HC.resolvePort(ed.component(valve), 'in'), { point: [50, 100], dir: 'down' });
  assert.deepEqual(HC.resolvePort(ed.component(valve), 'out'), { point: [50, 20], dir: 'up' });
  const meter = ed.addComponent('meter', 10, 20);
  ed.rotate(meter);
  assert.deepEqual(HC.resolvePort(ed.component(meter), 'out'), { point: [76, 210], dir: 'down' });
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
});

test('camera rejection keeps last good reading, time and totals until a fresh accepted sample', () => {
  const props = { reading: 128.437, flow: 0, today: .148, freshness: 10 };
  const good = Lib.meterSample(props, null, 1000, 1000);
  assert.equal(good.deadline, 11000);
  assert.equal(good.props.quality, 'ok');
  assert.equal(good.props.flow, 0);
  const candidate = { ...props, reading: 555.5, today: 2, flow: 6.4 };
  const rejected = Lib.meterSample({ ...candidate, error: true }, good, 2000, 2000);
  assert.deepEqual(rejected.sample, good.sample);
  assert.equal(rejected.props.quality, 'error');
  assert.equal(rejected.props.flow, null);
  assert.equal(rejected.props.today, .148);
  assert.equal(Lib.meterSample(candidate, rejected, 2000, 3000).props.reading, 128.437);
  const stale = Lib.meterSample({ ...candidate, error: true }, rejected, 2000, 11000);
  assert.equal(stale.props.quality, 'stale');
  assert.equal(stale.props.timestamp, 1000);
  const recovered = Lib.meterSample({ ...props, reading: 128.5 }, stale, 12000, 12000);
  assert.equal(recovered.props.quality, 'ok');
  assert.equal(recovered.props.reading, 128.5);
  assert.equal(Lib.meterSample({ reading: null }, null, null).props.quality, 'unavailable');
  assert.equal(Lib.meterSample({ reading: 999, error: true }, null, 2000, 2000).props.reading, undefined);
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
