'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
global.HTMLElement = class {};
global.customElements = { get: () => false, define: () => {} };
require('../src/components.js');
require('../src/heating-flow.js');
require('../src/panel-core.js');
require('../src/designer-model.js');
const HC = global.HC, Lib = global.HeatingPanelLib, D = global.HPDesigner;

const part = ([id, type, props], i) => ({ id, type, props, x: 100 + (i % 5) * 240, y: 120 + Math.floor(i / 5) * 200 });
const pipe = ([from, to, options]) => ({ from, to, ...options });
const drawing = (parts, pipes) => ({ ...D.blankLayout(), components: parts.map(part), pipes: pipes.map(pipe) });
function run(L, values = {}, { hasBinding, pipes = Lib.prepareDrawing(L).pipes } = {}) {
  assert.equal(pipes.length, L.pipes.length, 'all fixture pipes should route');
  const val = (key) => values[key] ?? null;
  const comps = L.components.map((c) => ({ c, p: Lib.resolveProps(c, val) }));
  const flow = Lib.automaticFlow(L, pipes, comps, hasBinding);
  const valves = new Map(comps.filter(({ c }) => HC.isPositionValve(c.type)).map(({ c, p }) => [c.id, p]));
  const { states } = Lib.pipeStates(pipes, valves, (p) => Lib.resolveBinding(p, val), Lib.consumerFeeds(comps), flow);
  const drawn = (id) => {
    const { c, p } = comps.find(({ c }) => c.id === id);
    return Lib.drawProps(c, { ...p }, { flow });
  };
  return { flow, states, drawn, on: states.map((s) => !!s.on), why: (i) => Lib.explainPipe({ p: L.pipes[i], i, flow, state: states[i] }) };
}
const pump = ['P1', 'pump', { on: '$running', speed: '$rate', dir: 'left' }];
const withValve = (type, props, options) => drawing([pump, ['V1', type, props], ['R', 'radiator']], [
  ['V1.in', 'P1.out', options], ['V1.out', 'R.in'], ['R.out', 'P1.in'],
]);

test('closed heating loop follows a rotated pump in both pipe orientations and uses its speed', () => {
  const L = withValve('valve2', { open: true });
  const r = run(L, { running: true, rate: 0.62 });
  assert.deepEqual(r.on, [true, true, true]);
  assert.deepEqual(r.states.map((s) => s.direction), [-1, 1, 1]);
  assert.deepEqual(r.states.map((s) => s.sp), [0.62, 0.62, 0.62]);
  assert.match(r.why(0), /closed loop via pump P1; valve V1 open/);
  for (const values of [{ running: false, rate: 0.62 }, { running: true, rate: 0 }]) {
    const stopped = run(L, values);
    assert.deepEqual(stopped.on, [false, false, false]);
    assert.match(stopped.why(0), /no running pump/);
  }
  L.components[0].props = { ...L.components[0].props, fault: true };
  assert.deepEqual(run(L, { running: true, rate: 0.62 }).on, [false, false, false]);
});

test('closed, unsensed and unavailable valves are distinguished', () => {
  for (const [type, field] of [['valve2', 'open'], ['valve', 'position'], ['anglevalve', 'position']]) {
    const L = withValve(type, { [field]: '$position' });
    const state = (position, hasBinding) => run(L, { running: true, position }, { hasBinding });
    assert.deepEqual(state('on').on, [true, true, true]);
    const closed = state(0);
    assert.deepEqual(closed.on, [false, false, false]);
    assert.match(closed.why(1), /blocked by valve V1 \(closed\)/);
    assert.match(state(null).why(0), /position unknown/);
    assert.deepEqual(state(null, () => false).on, [true, true, true]);
    L.components[1].props.assumeClosed = true;
    assert.match(state(null, () => false).why(0), /assumed closed/);
    assert.deepEqual(state(40).on, [true, true, true], 'measured values take priority over the assumption');
  }
  const fixed = withValve('valve2', { open: false, assumeClosed: false });
  assert.deepEqual(run(fixed, { running: true }, { hasBinding: () => false }).on, [false, false, false]);
  assert.deepEqual(run(withValve('valve', {}), { running: true }).on, [true, true, true]);
});

test('three-way routing switches between A and B; a mixer opens both branches in between', () => {
  const branches = [['P1.out', 'V1.AB'], ['V1.A', 'T.port'], ['V1.B', 'T.port'], ['T.port', 'P1.in']];
  const routed = (type, props) => drawing([pump, ['V1', type, { ...props, dir: 'up', mirror: true }], ['T', 'junction']], branches);
  const threeWay = routed('valve3', { path: '$path' });
  assert.deepEqual(run(threeWay, { running: true, path: 'A' }).on, [true, true, false, true]);
  assert.deepEqual(run(threeWay, { running: true, path: 'B' }).on, [true, false, true, true]);
  assert.deepEqual(run(threeWay, { running: true }).on, [false, false, false, false]);
  assert.deepEqual(run(threeWay, { running: true }, { hasBinding: () => false }).on, [true, true, false, true]);
  const mixer = routed('mixer', { pos: '$pos' });
  assert.deepEqual(run(mixer, { running: true, pos: 0 }).on, [true, false, true, true]);
  assert.deepEqual(run(mixer, { running: true, pos: 0.25 }).on, [true, true, true, true]);
  assert.deepEqual(run(mixer, { running: true, pos: 1 }).on, [true, true, false, true]);
});

test('parallel paths flow, but dead legs and a loop attached at only one tee do not', () => {
  const L = drawing([pump, ['T', 'junction'], ['U', 'junction'], ['V1', 'valve2', { open: '$open' }], ['R', 'radiator'],
    ['E', 'vessel'], ['Filter', 'filter'], ['M', 'meter'], ['D', 'pressurereducer'], ['W', 'junction'], ['Small', 'radiator']], [
    ['P1.out', 'T.port'], ['T.port', 'V1.in'], ['V1.out', 'R.in'], ['R.out', 'U.port'], ['U.port', 'W.port'],
    ['T.port', 'Filter.in'], ['Filter.out', 'M.in'], ['M.out', 'D.in'], ['D.out', 'U.port'],
    ['T.port', 'E.port'], ['W.port', 'P1.in'], ['W.port', 'Small.in'], ['Small.out', 'W.port'],
  ]);
  assert.deepEqual(run(L, { running: true, open: true }).on,
    [true, true, true, true, true, true, true, true, true, false, true, false, false]);
  const blocked = run(L, { running: true, open: false });
  assert.deepEqual(blocked.on, [true, false, false, false, true, true, true, true, true, false, true, false, false]);
  assert.match(blocked.why(9), /not on a pumped heating loop; no manual flow demand/);
  assert.match(blocked.why(11), /not on a pumped heating loop/);
  assert.match(blocked.why(1), /blocked by valve V1 \(closed\)/);
});

test('check valve direction, not the drawn direction of either pipe, gates the loop', () => {
  const p = ['C', 'checkvalve', { dir: 'up' }];
  const yes = drawing([pump, p], [['C.in', 'P1.out'], ['C.out', 'P1.in']]);
  const no = drawing([pump, p], [['C.out', 'P1.out'], ['C.in', 'P1.in']]);
  assert.deepEqual(run(yes, { running: true }).on, [true, true]);
  assert.deepEqual(run(no, { running: true }).on, [false, false]);
  assert.match(run(no, { running: true }).why(0), /check valve C \(opposite direction\)/);
});

test('an apparent loop that can only return by reusing a tee does not flow', () => {
  const L = drawing([pump, ['S', 'junction'], ['X', 'junction'], ['A', 'junction'], ['B', 'junction'], ['C', 'checkvalve']], [
    ['P1.out', 'S.port'], ['S.port', 'X.port'], ['X.port', 'P1.in'], ['X.port', 'A.port'],
    ['A.port', 'B.port'], ['B.port', 'X.port'], ['A.port', 'C.in'], ['C.out', 'S.port'],
  ]);
  assert.deepEqual(run(L, { running: true }).on, [true, true, true, false, false, false, false, false]);
  L.pipes[6].to = 'C.out'; L.pipes[7].from = 'C.in';
  assert.deepEqual(run(L, { running: true }).on, Array(8).fill(true));
});

test('shared pipes follow the fastest pump that can drive their loop', () => {
  const L = drawing([pump, ['P2', 'pump', { on: '$second', speed: 0.3 }], ['A', 'junction'], ['B', 'junction']], [
    ['P1.out', 'A.port'], ['B.port', 'P1.in'], ['P2.out', 'A.port'], ['B.port', 'P2.in'], ['A.port', 'B.port'],
  ]);
  const r = run(L, { running: true, rate: 0.63, second: true });
  assert.deepEqual(r.states.map((s) => s.sp), [0.63, 0.63, 0.3, 0.3, 0.63]);
  assert.equal(run(L, { second: true }).states[4].sp, 0.3);
});

test('tank reservoir closes the body loop without joining the separate coil circuit', () => {
  const parts = [pump, ['B', 'boiler'], ['Tank', 'tank', { ports: { feed: { side: 'left', at: 0.2 } }, coils: [{}] }],
    ['P2', 'pump', { on: '$coilPump' }]];
  const L = drawing(parts, [['P1.out', 'B.return'], ['B.flow', 'Tank.port.feed'], ['Tank.bottom@0.2', 'P1.in'],
    ['P2.out', 'Tank.coil1.in'], ['Tank.coil1.out', 'P2.in']]);
  assert.deepEqual(run(L, { running: true }).on, [true, true, true, false, false]);
  assert.deepEqual(run(L, { coilPump: true }).on, [false, false, false, true, true]);
  L.pipes[2].from = 'Tank.coil1.out';
  assert.deepEqual(run(L, { running: true }).on, [false, false, false, false, false]);
});

test('a heat exchanger passes on each side independently; ports from opposite sides do not close a loop', () => {
  const parts = [pump, ['HX', 'hx', { mirror: true }], ['P2', 'pump', { on: '$second' }]];
  const L = drawing(parts, [['P1.out', 'HX.primaryIn'], ['HX.primaryOut', 'P1.in'],
    ['P2.out', 'HX.secondaryIn'], ['HX.secondaryOut', 'P2.in']]);
  assert.deepEqual(run(L, { running: true }).on, [true, true, false, false]);
  assert.deepEqual(run(L, { second: true }).on, [false, false, true, true]);
  L.pipes[1].from = 'HX.secondaryOut';
  L.pipes[3].from = 'HX.primaryOut';
  assert.deepEqual(run(L, { running: true, second: false }).on, [false, false, false, false]);
});

test('a pipe override controls only that pipe (including overrides by false and on a blocked loop)', () => {
  const L = withValve('valve', { position: '$open' }, { active: '$force', speed: 0.35 });
  const off = run(L, { running: true, open: true, force: false });
  assert.deepEqual(off.on, [false, true, true]);
  assert.match(off.why(0), /Idle: .* overrides automatic flow/);
  const on = run(L, { running: true, open: false, force: true });
  assert.deepEqual(on.on, [true, false, false]);
  assert.equal(on.states[0].direction, 1);
  assert.equal(on.states[0].sp, 0.35);
  assert.match(on.why(0), /Flows: .* overrides automatic flow/);
});

test('absolute pipes, domestic water and wires retain their behavior without closing heating loops', () => {
  const L = drawing([pump, ['C', 'consumer', { active: true }], ['R', 'radiator']], [
    ['P1.out', 'R.in'], ['R.out', 'P1.in', { kind: 'circulation', active: true }], ['R.out', 'C.in', { kind: 'water' }],
    ['P1.out', 'C.in', { kind: 'wire', active: true }],
  ]);
  L.pipes.push({ pts: [[0, 0], [100, 0]], active: true }, { pts: [[0, 0], [0, 100]] });
  const r = run(L, { running: true });
  assert.deepEqual(r.on, [false, true, true, true, true, false]);
  assert.match(r.why(5), /Idle: not on a pumped heating loop; no manual flow demand/);
});

test('automatic drawings keep manual flow for consumer feeds, dead legs and loops without a pump', () => {
  const L = drawing([pump, ['V1', 'valve2', { open: '$open' }], ['R', 'radiator'], ['M', 'meter'], ['C', 'consumer', { active: '$tap' }],
    ['T', 'junction'], ['X', 'radiator'], ['Z', 'valve', { position: '$zone' }]], [
    ['V1.in', 'P1.out'], ['V1.out', 'R.in'], ['R.out', 'P1.in'], ['M.out', 'C.in'],
    ['R.out', 'T.port', { active: '$leg' }], ['X.out', 'Z.in', { active: '$leg' }], ['Z.out', 'X.in'],
  ]);
  const all = { running: true, open: true, tap: true, leg: true, zone: 100 };
  const r = run(L, all);
  assert.deepEqual(r.on, [true, true, true, true, true, true, true]);
  assert.match(r.why(3), /^Flows: not on a pumped heating loop; a connected consumer/);
  assert.match(r.why(6), /^Flows: not on a pumped heating loop; a connected consumer or valve run/);
  assert.deepEqual(run(L, { ...all, running: false }).on, [false, false, false, true, true, true, true]);
  assert.deepEqual(run(L, { ...all, open: false }).on, [false, false, false, true, true, true, true]);
  assert.match(run(L, { ...all, running: false }).why(0), /no running pump in this circuit/);
  assert.deepEqual(run(L, { ...all, tap: false, zone: 0 }).on, [true, true, true, false, true, false, false]);
  assert.deepEqual(run(L, { ...all, leg: false }).on, [true, true, true, true, false, false, false]);
  const manual = run({ ...L, flow: 'manual' }, all);
  assert.deepEqual(manual.on.slice(3), r.on.slice(3));
  assert.match(manual.why(3), /^Flows: a connected consumer/);
});

test('unsensed valves are drawn with the setting automatic flow assumes', () => {
  const unsensed = { hasBinding: () => false };
  for (const [type, field, open] of [['valve2', 'open', true], ['valve', 'position', true], ['anglevalve', 'position', true]]) {
    const L = withValve(type, { [field]: '$position' });
    const assumedOpen = run(L, { running: true }, unsensed);
    assert.equal(assumedOpen.drawn('V1')[field], open);
    assert.equal(HC.valvePosition(assumedOpen.drawn('V1')[field]), 100);
    assert.deepEqual(assumedOpen.on, [true, true, true]);
    L.components[1].props.assumeClosed = true;
    const assumedClosed = run(L, { running: true }, unsensed);
    assert.equal(HC.valvePosition(assumedClosed.drawn('V1')[field]), 0);
    assert.deepEqual(assumedClosed.on, [false, false, false]);
    assert.match(assumedClosed.why(0), /valve V1 \(assumed closed\)/);
    assert.equal(run({ ...L, flow: 'manual' }, { running: true }, unsensed).drawn('V1')[field], null);
  }
  const branches = [['P1.out', 'V1.AB'], ['V1.A', 'T.port'], ['V1.B', 'T.port'], ['T.port', 'P1.in']];
  for (const [type, field, open, closed, openOn, closedOn] of [
    ['valve3', 'path', 'A', null, [true, true, false, true], [false, false, false, false]],
    ['mixer', 'pos', 0.5, 0, [true, true, true, true], [true, false, true, true]],
  ]) {
    const L = drawing([pump, ['V1', type, { [field]: '$setting', dir: 'up', mirror: true }], ['T', 'junction']], branches);
    const assumedOpen = run(L, { running: true }, unsensed);
    assert.equal(assumedOpen.drawn('V1')[field], open);
    assert.deepEqual(assumedOpen.on, openOn);
    L.components[1].props.assumeClosed = true;
    const assumedClosed = run(L, { running: true }, unsensed);
    assert.equal(assumedClosed.drawn('V1')[field], closed);
    assert.deepEqual(assumedClosed.on, closedOn);
    assert.deepEqual(run(L, { running: true, setting: open }).on, openOn, 'measured values take priority over the assumption');
  }
});

test('heating valve assumptions never open a manual water valve run', () => {
  const L = drawing([pump, ['V1', 'valve', { position: '$heatValve' }], ['R', 'radiator'],
    ['Main', 'watersource'], ['V2', 'valve', { position: '$waterValve' }], ['C', 'consumer', { active: true }], ['T', 'junction']], [
    ['P1.out', 'V1.in'], ['V1.out', 'R.in'], ['R.out', 'P1.in'],
    ['Main.out', 'V2.in', { kind: 'water' }], ['V2.out', 'C.in', { kind: 'water' }],
    ['V1.in', 'T.port', { kind: 'water', active: true }],
  ]);
  const unlinked = { hasBinding: () => false };
  const automatic = run(L, { running: true }, unlinked);
  const manual = run({ ...L, flow: 'manual' }, { running: true }, unlinked);
  assert.deepEqual(automatic.on, [true, true, true, false, false, false]);
  assert.deepEqual(automatic.on.slice(3), manual.on.slice(3));
  assert.equal(automatic.drawn('V1').position, true);
  assert.equal(automatic.drawn('V2').position, null);
});

test('assumed valve geometry does not present an unlinked percentage as a reading', () => {
  const options = { hasBinding: () => false };
  const position = withValve('valve', { type: 'control', position: '$position' });
  const mixer = drawing([pump, ['V1', 'mixer', { pos: '$position' }], ['T', 'junction']], [
    ['P1.out', 'V1.AB'], ['V1.A', 'T.port'], ['V1.B', 'T.port'], ['T.port', 'P1.in'],
  ]);
  for (const [L, render, measured, label] of [[position, HC.valve, 100, '100'], [mixer, HC.mixer, 0.5, '50']]) {
    const art = () => render(run(L, { running: true }, options).drawn('V1'));
    assert.match(art(), />–%<\/text>/);
    L.components[1].props.assumeClosed = true;
    assert.match(art(), />–%<\/text>/);
    assert.match(render(run(L, { running: true, position: measured }).drawn('V1')), new RegExp(`>${label}%<`));
  }
});

test('graph stays cached across irrelevant state changes, but not valve or pump changes', () => {
  const L = withValve('valve2', { open: '$open', color: '$color' });
  const pipes = Lib.prepareDrawing(L).pipes, options = { pipes };
  const read = (open, rate, color) => run(L, { open, rate, color, running: true }, options).flow;
  assert.equal(read(true, 0.75, 'red'), read(true, 0.75, 'blue'));
  assert.notEqual(read(true, 0.75, 'red'), read(false, 0.75, 'red'));
  assert.notEqual(read(true, 0.75, 'red'), read(true, 0.4, 'red'));
});

test('new drawings default to automatic; existing layouts stay manual and mode is stored per drawing', () => {
  const L = withValve('valve2', { open: true });
  delete L.flow;
  assert.deepEqual(run(L, { running: true }).on, [false, false, false]);
  const ed = new D.Editor(L);
  assert.equal(ed.cur.flow, undefined);
  ed.addTab('Second');
  assert.equal(ed.cur.flow, 'automatic');
  assert.equal(ed.doc.drawings.main.flow, undefined);
  ed.setLayout('flow', 'manual');
  assert.match(ed.files().find((file) => file.id === ed.drawingId).text, /"flow": "manual"/);
  assert.equal(ed.undo(), true);
  assert.equal(ed.cur.flow, 'automatic');
  assert.equal(D.blankLayout().flow, 'automatic');
  assert.equal(D.blankLayout().version, 1);
  const check = Lib.prepareDrawing({ ...L, flow: 'bad' });
  assert.ok(check.errors.some((s) => s.startsWith('"flow"')));
});

test('demo heating runs loops from component state and leaves expansion vessels idle', () => {
  const L = require('../src/demo-project.json').drawings.heating;
  const r = run(L, { pump_heating: true, pump_heating_speed: 50, radiator_valve_position: 65, mixer: 42, pump_solar: true, pump_solar_speed: 33 });
  const from = (ref) => r.on[L.pipes.findIndex((p) => p.from === ref)];
  assert.equal(from('collector.out'), true);
  assert.equal(from('mixer.AB'), true);
  assert.equal(from('buffer.top@0.5'), true);
  assert.equal(from('radiator.out'), true);
  assert.equal(from('boiler.flow'), false);
  assert.equal(r.on[L.pipes.findIndex((p) => p.to === 'mag_heating.port')], false);
});
