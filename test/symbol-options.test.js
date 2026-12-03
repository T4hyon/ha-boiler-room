'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
globalThis.HTMLElement = class {};
globalThis.customElements = { get: () => true };
require('../src/components.js');
require('../src/panel-core.js');
require('../src/designer-model.js');
const { HC, HPDesigner: D } = globalThis;

const dirs = ['right', 'down', 'left', 'up'];
const native = (type, props, name) => HC.resolvePort({ type, props, x: 0, y: 0 }, name);
const fieldOptions = (type, props, key) => D.SCHEMA[type].find(([name]) => name === key)[2]({ type, props });

const vesselPoses = [
  [{}, [42, 144], 'down'],
  [{ portSide: 'top' }, [42, 0], 'up'],
  [{ orientation: 'horizontal', portSide: 'left' }, [0, 42], 'left'],
  [{ orientation: 'horizontal' }, [144, 42], 'right'],
];

test('vessel keeps its legacy default and offers one port at either end of each axis', () => {
  for (const [props, point, dir] of vesselPoses) {
    assert.deepEqual(native('vessel', props, 'port'), { point, dir });
    const horizontal = props.orientation === 'horizontal';
    assert.deepEqual(D.symbolSize({ type: 'vessel', props }), horizontal ? [144, 84] : [84, 144]);
    assert.deepEqual(fieldOptions('vessel', props, 'portSide'), horizontal ? ['right', 'left'] : ['bottom', 'top']);
    assert.deepEqual(HC.requiredPorts('vessel'), ['port']);
  }
  assert.deepEqual(native('vessel', { orientation: 'horizontal', portSide: 'top' }, 'port'), { point: [144, 42], dir: 'right' });
});

test('vessel readouts distinguish analog, digital and combined and respect pressure units', () => {
  const normalizeIds = (markup) => markup.replace(/(mg|gg)\d+/g, '$1');
  const p = 1.62, label = '35 l & gas';
  assert.equal(normalizeIds(HC.vessel({ p, label })), normalizeIds(HC.vessel({ p, label, display: 'analog-digital' })));
  for (const [props] of vesselPoses) {
    for (const display of ['analog', 'digital', 'analog-digital', 'level']) {
      const art = HC.vessel({ ...props, p, label, display });
      assert.equal(art.includes('viewBox="0 0 100 100"'), display.startsWith('analog'));
      assert.equal(art.includes('>1.62</text>'), display !== 'analog');
      assert.match(art, />bar · 35 l &amp; gas<\/text>/);
      assert.equal(art.includes('<clipPath'), display === 'level');
    }
  }
  HC.setUnits({ pressure: 'psi' });
  try {
    assert.match(HC.vessel({ p, display: 'digital' }), />23.5<\/text>[\s\S]*>psi<\/text>/);
    assert.match(HC.vessel({ p, display: 'analog' }), />psi<\/text>/);
  } finally { HC.setUnits({ pressure: 'bar' }); }
});

test('pressure level rises from the screen bottom, clamps to scale and follows the alarm limits', () => {
  for (const [props, , dir] of vesselPoses) {
    const horizontal = props.orientation === 'horizontal', h = horizontal ? 68 : 102;
    const bottom = { up: 132, down: 114, left: 76, right: 76 }[dir];
    for (const [p, color] of [[1, HC.C.fault], [2, HC.C.ok], [3, HC.C.ok], [4, HC.C.warn], [5, HC.C.fault], [20, HC.C.fault]]) {
      const art = HC.vessel({ ...props, p, display: 'level', min: 2, max: 3, relief: 5, scaleMax: 10 });
      const [, y, height, fill] = /<g clip-path="[^"]+"><rect x="\d+" y="([\d.]+)" width="\d+" height="([\d.]+)" fill="([^"]+)"/.exec(art);
      assert.equal(+height, +(h * Math.min(1, p / 10)).toFixed(2));
      assert.equal(+(+y + +height).toFixed(2), bottom);
      assert.equal(fill, color);
    }
    const missing = HC.vessel({ ...props, display: 'level', p: null });
    assert.match(missing, />–<\/text>/);
    assert.doesNotMatch(missing, /<clipPath/);
    for (const p of [0, -1, NaN]) assert.doesNotMatch(HC.vessel({ ...props, display: 'level', p }), /<clipPath/);
  }
});

test('3-way valve and mixer rotate their three named ports; mirror swaps only A and B', () => {
  const points = [
    [[0, 50, 'left'], [80, 50, 'right'], [40, 94, 'down']],
    [[46, 0, 'up'], [46, 80, 'down'], [2, 40, 'left']],
    [[80, 46, 'right'], [0, 46, 'left'], [40, 2, 'up']],
    [[50, 80, 'down'], [50, 0, 'up'], [94, 40, 'right']],
  ];
  for (const type of ['valve3', 'mixer']) for (const [i, dir] of dirs.entries()) for (const mirror of [false, true]) {
    const ports = ['A', 'B', 'AB'].map((name) => {
      const { point, dir: outward } = native(type, { dir, mirror }, name);
      return [...point, outward];
    });
    const [a, b, ab] = points[i];
    assert.deepEqual(ports, mirror ? [b, a, ab] : [a, b, ab]);
  }
});

test('all motorised valves offer both sides of their axis and keep the labels upright', () => {
  const headCenters = {
    valve2: [[40, 50], [30, 40], [40, 30], [50, 40]],
    valve3: [[40, 50], [46, 40], [40, 46], [50, 40]],
    mixer: [[40, 50], [46, 40], [40, 46], [50, 40]],
    valve: [[40, 50], [30, 40], [40, 50], [50, 40]],
    anglevalve: dirs.map(() => [40, 40]),
  };
  for (const [type, centers] of Object.entries(headCenters)) for (const [i, dir] of dirs.entries()) for (const mirror of [false, true]) {
    const horizontal = i % 2 === 0, props = { dir, mirror, actuator: 'motor', pos: 0.35, position: 35 };
    const options = fieldOptions(type, props, 'motorSide');
    assert.deepEqual([...options].sort(), horizontal ? ['bottom', 'top'] : ['left', 'right']);
    assert.equal(HC[type](props), HC[type]({ ...props, motorSide: options[0] }));
    for (const motorSide of options) {
      const render = HC[type]({ ...props, motorSide });
      const upright = render.slice(render.indexOf('</g>') + 4); // after the rotated artwork
      const [, x, y] = /<text x="([\d.]+)" y="([\d.]+)"[^>]*>M<\/text>/.exec(upright);
      const delta = horizontal ? +y - 4.5 - centers[i][1] : +x - centers[i][0];
      assert.equal(Math.sign(delta), ['bottom', 'right'].includes(motorSide) ? 1 : -1);
      if (['mixer', 'valve', 'anglevalve'].includes(type)) assert.match(upright, />35%<\/text>/);
    }
  }
  for (const type of ['valve2', 'valve3']) assert.equal(fieldOptions(type, { motor: false }, 'motorSide'), null);
  for (const type of ['valve', 'anglevalve']) assert.equal(fieldOptions(type, { actuator: 'manual' }, 'motorSide'), null);
});

test('vessel and valve property edits keep bindings, named pipes, and snapped endpoints', () => {
  const ed = new D.Editor(D.blankLayout());
  ed.grid = 20;
  const valve = ed.addComponent('valve3', 150, 100);
  const vessel = ed.addComponent('vessel', 500, 300);
  const from = `${valve}.AB`, to = `${vessel}.port`;
  const pipe = ed.connect(from, to);
  const prop = (id, name, value) => ed.setProp(id, name, value);
  prop(valve, 'motorSide', 'bottom');
  ed.rotate(valve);
  assert.equal(ed.getProp(valve, 'motorSide'), 'left');
  const before = ed.portsOf(ed.component(valve));
  prop(valve, 'motorSide', 'right');
  assert.deepEqual(ed.portsOf(ed.component(valve)), before);
  ed.mirror(valve);
  prop(vessel, 'portSide', 'top');
  prop(vessel, 'orientation', 'horizontal');
  assert.equal(ed.getProp(vessel, 'portSide'), 'left');
  prop(vessel, 'display', 'level');

  const endpoints = [valve, vessel].flatMap((id) => ed.portsOf(ed.component(id)));
  const across = (dir) => (dir === 'up' || dir === 'down' ? [0] : [1]);
  assert.ok(endpoints.every(({ point, dir }) => across(dir).every((i) => point[i] % ed.grid === 0)));
  const route = ed.route(pipe);
  assert.deepEqual(route[0], endpoints.find((p) => p.ref === from).point);
  assert.deepEqual(route.at(-1), endpoints.find((p) => p.ref === to).point);
  assert.equal(ed.getProp(vessel, 'p'), `$${vessel}_pressure`);
  assert.equal(ed.getProp(valve, 'path'), `$${valve}`);
  assert.equal(ed.doc.version, 1);
});
