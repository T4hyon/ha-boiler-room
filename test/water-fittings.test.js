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

/** Map a point through an SVG transform list (rotate, translate, scale), rounded. */
function mapPoint(transform, [x, y]) {
  const ops = [...transform.matchAll(/(\w+)\(([^)]*)\)/g)].map(([, op, args]) => [op, args.trim().split(/[\s,]+/).map(Number)]);
  for (const [op, a] of ops.reverse()) {
    if (op === 'translate') [x, y] = [x + a[0], y + (a[1] ?? 0)];
    else if (op === 'scale') [x, y] = [x * a[0], y * (a[1] ?? a[0])];
    else if (op === 'rotate') {
      const [deg, cx = 0, cy = 0] = a, r = deg * Math.PI / 180, dx = x - cx, dy = y - cy;
      [x, y] = [cx + dx * Math.cos(r) - dy * Math.sin(r), cy + dx * Math.sin(r) + dy * Math.cos(r)];
    }
  }
  return [Math.round(x), Math.round(y)];
}

test('reducer geometry follows rotation, keeping its pressure chips clear of the symbol', () => {
  const dirs = ['left', 'up', 'right', 'down'];
  const points = [[0, 40], [40, 0], [80, 40], [40, 80]];
  // Body and bonnet with handle in the symbol's own (rightward) frame.
  const symbol = [[22, 11], [58, 11], [22, 50], [58, 50]];
  for (const [i, dir] of ['right', 'down', 'left', 'up'].entries()) {
    const edge = (j) => ({ point: points[j % 4], dir: dirs[j % 4] });
    assert.deepEqual(HC.resolvePort(at('pressurereducer', { dir }), 'in'), edge(i));
    assert.deepEqual(HC.resolvePort(at('pressurereducer', { dir }), 'out'), edge(i + 2));
    for (const props of [{ dir, pOut: 3 }, { dir, pIn: 5, pOut: 3 }]) {
      const art = HC.pressurereducer(props);
      const transform = art.match(/<g transform="([^"]*)">/)[1];
      const corners = symbol.map((pt) => mapPoint(transform, pt));
      const [x0, x1] = [Math.min(...corners.map(([x]) => x)), Math.max(...corners.map(([x]) => x))];
      const [y0, y1] = [Math.min(...corners.map(([, y]) => y)), Math.max(...corners.map(([, y]) => y))];
      const chips = [...art.matchAll(/<rect data-outline x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" rx="9"/g)]
        .map((m) => m.slice(1).map(Number));
      assert.equal(chips.length, props.pIn === undefined ? 1 : 2);
      for (const [x, y, w, h] of chips) {
        assert.ok(x >= x1 || x + w <= x0 || y >= y1 || y + h <= y0, `${dir}: chip at ${x},${y} covers the symbol ${x0}-${x1} x ${y0}-${y1}`);
      }
    }
  }
  assert.equal(D.canMirror(at('pressurereducer')), false);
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
