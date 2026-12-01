'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
globalThis.HTMLElement = class {};
globalThis.customElements = { get: () => true };
require('../src/components.js');
require('../src/panel-core.js');
require('../src/designer-model.js');
const { HC, HPDesigner: { Editor }, HeatingPanelLib: Lib } = globalThis;

function drawing() {
  return {
    version: 1, width: 650, height: 480,
    components: [
      { id: 'buffer', type: 'tank', x: 200, y: 80, props: { coils: [{ y: 0.6 }], heater: {} } },
      { id: 'j1', type: 'junction', x: 100, y: 180 },
      { id: 'j2', type: 'junction', x: 80, y: 220 },
      { id: 'j3', type: 'junction', x: 300, y: 15 },
    ],
    pipes: [
      { from: 'j1.port', to: 'buffer.left@0.33' },
      { from: 'buffer.left@.330', to: 'j2.port' },
      { from: 'buffer.top@0.5', to: 'j3.port' },
      { pts: [[388, 150], [388, 340]] },
      { pts: [[100, 180], [60, 180]] },
      { pts: [[80, 220], [40, 220]] },
      { pts: [[300, 15], [300, 0]] },
    ],
  };
}

const endAt = (ed, i, ref) => {
  const end = ed.pipes[i].to === ref ? ed.route(i).at(-1) : ed.route(i)[0];
  assert.deepEqual(end, ed.resolveRef(ref).point);
};

test('tank selection follows the painted outline, leaving the gutter free for pipes', () => {
  const ed = new Editor(drawing());
  const at = (p, painted) => ed.componentAt(p, 0, (c) => (['tank', 'vessel', 'hx', 'radiator'].includes(c.type) ? c.id === painted : undefined));
  assert.equal(at([305, 95], 'buffer').id, 'buffer');
  assert.equal(at([214, 216], 'buffer').id, 'buffer', 'a painted detail outside the body (heater flange) selects the tank');
  assert.equal(at([235, 95], null), null, 'rounded corner is outside the painted tank');
  assert.equal(at([388, 230], null), null, 'inside the old viewBox, outside the painted shapes');
  assert.equal(ed.pipeAt([388, 230], 4).i, 3);
  assert.equal(at([100, 180], null).id, 'j1', 'parts without traced outlines keep their box');
  assert.equal(ed.tankSideAt([235, 95], 6), null, 'no phantom port at the square corner');
  assert.equal(ed.tankSideAt([378, 200], 6).ref, 'buffer.right@0.366666666667');
});

test('a tank edge hit reuses the nozzle already at the snapped point', () => {
  const ed = new Editor({
    version: 1, width: 650, height: 480,
    components: [
      { id: 'buf', type: 'tank', x: 200, y: 100, props: { ports: { p1: { side: 'left', at: 130 / 300 } } } },
      { id: 'j', type: 'junction', x: 100, y: 240 },
      { id: 'k', type: 'junction', x: 100, y: 300 },
    ],
    pipes: [{ from: 'k.port', to: 'buf.left@0.66' }],
  });
  ed.grid = 20;
  assert.deepEqual(ed.resolveRef('buf.port.p1').point, [230, 240]);
  const hit = ed.tankSideAt([233, 247], 6);
  assert.equal(hit.ref, 'buf.port.p1', 'a press beside the nozzle graphic starts from that nozzle');
  assert.equal(ed.portAt([233, 247], 3).ref, 'buf.port.p1', 'a drop near the nozzle connects to it');
  assert.equal(ed.portAt([233, 247], 3, 'buf.port.p1'), null, 'no pipe from a nozzle to itself');
  const i = ed.connect('j.port', hit.ref);
  assert.equal(ed.pipes[i].to, 'buf.port.p1');
  ed.dragTankPort('buf.port.p1', [231, 360]);
  endAt(ed, i, 'buf.port.p1');
  ed.grid = 10;
  assert.equal(ed.tankSideAt([233, 312], 6).ref, 'buf.left@0.66', 'a connected legacy nozzle is reused as well');
  assert.equal(ed.tankSideAt([233, 250], 6).ref, 'buf.left@0.466666666667', 'a free grid position gives a new connection');
});

test('import preserves legacy nozzles; annotating one retains its position and every attachment', () => {
  const original = drawing(), ed = new Editor(original), c = ed.component('buffer');
  assert.deepEqual(ed.layout(), original);
  assert.ok(ed.portsOf(c).some((q) => q.ref === 'buffer.left@0.33'));
  assert.ok(ed.portsOf(c).some((q) => q.ref === 'buffer.top@0.5'));
  const at = ed.resolveRef('buffer.left@0.33');
  const ref = ed.editTankPort('buffer.left@0.33', { label: 'Vorlauf', direction: 'out' });
  assert.equal(ref, 'buffer.port.p1');
  assert.equal(ed.pipes[0].to, ref);
  assert.equal(ed.pipes[1].from, ref, 'equivalent fractional spelling follows the same nozzle');
  assert.equal(ed.pipes[2].from, 'buffer.top@0.5');
  assert.deepEqual(ed.resolveRef(ref), at);
  assert.deepEqual(ed.getProp('buffer', 'ports.p1'), { side: 'left', at: 0.33, label: 'Vorlauf', direction: 'out' });
  assert.equal(ed.removeTankPort(ref), false, 'a connected port cannot be deleted');
  assert.ok(ed.undo());
  assert.deepEqual(ed.layout(), original);
  assert.ok(ed.redo());
  assert.equal(ed.pipes[0].to, ref);
});

test('dragging across a shoulder changes side, reroutes attached pipes and supports undo/cancel', () => {
  const ed = new Editor(drawing());
  ed.beginGesture();
  const ref = ed.dragTankPort('buffer.left@0.33', [231, 210]);
  assert.equal(ed.tankPort(ref).at, 0.4);
  assert.equal(ed.dragTankPort(ref, [270, 95]), ref);
  assert.equal(ed.tankPort(ref).side, 'top');
  assert.equal(ed.tankPort(ref).at, 0.266666666667);
  assert.equal(ed.resolveRef(ref).dir, 'up');
  assert.ok(ed.resolveRef(ref).point[1] > 90, 'port is on the rounded shoulder rather than the bounding box');
  assert.ok(Math.abs(ed.resolveRef(ref).point[0] - 270) < 1e-6, 'a snapped drag stays exactly on the grid line');
  endAt(ed, 0, ref);
  endAt(ed, 1, ref);
  ed.endGesture();
  const exported = ed.layout();
  assert.deepEqual(Lib.prepareDrawing(exported).errors, []);
  assert.equal(new Editor(exported).tankPort(ref).side, 'top');
  assert.ok(ed.undo());
  assert.deepEqual(ed.layout(), drawing());
  assert.equal(ed.canUndo, false, 'the whole drag was one undo step');
  assert.ok(ed.redo());
  ed.beginGesture();
  ed.dragTankPort(ref, [378, 250]);
  ed.cancelGesture();
  assert.deepEqual(ed.layout(), exported);
});

test('named ports support the steppers, manual fractions, and removal when unused', () => {
  const ed = new Editor(drawing());
  const ref = ed.addTankPort('buffer', { side: 'right', at: 0.333 });
  assert.equal(ed.stepTankPort(ref, 1), ref);
  assert.equal(ed.tankPort(ref).at, 0.366666666667, 'step past the current snapped line despite fraction rounding');
  ed.editTankPort(ref, { side: 'bottom', at: 0.64172 }, { precision: 4 });
  assert.deepEqual(ed.getProp('buffer', 'ports.p1'), { side: 'bottom', at: 0.6417 });
  assert.equal(ed.resolveRef(ref).dir, 'down');
  assert.equal(ed.editTankPort(ref, { at: 2 }), null);
  assert.equal(ed.removeTankPort(ref), true);
  assert.equal(ed.getProp('buffer', 'ports'), undefined);
});

test('grid steps and snapped drags keep pipes straight; off-grid moves round to the precision', () => {
  const ed = new Editor({
    version: 1, width: 900, height: 500,
    components: [{ id: 'buf', type: 'tank', x: 600, y: 100 }, { id: 'pump', type: 'pump', x: 400, y: 180 }],
    pipes: [{ from: 'pump.out', to: 'buf.left@0.333333333333' }],
  });
  const straight = () => {
    const route = ed.route(0);
    assert.equal(route.length, 2, JSON.stringify(route));
    assert.equal(route[0][1], ed.resolveRef(ed.pipes[0].from).point[1]);
  };
  const y = ed.resolveRef('pump.out').point[1];
  const ref = ed.stepTankPort('buf.left@0.333333333333', 1);
  assert.equal(ed.pipes[0].to, ref);
  assert.ok(Math.abs(ed.resolveRef(ref).point[1] - y) < 1e-6);
  straight();
  ed.dragTankPort(ref, [631, 223]);
  assert.ok(Math.abs(ed.resolveRef(ref).point[1] - y) < 1e-6, 'snapped drag lands on the grid line');
  straight();
  ed.dragTankPort(ref, [631, 213], { snap: false });
  assert.equal(ed.tankPort(ref).at, 0.343, 'a drag with Snap off is rounded');
  ed.stepTankPort(ref, 1);
  assert.ok(Math.abs(ed.resolveRef(ref).point[1] - y) < 1e-6, 'a grid step from an off-grid value lands on the line');
  straight();
});

test('tank ports are static: expression-like keys keep every sibling nozzle in panel, slots and designer', () => {
  for (const id of ['avg', 'all', 'any', 'tc']) {
    const c = drawing().components[0];
    c.props.label = '$tank_name';
    c.props.ports = { [id]: { side: 'left', at: 0.5, label: 'X1' }, flow: { side: 'right', at: 0.3, label: 'VL' }, ret: { side: 'right', at: 0.8, label: '$vl' } };
    const ports = structuredClone(c.props.ports);
    const props = Lib.resolveProps(c, (k) => (k === 'tank_name' ? 'Speicher' : 'resolved'));
    assert.deepEqual(props.ports, ports, `${id}: ports are not bindings`);
    assert.equal(props.label, 'Speicher', 'other props still resolve');
    const art = HC.tank(props);
    for (const label of ['X1', 'VL', '$vl']) assert.ok(art.includes(`>${label}</text>`), `${id}: nozzle ${label} is drawn`);
    assert.ok(HC.resolvePort(c, `port.${id}`), `${id} is a valid port id`);
    const slots = [...Lib.deriveSlots({ version: 1, components: [c], pipes: [] }).keys()];
    assert.deepEqual(slots, ['tank_name'], `${id}: port labels are not slots`);
    const ed = new Editor({ version: 1, width: 650, height: 480, components: [c], pipes: [{ from: 'buffer.port.flow', to: 'buffer.port.ret' }] });
    assert.deepEqual(ed.portsOf(ed.component('buffer')).filter((p) => p.name.startsWith('port.')).map((p) => p.name), [`port.${id}`, 'port.flow', 'port.ret']);
    assert.ok(globalThis.HPDesigner.bbox(c).w > 150, `${id}: the designer still sizes the symbol`);
    assert.deepEqual(Lib.prepareDrawing(ed.layout()).errors, []);
  }
});

const nozzleAt = (svg) => [...svg.matchAll(/<g transform="translate\(([-\d.e]+) ([-\d.e]+)\) scale\([\d.]+\)">\s*<g transform="rotate\(/g)].map((m) => [+m[1], +m[2]]);

test('the tank draws one nozzle per attachment for named ports and inline connections that pipes use', () => {
  const d = drawing(), props = d.components[0].props;
  props.ports = { flow: { side: 'right', at: 0.5, label: 'VL' }, same: { side: 'top', at: 0.5 } };
  const at = (name) => HC.resolvePort({ type: 'tank', x: 0, y: 0, props }, name).point;
  const connected = [...HC.tankSideRefs(d.pipes).get('buffer')];
  assert.deepEqual(connected, ['left@0.33', 'left@.330', 'top@0.5']);
  assert.deepEqual(nozzleAt(HC.tank({ ...props, connected })), [at('port.flow'), at('port.same'), at('left@0.33')],
    'equivalent spellings and a named port at the same attachment give one nozzle each');
  assert.deepEqual(nozzleAt(HC.tank(props)), [at('port.flow'), at('port.same')]);
  assert.deepEqual(nozzleAt(HC.tank({ connected: ['left@0.5', 'coil1.in', 'port.missing'] })), [HC.resolvePort({ type: 'tank', x: 0, y: 0, props: {} }, 'left@0.5').point]);
});

test('promoting one inline connection keeps every connected nozzle drawn (demo buffer)', () => {
  const demo = require('../src/demo-project.json');
  const ed = new Editor(structuredClone(demo), { tab: 'heating' });
  const drawn = () => {
    const c = ed.component('buffer');
    assert.deepEqual(ed.tankSideRefs('buffer'), [...(HC.tankSideRefs(ed.pipes).get('buffer') || [])]);
    return nozzleAt(HC.tank({ ...Lib.resolveProps(c, () => null), connected: ed.tankSideRefs('buffer') })).length;
  };
  const original = ed.layout(), pipes = structuredClone(ed.pipes);
  assert.equal(drawn(), 8);
  assert.deepEqual(ed.layout(), original, 'drawing nozzles adds no port definitions and changes no references');
  const ref = ed.editTankPort('buffer.right@0.72', { label: 'VL' });
  assert.equal(ref, 'buffer.port.p1');
  assert.equal(drawn(), 8);
  const moved = (p) => [p.from, p.to].includes('buffer.right@0.72') || [p.from, p.to].includes(ref);
  assert.deepEqual(ed.pipes.filter((p) => !moved(p)), pipes.filter((p) => !moved(p)), 'other inline references are left as they were');
});

test('shared tank renderer shows named nozzles and optional escaped captions/arrows', () => {
  const c = drawing().components[0];
  c.props.ports = {
    flow: { side: 'left', at: 0.33, label: '<Vorlauf & more>', direction: 'out' },
    ret: { side: 'bottom', at: 0.5, direction: 'in' },
    bad: { side: 'sideways', at: 1 },
  };
  assert.deepEqual(HC.resolvePort(c, 'port.flow'), HC.resolvePort(c, 'left@0.33'));
  assert.deepEqual(HC.resolvePort(c, 'port.ret'), HC.resolvePort(c, 'bottom@0.5'));
  assert.equal(HC.resolvePort(c, 'port.bad'), null);
  assert.ok(HC.resolvePort(c, 'coil1.in'));
  assert.ok(HC.resolvePort(c, 'heater'));
  const art = HC.tank(c.props);
  assert.match(art, /&lt;Vorlauf &amp; more&gt;/);
  assert.match(art, /M-17 0H-7/);
  assert.match(art, /M-7 0H-17/);
});
