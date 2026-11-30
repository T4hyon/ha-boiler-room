const assert = require('node:assert/strict');
const test = require('node:test');
require('../src/components.js');
const { routeWithHops } = globalThis.HC;

const pipe = (...pts) => ({ pts });
const horizontal = (y) => pipe([0, y], [100, y]);
const vertical = (x) => pipe([x, 0], [x, 100]);

test('default corners stay sharp and isolated hops keep the original radius and side', () => {
  const pipes = [vertical(50), pipe([100, 40], [0, 40], [0, 100])];
  assert.deepEqual(routeWithHops(pipes), [
    'M50 0 L50 100',
    'M100 40 L59 40 A9 9 0 0 0 41 40 L0 40 L0 100',
  ]);
});

test('rounded corners use at most half of each adjoining segment, with the sweep for each turn', () => {
  const p = pipe([0, 0], [40, 0], [40, 12], [70, 12]);
  assert.equal(routeWithHops([p], { cornerRadius: 30 })[0],
    'M0 0 L34 0 A6 6 0 0 1 40 6 L40 6 A6 6 0 0 0 46 12 L70 12');
  const reverse = pipe(...p.pts.slice().reverse());
  assert.equal(routeWithHops([reverse], { cornerRadius: 30 })[0],
    'M70 12 L46 12 A6 6 0 0 1 40 6 L40 6 A6 6 0 0 0 34 0 L0 0');
});

test('close crossings (including duplicates) form one bridge over the whole group', () => {
  // Draw in a different order than the crosses, and include an extra point in the same straight run.
  const pipes = [vertical(58), vertical(40), vertical(49), vertical(49), vertical(90), pipe([0, 50], [44, 50], [100, 50])];
  assert.equal(routeWithHops(pipes).at(-1),
    'M0 50 L31 50 A9 9 0 0 1 40 41 L58 41 A9 9 0 0 1 67 50 L81 50 A9 9 0 0 1 99 50 L100 50');
  assert.equal(routeWithHops([horizontal(49), horizontal(40), vertical(50)])[2],
    'M50 0 L50 31 A9 9 0 0 1 59 40 L59 49 A9 9 0 0 1 50 58 L50 100');
});

test('a merged bridge keeps the single-hop height over every crossed pipe, whatever the gap', () => {
  for (const gap of [10, 24, 60, 80]) {
    const [x1, x2] = [10, 10 + gap];
    const style = { bridgeMerge: gap };
    const cross = (...lines) => routeWithHops(lines, style).at(-1);
    assert.equal(cross(vertical(x1), vertical(x2), horizontal(50)),
      `M0 50 L1 50 A9 9 0 0 1 ${x1} 41 L${x2} 41 A9 9 0 0 1 ${x2 + 9} 50 L100 50`);
    assert.equal(cross(vertical(x1), vertical(x2), pipe([100, 50], [0, 50])),
      `M100 50 L${x2 + 9} 50 A9 9 0 0 0 ${x2} 41 L${x1} 41 A9 9 0 0 0 1 50 L0 50`);
    assert.equal(cross(horizontal(x1), horizontal(x2), vertical(50)),
      `M50 0 L50 1 A9 9 0 0 1 59 ${x1} L59 ${x2} A9 9 0 0 1 50 ${x2 + 9} L50 100`);
    assert.equal(cross(horizontal(x1), horizontal(x2), pipe([50, 100], [50, 0])),
      `M50 100 L50 ${x2 + 9} A9 9 0 0 0 59 ${x2} L59 ${x1} A9 9 0 0 0 50 1 L50 0`);
  }
  // A lone hop reaches the same height on the same side.
  assert.equal(routeWithHops([vertical(50), horizontal(50)])[1], 'M0 50 L41 50 A9 9 0 0 1 59 50 L100 50');
  assert.equal(routeWithHops([horizontal(50), vertical(50)])[1], 'M50 0 L50 41 A9 9 0 0 1 50 59 L50 100');
});

test('layout settings and individual overrides are independent and honor zero', () => {
  const style = { cornerRadius: 6, hopRadius: 4, bridgeMerge: 5 };
  const pts = [[0, 50], [90, 50], [90, 80]];
  const paths = (p, options = style) => routeWithHops([vertical(40), vertical(45), { pts, p }], options).at(-1);
  assert.equal(paths({}), 'M0 50 L36 50 A4 4 0 0 1 40 46 L45 46 A4 4 0 0 1 49 50 L84 50 A6 6 0 0 1 90 56 L90 80');
  assert.equal(paths({ radius: 0, hopRadius: 2, bridgeMerge: 0 }),
    'M0 50 L38 50 A2 2 0 0 1 42 50 L43 50 A2 2 0 0 1 47 50 L90 50 L90 80');
  assert.equal(paths({ radius: 3, hopRadius: 0 }), 'M0 50 L87 50 A3 3 0 0 1 90 53 L90 80');
  // With merging disabled, overlapping requested hops shrink rather than running backward.
  assert.equal(paths({ radius: 0, bridgeMerge: 0 }),
    'M0 50 L37.5 50 A2.5 2.5 0 0 1 42.5 50 L42.5 50 A2.5 2.5 0 0 1 47.5 50 L90 50 L90 80');
  assert.equal(paths({ radius: 0, hopRadius: 2 }, { hopRadius: 1 }),
    'M0 50 L38 50 A2 2 0 0 1 40 48 L45 48 A2 2 0 0 1 47 50 L90 50 L90 80');
});

test('bridges fit near bends or ends, and both routes keep the crossing on a straight leg', () => {
  const corner = pipe([0, 50], [60, 50], [60, 90]);
  assert.equal(routeWithHops([vertical(49), corner], { cornerRadius: 20 }).at(-1),
    'M0 50 L40 50 A9 9 0 0 1 58 50 L58 50 A2 2 0 0 1 60 52 L60 90');
  assert.equal(routeWithHops([corner, vertical(49)], { cornerRadius: 20 })[0],
    'M0 50 L49 50 A11 11 0 0 1 60 61 L60 90');
  assert.equal(routeWithHops([vertical(3), horizontal(50)]).at(-1),
    'M0 50 L0.5 50 A2.5 2.5 0 0 1 5.5 50 L100 50');
});

test('a later pipe crossing between merged crossings meets the earlier pipe on its line', () => {
  const [,, main, later] = routeWithHops([vertical(40), vertical(58), horizontal(50), vertical(49)]);
  assert.equal(main, 'M0 50 L31.5 50 A8.5 8.5 0 0 1 48.5 50 L49.5 50 A8.5 8.5 0 0 1 66.5 50 L100 50');
  assert.equal(later, 'M49 0 L49 41 A9 9 0 0 1 49 59 L49 100');
  // Off-centre and against the axis, the nearer hop shrinks to keep the crossing clear.
  const [,, up, across] = routeWithHops([horizontal(40), horizontal(60), pipe([50, 100], [50, 0]), horizontal(45)], { bridgeMerge: 30 });
  assert.equal(up, 'M50 100 L50 69 A9 9 0 0 0 50 51 L50 44.5 A4.5 4.5 0 0 0 50 35.5 L50 0');
  assert.equal(across, 'M0 45 L41 45 A9 9 0 0 1 59 45 L100 45');
});

test('endpoint contacts do not hop and keep tees clear between nearby crossings', () => {
  const tee = pipe([45, 50], [45, 70]);
  const [,, main, branch] = routeWithHops([vertical(40), vertical(50), horizontal(50), tee], { bridgeMerge: 20 });
  assert.equal(main, 'M0 50 L35.5 50 A4.5 4.5 0 0 1 44.5 50 L45.5 50 A4.5 4.5 0 0 1 54.5 50 L100 50');
  assert.equal(branch, 'M45 50 L45 70');
  const [, corner] = routeWithHops([pipe([50, 30], [50, 50]), pipe([0, 50], [50, 50], [50, 80])], { cornerRadius: 20 });
  assert.equal(corner, 'M0 50 L50 50 L50 80');
});
