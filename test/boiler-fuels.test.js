const assert = require('node:assert/strict');
const test = require('node:test');

globalThis.HTMLElement = class {};
let HeatingPanel;
globalThis.customElements = { get: () => undefined, define: (_, cls) => { HeatingPanel = cls; } };
require('../src/components.js');
require('../src/panel-core.js');
require('../src/designer-model.js');
const { HC, HeatingPanelLib: Lib, HPDesigner: D } = globalThis;

test('bilingual palette entries create variants of the same version-1 boiler', () => {
  const ed = new D.Editor(D.blankLayout());
  for (const [fuel, title, german, keyword] of [
    ['pellet', 'Pellet boiler', 'Pelletkessel', 'Pelletsheizung'],
    ['wood gasification', 'Wood gasification boiler', 'Holzvergaser', 'Scheitholzkessel'],
  ]) {
    const part = `boiler:${fuel}`;
    assert.equal(D.TITLES[part], title);
    assert.equal(D.SUBTITLES[part], german);
    for (const query of [title, german, keyword]) {
      assert.deepEqual(D.filterPalette(query).map(({ id, types }) => [id, types]), [['energy', [part]]]);
    }
    const id = ed.addComponent(part, 200, 200);
    assert.deepEqual(ed.component(id).props, { fuel, on: `$${id}`, side: 'right', tFlow: `$${id}_flow` });
    assert.equal(ed.component(id).type, 'boiler');
  }
  assert.equal(JSON.parse(ed.exportText()).version, 1);
});

test('switching boiler fuel in the designer preserves fitted ports and connected routes', () => {
  for (const side of ['left', 'right']) for (const grid of [5, 10, 20]) {
    const ed = new D.Editor(D.blankLayout());
    ed.grid = grid;
    const id = ed.addComponent('boiler', 350, 240);
    if (side === 'left') ed.mirror(id);
    const ports = () => ed.portsOf(ed.component(id));
    const before = ports();
    for (const { ref, point: [x, y] } of before) {
      assert.equal(y % grid, 0);
      const tee = ed.addComponent('junction', x + (side === 'left' ? -140 : 140), y);
      ed.connect(ref, `${tee}.port`);
    }
    assert.equal(ed.pipes.length, 2);
    const pipes = JSON.stringify(ed.pipes);
    const routes = ed.pipes.map((_, i) => ed.route(i));
    for (const fuel of D.SCHEMA.boiler.find(([key]) => key === 'fuel')[2]) {
      ed.setProp(id, 'fuel', fuel);
      assert.deepEqual(ports(), before);
      assert.equal(JSON.stringify(ed.pipes), pipes);
      assert.deepEqual(ed.pipes.map((_, i) => ed.route(i)), routes);
    }
  }
});

test('solid-fuel artwork renders optional readings and distinguishes firing from water flow', () => {
  const pellet = HC.boiler({ fuel: 'pellet', pelletLevel: 0 });
  assert.match(pellet, /data-pellet-store[\s\S]*>0%<\/text>[\s\S]*data-pellet-auger/);
  assert.match(HC.boiler({ fuel: 'pellet', pelletLevel: 140 }), />100%<\/text>/);
  assert.match(HC.boiler({ fuel: 'pellet', pelletLevel: null }), />–<\/text>/);
  assert.doesNotMatch(HC.boiler({ fuel: 'pellet' }), />[\d–]+%?<\/text>/);
  const gasifier = (props) => HC.boiler({ fuel: 'wood gasification', ...props });
  const wood = gasifier({ burnPhase: 'Burning_out', tFlue: 181, power: 20500, flow: true });
  assert.match(wood, /data-wood-fill-door[\s\S]*data-wood-firebox/);
  assert.match(wood, />Burning out<\/text>/);
  assert.match(wood, />Flue 181 °C<\/text>/);
  assert.match(wood, />20\.50 kW<\/text>/);
  assert.match(wood, /class="hc-flow"/);
  assert.doesNotMatch(wood, /class="hc-flick"/);
  assert.match(gasifier({ on: true, burnPhase: 'Heating-up' }), />Heating up<\/text>[\s\S]*class="hc-flick"/);
  assert.match(gasifier({ on: true, burnPhase: 'burning' }), />Burning<\/text>/);
  assert.doesNotMatch(gasifier({ on: true, fault: true }), /class="hc-flick"/);
  assert.match(gasifier({ tFlue: null, burnPhase: 'unknown' }), />Flue –<\/text><text[^>]+>–<\/text>/);
  assert.doesNotMatch(gasifier({}), /Flue|>–<\/text>/);
  assert.match(HC.boiler(), />Oil boiler<\/text>/);
  assert.match(HC.boiler({ fuel: 'gas' }), />Gas boiler<\/text>/);
});

test('panel slots filter fuel telemetry and resolve real entity units and phase mappings', () => {
  const components = [
    { id: 'pellet', type: 'boiler', props: { fuel: 'pellet', pelletLevel: '$pellets' } },
    { id: 'wood', type: 'boiler', props: { fuel: 'wood gasification', on: '$on', tFlue: '$flue', burnPhase: '$phase', power: '$output' } },
  ];
  const slots = Lib.deriveSlots({ components });
  const states = {
    pellets: { state: '35', attributes: { unit_of_measurement: '%' } },
    on: { state: 'on', attributes: {} },
    flue: { state: '356', attributes: { unit_of_measurement: '°F' } },
    phase: { state: 'Abbrand', attributes: {} },
    output: { state: '20.5', attributes: { unit_of_measurement: 'kW' } },
  };
  for (const [key, kind, id] of [
    ['pellets', 'percent', 'sensor.pellets'], ['flue', 'temperature', 'sensor.flue'],
    ['phase', 'state', 'input_text.phase'], ['output', 'power', 'sensor.output'],
  ]) {
    assert.equal(slots.get(key).kind, kind);
    assert.equal(slots.get(key).optional, true);
    assert.ok(Lib.KINDS[kind].test(id, states[key]));
  }
  assert.equal(slots.get('on').optional, false);
  const wood = components[1];
  wood.props.burnPhase = { $: 'phase', map: { Abbrand: 'burning' } };
  const panel = Object.assign(Object.create(HeatingPanel.prototype), { _state: (key) => states[key] });
  const draw = (c) => HC.boiler(panel._props(c, new Map()));
  assert.match(draw(components[0]), />35%<\/text>/);
  const art = draw(wood);
  assert.match(art, />Flue 180 °C<\/text>/);
  assert.match(art, />Burning<\/text>/);
  assert.match(art, />20\.50 kW<\/text>/);
  states.flue.state = 'unavailable';
  assert.match(draw(wood), />Flue –<\/text>/);
});
