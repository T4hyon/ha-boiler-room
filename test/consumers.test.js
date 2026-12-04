const assert = require('node:assert/strict');
const test = require('node:test');

// Water consumers (toilet, dishwasher, washing machine, …) and the inline water filter.
globalThis.HTMLElement = class {};
globalThis.customElements = { get: () => true };
require('../src/components.js');
require('../src/heating-flow.js');
require('../src/panel-core.js');
require('../src/designer-model.js');
require('../src/sim.js');
const { HC, HeatingPanelLib: Lib, HPDesigner: D, HeatingSim } = globalThis;
const demo = require('../src/demo-project.json');
const onGrid = (v, g = 20) => v % g === 0;

function demoWater(val) {
  const water = demo.drawings.water;
  const pipes = demoWater.pipes ??= Lib.prepareDrawing(water).pipes;
  const comps = water.components.map((c) => ({ c, p: Lib.resolveProps(c, val) }));
  const flow = Lib.automaticFlow(water, pipes, comps);
  const { states } = Lib.pipeStates(pipes, new Map(), (p) => Lib.resolveBinding(p, val), Lib.consumerFeeds(comps), flow);
  return { comps, states, on: (pred) => states[pipes.findIndex(({ p }) => pred(p))].on };
}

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
  assert.match(HC.consumer({ kind: 'dishwasher', active: 0 }), /Idle/);
  assert.doesNotMatch(HC.consumer({ kind: 'dishwasher' }), /class="[^"]*(hc-spin|hc-flow)/);
});

test('a consumer shows Idle only for a real off value, a dash while a bound value is missing, nothing without bindings', () => {
  const status = (props) => {
    const m = /<text x="\d+" y="46"[^>]*>([^<]*)<\/text>/.exec(HC.consumer({ kind: 'dishwasher', ...props }));
    return m ? m[1] : null;
  };
  assert.equal(status({ active: 0 }), 'Idle');
  assert.equal(status({ active: false }), 'Idle');
  assert.equal(status({ flow: 0 }), 'Idle');
  assert.equal(status({ active: 1850 }), 'Running');
  assert.equal(status({ active: null }), '–', 'an unavailable power sensor is unknown, not idle');
  assert.equal(status({ flow: null }), '–');
  assert.equal(status({ active: 0, flow: null }), '–', 'a missing flow keeps the state unknown');
  assert.equal(status({ active: null, flow: 6 }), 'Running');
  assert.equal(status({}), null, 'no binding: no status');
  // Bound but without a value resolves to null; a prop that is not set stays absent.
  const props = Lib.resolveProps({ type: 'consumer', props: { kind: 'dishwasher', active: '$dw_power' } }, () => null);
  assert.deepEqual(props, { kind: 'dishwasher', active: null });
  assert.equal(status(props), '–');
});

test('with flow bound, feed pipes and inlet stubs follow flow; active still keeps the symbol running', () => {
  assert.equal(HC.consumerFeeding({ active: 2000 }), true, 'only active: the feed follows it');
  assert.equal(HC.consumerFeeding({ active: 2000, flow: 0 }), false);
  assert.equal(HC.consumerFeeding({ active: 2000, flow: null }), false);
  assert.equal(HC.consumerFeeding({ active: 0, flow: 8 }), true);
  assert.equal(HC.consumerFeeding({}), false);
  const heating = HC.consumer({ kind: 'washer', active: 2000, flow: 0 });
  assert.match(heating, /Running/);
  assert.match(heating, /class="hc-rot hc-spin"/);
  assert.doesNotMatch(heating, /class="hc-flow"/, 'no water in the inlet stub between intakes');
  assert.match(HC.consumer({ kind: 'washer', active: 2000, flow: 8 }), /<g opacity="1"><path data-outline d="M0 60H22"(?:(?!<\/g>).)*class="hc-flow"/);
  const hotStub = (flow) => /<g opacity="1"><path data-outline d="M80 0V22"/.test(HC.consumer({ kind: 'bathtub', dir: 'down', active: true, flow, connected: ['in', 'hot'] }));
  assert.equal(hotStub(0), false, 'the hot stub stays idle while no water flows');
  assert.equal(hotStub(12), true);
  const feeds = Lib.consumerFeeds([
    { c: { id: 'wm', type: 'consumer' }, p: { active: 2000, flow: 0 } },
    { c: { id: 'dw', type: 'consumer' }, p: { active: 120 } },
  ]);
  const on = (to) => Lib.pipeOn({ from: 'tee.port', to }, (v) => v, feeds);
  assert.equal(on('wm.in'), false);
  assert.equal(on('dw.in'), true);
});

test('a vertical filter puts its label beside the symbol, clear of the pipe, with ports unchanged', () => {
  const label = (s) => { const m = /<text data-outline x="([\d.]+)" y="([\d.]+)"/.exec(s); return m && [+m[1], +m[2]]; };
  const width = (s) => +/viewBox="0 0 ([\d.]+) [\d.]+"/.exec(s)[1];
  assert.deepEqual(label(HC.filter({ label: 'Backwash filter' })), [40, 90], 'under a horizontal filter');
  assert.equal(width(HC.filter({ dir: 'down' })), 80, 'no label: no extra width');
  // Rightmost painted x of the rotated symbol: the head (down) or the bowl (up).
  for (const [dir, edge] of [['down', 50], ['up', 79]]) {
    const s = HC.filter({ dir, label: 'Backwash filter' });
    const [x, y] = label(s);
    assert.ok(x > edge && y < 80, `${dir}: label at ${x},${y}`);
    assert.ok(width(s) >= x + 90, `${dir}: the viewBox fits the text`);
    for (const port of ['in', 'out']) {
      const at = (props) => HC.resolvePort({ type: 'filter', x: 0, y: 0, props }, port);
      assert.deepEqual(at({ dir, label: 'Backwash filter' }), at({ dir }));
      assert.ok(at({ dir }).point.every((v) => onGrid(v)), `${dir}.${port} on the grid`);
    }
  }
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

test('a consumer active slot compared with a threshold gets numeric test values, so a click lights the upstream pipe', () => {
  const L = { version: 1, components: [
    { id: 'wm', type: 'consumer', x: 0, y: 0, props: { kind: 'washer', active: '$wm_power' } },
    { id: 'tee', type: 'junction', x: 0, y: 0 }, { id: 'riser', type: 'junction', x: 0, y: 0 },
  ], pipes: [{ from: 'riser.port', to: 'tee.port', active: { $: 'wm_power', gt: 5 } }, { from: 'tee.port', to: 'wm.in' }] };
  const t = new D.TestValues().sync(L);
  assert.deepEqual(t.cands.get('wm_power'), [0, 100]);
  const slots = t.controlSlots(L.components[0]);
  assert.deepEqual(slots, ['wm_power']);
  const lit = () => {
    const feeds = Lib.consumerFeeds([{ c: L.components[0], p: Lib.resolveProps(L.components[0], (k) => t.val(k)) }]);
    return L.pipes.map((p) => Lib.pipeOn(p, (x) => t.resolve(x), feeds));
  };
  assert.deepEqual(lit(), [false, false]);
  t.press(slots, L.components[0]);
  assert.deepEqual(lit(), [true, true]);
  t.press(slots, L.components[0]);
  assert.deepEqual(lit(), [false, false]);
});

test('a test-mode click on a demo appliance switches its power and intake flow together', () => {
  const water = demo.drawings.water;
  const t = new D.TestValues().sync(demo);
  const washer = water.components.find((c) => c.id === 'washer');
  const slots = t.controlSlots(washer);
  assert.deepEqual(slots, ['washer_power', 'water_washer_flow']);
  const state = () => {
    const { comps, on } = demoWater((k) => t.val(k));
    return [HC.consumerRunning(comps.find(({ c }) => c.id === 'washer').p), on((p) => p.to === 'washer.in'), on((p) => p.to === 'tee_riser.port')];
  };
  assert.deepEqual(state(), [false, false, false]);
  const [power, flow] = t.press(slots, washer);
  assert.equal(power, true);
  assert.ok(flow > 0 && flow <= 20, `a plausible flow: ${flow} L/min`);
  assert.deepEqual(state(), [true, true, true], 'symbol, feed pipe and riser switch together');
  assert.deepEqual(t.press(slots, washer), [false, 0]);
  assert.deepEqual(state(), [false, false, false]);
  t.set('water_washer_flow', 3);
  assert.deepEqual(t.press(slots, washer), [false, 0], 'any input on: the click switches both off');
});

test('a consumer click reads mapped and compared bindings to find off and on, whatever the key order', () => {
  const state = (c, t) => { const p = Lib.resolveProps(c, (k) => t.val(k)); return [HC.consumerRunning(p), HC.consumerFeeding(p)]; };
  for (const map of [{ run: true, off: false }, { off: false, run: true }]) {
    const wm = { id: 'wm', type: 'consumer', x: 0, y: 0, props: { kind: 'washer', active: { $: 'wm_state', map }, flow: '$wm_flow' } };
    const t = new D.TestValues().sync({ version: 1, components: [wm], pipes: [] });
    const slots = t.controlSlots(wm);
    assert.deepEqual(slots, ['wm_state', 'wm_flow']);
    const first = state(wm, t)[0];
    t.press(slots, wm);
    assert.deepEqual(state(wm, t), first ? [false, false] : [true, true], JSON.stringify(map));
    t.press(slots, wm);
    assert.deepEqual(state(wm, t), first ? [true, true] : [false, false], JSON.stringify(map));
    t.press(slots, wm);
    assert.deepEqual(state(wm, t), first ? [false, false] : [true, true], JSON.stringify(map));
  }
  const dw = { id: 'dw', type: 'consumer', x: 0, y: 0, props: { kind: 'dishwasher', active: { $: 'dw_mode', eq: 'run' } } };
  const t = new D.TestValues().sync({ version: 1, components: [dw], pipes: [] });
  assert.deepEqual(t.controlSlots(dw), ['dw_mode']);
  t.set('dw_mode', 'run');
  t.press(['dw_mode'], dw);
  assert.deepEqual(state(dw, t), [false, false], 'an eq binding switches off too');
  t.press(['dw_mode'], dw);
  assert.deepEqual([t.val('dw_mode'), ...state(dw, t)], ['run', true, true]);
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
  for (const slot of ['water_toilet_flow', 'dishwasher_power', 'water_dishwasher_flow', 'washer_power', 'water_washer_today', 'water_shower_flow', 'water_bath_flow', 'water_basin_flow', 'water_garden_flow']) {
    assert.ok(e[bindings[slot]], slot);
  }
  sim.minutes = 778; // the dishwasher starts at 13:00 and takes in water
  sim.tick();
  assert.equal(sim.entities()['sensor.heating_water_dishwasher_flow'].state, '2.5');
  assert.equal(sim.entities()['sensor.heating_dishwasher_power'].state, '2000');
});

test('in the demo, no water pipe flows while no water passes the filter, and appliance feeds follow intake flow', () => {
  const water = demo.drawings.water;
  const bindings = require('../src/sim-bindings.json');
  assert.equal(water.flow, 'automatic');
  assert.ok(water.pipes.every((p) => p.active === undefined));
  const consumers = water.components.filter((c) => c.type === 'consumer');
  assert.equal(consumers.find((c) => c.id === 'dishwasher').props.flow, '$water_dishwasher_flow');
  const sim = new HeatingSim();
  sim.minutes = 0;
  let stray = 0, runningDry = 0, hotWithoutStation = 0, hotTicks = 0;
  for (let i = 0; i < 720; i++) {
    sim.tick();
    const e = sim.entities();
    const val = (key) => {
      const st = e[bindings[key]];
      if (!st) return null;
      if (st.state === 'on' || st.state === 'off') return st.state === 'on';
      const n = parseFloat(st.state);
      return Number.isFinite(n) ? n : st.state;
    };
    const { comps, on, states } = demoWater(val);
    if (!on((p) => p.from === 'water_filter.out')) stray += states.filter((s) => s.on).length;
    if (on((p) => p.from === 'gate_dhw.port')) { hotTicks++; if (!on((p) => p.to === 'gate_fws.port')) hotWithoutStation++; }
    const washer = comps.find(({ c }) => c.id === 'washer').p;
    if (HC.consumerRunning(washer) && !on((p) => p.to === 'washer.in')) runningDry++;
  }
  assert.equal(stray, 0, 'pipes flow while the filter is idle');
  assert.ok(runningDry > 0, 'the washing machine runs between intakes without water in its feed pipe');
  assert.ok(hotTicks > 0);
  assert.equal(hotWithoutStation, 0, 'the fresh-water station feed runs while the hot line flows');
});

test('the simulator draws the hot share of shower, bathtub and washbasin through the fresh-water station', () => {
  const random = Math.random;
  Math.random = () => 0.99; // no random taps, flushes or washbasin use
  try {
    const sim = new HeatingSim();
    sim.s.tap = 0;
    sim.minutes = 418; // the shower runs 07:00–07:10
    sim.tick();
    assert.equal(sim.s.showerFlow, 9);
    assert.ok(sim.s.fwFlow > 0 && sim.s.fwFlow < 9, `station flow ${sim.s.fwFlow}`);
    assert.ok(sim.s.vfw > 0, 'the station pump runs');
    assert.ok(Math.abs(sim.s.waterMainsFlow - 9) < 1e-9, `the shower counts once in the mains draw: ${sim.s.waterMainsFlow}`);
  } finally {
    Math.random = random;
  }
});

test('designer period-total samples follow the prop a slot feeds, not its name', () => {
  const L = { version: 1, components: [
    { id: 'm', type: 'meter', x: 0, y: 0, props: { reading: '$daily_register', today: '$wasser_heute', month: '$verbrauch_30', showToday: true, showMonth: true } },
    { id: 'wm', type: 'consumer', x: 0, y: 0, props: { kind: 'washer', today: '$wm_heute', month: { $: 'wm_monat' } } },
  ], pipes: [] };
  const t = new D.TestValues().sync(L);
  assert.equal(t.val('wasser_heute'), 0.148);
  assert.equal(t.val('verbrauch_30'), 4.28);
  assert.equal(t.val('daily_register'), 128.437, 'a register stays a register whatever its name');
  assert.equal(t.val('wm_heute'), 0.148);
  assert.equal(t.val('wm_monat'), 4.28);
  assert.match(HC.meter({ reading: t.val('daily_register'), today: t.val('wasser_heute'), showToday: true }), /Today · 148 L/);
});

test('designer test values give period totals a day-sized volume, not the register', () => {
  const t = new D.TestValues().sync(demo);
  assert.equal(t.val('water_reading'), 128.437);
  assert.equal(t.val('water_today'), 0.148);
  assert.equal(t.val('water_washer_today'), 0.148);
  assert.match(HC.meter({ reading: t.val('water_reading'), today: t.val('water_today'), showToday: true }), /Today · 148 L/);
});
