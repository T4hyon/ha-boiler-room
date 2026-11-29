const assert = require('node:assert/strict');
const test = require('node:test');

// Minimal shadow-root fixture for exercising the real element's setup and WS callbacks.
let HeatingPanel;
globalThis.HTMLElement = class {
  attachShadow() {
    const nodes = new Map();
    this.shadowRoot = {
      addEventListener() {},
      querySelectorAll: () => [],
      getElementById(id) {
        if (!nodes.has(id)) nodes.set(id, { hidden: true, innerHTML: '', focus() {}, setSelectionRange() {}, value: '' });
        return nodes.get(id);
      },
    };
  }
};
globalThis.customElements = { get: () => undefined, define: (_, cls) => { HeatingPanel = cls; } };
globalThis.requestAnimationFrame = () => 1;
require('../src/components.js');
require('../src/panel-core.js');

const config = (components) => ({ layout: { version: 1, width: 400, height: 300, components, pipes: [] } });
const pump = { id: 'pump', type: 'pump', x: 10, y: 10, props: { on: '$pump_on' } };
const flush = () => new Promise(setImmediate);

test('layout reload dismisses a picker for a removed slot and clears a removed selection', () => {
  const panel = new HeatingPanel();
  panel.hass = { states: {} };
  panel._setCfg(config([pump]));

  const click = (dataset) => panel._onClick({ composedPath: () => [{ dataset }] });
  click({ action: 'setup' });
  panel._onClick({ composedPath: () => [{ dataset: { cid: 'pump' }, classList: { contains: (name) => name === 'comp' } }] });
  click({ pick: 'pump_on' });
  assert.match(panel.$('side').innerHTML, /Search entities/);

  panel._setCfg(config([{ ...pump, id: 'new_pump', props: { on: '$new_slot' } }]));
  assert.doesNotMatch(panel.$('side').innerHTML, /Search entities|All inputs/);
  assert.match(panel.$('side').innerHTML, /data-pick="new_slot"/);
});

test('navigation cancels a late websocket subscription and reconnects without duplicates', async () => {
  const panel = new HeatingPanel();
  const pending = [];
  panel.hass = {
    connection: {
      subscribeMessage: (cb) => new Promise((resolve) => pending.push({ cb, resolve })),
    },
    states: {},
  };

  panel.connectedCallback();
  await flush();
  assert.equal(pending.length, 1);
  panel.disconnectedCallback();
  panel.connectedCallback();
  await flush();
  assert.equal(pending.length, 2);

  let unsubscribed = 0;
  pending[0].resolve(() => { unsubscribed += 1; });
  pending[1].resolve(() => { unsubscribed += 1; });
  await flush();
  assert.equal(unsubscribed, 1);
  pending[1].cb({ ...config([]), title: 'Current' });
  pending[0].cb({ ...config([]), title: 'Stale' });
  panel._render();
  assert.match(panel.$('tb').innerHTML, /Current/);
  panel.disconnectedCallback();
  assert.equal(unsubscribed, 2);
});
