const assert = require('node:assert/strict');
const test = require('node:test');

// Load the same scripts as the browser, without mounting the custom element.
globalThis.HTMLElement = class {};
globalThis.customElements = { get: () => true };
require('../src/components.js');
require('../src/panel-core.js');
const { resolvePort, routePorts, routeWithHops } = globalThis.HC;
const { prepareLayout, validateLayout, deriveSlots } = globalThis.HeatingPanelLib;
const port = (x, y, dir = null) => ({ point: [x, y], dir });
const symbol = (type, props = {}, x = 100, y = 200) => ({ type, props, x, y });
const layout = (components, pipes) => ({ version: 1, width: 400, height: 400, components, pipes });
const junction = (id, x, y) => ({ id, type: 'junction', x, y });

// True if two routes share a stretch of pipe, not just a point.
function sharesSegment(a, b) {
  const segments = (pts) => pts.slice(1).map((q, i) => [pts[i], q]);
  return segments(a).some(([p, q]) => segments(b).some(([r, s]) => {
    const vertical = p[0] === q[0], other = r[0] === s[0];
    if (vertical !== other || (vertical ? p[0] !== r[0] : p[1] !== r[1])) return false;
    const k = vertical ? 1 : 0;
    const lo = Math.max(Math.min(p[k], q[k]), Math.min(r[k], s[k])), hi = Math.min(Math.max(p[k], q[k]), Math.max(r[k], s[k]));
    return hi > lo;
  }));
}

function segmentDirections(pts) {
  return pts.slice(1).map(([x, y], i) => {
    const [px, py] = pts[i];
    assert.ok((x === px) !== (y === py), 'segments must be nonzero and orthogonal');
    return x === px ? (y > py ? 'down' : 'up') : (x > px ? 'right' : 'left');
  });
}

test('automatic routing prefers straight, L and Z and takes a detour if ports face away', () => {
  assert.deepEqual(routePorts(port(0, 0, 'right'), port(100, 0, 'left')), [[0, 0], [100, 0]]);
  assert.deepEqual(routePorts(port(0, 0, 'right'), port(100, 50, 'up')), [[0, 0], [100, 0], [100, 50]]);
  assert.deepEqual(routePorts(port(0, 0, 'right'), port(100, 50, 'left')), [[0, 0], [50, 0], [50, 50], [100, 50]]);
  const detour = routePorts(port(0, 0, 'left'), port(100, 0, 'right'));
  const dirs = segmentDirections(detour);
  assert.equal(dirs[0], 'left');
  assert.equal(dirs.at(-1), 'left');
  assert.ok(dirs.includes('up') || dirs.includes('down'));
  assert.deepEqual(detour.at(-1), [100, 0]);
});

test('waypoints steer the route in order without overriding either port direction', () => {
  assert.deepEqual(routePorts(port(0, 0, 'right'), port(100, 100, 'right'), [[120, 0], [120, 100]]),
    [[0, 0], [120, 0], [120, 100], [100, 100]]);
  const detour = routePorts(port(0, 0, 'right'), port(40, 0, 'right'), [[75, 0]]);
  const dirs = segmentDirections(detour);
  assert.ok(detour.some(([x, y]) => x === 75 && y === 0));
  assert.equal(dirs[0], 'right');
  assert.equal(dirs.at(-1), 'left');
  const reverse = { left: 'right', right: 'left', up: 'down', down: 'up' };
  assert.ok(dirs.every((dir, i) => !i || dir !== reverse[dirs[i - 1]]));
});

test('collinear waypoints do not hide a pipe crossing', () => {
  const pts = routePorts(port(0, 50, 'right'), port(100, 50, 'left'), [[50, 50]]);
  const [, crossing] = routeWithHops([{ pts: [[50, 0], [50, 100]] }, { pts }]);
  assert.match(crossing, /A9 9/);
});

test('pump rotation changes both the port position and outward direction', () => {
  const expected = {
    right: [port(100, 240, 'left'), port(180, 240, 'right')],
    down: [port(140, 200, 'up'), port(140, 280, 'down')],
    left: [port(180, 240, 'right'), port(100, 240, 'left')],
    up: [port(140, 280, 'down'), port(140, 200, 'up')],
  };
  for (const [dir, [input, output]] of Object.entries(expected)) {
    assert.deepEqual(resolvePort(symbol('pump', { dir }), 'in'), input);
    assert.deepEqual(resolvePort(symbol('pump', { dir }), 'out'), output);
  }
  const pump = { ...symbol('pump', { dir: 'up' }), id: 'pump' };
  const hx = { ...symbol('hx', { mirror: true }, 0, 50), id: 'heat_exchanger' };
  const { pipes, errors } = prepareLayout(layout([pump, hx], [{ from: 'pump.out', to: 'heat_exchanger.primaryIn' }]));
  assert.deepEqual(errors, []);
  assert.deepEqual(pipes[0].pts, [[140, 200], [140, 85], [130, 85]]);
});

test('mirrored symbols and left-facing boilers expose ports on the correct side', () => {
  assert.deepEqual(resolvePort(symbol('hx'), 'primaryIn'), port(100, 235, 'left'));
  assert.deepEqual(resolvePort(symbol('hx', { mirror: true }), 'primaryIn'), port(230, 235, 'right'));
  assert.deepEqual(resolvePort(symbol('hx', { mirror: true }), 'secondaryIn'), port(100, 315, 'left'));
  assert.deepEqual(resolvePort(symbol('tap', { mirror: true }), 'in'), port(170, 230, 'right'));
  assert.deepEqual(resolvePort(symbol('boiler'), 'flow'), port(256, 312, 'right'));
  assert.deepEqual(resolvePort(symbol('boiler', { side: 'left' }), 'return'), port(100, 356, 'left'));
});

test('radiator and collector port presets place connections on the same or opposite sides', () => {
  const at = (type, props) => Object.fromEntries(['in', 'out'].map((n) => [n, resolvePort(symbol(type, props), n)]));
  // Defaults keep the existing layouts: radiator diagonal, collector on the right.
  assert.deepEqual(at('radiator', {}), { in: port(100, 236, 'left'), out: port(280, 286, 'right') });
  assert.deepEqual(at('radiator', { connect: 'opposite', side: 'left' }), at('radiator', {}));
  assert.deepEqual(at('radiator', { side: 'right' }), { in: port(280, 236, 'right'), out: port(100, 286, 'left') });
  assert.deepEqual(at('radiator', { connect: 'same' }), { in: port(100, 236, 'left'), out: port(100, 286, 'left') });
  assert.deepEqual(at('radiator', { connect: 'same', side: 'right' }), { in: port(280, 236, 'right'), out: port(280, 286, 'right') });
  assert.deepEqual(at('collector', {}), { in: port(256, 358, 'right'), out: port(256, 236, 'right') });
  assert.deepEqual(at('collector', { side: 'left' }), { in: port(100, 358, 'left'), out: port(100, 236, 'left') });
  assert.deepEqual(at('collector', { connect: 'opposite' }), { in: port(100, 358, 'left'), out: port(256, 236, 'right') });
  assert.deepEqual(at('collector', { connect: 'opposite', side: 'left' }), { in: port(256, 358, 'right'), out: port(100, 236, 'left') });
  // Invalid presets resolve no port, so validation reports the pipes instead of guessing.
  assert.equal(resolvePort(symbol('radiator', { connect: 'diagonal' }), 'in'), null);
  assert.equal(resolvePort(symbol('collector', { side: 'top' }), 'out'), null);
});

test('the radiator and collector draw their connection stubs on the preset sides', () => {
  const stubs = (svg) => [...svg.matchAll(/d="M(\d+) (\d+)H(\d+)"/g)].map((m) => m.slice(1).map(Number));
  assert.deepEqual(stubs(HC.radiator({})), [[2, 36, 12], [168, 86, 178]]);
  assert.deepEqual(stubs(HC.radiator({ connect: 'same', side: 'right' })), [[168, 36, 178], [168, 86, 178]]);
  assert.deepEqual(stubs(HC.collector({})), [[140, 36, 156], [140, 158, 156]]);
  assert.deepEqual(stubs(HC.collector({ connect: 'opposite', side: 'left' })), [[0, 36, 10], [140, 158, 156]]);
  // An invalid preset still draws, with the default layout.
  assert.deepEqual(stubs(HC.collector({ connect: 42 })), stubs(HC.collector({})));
});

test('a pipe on a radiator follows its port preset', () => {
  const rad = { ...symbol('radiator', { connect: 'same', side: 'right' }, 0, 0), id: 'rad' };
  const pump = { ...symbol('pump', {}, 300, 46), id: 'pump' };
  const { pipes, errors } = prepareLayout(layout([rad, pump], [{ from: 'rad.out', to: 'pump.in' }]));
  assert.deepEqual(errors, []);
  assert.deepEqual(pipes[0].pts, [[180, 86], [300, 86]]);
});

test('tank ports follow the tank body, coil geometry and heater flange', () => {
  const props = { w: 200, h: 400, coils: [{}, { side: 'right', y: 0.5, turns: 2, pitch: 12 }], heater: { side: 'right' } };
  const tank = symbol('tank', props);
  assert.deepEqual(resolvePort(tank, 'left@0.33'), port(130, 342, 'left'));
  assert.deepEqual(resolvePort(tank, 'bottom@0.5'), port(230, 610, 'down'));
  assert.deepEqual(resolvePort(tank, 'left@0'), port(194, 210, 'left')); // curved shoulder
  assert.deepEqual(resolvePort(tank, 'coil1.in'), port(130, 330, 'left'));
  assert.deepEqual(resolvePort(tank, 'coil1.out'), port(130, 370, 'left'));
  assert.deepEqual(resolvePort(tank, 'coil2.in'), port(330, 410, 'right'));
  assert.deepEqual(resolvePort(tank, 'coil2.out'), port(330, 434, 'right'));
  assert.deepEqual(resolvePort(symbol('tank', { coils: [{}] }), 'coil1.out'), port(130, 435, 'left'));
  assert.deepEqual(resolvePort(tank, 'heater'), port(359, 378, 'right'));

  tank.id = 'buffer';
  const { pipes, errors } = prepareLayout(layout([tank, junction('tee', 380, 434)], [
    { from: 'buffer.coil2.out', to: 'tee.port' }, { pts: [[380, 434], [380, 480]] },
  ]));
  assert.deepEqual(errors, []);
  assert.deepEqual(pipes[0].pts, [[330, 434], [380, 434]]);
});

test('explicit junctions join pipes without a hop, but unrelated crossings still hop', () => {
  const { pipes, errors } = prepareLayout(layout([
    junction('tee', 60, 50), { ...symbol('tap', {}, 120, 20), id: 'tap' },
  ], [
    { pts: [[0, 50], [60, 50]] },
    { from: 'tee.port', to: 'tap.in' },
    { pts: [[60, 0], [60, 50]] },
    { pts: [[90, 10], [90, 100]] },
  ]));
  assert.deepEqual(errors, []);
  const paths = routeWithHops(pipes);
  assert.deepEqual(paths.slice(0, 3), ['M0 50 L60 50', 'M60 50 L120 50', 'M60 0 L60 50']);
  assert.match(paths[3], /A9 9/);
});

test('a branch never leaves or enters a junction along a pipe already attached there', () => {
  const pump = { ...symbol('pump', {}, 0, 160), id: 'pump' };
  const mag = { ...symbol('vessel', {}, 100, 0), id: 'mag' };
  const mag2 = { ...symbol('vessel', {}, 60, 0), id: 'mag2' };
  const tee = junction('tee', 200, 200);

  const main = { from: 'pump.out', to: 'tee.port' }, toVessel = { from: 'tee.port', to: 'mag.port' };
  for (const order of [[main, toVessel], [toVessel, main]]) {
    const leaving = prepareLayout(layout([pump, tee, mag], order));
    assert.deepEqual(leaving.errors, []);
    assert.deepEqual(leaving.pipes.map(({ p }) => p), order);
    const route = (p) => leaving.pipes.find((x) => x.p === p).pts;
    assert.deepEqual(route(main), [[80, 200], [200, 200]]);
    assert.deepEqual(route(toVessel), [[200, 200], [200, 172], [142, 172], [142, 144]]);
  }

  const upperPump = { ...symbol('pump', {}, 0, 0), id: 'pump' };
  const steered = { from: 'pump.out', to: 'tee.port', via: [[120, 40], [120, 200]] };
  for (const order of [[steered, toVessel], [toVessel, steered]]) {
    const result = prepareLayout(layout([upperPump, tee, mag], order));
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.pipes.map(({ p }) => p), order);
    const route = (p) => result.pipes.find((x) => x.p === p).pts;
    assert.deepEqual(route(steered), [[80, 40], [120, 40], [120, 200], [200, 200]]);
    assert.deepEqual(route(toVessel), [[200, 200], [200, 172], [142, 172], [142, 144]]);
  }

  const fixed = { pts: [[200, 200], [100, 200]] };
  for (const pipes of [[fixed, { from: 'mag.port', to: 'tee.port' }], [{ from: 'mag.port', to: 'tee.port' }, fixed]]) {
    const arriving = prepareLayout(layout([tee, mag], pipes));
    assert.deepEqual(arriving.errors, []);
    assert.equal(sharesSegment(...arriving.pipes.map(({ pts }) => pts)), false);
  }

  const siblings = prepareLayout(layout([pump, tee, mag, mag2], [
    { from: 'pump.out', to: 'tee.port' }, { from: 'tee.port', to: 'mag.port' }, { from: 'tee.port', to: 'mag2.port' },
  ]));
  assert.deepEqual(siblings.errors, []);
  const routes = siblings.pipes.map(({ pts }) => pts);
  for (const [a, b] of [[0, 1], [0, 2], [1, 2]]) assert.equal(sharesSegment(routes[a], routes[b]), false, `pipes ${a} and ${b}`);
});

test('unconnected required ports are warnings; power wires and variable tank ports are optional', () => {
  const L = layout([
    { ...symbol('pump', {}, 0, 0), id: 'pump' },
    { ...symbol('valve2', {}, 200, -10), id: 'v' },
    { ...symbol('heatpump', {}, 0, 200), id: 'hp' },
    { ...symbol('pv', {}, 300, 200), id: 'pv' },
    { ...symbol('regulator', {}, 300, 0), id: 'reg' },
    { ...symbol('tank', { coils: [{}], heater: {} }, 500, 0), id: 'buffer' },
  ], [
    { from: 'pump.out', to: 'v.in' },
    { pts: [[0, 334], [-40, 334]] },
  ]);
  const { errors, warnings } = prepareLayout(L);
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings, [
    'port "pump.in": open end; no pipe is connected.',
    'port "v.out": open end; no pipe is connected.',
    'port "hp.return": open end; no pipe is connected.',
  ]);
  assert.deepEqual(validateLayout(L).warnings, warnings);
});

test('component ids must not contain a dot, and references split at the first dot', () => {
  const tank = { ...symbol('tank', { coils: [{}] }), id: 'a' };
  const pump = { ...symbol('pump', {}, 0, 0), id: 'a.coil1' };
  const tee = junction('tee', 60, 435);
  const { errors, pipes } = prepareLayout(layout([tank, pump, tee], [
    { from: 'a.coil1.out', to: 'tee.port' }, { pts: [[60, 435], [60, 500]] },
  ]));
  assert.deepEqual(errors, [
    'components[1] "a.coil1": "id" must not contain "."; port references such as "pump.out" split at the first dot.',
  ]);
  assert.deepEqual(pipes[0].pts, [[130, 435], [60, 435]]);
});

test('layout validation reports both bad endpoints, invalid waypoints and an open junction end', () => {
  const L = layout([
    junction('dead_end', 60, 50),
    { ...symbol('tank', { w: 100 }), id: 'buffer' },
  ], [
    { from: 'buffer.coil1.out' },
    { from: 'missing.out', to: 'buffer.right@1.1' },
    { from: 'dead_end.port', to: 'buffer.right@0.5', via: [[null, 3]] },
    { pts: [[60, 0], [60, 50]] },
  ]);
  const { fatal, errors, pipes } = prepareLayout(L);
  assert.equal(fatal, false);
  assert.deepEqual(errors, [
    'pipes[0]: unknown port "buffer.coil1.out" at "from".',
    'pipes[0]: open end: missing "to" port.',
    'pipes[1]: unknown port "missing.out" at "from".',
    'pipes[1]: unknown port "buffer.right@1.1" at "to".',
    'pipes[2]: "via" must be a list of [x, y] points.',
  ]);
  // One pipe at a junction is an intentional open end: a warning, drawn with an end cap.
  const warnings = ['junction "dead_end": open end; only one pipe is connected.'];
  assert.deepEqual(validateLayout(L), { fatal, errors, warnings });
  assert.deepEqual(prepareLayout(L).views[0].openEnds, { dead_end: 'down' });
  assert.deepEqual(pipes.map(({ i }) => i), [3]);
});

test('absolute points retain their exact route and bindings, while malformed pipes do not render', () => {
  const p = { pts: [[0, 0], [100, 0], [100, 50]], active: '$relay', kind: 'wire' };
  const L = layout([], [p, null, { pts: [[10, 10], [20, 20]] }, { pts: p.pts, from: 'a.out' }]);
  const { pipes, errors } = prepareLayout(L);
  assert.deepEqual(routeWithHops(pipes), ['M0 0 L100 0 L100 50']);
  assert.equal(deriveSlots(L).get('relay').kind, 'binary');
  assert.match(errors[0], /pipes\[1\].*not an object/);
  assert.match(errors[1], /pipes\[2\].*diagonal/);
  assert.match(errors[2], /pipes\[3\].*use either/);
  assert.deepEqual(validateLayout(layout([], {})), { fatal: false, errors: ['"pipes" must be a list.'], warnings: [] });
});

test('demo has no layout errors and preserves the twelve pipe hops', () => {
  const demo = require('../src/demo-project.json');
  const { errors, warnings, views } = prepareLayout(demo);
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings, []);
  assert.deepEqual(views.map((v) => [v.id, v.drawingId]), [['home', 'home'], ['heating', 'heating'], ['water', 'water']]);
  const heating = demo.drawings.heating, { pipes } = views[1];
  assert.equal(pipes.length, heating.pipes.length);
  // The cold-water inlet ends at a gate to the water tab, on the line it always took.
  const inlet = pipes.find(({ p }) => p.from === 'gate_mains.port');
  assert.deepEqual(inlet.pts, [[250, 670], [240, 670], [240, 590]]);
  assert.equal(inlet.p.kind, 'water');
  assert.equal(routeWithHops(pipes.filter(({ p }) => p.kind !== 'water')).flatMap((d) => d.match(/ A/g) || []).length, 12);
  // The water tab feeds the fresh-water station through a gate back to the heating tab.
  assert.ok(views[2].pipes.some(({ p }) => p.kind === 'water' && p.to === 'gate_fws.port'));
});
