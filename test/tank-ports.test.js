'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
globalThis.HTMLElement = class {};
globalThis.customElements = { get: () => true };
require('../src/components.js');
require('../src/panel-core.js');
require('../src/designer-model.js');
const { HC, HPDesigner: { Editor, sensorHandles, tankHandles }, HeatingPanelLib: Lib } = globalThis;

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

test('tank side wiring follows the rounded body and leaves the gutter free for pipes', () => {
  const ed = new Editor(drawing());
  // The actual pointer hits against the SVG are covered by dev/designer-outline.axi.js.
  assert.equal(ed.tankSideAt([388, 230], 6), null, 'no tank edge in the gutter');
  assert.equal(ed.pipeAt([388, 230], 4).i, 3);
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
  assert.deepEqual(ed.portsOf(c).map((q) => q.name), ['coil1.in', 'coil1.out', 'heater', 'left@0.33', 'top@0.5']);
  assert.equal(ed.tankPort('buffer.left@.330').ref, 'buffer.left@0.33');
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

test('removing a legacy nozzle removes only attached pipes, including alternate spellings', () => {
  const original = drawing(), ed = new Editor(original), ref = 'buffer.left@.330';
  assert.equal(ed.tankPipesForPorts([ref]).size, 2);
  assert.equal(ed.removeTankPort(ref), false);
  assert.ok(ed.removeTankPort(ref, { removePipes: true }));
  assert.deepEqual(ed.pipes, original.pipes.slice(2));
  assert.deepEqual(ed.portsOf(ed.component('buffer')).map((q) => q.name), ['coil1.in', 'coil1.out', 'heater', 'top@0.5']);
  assert.ok(ed.undo());
  assert.deepEqual(ed.layout(), original);
  assert.equal(ed.canUndo, false);
});

test('a named nozzle at an inline position keeps its own pipes; point-based routes attach by position', () => {
  const original = drawing();
  original.components[0].props.ports = { supply: { side: 'left', at: 0.33 } };
  const ed = new Editor(original), ref = 'buffer.port.supply', inline = 'buffer.left@0.33', tank = ed.component('buffer');
  assert.equal(ed.tankPort('buffer.left@.330').ref, inline);
  assert.deepEqual(ed.portsOf(tank).map((q) => q.name), ['coil1.in', 'coil1.out', 'heater', 'port.supply', 'left@0.33', 'top@0.5']);
  const point = ed.resolveRef(ref).point;
  assert.deepEqual(ed.resolveRef(inline).point, point);
  ed.pipes.push({ pts: [[point[0] - 25, point[1]], point] });
  assert.deepEqual([...ed.tankPipesForPorts([ref])], [7]);
  assert.deepEqual([...ed.tankPipesForPorts(['buffer.left@.330'])], [0, 1, 7]);
  assert.ok(ed.removeTankPort(ref, { removePipes: true }));
  assert.deepEqual(ed.pipes, original.pipes, 'the inline connection at the same position keeps its pipes');
  assert.equal(tank.props.ports, undefined);
  assert.ok(ed.undo());
  ed.editTankPort(ref, { at: 0.4 });
  assert.equal(ed.pipes[0].to, inline);
  assert.equal(ed.pipes[1].from, 'buffer.left@.330');
  endAt(ed, 0, inline);
  assert.notDeepEqual(ed.resolveRef(ref).point, point);
});

const samePointAs = (a, b) => Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6;

test('moving a nozzle through another nozzle never takes over that nozzle\'s pipes (demo buffer)', () => {
  const demo = require('../src/demo-project.json');
  const ed = new Editor(structuredClone(demo), { tab: 'heating' });
  const original = structuredClone(ed.layout()), pipes = structuredClone(ed.pipes);
  const start = 'buffer.right@0.266666666667', other = 'buffer.right@0.366666666667';
  const own = ed.pipes.findIndex((p) => p.to === start), theirs = ed.pipes.findIndex((p) => p.to === other);
  const [x, y] = ed.resolveRef(start).point, otherPoint = ed.resolveRef(other).point;
  const untouched = () => {
    assert.equal(ed.pipes[theirs].to, other);
    assert.deepEqual(ed.pipes.filter((_, i) => i !== own), pipes.filter((_, i) => i !== own));
    assert.deepEqual([...ed.tankPipesForPorts([other])], [theirs]);
  };

  ed.beginGesture();
  let ref = start, overlapped = false;
  for (let dy = 5; dy <= 70; dy += 5) {
    ref = ed.dragTankPort(ref, [x + 1, y + dy]) || ref;
    if (ed.pipes[own].to === ref && samePointAs(ed.resolveRef(ref).point, otherPoint)) {
      overlapped = true;
      assert.deepEqual(ed.portsOf(ed.component('buffer')).filter((q) => samePointAs(q.point, otherPoint)).map((q) => q.ref), [ref, other]);
    }
    untouched();
  }
  ed.endGesture();
  assert.ok(overlapped, 'the snapped drag rested exactly on the other nozzle');
  assert.equal(ed.tankPort(ref).at, 0.5);
  assert.equal(ed.pipes[own].to, ref);
  endAt(ed, own, ref);
  endAt(ed, theirs, other);
  assert.ok(ed.undo());
  assert.deepEqual(ed.layout(), original);

  ref = ed.stepTankPort(start, 1);
  while (!samePointAs(ed.resolveRef(ref).point, otherPoint)) ref = ed.stepTankPort(ref, 1);
  assert.equal(ed.editTankPort(ref, { label: 'VL', direction: 'in' }), ref, 'label and arrow edits at the overlap');
  untouched();
  assert.deepEqual([...ed.tankPipesForPorts([ref])], [own]);
  ed.stepTankPort(ref, 1);
  ed.stepTankPort(ref, 1);
  untouched();
  endAt(ed, theirs, other);
  ed.stepTankPort(ref, -1);
  ed.stepTankPort(ref, -1);
  const promoted = ed.stepTankPort(other, 1);
  assert.notEqual(promoted, ref, 'stepping the other pipe end at the overlap moves that connection only');
  assert.equal(ed.pipes[theirs].to, promoted);
  assert.equal(ed.pipes[own].to, ref);
  assert.ok(samePointAs(ed.resolveRef(ref).point, otherPoint));
  ed.stepTankPort(promoted, -1);
  assert.ok(ed.removeTankPort(ref, { removePipes: true }), 'removal at the overlap');
  assert.equal(ed.pipes.length, pipes.length - 1);
  assert.equal(ed.pipes.filter((p) => p.to === promoted).length, 1, 'the other connection keeps its pipe');
});

test('removing a coil or rod disconnects only its pipes; surviving coil refs and positions are retained', () => {
  const original = drawing(), c = original.components[0];
  c.props.coils = [{}, { side: 'right' }];
  original.pipes.push(
    { from: 'j1.port', to: 'buffer.coil1.in' },
    { from: 'buffer.coil1.out', to: 'j2.port' },
    { from: 'j3.port', to: 'buffer.coil2.in' },
    { from: 'buffer.coil2.out', to: 'j2.port' },
    { from: 'j1.port', to: 'buffer.heater', kind: 'wire' },
  );
  const ed = new Editor(original), port = (name) => ed.resolveRef(`buffer.${name}`);
  const in2 = port('coil2.in'), out2 = port('coil2.out');
  assert.equal(ed.removeTankCoil(c.id, 0), false);
  assert.equal(ed.removeTankHeater(c.id), false);
  assert.deepEqual(ed.layout(), original);
  assert.ok(ed.removeTankCoil(c.id, 0, { removePipes: true }));
  assert.deepEqual(ed.pipes.slice(7, 9), [{ from: 'j3.port', to: 'buffer.coil1.in' }, { from: 'buffer.coil1.out', to: 'j2.port' }]);
  assert.deepEqual([port('coil1.in'), port('coil1.out')], [in2, out2]);
  assert.ok(ed.removeTankHeater(c.id, { removePipes: true }));
  assert.equal(port('heater'), null);
  assert.equal(ed.pipes.length, 9);
  assert.deepEqual(Lib.prepareDrawing(ed.layout()).errors, []);
  assert.ok(ed.undo());
  assert.equal(ed.pipes.at(-1).to, 'buffer.heater');
  assert.ok(ed.undo());
  assert.deepEqual(ed.layout(), original);
});

test('add places many distinct nozzles at grid multiples along the curved sides', () => {
  const ed = new Editor({ version: 1, components: [{ id: 'tank', type: 'tank', x: 123, y: 29, props: { w: 179, h: 281, cornerRadius: 80 } }], pipes: [] });
  const positions = new Set();
  for (let i = 0; i < 24; i++) {
    const ref = ed.addTankPort('tank');
    assert.ok(ref);
    const { point, dir } = ed.resolveRef(ref), alongSide = point[['left', 'right'].includes(dir) ? 1 : 0];
    assert.ok(Math.abs(alongSide % ed.grid) < 1e-6);
    positions.add(point.join(','));
  }
  assert.equal(positions.size, 24);
  const ref = 'tank.port.p1';
  ed.editTankPort(ref, { side: 'bottom' }, { snap: true });
  assert.equal(ed.resolveRef(ref).point[0] % ed.grid, 0);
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
    c.props.cornerRadius = '$radius'; // not a binding: raw non-numeric values keep the default geometry
    c.props.ports = { [id]: { side: 'left', at: 0.5, label: 'X1' }, flow: { side: 'right', at: 0.3, label: 'VL' }, ret: { side: 'right', at: 0.8, label: '$vl' } };
    const ports = structuredClone(c.props.ports);
    const props = Lib.resolveProps(c, (k) => (k === 'tank_name' ? 'Speicher' : 'resolved'));
    assert.deepEqual(props.ports, ports, `${id}: ports are not bindings`);
    assert.equal(props.cornerRadius, '$radius');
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

test('custom corner radius drives the body, side readings, coil ends and routed connections', () => {
  const d = drawing(), c = d.components[0];
  c.props = {
    w: 120, h: 100, sensors: { top: 54 }, sensorPos: { top: 0.1 }, sensorStyle: 'side',
    coils: [{ y: 0.1, turns: 2, pitch: 10 }], heater: { side: 'right', y: 0.1 },
    ports: { flow: { side: 'left', at: 0.1 } },
  };
  d.pipes = [{ from: 'j1.port', to: 'buffer.port.flow' }, { from: 'buffer.coil1.in', to: 'j2.port' }];
  const ed = new Editor(d), local = ed.component('buffer');
  const art = () => HC.tank(Lib.resolveProps(local, () => null));
  const port = (name) => HC.resolvePort({ ...local, x: 0, y: 0 }, name).point;
  const r = () => HC.tankBody(local.props).rx;
  const bodyMarkup = (rx, ry = rx) => new RegExp(`<rect data-outline="body"[^>]+rx="${rx}" ry="${ry}"`);
  assert.equal(r(), 54, 'omitted radius preserves the original elliptical corners');
  assert.match(art(), bodyMarkup(54, 50));
  assert.equal(sensorHandles(local)[0].x, local.x + 153);
  const legacyPort = port('port.flow');
  ed.setProp(c.id, 'cornerRadius', 100);
  assert.equal(r(), 50, 'custom radius is capped by the smaller dimension');
  assert.match(art(), bodyMarkup(50));
  assert.deepEqual(nozzleAt(art()), [port('port.flow')]);
  assert.notDeepEqual(port('port.flow'), legacyPort);
  assert.deepEqual(port('port.flow'), port('left@0.1'));
  const inlet = port('coil1.in'), outlet = port('coil1.out');
  const points = HC.tankCoilPoints(HC.tankBody(local.props), local.props.coils, 0, 100);
  assert.ok(points[0][0] < inlet[0] && points[1][0] > inlet[0], 'coil starts across the curved inlet');
  assert.ok(points.at(-1)[0] < outlet[0] && points.at(-2)[0] > outlet[0], 'coil ends across the curved outlet');
  const coil = tankHandles(local).find((p) => p.kind === 'coil');
  assert.equal(coil.edge, local.x + inlet[0]);
  assert.equal(coil.x, local.x + Math.min(...points.map(([x]) => x)));
  assert.equal(port('heater')[0], 159, 'heater follows the right shoulder');
  const tick = art().match(/<line data-outline x1="([\d.]+)" y1="20"/);
  assert.equal(sensorHandles(local)[0].x, local.x + Number(tick[1]) + 7, 'side reading handle follows the tick');
  assert.ok(sensorHandles(local)[0].x < local.x + 153);
  endAt(ed, 0, 'buffer.port.flow');
  endAt(ed, 1, 'buffer.coil1.in');
  ed.setProp(c.id, 'sensorStyle', 'badge');
  assert.ok(sensorHandles(local)[0].y >= local.y + 10, 'a badge stays inside the top end');
  ed.setProp(c.id, 'cornerRadius', 0);
  assert.match(art(), bodyMarkup(0));
  assert.deepEqual(port('port.flow'), [30, 20]);
  assert.equal(ed.tankSideAt([local.x + 30, local.y + 20], 1).ref, 'buffer.port.flow');
  ed.setProp(c.id, 'cornerRadius', undefined);
  assert.match(art(), bodyMarkup(54, 50));
  assert.deepEqual(port('port.flow'), legacyPort);
  assert.equal(ed.layout().version, 1);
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
