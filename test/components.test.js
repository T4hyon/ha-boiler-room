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

test('PV and heat pump draw power nozzles only at the wired ports they are given', () => {
  const power = { heatpump: ['power'], pv: ['out', 'aux'] };
  const nozzles = (svg) => [...svg.matchAll(/data-power-nozzle="([^"]+)"/g)].map((hit) => hit[1]);
  for (const type of TYPES) {
    assert.deepEqual(nozzles(HC[type]()), [], `${type} without connection context (gallery, palette)`);
    const names = power[type] || [];
    for (const name of names) {
      const svg = HC[type]({ connected: [name, 'flow'] });
      assert.deepEqual(nozzles(svg), [name], `${type}.${name}`);
      const { point } = HC.resolvePort({ type, x: 0, y: 0 }, name);
      assert.ok(svg.includes(`data-power-nozzle="${name}"><g transform="translate(${point.join(' ')}) scale(0.65)"`), `${type}.${name} position`);
    }
    assert.deepEqual(nozzles(HC[type]({ connected: [...names, 'in', 'out', 'flow', 'return'] })), names, `${type} marks only its power ports`);
  }
  assert.deepEqual(HC.resolvePort({ type: 'pv', x: 0, y: 0 }, 'aux').point, [30, 124], 'port coordinates are unchanged');
  assert.deepEqual(HC.resolvePort({ type: 'heatpump', x: 0, y: 0 }, 'power').point, [175, 12]);
});

test('pipe references list the port names each component uses', () => {
  const pipes = [{ from: 'sun.out', to: 'rod.left' }, { from: 'buf.left@0.33', to: 'buf.coil1.in' }, { pts: [[0, 0], [1, 1]] }, null, { from: 'bad', to: 7 }];
  assert.deepEqual([...HC.pipeRefs(pipes)].map(([id, names]) => [id, [...names]]),
    [['sun', ['out']], ['rod', ['left']], ['buf', ['left@0.33', 'coil1.in']]]);
  assert.deepEqual([...HC.tankSideRefs(pipes)].map(([id, names]) => [id, [...names]]), [['buf', ['left@0.33']]]);
});
