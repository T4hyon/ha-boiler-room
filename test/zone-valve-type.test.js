const assert = require('node:assert/strict');
const test = require('node:test');

globalThis.HTMLElement = class {};
globalThis.customElements = { get: () => undefined, define: () => {} };
require('../src/components.js');
require('../src/panel-core.js');
require('../src/designer-model.js');
const { HC, HPDesigner: D } = globalThis;

const layout = (props, extra = {}) => ({
  version: 1, width: 600, height: 400,
  components: [
    { id: 'a', type: 'junction', x: 40, y: 200 },
    { id: 'zv', type: 'valve2', x: 200, y: 160, props, ...extra },
    { id: 'b', type: 'junction', x: 480, y: 200 },
  ],
  pipes: [{ from: 'a.port', to: 'zv.in', t: 50 }, { from: 'zv.out', to: 'b.port', t: 50 }],
});
const ends = (ed) => ['in', 'out'].map((n) => HC.resolvePort(ed.component('zv'), n));

test('the zone valve lists zone/shut-off as its default type and the valve family', () => {
  const ed = new D.Editor(layout({ open: '$zv' }));
  const f = D.valveTypeField(ed.component('zv'));
  const opts = D.enumOptions(f.opts, f.value, f.def, f.labels);
  assert.deepEqual(opts.map((o) => o.label), ['Zone/shut-off valve (default)', 'ball', 'globe/plug', 'diaphragm', 'control']);
  assert.equal(opts[0].selected, true);
  assert.ok(D.SCHEMA.valve2.some(([k, kind]) => k === 'type' && kind === 'valveType'));
  assert.equal(D.valveTypeField({ type: 'pump', props: {} }), null);
});

test('choosing a valve family converts the zone valve and keeps id, binding, pose and pipes', () => {
  for (const dir of [undefined, 'right', 'down', 'left', 'up']) {
    for (const motor of [undefined, false]) {
      const props = { open: '$zv', color: '#123456', ...(dir ? { dir } : {}), ...(motor === false ? { motor } : {}) };
      const ed = new D.Editor(layout(props));
      const before = ends(ed), pipes = JSON.stringify(ed.pipes), slots = [...ed.slotNames()];
      assert.equal(ed.setValveType('zv', 'globe'), true);
      const c = ed.component('zv');
      assert.equal(c.type, 'valve');
      assert.equal(c.props.type, 'globe');
      assert.equal(c.props.position, '$zv');
      assert.equal(c.props.color, '#123456');
      assert.equal(c.props.dir, dir);
      assert.equal(c.props.actuator, motor === false ? 'manual' : 'motor');
      assert.equal('open' in c.props || 'motor' in c.props, false);
      assert.deepEqual(ends(ed), before, `ports stay put (dir ${dir})`);
      assert.equal(JSON.stringify(ed.pipes), pipes);
      assert.deepEqual([...ed.slotNames()], slots);
      if (dir === 'left') assert.equal(c.y, 140, 'a left valve mirrors, so its origin moves to keep the ports');
      else assert.deepEqual([c.x, c.y], [200, 160]);
      // Back to zone/shut-off: the original props return.
      assert.equal(ed.setValveType('zv', 'zone'), true);
      assert.equal(ed.component('zv').type, 'valve2');
      assert.deepEqual(ed.component('zv').props, props);
      assert.deepEqual([ed.component('zv').x, ed.component('zv').y], [200, 160]);
    }
  }
});

test('the motor stays on the same side through both conversions', () => {
  for (const dir of ['right', 'down', 'left', 'up']) {
    for (const alt of [false, true]) {
      const sides = HC.motorSides('valve2', { dir });
      const props = { open: '$zv', dir, ...(alt ? { motorSide: sides[1] } : {}) };
      const ed = new D.Editor(layout(props));
      ed.setValveType('zv', 'ball');
      const v = ed.component('zv').props;
      const shown = HC.motorSides('valve', v).includes(v.motorSide) ? v.motorSide : HC.motorSides('valve', v)[0];
      assert.equal(shown, sides[alt ? 1 : 0], `dir ${dir}, alternate ${alt}`);
      ed.setValveType('zv', 'zone');
      assert.deepEqual(ed.component('zv').props, props);
    }
  }
});

test('conversion is one undo step; redo repeats it', () => {
  const ed = new D.Editor(layout({ open: '$zv', dir: 'left' }));
  const start = ed.exportText();
  ed.setValveType('zv', 'control');
  const converted = ed.exportText();
  assert.equal(ed.undo(), true);
  assert.equal(ed.exportText(), start);
  assert.equal(ed.redo(), true);
  assert.equal(ed.exportText(), converted);
});

test('picking zone on the zone valve, or the same type, changes nothing', () => {
  const ed = new D.Editor(layout({ open: '$zv' }));
  const start = ed.exportText();
  assert.equal(ed.setValveType('zv', undefined), true);
  assert.equal(ed.setValveType('zv', 'zone'), true);
  assert.equal(ed.exportText(), start);
  assert.equal(ed.undoStack.length, 0);
  assert.equal(ed.setValveType('zv', 'gate'), false);
  assert.equal(ed.exportText(), start);
});

test('a valve offers zone/shut-off only when the zone valve can show it', () => {
  const ed = new D.Editor(D.blankLayout());
  const id = ed.addComponent('valve:diaphragm', 100, 100);
  const field = () => D.valveTypeField(ed.component(id));
  assert.deepEqual(field().opts, ['ball', 'globe', 'diaphragm', 'control', 'zone']);
  assert.equal(field().value, 'diaphragm');
  ed.setValveType(id, 'globe');
  assert.equal(ed.component(id).type, 'valve');
  assert.equal(ed.component(id).props.type, 'globe');
  ed.setValveType(id, undefined);
  assert.equal(ed.component(id).props.type, undefined, 'the default (ball) clears the prop as before');
  ed.setProp(id, 'actuator', 'diaphragm');
  assert.deepEqual(field().opts, ['ball', 'globe', 'diaphragm', 'control']);
  const before = ed.exportText();
  assert.equal(ed.setValveType(id, 'zone'), false);
  assert.equal(ed.exportText(), before);
  ed.setProp(id, 'actuator', 'manual');
  assert.equal(ed.setValveType(id, 'zone'), true);
  assert.deepEqual(ed.component(id).props, { open: `$${id}`, motor: false });
});

test('fitted pipe ends stay where they were after a conversion on the grid', () => {
  // A left zone valve's native ports sit at y + 30; these were fitted 10 lower.
  const anchors = { 'right:80,30': [80, 40], 'left:0,30': [0, 40] };
  const ed = new D.Editor(layout({ open: '$zv', dir: 'left' }, { portAnchors: anchors }));
  const before = ends(ed);
  assert.deepEqual(before.map((p) => p.point), [[280, 200], [200, 200]]);
  ed.setValveType('zv', 'ball');
  assert.deepEqual(ends(ed), before);
  assert.deepEqual(ed.component('zv').portAnchors, { 'right:80,50': [80, 60], 'left:0,50': [0, 60] });
  ed.setValveType('zv', 'zone');
  assert.deepEqual(ends(ed), before);
  assert.deepEqual(ed.component('zv').portAnchors, anchors);
});

test('existing zone valves are unchanged until edited', () => {
  const src = layout({ open: '$zv', dir: 'left', motorSide: 'top' });
  const ed = new D.Editor(JSON.parse(JSON.stringify(src)));
  assert.deepEqual(JSON.parse(ed.exportText()).components, src.components);
});
