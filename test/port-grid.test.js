'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
globalThis.HTMLElement = class {};
globalThis.customElements = { get: () => true };
require('../src/components.js');
require('../src/panel-core.js');
require('../src/designer-model.js');
const { HC, HPDesigner: D, HeatingPanelLib: Lib } = globalThis;

function assertAligned(ed, id) {
  const ports = ed.portsOf(ed.component(id));
  for (const { ref, point } of ports) {
    assert.ok(point.every((v) => v % ed.grid === 0), `${ref} at ${point} misses the ${ed.grid}-unit grid`);
  }
  return ports;
}

test('placement, drag, rotation and mirror align every component port on each grid size', () => {
  for (const grid of [5, 10, 20]) {
    const ed = new D.Editor(D.blankLayout());
    ed.grid = grid;
    for (const part of new Set([...Lib.TYPES, ...D.PALETTE])) {
      const id = ed.addComponent(part, 315, 283, { center: true });
      const c = ed.component(id);
      assertAligned(ed, id);
      ed.applyDrag(ed.dragPlan([id]), 13, 17);
      assertAligned(ed, id);
      if (D.canRotate(c)) for (let i = 0; i < 4; i++) {
        assert.ok(ed.rotate(id));
        assertAligned(ed, id);
        ed.applyDrag(ed.dragPlan([id]), 13, 17);
        assertAligned(ed, id);
      }
      if (D.canMirror(c)) for (let i = 0; i < 2; i++) {
        assert.ok(ed.mirror(id));
        assertAligned(ed, id);
      }
    }
  }
});

test('previously off-grid mains, valve, well and meter runs become straight only after a snapped move', () => {
  const original = {
    ...D.blankLayout(), components: [
      { id: 'mains', type: 'watersource', x: 20, y: 80 },
      { id: 'valve', type: 'valve2', x: 230, y: 90 },
      { id: 'meter', type: 'meter', x: 390, y: 80 },
      { id: 'well', type: 'watersource', x: 80, y: 300, props: { kind: 'well' } },
      { id: 'wellmeter', type: 'meter', x: 390, y: 260 },
    ], pipes: [
      { from: 'mains.out', to: 'valve.in', kind: 'water' },
      { from: 'valve.out', to: 'meter.in', kind: 'water' },
      { from: 'well.out', to: 'wellmeter.in', kind: 'water' },
    ],
  };
  const ed = new D.Editor(original);
  assert.deepEqual(ed.layout(), original, 'loading a drawing does not adjust existing geometry');
  assert.ok(ed.pipes.every((_, i) => ed.route(i).length > 2), 'native offsets reproduce all three jogs');
  const ids = original.components.map((c) => c.id);
  ed.applyDrag(ed.dragPlan(ids), 10, 10);
  ids.forEach((id) => assertAligned(ed, id));
  const routes = [[[180, 150], [240, 150]], [[320, 150], [400, 150]], [[240, 330], [400, 330]]];
  assert.deepEqual(ed.pipes.map((_, i) => ed.route(i)), routes);
  assert.deepEqual(Lib.prepareDrawing(JSON.parse(ed.exportText())).pipes.map((p) => p.pts), routes);
  assert.ok(ed.undo());
  assert.deepEqual(ed.layout(), original);
});

test('mixed tank geometry fits on move and remains editable and portable', () => {
  const ed = new D.Editor({ ...D.blankLayout(), components: [
    { id: 'tank', type: 'tank', x: 503, y: 101, props: {
      w: 153, h: 287, coils: [{ y: 0.27, pitch: 13 }, { side: 'right', y: 0.55 }],
      heater: { side: 'right', y: 0.9 }, ports: { top: { side: 'top', at: 0.33 }, right: { side: 'right', at: 0.44 } },
    } },
    { id: 'tee', type: 'junction', x: 405, y: 200 },
  ], pipes: [{ from: 'tee.port', to: 'tank.left@0.21' }] });
  ed.grid = 20;
  ed.moveBy(['tank', 'tee'], 22, 38, { snap: true });
  assert.equal(assertAligned(ed, 'tank').length, 8);
  assertAligned(ed, 'tee');
  const c = ed.component('tank');
  assert.ok(HC.portJoins(c, ['left@0.21']), 'the fitted ends join the native artwork');
  const saved = new D.Editor(JSON.parse(ed.exportText()));
  assert.deepEqual(saved.portsOf(saved.component('tank')), ed.portsOf(c));
  assert.deepEqual(saved.route(0), ed.route(0));

  const ref = 'tank.port.top';
  const others = ed.portsOf(c).filter((p) => p.ref !== ref);
  ed.editTankPort(ref, { at: 0.517 });
  assert.notEqual(ed.resolveRef(ref).point[0] % ed.grid, 0, 'a precise edit to one port uses its new native coordinates');
  assert.deepEqual(ed.portsOf(c).filter((p) => p.ref !== ref), others);
  const points = ed.portsOf(c).map((p) => p.point);
  ed.moveBy(['tank'], 1, 2);
  assert.deepEqual(ed.portsOf(c).map((p) => p.point), points.map(([x, y]) => [x + 1, y + 2]), 'snap off translates every end exactly');
});

test('copies of legacy tanks fit close nozzles without merging their endpoints', () => {
  const ed = new D.Editor({ ...D.blankLayout(), components: [
    { id: 'tank', type: 'tank', x: 343, y: 207, props: { ports: { fill: { side: 'left', at: 0.334 } } } },
    { id: 'tee', type: 'junction', x: 143, y: 306 },
  ], pipes: [{ from: 'tee.port', to: 'tank.left@0.33' }] });
  ed.grid = 20;
  const [copy] = ed.duplicate(['tank', 'tee']);
  const [named, inline] = assertAligned(ed, copy);
  assert.notDeepEqual(named.point, inline.point);
  assert.deepEqual(ed.resolveRef(`${copy}.left@.330`).point, inline.point, 'alias resolves to the same fitted endpoint');
  assert.equal(ed.component('tank').portAnchors, undefined, 'the original is not moved');
});

test('designer samples cumulative and calendar meter volumes separately', () => {
  const ed = new D.Editor(D.blankLayout());
  const id = ed.addComponent('meter', 100, 100);
  ed.setProp(id, 'today', '$this_day');
  ed.setProp(id, 'month', '$this_month');
  const c = ed.component(id), testValues = new D.TestValues().sync(ed.layout());
  const props = Lib.resolveProps(c, (key) => testValues.val(key));
  const svg = HC.meter({ ...props, showToday: true, showMonth: true });
  assert.deepEqual([props.reading, props.today, props.month], [128.437, 0.148, 4.28]);
  assert.match(svg, /Today · 148 L/);
  assert.match(svg, /Month · 4\.28 m³/);
  assert.match(HC.meter({ reading: props.reading, showToday: true }), /Today · –/, 'missing today never uses the register');
});
