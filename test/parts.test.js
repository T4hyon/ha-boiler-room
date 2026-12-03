const assert = require('node:assert/strict');
const test = require('node:test');

// The standalone designer and the Home Assistant panel use the same inventory.
globalThis.HTMLElement = class {};
globalThis.customElements = { get: () => true };
require('../src/components.js');
require('../src/panel-core.js');
require('../src/designer-model.js');
const { prepareDrawing, deriveSlots, drawingParts, partSlotIssue, filterParts } = globalThis.HeatingPanelLib;
const { Editor } = globalThis.HPDesigner;
const part = (id, type, props = {}, x = 20) => ({ id, type, props, x, y: 30 });
const drawing = (components, pipes = []) => ({ version: 1, width: 800, height: 600, components, pipes });
const inventory = (layout) => drawingParts(layout, prepareDrawing(layout), deriveSlots(layout));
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
    part('q', 'pump', { label: 'Duplicate' }, 400), part('bad', 'invented'), part('lone', 'junction', {}, 500),
  ], [{ from: 'p.out', to: 'tee.port' }, { from: 'q.in', to: 'p.typo' }, { from: 'gate.port' }]);
  const parts = inventory(layout), at = (i) => parts.find((p) => p.i === i);
  assert.match(issueText(at(0)), /unknown target tab.*\n.*open end: missing "to"/);
  assert.equal(at(0).issues[0].level, 'error');
  assert.match(issueText(at(1)), /unknown labelPos/);
  assert.match(issueText(at(1)), /unknown port "p.typo"/);
  assert.match(issueText(at(1)), /port "p.in": open end/);
  assert.doesNotMatch(issueText(at(1)), /"p.out": open end/);
  assert.deepEqual(at(2).issues, [], 'a junction with one pipe is a deliberate open end');
  assert.deepEqual(at(6).issues.map((m) => m.level), ['error']);
  assert.match(issueText(at(6)), /junction "lone": open end/);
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

test('only HA state context produces entity problems: bad links and unlinked required slots', () => {
  const parts = inventory(drawing([
    { ...part('tile', 'tile', { tab: 'main', title: 'Water', rows: [{ value: { avg: ['$temp', { $: 'stale' }] } }, { value: '$absent' }, { value: '$live' }], status: '$status' }), more: 'details' },
    { ...part('text', 'text', { text: 'Readout' }), more: 'live' },
    { ...part('note', 'text', { text: 'Note' }), more: 'extra' },
  ]));
  const bindings = { stale: 'sensor.stale', absent: 'sensor.absent', status: 'binary_sensor.status', live: 'sensor.live' };
  const states = { 'sensor.stale': { state: 'unknown' }, 'binary_sensor.status': { state: 'unavailable' }, 'sensor.live': { state: '12' } };
  assert.doesNotMatch(issueText(filterParts(parts, 'tile', false)[0]), /slot|sensor/);
  const matches = filterParts(parts, 'tile', true, (s) => partSlotIssue(s, bindings[s.key], states));
  assert.match(issueText(matches[0]), /Unlinked required slot: temp\./);
  assert.doesNotMatch(issueText(matches[0]), /details/, 'an unlinked optional slot is not a problem');
  assert.match(issueText(matches[0]), /sensor.stale is unknown/);
  assert.match(issueText(matches[0]), /sensor.absent is not found/);
  assert.match(issueText(matches[0]), /binary_sensor.status is unavailable/);
  assert.doesNotMatch(issueText(matches[0]), /sensor.live/);
  assert.deepEqual(filterParts(parts, 'Readout', true, (s) => partSlotIssue(s, bindings[s.key], states)), []);
  assert.deepEqual(filterParts(parts, 'Note', true, (s) => partSlotIssue(s, bindings[s.key], states)), []);
});

test('a slot a pipe requires is required on the part that uses it optionally, as in setup', () => {
  const shower = part('shower', 'consumer', { kind: 'shower', flow: '$shower_flow' });
  const pipe = { pts: [[0, 0], [10, 0]], kind: 'water', active: { $: 'shower_flow', gt: 0 } };
  const slotIssues = (layout) => inventory(layout).find((p) => p.id === 'shower').slots.map((s) => partSlotIssue(s, undefined, {}));
  assert.deepEqual(slotIssues(drawing([shower])), [null], 'a consumer alone uses its flow optionally');
  assert.deepEqual(slotIssues(drawing([shower], [pipe])), [{ level: 'warning', text: 'Unlinked required slot: shower_flow.' }]);
});

test('editor inventory follows tab and draft changes and includes out-of-bounds warnings', () => {
  const editor = new Editor({
    version: 1, home: 'home', tabs: [{ id: 'home', drawing: 'a' }, { id: 'other', drawing: 'b' }],
    drawings: { a: drawing([part('home', 'text')]), b: drawing([part('outside', 'housing', {}, 850)]), c: drawing([]) },
  });
  const rows = () => drawingParts(editor.cur, editor.prepared().v, deriveSlots(editor.doc, { drafts: true }), (c) => editor.outsideWarning(c));
  assert.deepEqual(rows().map((p) => p.id), ['home']);
  assert.ok(editor.openTab('other'));
  assert.equal(rows()[0].id, 'outside');
  assert.match(issueText(rows()[0]), /outside the drawing area/);
  assert.ok(editor.openDrawing('c'));
  assert.deepEqual(rows(), []);
});
