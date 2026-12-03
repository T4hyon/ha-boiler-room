'use strict';

// Regression: internal pipes, stubs and nozzles must meet their (grid-fitted) ports exactly,
// for every type with internal piping, in every orientation, side and port preset.
const test = require('node:test');
const assert = require('node:assert/strict');
globalThis.HTMLElement = class {};
globalThis.customElements = { get: () => true };
require('../src/components.js');
require('../src/panel-core.js');
require('../src/designer-model.js');
const { HC, HPDesigner: D, HeatingPanelLib: Lib } = globalThis;

const VARIANTS = {
  boiler: [{}, { side: 'left' }],
  collector: ['same', 'opposite'].flatMap((connect) => ['left', 'right'].map((side) => ({ connect, side }))),
  radiator: ['same', 'opposite'].flatMap((connect) => ['left', 'right'].map((side) => ({ connect, side }))),
  heatpump: [{}],
  pv: [{}],
  tank: [undefined, 0, 60].map((cornerRadius) => ({
    cornerRadius, coils: [{ y: 0.53 }, { y: cornerRadius ? 0.08 : 0.21, side: 'right' }],
    ports: { a: { side: 'left', at: 0.33 }, b: { side: 'top', at: 0.47 }, c: { side: 'right', at: 0.9 } },
  })),
};

/** End points of the absolute-coordinate paths in an artwork. */
function pathEnds(svg) {
  const ends = [];
  for (const [, d] of svg.matchAll(/ d="([^"]+)"/g)) {
    if (/[a-z]/.test(d)) continue;
    let cur = null, first = null;
    for (const [, cmd, args] of d.matchAll(/([MLHVQA])([^MLHVQAZ]*)/g)) {
      const n = args.trim().split(/[\s,]+/).filter(Boolean).map(Number);
      if (cmd === 'H') cur = [n.at(-1), cur[1]];
      else if (cmd === 'V') cur = [cur[0], n.at(-1)];
      else cur = n.slice(-2);
      if (!first) first = cur;
    }
    if (first) ends.push(first, cur);
  }
  return ends;
}

/** Straight segments [[x1, y1], [x2, y2]] of the absolute-coordinate paths in an artwork. */
function segments(svg) {
  const out = [];
  for (const [, d] of svg.matchAll(/ d="([^"]+)"/g)) {
    if (/[a-z]/.test(d)) continue;
    let cur = null;
    for (const [, cmd, args] of d.matchAll(/([MLHVQA])([^MLHVQAZ]*)/g)) {
      const n = args.trim().split(/[\s,]+/).filter(Boolean).map(Number);
      const next = cmd === 'H' ? [n.at(-1), cur[1]] : cmd === 'V' ? [cur[0], n.at(-1)] : n.slice(-2);
      if ('LHV'.includes(cmd)) out.push([cur, next]);
      cur = next;
    }
  }
  return out;
}

// Inside the body the artwork keeps its native lines; only a stub between the body and a
// fitted port jogs. Per type: a box [x0, x1, y0, y1] inside the body (for the boiler, over
// the burner) and the native heights of the lines that run through it.
const INNER = {
  boiler: [[52, 114, 100, 175], [112, 156]],
  collector: [[17, 133, 20, 180], [36, 158]],
  heatpump: [[8, 58, 120, 170], [134, 152]],
  radiator: [[10, 170, 26, 92], [36, 86]],
};
function innerHeights(svg, [x0, x1, y0, y1]) {
  const ys = [];
  for (const [a, b] of segments(svg)) {
    const [lo, hi] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])], [top, bottom] = [Math.min(a[1], b[1]), Math.max(a[1], b[1])];
    if (a[1] === b[1] && a[1] >= y0 && a[1] <= y1 && hi > x0 && lo < x1) ys.push(a[1]);
    else if (a[0] === b[0] && a[0] > x0 && a[0] < x1 && bottom >= y0 && top <= y1) ys.push(a[1], b[1]);
  }
  return ys;
}

/** Whether the art reaches local point q of a port facing dir: a stub end there or a nozzle on it. */
function reaches(svg, { point: [x, y], dir }) {
  if (svg.includes(`translate(${x} ${y})`)) return true;
  const across = dir === 'left' || dir === 'right' ? 1 : 0;
  // Along the pipe, a stub may stop 2 units short of the port and a tank coil lead runs 6 past
  // the wall (a little more where the wall curves; clipped to the body); across the pipe it must be exact.
  return pathEnds(svg).some((e) => e[across] === [x, y][across] && Math.abs(e[1 - across] - [x, y][1 - across]) <= 7);
}

test('internal lines, stubs and nozzles meet their fitted ports; no join is drawn', () => {
  let fitted = 0;
  for (const grid of [5, 10, 20]) {
    for (const [type, variants] of Object.entries(VARIANTS)) {
      for (const variant of variants) {
        const ed = new D.Editor(D.blankLayout());
        ed.grid = grid;
        const id = ed.addComponent(type, 300, 300);
        for (const [key, value] of Object.entries(variant)) ed.setProp(id, [key], value);
        const c = ed.component(id);
        // Drags by odd amounts walk the fitted ports through every lane the fitter picks.
        for (const [dx, dy] of [[0, 0], [3, 7], [-11, 13], [17, -9], [-4, -6], [9, 19], [13, 3]]) {
          ed.applyDrag(ed.dragPlan([id]), dx, dy);
          const names = HC.portNames(c).filter((name) => name !== 'heater');
          const art = HC[type]({ ...c.props, connected: names, anchors: c.portAnchors });
          for (const name of names) {
            const native = HC.resolvePort({ ...c, portAnchors: undefined }, name);
            const port = HC.resolvePort(c, name);
            const local = { point: port.point.map((v, i) => +(v - [c.x, c.y][i]).toFixed(9)), dir: port.dir };
            if (native.point.join() !== port.point.join()) fitted++;
            assert.ok(reaches(art, local), `${type} ${JSON.stringify(variant)} grid ${grid}: ${name} at ${local.point} is not met by its artwork`);
          }
          if (INNER[type]) {
            const [box, native] = INNER[type], ys = innerHeights(art, box);
            assert.ok(ys.length && ys.every((y) => native.includes(y)), `${type} ${JSON.stringify(variant)} grid ${grid}: internal lines moved to ${ys}`);
          }
          assert.equal(HC.portJoins(c, names), '', `${type} ${JSON.stringify(variant)} grid ${grid} draws a join`);
        }
      }
    }
  }
  assert.ok(fitted > 50, 'the sweep exercises fitted ports');
});

test('the captain\'s boiler: the return loop ends on the fitted return port, on either side, clear of the burner', () => {
  for (const side of ['right', 'left']) {
    const x = side === 'left' ? 0 : 156;
    for (const y of [160, 162]) {
      const anchors = { [`${side}:${x},156`]: [x, y] };
      const art = HC.boiler({ side, anchors, on: true });
      assert.ok(reaches(art, { point: [x, y], dir: side }));
      assert.ok(!reaches(art, { point: [x, 156], dir: side }), 'nothing ends at the unfitted return');
      assert.ok(reaches(art, { point: [x, 112], dir: side }));
      // The burner bar spans y 160-165 between x 52 and 114; the loop (stroke 7) stays above it.
      assert.deepEqual([...new Set(innerHeights(art, INNER.boiler[0]))].sort(), [112, 156]);
    }
    const anchors = { [`${side}:${x},156`]: [x, 160] };
    assert.equal(HC.portJoins({ type: 'boiler', x: 0, y: 0, props: { side }, portAnchors: anchors }, ['flow', 'return']), '');
  }
  // Without fitted ports the artwork is unchanged.
  assert.equal(HC.boiler({ anchors: {} }).replace(/bo\d+/g, ''), HC.boiler().replace(/bo\d+/g, ''));
});

test('scaled artwork reaches fitted ports using the drawing-space anchor keys', () => {
  // At 50%, the boiler return is 12 drawing units (24 viewBox units) from its native port.
  const boiler = { type: 'boiler', x: 10, y: 30, props: {}, scale: 50, portAnchors: { 'right:78,78': [78, 90] } };
  const p = Lib.drawProps(boiler, {});
  assert.deepEqual(HC.resolvePort(boiler, 'return').point, [88, 120]);
  assert.ok(reaches(HC.boiler(p), { point: [156, 180], dir: 'right' }));
  assert.equal(HC.portJoins(boiler, ['return']), '');

  const ed = new D.Editor(D.blankLayout());
  const type = 'pv';
  const part = ed.component(ed.addComponent(type, 300, 300));
  ed.setScale(part.id, 125);
  assert.ok(part.portAnchors, 'PV outputs have different fitted lanes');
  const art = HC.pv(Lib.drawProps(part, { connected: ['out', 'aux'] }));
  for (const name of ['out', 'aux']) {
    const { point: [x, y] } = HC.resolvePort(part, name);
    assert.ok(art.includes(`translate(${(x - part.x) / 1.25} ${(y - part.y) / 1.25})`));
  }
  assert.equal(HC.portJoins(part, ['out', 'aux']), '');
});

test('the panel and the designer pass fitted ports to the artwork', () => {
  const c = { id: 'b', type: 'boiler', x: 0, y: 0, props: {}, portAnchors: { 'right:156,156': [156, 160] } };
  assert.deepEqual(Lib.drawProps(c, {}).anchors, c.portAnchors);
  assert.equal(Lib.drawProps({ ...c, portAnchors: undefined }, {}).anchors, undefined);
});
