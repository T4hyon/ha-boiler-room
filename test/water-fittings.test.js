'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
globalThis.HTMLElement = class {};
globalThis.customElements = { get: () => false, define: (_, ctor) => { globalThis.HeatingPanel = ctor; } };
require('../src/components.js');
require('../src/panel-core.js');
require('../src/designer-model.js');
const { HC, HeatingPanelLib: Lib, HPDesigner: D, HeatingPanel } = globalThis;

const at = (type, props = {}) => ({ id: type, type, x: 0, y: 0, props });

test('both water parts are discoverable by English and German names', () => {
  for (const [q, part] of [['pressure reducer', 'pressurereducer'], ['Druckminderer', 'pressurereducer'],
    ['sewer', 'drain'], ['Abfluss', 'drain'], ['Kanal', 'drain']]) {
    assert.deepEqual(D.filterPalette(q).map(({ id, types }) => [id, types]), [['water', [part]]]);
  }
});

test('reducer geometry follows rotation and mirror without moving its pressure chips onto the pipe', () => {
  const dirs = ['left', 'up', 'right', 'down'];
  const points = [[0, 40], [40, 0], [80, 40], [40, 80]];
  for (const [i, dir] of ['right', 'down', 'left', 'up'].entries()) {
    for (const mirror of [false, true]) {
      const props = { dir, mirror, pOut: 3 };
      const edge = (j) => ({ point: points[j % 4], dir: dirs[j % 4] });
      assert.deepEqual(HC.resolvePort(at('pressurereducer', props), 'in'), edge(i + (mirror ? 2 : 0)));
      assert.deepEqual(HC.resolvePort(at('pressurereducer', props), 'out'), edge(i + (mirror ? 0 : 2)));
      const art = HC.pressurereducer(props);
      assert.ok(art.includes(`transform="rotate(${90 * i} 40 40)${mirror ? ' translate(80 0) scale(-1 1)' : ''}"`));
      assert.ok(art.includes(i % 2 ? '</g><rect data-outline x="75" y="30"' : '</g><rect data-outline x="0" y="57"'));
    }
  }
  assert.deepEqual(HC.requiredPorts('drain'), ['in']);
  assert.deepEqual(HC.resolvePort(at('drain'), 'in'), { point: [40, 0], dir: 'up' });
  assert.equal(HC.resolvePort(at('drain'), 'out'), null);
});

test('optional pressure slots use the pressure picker, normalize to bar and display in the chosen unit', () => {
  const c = at('pressurereducer', { pIn: '$upstream', pOut: 3 });
  const slots = Lib.deriveSlots({ components: [c, { ...c, id: 'other', props: { pOut: '$downstream' } }], pipes: [] });
  assert.deepEqual([...slots.values()].map(({ key, kind, optional }) => [key, kind, optional]), [
    ['upstream', 'pressure', true], ['downstream', 'pressure', true],
  ]);
  const panel = Object.create(HeatingPanel.prototype);
  panel._cfg = { bindings: { upstream: 'sensor.upstream' } };
  const upstream = { state: '500', attributes: { unit_of_measurement: 'kPa' } };
  panel._hass = { states: { 'sensor.upstream': upstream } };
  assert.ok(Lib.KINDS.pressure.test('sensor.upstream', upstream));
  const svg = () => HC.pressurereducer(panel._props(c, new Map()));
  assert.match(svg(), /In · 5\.00 bar/);
  assert.match(svg(), /Out · 3\.00 bar/);
  upstream.state = 'unavailable';
  assert.match(svg(), /In · –/);
  assert.doesNotMatch(HC.pressurereducer({ pOut: 3 }), /In ·/);
  assert.doesNotMatch(HC.pressurereducer(), /(?:In|Out) ·/);
  HC.setUnits({ pressure: 'psi' });
  try { assert.match(svg(), /Out · 43\.5 psi/); }
  finally { HC.setUnits({ pressure: 'bar' }); }
});

test('drain follows the connected pipe after binding resolution and valve gating', () => {
  const c = at('drain');
  const feed = { from: 'valve.out', to: 'drain.in', active: '$discharge', kind: 'hotwater' };
  const draw = (pipe, discharge, position = 100) => {
    const valves = new Map([['valve', { position }]]);
    const render = Lib.pipeStates([{ p: pipe }], valves, (v) => Lib.resolveBinding(v, () => discharge));
    return HC.drain(Lib.drawProps(c, {}, render));
  };
  const dots = /class="hc-flow"/;
  assert.match(draw(feed, true), dots);
  assert.ok(draw(feed, true).includes(`stroke="${HC.HOT_WATER}"`));
  assert.match(draw({ ...feed, from: feed.to, to: feed.from }, true), dots, 'connectable in either drag order');
  assert.doesNotMatch(draw(feed, false), dots);
  assert.doesNotMatch(draw(feed, true, 0), dots, 'a closed valve stops the discharge');
  assert.doesNotMatch(draw({ ...feed, kind: 'wire' }, true), dots);
  assert.doesNotMatch(draw({ ...feed, to: 'other.in' }, true), dots);
  assert.doesNotMatch(draw({ ...feed, pts: [[40, 0], [0, 0]] }, true), dots, 'legacy points are not port attachments');
});
