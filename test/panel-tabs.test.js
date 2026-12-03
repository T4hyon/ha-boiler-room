const assert = require('node:assert/strict');
const test = require('node:test');

// The real <heating-panel> element with a minimal shadow-root fixture: tabs, addresses,
// breadcrumb, gates and tiles, and the settings window.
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
            hidden: true, innerHTML: '', textContent: '', value: '', style: {}, focus() {}, setSelectionRange() {},
            getBoundingClientRect: () => ({ left: 0, top: 0 }), querySelector: () => null,
            scrollLeft: 0, scrollTop: 0, scrollWidth: 1000, offsetWidth: 100,
          });
          if (id === 'setup-parts') {
            const children = new Map();
            Object.assign(nodes.get(id), {
              classList: { add() {} }, addEventListener() {},
              querySelector(selector) {
                if (!children.has(selector)) children.set(selector, {
                  value: '', innerHTML: '', checked: false, addEventListener(type, cb) { this[type] = cb; },
                  querySelectorAll: () => [], getRootNode: () => ({}),
                });
                return children.get(selector);
              },
            });
          }
        }
        return nodes.get(id);
      },
    };
  }
};
globalThis.customElements = { get: () => undefined, define: (_, cls) => { HeatingPanel = cls; } };
globalThis.requestAnimationFrame = () => 1;
// Browser history and HA's router, as far as the panel uses them.
const pushed = [], fired = [];
globalThis.history = { state: null, pushState(state, _title, url) { this.state = state; pushed.push([state, url]); }, go(n) { pushed.push(['go', n]); } };
globalThis.window = { dispatchEvent: (e) => fired.push(e.type) };
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } };
require('../src/components.js');
require('../src/panel-core.js');

const drawing = (title, components) => ({ version: 1, title, width: 400, height: 300, components, pipes: [] });
const project = () => ({
  version: 1, home: 'home',
  tabs: [{ id: 'home', title: 'Home', drawing: 'overview' }, { id: 'central', title: 'Central station', icon: 'mdi:fire', drawing: 'plant' }],
  drawings: {
    overview: drawing('Overview', [{ id: 'tile_1', type: 'tile', x: 10, y: 10, props: { tab: 'central', rows: [{ label: 'Flow', value: '$flow' }], status: '$pump' } }]),
    plant: drawing('Plant', [
      { id: 'pump', type: 'pump', x: 10, y: 10, props: { on: '$pump' } },
      { id: 'gate_home', type: 'gate', x: 200, y: 10, props: { tab: 'home', value: '$pressure' } },
    ]),
  },
});
const states = {
  'sensor.flow': { state: '122.0', attributes: { unit_of_measurement: '°F' } },
  'sensor.pressure': { state: '1500', attributes: { unit_of_measurement: 'mbar' } },
  'switch.pump': { state: 'on', attributes: {} },
  'sensor.hp': { state: '1.5', attributes: { unit_of_measurement: 'kW' } },
};
const bindings = { flow: 'sensor.flow', pressure: 'sensor.pressure', pump: 'switch.pump' };
const comp = (cid) => ({ dataset: { cid }, classList: { contains: (name) => name === 'comp' } });

function open(cfg = {}, route = { prefix: '/heating', path: '' }) {
  const panel = new HeatingPanel();
  panel.hass = { states, user: { is_admin: true }, callWS: async (msg) => { panel.ws = msg; } };
  panel.route = route;
  const snapshot = { layout: project(), bindings, ...cfg };
  panel._setCfg({ project: window.HeatingPanelLib.isProject(snapshot.layout), ...snapshot });
  panel._render();
  return panel;
}

test('setup Parts scopes rows to the tab, tracks live state and selects the component', () => {
  const panel = open();
  const section = panel.$('setup-parts'), list = section.querySelector('ul');
  section.open = true;
  panel._onClick({ composedPath: () => [{ dataset: { action: 'setup' } }] });
  panel._render();
  assert.match(list.innerHTML, /data-part="tile_1"/);
  assert.doesNotMatch(list.innerHTML, /data-part="pump"/);
  const toggle = section.querySelector('input[type=checkbox]');
  toggle.checked = true;
  toggle.change();
  assert.match(list.innerHTML, /No matching parts/);
  panel.hass = { ...panel.hass, states: { ...states, 'sensor.flow': { ...states['sensor.flow'], state: 'unavailable' } } };
  panel._render();
  assert.match(list.innerHTML, /sensor.flow is unavailable/);
  panel._go('central');
  panel._render();
  assert.match(list.innerHTML, /data-part="pump"/);
  assert.doesNotMatch(list.innerHTML, /data-part="tile_1"/);
  list.click({ target: { closest: () => ({ dataset: { part: 'pump' } }) } });
  panel._render();
  assert.match(panel.$('assign').innerHTML, /pump · pump/);
  assert.match(panel.$('card').innerHTML, /class="outline sel" x="4" y="4"/);
});

test('setup Parts flags a slot that a pipe requires, as the setup outline does', () => {
  const layout = project();
  layout.drawings.plant.components.push({ id: 'shower', type: 'consumer', x: 100, y: 200, props: { kind: 'shower', flow: '$shower_flow' } });
  layout.drawings.plant.pipes.push({ pts: [[0, 0], [10, 0]], kind: 'water', active: { $: 'shower_flow', gt: 0 } });
  const panel = open({ layout }, { prefix: '/heating', path: '/central' });
  const section = panel.$('setup-parts'), list = section.querySelector('ul');
  section.open = true;
  section.querySelector('input[type=checkbox]').checked = true;
  panel._onClick({ composedPath: () => [{ dataset: { action: 'setup' } }] });
  panel._render();
  assert.equal(panel._compStatus().shower, 'missing');
  assert.match(list.innerHTML, /data-part="shower">(?:(?!<\/button>).)*Unlinked required slot: shower_flow\./s);
});

test('setup Parts shows the tab on screen as soon as the entity picker closes', () => {
  const panel = open();
  const section = panel.$('setup-parts'), list = section.querySelector('ul');
  section.open = true;
  panel._onClick({ composedPath: () => [{ dataset: { action: 'setup' } }] });
  panel._render();
  assert.match(list.innerHTML, /data-part="tile_1"/);
  panel._onClick({ composedPath: () => [{ dataset: { pick: 'flow' } }] });
  assert.equal(section.hidden, true);
  panel._go('central');
  panel._render();
  panel._onClick({ composedPath: () => [{ dataset: { action: 'back' } }] });
  assert.equal(section.hidden, false);
  assert.match(list.innerHTML, /data-part="pump"/);
  assert.doesNotMatch(list.innerHTML, /data-part="tile_1"/);
});

test('a part picked from Parts is scrolled into view above the narrow-screen setup sheet', (t) => {
  const panel = open();
  const section = panel.$('setup-parts'), list = section.querySelector('ul'), side = panel.$('side');
  section.open = true;
  panel._onClick({ composedPath: () => [{ dataset: { action: 'setup' } }] });
  panel._render();
  // Narrow screen: the sheet is fixed to the bottom and 533 px tall. Either .content or the
  // page itself may scroll, so the reserved space must travel with the scroll request.
  let sheet = 'fixed';
  globalThis.getComputedStyle = (el) => ({ position: el === side ? sheet : 'static' });
  t.after(() => { delete globalThis.getComputedStyle; });
  side.getBoundingClientRect = () => ({ left: 0, top: 327, height: 533 });
  const scrolls = [];
  panel.$('card').querySelector = (selector) => selector !== '.outline.sel' ? null : {
    style: {}, scrollIntoView(opts) { scrolls.push({ marginBottom: this.style.scrollMarginBottom, ...opts }); },
  };
  const pick = (part) => { list.click({ target: { closest: () => ({ dataset: { part } }) } }); panel._render(); };
  pick('tile_1');
  assert.deepEqual(scrolls, [{ marginBottom: '533px', block: 'center', inline: 'center' }]);
  panel._render();
  assert.equal(scrolls.length, 1, 'only picking from the list scrolls');
  sheet = 'static'; // wide screen: the side panel sits beside the drawing
  pick('tile_1');
  assert.deepEqual(scrolls[1], { marginBottom: undefined, block: 'center', inline: 'center' });
});

test('a project shows a tab bar; the address picks the tab, the home tab is the default', () => {
  let panel = open();
  assert.equal(panel._cur.id, 'home');
  assert.equal(panel.$('tabs').hidden, false);
  assert.match(panel.$('tabs').innerHTML, /class="tab active" data-view="home"[^>]*>Home</);
  assert.match(panel.$('tabs').innerHTML, /data-view="central"[^>]*>Central station</);

  panel = open({}, { prefix: '/heating', path: '/central' });
  assert.equal(panel._cur.id, 'central');
  assert.match(panel.$('card').innerHTML, /data-cid="gate_home"/);

  panel = open({}, { prefix: '/heating', path: '/gone' });
  assert.equal(panel._cur.id, 'home');
  assert.match(panel.$('banner').innerHTML, /There is no tab "gone"; showing Home\./);
});

test('the panel draws a junction with one pipe as an open end cap, facing on', () => {
  const layout = { ...drawing('x', [{ id: 'pump', type: 'pump', x: 10, y: 10 }, { id: 'end', type: 'junction', x: 200, y: 50 }]), pipes: [{ from: 'pump.out', to: 'end.port' }] };
  const panel = open({ layout });
  assert.deepEqual(panel._cur.openEnds, { end: 'right' });
  assert.match(panel.$('card').innerHTML, /class="hc-cap" transform="rotate\(0\)"/);
});

test('a plain layout is one tab without a tab bar', () => {
  const panel = open({ layout: drawing('x', []) });
  assert.equal(panel.$('tabs').hidden, true);
  assert.equal(panel.$('crumbs').hidden, true);
  assert.equal(panel._cur.id, 'main');
});

test('a tile opens its tab with a history entry; the breadcrumb leads back', () => {
  pushed.length = 0; fired.length = 0;
  const panel = open();
  assert.match(panel.$('card').innerHTML, /class="comp link" data-cid="tile_1" role="link" tabindex="0" aria-label="Open Central station"/);
  panel._onClick({ composedPath: () => [comp('tile_1')] });
  assert.deepEqual(pushed, [[{ heatingPanelTrail: ['home'] }, '/heating/central']]);
  assert.deepEqual(fired, ['location-changed']);
  assert.equal(panel._cur.id, 'central');
  panel._render();
  assert.equal(panel.$('crumbs').hidden, false);
  assert.match(panel.$('crumbs').innerHTML, /data-back="1" title="Back"/);
  assert.match(panel.$('crumbs').innerHTML, /<button class="crumb" data-back="1">Home<\/button>.*<span class="here">Central station<\/span>/);

  // HA's router answers with the new route; the trail comes from the history entry.
  panel.route = { prefix: '/heating', path: '/central' };
  assert.deepEqual(panel._trail, ['home']);
  panel._onClick({ composedPath: () => [{ dataset: { back: '1' } }] });
  assert.deepEqual(pushed.at(-1), ['go', -1]);
  assert.equal(panel._cur.id, 'home');
  assert.deepEqual(panel._trail, []);
  history.state = null;
  panel.route = { prefix: '/heating', path: '' };
  assert.deepEqual(panel._trail, []);

  // A tab click starts a new trail.
  panel._onClick({ composedPath: () => [comp('tile_1')] });
  panel.route = { prefix: '/heating', path: '/central' };
  panel._onClick({ composedPath: () => [{ dataset: { view: 'home' } }] });
  assert.deepEqual(pushed.at(-1), [{ heatingPanelTrail: [] }, '/heating/home']);
});

test('the breadcrumb leads back through the history after a dialog replaced the history entry', () => {
  pushed.length = 0;
  const panel = open();
  panel._onClick({ composedPath: () => [comp('tile_1')] });
  panel.route = { prefix: '/heating', path: '/central' };
  // A more-info dialog replaces the entry's state; when it closes, HA sets the route again.
  history.state = { dialog: 'ha-more-info-dialog', open: false };
  panel.route = { prefix: '/heating', path: '/central' };
  assert.deepEqual(panel._trail, ['home'], 'the same tab keeps its breadcrumb');
  panel._onClick({ composedPath: () => [{ dataset: { back: '1' } }] });
  assert.deepEqual(pushed.at(-1), ['go', -1], 'the address goes back with the tab');

  // Another tab without a trail in its history entry has none.
  panel.route = { prefix: '/heating', path: '' };
  assert.deepEqual(panel._trail, []);
});

test('a crumb back to the tab on screen clears the breadcrumb although HA keeps the route', () => {
  pushed.length = 0;
  const panel = open({}, { prefix: '/heating', path: '/central' });
  panel._onClick({ composedPath: () => [comp('gate_home')] });
  panel.route = { prefix: '/heating', path: '/home' };
  panel._render();
  panel._onClick({ composedPath: () => [comp('tile_1')] });
  panel.route = { prefix: '/heating', path: '/central' };
  panel._render();
  assert.deepEqual(panel._trail, ['central', 'home']);
  assert.match(panel.$('crumbs').innerHTML, /data-back="2">Central station<\/button>/);
  // The first crumb goes two entries back to /heating/central: the same address, so HA
  // does not set the route again.
  panel._onClick({ composedPath: () => [{ dataset: { back: '2' } }] });
  assert.deepEqual(pushed.at(-1), ['go', -2]);
  history.state = { heatingPanelTrail: [] };
  panel._render();
  assert.equal(panel._cur.id, 'central');
  assert.deepEqual(panel._trail, []);
  assert.equal(panel.$('crumbs').hidden, true);
});

test('gates and tiles show the target tab and live values in display units', () => {
  const panel = open({ units: { temp: 'C', pressure: 'bar' } }, { prefix: '/heating', path: '/central' });
  const gate = panel._props(panel._drawing.components[1]);
  assert.deepEqual([gate.target, gate.link, gate.value, gate.unit], ['Home', true, 1.5, 'bar']);
  assert.match(panel.$('card').innerHTML, />1\.50 bar</);
  panel._go('home');
  const tile = panel._props(panel._drawing.components[0]);
  assert.equal(tile.rows[0].unit, '°C', 'a °F sensor is converted to °C internally');
  assert.ok(Math.abs(tile.rows[0].value - 50) < 1e-9);
  assert.equal(tile.status, true);
});

test('an explicit unit the panel converts shows the bound value in the display units', () => {
  const L = project();
  L.drawings.overview.components[0].props.rows = [
    { label: 'Heat pump', value: '$hp', unit: 'kW' },
    { label: 'Flow', value: '$flow', unit: '°F' },
    { label: 'Pressure', value: '$pressure', unit: 'mbar' },
    { label: 'Fixed', value: 2.5, unit: 'kW' },
  ];
  L.drawings.plant.components[1].props.unit = 'mbar';
  const panel = open({ layout: L, bindings: { ...bindings, hp: 'sensor.hp' }, units: { temp: 'C', pressure: 'bar' } });
  const rows = panel._props(panel._drawing.components[0]).rows;
  assert.deepEqual(rows.map((r) => [r.value, r.unit]), [[1500, 'W'], [50, '°C'], [1.5, 'bar'], [2.5, 'kW']]);
  assert.match(panel.$('card').innerHTML, />1\.50 kW</);
  assert.match(panel.$('card').innerHTML, />50\.0°C</);
  assert.match(panel.$('card').innerHTML, />1\.50 bar</);
  assert.match(panel.$('card').innerHTML, />2\.5 kW</, 'a fixed value keeps its unit');
  panel._go('central');
  const gate = panel._props(panel._drawing.components[1]);
  assert.deepEqual([gate.value, gate.unit], [1.5, 'bar']);
});

test('the settings turn tabs, gates and tiles off; a click then shows values instead', async () => {
  const panel = open({ settings: { tabs: false, gates: true, tiles: false }, read_only: true });
  assert.equal(panel.$('tabs').hidden, true);
  assert.doesNotMatch(panel.$('card').innerHTML, /comp link/);
  panel._onClick({ clientX: 5, clientY: 5, composedPath: () => [comp('tile_1')] });
  assert.equal(panel._cur.id, 'home');
  assert.equal(panel.$('pop').hidden, false);

  // Without tabs, other tabs show "Home › tab" so there is always a way back.
  panel._go('central');
  panel._render();
  assert.match(panel.$('crumbs').innerHTML, /<button class="crumb" data-view="home">Home<\/button>/);

  panel._onClick({ composedPath: () => [{ dataset: { action: 'settings' } }] });
  assert.equal(panel.$('dlg').hidden, false);
  assert.match(panel.$('dlg').innerHTML, /data-setting="tabs"/);
  panel._onClick({ composedPath: () => [{ dataset: { setting: 'tabs' } }] });
  await new Promise(setImmediate);
  assert.deepEqual(panel.ws, { type: 'heating_panel/set_settings', tabs: true });
  assert.equal(panel._settings.tabs, true, 'shown at once, before the integration answers');
});

test('for a plain layout the settings window explains that tabs need a project, without switches', () => {
  const panel = open({ layout: drawing('x', []), layout_file: 'heating_panel/layout.json' });
  panel._onClick({ composedPath: () => [{ dataset: { action: 'settings' } }] });
  assert.equal(panel.$('dlg').hidden, false);
  assert.doesNotMatch(panel.$('dlg').innerHTML, /data-setting=|data-action="create-project"/);
  assert.match(panel.$('dlg').innerHTML, /<code>heating_panel\/layout\.json<\/code> is one drawing, shown as one tab\. Tabs, gates and tiles need a project/);
  assert.match(panel.$('dlg').innerHTML, /<b>\+ Tab<\/b> turns the layout into a project/);
});

test('setup mode and the settings window say when panel.json hides the layout file', () => {
  const panel = open({ layout_file: 'heating_panel/panel.json', ignored_layout_file: 'heating_panel/layout.json' });
  const notice = /<code>heating_panel\/layout\.json<\/code> is not shown: <code>heating_panel\/panel\.json<\/code> exists, and the panel reads that instead\. To show the layout file, remove <code>panel\.json<\/code>/;
  assert.doesNotMatch(panel.$('banner').innerHTML, notice, 'not on the everyday view');
  panel._onClick({ composedPath: () => [{ dataset: { action: 'setup' } }] });
  panel._render();
  assert.match(panel.$('banner').innerHTML, notice);
  panel._onClick({ composedPath: () => [{ dataset: { action: 'done' } }] });
  panel._onClick({ composedPath: () => [{ dataset: { action: 'settings' } }] });
  assert.match(panel.$('dlg').innerHTML, notice);

  const plain = open();
  plain._onClick({ composedPath: () => [{ dataset: { action: 'settings' } }] });
  assert.doesNotMatch(plain.$('dlg').innerHTML, /is not shown/);

  // A panel.json that does not parse is still the project the integration reads.
  const broken = open({ layout: null, project: true, layout_file: 'heating_panel/panel.json', ignored_layout_file: 'heating_panel/layout.json',
    errors: ['heating_panel/panel.json is not valid JSON: Expecting value (line 1, column 1).'] });
  broken._onClick({ composedPath: () => [{ dataset: { action: 'settings' } }] });
  assert.match(broken.$('dlg').innerHTML, notice);
  assert.match(broken.$('dlg').innerHTML, /Saved in <code>panel\.json<\/code> for all users\./);
  assert.doesNotMatch(broken.$('dlg').innerHTML, /is one drawing, shown as one tab/);
});

test('setup mode: one slot list for all tabs; a slot names the drawings that use it', () => {
  const panel = open();
  panel._onClick({ composedPath: () => [{ dataset: { action: 'setup' } }] });
  assert.match(panel.$('assign').innerHTML, /data-pick="pressure"/, 'slots of other tabs are listed too');
  assert.equal(panel._usedBy(panel._slots.get('pump')), 'Used by Overview: tile_1; Plant: pump');
  panel._onClick({ composedPath: () => [comp('tile_1')] });
  assert.equal(panel._cur.id, 'home', 'in setup mode a tile selects instead of navigating');
  assert.match(panel.$('assign').innerHTML, /tile_1 · tile/);
});

test('the live panel draws a nozzle at every connected tank port, inline and named alike', () => {
  const tank = { id: 'buf', type: 'tank', x: 100, y: 0, props: { ports: { flow: { side: 'right', at: 0.5, label: 'VL' } } } };
  const layout = {
    version: 1, width: 400, height: 360,
    components: [tank, { id: 'a', type: 'junction', x: 20, y: 110 }, { id: 'b', type: 'junction', x: 20, y: 200 }, { id: 'c', type: 'junction', x: 350, y: 160 }],
    pipes: [
      { from: 'a.port', to: 'buf.left@0.33' }, { from: 'buf.left@.330', to: 'b.port' }, { from: 'buf.port.flow', to: 'c.port' },
      { from: 'a.port', to: 'b.port' }, { from: 'c.port', to: 'a.port' },
    ],
  };
  const panel = open({ layout: structuredClone(layout) });
  assert.deepEqual(panel._errors, []);
  const props = panel._props(panel._drawing.components[0]);
  assert.deepEqual(props.connected, ['left@0.33', 'left@.330', 'port.flow']);
  assert.deepEqual(props.ports, tank.props.ports, 'no port definitions are added');
  const nozzles = [...panel.$('card').innerHTML.matchAll(/<g transform="translate\(([-\d.e]+) ([-\d.e]+)\) scale\([\d.]+\)">\s*<g transform="rotate\(/g)].map((m) => [+m[1], +m[2]]);
  const at = (name) => window.HC.resolvePort({ ...tank, x: 0, y: 0 }, name).point;
  assert.deepEqual(nozzles, [at('port.flow'), at('left@0.33')]);
  assert.deepEqual(panel._drawing.pipes.map((p) => p.to), ['buf.left@0.33', 'b.port', 'c.port', 'b.port', 'a.port'], 'references stay as written');
});

test('the live panel marks PV and heat pump power ports only where a wire attaches', () => {
  const layout = {
    version: 1, width: 600, height: 400,
    components: [
      { id: 'sun', type: 'pv', x: 0, y: 0 },
      { id: 'hp', type: 'heatpump', x: 300, y: 100 },
      { id: 'rod', type: 'regulator', x: 60, y: 260 },
    ],
    pipes: [{ from: 'sun.out', to: 'rod.left', kind: 'wire' }],
  };
  const panel = open({ layout });
  assert.deepEqual(panel._errors, []);
  const card = panel.$('card').innerHTML;
  assert.deepEqual([...card.matchAll(/data-power-nozzle="([^"]+)"/g)].map((m) => m[1]), ['out'], 'the free PV aux output and heat pump input stay unmarked');
  const [x, y] = window.HC.resolvePort(layout.components[0], 'out').point;
  assert.ok(card.includes(`data-power-nozzle="out"><g transform="translate(${x} ${y}) scale(0.65)"`), 'the nozzle sits on the wired port');
});
