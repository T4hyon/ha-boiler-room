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
  tank: [{ coils: [{ y: 0.53 }, { y: 0.21, side: 'right' }], ports: { a: { side: 'left', at: 0.33 }, b: { side: 'top', at: 0.47 }, c: { side: 'right', at: 0.9 } } }],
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
          assert.equal(HC.portJoins(c, names), '', `${type} ${JSON.stringify(variant)} grid ${grid} draws a join`);
        }
      }
    }
  }
  assert.ok(fitted > 50, 'the sweep exercises fitted ports');
});

test('the captain\'s boiler: the return loop ends on the fitted return port, on either side', () => {
  for (const side of ['right', 'left']) {
    const x = side === 'left' ? 0 : 156;
    const anchors = { [`${side}:${x},156`]: [x, 160] };
    const art = HC.boiler({ side, anchors });
    assert.ok(reaches(art, { point: [x, 160], dir: side }));
    assert.ok(!reaches(art, { point: [x, 156], dir: side }), 'nothing ends at the unfitted return');
    assert.ok(reaches(art, { point: [x, 112], dir: side }));
    assert.equal(HC.portJoins({ type: 'boiler', x: 0, y: 0, props: { side }, portAnchors: anchors }, ['flow', 'return']), '');
  }
  // Without fitted ports the artwork is unchanged.
  assert.equal(HC.boiler({ anchors: {} }).replace(/bo\d+/g, ''), HC.boiler().replace(/bo\d+/g, ''));
});

test('the panel and the designer pass fitted ports to the artwork', () => {
  const c = { id: 'b', type: 'boiler', x: 0, y: 0, props: {}, portAnchors: { 'right:156,156': [156, 160] } };
  assert.deepEqual(Lib.drawProps(c, {}).anchors, c.portAnchors);
  assert.equal(Lib.drawProps({ ...c, portAnchors: undefined }, {}).anchors, undefined);
});
