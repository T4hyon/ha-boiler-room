const assert = require('node:assert/strict');
const test = require('node:test');

// The standalone designer and the Home Assistant panel use the same inventory.
globalThis.HTMLElement = class {};
globalThis.customElements = { get: () => true };
require('../src/components.js');
require('../src/panel-core.js');
require('../src/designer-model.js');
const { prepareDrawing, drawingParts, partSlotIssue, filterParts } = globalThis.HeatingPanelLib;
const { Editor } = globalThis.HPDesigner;
const part = (id, type, props = {}, x = 20) => ({ id, type, props, x, y: 30 });
const drawing = (components, pipes = []) => ({ version: 1, width: 800, height: 600, components, pipes });
const inventory = (layout) => drawingParts(layout, prepareDrawing(layout));
const issueText = (row) => row.issues.map((m) => m.text).join('\n');

test('parts list orders by type and label and searches name, type, ID and problems', () => {
  const parts = inventory(drawing([
    part('z2', 'pump', { label: 'Zone 2' }), part('frame', 'housing'), part('z1', 'pump', { label: 'Zone 1' }),
  ]));
  assert.deepEqual(parts.map(({ name, type, id }) => [name, type, id]), [
    ['frame', 'housing', 'frame'], ['Zone 1', 'pump', 'z1'], ['Zone 2', 'pump', 'z2'],
  ]);
  assert.deepEqual(filterParts(parts, 'Z2 pump ZONE', true).map((p) => p.id), ['z2']);
  assert.deepEqual(filterParts(parts, ' OPEN end ', false).map((p) => p.id), ['z1', 'z2']);
  assert.deepEqual(filterParts(parts, 'frame', true), []);
});

test('component and adjacent pipe diagnostics retain their severity and attribution', () => {
  const layout = drawing([
    part('gate', 'gate', { tab: 'missing' }), part('p', 'pump', { labelPos: 'somewhere' }),
    part('tee', 'junction', {}, 240), part('q', 'pump', {}, 300),
    part('q', 'pump', { label: 'Duplicate' }, 400), part('bad', 'invented'),
  ], [{ from: 'p.out', to: 'tee.port' }, { from: 'q.in', to: 'p.typo' }, { from: 'gate.port' }]);
  const parts = inventory(layout), at = (i) => parts.find((p) => p.i === i);
  assert.match(issueText(at(0)), /unknown target tab.*\n.*open end: missing "to"/);
  assert.equal(at(0).issues[0].level, 'error');
  assert.match(issueText(at(1)), /unknown labelPos/);
  assert.match(issueText(at(1)), /unknown port "p.typo"/);
  assert.match(issueText(at(1)), /port "p.in": open end/);
  assert.doesNotMatch(issueText(at(1)), /"p.out": open end/);
  assert.match(issueText(at(2)), /junction "tee": open end/);
  assert.match(issueText(at(3)), /unknown port "p.typo"/);
  assert.match(issueText(at(4)), /duplicate id/);
  assert.equal(at(4).target, null);
  assert.match(issueText(at(5)), /unknown type/);
});

test('absolute pipes satisfy fixed ports; unconnected optional ports are ignored', () => {
  const h = part('heat', 'heatpump');
  const pipes = ['flow', 'return'].map((name) => {
    const [x, y] = globalThis.HC.resolvePort(h, name).point;
    return { pts: [[0, y], [x, y]] };
  });
  assert.deepEqual(inventory(drawing([h], pipes))[0].issues, []);
});

test('only HA state context produces entity problems, including optional and more slots', () => {
  const parts = inventory(drawing([
    { ...part('tile', 'tile', { tab: 'main', title: 'Water', rows: [{ value: { avg: ['$temp', { $: 'stale' }] } }, { value: '$absent' }, { value: '$live' }], status: '$status' }), more: 'details' },
    { ...part('text', 'text', { text: 'Readout' }), more: 'live' },
  ]));
  const bindings = { stale: 'sensor.stale', absent: 'sensor.absent', status: 'binary_sensor.status', live: 'sensor.live' };
  const states = { 'sensor.stale': { state: 'unknown' }, 'binary_sensor.status': { state: 'unavailable' }, 'sensor.live': { state: '12' } };
  assert.doesNotMatch(issueText(filterParts(parts, 'tile', false)[0]), /slot|sensor/);
  const matches = filterParts(parts, 'tile', true, (s) => partSlotIssue(s, bindings[s.key], states));
  assert.match(issueText(matches[0]), /Unlinked slot: temp\./);
  assert.match(issueText(matches[0]), /Unlinked slot: details \(optional\)\./);
  assert.match(issueText(matches[0]), /sensor.stale is unknown/);
  assert.match(issueText(matches[0]), /sensor.absent is not found/);
  assert.match(issueText(matches[0]), /binary_sensor.status is unavailable/);
  assert.doesNotMatch(issueText(matches[0]), /sensor.live/);
  assert.deepEqual(filterParts(parts, 'Readout', true, (s) => partSlotIssue(s, bindings[s.key], states)), []);
});

test('editor inventory follows tab and draft changes and includes out-of-bounds warnings', () => {
  const editor = new Editor({
    version: 1, home: 'home', tabs: [{ id: 'home', drawing: 'a' }, { id: 'other', drawing: 'b' }],
    drawings: { a: drawing([part('home', 'text')]), b: drawing([part('outside', 'housing', {}, 850)]), c: drawing([]) },
  });
  const rows = () => drawingParts(editor.cur, editor.prepared().v, (c) => editor.outsideWarning(c));
  assert.deepEqual(rows().map((p) => p.id), ['home']);
  assert.ok(editor.openTab('other'));
  assert.equal(rows()[0].id, 'outside');
  assert.match(issueText(rows()[0]), /outside the drawing area/);
  assert.ok(editor.openDrawing('c'));
  assert.deepEqual(rows(), []);
});
