const assert = require('node:assert/strict');
const test = require('node:test');

globalThis.HTMLElement = class {};
globalThis.customElements = { get: () => true };
require('../src/components.js');
require('../src/panel-core.js');
const { HC, HeatingPanelLib: { TYPES } } = globalThis;

// Element ids come from a running counter; drop them so two renders can be compared.
const withoutIds = (svg) => svg.replace(/\bhp\d+/g, 'hp');

test('heat pump with a missing or unknown mode draws the dimmed off state', () => {
  const off = withoutIds(HC.heatpump({ mode: 'off' }));
  for (const mode of [null, 'cooling', 'toString']) {
    const svg = HC.heatpump({ mode });
    assert.equal(withoutIds(svg), off, `mode ${JSON.stringify(mode)}`);
    assert.match(svg, />Off</);
    assert.match(svg, />–</);
  }
  assert.match(HC.heatpump({ mode: 'heat', cop: 3.8 }), />Heating</);
});

test('every diagram symbol marks the painted geometry used by the designer', () => {
  for (const type of TYPES) assert.match(HC[type](), /<(?:circle|rect|path|polygon|line) data-outline\b/, type);
  for (const kind of ['mains', 'well', 'cistern']) assert.match(HC.watersource({ kind }), /<rect data-outline="body"/);
});

test('the panel adds nozzles only at previously unmarked electrical ports', () => {
  const expected = { heatpump: { power: [175, 12] }, pv: { out: [105, 156], aux: [30, 124] } };
  for (const type of TYPES) {
    const m = HC[type]();
    const names = Object.keys(expected[type] || {});
    assert.deepEqual([...m.matchAll(/data-power-nozzle="([^"]+)"/g)].map((hit) => hit[1]), names, type);
    for (const name of names) {
      const point = expected[type][name];
      assert.deepEqual(HC.resolvePort({ type, x: 0, y: 0 }, name).point, point);
      assert.ok(m.includes(`data-power-nozzle="${name}"><g transform="translate(${point.join(' ')}) scale(0.65)"`));
    }
    assert.doesNotMatch(HC[type]({}, { showPowerPorts: false }), /data-power-nozzle/);
  }
});
