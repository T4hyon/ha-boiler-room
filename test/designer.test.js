const assert = require('node:assert/strict');
const test = require('node:test');

// Load the same scripts as the designer page, without the DOM.
globalThis.HTMLElement = class {};
globalThis.customElements = { get: () => true };
require('../src/components.js');
require('../src/heating-flow.js');
require('../src/panel-core.js');
require('../src/designer-model.js');
const { Editor, TestValues, blankLayout, tankBody, targetOf, portList } = globalThis.HPDesigner;
const { prepareLayout, resolveBinding, deriveSlots } = globalThis.HeatingPanelLib;
const demo = require('../src/demo-project.json');
// The demo's schematic is its "heating" tab; the editor opens the home tab unless told otherwise.
const heating = demo.drawings.heating;
const clone = (v) => JSON.parse(JSON.stringify(v));
const errorsOf = (ed) => ed.validate().filter((m) => m.level === 'error').map((m) => m.text);

test('resolveBinding keeps the panel semantics for every binding form', () => {
  const values = { on: true, off: false, n: 40, mode: 'dhw', missing: null };
  const val = (k) => (k in values ? values[k] : null);
  assert.equal(resolveBinding('$on', val), true);
  assert.equal(resolveBinding('$nope', val), null);
  assert.equal(resolveBinding({ $: 'n', scale: 0.01 }, val), 0.4);
  assert.equal(resolveBinding({ $: 'mode', map: { dhw: 'B' } }, val), 'B');
  assert.equal(resolveBinding({ $: 'mode', map: { x: 'A' } }, val), null);
  assert.equal(resolveBinding({ $: 'mode', eq: 'dhw' }, val), true);
  assert.equal(resolveBinding({ $: 'n', gt: 50 }, val), false);
  assert.equal(resolveBinding({ $: 'n', lt: 50 }, val), true);
  assert.equal(resolveBinding({ $: 'missing', gt: 0 }, val), null);
  assert.equal(resolveBinding({ avg: ['$n', 20, '$missing'] }, val), 30);
  assert.equal(resolveBinding({ avg: ['$missing'] }, val), null);
  assert.equal(resolveBinding({ all: ['$on', { $: 'mode', eq: 'dhw' }] }, val), true);
  assert.equal(resolveBinding({ any: ['$off', '$missing'] }, val), false);
  assert.equal(resolveBinding({ tc: '$n' }, val), globalThis.HC.tempColor(40));
  assert.deepEqual(resolveBinding({ a: ['$n', 'text', 3], b: { c: '$off' }, d: undefined }, val), { a: [40, 'text', 3], b: { c: false }, d: null });
});

test('export after import returns the demo layout unchanged, also after edit + undo', () => {
  const ed = new Editor(demo, { tab: 'heating' });
  assert.deepEqual(JSON.parse(ed.exportText()), demo);
  ed.moveBy(['pump_solar'], 20, 0);
  ed.connect('pv.out', 'heatpump.power');
  ed.sel = ['c:mixer'];
  ed.deleteSelection();
  assert.notDeepEqual(JSON.parse(ed.exportText()), demo);
  while (ed.undo());
  assert.deepEqual(JSON.parse(ed.exportText()), demo);
  assert.deepEqual(ed.validate(), []);
});

test('import rejects layouts the editor cannot work with and keeps unknown keys', () => {
  assert.throws(() => new Editor([]), /JSON object/);
  assert.throws(() => new Editor({ version: 1 }), /components/);
  assert.throws(() => new Editor({ components: [], pipes: {} }), /pipes/);
  const ed = new Editor({ version: 1, width: 300, height: 200, components: [], custom: { keep: true } });
  ed.addComponent('pump', 100, 100);
  assert.deepEqual(JSON.parse(ed.exportText()).custom, { keep: true });
});

test('add, move, connect, delete with undo and redo', () => {
  const ed = new Editor(blankLayout());
  const pump = ed.addComponent('pump', 103, 98);
  const hx = ed.addComponent('hx', 300, 60);
  assert.deepEqual([pump, hx], ['pump_1', 'hx_1']);
  assert.deepEqual(ed.component(pump), { id: 'pump_1', type: 'pump', x: 100, y: 100, props: { on: '$pump_1', dir: 'right' } });
  assert.equal(ed.addComponent('pump', 0, 0), 'pump_2');

  const i = ed.connect('pump_1.out', 'hx_1.primaryIn');
  assert.deepEqual(ed.pipes[i], { from: 'pump_1.out', to: 'hx_1.primaryIn' });
  assert.equal(ed.connect('hx_1.primaryIn', 'pump_1.out'), i, 'no duplicate pipe');
  assert.equal(ed.connect('pump_1.out', 'nothing.in'), -1);
  assert.equal(ed.connect('pump_1.out', 'pump_1.out'), -1);
  assert.deepEqual(ed.route(i), [[180, 140], [240, 140], [240, 100], [300, 100]]);

  ed.moveBy([pump], 0, -40);
  assert.deepEqual(ed.route(i), [[180, 100], [300, 100]], 'routes follow moved components');

  ed.sel = [`c:${pump}`];
  ed.deleteSelection();
  assert.equal(ed.component(pump), null);
  assert.equal(ed.pipes.length, 0, 'deleting a component removes its pipes');

  assert.ok(ed.undo());
  assert.ok(ed.component(pump));
  assert.equal(ed.pipes.length, 1);
  assert.ok(ed.undo());
  assert.deepEqual(ed.route(0), [[180, 140], [240, 140], [240, 100], [300, 100]]);
  assert.ok(ed.redo());
  assert.deepEqual(ed.route(0), [[180, 100], [300, 100]]);
  assert.ok(ed.redo());
  assert.equal(ed.pipes.length, 0);
  assert.equal(ed.redo(), false);
});

test('a drag gesture snaps the grabbed component to the grid and is one undo step', () => {
  const ed = new Editor(blankLayout());
  ed.addComponent('pump', 100, 100);
  ed.addComponent('valve2', 300, 90);
  const steps = ed.undoStack.length;
  ed.beginGesture();
  const plan = ed.dragPlan(['pump_1', 'valve2_1']);
  for (const d of [7, 14, 33]) ed.applyDrag(plan, d, d / 2);
  ed.endGesture();
  assert.deepEqual([ed.component('pump_1').x, ed.component('pump_1').y], [130, 120]);
  assert.deepEqual([ed.component('valve2_1').x, ed.component('valve2_1').y], [330, 110], 'the group keeps its offsets');
  assert.equal(ed.undoStack.length, steps + 1);
  ed.undo();
  assert.deepEqual([ed.component('pump_1').x, ed.component('valve2_1').x], [100, 300]);

  ed.beginGesture();
  ed.applyDrag(ed.dragPlan(['pump_1']), 50, 50);
  ed.cancelGesture();
  assert.equal(ed.component('pump_1').x, 100);
});

test('wire ports create wires; tank sides connect at grid-aligned fractions', () => {
  const ed = new Editor(blankLayout());
  ed.addComponent('pv', 0, 0);
  ed.addComponent('heatpump', 300, 300);
  const w = ed.connect('pv_1.out', 'heatpump_1.power');
  assert.equal(ed.pipes[w].kind, 'wire');

  ed.addComponent('tank', 600, 100);
  const tank = ed.component('tank_1');
  const body = tankBody(tank);
  assert.deepEqual(body, { x: 630, y: 110, w: 150, h: 300, rx: 64, ry: 64 });
  const ref = ed.tankSideRef(tank, [body.x + 3, 213]);
  assert.equal(ref, 'tank_1.left@0.333333333333');
  assert.deepEqual(ed.resolveRef(ref), { point: [630, 210], dir: 'left' });
  assert.equal(ed.tankSideRef(tank, [693, body.y + body.h - 2]), 'tank_1.bottom@0.4');
  assert.equal(ed.portAt([760, 250], 8).ref, 'tank_1.right@0.466666666667', 'drops inside the tank pick the nearest side');
  const pump = ed.addComponent('pump', 400, 170);
  const i = ed.connect(`${pump}.out`, ref);
  assert.deepEqual(ed.route(i), [[480, 210], [630, 210]]);
  assert.deepEqual(errorsOf(ed), []);
});

test('dropping a pipe end on a pipe inserts a junction, splits bends and is one undo step', () => {
  const ed = new Editor(blankLayout());
  ed.addComponent('pump', 100, 100); // out at (180, 140)
  ed.addComponent('valve2', 500, 90); // in at (500, 140)
  const i = ed.connect('pump_1.out', 'valve2_1.in');
  ed.setPipe(i, 't', '$flow');
  ed.insertVia(i, 0, [250, 140]);
  ed.insertVia(i, 1, [400, 140]);
  ed.addComponent('vessel', 260, 300); // port at (302, 444)
  const steps = ed.undoStack.length;

  const point = ed.pipeSplitPoint(i, [333, 150]);
  assert.deepEqual(point, [330, 140]);
  const j = ed.connectToPipe('vessel_1.port', i, point);
  assert.equal(ed.undoStack.length, steps + 1);
  assert.deepEqual(ed.component('tee_1'), { id: 'tee_1', type: 'junction', x: 330, y: 140 });
  assert.deepEqual(ed.pipes.slice(0, 2), [
    { from: 'pump_1.out', to: 'tee_1.port', t: '$flow', via: [[250, 140]] },
    { from: 'tee_1.port', to: 'valve2_1.in', t: '$flow', via: [[400, 140]] },
  ]);
  assert.deepEqual(ed.pipes[j], { from: 'vessel_1.port', to: 'tee_1.port' });
  assert.deepEqual(errorsOf(ed), []);
  assert.deepEqual(ed.validate().map((m) => m.text), ['port "pump_1.in": open end; no pipe is connected.', 'port "valve2_1.out": open end; no pipe is connected.']);

  ed.undo();
  assert.equal(ed.pipes.length, 1);
  assert.equal(ed.component('tee_1'), null);
});

test('splitting an auto-routed pipe keeps its route on both halves', () => {
  const zRoute = () => {
    const ed = new Editor(blankLayout());
    ed.addComponent('pump', 100, 100); // out at (180, 140)
    ed.addComponent('valve2', 500, 290); // in at (500, 340)
    ed.connect('pump_1.out', 'valve2_1.in');
    assert.deepEqual(ed.route(0), [[180, 140], [340, 140], [340, 340], [500, 340]]);
    return ed;
  };
  const cases = [
    [[250, 140], [[180, 140], [250, 140]], [[250, 140], [340, 140], [340, 340], [500, 340]]],
    [[340, 200], [[180, 140], [340, 140], [340, 200]], [[340, 200], [340, 340], [500, 340]]],
    [[420, 340], [[180, 140], [340, 140], [340, 340], [420, 340]], [[420, 340], [500, 340]]],
  ];
  for (const [point, first, second] of cases) {
    const ed = zRoute();
    assert.ok(ed.splitPipe(0, point));
    assert.deepEqual([ed.route(0), ed.route(1)], [first, second], `split at ${point}`);
  }
  const ed = zRoute();
  ed.addComponent('vessel', 200, 400);
  assert.ok(ed.connectToPipe('vessel_1.port', 0, [250, 140]) >= 0);
  assert.deepEqual([ed.route(0), ed.route(1)], cases[0].slice(1));
  assert.deepEqual(errorsOf(ed), []);
});

test('bends a split adds give way when an end moves; bends you place stay; none are exported', () => {
  const length = (pts) => pts.slice(1).reduce((s, q, k) => s + Math.abs(q[0] - pts[k][0]) + Math.abs(q[1] - pts[k][1]), 0);
  const direct = (pts) => length(pts) === Math.abs(pts.at(-1)[0] - pts[0][0]) + Math.abs(pts.at(-1)[1] - pts[0][1]);
  const setup = () => {
    const ed = new Editor(blankLayout());
    ed.addComponent('pump', 100, 100); // out at (180, 140)
    ed.addComponent('valve2', 500, 290); // in at (500, 340)
    ed.connect('pump_1.out', 'valve2_1.in');
    ed.addComponent('vessel', 200, 400);
    ed.connectToPipe('vessel_1.port', 0, [250, 140]);
    assert.deepEqual([ed.route(0), ed.route(1)], [[[180, 140], [250, 140]], [[250, 140], [340, 140], [340, 340], [500, 340]]]);
    return ed;
  };
  const drag = (ed, id, [x, y]) => {
    const c = ed.component(id);
    ed.beginGesture();
    const plan = ed.dragPlan([id]);
    ed.applyDrag(plan, 3, 2); // a small first step snaps back to the start
    ed.applyDrag(plan, x - c.x, y - c.y);
    ed.endGesture();
  };

  for (const to of [[340, 200], [420, 340]]) {
    const ed = setup();
    drag(ed, 'tee_1', to);
    assert.ok(direct(ed.route(0)) && direct(ed.route(1)), `no detours with the tee at ${to}: ${JSON.stringify([ed.route(0), ed.route(1)])}`);
    assert.equal('via' in ed.pipes[1], false, 'the auto bends are gone');
    if (to[1] === 200) assert.deepEqual([ed.route(0), ed.route(1)], [[[180, 140], [340, 140], [340, 200]], [[340, 200], [340, 340], [500, 340]]]);
    ed.undo();
    assert.deepEqual(ed.route(1), [[250, 140], [340, 140], [340, 340], [500, 340]], 'undo brings them back');
  }

  // keyboard nudges, the x/y fields and moving the part at the other end do the same
  for (const move of [(ed) => ed.moveBy(['tee_1'], 90, 60), (ed) => { ed.setField('tee_1', 'x', 340); ed.setField('tee_1', 'y', 200); },
    (ed) => drag(ed, 'valve2_1', [500, 330])]) {
    const ed = setup();
    move(ed);
    assert.ok(direct(ed.route(1)), JSON.stringify(ed.route(1)));
  }

  // moving both ends together keeps the shape; a bend you place survives a move
  let ed = setup();
  ed.moveBy(['tee_1', 'valve2_1'], 0, 20);
  assert.deepEqual(ed.route(1), [[250, 160], [340, 160], [340, 360], [500, 360]]);
  ed = setup();
  ed.insertVia(1, 1, [340, 300]);
  drag(ed, 'tee_1', [340, 200]);
  assert.deepEqual(ed.pipes[1].via, [[340, 300]]);

  ed = setup();
  const out = JSON.parse(ed.exportText());
  assert.deepEqual(out.pipes[1].via, [[340, 140], [340, 340]]);
  assert.ok(out.pipes.every((p) => !p.via || p.via.every((q) => q.length === 2)), 'exported bends are plain [x, y] points');
  assert.deepEqual(prepareLayout(out).errors, []);
  assert.deepEqual(errorsOf(ed), []);
  assert.deepEqual(new Editor(out).route(1), ed.route(1), 'the exported file draws the same route');
});

test('tapping an auto bend without moving it keeps it automatic and adds no undo step', () => {
  const direct = (pts) => pts.slice(1).reduce((s, q, k) => s + Math.abs(q[0] - pts[k][0]) + Math.abs(q[1] - pts[k][1]), 0)
    === Math.abs(pts.at(-1)[0] - pts[0][0]) + Math.abs(pts.at(-1)[1] - pts[0][1]);
  const ed = new Editor(blankLayout());
  ed.addComponent('pump', 100, 100);
  ed.addComponent('valve2', 500, 290);
  ed.connect('pump_1.out', 'valve2_1.in');
  ed.splitPipe(0, [250, 140]);
  const steps = ed.undoStack.length, route = ed.route(1);

  ed.beginGesture();
  ed.moveVia(1, 0, [340, 140]); // a jittery click snaps back onto the same grid point
  ed.endGesture();
  assert.equal(ed.undoStack.length, steps, 'no undo step without a visible change');
  assert.deepEqual(ed.route(1), route);

  ed.beginGesture();
  ed.applyDrag(ed.dragPlan(['tee_1']), 90, 60);
  ed.endGesture();
  assert.ok(direct(ed.route(0)) && direct(ed.route(1)), JSON.stringify([ed.route(0), ed.route(1)]));
});

test('splitting an absolute pipe keeps both halves absolute and attached to the junction', () => {
  const ed = new Editor({ version: 1, width: 400, height: 400, components: [], pipes: [{ pts: [[0, 50], [200, 50], [200, 150]], t: '$x' }] });
  const id = ed.splitPipe(0, [200, 100]);
  assert.deepEqual(ed.pipes, [{ pts: [[0, 50], [200, 50], [200, 100]], t: '$x' }, { pts: [[200, 100], [200, 150]], t: '$x' }]);
  assert.deepEqual(ed.component(id), { id, type: 'junction', x: 200, y: 100 });
  assert.deepEqual(errorsOf(ed), []);
  assert.equal(ed.splitPipe(0, [0, 50]), null, 'not at an end');
});

test('bends: insert in route order, move, remove; reverse and reconnect', () => {
  const ed = new Editor(blankLayout());
  ed.addComponent('pump', 100, 100);
  ed.addComponent('valve2', 500, 290);
  const i = ed.connect('pump_1.out', 'valve2_1.in'); // (180,140) -> (500,340)
  const pts = ed.route(i);
  assert.deepEqual(pts, [[180, 140], [340, 140], [340, 340], [500, 340]]);
  assert.equal(ed.viaIndexForSegment(i, 2), 0);
  ed.insertVia(i, 0, [420, 380]);
  assert.equal(ed.viaIndexForSegment(i, 0), 0, 'segments before a bend insert before it');
  assert.equal(ed.viaIndexForSegment(i, ed.route(i).length - 2), 1, 'the last segment inserts after it');
  ed.moveVia(i, 0, [440, 400]);
  assert.ok(ed.route(i).some(([x, y]) => x === 440 && y === 400));
  ed.removeVia(i, 0);
  assert.equal('via' in ed.pipes[i], false);

  ed.insertVia(i, 0, [300, 200]);
  ed.reverse(i);
  assert.deepEqual(ed.pipes[i], { from: 'valve2_1.in', to: 'pump_1.out', via: [[300, 200]] });
  ed.addComponent('pump', 100, 400);
  assert.ok(ed.reconnect(i, 'to', 'pump_2.out'));
  assert.equal(ed.pipes[i].to, 'pump_2.out');
  assert.equal(ed.reconnect(i, 'to', 'valve2_1.in'), false, 'both ends on one port');
});

test('rename updates pipe references; ids must stay unique and dot-free', () => {
  const ed = new Editor(clone(demo), { tab: 'heating' });
  assert.equal(ed.rename('buffer', 'dhw'), '"dhw" is already used.');
  assert.equal(ed.rename('buffer', 'buf.x'), 'The id must not contain ".".');
  assert.equal(ed.rename('buffer', 'storage'), null);
  assert.equal(ed.pipes.filter((p) => /^buffer\./.test(p.from || '') || /^buffer\./.test(p.to || '')).length, 0);
  assert.ok(ed.pipes.some((p) => p.to === 'storage.coil1.in'));
  assert.deepEqual(ed.validate(), []);
});

test('rotate, mirror and properties edit the props the ports depend on', () => {
  const ed = new Editor(blankLayout());
  ed.addComponent('pump', 0, 0);
  ed.addComponent('hx', 200, 0);
  ed.addComponent('boiler', 400, 0);
  ed.addComponent('tank', 600, 0);
  ed.rotate('pump_1');
  assert.equal(ed.component('pump_1').props.dir, 'down');
  assert.deepEqual(ed.resolveRef('pump_1.out').dir, 'down');
  assert.equal(ed.rotate('hx_1'), false);
  ed.mirror('hx_1');
  assert.equal(ed.component('hx_1').props.mirror, true);
  ed.mirror('hx_1');
  assert.equal('mirror' in ed.component('hx_1').props, false);
  ed.mirror('boiler_1');
  assert.equal(ed.component('boiler_1').props.side, 'left');
  ed.addComponent('radiator', 0, 300);
  ed.addComponent('collector', 300, 300);
  ed.setProp('radiator_1', 'side', 'right');
  assert.deepEqual(ed.resolveRef('radiator_1.in').dir, 'right');
  ed.setProp('collector_1', 'side', 'left');
  ed.setProp('collector_1', 'connect', 'opposite');
  assert.deepEqual(['in', 'out'].map((n) => ed.resolveRef(`collector_1.${n}`).dir), ['right', 'left']);

  assert.deepEqual(portList(ed.component('tank_1')), []);
  ed.setProp('tank_1', 'coils', [{ side: 'right' }]);
  ed.setProp('tank_1', ['coils', 0, 't'], '$solar');
  ed.setProp('tank_1', 'heater', { power: '$rod' });
  ed.setProp('tank_1', 'sensors.mid', '$mid');
  ed.setProp('tank_1', 'sensors.top', undefined);
  const props = ed.component('tank_1').props;
  assert.deepEqual(props.coils, [{ side: 'right', t: '$solar' }]);
  assert.deepEqual(props.sensors, { bottom: '$tank_1_bottom', mid: '$mid' });
  assert.deepEqual(portList(ed.component('tank_1')).map((p) => [p.name, p.dir, p.wire]),
    [['coil1.in', 'right', false], ['coil1.out', 'right', false], ['heater', 'left', true]]);
});

test('dragging a housing moves its contents and the bends inside it', () => {
  const ed = new Editor(clone(demo), { tab: 'heating' });
  const inside = ['mag_solar', 'pump_solar'].map((id) => [ed.component(id).x, ed.component(id).y]);
  const tank = [ed.component('buffer').x, ed.component('buffer').y];
  ed.insertVia(3, 0, [300, 240]); // pump_solar.out -> collector.in, inside the frame
  const plan = ed.dragPlan(['house_solar']);
  assert.deepEqual(plan.comps.map((c) => c.id).sort(), ['house_solar', 'mag_solar', 'pump_solar']);
  assert.deepEqual(ed.route(3), [[300, 250], [300, 180], [176, 180]]);
  ed.beginGesture();
  ed.applyDrag(plan, 43, 17); // snapped: the housing (110, 210) lands on (150, 230)
  ed.endGesture();
  assert.deepEqual([ed.component('house_solar').x, ed.component('house_solar').y], [150, 230]);
  assert.deepEqual(['mag_solar', 'pump_solar'].map((id) => [ed.component(id).x, ed.component(id).y]), inside.map(([x, y]) => [x + 40, y + 20]));
  const contents = ed.contents(ed.component('house_solar')).map((c) => c.id);
  assert.ok(['mag_solar', 'pump_solar'].every((id) => contents.includes(id)), 'both parts stay inside the frame');
  assert.deepEqual(ed.pipes[3].via, [[340, 260]], 'the bend stays on the pump outlet line');
  assert.deepEqual(ed.route(3), [[340, 270], [340, 180], [176, 180]], 'the straight run gains no jog');
  assert.deepEqual(ed.pipes[0].via, [[340, 60]], 'bends outside stay');
  assert.deepEqual([ed.component('buffer').x, ed.component('buffer').y], tank);
});

test('duplicate copies components and the pipes between them', () => {
  const ed = new Editor(blankLayout());
  ed.addComponent('pump', 100, 100);
  ed.addComponent('valve2', 300, 90);
  ed.connect('pump_1.out', 'valve2_1.in');
  const ids = ed.duplicate(['pump_1', 'valve2_1']);
  assert.deepEqual(ids, ['pump_2', 'valve2_2']);
  assert.deepEqual(ed.pipes[1], { from: 'pump_2.out', to: 'valve2_2.in' });
  assert.deepEqual([ed.component('pump_2').x, ed.component('pump_2').y], [120, 120]);
});

test('duplicates get their own slots in props, more and the copied pipes', () => {
  const ed = new Editor(blankLayout());
  ed.addComponent('pump', 100, 100);
  ed.addComponent('valve2', 300, 90);
  ed.setProp('pump_1', 'speed', { $: 'pump_1_speed', scale: 0.01 });
  ed.setProp('pump_1', 'fault', '$pump_10');
  ed.setProp('valve2_1', 'color', { tc: '$outdoor' });
  ed.setField('pump_1', 'more', 'pump_1_info');
  const i = ed.connect('pump_1.out', 'valve2_1.in');
  ed.setPipe(i, 'active', { all: ['$pump_1', '$valve2_1'] });
  ed.setPipe(i, 't', { avg: ['$pump_1_flow', '$outdoor'] });
  ed.addComponent('badge', 0, 300);
  ed.setProp('badge_1', 't', '$outdoor_2'); // takes the first free name
  const before = clone(ed.doc);

  assert.deepEqual(ed.duplicate(['pump_1', 'valve2_1']), ['pump_2', 'valve2_2']);
  assert.deepEqual(ed.component('pump_2').props, { on: '$pump_2', dir: 'right', speed: { $: 'pump_2_speed', scale: 0.01 }, fault: '$pump_10_2' });
  assert.equal(ed.component('pump_2').more, 'pump_2_info');
  assert.deepEqual(ed.component('valve2_2').props, { open: '$valve2_2', color: { tc: '$outdoor_3' } });
  assert.deepEqual(ed.pipes[1], { from: 'pump_2.out', to: 'valve2_2.in', active: { all: ['$pump_2', '$valve2_2'] }, t: { avg: ['$pump_2_flow', '$outdoor_3'] } });
  assert.deepEqual(ed.doc.components.slice(0, 3), before.components, 'the originals keep their slots');
  assert.deepEqual(ed.pipes[0], before.pipes[0]);

  const slots = deriveSlots(ed.doc);
  assert.deepEqual([...slots.get('pump_1').owners], ['pump_1', 'pipe 0']);
  assert.deepEqual([...slots.get('pump_2').owners], ['pump_2', 'pipe 1']);
  assert.deepEqual([...slots.get('pump_2_speed').owners], ['pump_2']);
});

test('no duplicate of a demo part shares a slot with its original, alone or all at once', () => {
  const slotsOf = (L, owner) => [...deriveSlots(L).values()].filter((s) => s.owners.has(owner)).map((s) => s.key);
  for (const c of heating.components) {
    const ed = new Editor(clone(demo), { tab: 'heating' });
    const [copy] = ed.duplicate([c.id]);
    const mine = slotsOf(ed.doc, c.id), theirs = slotsOf(ed.doc, copy);
    assert.equal(theirs.length, mine.length, `${copy} has as many slots as ${c.id}`);
    assert.deepEqual(theirs.filter((k) => mine.includes(k)), [], `${copy} shares no slot with ${c.id}`);
    if (c.more) assert.notEqual(ed.component(copy).more, c.more);
  }

  const ed = new Editor(clone(demo), { tab: 'heating' });
  const n = ed.pipes.length;
  const copies = new Set(ed.duplicate(heating.components.map((c) => c.id)));
  assert.ok(ed.pipes.length > n, 'pipes between the copies are copied too');
  ed.pipes.slice(n).forEach((_, k) => copies.add(`pipe ${n + k}`));
  for (const s of deriveSlots(ed.doc).values()) {
    const owners = [...s.owners].filter((o) => o !== 'header' && o !== 'chips');
    assert.ok(owners.every((o) => copies.has(o)) || owners.every((o) => !copies.has(o)), `"${s.key}" is shared by ${owners.join(', ')}`);
  }
  assert.deepEqual(errorsOf(ed), []);
});

test('validation adds the drawing area check and points at the culprit', () => {
  const ed = new Editor({ version: 1, width: 300, height: 200, components: [{ id: 'p', type: 'pump', x: 250, y: 10 }], pipes: [{ from: 'p.out', to: 'x.in' }] });
  const list = ed.validate();
  assert.deepEqual(list.map((m) => [m.level, m.target]), [['error', 'p:0'], ['warning', 'c:p'], ['warning', 'c:p'], ['warning', 'c:p']]);
  assert.match(list[3].text, /^component "p" lies outside the drawing area/);
  ed.fitToContent(20);
  assert.deepEqual([ed.doc.width, ed.doc.height, ed.component('p').x, ed.component('p').y], [120, 126, 20, 20]);
  assert.equal(targetOf('junction "tee": open end; connect at least two pipe ends.'), 'c:tee');
  assert.equal(targetOf('port "buffer.coil1.in": open end; no pipe is connected.'), 'c:buffer');
  assert.equal(targetOf('"width" and "height" must be positive numbers.'), null);
});

test('hit testing finds ports, components (housings last) and pipes', () => {
  const ed = new Editor(clone(demo), { tab: 'heating' });
  assert.equal(ed.portAt([301, 254], 6).ref, 'pump_solar.out');
  assert.equal(ed.componentAt([300, 290]).id, 'pump_solar');
  assert.equal(ed.componentAt([350, 360]).id, 'house_solar');
  const route = ed.route(0);
  assert.equal(ed.pipeAt([route[1][0] + 2, route[1][1] + 1], 5).i, 0);
  assert.equal(ed.pipeAt([5, 845], 5), null);
});

test('test mode switches pumps and valves and shows both automatic and overridden flow', () => {
  const L = clone(demo);
  const t = new TestValues().sync(L);
  const ed = new Editor(L, { tab: 'heating' });
  const { pipes } = prepareLayout(L).views.find((v) => v.id === 'heating');
  const live = () => {
    const Lib = globalThis.HeatingPanelLib;
    const comps = ed.components.map((c) => ({ c, p: Lib.resolveProps(c, (k) => t.val(k)) }));
    const flow = Lib.automaticFlow(ed.cur, pipes, comps);
    const { states } = Lib.pipeStates(pipes, new Map(), (v) => t.resolve(v), new Map(), flow);
    return pipes.filter((_, i) => states[i].on).map(({ p }) => p.from);
  };
  assert.deepEqual(live(), []);
  assert.equal(t.controlSlot(ed.component('pump_solar')), 'pump_solar');
  assert.equal(t.controlSlot(ed.component('valve_hp')), 'valve_hp');
  assert.equal(t.controlSlot(ed.component('tap')), 'fw_flow');
  assert.equal(t.controlSlot(ed.component('house_solar')), null);
  assert.deepEqual(t.cands.get('valve_hp'), ['buffer', 'dhw']);
  assert.deepEqual(t.cands.get('mixer'), [0, 50, 100]);
  assert.deepEqual(t.cands.get('rod_power'), [0, 2000]);
  assert.deepEqual(t.cands.get('heat_pump'), [false, true]);

  t.cycle(t.controlSlot(ed.component('pump_solar')));
  assert.deepEqual(live(), ['collector.out', 'buffer.coil1.out', 'tee_solar.port', 'pump_solar.out']);
  t.cycle('pump_solar');
  t.cycle(t.controlSlot(ed.component('heatpump')));
  assert.deepEqual(live(), ['heatpump.flow', 'valve_hp.A', 'buffer.right@0.633333333333', 'tee_hp_return.port', 'pv.out']);
  t.cycle(t.controlSlot(ed.component('valve_hp')));
  assert.deepEqual(live(), ['heatpump.flow', 'valve_hp.B', 'dhw.coil1.out', 'tee_hp_return.port', 'pv.out']);
  assert.equal(t.resolve(ed.component('valve_hp').props.path), 'B');
  // values survive a re-sync (e.g. after an edit) and new slots get defaults
  L.drawings.heating.components.push({ id: 'p2', type: 'pump', x: 0, y: 0, props: { on: '$p2' } });
  t.sync(L);
  assert.equal(t.val('valve_hp'), 'dhw');
  assert.equal(t.val('p2'), false);
  assert.equal(t.val('fw_cold'), 12);
});

test('test mode clicks switch new parts with free values, and skip slots without values to cycle', () => {
  const ed = new Editor(blankLayout());
  const ids = ['tap', 'mixer', 'vessel', 'gauge', 'regulator', 'pv'].map((type) => ed.addComponent(type, 0, 0));
  const housing = ed.addComponent('housing', 0, 0);
  ed.setField(housing, 'more', 'notes');
  const t = new TestValues().sync(ed.doc);
  assert.deepEqual(['tap_1_flow', 'mixer_1', 'vessel_1_pressure', 'regulator_1_power'].map((k) => t.val(k)), [3, 0, 1.5, 1500]);
  for (const id of ids) {
    const slot = t.controlSlot(ed.component(id));
    assert.ok(slot, `${id} is clickable`);
    const start = t.val(slot);
    const next = t.cycle(slot);
    assert.ok(next !== undefined && next !== start, `${id}: a click changes ${slot}`);
    if (slot === 'mixer_1') assert.equal(t.cycle(slot), 100, 'the mixer tests both extremes and a mixed position');
    assert.equal(t.cycle(slot), start, `${id}: cycles back to its starting value`);
  }
  assert.equal(t.cands.get('notes'), null);
  assert.equal(t.controlSlot(ed.component(housing)), null);
});

test('unsaved tracks changes since the last load or export, also for a restored drawing', () => {
  const ed = new Editor(clone(demo), { tab: 'heating' });
  assert.equal(ed.unsaved, false);
  ed.moveBy(['pump_solar'], 20, 0);
  assert.equal(ed.unsaved, true);
  ed.undo();
  assert.equal(ed.unsaved, false, 'undo back to the loaded drawing');
  ed.redo();
  ed.markExported();
  assert.equal(ed.unsaved, false);
  ed.undo();
  assert.equal(ed.unsaved, true, 'the loaded drawing differs from the exported one');

  const restored = new Editor(clone(demo), { unsaved: true, tab: 'heating' });
  assert.equal(restored.canUndo, false);
  assert.equal(restored.unsaved, true, 'a restored drawing counts as unsaved until it is exported');
  restored.markExported();
  assert.equal(restored.unsaved, false);
  restored.load(blankLayout());
  assert.equal(restored.unsaved, false);
});
