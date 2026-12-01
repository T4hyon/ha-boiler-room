'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
globalThis.HTMLElement = class {};
globalThis.customElements = { get: () => true };
require('../src/components.js');
require('../src/panel-core.js');
require('../src/designer-model.js');
const { HC, HPDesigner: D, HeatingPanelLib: Lib } = globalThis;
const demo = require('../src/demo-project.json');

// Axes across a port's direction (0 = x, 1 = y); an undirected junction uses both.
const across = (dir) => (dir === 'up' || dir === 'down' ? [0] : dir === 'left' || dir === 'right' ? [1] : [0, 1]);
const PARTS = [...new Set([...Lib.TYPES, ...D.PALETTE])];

function assertAligned(ed, id) {
  const ports = ed.portsOf(ed.component(id));
  for (const { ref, point, dir } of ports) {
    for (const i of across(dir)) assert.ok(point[i] % ed.grid === 0, `${ref} at ${point} misses the ${ed.grid}-unit grid across ${dir}`);
  }
  return ports;
}

test('placement, drag, rotation and mirror align every component port across its direction on each grid size', () => {
  for (const grid of [5, 10, 20]) {
    const ed = new D.Editor(D.blankLayout());
    ed.grid = grid;
    for (const part of PARTS) {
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

test('fitting never moves a port along its own direction, so only uneven same-side spacing gets a join', () => {
  for (const grid of [5, 10, 20]) {
    const ed = new D.Editor(D.blankLayout());
    ed.grid = grid;
    for (const part of PARTS) {
      const c = ed.component(ed.addComponent(part, 315, 283, { center: true }));
      const native = ed.portsOf({ ...c, portAnchors: undefined });
      ed.portsOf(c).forEach((p, k) => [0, 1].filter((i) => !across(p.dir).includes(i))
        .forEach((i) => assert.equal(p.point[i], native[k].point[i], `${p.ref} keeps its position along ${p.dir} on grid ${grid}`)));
    }
  }
  const ed = new D.Editor(D.blankLayout());
  ed.grid = 20;
  for (const part of ['meter', 'hx', 'regulator', 'valve3', 'mixer']) {
    const c = ed.component(ed.addComponent(part, 315, 283, { center: true }));
    assert.equal(c.portAnchors, undefined, `${part} needs no fitted endpoints`);
    assert.equal(HC.portJoins(c, []), '', `${part} draws no join stubs`);
  }
  const hp = ed.component(ed.addComponent('heatpump', 315, 283, { center: true }));
  const native = ed.portsOf({ ...hp, portAnchors: undefined });
  assert.deepEqual(ed.portsOf(hp).filter((p, k) => p.point.join() !== native[k].point.join()).map((p) => p.name), ['return'],
    'only the return, 18 units below the flow, needs a join');
});

test('a full rotation or a second mirror returns a snapped part to where it started', () => {
  for (const grid of [5, 10, 20]) {
    const ed = new D.Editor(D.blankLayout());
    ed.grid = grid;
    for (const part of PARTS) {
      const id = ed.addComponent(part, 315, 283, { center: true });
      const c = ed.component(id);
      ed.applyDrag(ed.dragPlan([id]), 13, 17);
      const at = () => [c.x, c.y, ed.portsOf(c).map((p) => p.point)];
      for (const [can, turn, steps] of [[D.canRotate(c), () => ed.rotate(id), 4], [D.canMirror(c), () => ed.mirror(id), 2]]) {
        if (!can) continue;
        for (let cycle = 0; cycle < 3; cycle++) {
          const start = at();
          for (let i = 0; i < steps; i++) assert.ok(turn());
          assert.deepEqual(at(), start, `${part} ${steps === 4 ? 'rotation' : 'mirror'} cycle ${cycle + 1} on grid ${grid}`);
        }
      }
    }
  }
});

test('snapped group moves, nudges and copies move every part and bend by the lead part\'s step', () => {
  // A legacy meter (outlet at y = 158, off the grid) feeds an aligned pump (inlet at y = 240).
  // The first and last bends lie on those port lines; the two between are placed freely.
  const layout = () => ({ ...D.blankLayout(), components: [
    { id: 'meter', type: 'meter', x: 100, y: 100 },
    { id: 'pump', type: 'pump', x: 400, y: 200 },
  ], pipes: [{ from: 'meter.out', to: 'pump.in', via: [[330, 158], [330, 200], [350, 200], [350, 240]] }] });
  // Both ends plus the four bends: a jog or detour would add points.
  const straight = (pts) => pts.length === 6;
  const apart = (ed, a, b) => [ed.component(b).x - ed.component(a).x, ed.component(b).y - ed.component(a).y];

  let ed = new D.Editor(layout());
  assert.deepEqual(ed.route(0), [[290, 158], [330, 158], [330, 200], [350, 200], [350, 240], [400, 240]]);
  ed.beginGesture();
  assert.deepEqual(ed.applyDrag(ed.dragPlan(['meter', 'pump']), 33, 27), [30, 32], 'the grabbed legacy meter fits the grid and sets the step');
  ed.endGesture();
  assertAligned(ed, 'meter');
  assert.deepEqual(apart(ed, 'meter', 'pump'), [300, 100], 'the pump keeps its place relative to the meter');
  assert.deepEqual(ed.pipes[0].via, [[360, 190], [360, 232], [380, 232], [380, 272]]);
  assert.deepEqual(ed.route(0), [[320, 190], [360, 190], [360, 232], [380, 232], [380, 272], [430, 272]]);

  ed = new D.Editor(layout());
  ed.moveBy(['meter', 'pump'], 10, 0, { snap: true });
  assert.deepEqual(apart(ed, 'meter', 'pump'), [300, 100]);
  assert.deepEqual(ed.route(0), [[300, 160], [340, 160], [340, 202], [360, 202], [360, 242], [410, 242]], 'arrow-key nudge');

  ed = new D.Editor(layout());
  const [meter, pump] = ed.duplicate(['meter', 'pump']);
  assert.deepEqual(apart(ed, meter, pump), [300, 100]);
  const copy = ed.pipes.find((p) => p.from === `${meter}.out` && p.to === `${pump}.in`);
  assert.deepEqual(copy.via, [[350, 180], [350, 222], [370, 222], [370, 262]]);
  assert.ok(straight(ed.route(ed.pipes.indexOf(copy))), 'the copy has no detour');

  ed = new D.Editor(layout());
  ed.grid = 20;
  const pasted = ed.paste(ed.copy(['meter', 'pump']));
  assert.deepEqual(apart(ed, ...pasted), [300, 100], 'a fresh paste at grid 20 keeps the copies together');
  assert.deepEqual(ed.pipes[1].via, [[370, 200], [370, 242], [390, 242], [390, 282]]);
  assert.ok(straight(ed.route(1)));
});

test('snapped moves keep straight runs between off-grid parts straight, also after a grid change', () => {
  const run = (components, grid, dx, dy) => {
    const ed = new D.Editor({ ...D.blankLayout(), components, pipes: [{ from: `${components[0].id}.out`, to: `${components[1].id}.in` }] });
    ed.grid = grid;
    ed.moveBy(components.map((c) => c.id), dx, dy, { snap: true });
    return ed.route(0);
  };
  // A legacy pump and meter joined at y = 164.
  assert.deepEqual(run([{ id: 'pump', type: 'pump', x: 0, y: 124 }, { id: 'meter', type: 'meter', x: 300, y: 106 }], 10, 50, 0), [[130, 160], [350, 160]]);
  // Drawn at grid 10 (joined at y = 150), moved at grid 20.
  assert.deepEqual(run([{ id: 'valve', type: 'valve2', x: 0, y: 100 }, { id: 'pump', type: 'pump', x: 300, y: 110 }], 20, 40, 0), [[120, 160], [340, 160]]);

  const ed = new D.Editor({ ...D.blankLayout(), components: [
    { id: 'tee', type: 'junction', x: 200, y: 585 },
    { id: 'fws', type: 'hx', x: 400, y: 470, props: { mirror: true } },
  ], pipes: [{ from: 'tee.port', to: 'fws.secondaryIn' }] });
  assert.deepEqual(ed.route(0), [[200, 585], [400, 585]]);
  ed.applyDrag(ed.dragPlan(['tee', 'fws']), 0, 0);
  assert.deepEqual(ed.route(0), [[200, 590], [400, 590]], 'the tee and the hx inlet keep their shared line');
});

test('moving the whole demo drawing with Snap on, twice, adds no bend to any pipe', () => {
  for (const grid of [10, 20]) {
    const ed = new D.Editor(JSON.parse(JSON.stringify(demo)), { tab: 'heating' });
    ed.grid = grid;
    const points = () => ed.pipes.map((p, i) => [`${p.from} -> ${p.to}`, ed.route(i)?.length]);
    const before = points();
    const ids = ed.components.map((c) => c.id);
    for (const [dx, dy] of [[2 * grid, grid], [-grid, 3 * grid]]) {
      ed.moveBy(ids, dx, dy, { snap: true });
      points().forEach(([name, n], i) => assert.ok(n <= before[i][1], `${name} gains a bend at grid ${grid}`));
    }
  }
});

test('snapped drags and copies of the demo Solar station keep its parts inside the housing', () => {
  const members = ['mag_solar', 'pump_solar'];
  // A moved frame may also cover a neighbour; what matters is that no member is left out.
  const holds = (ed, house, ids) => {
    const inside = ed.contents(ed.component(house)).map((c) => c.id);
    return ids.every((id) => inside.includes(id));
  };
  for (const grid of [10, 20]) {
    let ed = new D.Editor(JSON.parse(JSON.stringify(demo)), { tab: 'heating' });
    ed.grid = grid;
    assert.ok(holds(ed, 'house_solar', members));
    for (const [dx, dy] of [[13, 17], [grid, 0], [-27, 33]]) {
      ed.beginGesture();
      ed.applyDrag(ed.dragPlan(['house_solar']), dx, dy);
      ed.endGesture();
      assert.ok(holds(ed, 'house_solar', members), `drag by ${dx}, ${dy} on grid ${grid}`);
    }
    ed.moveBy(['house_solar'], 0, grid, { snap: true });
    assert.ok(holds(ed, 'house_solar', members), `nudge on grid ${grid}`);

    ed = new D.Editor(JSON.parse(JSON.stringify(demo)), { tab: 'heating' });
    ed.grid = grid;
    const [house, ...copies] = ed.duplicate(['house_solar', ...members]);
    assert.ok(holds(ed, house, copies), `the copies start inside ${house} on grid ${grid}`);
    for (let i = 0; i < 2; i++) {
      ed.moveBy([house], 3 * grid, grid, { snap: true });
      assert.ok(holds(ed, house, copies), `the copied station moves whole on grid ${grid}`);
    }
  }
});

test('a group led by a part with uneven port spacing keeps its straight runs on drag and duplicate', () => {
  for (const grid of [10, 20]) {
    for (const lead of ['buffer', 'boiler', 'radiator']) {
      const ed = new D.Editor(JSON.parse(JSON.stringify(demo)), { tab: 'heating' });
      ed.grid = grid;
      const before = ed.pipes.map((_, i) => ed.route(i)?.length);
      const anchors = ed.components.map((c) => c.portAnchors);
      ed.beginGesture();
      ed.applyDrag(ed.dragPlan([lead, ...ed.components.map((c) => c.id)]), grid + 3, -4);
      ed.endGesture();
      ed.pipes.forEach((p, i) => assert.ok(ed.route(i)?.length <= before[i], `${p.from} -> ${p.to} gains a bend when ${lead} leads on grid ${grid}`));
      assert.deepEqual(ed.components.map((c) => c.portAnchors), anchors, 'no part re-fits its endpoints');
    }
    const ed = new D.Editor(JSON.parse(JSON.stringify(demo)), { tab: 'heating' });
    ed.grid = grid;
    const original = ed.pipes.findIndex((p) => p.from === 'buffer.right@0.72' && p.to === 'boiler.return');
    assert.equal(ed.route(original).length, 2);
    const [buffer, boiler] = ed.duplicate(['buffer', 'boiler']);
    const copy = ed.pipes.findIndex((p) => p.from === `${buffer}.right@0.72` && p.to === `${boiler}.return`);
    assert.equal(ed.route(copy).length, 2, `the copied run stays straight on grid ${grid}`);
  }
});

test('a tight housing keeps its parts through snapped drags, nudges, copies and a change of grid', () => {
  const holds = (ed, house, id) => ed.contents(ed.component(house)).some((c) => c.id === id);
  const apart = (ed, a, b) => [ed.component(b).x - ed.component(a).x, ed.component(b).y - ed.component(a).y];
  // The pump's top sits one unit inside the frame (y 103).
  const layout = () => ({ ...D.blankLayout(), components: [
    { id: 'house', type: 'housing', x: 100, y: 87, props: { w: 120, h: 100 } },
    { id: 'pump', type: 'pump', x: 110, y: 104 },
  ] });
  for (const grid of [10, 20]) {
    let ed = new D.Editor(layout());
    ed.grid = grid;
    ed.moveBy(['house'], 0, grid, { snap: true });
    assert.deepEqual(apart(ed, 'house', 'pump'), [10, 17], `nudge on grid ${grid}`);
    assert.ok(holds(ed, 'house', 'pump'));
    ed.beginGesture();
    ed.applyDrag(ed.dragPlan(['house']), 13, -27);
    ed.endGesture();
    assert.deepEqual(apart(ed, 'house', 'pump'), [10, 17], `drag on grid ${grid}`);
    assert.ok(holds(ed, 'house', 'pump'));

    ed = new D.Editor(layout());
    ed.grid = grid;
    const [house, pump] = ed.duplicate(['house', 'pump']);
    assert.deepEqual(apart(ed, house, pump), [10, 17], `duplicate on grid ${grid}`);
    assert.ok(holds(ed, house, pump));
  }

  // Drawn at grid 10, then moved at grid 20: first by the housing, then grabbed by the pump.
  const ed = new D.Editor({ ...D.blankLayout(), components: [
    { id: 'house', type: 'housing', x: 100, y: 90, props: { w: 120, h: 90 } },
    { id: 'pump', type: 'pump', x: 110, y: 110 },
  ] });
  ed.grid = 20;
  ed.applyDrag(ed.dragPlan(['house']), 20, 20);
  assert.deepEqual(['house', 'pump'].map((id) => [ed.component(id).x, ed.component(id).y]), [[120, 120], [130, 140]]);
  assert.deepEqual(ed.applyDrag(ed.dragPlan(['pump', 'house']), 7, 3), [10, 0], 'the grabbed pump fits the grid');
  assertAligned(ed, 'pump');
  assert.deepEqual(apart(ed, 'house', 'pump'), [10, 20]);
  assert.ok(holds(ed, 'house', 'pump'));
});

test('a snapped drag puts parts without ports, and axes no port crosses, on the grid', () => {
  const dragged = ['badge', 'gauge', 'tile', 'housing', 'pump', 'vessel'].map((type) => {
    const ed = new D.Editor({ ...D.blankLayout(), components: [{ id: type, type, x: 103, y: 57 }] });
    ed.applyDrag(ed.dragPlan([type]), 20, 20);
    return [type, ed.component(type).x, ed.component(type).y];
  });
  assert.deepEqual(dragged, [
    ['badge', 120, 80], ['gauge', 120, 80], ['tile', 120, 80], ['housing', 120, 80], ['pump', 120, 80],
    ['vessel', 128, 80], // its downward port lands on the grid line x = 170
  ]);
});

test('Align to grid lines up a legacy drawing in one undo step and keeps straight runs straight', () => {
  const original = { ...D.blankLayout(), components: [
    { id: 'mains', type: 'watersource', x: 20, y: 80 },
    { id: 'valve', type: 'valve2', x: 230, y: 90 },
    { id: 'meter', type: 'meter', x: 390, y: 81 },
    { id: 'boiler', type: 'boiler', x: 603, y: 207, props: { side: 'left' } },
    { id: 'tee', type: 'junction', x: 503, y: 363 },
    { id: 'gauge', type: 'gauge', x: 33, y: 407 },
  ], pipes: [
    { from: 'mains.out', to: 'valve.in', kind: 'water' },
    { from: 'valve.out', to: 'meter.in', kind: 'water', via: [[350, 141], [350, 139]] },
    { from: 'tee.port', to: 'boiler.return' },
  ] };
  const ed = new D.Editor(JSON.parse(JSON.stringify(original)));
  ed.grid = 10;
  assert.deepEqual(ed.route(2), [[503, 363], [603, 363]]);
  ed.alignAll();
  ed.components.forEach((c) => assertAligned(ed, c.id));
  assert.deepEqual([ed.component('gauge').x, ed.component('gauge').y], [30, 410]);
  assert.deepEqual(ed.route(0), [[174, 140], [230, 140]]);
  assert.deepEqual(ed.pipes[1].via, [[350, 140], [350, 140]], 'bends land on the grid with their ports');
  assert.deepEqual(ed.route(1), [[310, 140], [390, 140]]);
  assert.deepEqual(ed.route(2), [[500, 360], [600, 360]], 'the tee stays in line with the fitted boiler return');
  assert.ok(ed.undo());
  assert.deepEqual(ed.layout(), original, 'undo restores the drawing exactly');
});

test('the shipped demo is already aligned to the default grid', () => {
  for (const tab of demo.tabs.map((t) => t.id)) {
    const ed = new D.Editor(JSON.parse(JSON.stringify(demo)), { tab });
    ed.components.forEach((c) => assertAligned(ed, c.id));
    const before = ed.layout();
    ed.alignAll();
    assert.deepEqual(ed.layout(), before, `${tab} needs no realignment`);
  }
});

test('with Snap off, stepping X in the properties moves only X and keeps the endpoints', () => {
  const ed = new D.Editor({ ...D.blankLayout(), components: [
    { id: 'pump', type: 'pump', x: 100, y: 123 },
    { id: 'hp', type: 'heatpump', x: 100, y: 300 },
  ] });
  ed.grid = 1;
  ed.stepField('pump', 'x', 1, { grid: 10 });
  ed.stepField('hp', 'x', 1, { grid: 10 });
  assert.deepEqual(ed.components.map(({ x, y, portAnchors }) => [x, y, portAnchors]), [[110, 123, undefined], [110, 300, undefined]]);
});

test('snapped drags of single parts line up the screenshot runs, also from another row', () => {
  const original = {
    ...D.blankLayout(), components: [
      { id: 'mains', type: 'watersource', x: 20, y: 80 },
      { id: 'valve', type: 'valve2', x: 230, y: 130 },
      { id: 'meter', type: 'meter', x: 390, y: 80 },
      { id: 'well', type: 'watersource', x: 80, y: 300, props: { kind: 'well' } },
      { id: 'wellmeter', type: 'meter', x: 390, y: 300 },
    ], pipes: [
      { from: 'mains.out', to: 'valve.in', kind: 'water' },
      { from: 'valve.out', to: 'meter.in', kind: 'water' },
      { from: 'well.out', to: 'wellmeter.in', kind: 'water' },
    ],
  };
  const ed = new D.Editor(original);
  assert.deepEqual(ed.layout(), original, 'loading a drawing does not adjust existing geometry');
  assert.ok(ed.pipes.every((_, i) => ed.route(i).length > 2), 'native offsets reproduce all three jogs');
  // The valve and the well meter start a row lower and are dragged up; the rest only nudge in place.
  for (const [id, dx, dy] of [['mains', 3, -2], ['valve', 1, -38], ['meter', -4, 4], ['well', 2, 2], ['wellmeter', -1, -43]]) {
    ed.beginGesture();
    ed.applyDrag(ed.dragPlan([id]), dx, dy);
    ed.endGesture();
    assertAligned(ed, id);
  }
  const routes = [[[174, 140], [230, 140]], [[310, 140], [390, 140]], [[234, 320], [390, 320]]];
  assert.deepEqual(ed.pipes.map((_, i) => ed.route(i)), routes);
  assert.deepEqual(Lib.prepareDrawing(JSON.parse(ed.exportText())).pipes.map((p) => p.pts), routes);
  for (let i = 0; i < 5; i++) assert.ok(ed.undo());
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
  ed.moveBy(['tank'], 22, 38, { snap: true });
  ed.moveBy(['tee'], 22, 38, { snap: true });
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

test('a legacy tank fits close nozzles without merging them, and its copies keep those endpoints', () => {
  const ed = new D.Editor({ ...D.blankLayout(), components: [
    { id: 'tank', type: 'tank', x: 343, y: 207, props: { ports: { fill: { side: 'left', at: 0.334 } } } },
    { id: 'tee', type: 'junction', x: 143, y: 306 },
  ], pipes: [{ from: 'tee.port', to: 'tank.left@0.33' }] });
  ed.grid = 20;
  ed.moveBy(['tank'], 0, 0, { snap: true });
  const [named, inline] = assertAligned(ed, 'tank');
  assert.notDeepEqual(named.point, inline.point);
  assert.deepEqual(ed.resolveRef('tank.left@.330').point, inline.point, 'alias resolves to the same fitted endpoint');
  const anchors = ed.component('tank').portAnchors;
  const [copy] = ed.duplicate(['tank', 'tee']);
  assertAligned(ed, copy);
  assert.deepEqual(ed.component(copy).portAnchors, anchors, 'the copy keeps the fitted endpoints');
  assert.equal(ed.component('tank').portAnchors, anchors, 'the original is untouched');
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
