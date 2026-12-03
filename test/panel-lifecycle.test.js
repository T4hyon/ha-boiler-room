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
        if (!nodes.has(id)) {
          nodes.set(id, {
            hidden: true, innerHTML: '', value: '', style: {}, focus() {}, setSelectionRange() {}, querySelector: () => null,
            getBoundingClientRect: () => ({ left: 0, top: 0 }), scrollLeft: 0, scrollTop: 0, scrollWidth: 1000, offsetWidth: 100,
          });
          if (id === 'setup-parts') Object.assign(nodes.get(id), {
            classList: { add() {} }, addEventListener() {}, querySelector: () => ({ addEventListener() {} }),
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

const config = (components) => ({ layout: { version: 1, width: 400, height: 300, components, pipes: [] } });
const pump = { id: 'pump', type: 'pump', x: 10, y: 10, props: { on: '$pump_on' } };
const flush = () => new Promise(setImmediate);

test('panel draws scaled artwork, attached pipes and matching setup outlines', () => {
  const panel = new HeatingPanel();
  const cfg = config([{ ...pump, scale: 150 }, { id: 'target', type: 'pump', x: 200, y: 30 }]);
  cfg.layout.pipes.push({ from: 'pump.out', to: 'target.in' });
  panel.hass = { user: { is_admin: true }, states: {} };
  panel._setCfg(cfg);
  panel._setup = true;
  panel._renderSchematic();
  const html = panel.$('card').innerHTML;
  assert.match(html, /<svg x="10" y="10" width="120" height="129"[^>]+viewBox="0 0 80 86"/);
  assert.match(html, /<svg x="200" y="30" width="80" height="86"[^>]+viewBox="0 0 80 86"/);
  assert.match(html, /d="M130 70 L200 70"/);
  assert.match(html, /class="outline missing" x="4" y="4" width="132" height="141"/);
});

test('Edit layout is admin-only and independent of read-only device mode', async () => {
  const panel = new HeatingPanel();
  const opened = [];
  globalThis.HPPanelDesigner = { open: async (target) => opened.push(target) };
  try {
    panel.hass = { user: { is_admin: false }, states: {} };
    panel._setCfg({ ...config([]), read_only: true });
    const edit = () => panel._onClick({ composedPath: () => [{ dataset: { action: 'edit-layout' } }] });
    panel._renderToolbar();
    assert.doesNotMatch(panel.$('tb').innerHTML, /Edit layout/);
    await edit();
    assert.deepEqual(opened, []);

    panel.hass = { user: { is_admin: true }, states: {} };
    panel._renderToolbar();
    assert.match(panel.$('tb').innerHTML, /Read-only/);
    assert.match(panel.$('tb').innerHTML, /Edit layout/);
    await edit();
    assert.deepEqual(opened, [panel]);
  } finally {
    delete globalThis.HPPanelDesigner;
  }
});

test('the designer module is imported only when an admin opens Edit layout', async () => {
  const panel = new HeatingPanel();
  const designer = 'globalThis.HPPanelDesigner = { open: async (target) => globalThis.designerOpened.push(target) };';
  globalThis.designerOpened = [];
  try {
    panel.panel = { config: { designer_url: `data:text/javascript,${encodeURIComponent(designer)}` } };
    const edit = () => panel._onClick({ composedPath: () => [{ dataset: { action: 'edit-layout' } }] });
    panel.hass = { user: { is_admin: false }, states: {} };
    panel._setCfg(config([]));
    panel._renderToolbar();
    assert.doesNotMatch(panel.$('tb').innerHTML, /Edit layout/);
    await edit();
    assert.equal(globalThis.HPPanelDesigner, undefined);

    panel.hass = { user: { is_admin: true }, states: {} };
    panel._renderToolbar();
    assert.match(panel.$('tb').innerHTML, /Edit layout/);
    await edit();
    assert.deepEqual(globalThis.designerOpened, [panel]);
  } finally {
    delete globalThis.HPPanelDesigner;
    delete globalThis.designerOpened;
  }
});

test('admin import previews conflicts and missing links before sending the apply token', async () => {
  const panel = new HeatingPanel();
  const messages = [];
  const bundle = { format: 'heating_panel.bindings', bindings: { heat: 'sensor.new' } };
  const empty = { add: [], overwrite: [], remove: [] };
  panel.hass = { user: { is_admin: true }, states: {}, callWS: async (msg) => {
    messages.push(msg);
    if (msg.type === 'heating_panel/transfer_catalog') return { tabs: [], drawings: [] };
    return {
      token: 'preview-token', tabs: empty, drawings: empty, panel: empty,
      bindings: { ...empty, overwrite: [{ slot: 'heat', before: 'sensor.old', after: 'sensor.new' }] },
      missing_entities: [{ slot: 'heat', entity_id: 'sensor.new' }],
    };
  } };
  panel._setCfg(config([]));
  const click = (action) => panel._onClick({ composedPath: () => [{ dataset: { action } }] });
  click('settings');
  await click('transfer');
  const dialog = panel.$('dlg');
  assert.match(dialog.innerHTML, /Include entity links/);
  assert.doesNotMatch(dialog.innerHTML, /transfer-links" checked/);

  const file = { id: 'transfer-file', dataset: {}, files: [{ name: 'bindings.json', text: async () => JSON.stringify(bundle) }] };
  panel._transferChange(file);
  await click('preview-import');
  assert.deepEqual(messages.at(-1), { type: 'heating_panel/import', bundle, mode: 'merge' });
  assert.match(dialog.innerHTML, /heat: sensor.old → sensor.new/);
  assert.match(dialog.innerHTML, /Missing on this Home Assistant/);
  panel._transferChange({ id: 'transfer-mode', dataset: {}, value: 'replace' });
  assert.doesNotMatch(dialog.innerHTML, /Apply replacement/);
  await click('preview-import');
  await click('apply-import');
  assert.deepEqual(messages.at(-2), { type: 'heating_panel/import', bundle, mode: 'replace', token: 'preview-token' });
  assert.match(dialog.innerHTML, /Import applied/);
});

test('transfer dialog lists parts left out of the download and current-project problems in a merge preview', async () => {
  const panel = new HeatingPanel();
  const empty = { add: [], overwrite: [], remove: [] };
  panel.hass = { user: { is_admin: true }, states: {}, callWS: async (msg) => {
    if (msg.type === 'heating_panel/transfer_catalog') return { tabs: [], drawings: [], problems: ['Cannot read bad.json: <broken>'] };
    return { token: 'preview-token', tabs: empty, drawings: { ...empty, add: ['home'] }, panel: empty, bindings: empty,
      missing_entities: [], problems: ['Tab home shows drawing home, which is missing or invalid.'] };
  } };
  panel._setCfg(config([]));
  const click = (action) => panel._onClick({ composedPath: () => [{ dataset: { action } }] });
  click('settings');
  await click('transfer');
  const dialog = panel.$('dlg');
  assert.match(dialog.innerHTML, /Left out of the project download:.*Cannot read bad\.json: &lt;broken&gt;/s);
  assert.match(dialog.innerHTML, /data-action="export-project"/);

  panel._transferChange({ id: 'transfer-file', dataset: {}, files: [{ name: 'backup.json', text: async () => '{}' }] });
  await click('preview-import');
  assert.match(dialog.innerHTML, /Problems in the current project:.*Tab home shows drawing home/s);
  assert.match(dialog.innerHTML, /data-action="apply-import"/);
});

test('the import dialog suggests Replace while the demo project is shown', async () => {
  const messages = [];
  const empty = { add: [], overwrite: [], remove: [] };
  const open = (layout) => {
    const panel = new HeatingPanel();
    panel.hass = { user: { is_admin: true }, states: {}, callWS: async (msg) => {
      messages.push(msg);
      if (msg.type === 'heating_panel/transfer_catalog') return { tabs: [], drawings: [], problems: [] };
      return { token: 't', tabs: empty, drawings: empty, panel: empty, bindings: empty, missing_entities: [], problems: [] };
    } };
    panel._setCfg({ project: true, layout });
    return panel;
  };
  const drawing = { version: 1, width: 100, height: 100, components: [], pipes: [] };
  const project = { version: 1, tabs: [{ id: 'home', drawing: 'home' }], drawings: { home: drawing } };
  const draftsOnly = JSON.stringify({ format: 'heating_panel.project', panel: { version: 1, tabs: [] }, drawings: { draft: drawing } });
  for (const [layout, text, mode] of [[{ ...project, demo: true }, '{}', 'replace'], [project, '{}', 'merge'],
    [{ ...project, demo: true }, draftsOnly, 'merge']]) {
    const panel = open(layout);
    const click = (action) => panel._onClick({ composedPath: () => [{ dataset: { action } }] });
    click('settings');
    await click('transfer');
    panel._transferChange({ id: 'transfer-file', dataset: {}, files: [{ name: 'backup.json', text: async () => text }] });
    await flush();
    await click('preview-import');
    assert.equal(messages.at(-1).mode, mode);
  }
});

test('layout style and pipe overrides render on the same path as the flow dots', () => {
  const panel = new HeatingPanel();
  panel.hass = { states: {} };
  const cfg = config([]);
  cfg.layout.pipeStyle = { cornerRadius: 8, hopRadius: 5, bridgeMerge: 20 };
  cfg.layout.pipes = [
    { pts: [[30, 0], [30, 100]] },
    { pts: [[45, 0], [45, 100]] },
    { pts: [[0, 30], [100, 30], [100, 80]], radius: 4, active: true },
  ];
  panel._setCfg(cfg);
  panel._render();
  const path = 'M0 30 L25 30 A5 5 0 0 1 30 25 L45 25 A5 5 0 0 1 50 30 L96 30 A4 4 0 0 1 100 34 L100 80';
  const card = panel.$('card').innerHTML;
  assert.match(card, /data-cid="pipe2" class="pipe live"/);
  assert.equal(card.split(`d="${path}"`).length - 1, 4);
  assert.ok(card.match(/<path class="hc-flow"[^>]*>/)?.[0].includes(`d="${path}"`));

  cfg.layout.pipes[2].radius = -1;
  cfg.layout.pipeStyle.hopRadius = 'wide';
  panel._setCfg(cfg);
  panel._render();
  assert.match(panel.$('banner').innerHTML, /pipeStyle:.*hopRadius.*non-negative/);
  assert.match(panel.$('banner').innerHTML, /pipes\[2\]:.*radius.*non-negative/);
  assert.ok(panel.$('card').innerHTML.includes('M0 30 L21 30 A9 9 0 0 1 30 21 L45 21 A9 9 0 0 1 54 30 L92 30 A8 8 0 0 1 100 38 L100 80'));
});

test('layout reload dismisses a picker for a removed slot and clears a removed selection', () => {
  const panel = new HeatingPanel();
  panel.hass = { states: {} };
  panel._setCfg(config([pump]));

  const click = (dataset) => panel._onClick({ composedPath: () => [{ dataset }] });
  click({ action: 'setup' });
  panel._onClick({ composedPath: () => [{ dataset: { cid: 'pump' }, classList: { contains: (name) => name === 'comp' } }] });
  click({ pick: 'pump_on' });
  assert.match(panel.$('assign').innerHTML, /Search entities/);

  panel._setCfg(config([{ ...pump, id: 'new_pump', props: { on: '$new_slot' } }]));
  assert.doesNotMatch(panel.$('assign').innerHTML, /Search entities|All inputs/);
  assert.match(panel.$('assign').innerHTML, /data-pick="new_slot"/);
});

test('clicks outside setup mode show values even when the layout has a null component entry', () => {
  const panel = new HeatingPanel();
  panel.hass = { states: {} };
  panel._setCfg({ ...config([null, pump]), read_only: true });
  assert.ok(panel._errors.some((e) => /not an object/.test(e)));

  const pop = panel.$('pop');
  panel._onClick({ clientX: 20, clientY: 20, composedPath: () => [{ dataset: { cid: 'pump' }, classList: { contains: (name) => name === 'comp' } }] });
  assert.equal(pop.hidden, false);
  assert.match(pop.innerHTML, /<h4>Pump<\/h4>/);

  pop.hidden = true;
  panel._onClick({ clientX: 20, clientY: 20, composedPath: () => [{ dataset: { slot: 'pump_on' } }] });
  assert.equal(pop.hidden, false);
});

test('meter click always shows read-only values and gracefully omits unavailable history', async () => {
  const panel = new HeatingPanel();
  const messages = [];
  const now = new Date();
  const id = 'sensor.register';
  panel.hass = {
    states: { [id]: { state: '128437', attributes: { unit_of_measurement: 'L' }, last_updated: now.toISOString() } },
    config: { time_zone: 'UTC' },
    callWS: async (msg) => { messages.push(msg); return { [id]: [{ start: +now, change: .245 }] }; },
  };
  const meter = { id: 'm', type: 'meter', x: 10, y: 10, more: 'register', props: { reading: '$register', flow: 0 } };
  panel._setCfg({ ...config([meter]), read_only: false, bindings: { register: id } });
  const pop = panel.$('pop'), nodes = new Map();
  pop.querySelector = (k) => {
    if (!nodes.has(k)) nodes.set(k, { innerHTML: '' });
    return nodes.get(k);
  };
  const clickMeter = () => panel._onClick({ clientX: 20, clientY: 20,
    composedPath: () => [{ dataset: { cid: 'm' }, classList: { contains: (name) => name === 'comp' } }] });
  clickMeter();
  await flush();
  assert.equal(pop.hidden, false);
  assert.match(pop.querySelector('.meter-rows').innerHTML, /128\.437 m³/);
  assert.match(pop.querySelector('.meter-rows').innerHTML, /0\.0 L\/min/);
  assert.match(pop.querySelector('.meter-history').innerHTML, /Last 7 days/);
  assert.match(pop.querySelector('.meter-history').innerHTML, /0\.245 m³/);
  assert.deepEqual(messages[0].units, { volume: 'm³' });
  assert.deepEqual(messages[0].statistic_ids, [id]);
  panel.hass.callWS = async () => { throw new Error('Recorder unavailable'); };
  nodes.clear();
  clickMeter();
  await flush();
  assert.match(pop.querySelector('.meter-rows').innerHTML, /128\.437 m³/);
  assert.equal(pop.querySelector('.meter-history').innerHTML, '');
});

test('a meter opened during a reader error shows the bound register dimmed and recovers when the error clears', () => {
  const panel = new HeatingPanel();
  const at = new Date(Date.now() - 3600000).toISOString();
  const register = { state: '128.437', attributes: { unit_of_measurement: 'm³' }, last_updated: at };
  panel.hass = { states: { 'sensor.register': register, 'binary_sensor.problem': { state: 'on', attributes: {}, last_updated: at } } };
  const meter = { id: 'm', type: 'meter', x: 10, y: 10, props: { reading: '$register', error: '$problem', flow: 6 } };
  panel._setCfg({ ...config([meter]), bindings: { register: 'sensor.register', problem: 'binary_sensor.problem' } });
  panel._render();
  let card = panel.$('card').innerHTML;
  assert.match(card, /<g opacity="0.55">[\s\S]*00128<tspan fill="#79c9f3">\.437/);
  assert.match(card, /Read error/);
  assert.doesNotMatch(card, /class="hc-rot hc-spin"/);

  panel.hass = { states: { 'sensor.register': register, 'binary_sensor.problem': { state: 'off', attributes: {}, last_updated: at } } };
  panel._render();
  card = panel.$('card').innerHTML;
  assert.match(card, /<g opacity="1">[\s\S]*00128<tspan fill="#79c9f3">\.437/);
  assert.doesNotMatch(card, /Read error/);
  assert.match(card, /6\.0 L\/min/);
});

test('meter freshness is opt-in and follows the newest scan, status or register time', () => {
  const ago = (s) => new Date(Date.now() - s * 1000).toISOString();
  const render = (props, states) => {
    const panel = new HeatingPanel();
    panel.hass = { states: { 'sensor.register': { state: '128.437', attributes: { unit_of_measurement: 'm³' }, last_updated: ago(7200) }, ...states } };
    const meter = { id: 'm', type: 'meter', x: 10, y: 10, props: { reading: '$register', flow: 0, ...props } };
    panel._setCfg({ ...config([meter]), bindings: { register: 'sensor.register', scan: 'sensor.scan', problem: 'sensor.status' } });
    panel._render();
    return /Stale/.test(panel.$('card').innerHTML) ? 'stale' : 'fresh';
  };
  assert.equal(render({}, {}), 'fresh', 'an unchanged register is not stale without an opt-in window');
  assert.equal(render({ freshness: 900 }, {}), 'stale');
  assert.equal(render({ freshness: 900, scan: '$scan' }, { 'sensor.scan': { state: ago(60), attributes: {}, last_updated: ago(7200) } }), 'fresh');
  assert.equal(render({ freshness: 900, scan: '$scan' }, { 'sensor.scan': { state: ago(7200), attributes: {}, last_updated: ago(7200) } }), 'stale');
  assert.equal(render({ freshness: 900, scan: '$scan' }, { 'sensor.scan': { state: 'unavailable', attributes: {}, last_updated: ago(60) } }), 'stale');
  assert.equal(render({ freshness: 900, error: { $: 'problem', eq: 'error' } }, { 'sensor.status': { state: 'no error', attributes: {}, last_updated: ago(60) } }), 'fresh');
  assert.equal(render({ freshness: 900 }, { 'sensor.register': { state: '128.437', attributes: { unit_of_measurement: 'm³' }, last_updated: ago(7200), last_reported: ago(60) } }), 'fresh');
});

test('well level from a centimetre sensor is shown in metres', () => {
  const panel = new HeatingPanel();
  panel.hass = { states: { 'sensor.depth': { state: '280', attributes: { unit_of_measurement: 'cm' } } } };
  const well = { id: 'w', type: 'watersource', x: 10, y: 10, props: { kind: 'well', level: '$depth' } };
  panel._setCfg({ ...config([well]), bindings: { depth: 'sensor.depth' } });
  panel._render();
  assert.match(panel.$('card').innerHTML, />2\.8 m</);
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
