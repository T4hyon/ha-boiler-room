const assert = require('node:assert/strict');
const test = require('node:test');

globalThis.HTMLElement = class {};
globalThis.customElements = { get: () => true };
require('../src/components.js');
require('../src/panel-core.js');
require('../src/designer-model.js');
const D = globalThis.HPDesigner;
const { Editor, blankLayout, housingFrame } = D;

function twoPipeTee() {
  return new Editor({
    ...blankLayout(),
    components: [
      { id: 'pump', type: 'pump', x: 100, y: 100 },
      { id: 'tee', type: 'junction', x: 300, y: 140 },
      { id: 'valve', type: 'valve2', x: 500, y: 290 },
    ],
    pipes: [
      { from: 'pump.out', to: 'tee.port', via: [[240, 140]] },
      { from: 'tee.port', to: 'valve.in', via: [[300, 240], [300, 340], [440, 340]] },
    ],
  });
}

test('deleting a two-pipe tee preserves the route and ordered waypoints as one undo step', () => {
  const ed = twoPipeTee();
  const original = ed.exportText();
  const [a, b] = [ed.route(0), ed.route(1)];
  ed.sel = ['c:tee'];
  ed.deleteSelection();
  assert.equal(ed.component('tee'), null);
  assert.deepEqual(ed.pipes, [{ from: 'pump.out', to: 'valve.in', via: [[240, 140], [300, 140], [300, 240], [300, 340], [440, 340]] }]);
  assert.deepEqual(ed.route(0), a.concat(b.slice(1)));
  assert.deepEqual(new Editor(JSON.parse(ed.exportText())).route(0), ed.route(0));
  assert.equal(ed.undoStack.length, 1);
  assert.ok(ed.undo());
  assert.equal(ed.exportText(), original);
  assert.ok(ed.redo());
  assert.equal(ed.pipes.length, 1);
});

test('joins same-facing pipe ends in route order and keeps the first pipe settings', () => {
  for (const flip of [0, 1]) {
    const ed = twoPipeTee();
    const style = { kind: 'water', active: { $: 'on', eq: true }, radius: 25, hopRadius: 4, extra: 'retain' };
    ed.edit(() => {
      Object.assign(ed.pipes[0], style);
      Object.assign(ed.pipes[1], { kind: 'pipe', active: '$other', radius: 0 });
      // A pipe between the two legs in draw order should not be moved or changed.
      ed.pipes.splice(1, 0, { pts: [[0, 20], [100, 20]] });
    });
    ed.reverse(flip ? 2 : 0);
    ed.sel = ['c:tee'];
    ed.deleteSelection();
    const via = [[240, 140], [300, 140], [300, 240], [300, 340], [440, 340]];
    const ends = flip ? { from: 'pump.out', to: 'valve.in', via } : { from: 'valve.in', to: 'pump.out', via: via.reverse() };
    assert.deepEqual(ed.pipes, [{ ...style, ...ends }, { pts: [[0, 20], [100, 20]] }]);
    assert.ok(ed.route(0));
  }
});

test('a joined pipe keeps explicit bends and a corner tee, while router corners stay automatic', () => {
  const ed = twoPipeTee();
  ed.edit(() => { delete ed.pipes[1].via; });
  const route = ed.route(0).concat(ed.route(1).slice(1));
  ed.sel = ['c:tee'];
  ed.deleteSelection();
  assert.deepEqual(ed.pipes, [{ from: 'pump.out', to: 'valve.in', via: [[240, 140], [300, 140], [300, 340, 'auto']] }]);
  assert.deepEqual(ed.route(0), route);
  ed.moveBy(['valve'], -260, 0);
  assert.deepEqual(ed.pipes, [{ from: 'pump.out', to: 'valve.in', via: [[240, 140], [300, 140]] }]);
});

test('splitting a straight run and deleting the tee gives back a pipe that re-routes', () => {
  const plain = () => new Editor({ ...twoPipeTee().doc, pipes: [{ from: 'pump.out', to: 'valve.in' }] });
  for (const [dx, dy] of [[-260, 0], [0, -250]]) {
    const ed = plain(), never = plain();
    const route = ed.route(0);
    const tee = ed.splitPipe(0, [260, 140]);
    ed.sel = [`c:${tee}`];
    ed.deleteSelection();
    assert.deepEqual(ed.route(0), route);
    assert.ok(ed.pipes[0].via.every(D.isAuto));
    ed.moveBy(['valve'], dx, dy);
    never.moveBy(['valve'], dx, dy);
    assert.deepEqual(ed.pipes, [{ from: 'pump.out', to: 'valve.in' }]);
    assert.deepEqual(ed.route(0), never.route(0));
  }
});

test('deleting a branch or explicitly deleting a leg does not join the remaining pipes', () => {
  for (const branch of [false, true]) {
    const ed = twoPipeTee();
    if (branch) {
      ed.addComponent('pump', 100, 330);
      ed.connect('pump_1.out', 'tee.port');
    }
    ed.sel = branch ? ['c:tee'] : ['c:tee', 'p:0'];
    ed.deleteSelection();
    assert.equal(ed.pipes.length, 0);
    assert.equal(ed.component('tee'), null);
  }
});

test('joining a selected chain of tees removes all dangling references', () => {
  const ed = twoPipeTee();
  assert.ok(ed.splitPipe(0, [260, 140]));
  ed.sel = ['c:tee', 'c:tee_1'];
  ed.deleteSelection();
  assert.equal(ed.pipes.length, 1);
  assert.equal(ed.pipes[0].from, 'pump.out');
  assert.equal(ed.pipes[0].to, 'valve.in');
  assert.deepEqual(ed.route(0), [[180, 140], [300, 140], [300, 340], [500, 340]]);
});

test('joins legacy tee legs without changing the layout schema', () => {
  for (const mixed of [false, true]) {
    const ed = twoPipeTee();
    const first = ed.route(0), second = ed.route(1);
    ed.edit((d) => {
      if (!mixed) d.pipes[0] = { pts: first };
      d.pipes[1] = { pts: second.slice().reverse() };
    });
    ed.sel = ['c:tee'];
    ed.deleteSelection();
    assert.deepEqual(ed.pipes, [{ pts: mixed ? [first[0], [240, 140], ...second] : first.concat(second.slice(1)) }]);
    assert.equal(JSON.parse(ed.exportText()).version, 1);
  }
});

test('joining a tee chain through a legacy route keeps fixed points fixed and auto bends automatic, in either order', () => {
  for (const order of [['teeA', 'teeB'], ['teeB', 'teeA']]) {
    const at = { teeA: [300, 140], teeB: [300, 400] };
    const ed = new Editor({
      ...blankLayout(),
      components: [
        { id: 'pump', type: 'pump', x: 100, y: 100 },
        ...order.map((id) => ({ id, type: 'junction', x: at[id][0], y: at[id][1] })),
        { id: 'valve', type: 'valve2', x: 500, y: 450 },
      ],
      pipes: [
        { from: 'pump.out', to: 'teeA.port', via: [[240, 140]] },
        { pts: [[300, 140], [360, 140], [360, 400], [300, 400]] },
        { from: 'teeB.port', to: 'valve.in', via: [[440, 500]] },
      ],
    });
    ed.sel = ['c:teeA', 'c:teeB'];
    ed.deleteSelection();
    const fixed = [[240, 140], [360, 140], [360, 400], [300, 400]];
    assert.deepEqual(ed.pipes, [{ from: 'pump.out', to: 'valve.in', via: [...fixed, [300, 500, 'auto'], [440, 500]] }]);
    assert.deepEqual(ed.route(0), [[180, 140], [360, 140], [360, 400], [300, 400], [300, 500], [500, 500]]);
    ed.moveBy(['valve'], 0, 40);
    assert.deepEqual(ed.pipes, [{ from: 'pump.out', to: 'valve.in', via: [...fixed, [440, 500]] }]);
  }
});

test('reconnecting either end to a tank nozzle, tee or fixed port changes only that end and is undoable', () => {
  const ed = twoPipeTee();
  ed.addComponent('tank', 700, 100);
  ed.setProp('tank_1', 'ports', { supply: { side: 'left', at: 0.4 } });
  ed.addComponent('junction', 620, 340);
  for (const [end, ref] of [['to', 'tank_1.port.supply'], ['from', 'tee_1.port'], ['from', 'valve.out']]) {
    const before = ed.pipes[0], expected = { ...before, [end]: ref }, steps = ed.undoStack.length;
    const original = ed.exportText();
    assert.ok(ed.reconnect(0, end, ref));
    assert.deepEqual(ed.pipes[0], expected);
    assert.ok(ed.route(0));
    assert.equal(ed.undoStack.length, steps + 1);
    assert.ok(ed.undo());
    assert.equal(ed.exportText(), original);
  }
  const original = ed.exportText();
  assert.equal(ed.reconnect(0, 'to', 'pump.out'), false);
  assert.equal(ed.reconnect(0, 'from', 'tank_1.port.unknown'), false);
  assert.equal(ed.exportText(), original);
});

test('resize snaps moved housing edges, leaves contents still, and recomputes what moves with the frame', () => {
  const ed = twoPipeTee();
  const id = ed.addComponent('housing', 80, 60);
  const frame = housingFrame(ed.component(id));
  const route = ed.exportText();
  assert.deepEqual(ed.contents(ed.component(id)).map((c) => c.id), ['pump', 'tee']);
  const parts = ed.components.slice(0, -1).map(({ x, y }) => [x, y]);
  const pipes = JSON.stringify(ed.pipes);
  const steps = ed.undoStack.length;

  ed.beginGesture();
  ed.resizeHousing(id, frame, 'se', 140, 50);
  ed.resizeHousing(id, frame, 'se', 283, 248);
  ed.endGesture();
  const next = housingFrame(ed.component(id));
  assert.deepEqual(next, { x: 80, y: 76, w: 520, h: 404 });
  assert.deepEqual(ed.components.slice(0, -1).map(({ x, y }) => [x, y]), parts);
  assert.equal(JSON.stringify(ed.pipes), pipes);
  assert.deepEqual(ed.dragPlan([id]).comps.map((c) => c.id), [id, 'pump', 'tee', 'valve']);
  assert.equal(ed.undoStack.length, steps + 1);
  assert.ok(ed.undo());
  assert.equal(ed.exportText(), route);
  assert.ok(ed.redo());
  assert.deepEqual(housingFrame(ed.component(id)), next);
});

test('resize holds the opposite corner, clamps to the minimum and can be cancelled', () => {
  const ed = new Editor(blankLayout());
  const id = ed.addComponent('housing', 100, 100);
  const frame = housingFrame(ed.component(id));
  const original = ed.exportText();
  ed.beginGesture();
  ed.resizeHousing(id, frame, 'nw', 500, 500);
  assert.deepEqual(housingFrame(ed.component(id)), { x: 310, y: 246, w: 30, h: 30 });
  ed.cancelGesture();
  assert.equal(ed.exportText(), original);
  ed.resizeHousing(id, frame, 'w', 23.5, 37, { snap: false });
  assert.deepEqual(housingFrame(ed.component(id)), { x: 123.5, y: 116, w: 216.5, h: 160 });
});

test('a snapped top-edge resize keeps the housing on the grid, so a snapped move keeps its contents on it', () => {
  const ed = twoPipeTee();
  const id = ed.addComponent('housing', 80, 60);
  ed.beginGesture();
  ed.resizeHousing(id, housingFrame(ed.component(id)), 'n', 0, -13);
  ed.endGesture();
  assert.deepEqual(housingFrame(ed.component(id)), { x: 80, y: 66, w: 240, h: 170 });
  assert.equal(ed.component(id).y % ed.grid, 0);
  ed.moveBy([id], 0, 20, { snap: true });
  assert.deepEqual([ed.component(id).y, ed.component('pump').y, ed.component('tee').y], [70, 120, 160]);
});

test('press intent: empty drag selects, modifiers toggle or pan', () => {
  const { pressIntent } = D;
  assert.equal(pressIntent({}), 'marquee');
  assert.equal(pressIntent({ shiftKey: true }), 'marquee-add');
  assert.equal(pressIntent({ ctrlKey: true }), 'pan');
  assert.equal(pressIntent({ metaKey: true }), 'pan');
  assert.equal(pressIntent({ space: true }), 'pan');
  assert.equal(pressIntent({ space: true, onPart: true }), 'pan');
  assert.equal(pressIntent({ button: 1 }), 'pan');
  assert.equal(pressIntent({ button: 1, onPart: true }), 'pan');
  assert.equal(pressIntent({ button: 2 }), null);
  assert.equal(pressIntent({ button: 2, space: true }), null);
  assert.equal(pressIntent({ onPart: true }), 'part');
  for (const k of ['shiftKey', 'ctrlKey', 'metaKey']) assert.equal(pressIntent({ [k]: true, onPart: true }), 'toggle');
});

test('a selection box selects the parts completely inside it', () => {
  const ed = twoPipeTee();
  ed.edit(() => ed.components.push({ id: 'box', type: 'housing', x: 80, y: 60, props: { w: 300, h: 140 } }));
  const all = { x: -1000, y: -1000, w: 3000, h: 3000 };
  assert.deepEqual(ed.componentsIn(all).sort(), ['c:box', 'c:pump', 'c:tee', 'c:valve']);
  assert.deepEqual(ed.componentsIn({ x: 280, y: 120, w: 40, h: 40 }), ['c:tee']);
  // Partly covered parts stay out.
  const pump = D.bbox(ed.component('pump'));
  assert.deepEqual(ed.componentsIn({ x: pump.x + 1, y: pump.y, w: pump.w, h: pump.h }), []);
  assert.deepEqual(ed.componentsIn({ x: 0, y: 0, w: 1, h: 1 }), []);
});
