'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

// A minimal shadow root, enough for the panel element to render its card.
let HeatingPanel;
globalThis.HTMLElement = class {
  attachShadow() {
    const nodes = new Map();
    this.shadowRoot = {
      addEventListener() {},
      querySelectorAll: () => [],
      getElementById(id) {
        if (!nodes.has(id)) {
          nodes.set(id, {
            hidden: true, innerHTML: '', value: '', style: {}, focus() {}, setSelectionRange() {}, querySelector: () => null,
            getBoundingClientRect: () => ({ left: 0, top: 0 }), scrollLeft: 0, scrollTop: 0, scrollWidth: 1000, offsetWidth: 100,
          });
        }
        return nodes.get(id);
      },
    };
  }
};
globalThis.customElements = { get: () => undefined, define: (_, cls) => { HeatingPanel = cls; } };
globalThis.requestAnimationFrame = () => 1;
require('../src/components.js');
require('../src/panel-core.js');
require('../src/designer-model.js');
const { HC, HPDesigner: D, HeatingPanelLib: Lib } = globalThis;

const radiator = (props = {}) => ({ id: 'rad', type: 'radiator', x: 100, y: 200, props: { tIn: '$rad_in', ...props } });
const layout = (...components) => ({ version: 1, width: 800, height: 600, components, pipes: [] });

test('a part label sits below the symbol by default and on the named side otherwise', () => {
  const c = radiator({ label: 'Bathroom' });
  const [w, h] = [180, 112];
  const below = HC.partLabel(c, c.props, w, h);
  assert.equal(below.text, 'Bathroom');
  assert.equal(below.x, 190);
  assert.ok(below.box.y > 312, 'below the symbol');
  const above = HC.partLabel(c, { ...c.props, labelPos: 'above' }, w, h);
  assert.ok(above.box.y + above.box.h < 200 && above.x === 190);
  const left = HC.partLabel(c, { ...c.props, labelPos: 'left' }, w, h);
  assert.equal(left.anchor, 'end');
  assert.ok(left.box.x + left.box.w <= 100 && left.y === 256);
  const right = HC.partLabel(c, { ...c.props, labelPos: 'right' }, w, h);
  assert.equal(right.anchor, 'start');
  assert.ok(right.box.x >= 280);
  // A dragged position wins over the named side.
  const dragged = HC.partLabel(c, { ...c.props, labelPos: 'left', labelAt: [10, -80] }, w, h);
  assert.deepEqual([dragged.x, dragged.y, dragged.anchor], [200, 176, 'middle']);
});

test('only types without a label of their own get one, and empty labels draw nothing', () => {
  for (const type of ['radiator', 'pump', 'valve2', 'valve3', 'mixer', 'valve', 'meter', 'heatpump']) assert.ok(HC.LABEL_TYPES.includes(type), type);
  for (const type of ['tank', 'boiler', 'hx', 'housing', 'text', 'gate', 'consumer']) assert.ok(!HC.LABEL_TYPES.includes(type), type);
  assert.equal(HC.partLabelSvg({ id: 'b', type: 'boiler', x: 0, y: 0 }, { label: 'X' }, 100, 100), '');
  assert.equal(HC.partLabelSvg(radiator(), {}, 180, 112), '');
  assert.equal(HC.partLabelSvg(radiator(), { label: '  ' }, 180, 112), '');
  const svg = HC.partLabelSvg(radiator(), { label: 'Kids <1>' }, 180, 112);
  assert.match(svg, /<text data-outline data-part-label [^>]*text-anchor="middle"[^>]*>Kids &lt;1&gt;<\/text>/);
});

test('label placement props are static and validated', () => {
  const L = layout(radiator({ label: '$room', labelPos: 'sideways', labelAt: ['$x', 2] }));
  const slots = Lib.deriveSlots(L);
  assert.ok(slots.has('room'), 'the text itself may be bound, like other labels');
  assert.ok(!slots.has('x'), 'labelAt is geometry, not a binding');
  const { warnings } = Lib.validateLayout(L);
  assert.ok(warnings.some((w) => /unknown labelPos "sideways"/.test(w)));
  assert.ok(warnings.some((w) => /"labelAt" must be \[dx, dy\]/.test(w)));
  const ok = Lib.validateLayout(layout(radiator({ label: 'ok', labelPos: 'above', labelAt: [0, -60] })));
  assert.deepEqual(ok.warnings.filter((w) => /label/.test(w)), []);
});

test('the panel draws the label inside the clickable part and titles its popover with it', () => {
  const panel = new HeatingPanel();
  panel.hass = { states: {} };
  panel._setCfg({ layout: layout(radiator({ label: 'Living room', labelPos: 'right' }), { id: 'p', type: 'pump', x: 400, y: 100, props: {} }) });
  panel._render();
  const card = panel.$('card').innerHTML;
  assert.match(card, /<g class="comp" data-cid="rad">[\s\S]*data-part-label[^>]*text-anchor="start"[^>]*>Living room<\/text>[\s\S]*?<\/g>/);
  assert.equal(card.split('data-part-label').length - 1, 1, 'no label, no text');
});

test('dragging a label snaps it and stores the offset; a named side resets it', () => {
  const ed = new D.Editor(layout(radiator({ label: 'Bath' })));
  ed.grid = 10;
  assert.equal(ed.moveLabel('nope', [0, 0]), null);
  const at = ed.moveLabel('rad', [203, 158]);
  // The symbol centre is (190, 256); the label centre snaps to (200, 160).
  assert.deepEqual(at, [10, -96]);
  assert.deepEqual(ed.component('rad').props.labelAt, [10, -96]);
  assert.deepEqual([D.partLabel(ed.component('rad')).x, D.partLabel(ed.component('rad')).y], [200, 160]);
  ed.setLabelPos('rad', 'left');
  assert.equal(ed.component('rad').props.labelPos, 'left');
  assert.equal(ed.component('rad').props.labelAt, undefined);
  ed.undo();
  assert.deepEqual(ed.component('rad').props.labelAt, [10, -96]);
  ed.setLabelPos('rad', undefined);
  assert.deepEqual(Object.keys(ed.component('rad').props).sort(), ['label', 'tIn']);
  // No label: nothing to drag.
  const bare = new D.Editor(layout(radiator()));
  assert.equal(bare.moveLabel('rad', [0, 0]), null);
});

test('a dragged label turns and mirrors with the part; named sides and the text stay upright', () => {
  const ed = new D.Editor(layout({ id: 'v', type: 'valve3', x: 100, y: 100, props: { path: '$v', label: 'DHW', labelAt: [0, -60] } }));
  const at = () => ed.component('v').props.labelAt;
  ed.rotate('v');
  assert.deepEqual(at(), [60, 0]);
  ed.rotate('v');
  assert.deepEqual(at(), [0, 60]);
  ed.setProp('v', 'dir', 'right');
  assert.deepEqual(at(), [0, -60]);
  ed.component('v').props.labelAt = [30, -60];
  ed.mirror('v');
  assert.deepEqual(at(), [-30, -60]);
  ed.setProp('v', 'dir', 'down');
  ed.mirror('v');
  assert.deepEqual(at(), [60, 30], 'a vertical part mirrors across its vertical axis');
  const named = new D.Editor(layout({ id: 'p', type: 'pump', x: 0, y: 0, props: { label: 'P1', labelPos: 'above' } }));
  named.rotate('p');
  assert.equal(named.component('p').props.labelPos, 'above');
  assert.equal(named.component('p').props.labelAt, undefined);
});

test('existing drawings keep their look: no label props, no label', () => {
  const demo = require('../src/demo-project.json');
  for (const d of Object.values(demo.drawings)) {
    for (const c of d.components) {
      if (!HC.LABEL_TYPES.includes(c.type)) continue;
      assert.equal(D.partLabel(c), null, `${c.id} gained a label`);
    }
  }
});
