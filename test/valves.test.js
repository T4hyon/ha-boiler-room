const assert = require('node:assert/strict');
const test = require('node:test');

globalThis.HTMLElement = class {};
let HeatingPanel;
globalThis.customElements = { get: () => undefined, define: (_, cls) => { HeatingPanel = cls; } };
require('../src/components.js');
require('../src/panel-core.js');
require('../src/designer-model.js');
require('../src/sim.js');
const { HC, HeatingPanelLib: Lib, HPDesigner: D, HeatingSim } = globalThis;

const art = (type, position, props) => HC.valve({ type, position, ...props });
const chip = />[^<]*%<\/text>/;
const origin = (type, props) => ({ type, x: 0, y: 0, props });

test('binary, numeric, invalid and missing positions use distinct valve states', () => {
  for (const [value, expected] of [[true, 100], ['open', 100], ['on', 100], [false, 0], ['closed', 0], ['off', 0],
    ['35.5', 35.5], [0, 0], ['100', 100], [null, null], [NaN, null], ['unknown', null], ['unavailable', null],
    ['opening', null], [' ', null], [-1, null], [101, null]]) assert.equal(HC.valvePosition(value), expected);
  for (const type of ['ball', 'globe', 'diaphragm']) {
    assert.doesNotMatch(art(type, 'open'), chip);
    assert.doesNotMatch(art(type, 'off'), chip);
    assert.doesNotMatch(art(type, 100), chip);
    assert.doesNotMatch(art(type, 0), chip);
    assert.match(art(type, 35), />35%<\/text>/);
    assert.match(art(type, 35), /opacity="0\.45"/);
    assert.match(art(type, undefined), /fill="#353d48" stroke="#8f9bab"/);
    assert.doesNotMatch(art(type, undefined), chip);
    assert.match(art(type, null, { positionMissing: true }), />–%<\/text>/);
  }
  assert.match(art('control', 'on'), />100%<\/text>/);
  assert.match(art('control', 'closed'), />0%<\/text>/);
  assert.match(art('control', null), />–%<\/text>/);
  assert.match(HC.anglevalve({ position: 65 }), />65%<\/text>/);
  assert.equal(HC.valve2({}), HC.valve2({ open: true }), 'legacy unlinked default remains open');
});

test('type marks and actuator heads render independently without SVG IDs', () => {
  const ball = art('ball', 35);
  assert.match(ball, /r="9"/);
  assert.match(ball, /rotate\(58\.50 40 50\)/);
  assert.match(art('ball', 0), /fill="#ff4d4f" transform="rotate\(90\.00 40 50\)"/);
  assert.match(ball, /M38 27H63/);
  assert.doesNotMatch(ball, /\bid=|url\(#/);
  assert.doesNotMatch(art('ball', null), /A8\.3/);
  assert.match(art('globe', 35), /r="5\.5"/);
  assert.match(art('diaphragm', 35), /A10\.5 10\.5/);
  assert.match(art('globe', 35), /M29 24H51/);
  for (const actuator of ['manual', 'motor', 'diaphragm']) {
    const svg = art('control', 35, { actuator });
    assert.match(svg, /M17 69L59 31/);
    if (actuator === 'motor') assert.match(svg, /<rect data-outline x="27" y="7" width="26" height="18"[^>]*\/>[\s\S]*>M<\/text>/);
    else assert.doesNotMatch(svg, />M<\/text>/);
    if (actuator === 'diaphragm') assert.match(svg, /A14 14/);
  }
  const left = art('control', 35, { dir: 'left', actuator: 'motor' });
  assert.match(left, /translate\(80 0\) scale\(-1 1\)/);
  assert.match(left, /<\/g><text x="40" y="20.5"[^>]*>M<\/text>/, 'text is outside the transform');
});

test('motor letters and position chips stay upright in every valve orientation', () => {
  const dirs = ['right', 'down', 'left', 'up'];
  const mounts = [
    [HC.valve, [[40, 16], [64, 40], [40, 16], [16, 40]]],
    [HC.anglevalve, [[40, 10], [70, 40], [40, 70], [10, 40]]],
  ];
  for (const [render, centres] of mounts) for (const [i, dir] of dirs.entries()) {
    const svg = render({ dir, actuator: 'motor', position: 35 });
    const upright = svg.slice(svg.indexOf('</g>') + 4); // after the rotated artwork, including the chip group
    const labels = [...upright.matchAll(/<text x="([\d.]+)" y="([\d.]+)"([^>]*)>(M|35%)<\/text>/g)];
    assert.deepEqual(labels.map((label) => label[4]), ['M', '35%'], `${render.name} ${dir}`);
    assert.ok(labels.every((label) => !label[3].includes('transform=')));
    assert.deepEqual([+labels[0][1], +labels[0][2] - 4.5], centres[i], 'letter stays centred in the rotated motor head');
  }
});

test('native ports follow artwork in all directions, and snapped ports fit the editor grid', () => {
  const descriptors = (part) => ['in', 'out'].map((name) => {
    const { point, dir } = HC.resolvePort(part, name);
    return [...point, dir];
  });
  for (const [dir, inline, angle] of [
    ['right', [[0, 50, 'left'], [80, 50, 'right']], [[40, 80, 'down'], [80, 40, 'right']]],
    ['down', [[30, 0, 'up'], [30, 80, 'down']], [[0, 40, 'left'], [40, 80, 'down']]],
    ['left', [[80, 50, 'right'], [0, 50, 'left']], [[40, 0, 'up'], [0, 40, 'left']]],
    ['up', [[50, 80, 'down'], [50, 0, 'up']], [[80, 40, 'right'], [40, 0, 'up']]],
  ]) {
    assert.deepEqual(descriptors(origin('valve', { dir })), inline);
    assert.deepEqual(descriptors(origin('anglevalve', { dir })), angle);
  }
  assert.equal(D.canMirror(origin('anglevalve', {})), false, 'four rotations cover the angle valve');
  const ed = new D.Editor(D.blankLayout());
  ed.grid = 10;
  for (const part of ['valve:ball', 'anglevalve']) {
    const id = ed.addComponent(part, 37, 93);
    for (let i = 0; i < 4; i++) {
      assert.ok(ed.portsOf(ed.component(id)).every(({ point }) => point.every((x) => x % ed.grid === 0)));
      assert.ok(ed.rotate(id));
    }
  }
});

test('German search instantiates each preset, and changes of type and actuator keep the slot and connections', () => {
  const ed = new D.Editor(D.blankLayout());
  for (const [query, part] of [['kugel', 'valve:ball'], ['kegelventil', 'valve:globe'], ['durchgangsventil', 'valve:globe'],
    ['membranventil', 'valve:diaphragm'], ['regelventil', 'valve:control'], ['eckventil', 'anglevalve'], ['rückschlagventil', 'checkvalve']]) {
    assert.deepEqual(D.filterPalette(query).find(({ id }) => id === 'piping')?.types, [part]);
    assert.ok(D.SUBTITLES[part]);
  }
  for (const type of HC.VALVE_TYPES) {
    const c = ed.component(ed.addComponent(`valve:${type}`, 190, 80));
    assert.equal(c.type, 'valve');
    assert.equal(c.props.type, type);
    assert.equal(c.props.actuator, type === 'control' ? 'motor' : 'manual');
  }
  const from = ed.addComponent('junction', 50, 300);
  const id = ed.addComponent('valve:ball', 200, 300);
  const to = ed.addComponent('junction', 400, 300);
  const c = ed.component(id);
  ed.connect(`${from}.port`, `${id}.in`);
  ed.connect(`${id}.out`, `${to}.port`);
  const pipes = structuredClone(ed.pipes), ports = ed.portsOf(c);
  ed.setProp(id, 'type', 'diaphragm');
  ed.setProp(id, 'actuator', 'motor');
  assert.equal(c.props.position, `$${id}`);
  assert.deepEqual(ed.pipes, pipes);
  assert.deepEqual(ed.portsOf(c), ports);
  assert.equal(Lib.deriveSlots(ed.doc).get(id).kind, 'valvePosition');
  const values = new D.TestValues().sync(ed.doc);
  assert.equal(values.controlSlot(c), id);
  assert.deepEqual([values.val(id), values.cycle(id), values.cycle(id), values.cycle(id)], [100, 35, 0, 100]);
});

test('panel picker and position resolution accept a valve, switch or numeric entity', () => {
  const c = { id: 'b', ...origin('valve', { position: '$opening' }) };
  const panel = Object.create(HeatingPanel.prototype);
  panel._cfg = { bindings: {} };
  panel._hass = { states: {} };
  const get = () => panel._props(c, new Map());
  const matches = Lib.KINDS.valvePosition.test;
  function bind(id, state, attrs = {}) {
    panel._cfg.bindings.opening = id;
    panel._hass.states[id] = { state, attributes: attrs };
    assert.ok(matches(id, panel._hass.states[id]));
    return get();
  }
  assert.equal(get().position, null);
  assert.equal(get().positionMissing, false);
  assert.equal(bind('switch.b', 'on').position, true);
  assert.equal(bind('switch.b', 'unavailable').positionMissing, false);
  assert.equal(bind('valve.b', 'closed', { current_position: 0 }).position, 0);
  assert.equal(bind('valve.b', 'closing', { current_position: '30' }).position, 30);
  assert.equal(bind('valve.b', 'open').position, 'open');
  assert.equal(HC.valvePosition(bind('valve.b', 'opening').position), null);
  assert.equal(bind('valve.b', 'unavailable', { current_position: 80 }).position, null);
  assert.equal(get().positionMissing, true);
  assert.equal(bind('sensor.b', '.5', { unit_of_measurement: '%' }).position, 0.5);
  assert.equal(bind('sensor.b', 'unknown', { unit_of_measurement: '%' }).positionMissing, true);
  assert.equal(bind('input_number.b', '75').position, 75);
  assert.equal(bind('sensor.b', '35').position, 35);
  assert.equal(matches('sensor.temperature', { state: '45', attributes: { unit_of_measurement: '°C' } }), false);
  panel._cfg.bindings.opening = 'select.b';
  panel._hass.states['select.b'] = { state: 'ajar', attributes: {} };
  c.props.position = { $: 'opening', map: { ajar: 30 } };
  assert.equal(get().position, 30, 'explicit maps can translate custom open states');
  c.props.position = { $: 'opening', scale: 0.1 };
  assert.equal(bind('number.b', '650').position, 65, 'scale sees readings above 100');
  assert.equal(bind('valve.b', 'open', { current_position: 400 }).position, 40);
  c.props.position = { $: 'opening', eq: 255 };
  assert.equal(bind('input_number.b', '255').position, true, 'eq compares readings above 100 as numbers');
});

test('positions gate and scale a run of pipes without changing unrelated or legacy pipes', () => {
  const rows = [
    { from: 'mains.out', to: 'ball.in', active: '$demand', kind: 'water', speed: 1 },
    { from: 'ball.out', to: 'bend.in', kind: 'water' },
    { from: 'bend.out', to: 'tee.port', kind: 'water' },
    { from: 'tee.port', to: 'tap.in', active: true, speed: 0.55 },
    { from: 'ball.out', to: 'pv.out', kind: 'wire', active: true },
    { pts: [[0, 50], [80, 50]], active: true },
    { from: 'zone.out', to: 'boiler.in', t: 55 },
    { from: 'control.out', to: 'radiator.in', t: 55 },
    { from: 'pump.out', to: 'mixing.in', t: 55, active: '$demand' },
    { from: 'mixing.out', to: 'floor.in', t: 55 },
  ].map((p) => ({ p }));
  const valves = new Map([['ball', { position: true }], ['bend', { position: 35 }], ['control', { position: 100 }],
    ['mixing', { position: 50 }]]);
  const flow = (demand) => Lib.pipeStates(rows, valves, (v) => v === '$demand' ? demand : v);
  const live = (demand) => flow(demand).states.map(({ on }) => !!on);
  assert.deepEqual(live(true), [true, true, true, true, true, true, false, false, true, true]);
  assert.deepEqual(live(false), [false, false, false, true, true, true, false, false, false, false]);
  assert.equal(live(true)[7], false, 'an open valve without demand in its run never starts flow');
  const { states, valveColors } = flow(true);
  assert.equal(valveColors.get('ball'), HC.WATER);
  assert.equal(valveColors.get('control'), HC.tempColor(55));
  assert.equal(states[0].sp, 0.35);
  assert.equal(states[3].sp, 0.55);
  assert.deepEqual([states[8].sp, states[9].sp], [0.4, 0.4], 'a flowing run slows down with the opening');
  for (const position of ['closed', null, 0]) {
    valves.get('ball').position = position;
    assert.deepEqual(live(true), [false, false, false, true, true, true, false, false, true, true]);
  }
  valves.get('ball').position = 0.01;
  assert.ok(live(true).slice(0, 3).every(Boolean), 'every strictly positive opening flows');
});

test('a water consumer can supply demand to a valve run without explicit active bindings', () => {
  const pipes = [
    { p: { from: 'mains.out', to: 'ball.in', kind: 'water' } },
    { p: { from: 'ball.out', to: 'shower.hot', kind: 'water' } },
  ];
  const valve = { position: 100 }, valves = new Map([['ball', valve]]);
  const live = (flow) => {
    const feeds = Lib.consumerFeeds([{ c: { id: 'shower', type: 'consumer' }, p: { flow } }]);
    return Lib.pipeStates(pipes, valves, (v) => v, feeds).states.map(({ on }) => on);
  };
  assert.deepEqual(live(4), [true, true]);
  assert.deepEqual(live(0), [false, false]);
  assert.deepEqual(live(null), [false, false]);
  valve.position = 0;
  assert.deepEqual(live(4), [false, false]);
});

test('demo shows binary water and modulating heating valves, with simulator bindings', () => {
  const demo = require('../src/demo-project.json'), bindings = require('../src/sim-bindings.json');
  assert.equal(demo.drawings.water.components.find((c) => c.id === 'water_mains_valve').props.position, '$water_mains_open');
  assert.equal(demo.drawings.heating.components.find((c) => c.id === 'radiator_control_valve').props.position, '$radiator_valve_position');
  const sim = new HeatingSim();
  const entity = () => sim.entities()[bindings.radiator_valve_position];
  assert.equal(entity().state, '65');
  assert.equal(entity().attributes.unit_of_measurement, '%');
  sim.call('switch', 'turn_off', { entity_id: bindings.pump_heating });
  sim.tick();
  assert.equal(entity().state, '0');
});
