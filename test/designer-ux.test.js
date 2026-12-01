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

test('palette sections list every part once, in flow order, with clear labels', () => {
  assert.deepEqual(D.PALETTE_GROUPS.map((g) => [g.title, g.types]), [
    ['Heat & energy sources', ['boiler', 'heatpump', 'collector', 'pv', 'regulator']],
    ['Storage & vessels', ['tank', 'vessel']],
    ['Pumps', ['pump']],
    ['Valves', ['valve3', 'mixer', 'valve2']],
    ['Heat transfer & consumers', ['hx', 'radiator', 'tap']],
    ['Water supply', ['watersource:mains', 'watersource:well', 'watersource:cistern', 'checkvalve', 'meter']],
    ['Sensors & displays', ['badge', 'gauge']],
    ['Piping & layout', ['junction', 'housing']],
    ['Tabs & navigation', ['gate', 'tile']],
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
    assert.ok(onGrid(c.x) && onGrid(c.y), `${part} stays on the grid`);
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
  assert.deepEqual(ids('valve'), ['valves:valve3,mixer,valve2', 'water:checkvalve']);
  assert.deepEqual(ids('groundwater'), ['water:watersource:well']);
  assert.deepEqual(ids('camera volume'), ['water:meter']);
  assert.deepEqual(ids('PUMP'), ['sources:heatpump', 'pumps:pump']);
  assert.deepEqual(ids('pump heat'), ['sources:heatpump']);
  assert.deepEqual(ids('dhw'), ['storage:tank', 'transfer:tap']);
  assert.deepEqual(ids('gas'), ['sources:boiler']);
  assert.deepEqual(ids('tee'), ['layout:junction']);
  assert.deepEqual(ids('vessels'), ['storage:tank,vessel'], 'a section title matches its parts');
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
  // dhw: body from y 480, height 240, coil y 0.55 (612), pitch 15, 3 turns
  assert.ok(!onGrid(port('coil1.in')));
  ed.stepProp('dhw', 'coils.0.y', 1);
  assert.ok(near(port('coil1.in'), 620));
  ed.stepProp('dhw', 'coils.0.pitch', 1);
  assert.equal(ed.getProp('dhw', 'coils.0.pitch'), 20);
  assert.ok(near(port('coil1.out'), 680), 'out = in + turns × pitch, on the grid');
  ed.stepProp('dhw', ['coils', 0, 'turns'], -1);
  assert.equal(ed.getProp('dhw', 'coils.0.turns'), 2);
  ed.stepProp('dhw', 'coils.0.y', 1, { pixel: true });
  assert.ok(near(port('coil1.in'), 621));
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
  ed.stepTankPort(ref, -1, { pixel: true });
  assert.equal(ed.tankPort(ref).at, 0.347, 'a 1 px step is rounded to the display precision');
  assert.equal(ed.editTankPort(ref, { at: 0.5 }), ref);
  assert.equal(ed.tankPort(ref).at, 0.5);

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
  assert.ok(near(190 + 300 * ed.dragSensor('buffer', 'mid', 333.3, { snap: false }), 333.3), 'snap off = exact');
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
