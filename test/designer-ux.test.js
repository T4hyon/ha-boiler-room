const assert = require('node:assert/strict');
const test = require('node:test');

// Palette sections, grid stepping of positions and tank sensor positions (designer model, no DOM).
globalThis.HTMLElement = class {};
globalThis.customElements = { get: () => true };
require('../src/components.js');
require('../src/panel-core.js');
require('../src/designer-model.js');
const D = globalThis.HPDesigner;
const { Editor, blankLayout, stepValue, gridStep, positionSpec, sensorHandles, filterPalette } = D;
const HC = globalThis.HC, Lib = globalThis.HeatingPanelLib;
const demo = require('../src/demo-project.json');
// The demo's schematic is its "heating" tab; the editor opens the home tab unless told otherwise.
const heating = demo.drawings.heating;
const clone = (v) => JSON.parse(JSON.stringify(v));
const onGrid = (v, g = 10) => Math.abs(v / g - Math.round(v / g)) < 1e-6;
const near = (a, b) => Math.abs(a - b) < 1e-6;
// Off-grid fractions are rounded to the precision (3 places): within half a unit of the last place.
const nearRounded = (a, b, span, precision = 3) => Math.abs(a - b) <= span * 10 ** -precision / 2 + 1e-9;
const places = (f) => (String(f).split('.')[1] || '').length;

test('palette sections: energy supplies, water, piping and misc', () => {
  assert.deepEqual(D.PALETTE_GROUPS.map((g) => [g.id, g.title, g.types]), [
    ['energy', 'Energy supplies', ['boiler', 'boiler:pellet', 'boiler:wood gasification', 'heatpump', 'collector', 'pv', 'regulator', 'tank', 'vessel', 'hx', 'radiator', 'tap']],
    ['water', 'Water', ['watersource:mains', 'watersource:well', 'watersource:cistern', 'filter', 'pressurereducer', 'meter', 'checkvalve', 'drain',
      'consumer:toilet', 'consumer:dishwasher', 'consumer:washer', 'consumer:shower', 'consumer:bathtub', 'consumer:basin', 'consumer:garden']],
    ['piping', 'Piping', ['junction', 'pump', 'valve3', 'mixer', 'valve2', 'valve:ball', 'valve:globe', 'valve:diaphragm', 'valve:control',
      'anglevalve', 'checkvalve', 'gauge']],
    ['misc', 'Misc', ['housing', 'text', 'badge', 'gate', 'tile']],
  ]);
  assert.equal(new Set(D.PALETTE).size, D.PALETTE.length);
  assert.deepEqual([...new Set(D.PALETTE.map((p) => p.split(':')[0]))].sort(), [...Lib.TYPES].sort(), 'every component type is in the palette');
  assert.equal(D.TITLES.boiler, 'Boiler (oil/gas)');
  assert.equal(D.TITLES.tank, 'Storage tank (buffer / DHW)');
  assert.equal(D.TITLES.radiator, 'Radiator / heating circuit');
  const ed = new Editor(blankLayout());
  for (const type of D.PALETTE) assert.ok(ed.addComponent(type, 100, 100), `${type} can be added`);
});

test('a palette click lands inside a short drawing, on the grid', () => {
  const ed = new Editor(clone(demo));
  assert.deepEqual([ed.tabId, ed.cur.width, ed.cur.height], ['home', 1350, 362]);
  const outside = () => ed.validate().filter((i) => /outside the drawing area/.test(i.text)).map((i) => i.text);
  // The middle of a 1500 × 950 window's canvas lies below the 362 units high Home drawing.
  for (const part of ['pump', 'gate', 'tank', 'housing', 'junction']) {
    const id = ed.addComponent(part, 675, 530, { center: true, keepInside: true });
    const c = ed.components.find((x) => x.id === id);
    // A port lines up with the grid across its direction; a junction on both axes.
    const lines = ed.portsOf(c).map(({ point: [x, y], dir }) => (dir === 'up' || dir === 'down' ? [x] : dir ? [y] : [x, y]));
    assert.ok((lines.length ? lines : [[c.x, c.y]]).every((p) => p.every((v) => onGrid(v))), `${part} stays on the grid`);
  }
  assert.deepEqual(outside(), []);
  // A new tab's drawing has the size of the one on screen.
  ed.addTab('Substation');
  assert.deepEqual([ed.cur.width, ed.cur.height], [1350, 362]);
  ed.addComponent('pump', 675, 530, { center: true, keepInside: true });
  assert.deepEqual(outside(), []);
  // A part dropped at a chosen point stays there.
  const id = ed.addComponent('pump', 675, 530, { center: true });
  assert.ok(outside().some((t) => t.includes(`"${id}"`)));
});

test('palette search filters across sections, ignoring case and word order', () => {
  const ids = (q) => filterPalette(q).map((g) => `${g.id}:${g.types.join(',')}`);
  assert.equal(filterPalette('').length, D.PALETTE_GROUPS.length);
  assert.deepEqual(filterPalette('  '), filterPalette(''));
  assert.deepEqual(ids('valve'), ['water:pressurereducer,checkvalve', 'piping:valve3,mixer,valve2,valve:ball,valve:globe,valve:diaphragm,valve:control,anglevalve,checkvalve']);
  assert.deepEqual(ids('groundwater'), ['water:watersource:well']);
  assert.deepEqual(ids('camera volume'), ['water:meter']);
  assert.deepEqual(ids('PUMP'), ['energy:heatpump', 'piping:pump']);
  assert.deepEqual(ids('pump heat'), ['energy:heatpump']);
  assert.deepEqual(ids('dhw'), ['energy:tank,tap']);
  assert.deepEqual(ids('gas'), ['energy:boiler,boiler:wood gasification']);
  assert.deepEqual(ids('tee'), ['piping:junction']);
  assert.deepEqual(ids('misc'), ['misc:housing,text,badge,gate,tile'], 'a section title matches its parts');
  assert.deepEqual(ids('xyz'), []);
});

test('grid steps land on the next grid line; pixel steps move by 1', () => {
  assert.equal(gridStep(100, 1, 10), 110);
  assert.equal(gridStep(100, -1, 10), 90);
  assert.equal(gridStep(103, 1, 10), 110);
  assert.equal(gridStep(103, -1, 10), 100);
  assert.equal(gridStep(99.9999999, 1, 10), 110, 'float noise counts as on the line');
  assert.equal(gridStep(-5, -1, 10), -10);
  assert.equal(gridStep(12, 1, 5), 15);

  const coord = { kind: 'coord' };
  assert.equal(stepValue(95, 1, coord), 100);
  assert.equal(stepValue(95, 1, coord, { grid: 20 }), 100);
  assert.equal(stepValue(100, 1, coord, { grid: 20 }), 120);
  assert.equal(stepValue(95, 1, coord, { pixel: true }), 96);
  assert.equal(stepValue(undefined, 1, { kind: 'coord', def: 40 }), 50, 'unset starts from the default');

  const len = { kind: 'length', def: 15 };
  assert.equal(stepValue(15, 1, len), 20);
  assert.equal(stepValue(15, -1, len), 10);
  assert.equal(stepValue(10, -1, len), 10, 'a length stays at least one grid unit');
  assert.equal(stepValue(5, -1, len), 5, 'and never grows when stepped down');
  assert.equal(stepValue(1, -1, len, { pixel: true }), 1);
  assert.equal(stepValue(-5, 1, len), 10, 'stepping up from below the minimum reaches it');
  assert.equal(stepValue(0, 1, len), 10);
  assert.equal(stepValue(-5, 1, len, { pixel: true }), 1);
  assert.equal(stepValue('$x', 1, len), 20, 'a binding steps from the default');

  const count = { kind: 'count', def: 3, min: 1 };
  assert.equal(stepValue(3, 1, count), 4);
  assert.equal(stepValue(1, -1, count), 1);
  assert.equal(stepValue(undefined, -1, count), 2);
});

test('fraction steps keep the absolute position on the grid and inside the span', () => {
  const spec = { kind: 'frac', origin: 480, span: 240 };
  const abs = (f) => spec.origin + spec.span * f;
  let f = 0.55; // 612: off the grid
  f = stepValue(f, 1, spec);
  assert.ok(near(abs(f), 620), `up to 620, got ${abs(f)}`);
  f = stepValue(f, 1, spec);
  assert.ok(near(abs(f), 630));
  assert.ok(near(abs(stepValue(0.55, -1, spec)), 610));
  assert.ok(near(abs(stepValue(0.55, -1, spec, { grid: 20 })), 600));
  assert.ok(near(abs(stepValue(0.55, 1, spec, { pixel: true })), 613));
  assert.equal(stepValue(1, 1, spec), 1, 'no step past the end');
  assert.equal(stepValue(0, -1, spec), 0, 'no step before the start');
  // A span that starts and ends off the grid keeps to its inner grid lines.
  const off = { kind: 'frac', origin: 105, span: 100 };
  assert.ok(near(off.origin + off.span * stepValue(0, 1, off), 110));
  assert.equal(stepValue(0, -1, off), 0, 'never moves the wrong way');
  assert.ok(near(off.origin + off.span * stepValue(0.93, 1, off), 200));
  assert.equal(stepValue(0.95, 1, off), 0.95, 'already on the last grid line');
  assert.equal(stepValue(0.97, 1, off), 0.97, 'past the last grid line');
  // Fractions are stored as plain decimals that the port syntax accepts.
  assert.ok(/^\d(\.\d{1,12})?$/.test(String(stepValue(0.55, 1, spec))));
});

test('position specs cover tank coils, heater, sensors and sizes, not other props', () => {
  const ed = new Editor(clone(demo), { tab: 'heating' });
  const buffer = ed.component('buffer');
  assert.deepEqual(positionSpec(buffer, 'coils.0.y'), { kind: 'frac', def: 0.6, origin: 190, span: 300 });
  assert.deepEqual(positionSpec(buffer, ['coils', 0, 'turns']), { kind: 'count', def: 3, min: 1 });
  assert.deepEqual(positionSpec(buffer, 'coils.0.pitch'), { kind: 'length', def: 15 });
  assert.equal(positionSpec(buffer, 'coils.5.y'), null);
  assert.deepEqual(positionSpec(buffer, 'sensorPos.mid'), { kind: 'frac', def: 0.5, origin: 190, span: 300 });
  assert.equal(positionSpec(buffer, 'sensorPos.side'), null);
  assert.deepEqual(positionSpec(buffer, 'heater.y'), { kind: 'frac', def: 0.42, origin: 190, span: 300 });
  assert.deepEqual(positionSpec(buffer, 'h'), { kind: 'length', def: 300 });
  assert.equal(positionSpec(buffer, 'label'), null);
  assert.deepEqual(positionSpec({ type: 'housing', props: {} }, 'w'), { kind: 'length', def: 200 });
  assert.equal(positionSpec(ed.component('pump_solar'), 'speed'), null);
  assert.equal(ed.stepProp('pump_solar', 'speed', 1), undefined);
});

test('stepping coil fields moves the coil ports along grid lines; Alt/pixel moves 1 unit', () => {
  const ed = new Editor(clone(demo), { tab: 'heating' });
  const port = (name) => ed.resolveRef(`dhw.${name}`).point[1];
  // dhw: body from y 480, height 240, coil y 0.55 (612), pitch 15, 3 turns; the demo fits its inlet to 610
  assert.ok(near(port('coil1.in'), 610));
  ed.stepProp('dhw', 'coils.0.y', 1);
  assert.ok(near(port('coil1.in'), 620));
  ed.stepProp('dhw', 'coils.0.pitch', 1);
  assert.equal(ed.getProp('dhw', 'coils.0.pitch'), 20);
  assert.ok(near(port('coil1.out'), 680), 'out = in + turns × pitch, on the grid');
  ed.stepProp('dhw', ['coils', 0, 'turns'], -1);
  assert.equal(ed.getProp('dhw', 'coils.0.turns'), 2);
  ed.stepProp('dhw', 'coils.0.y', 1, { pixel: true });
  assert.ok(nearRounded(port('coil1.in'), 621, 240), 'a pixel step lands off the grid, rounded to the precision');
  assert.ok(places(ed.getProp('dhw', 'coils.0.y')) <= 3);
  ed.stepProp('dhw', 'coils.0.y', -1);
  assert.ok(near(port('coil1.in'), 620), 'a grid step from off the grid lands on the nearest line');
  ed.stepProp('dhw', 'coils.0.y', 1, { grid: 20, from: 0.5 });
  assert.ok(near(port('coil1.in'), 620), 'steps from a typed value with the given grid');
  assert.equal(ed.undoStack.length, 5, 'each step that changes a value is one undo step');
  assert.equal(ed.validate().filter((m) => m.level === 'error').length, 0);
});

test('stepping x, y and sizes', () => {
  const ed = new Editor(blankLayout());
  const id = ed.addComponent('housing', 100, 100);
  ed.setField(id, 'x', 103);
  assert.equal(ed.stepField(id, 'x', 1), 110);
  assert.equal(ed.stepField(id, 'y', -1, { pixel: true }), 99);
  assert.equal(ed.stepField(id, 'more', 1), undefined);
  assert.equal(ed.stepProp(id, 'w', 1, { grid: 20 }), 260);
  ed.grid = 1; // snap off for drags; steppers pass the display grid
  assert.equal(ed.stepProp(id, 'h', 1, { grid: 10 }), 170);
});

test('tank heater height and pipe ends on tank sides step on the grid', () => {
  const ed = new Editor(blankLayout());
  const tank = ed.addComponent('tank', 100, 100);
  ed.setField(tank, 'y', 95); // body starts at y 105: off the grid
  ed.setProp(tank, 'heater', { power: '$rod', maxPower: 3000 });
  ed.stepProp(tank, 'heater.y', 1); // default 0.42 -> 231
  assert.ok(near(ed.resolveRef(`${tank}.heater`).point[1], 240));

  const pump = ed.addComponent('pump', 400, 200);
  const i = ed.connect(`${pump}.in`, `${tank}.right@0.33`);
  assert.equal(ed.tankPort(ed.pipes[i].from), null, 'a fixed port is not a tank connection');
  const s = ed.tankPort(ed.pipes[i].to);
  assert.equal(s.side, 'right');
  assert.deepEqual(s.spec, { kind: 'frac', def: 0.33, origin: 105, span: 300 });
  const ref = ed.stepTankPort(s.ref, 1);
  assert.equal(ed.pipes[i].to, ref, 'stepping names the nozzle and keeps the pipe on it');
  assert.ok(near(ed.resolveRef(ref).point[1], 210));
  ed.precision = 4;
  ed.stepTankPort(ref, -1, { pixel: true });
  assert.equal(ed.tankPort(ref).at, 0.3467, 'a 1 px step uses the editor precision');
  assert.ok(nearRounded(ed.resolveRef(ref).point[1], 209, 300, ed.precision));
  assert.equal(ed.editTankPort(ref, { at: 0.512345 }), ref);
  assert.equal(ed.tankPort(ref).at, 0.512345, 'typing a fraction retains it exactly');

  const j = ed.connect(`${pump}.out`, `${tank}.top@0.5`);
  const top = ed.tankPort(ed.pipes[j].to);
  assert.deepEqual([top.spec.origin, top.spec.span], [130, 150], 'top and bottom run along the width');
  ed.stepTankPort(top.ref, 1);
  assert.ok(near(ed.resolveRef(ed.pipes[j].to).point[0], 210));
});

test('sensor handles follow sensorStyle and sensorPos', () => {
  const ed = new Editor(clone(demo), { tab: 'heating' });
  const buffer = ed.component('buffer');
  assert.deepEqual(sensorHandles(buffer).map((s) => [s.key, s.f]), [['top', 0.2], ['mid', 0.5], ['bottom', 0.82]]);
  const top = sensorHandles(buffer)[0];
  assert.ok(near(top.y + top.h / 2, 190 + 300 * 0.2), 'badge centred on the sensor height');
  assert.deepEqual(D.tankSensors(ed.component('dhw')), ['top', 'bottom']);
  ed.setProp('buffer', 'sensorStyle', 'none');
  assert.deepEqual(sensorHandles(ed.component('buffer')), [], 'hidden sensors have no handles');
  ed.setProp('buffer', 'sensorStyle', 'side');
  assert.equal(sensorHandles(ed.component('buffer'))[0].x, 450 + 150 + 3, 'side labels sit right of the body');
  assert.deepEqual(sensorHandles({ id: 'p', type: 'pump', x: 0, y: 0 }), []);
  assert.equal(sensorHandles({ id: 't', type: 'tank', x: 0, y: 0, props: { temps: [1, 2, 3] } }).length, 3, 'legacy temps');
});

test('dragging a sensor stores sensorPos on the grid and survives export and import', () => {
  const ed = new Editor(clone(demo), { tab: 'heating' });
  ed.sel = ['c:buffer'];
  ed.beginGesture();
  ed.dragSensor('buffer', 'top', 251);
  const f = ed.dragSensor('buffer', 'top', 263); // body 190..490
  ed.endGesture();
  assert.ok(near(190 + 300 * f, 260));
  assert.equal(ed.undoStack.length, 1, 'one drag is one undo step');
  assert.deepEqual(Object.keys(ed.getProp('buffer', 'sensorPos')), ['top']);

  const back = new Editor(JSON.parse(ed.exportText()), { tab: 'heating' });
  assert.deepEqual(back.getProp('buffer', 'sensorPos'), { top: f });
  const h = sensorHandles(back.component('buffer'))[0];
  assert.ok(near(h.y + h.h / 2, 260));
  assert.deepEqual(back.validate(), []);
  // The panel passes sensorPos through unchanged, and the tank draws the badge at that height.
  const props = Lib.resolveBinding(back.component('buffer').props, () => null);
  assert.deepEqual(props.sensorPos, { top: f });
  const art = HC.tank(props), y = 10 + 300 * f - 12; // badge rect: body top 10, 24 high
  assert.ok(art.includes(`y="${y}"`), 'badge drawn at the stored height');

  assert.ok(near(190 + 300 * ed.dragSensor('buffer', 'mid', 5000), 490), 'kept inside the body');
  assert.equal(ed.dragSensor('buffer', 'mid', -50), 0);
  const free = ed.dragSensor('buffer', 'mid', 333.3, { snap: false });
  assert.ok(nearRounded(190 + 300 * free, 333.3, 300) && places(free) <= 3, 'snap off = free height, rounded to the precision');
  assert.equal(ed.dragSensor('pump_solar', 'top', 200), null);

  ed.stepProp('buffer', 'sensorPos.bottom', 1); // default 0.82 = 436 -> 440
  assert.ok(near(190 + 300 * ed.getProp('buffer', 'sensorPos.bottom'), 440));
  ed.setSensorFraction('buffer', 'mid', undefined);
  ed.setSensorFraction('buffer', 'top', undefined);
  ed.setSensorFraction('buffer', 'bottom', undefined);
  assert.equal(ed.getProp('buffer', 'sensorPos'), undefined, 'an empty sensorPos is removed');
  while (ed.undo());
  assert.deepEqual(JSON.parse(ed.exportText()), demo);
});

test('tank handles cover the coils, the heating rod and the sensors', () => {
  const ed = new Editor(blankLayout());
  const id = ed.addComponent('tank', 100, 100); // body x 130, y 110, 150 × 300
  ed.setProp(id, 'coils', [{ side: 'left' }, { side: 'right', y: 0.7, turns: 2, pitch: 20 }]);
  ed.setProp(id, 'heater', { power: '$rod', side: 'right' });
  const hs = D.tankHandles(ed.component(id));
  assert.deepEqual(hs.map((h) => [h.kind, h.key, h.side]), [
    ['coil', 'coil1', 'left'], ['coil', 'coil2', 'right'], ['heater', 'heater', 'right'],
    ['sensor', 'top', undefined], ['sensor', 'bottom', undefined],
  ], 'drawn bottom to top: coils, rod, sensors');
  const [c1, c2, rod] = hs;
  assert.deepEqual(c1.path, ['coils', 0, 'y']);
  assert.ok(near(c1.anchor, 110 + 300 * 0.3) && c1.extent === 2 * 15, 'defaults of the first of two coils');
  assert.ok(near(c2.anchor, 320) && c2.extent === 40);
  assert.ok(c2.x + c2.w > 130 + 150 && c2.x < 130 + 150 / 2, 'a right coil reaches over the right edge');
  assert.ok(near(rod.anchor, 110 + 300 * 0.42) && rod.x + rod.w > 280, 'the rod and its flange on the right');
  assert.deepEqual(D.tankHandles({ id: 'p', type: 'pump', x: 0, y: 0 }), []);
  ed.setProp(id, ['coils', 0, 'side'], 'top');
  assert.equal(D.tankHandles(ed.component(id)).filter((h) => h.kind === 'coil').length, 1, 'invalid coils have no handle');
});

test('dragging a coil or the heating rod moves it on the grid and across sides', () => {
  const ed = new Editor(blankLayout());
  const id = ed.addComponent('tank', 100, 100); // body y 110..410
  ed.setProp(id, 'coils', [{ side: 'left', turns: 3, pitch: 20 }]);
  ed.setProp(id, 'heater', { power: '$rod' });
  const port = (name) => ed.resolveRef(`${id}.${name}`).point;
  const undo0 = ed.undoStack.length;
  ed.beginGesture();
  ed.dragTankPart(id, 'coil1', 200);
  const r = ed.dragTankPart(id, 'coil1', 233);
  ed.endGesture();
  assert.equal(ed.undoStack.length, undo0 + 1, 'one drag is one undo step');
  assert.deepEqual(r, { f: Number((120 / 300).toFixed(12)), side: 'left' });
  assert.ok(near(port('coil1.in')[1], 230) && near(port('coil1.out')[1], 290), 'ports on grid lines');
  assert.ok(near(110 + 300 * ed.dragTankPart(id, 'coil1', 5000).f, 410 - 60), 'all turns stay inside the body');
  assert.equal(ed.dragTankPart(id, 'coil1', -100).f, 0);
  // across the centre line: the other side
  const right = ed.dragTankPart(id, 'coil1', 250, { x: 270 });
  assert.equal(right.side, 'right');
  assert.equal(ed.getProp(id, 'coils.0.side'), 'right');
  assert.ok(port('coil1.in')[0] > 200);
  assert.equal(ed.getProp(id, 'coils.0.turns'), 3, 'other coil fields are kept');
  const rod = ed.dragTankPart(id, 'heater', 301, { x: 400 });
  assert.deepEqual(port('heater')[1], 300);
  assert.equal(rod.side, 'right');
  assert.equal(ed.getProp(id, 'heater.power'), '$rod');
  assert.equal(ed.dragTankPart(id, 'heater', 301, { x: 400 }).side, 'right', 'no change, no edit');
  assert.equal(ed.dragTankPart(id, 'coil9', 200), null);
  assert.deepEqual(ed.dragTankPart(id, 'top', 263), { f: 0.5 }, 'sensors go through dragSensor');
  assert.deepEqual(ed.validate().filter((m) => m.level === 'error'), []);
});

test('precision rounds off-grid fractions; grid positions stay exact', () => {
  assert.equal(D.PRECISION, 3);
  assert.equal(D.roundFraction(1 / 3, 3), 0.333);
  assert.equal(D.roundFraction(1 / 3), 0.333333333333);
  assert.equal(D.roundFraction(0.5, 0), 1);
  assert.equal(D.roundFraction(1.5, 2), 1);
  const ed = new Editor(blankLayout());
  const id = ed.addComponent('tank', 100, 100); // body y 110..410, height 300
  ed.setProp(id, 'coils', [{ side: 'left' }]);
  // grid drag: the exact fraction of the grid line
  assert.equal(ed.dragTankPart(id, 'coil1', 211).f, 0.333333333333);
  assert.ok(near(ed.resolveRef(`${id}.coil1.in`).point[1], 210));
  // snap off: rounded to the editor's precision
  ed.precision = 2;
  assert.equal(ed.dragTankPart(id, 'coil1', 211, { snap: false }).f, 0.34);
  ed.precision = 3;
  assert.equal(ed.dragSensor(id, 'top', 211, { snap: false }), 0.337);
  // pixel steps round; repeated steps still move every time
  ed.setProp(id, ['coils', 0, 'y'], 0.333333333333);
  const seen = [];
  for (let k = 0; k < 5; k++) seen.push(ed.stepProp(id, 'coils.0.y', 1, { pixel: true }));
  assert.ok(seen.every((f, k) => places(f) <= 3 && f > (k ? seen[k - 1] : 0.3333)), seen.join());
  ed.precision = 1;
  const a = ed.stepProp(id, 'coils.0.y', 1, { pixel: true }), b = ed.stepProp(id, 'coils.0.y', 1, { pixel: true });
  assert.ok(places(a) <= 1 && b > a, 'a coarse precision skips to the next rounded value');
  // a typed value stays as typed
  ed.setProp(id, ['coils', 0, 'y'], 0.12345);
  assert.equal(ed.getProp(id, 'coils.0.y'), 0.12345);
  // tank side drops: exact on the grid, rounded with snap off (grid 1)
  ed.precision = 3;
  const t = ed.component(id);
  assert.equal(ed.tankSideRef(t, [131, 211]), `${id}.left@0.333333333333`);
  ed.grid = 1;
  assert.equal(ed.tankSideRef(t, [131, 211]), `${id}.left@0.337`);
});

test('a straight up or down drag keeps a coil or the heating rod on its side', () => {
  const ed = new Editor(blankLayout());
  const id = ed.addComponent('tank', 100, 100); // body x 130..280 (centre 205), y 110..410
  ed.setProp(id, 'coils', [{ side: 'left', turns: 2, pitch: 20 }]);
  ed.setProp(id, 'heater', { power: '$rod', side: 'right' });
  // the designer's drag: the part's anchor and side edge move with the pointer from the grab
  const grab = (key) => {
    const h = D.tankHandles(ed.component(id)).find((q) => q.key === key);
    return (dx, dy) => ed.dragTankPart(id, key, h.anchor + dy, { x: h.edge + dx });
  };
  const coil = grab('coil1');
  for (const dy of [10, 60, 120, -40]) assert.equal(coil(0, dy).side, 'left', `vertical drag by ${dy}`);
  assert.equal(ed.getProp(id, 'coils.0.side'), 'left');
  assert.equal(coil(70, 50).side, 'left', 'a sideways wobble short of the centre keeps the side');
  assert.equal(coil(80, 50).side, 'right', 'across the centre: the other side');
  assert.equal(ed.getProp(id, 'coils.0.side'), 'right');
  assert.equal(coil(0, 50).side, 'left', 'back to where it was grabbed: its first side again');
  const rod = grab('heater');
  assert.equal(rod(0, 100).side, 'right');
  assert.equal(ed.getProp(id, 'heater.side'), 'right');
  assert.equal(rod(-80, 100).side, 'left');
  assert.equal(ed.getProp(id, 'heater.side'), 'left');
});

test('fractions and tank side pipe ends show rounded to the precision, unclamped', () => {
  assert.equal(D.fracText(1 / 3, 3), '0.333');
  assert.equal(D.fracText(0.333333333333, 6), '0.333333');
  assert.equal(D.fracText(0.5, 3), '0.5');
  assert.equal(D.fracText(1.2, 3), '1.2', 'an out-of-range value shows as stored');
  assert.equal(D.fracText(-0.25, 1), '-0.3');
  assert.equal(D.fracText(0.0001, 3), '0');
  assert.equal(D.refText('buffer.left@0.333333333333', 3), 'buffer.left@0.333');
  assert.equal(D.refText('buffer.top@.5', 3), 'buffer.top@0.5');
  assert.equal(D.refText('buffer.right@1.25', 1), 'buffer.right@1.3');
  assert.equal(D.refText('pump.out', 3), 'pump.out');
  assert.equal(D.refText('buffer.coil1.in', 3), 'buffer.coil1.in');
  assert.equal(D.refText(undefined, 3), undefined);
  // only the display is rounded: a grid position keeps its exact fraction
  const ed = new Editor(blankLayout());
  const id = ed.addComponent('tank', 100, 100);
  const ref = ed.tankSideRef(ed.component(id), [131, 211]);
  assert.equal(ref, `${id}.left@0.333333333333`);
  assert.equal(D.refText(ref, ed.precision), `${id}.left@0.333`);
});

test('a pipe end edited from its rounded text keeps the exact fraction unless the fraction changed', () => {
  const stored = 'buffer.left@0.333333333333';
  assert.equal(D.typedRef('buffer.right@0.333', stored, 3), 'buffer.right@0.333333333333', 'side changed: exact fraction kept');
  assert.equal(D.typedRef('tank2.left@0.333', stored, 3), 'tank2.left@0.333333333333', 'id changed: exact fraction kept');
  assert.equal(D.typedRef('buffer.right@0.4', 'buffer.left@0.366666666667', 1), 'buffer.right@0.366666666667');
  assert.equal(D.typedRef('buffer.right@0.334', stored, 3), 'buffer.right@0.334', 'a changed fraction is stored as typed');
  assert.equal(D.typedRef('buffer.right@.333', stored, 3), 'buffer.right@.333', 'different fraction text is stored as typed');
  assert.equal(D.typedRef('pump.out', stored, 3), 'pump.out');
  assert.equal(D.typedRef('buffer.right@0.5', 'pump.out', 3), 'buffer.right@0.5');
  assert.equal(D.typedRef('buffer.right@0.5', undefined, 3), 'buffer.right@0.5');
});

test('enum options label the default value instead of a separate "(default)" entry', () => {
  const { enumOptions } = D;
  const dirs = ['right', 'down', 'left', 'up'];
  const shown = (o) => o.map((x) => `${x.selected ? '*' : ''}${x.value}=${x.label}`);
  assert.deepEqual(shown(enumOptions(dirs, undefined)), ['*=right (default)', 'down=down', 'left=left', 'up=up'], 'absent = the default, listed once');
  assert.deepEqual(shown(enumOptions(dirs, 'left')), ['=right (default)', 'down=down', '*left=left', 'up=up']);
  assert.deepEqual(shown(enumOptions(dirs, 'right')), ['*=right (default)', 'down=down', 'left=left', 'up=up'], 'a stored default shows as the default');
  assert.deepEqual(shown(enumOptions(dirs, 'sideways')), ['=right (default)', 'down=down', 'left=left', 'up=up', '*sideways=sideways'], 'an unknown value stays selectable');
  assert.deepEqual(shown(enumOptions(['in', 'out'], undefined, 'none')), ['*=none (default)', 'in=in', 'out=out'], 'the default may be a state outside the options');
  assert.deepEqual(shown(enumOptions(['left', 'right', 'top', 'bottom'], 'top', null)), ['left=left', 'right=right', '*top=top', 'bottom=bottom'], 'no default: every option is a value');
  assert.ok(enumOptions(dirs, undefined).every((o) => !/^\(default\)$/.test(o.label)));
  assert.deepEqual(shown(enumOptions(['analog-digital', 'analog'], 'analog', undefined, { 'analog-digital': 'Analog + digital', analog: 'Analog only' })),
    ['=Analog + digital (default)', '*analog=Analog only'], 'display names label the options, the default included');
});

// Random gradient ids differ between renders.
const normIds = (svg) => {
  const ids = [...new Set([...svg.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]))];
  return ids.sort((x, y) => y.length - x.length).reduce((t, id, n) => t.split(`#${id}`).join(`#ID${n}`).split(`"${id}"`).join(`"ID${n}"`), svg);
};

test('the first option of every enum field is what the symbol draws without the prop', () => {
  const fields = [];
  for (const [type, schema] of Object.entries(D.SCHEMA)) for (const [path, kind, spec] of schema) if (kind === 'enum') fields.push([type, path, spec]);
  assert.ok(fields.length > 15);
  let checked = 0;
  for (const [type, path, spec] of fields) {
    const props = D.defaultProps(type, 'x') || {};
    // Computed options (e.g. motor side) depend on the props; also try a motorised variant.
    const variants = typeof spec === 'function' ? [props, { ...props, actuator: 'motor' }] : [props];
    for (const raw of variants) {
      const opts = typeof spec === 'function' ? spec({ id: 'x', type, props: raw }) : spec;
      if (opts === null) continue;
      const base = Lib.resolveProps({ id: 'x', type, x: 0, y: 0, props: raw }, () => null);
      const without = { ...base }, withDef = { ...base, [path]: opts[0] };
      delete without[path];
      assert.equal(normIds(HC[type](withDef)), normIds(HC[type](without)), `${type}.${path}: "${opts[0]}" is the default`);
      const ports = (p) => HC.portNames({ id: 'x', type, props: p }).map((n) => JSON.stringify(HC.resolvePort({ id: 'x', type, x: 0, y: 0, props: p }, n)));
      if (Object.hasOwn(HC.ports, type)) assert.deepEqual(ports(withDef), ports(without), `${type}.${path}: same ports`);
      checked++;
    }
  }
  assert.ok(checked > 20);
  for (const [list, def] of [[D.COIL_FIELDS, 'left'], [D.HEATER_FIELDS, 'left']]) assert.equal(list.find(([k]) => k === 'side')[2][0], def);
});

test('a legacy temps tank lists the sensor style it draws as the default and keeps badge selectable', () => {
  const opts = D.SCHEMA.tank.find(([k]) => k === 'sensorStyle')[2];
  const shown = (o) => o.map((x) => `${x.selected ? '*' : ''}${x.value}=${x.label}`);
  const temps = ['$a', '$b', '$c'];
  for (const [props, def] of [[{ temps }, 'side'], [{ temps, showTemps: false }, 'none'], [{ temps, sensors: { top: '$a' } }, 'badge'], [{}, 'badge']]) {
    assert.equal(D.defaultSensorStyle(props), def, JSON.stringify(props));
    const resolved = Lib.resolveProps({ id: 'x', type: 'tank', x: 0, y: 0, props }, () => 50);
    assert.equal(normIds(HC.tank({ ...resolved, sensorStyle: def })), normIds(HC.tank(resolved)), `${JSON.stringify(props)} draws "${def}"`);
    const c = { id: 'x', type: 'tank', x: 0, y: 0, props };
    assert.deepEqual(sensorHandles({ ...c, props: { ...props, sensorStyle: def } }), sensorHandles(c));
  }
  assert.deepEqual(shown(D.enumOptions(opts, undefined, D.defaultSensorStyle({ temps }))), ['*=side (default)', 'badge=badge', 'none=none']);
  assert.deepEqual(shown(D.enumOptions(opts, 'badge', D.defaultSensorStyle({ temps }))), ['=side (default)', '*badge=badge', 'none=none']);
  assert.deepEqual(shown(D.enumOptions(opts, undefined, D.defaultSensorStyle({ temps, showTemps: false }))), ['*=none (default)', 'badge=badge', 'side=side']);
  const legacy = { id: 't', type: 'tank', x: 0, y: 0, props: { temps } };
  assert.notDeepEqual(sensorHandles({ ...legacy, props: { temps, sensorStyle: 'badge' } }), sensorHandles(legacy), 'a stored badge switches a legacy tank to badges');
});
