'use strict';

// Domestic water pipe kinds (cold, hot, circulation) and open pipe ends.
const test = require('node:test');
const assert = require('node:assert/strict');
globalThis.HTMLElement = class {};
globalThis.customElements = { get: () => true };
require('../src/components.js');
require('../src/panel-core.js');
require('../src/designer-model.js');
const { HC, HeatingPanelLib: Lib, HPDesigner: D } = globalThis;

const layout = (components, pipes) => ({ version: 1, width: 600, height: 400, components, pipes });
const rgb = (c) => (c.startsWith('#') ? [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) : c.match(/\d+/g).map(Number));
const distance = (a, b) => Math.hypot(...rgb(a).map((v, i) => v - rgb(b)[i]));

test('hot water and circulation have their own colours, far from every heating temperature', () => {
  assert.deepEqual(HC.PIPE_KINDS, ['pipe', 'water', 'hotwater', 'circulation', 'wire']);
  const media = ['water', 'hotwater', 'circulation'].map(HC.mediumColor);
  assert.deepEqual(media, [HC.WATER, HC.HOT_WATER, HC.CIRCULATION]);
  for (const kind of ['pipe', 'wire', undefined, 'toString', 'constructor']) assert.equal(HC.mediumColor(kind), null, String(kind));
  for (const color of media) {
    for (let t = 0; t <= 100; t += 0.5) assert.ok(distance(color, HC.tempColor(t)) > 90, `${color} vs ${t}°C`);
    for (const other of media) if (other !== color) assert.ok(distance(color, other) > 90);
  }
});

test('validation accepts the domestic kinds; their t is neither a slot nor resolved', () => {
  const pipes = ['water', 'hotwater', 'circulation'].map((kind, k) => ({ from: `p${k}.out`, to: `p${k + 1}.in`, kind, t: '$ignored', active: '$on' }));
  const L = layout([0, 1, 2, 3].map((k) => ({ id: `p${k}`, type: 'pump', x: 100 * k, y: 0 })), pipes);
  assert.deepEqual(Lib.prepareLayout(L).errors, []);
  assert.deepEqual(Lib.prepareLayout(layout([], [{ pts: [[0, 0], [10, 0]], kind: 'steam' }])).errors, ['pipes[0]: unknown kind "steam".']);
  assert.deepEqual([...Lib.deriveSlots(L).keys()], ['on']);
  const resolved = [];
  const { states } = Lib.pipeStates(Lib.prepareLayout(L).pipes, new Map(), (v) => { resolved.push(v); return true; });
  assert.deepEqual(states.map((s) => [s.color, s.t, s.on]), [[HC.WATER, null, true], [HC.HOT_WATER, null, true], [HC.CIRCULATION, null, true]]);
  assert.ok(!resolved.includes('$ignored'));
});

test('consumers, taps, the fresh-water station and valves follow an attached domestic water pipe', () => {
  const L = layout([
    { id: 'fws', type: 'hx', x: 0, y: 0, props: { mirror: true } },
    { id: 'v', type: 'valve', x: 200, y: 0 },
    { id: 'shower', type: 'consumer', x: 400, y: 0, props: { kind: 'shower' } },
    { id: 'tap', type: 'tap', x: 400, y: 200 },
  ], [
    { from: 'fws.secondaryOut', to: 'v.in', kind: 'hotwater' },
    { from: 'v.out', to: 'shower.hot', kind: 'hotwater' },
    { from: 'shower.in', to: 'fws.secondaryIn', kind: 'water' },
    { from: 'tap.in', to: 'fws.primaryIn', t: 60 },
  ]);
  const { pipes } = Lib.prepareLayout(L);
  const valves = new Map([['v', {}]]);
  const { valveColors, media } = Lib.pipeStates(pipes, valves, (v) => v);
  assert.equal(valveColors.get('v'), HC.HOT_WATER);
  assert.deepEqual(media.get('fws'), { secondaryOut: HC.HOT_WATER, secondaryIn: HC.WATER });
  assert.deepEqual(media.get('shower'), { hot: HC.HOT_WATER, in: HC.WATER });
  assert.equal(media.has('tap'), false, 'a heating pipe leaves the stub to its own colour');
  const props = (id) => Lib.drawProps(L.components.find((c) => c.id === id), {}, { media });
  assert.deepEqual(props('shower').media, media.get('shower'));
  assert.equal(props('v').media, undefined, 'valves take their colour from valveColors');
  assert.match(HC.consumer({ kind: 'shower', ...props('shower') }), new RegExp(`stroke="${HC.HOT_WATER}"`));
  assert.match(HC.hx({ mirror: true, ...props('fws') }), new RegExp(`stroke="${HC.HOT_WATER}"`));
  assert.match(HC.tap({ media: { in: HC.HOT_WATER }, flow: 3 }), new RegExp(`stroke="${HC.HOT_WATER}"`));
  // Without a domestic pipe, the symbols keep their look.
  assert.match(HC.consumer({ kind: 'shower' }), new RegExp(`stroke="${HC.C.hot}"`));
  assert.doesNotMatch(HC.hx({}), new RegExp(HC.HOT_WATER));
});

test('one pipe at a junction is an open end: no warning, an end cap facing on', () => {
  const L = layout([{ id: 'pump', type: 'pump', x: 0, y: 0 }, { id: 'end', type: 'junction', x: 200, y: 40 }, { id: 'lone', type: 'junction', x: 300, y: 300 }],
    [{ from: 'pump.out', to: 'end.port' }]);
  const r = Lib.prepareLayout(L);
  assert.deepEqual(r.errors, ['junction "lone": open end; connect at least two pipe ends.']);
  assert.deepEqual(r.warnings, ['port "pump.in": open end; no pipe is connected.']);
  assert.deepEqual(r.views[0].openEnds, { end: 'right' });
  const open = Lib.drawProps(L.components[1], {}, { openEnds: r.views[0].openEnds }).open;
  assert.equal(open, 'right');
  assert.equal(Lib.drawProps(L.components[2], {}, { openEnds: r.views[0].openEnds }).open, undefined);
  const cap = HC.junction({ open });
  assert.match(cap, /class="hc-cap" transform="rotate\(0\)"/);
  assert.doesNotMatch(cap, /<circle/);
  assert.match(HC.junction({ open: 'up' }), /rotate\(270\)/);
  assert.match(HC.junction(), /<circle/);
  assert.match(HC.junction({ open: 'sideways' }), /<circle/);
});

test('designer: dropping a pipe in free space ends it open; reconnecting removes the end', () => {
  const ed = new D.Editor(D.blankLayout());
  ed.grid = 10;
  const pump = ed.addComponent('pump', 100, 100);
  const out = `${pump}.out`;
  const before = ed.components.length;
  const i = ed.connectToPoint(out, [263, 138]);
  assert.ok(i >= 0);
  const end = ed.components.at(-1);
  assert.equal(ed.components.length, before + 1);
  assert.deepEqual([end.type, end.x, end.y], ['junction', 260, 140]);
  assert.deepEqual(ed.pipes[i], { from: out, to: `${end.id}.port` });
  assert.deepEqual(ed.validate().filter((m) => m.text.includes(`"${end.id}"`)), [], 'an open end is not a problem');
  ed.undo();
  assert.equal(ed.components.length, before, 'one undo step');
  assert.equal(ed.pipes.length, 0);
  ed.redo();
  const valve = ed.addComponent('valve2', 400, 100);
  assert.ok(ed.reconnect(i, 'to', `${valve}.in`));
  assert.equal(ed.component(end.id), null, 'the open end goes with its pipe');
  assert.equal(ed.connectToPoint('nope.out', [0, 0]), -1);
  // A drop that snaps back onto its own port adds nothing.
  const at = ed.resolveRef(out).point, steps = ed.undoStack.length, count = ed.components.length;
  assert.deepEqual([at[0] + 4, at[1] - 3].map((v) => ed.snap(v)), at);
  assert.equal(ed.connectToPoint(out, [at[0] + 4, at[1] - 3]), -1);
  assert.equal(ed.connectToPoint(out, [at[0] + 0.3, at[1] - 0.2], { snap: false }), -1);
  assert.deepEqual([ed.components.length, ed.undoStack.length], [count, steps]);
  assert.equal(ed.connectToPoint(out, [Number.NaN, 0]), -1);
  ed.grid = 20;
  const j = ed.connectToPoint(`${valve}.out`, [513, 137], { snap: false });
  assert.deepEqual(ed.resolveRef(ed.pipes[j].to).point, [513, 137]);
});

test('designer: an open end goes with its pipe, in the same undo step', () => {
  const setup = () => {
    const ed = new D.Editor(D.blankLayout());
    ed.grid = 10;
    const pump = ed.addComponent('pump', 100, 100), valve = ed.addComponent('valve2', 400, 100);
    const tee = ed.addComponent('junction', 300, 300), lone = ed.addComponent('junction', 500, 400);
    ed.connect(`${pump}.out`, `${tee}.port`);
    ed.connect(`${tee}.port`, `${valve}.in`);
    const i = ed.connectToPoint(`${valve}.out`, [600, 100]);
    return { ed, pump, valve, tee, lone, i, end: ed.pipes[i].to.split('.')[0] };
  };
  // Deleting the pipe.
  let { ed, pump, valve, tee, lone, i, end } = setup();
  const before = ed.exportText(), steps = ed.undoStack.length;
  ed.sel = [`p:${i}`];
  ed.deleteSelection();
  assert.equal(ed.component(end), null);
  assert.ok(ed.component(lone), 'a junction that had no pipe is left alone');
  assert.equal(ed.undoStack.length, steps + 1);
  ed.undo();
  assert.equal(ed.exportText(), before);
  // Deleting the part at the pipe's other end (and the pump, so the tee loses both pipes).
  ed.sel = [`c:${valve}`, `c:${pump}`];
  ed.deleteSelection();
  assert.equal(ed.component(end), null);
  assert.ok(ed.component(tee), 'a tee that loses both pipes was no open end: it stays');
  const errors = ed.validate().filter((m) => m.level === 'error').map((m) => m.text);
  assert.ok(errors.includes(`junction "${tee}": open end; connect at least two pipe ends.`));
  assert.ok(!errors.some((text) => text.includes(`"${end}"`)));
  // Moving the end elsewhere in the pipe properties.
  ({ ed, end, i } = setup());
  ed.setPipe(i, 'to', `${lone}.port`);
  assert.equal(ed.component(end), null);
  assert.equal(ed.pipes[i].to, `${lone}.port`);
  ed.setPipe(i, 'kind', 'hotwater');
  assert.ok(ed.component(lone), 'the new open end stays');
  // Deleting a pipe next to an open end keeps it.
  ({ ed, end, i } = setup());
  ed.sel = ['p:0'];
  ed.deleteSelection();
  assert.ok(ed.component(end));
});
