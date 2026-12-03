'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
globalThis.HTMLElement = class {};
globalThis.customElements = { get: () => true };
require('../src/components.js');
require('../src/panel-core.js');
require('../src/designer-model.js');
const { HC, HPDesigner: D, HeatingPanelLib: Lib } = globalThis;

test('scaled symbol bounds and native ports use the same factor after rotation', () => {
  const pump = { id: 'a', type: 'pump', x: 25, y: 30, props: { dir: 'down' } };
  assert.deepEqual(D.bbox(pump), { x: 25, y: 30, w: 98, h: 80 });
  assert.deepEqual(HC.resolvePort(pump, 'out'), { point: [65, 110], dir: 'down' });
  const small = { ...pump, scale: 50 };
  assert.deepEqual(D.bbox(small), { x: 25, y: 30, w: 49, h: 40 });
  assert.deepEqual(HC.resolvePort(small, 'out'), { point: [45, 70], dir: 'down' });
  const large = { ...pump, scale: 200 };
  assert.deepEqual(D.bbox(large), { x: 25, y: 30, w: 196, h: 160 });
  assert.deepEqual(HC.resolvePort(large, 'out'), { point: [105, 190], dir: 'down' });
});

test('placed artwork, labels and chips scale uniformly through the symbol viewport', () => {
  const m = HC.pump({ on: true, speed: 0.6 });
  const native = HC.place(m, 5, 6);
  assert.match(native, /<svg x="5" y="6" width="80" height="86" overflow="visible" /);
  for (const [scale, size] of [[0.5, 'width="40" height="43"'], [2, 'width="160" height="172"']]) {
    assert.equal(HC.place(m, 5, 6, scale), native.replace('width="80" height="86"', size));
  }
});

test('scaling a connected part refits its ports and routes, persists, and undoes as one edit', () => {
  const layout = { ...D.blankLayout(), components: [
    { id: 'hx', type: 'hx', x: 100, y: 105 },
    { id: 'pump', type: 'pump', x: 400, y: 100 },
  ], pipes: [{ from: 'hx.secondaryOut', to: 'pump.in' }, { pts: [[0, 0], [20, 0]] }] };
  const ed = new D.Editor(layout);
  assert.deepEqual(ed.route(0), [[230, 140], [400, 140]]);
  ed.setScale('hx', 85);
  const saved = ed.layout(), hx = ed.component('hx');
  assert.equal(saved.version, 1);
  assert.equal(hx.scale, 85);
  assert.ok(hx.portAnchors, '85% port spacing needs fitted endpoints on a 10-unit grid');
  assert.equal(HC.resolvePort(hx, 'primaryOut').point[1] - HC.resolvePort(hx, 'primaryIn').point[1], 70);
  assert.deepEqual(ed.route(0), [[210.5, 140], [400, 140]]);
  assert.deepEqual(ed.route(1), layout.pipes[1].pts, 'absolute legacy pipes do not move');
  assert.deepEqual(new D.Editor(JSON.parse(ed.exportText())).route(0), ed.route(0));
  assert.deepEqual(Lib.prepareLayout(saved).pipes[0].pts, ed.route(0));
  assert.ok(ed.undo());
  assert.deepEqual(ed.layout(), layout);
  assert.ok(ed.redo());
  assert.deepEqual(ed.layout(), saved);
  ed.setScale('hx', 100);
  assert.equal(ed.component('hx').scale, undefined);
  assert.equal(ed.component('hx').portAnchors, undefined);
  assert.deepEqual(ed.route(0), [[230, 140], [400, 140]]);
});

test('scale fitting works across grid sizes, custom percentages, moves and orientation changes', () => {
  const aligned = (ed, id) => {
    for (const { ref, dir, point } of ed.portsOf(ed.component(id))) {
      const axis = dir === 'left' || dir === 'right' ? 1 : 0;
      assert.equal(Math.abs(point[axis] % ed.grid), 0, `${ref} at ${point} misses grid ${ed.grid}`);
    }
  };
  for (const grid of [5, 10, 20]) {
    const ed = new D.Editor(D.blankLayout());
    ed.grid = grid;
    for (const type of ['pump', 'hx', 'heatpump', 'valve3', 'meter', 'vessel']) {
      const id = ed.addComponent(type, 315, 283);
      for (const scale of [50, 67, 125, 200]) {
        ed.setScale(id, scale);
        aligned(ed, id);
        if (D.canRotate(ed.component(id))) ed.rotate(id);
        if (D.canMirror(ed.component(id))) ed.mirror(id);
        aligned(ed, id);
        ed.applyDrag(ed.dragPlan([id]), 13, 17);
        aligned(ed, id);
      }
    }
  }
});

test('free placement keeps the origin and uses scaled native ports; sized parts and invalid values are ignored', () => {
  const ed = new D.Editor(D.blankLayout());
  const id = ed.addComponent('heatpump', 30, 40);
  const hp = ed.component(id), origin = [hp.x, hp.y];
  assert.ok(hp.portAnchors);
  ed.grid = 1;
  ed.setScale(id, 50);
  assert.deepEqual([hp.x, hp.y], origin);
  assert.equal(hp.portAnchors, undefined);
  assert.deepEqual(HC.resolvePort(hp, 'flow').point, [hp.x, hp.y + 67]);
  for (const scale of ['150', null, 0, 49, 201, NaN, Infinity, { $: 'scale' }]) {
    ed.setScale(id, scale);
    assert.equal(hp.scale, 50);
    assert.deepEqual(HC.resolvePort({ ...hp, scale }, 'flow').point, [hp.x, hp.y + 134]);
  }
  for (const type of ['tank', 'housing', 'gate', 'tile', 'text', 'badge', 'junction']) {
    const c = ed.component(ed.addComponent(type, 10, 20));
    ed.setScale(c.id, 200);
    assert.equal(c.scale, undefined);
    assert.deepEqual(D.bbox({ ...c, scale: 200 }), D.bbox(c));
    assert.deepEqual(ed.portsOf({ ...c, scale: 200 }), ed.portsOf(c));
  }
});

test('a scale that cannot apply is a layout warning and the symbol stays at 100%', () => {
  const components = [
    { id: 'ok', type: 'pump', x: 0, y: 0, scale: 150 },
    { id: 'plain', type: 'pump', x: 0, y: 100, scale: 100 },
    { id: 'factor', type: 'pump', x: 100, y: 0, scale: 1.5 },
    { id: 'big', type: 'pump', x: 100, y: 100, scale: 250 },
    { id: 'text', type: 'pump', x: 200, y: 0, scale: '150' },
    { id: 'buffer', type: 'tank', x: 300, y: 0, scale: 150 },
  ];
  const layout = { version: 1, width: 600, height: 400, components, pipes: [] };
  const { fatal, errors, warnings } = Lib.prepareLayout(layout);
  assert.equal(fatal, false);
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings.filter((w) => w.startsWith('components[')), [
    'components[2] "factor": "scale" must be a percentage from 50 to 200; it is drawn at 100%.',
    'components[3] "big": "scale" must be a percentage from 50 to 200; it is drawn at 100%.',
    'components[4] "text": "scale" must be a percentage from 50 to 200; it is drawn at 100%.',
    'components[5] "buffer": type "tank" cannot be scaled; it is drawn at 100%.',
  ]);
  for (const c of components.slice(2)) {
    assert.deepEqual(D.bbox(c), D.bbox({ ...c, scale: undefined }), `${c.id} keeps its native size`);
  }
  const ed = new D.Editor(layout);
  assert.deepEqual(ed.validate().filter((m) => m.text.includes('scale')).map((m) => [m.level, m.target]),
    [['warning', 'c:factor'], ['warning', 'c:big'], ['warning', 'c:text'], ['warning', 'c:buffer']]);
});
