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
  const { states, livePorts } = Lib.pipeStates(pipes, valves, (p) => Lib.resolveBinding(p, val), Lib.consumerFeeds(comps), flow);
  const drawn = (id) => {
    const { c, p } = comps.find(({ c }) => c.id === id);
    return Lib.drawProps(c, { ...p }, { flow, livePorts });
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

test('mixed pipe kinds close domestic loops but absolute pipes and wires remain manual', () => {
  const L = drawing([pump, ['C', 'consumer', { active: true }], ['R', 'radiator']], [
    ['P1.out', 'R.in'], ['R.out', 'P1.in', { kind: 'circulation', active: true }], ['R.out', 'C.in', { kind: 'water' }],
    ['P1.out', 'C.in', { kind: 'wire', active: true }],
  ]);
  L.pipes.push({ pts: [[0, 0], [100, 0]], active: true }, { pts: [[0, 0], [0, 100]] });
  const r = run(L, { running: true });
  assert.deepEqual(r.on, [true, true, false, true, true, false]);
  assert.match(r.why(2), /no water source/);
  assert.match(r.why(5), /Idle: not on a pumped heating loop; no manual flow demand/);
});

test('consumer feeds require a source in automatic mode, while heating dead legs and unpumped loops stay manual', () => {
  const L = drawing([pump, ['V1', 'valve2', { open: '$open' }], ['R', 'radiator'], ['M', 'meter'], ['C', 'consumer', { active: '$tap' }],
    ['T', 'junction'], ['X', 'radiator'], ['Z', 'valve', { position: '$zone' }]], [
    ['V1.in', 'P1.out'], ['V1.out', 'R.in'], ['R.out', 'P1.in'], ['M.out', 'C.in'],
    ['R.out', 'T.port', { active: '$leg' }], ['X.out', 'Z.in', { active: '$leg' }], ['Z.out', 'X.in'],
  ]);
  const all = { running: true, open: true, tap: true, leg: true, zone: 100 };
  const r = run(L, all);
  assert.deepEqual(r.on, [true, true, true, false, true, true, true]);
  assert.match(r.why(3), /^Idle: no water source/);
  assert.match(r.why(6), /^Flows: not on a pumped heating loop; a connected consumer or valve run/);
  assert.deepEqual(run(L, { ...all, running: false }).on, [false, false, false, false, true, true, true]);
  assert.deepEqual(run(L, { ...all, open: false }).on, [false, false, false, false, true, true, true]);
  assert.match(run(L, { ...all, running: false }).why(0), /no running pump in this circuit/);
  assert.deepEqual(run(L, { ...all, tap: false, zone: 0 }).on, [true, true, true, false, true, false, false]);
  assert.deepEqual(run(L, { ...all, leg: false }).on, [true, true, true, false, false, false, false]);
  const manual = run({ ...L, flow: 'manual' }, all);
  assert.deepEqual(manual.on.slice(3), [true, true, true, true]);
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

test('automatic valve assumptions apply to water too, but do not change manual drawings', () => {
  const L = drawing([pump, ['V1', 'valve', { position: '$heatValve' }], ['R', 'radiator'],
    ['Main', 'watersource'], ['V2', 'valve', { position: '$waterValve' }], ['C', 'consumer', { active: true }], ['T', 'junction']], [
    ['P1.out', 'V1.in'], ['V1.out', 'R.in'], ['R.out', 'P1.in'],
    ['Main.out', 'V2.in', { kind: 'water' }], ['V2.out', 'C.in', { kind: 'water' }],
    ['V1.in', 'T.port', { kind: 'water', active: true }],
  ]);
  const unlinked = { hasBinding: () => false };
  const automatic = run(L, { running: true }, unlinked);
  const manual = run({ ...L, flow: 'manual' }, { running: true }, unlinked);
  assert.deepEqual(automatic.on, [true, true, true, true, true, true]);
  assert.deepEqual(manual.on, [false, false, false, false, false, false]);
  assert.equal(automatic.drawn('V1').position, true);
  assert.equal(automatic.drawn('V2').position, true);
  assert.equal(manual.drawn('V2').position, null);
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

test('mains feeds only drawing taps through meters, filters and reducers, even on default-kind pipes', () => {
  const L = drawing([
    ['main', 'watersource', { open: '$supply' }], ['meter', 'meter', { flow: '$rate' }], ['filter', 'filter'],
    ['reducer', 'pressurereducer'], ['tee', 'junction'], ['tap', 'tap', { flow: '$draw' }], ['end', 'junction'],
  ], [['main.out', 'meter.in'], ['meter.out', 'filter.in', { kind: 'water' }], ['reducer.in', 'filter.out'],
    ['reducer.out', 'tee.port'], ['tap.in', 'tee.port'], ['tee.port', 'end.port']]);
  const r = run(L, { supply: true, draw: 6, rate: 12 });
  assert.deepEqual(r.on, [true, true, true, true, true, false]);
  assert.deepEqual(r.states.slice(0, 5).map((s) => s.direction), [1, 1, -1, 1, -1]);
  assert.deepEqual(r.states.slice(0, 5).map((s) => s.sp), [0.4, 0.4, 0.4, 0.4, 0.4]);
  assert.match(r.why(0), /Mains → meter → filter → reducer → Tap \(open\)/);
  assert.deepEqual(r.drawn('tap').livePorts, ['in']);
  assert.match(run(L, { supply: true, draw: 0 }).why(2), /no consumer drawing/);
  assert.match(run(L, { supply: false, draw: 6 }).why(0), /blocked by supply Mains/);
  assert.deepEqual(run(L, { draw: 6 }).drawn('tap').livePorts, []);
  assert.deepEqual(run(L, { draw: 6 }, { hasBinding: () => false }).on, r.on);
});

test('well outlets independently need a running, forward pump on the route to a sink', () => {
  const L = drawing([
    ['well', 'watersource', { kind: 'well', outlets: 3 }], ['A', 'pump', { on: '$a', fault: '$fault' }], ['B', 'pump', { on: '$b' }],
    ['tee', 'junction'], ['tap', 'tap', { flow: '$draw' }],
  ], [['well.out', 'A.in'], ['A.out', 'tee.port'], ['well.out2', 'B.in'], ['B.out', 'tee.port'],
    ['well.out3', 'tee.port'], ['tee.port', 'tap.in']]);
  assert.deepEqual(run(L, { a: true, draw: 6 }).on, [true, true, false, false, false, true]);
  const second = run(L, { b: true, draw: 6 });
  assert.deepEqual(second.on, [false, false, true, true, false, true]);
  assert.deepEqual(second.drawn('well').livePorts, ['out2']);
  assert.match(second.why(4), /no running pump on an open path/);
  assert.match(second.why(0), /blocked by pump A \(stopped\)/);
  assert.deepEqual(run(L, { a: true, b: true, draw: 6 }).on, [true, true, true, true, false, true]);
  assert.deepEqual(run(L, { a: true, fault: true, draw: 6 }).on, Array(6).fill(false));
  assert.deepEqual(run(L, { a: true, b: true }).on, Array(6).fill(false));
});

test('a well needs a pump on a simple supply path, not on a side loop', () => {
  const L = drawing([['well', 'watersource', { kind: 'well' }], ['pump', 'pump', { on: true }],
    ['a', 'junction'], ['b', 'junction'], ['tap', 'tap', { flow: 4 }]], [
    ['well.out', 'a.port'], ['a.port', 'tap.in'], ['a.port', 'pump.in'], ['pump.out', 'b.port'], ['b.port', 'a.port'],
  ]);
  assert.deepEqual(run(L).on, [false, false, true, true, true]);
  L.pipes[1].from = 'b.port';
  assert.deepEqual(run(L).on, [true, true, true, true, true], 'a real pumped supply path exists even though an unpumped shortcut is shorter');
});

test('a check valve gates both directions of drawn water pipes by its own ports', () => {
  const L = drawing([['mains', 'watersource'], ['check', 'checkvalve', { dir: 'left' }], ['tap', 'tap', { flow: 3 }]],
    [['check.in', 'mains.out', { kind: 'water' }], ['tap.in', 'check.out', { kind: 'water' }]]);
  assert.deepEqual(run(L).states.map(({ on, direction }) => [on, direction]), [[true, -1], [true, -1]]);
  L.pipes[0].from = 'check.out'; L.pipes[1].to = 'check.in';
  const r = run(L);
  assert.deepEqual(r.on, [false, false]);
  assert.match(r.why(0), /blocked by check valve check \(opposite direction\)/);
});

test('drains draw from a connected supply only through an open path; pipe conditions stay local', () => {
  const L = drawing([['mains', 'watersource'], ['valve', 'valve', { type: 'ball', position: '$open' }], ['drain', 'drain']],
    [['mains.out', 'valve.in', { active: '$force', speed: 0.2 }], ['valve.out', 'drain.in']]);
  const which = (open, force) => run(L, { open, force });
  assert.deepEqual(which(0, false).on, [false, false]);
  assert.match(which(0, false).why(1), /blocked by valve valve \(closed\)/);
  assert.deepEqual(which(0, true).on, [true, false]);
  assert.match(which(0, true).why(0), /overrides automatic flow/);
  assert.equal(which(0, true).states[0].sp, 0.2);
  assert.deepEqual(which(100, false).on, [false, true]);
  assert.equal(which(100, false).drawn('drain').active, true);
  assert.deepEqual(run({ ...L, flow: 'manual' }, { open: 100, force: false }).on, [false, false]);
});

test('a drain cock without a signal keeps its drain closed; a sensed one opens it', () => {
  const L = drawing([['mains', 'watersource'], ['Tank', 'tank'], ['tap', 'tap', { flow: '$draw' }],
    ['rv', 'valve2', { open: '$relief' }], ['drain', 'drain']], [
    ['mains.out', 'Tank.left@0.8', { kind: 'water' }], ['Tank.right@0.2', 'tap.in', { kind: 'hotwater' }],
    ['Tank.bottom@0.5', 'rv.in'], ['rv.out', 'drain.in']]);
  const unsensed = run(L, { draw: 0 }, { hasBinding: (slot) => slot === 'draw' });
  assert.deepEqual(unsensed.on, [false, false, false, false]);
  assert.match(unsensed.why(2), /^Idle: valve rv has no signal to open Drain; a drain does not draw by itself\.$/);
  assert.equal(unsensed.drawn('rv').open, true);
  assert.equal(unsensed.drawn('drain').active, false);
  assert.deepEqual(run(L, { draw: 6 }, { hasBinding: (slot) => slot === 'draw' }).on, [true, true, false, false]);
  const opened = run(L, { draw: 0, relief: true });
  assert.deepEqual(opened.on, [true, false, true, true]);
  assert.match(opened.why(3), /^Flows: Mains → rv → Drain\.$/);
  assert.equal(opened.drawn('drain').active, true);
  assert.deepEqual(run(L, { draw: 0, relief: false }).on, [false, false, false, false]);
  L.pipes[3].active = true;
  assert.equal(run(L, { draw: 0 }, { hasBinding: (slot) => slot === 'draw' }).drawn('drain').active, true);
});

test('a relief drain on a heating loop with a fill line neither drives flow nor relabels the loop', () => {
  const L = drawing([pump, ['B', 'boiler'], ['R', 'radiator'], ['mains', 'watersource'], ['fv', 'valve', { type: 'ball' }],
    ['rv', 'valve2', { open: '$relief' }], ['drain', 'drain'], ['F', 'junction'], ['T', 'junction']], [
    ['P1.out', 'F.port'], ['F.port', 'B.return'], ['B.flow', 'T.port'], ['T.port', 'R.in'], ['R.out', 'P1.in'],
    ['mains.out', 'fv.in', { kind: 'water' }], ['fv.out', 'F.port'], ['T.port', 'rv.in'], ['rv.out', 'drain.in']]);
  const unsensed = { hasBinding: (slot) => slot !== 'relief' };
  const stopped = run(L, { running: false }, unsensed);
  assert.deepEqual(stopped.on, Array(9).fill(false));
  for (const i of [1, 2]) assert.match(stopped.why(i), /^Idle: no running pump in this circuit/);
  assert.match(stopped.why(5), /valve rv has no signal to open Drain/);
  const pumped = run(L, { running: true }, unsensed);
  assert.deepEqual(pumped.on, [true, true, true, true, true, false, false, false, false]);
  assert.match(pumped.why(0), /^Flows: closed loop via pump P1/);
  assert.match(pumped.why(5), /valve rv has no signal to open Drain/);
  assert.equal(pumped.drawn('fv').position, true);
  assert.deepEqual(run(L, { running: false, relief: true }).on, [false, true, true, false, false, true, true, true, true]);
});

test('an unsensed valve in front of a drain stays open for heating loops through it', () => {
  const inside = drawing([pump, ['B', 'boiler'], ['CV', 'valve', { type: 'control' }], ['R', 'radiator'], ['F', 'junction'], ['drain', 'drain']], [
    ['P1.out', 'B.return'], ['B.flow', 'CV.in'], ['CV.out', 'R.in'], ['R.out', 'F.port'], ['F.port', 'P1.in'], ['F.port', 'drain.in']]);
  const heating = run(inside, { running: true });
  assert.deepEqual(heating.on, [true, true, true, true, true, false]);
  assert.equal(heating.drawn('CV').position, true);
  const between = drawing([pump, ['B', 'boiler'], ['V1', 'valve2'], ['V2', 'valve2'], ['F', 'junction'], ['drain', 'drain']], [
    ['P1.out', 'B.return'], ['B.flow', 'V1.in'], ['V1.out', 'F.port'], ['F.port', 'V2.in'], ['V2.out', 'P1.in'], ['F.port', 'drain.in']]);
  const zoned = run(between, { running: true });
  assert.deepEqual(zoned.on, [true, true, true, true, true, false]);
  assert.equal(zoned.drawn('V1').open, true);
});

test('an unsensed valve shared by a drain and a tap stays open for the tap only', () => {
  const tank = drawing([['mains', 'watersource'], ['fv', 'valve', { type: 'ball' }], ['Tank', 'tank'], ['tap', 'tap', { flow: '$draw' }], ['drain', 'drain']], [
    ['mains.out', 'fv.in', { kind: 'water' }], ['fv.out', 'Tank.left@0.8'], ['Tank.right@0.2', 'tap.in'], ['Tank.bottom@0.5', 'drain.in']]);
  const open = run(tank, { draw: 6 });
  assert.deepEqual(open.on, [true, true, true, false]);
  assert.match(open.why(3), /^Idle: valve fv has no signal to open Drain; a drain does not draw by itself\.$/);
  assert.equal(open.drawn('fv').position, true);
  const resting = run(tank, { draw: 0 });
  assert.deepEqual(resting.on, [false, false, false, false]);
  for (const i of [0, 1, 3]) assert.match(resting.why(i), /^Idle: valve fv has no signal to open Drain/);
  assert.equal(resting.why(2), 'Idle: no consumer drawing.');
  for (const type of ['mixer', 'valve3']) {
    const L = drawing([['mains', 'watersource'], ['M', type, {}], ['tap', 'tap', { flow: '$draw' }], ['drain', 'drain']], [
      ['mains.out', 'M.AB', { kind: 'water' }], ['M.A', 'tap.in'], ['M.B', 'drain.in']]);
    const r = run(L, { draw: 6 });
    assert.deepEqual(r.on, [true, true, false], type);
    assert.match(r.why(2), /^Idle: valve M \(B\) has no signal to open Drain/, type);
    assert.deepEqual(run(L, { draw: 0 }).on, [false, false, false], type);
  }
});

test('a drain beside a standalone fresh-water station does not close the valve to a tap', () => {
  const L = drawing([['hx', 'hx'], ['J', 'junction'], ['drain', 'drain'], ['V', 'valve2'], ['tap', 'tap', { flow: '$draw' }]], [
    ['hx.secondaryOut', 'J.port', { kind: 'hotwater' }], ['J.port', 'drain.in'], ['J.port', 'V.in'], ['V.out', 'tap.in']]);
  const r = run(L, { draw: 5 });
  assert.deepEqual(r.on, [true, false, true, true]);
  assert.equal(r.drawn('V').open, true);
  assert.match(r.why(1), /no valve opens the path to Drain/);
  assert.deepEqual(run(L, { draw: 0 }).on, [false, false, false, false]);
});

test('a drain reached from a supply without any valve does not draw', () => {
  const L = drawing([['mains', 'watersource'], ['filter', 'filter'], ['drain', 'drain']],
    [['mains.out', 'filter.in', { kind: 'water' }], ['filter.out', 'drain.in']]);
  const r = run(L);
  assert.deepEqual(r.on, [false, false]);
  assert.match(r.why(1), /no valve opens the path to Drain; a drain does not draw by itself/);
});

test('consumer activity requests water and a meter sets speed when there is no consumer rate', () => {
  const L = drawing([['mains', 'watersource'], ['meter', 'meter', { flow: '$rate' }],
    ['washer', 'consumer', { kind: 'washer', active: '$run', flow: '$draw' }]],
    [['mains.out', 'meter.in'], ['meter.out', 'washer.in']]);
  const state = (runValue, rate, draw) => run(L, { run: runValue, rate, draw });
  assert.deepEqual(state(true, 9).states.map((s) => s.sp), [0.6, 0.6]);
  assert.match(state(true, 9).why(0), /Mains → meter → Washing machine \(running\)/);
  assert.deepEqual(state(true, 0).on, [true, true], 'the meter does not gate demand');
  assert.deepEqual(state(true, 9, 0).on, [false, false], 'a measured intake of zero wins over power');
  assert.deepEqual(state(false, 9, 3).states.map((s) => s.sp), [0.2, 0.2]);
  const pipes = Lib.prepareDrawing(L).pipes;
  const cached = (rate) => run(L, { run: true, rate }, { pipes }).flow;
  assert.equal(cached(4), cached(4));
  assert.notEqual(cached(4), cached(6));
});

test('hot water passes through the fresh-water station and recirculates only with a running pump', () => {
  const L = drawing([['mains', 'watersource', { open: '$supply' }], ['hx', 'hx'], ['tap', 'tap', { flow: '$draw' }],
    ['hot', 'junction'], ['cold', 'junction'], ['circ', 'pump', { on: '$circ', speed: 0.52 }]], [
    ['mains.out', 'cold.port', { kind: 'water' }], ['cold.port', 'hx.secondaryIn'], ['hx.secondaryOut', 'hot.port', { kind: 'hotwater' }],
    ['hot.port', 'tap.in'], ['circ.in', 'hot.port', { kind: 'circulation' }], ['circ.out', 'cold.port', { kind: 'circulation' }],
  ]);
  const circulation = run(L, { circ: true, supply: false });
  assert.deepEqual(circulation.on, [false, true, true, false, true, true]);
  assert.deepEqual(circulation.states.slice(4).map(({ sp, direction }) => [sp, direction]), [[0.52, -1], [0.52, 1]]);
  assert.match(circulation.why(4), /circulation loop via pump circ/);
  assert.deepEqual(run(L, { draw: 6, supply: true }).on, [true, true, true, true, false, false]);
  assert.deepEqual(run(L, { draw: 6, supply: false }).on, Array(6).fill(false));
  L.pipes.splice(0, 2); L.pipes.pop();
  const standalone = run(L, { draw: 6 });
  assert.deepEqual(standalone.on, [true, true, false]);
  assert.match(standalone.why(1), /Fresh-water station → Tap/);
  assert.deepEqual(standalone.drawn('hx').livePorts, ['secondaryOut']);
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
