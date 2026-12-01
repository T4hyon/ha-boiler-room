const assert = require('node:assert/strict');
const test = require('node:test');

// Water consumers (toilet, dishwasher, washing machine, …) and the inline water filter.
globalThis.HTMLElement = class {};
globalThis.customElements = { get: () => true };
require('../src/components.js');
require('../src/panel-core.js');
require('../src/designer-model.js');
require('../src/sim.js');
const { HC, HeatingPanelLib: Lib, HPDesigner: D, HeatingSim } = globalThis;
const demo = require('../src/demo-project.json');
const onGrid = (v, g = 20) => v % g === 0;

test('consumer palette entries set the kind and are found by English and German words', () => {
  const ed = new D.Editor(D.blankLayout());
  for (const kind of HC.CONSUMER_KINDS) {
    const c = ed.component(ed.addComponent(`consumer:${kind}`, 100, 100));
    assert.equal(c.type, 'consumer');
    assert.equal(c.props.kind, kind);
  }
  const ids = (q) => D.filterPalette(q).flatMap((g) => g.types);
  for (const [q, part] of [['wc', 'consumer:toilet'], ['Toilette', 'consumer:toilet'], ['geschirrspüler', 'consumer:dishwasher'],
    ['Waschmaschine', 'consumer:washer'], ['Dusche', 'consumer:shower'], ['Badewanne', 'consumer:bathtub'], ['Waschbecken', 'consumer:basin'],
    ['Gartenwasserhahn', 'consumer:garden'], ['Außenhahn', 'consumer:garden'],
    ['Wasserfilter', 'filter'], ['Rückspülfilter', 'filter']]) {
    assert.deepEqual(ids(q), [part], q);
  }
  assert.ok(ids('filter').includes('filter'));
  assert.ok(ids('Spüle').includes('consumer:basin'));
  assert.ok(D.PALETTE_GROUPS.find((g) => g.id === 'water').types.includes('consumer:washer'));
});

test('consumer ports sit on grid multiples in every direction and follow rotation', () => {
  const ed = new D.Editor(D.blankLayout());
  const id = ed.addComponent('consumer:shower', 100, 100);
  const c = ed.component(id);
  assert.ok(D.canRotate(c));
  const seen = [];
  for (let i = 0; i < 4; i++) {
    const inlet = HC.resolvePort(c, 'in'), hot = HC.resolvePort(c, 'hot');
    for (const p of [inlet, hot]) assert.ok(p.point.every((v) => onGrid(v - 100)), `${c.props.dir || 'right'}: ${p.point}`);
    assert.equal(inlet.dir, hot.dir);
    seen.push(inlet.dir);
    ed.rotate(id);
  }
  assert.deepEqual(seen, ['left', 'up', 'right', 'down']);
  assert.deepEqual(HC.resolvePort({ type: 'consumer', x: 0, y: 0, props: { dir: 'left' } }, 'in'), { point: [200, 60], dir: 'right' });
  assert.deepEqual(HC.resolvePort({ type: 'consumer', x: 0, y: 0, props: { dir: 'down' } }, 'hot'), null, 'a toilet has no hot inlet');
  assert.deepEqual(HC.resolvePort({ type: 'consumer', x: 0, y: 0, props: { kind: 'basin', dir: 'down' } }, 'hot'), { point: [80, 0], dir: 'up' });
  assert.equal(HC.resolvePort({ type: 'consumer', x: 0, y: 0, props: { dir: 'sideways' } }, 'in'), null);
  assert.deepEqual(HC.requiredPorts('consumer'), ['in'], 'the hot inlet is optional');
  assert.deepEqual(D.portList({ id: 'wc', type: 'consumer', x: 0, y: 0, props: { kind: 'toilet' } }).map((p) => p.name), ['in']);
  assert.deepEqual(D.portList({ id: 'tub', type: 'consumer', x: 0, y: 0, props: { kind: 'bathtub' } }).map((p) => p.name), ['in', 'hot']);
});

test('the filter is an inline fitting rotated like the check valve', () => {
  const ed = new D.Editor(D.blankLayout());
  const id = ed.addComponent('filter', 10, 20);
  assert.ok(D.canRotate(ed.component(id)));
  assert.deepEqual(HC.resolvePort(ed.component(id), 'in'), { point: [10, 60], dir: 'left' });
  ed.rotate(id);
  assert.deepEqual(HC.resolvePort(ed.component(id), 'in'), { point: [50, 20], dir: 'up' });
  assert.deepEqual(HC.resolvePort(ed.component(id), 'out'), { point: [50, 100], dir: 'down' });
  assert.match(HC.filter({ label: 'Backwash' }), />Backwash</);
  assert.doesNotMatch(HC.filter(), /<circle cx="70"/, 'no status dot without a status');
  assert.match(HC.filter({ status: 'warn' }), new RegExp(`fill="${HC.C.warn}"`));
  assert.match(HC.filter({ active: true }), /hc-flow/);
});

test('a consumer runs while active is on or above 0, or water flows', () => {
  const run = HC.consumerRunning;
  assert.equal(run({}), false);
  assert.equal(run({ active: true }), true);
  assert.equal(run({ active: false }), false);
  assert.equal(run({ active: 1850 }), true, 'a power value above 0');
  assert.equal(run({ active: 0 }), false);
  assert.equal(run({ active: null, flow: 6 }), true);
  assert.equal(run({ flow: 0 }), false);
  assert.match(HC.consumer({ kind: 'washer', active: 1200 }), /Running/);
  assert.match(HC.consumer({ kind: 'washer', active: 1200 }), /class="hc-rot hc-spin"/);
  assert.match(HC.consumer({ kind: 'dishwasher' }), /Idle/);
  assert.doesNotMatch(HC.consumer({ kind: 'dishwasher' }), /class="[^"]*(hc-spin|hc-flow)/);
});

test('consumer chips appear only for bound flow and totals', () => {
  const plain = HC.consumer({ kind: 'toilet', active: true });
  assert.doesNotMatch(plain, /L\/min|Today|Month/);
  const full = HC.consumer({ kind: 'washer', flow: 8, today: 0.048, month: 1.35 });
  assert.match(full, /8\.0 L\/min/);
  assert.match(full, /Today · 48 L/);
  assert.match(full, /Month · 1\.35 m³/);
  assert.match(HC.consumer({ kind: 'washer', today: null }), /Today · –/, 'an unassigned total shows a dash');
  assert.match(HC.consumer({ kind: 'dishwasher' }), />Dishwasher</);
  assert.match(HC.consumer({ kind: 'dishwasher', label: 'Kitchen' }), />Kitchen</);
  assert.doesNotMatch(HC.consumer({ kind: 'dishwasher', label: '' }), />Dishwasher</);
  // The hot stub shows when its port is connected, or when connections are unknown.
  const stub = (connected) => HC.consumer({ kind: 'shower', connected }).includes(HC.C.hot);
  assert.equal(stub(undefined), true);
  assert.equal(stub(['in']), false);
  assert.equal(stub(['in', 'hot']), true);
  assert.equal(HC.consumer({ kind: 'toilet' }).includes(HC.C.hot), false);
});

test('consumer slots are optional and filter the entity picker by kind', () => {
  const L = { version: 1, components: [
    { id: 'wm', type: 'consumer', x: 0, y: 0, props: { kind: 'washer', active: '$wm_power', flow: '$wm_flow', today: '$wm_today' } },
    { id: 'f', type: 'filter', x: 0, y: 0, props: { active: '$f_flow', status: '$f_status' } },
  ], pipes: [] };
  const slots = Lib.deriveSlots(L);
  assert.deepEqual(['wm_power', 'wm_flow', 'wm_today', 'f_status'].map((k) => slots.get(k).kind), ['running', 'waterRate', 'waterVolume', 'any']);
  assert.ok([...slots.values()].every((s) => s.optional));
  const st = (unit, state = '1') => ({ state, attributes: { unit_of_measurement: unit } });
  assert.ok(Lib.KINDS.running.test('sensor.wm_power', st('W', '1850')));
  assert.ok(Lib.KINDS.running.test('binary_sensor.wm_running', st(undefined, 'on')));
  assert.ok(!Lib.KINDS.running.test('sensor.wm_program', st(undefined, 'cotton')));
});

test('a pipe without active that feeds a running consumer flows', () => {
  const feeds = Lib.consumerFeeds([
    { c: { id: 'wm', type: 'consumer' }, p: { active: 300 } },
    { c: { id: 'wc', type: 'consumer' }, p: { flow: 0 } },
    { c: { id: 'pump', type: 'pump' }, p: { on: true } },
  ]);
  const on = (p) => Lib.pipeOn(p, (v) => v, feeds);
  assert.equal(on({ from: 'tee.port', to: 'wm.in' }), true);
  assert.equal(on({ from: 'wm.hot', to: 'tee.port' }), true);
  assert.equal(on({ from: 'tee.port', to: 'wc.in' }), false);
  assert.equal(on({ from: 'tee.port', to: 'pump.in' }), false);
  assert.equal(on({ from: 'tee.port', to: 'wm.in', active: false }), false, 'an explicit active wins');
  assert.equal(on({ from: 'a.out', to: 'b.in', active: true }), true);
});

test('the designer test mode switches a consumer and has a value to cycle', () => {
  const L = { version: 1, components: [{ id: 'wm', type: 'consumer', x: 0, y: 0, props: { kind: 'washer', active: '$wm_power' } }], pipes: [] };
  const t = new D.TestValues().sync(L);
  assert.equal(t.controlSlot(L.components[0]), 'wm_power');
  assert.deepEqual(t.cands.get('wm_power'), [false, true]);
});

test('the demo water tab has every consumer kind and a filter, all on the grid and valid', () => {
  const water = demo.drawings.water;
  const consumers = water.components.filter((c) => c.type === 'consumer');
  assert.deepEqual(consumers.map((c) => c.props.kind).sort(), [...HC.CONSUMER_KINDS].sort());
  assert.ok(water.components.some((c) => c.type === 'filter'));
  for (const c of consumers) {
    assert.ok(c.x % 10 === 0 && c.y % 10 === 0, c.id);
    for (const name of HC.HOT_KINDS.includes(c.props.kind) ? ['in', 'hot'] : ['in']) {
      assert.ok(water.pipes.some((p) => p.to === `${c.id}.${name}`), `${c.id}.${name} is connected`);
    }
  }
  const { fatal, errors, warnings } = Lib.validateLayout(demo);
  assert.equal(fatal, false);
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings.filter((w) => /consumer|filter|shower|bathtub|basin|toilet|washer|dishwasher|garden|tee_|hot_/.test(w)), []);
});

test('the simulator runs consumer cycles and adds them to the mains draw', () => {
  const sim = new HeatingSim();
  sim.minutes = 598; // the washing machine starts at 10:00
  sim.tick();
  assert.equal(sim.s.washerPower, 2000);
  assert.equal(sim.s.washerFlow, 8);
  assert.ok(sim.s.waterMainsFlow >= 8);
  const e = sim.entities();
  assert.equal(e['sensor.heating_washer_power'].state, '2000');
  assert.equal(e['sensor.heating_water_washer_flow'].attributes.unit_of_measurement, 'L/min');
  assert.equal(e['sensor.heating_water_washer_today'].state, '16');
  sim.minutes = 1078; // garden tap 18:00–18:30
  sim.tick();
  assert.equal(sim.s.gardenFlow, 14);
  const bindings = require('../src/sim-bindings.json');
  for (const slot of ['water_toilet_flow', 'dishwasher_power', 'washer_power', 'water_washer_today', 'water_shower_flow', 'water_bath_flow', 'water_basin_flow', 'water_garden_flow']) {
    assert.ok(e[bindings[slot]], slot);
  }
});

test('designer test values give period totals a day-sized volume, not the register', () => {
  const t = new D.TestValues().sync(demo);
  assert.equal(t.val('water_reading'), 128.437);
  assert.equal(t.val('water_today'), 0.148);
  assert.equal(t.val('water_washer_today'), 0.148);
  assert.match(HC.meter({ reading: t.val('water_reading'), today: t.val('water_today'), showToday: true }), /Today · 148 L/);
});
