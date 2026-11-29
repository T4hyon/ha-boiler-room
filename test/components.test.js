const assert = require('node:assert/strict');
const test = require('node:test');

globalThis.HTMLElement = class {};
globalThis.customElements = { get: () => true };
require('../src/components.js');
const { HC } = globalThis;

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
