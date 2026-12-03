const assert = require('node:assert/strict');
const test = require('node:test');

// Projects: tabs that show drawings from a library, gates and tiles, and the designer's
// tab and drawing editing. Loads the same scripts as the designer page, without the DOM.
globalThis.HTMLElement = class {};
globalThis.customElements = { get: () => true };
require('../src/components.js');
require('../src/panel-core.js');
require('../src/designer-model.js');
const HC = globalThis.HC, Lib = globalThis.HeatingPanelLib;
const { Editor, TestValues } = globalThis.HPDesigner;
const demo = require('../src/demo-project.json');
const clone = (v) => JSON.parse(JSON.stringify(v));

const pumpAt = (id, x = 20) => ({ id, type: 'pump', x, y: 20, props: { on: `$${id}` } });
const drawing = (title, components = [], extra = {}) => ({ version: 1, title, width: 400, height: 300, components, pipes: [], ...extra });
const project = (over = {}) => ({
  version: 1, home: 'home',
  tabs: [{ id: 'home', title: 'Home', drawing: 'overview' }, { id: 'central', title: 'Central', drawing: 'plant' }],
  drawings: {
    overview: drawing('Overview', [{ id: 'gate_1', type: 'gate', x: 10, y: 10, props: { tab: 'central', t: '$flow' } }]),
    plant: drawing('Plant', [pumpAt('pump_1')]),
  },
  ...over,
});

test('the demo is a project: a home tab with tiles, the heating tab and the water tab, linked by gates', () => {
  const { errors, warnings, views } = Lib.prepareLayout(demo);
  assert.deepEqual([errors, warnings], [[], []]);
  assert.deepEqual(views.map((v) => [v.id, v.drawingId, v.title]), [['home', 'home', 'Home'], ['heating', 'heating', 'Heating'], ['water', 'water', 'Water']]);
  assert.equal(Lib.homeView(demo), 'home');
  const tiles = demo.drawings.home.components.filter((c) => c.type === 'tile');
  assert.ok(tiles.length >= 4 && tiles.every((c) => ['heating', 'water'].includes(c.props.tab)));
  assert.ok(tiles.some((c) => c.props.tab === 'water'), 'a tile leads to the water tab');
  assert.equal(demo.drawings.heating.components.find((c) => c.type === 'gate').props.tab, 'water');
  assert.equal(demo.drawings.water.components.find((c) => c.type === 'gate').props.tab, 'heating');
});

test('a plain layout is one tab "main" showing the layout itself', () => {
  const L = drawing('x', [pumpAt('p')]);
  assert.deepEqual(Lib.layoutViews(L).map((v) => [v.id, v.drawingId, v.drawing === L]), [['main', null, true]]);
  const r = Lib.prepareLayout(L);
  assert.equal(r.fatal, false);
  assert.equal(r.pipes.length, 0, 'a plain layout still returns its pipes at the top');
  assert.deepEqual([...Lib.deriveSlots(L).get('p').owners], ['p']);
});

test('project validation: tab ids, missing drawings, home, and gate or tile targets', () => {
  const P = project();
  P.tabs.push({ id: 'bad id', drawing: 'plant' }, { id: 'lost', drawing: 'nowhere' }, { id: 'home', drawing: 'plant' });
  P.home = 'nope';
  P.drawings.plant.components.push({ id: 'tile_1', type: 'tile', x: 100, y: 100, props: { tab: 'ghost' } },
    { id: 'tile_2', type: 'tile', x: 100, y: 200, props: { tab: 'central' } }, { id: 'gate_2', type: 'gate', x: 200, y: 10 });
  const { errors, warnings, views } = Lib.prepareLayout(P);
  assert.ok(errors.includes('tabs[2]: "id" must be letters, digits, "_" or "-" (it is part of the address).'));
  assert.ok(errors.includes('tab "lost": no drawing "nowhere" (drawings/nowhere.json).'));
  assert.ok(errors.includes('tabs[4]: duplicate tab id "home".'));
  assert.ok(errors.includes('"home": no tab "nope".'));
  assert.ok(errors.includes('drawing "plant": component "tile_1": unknown target tab "ghost".'));
  assert.ok(warnings.includes('drawing "plant": component "tile_2": links to the tab it is shown in.'));
  assert.ok(warnings.includes('drawing "plant": component "gate_2": no target tab; set props.tab.'));
  assert.equal(errors.filter((e) => e.includes('tile_1')).length, 1, 'a drawing shown by two tabs is checked once');
  assert.deepEqual(views.map((v) => [v.id, v.fatal]), [['home', false], ['central', false], ['lost', true], ['home', false]]);

  assert.deepEqual(Lib.prepareLayout({ version: 1, tabs: [] }).errors, ['"tabs" must be a non-empty list.']);
  const spaced = project({ tabs: [{ id: 'home', drawing: 'overview' }, { id: 'central', drawing: 'Central station' }] });
  const fileRule = 'tabs[1] "central": "drawing" must be letters, digits, "_" or "-" (it is the file name).';
  for (const drawings of [spaced.drawings, { ...spaced.drawings, 'Central station': drawing('Central') }]) {
    const { errors: named } = Lib.layoutProblems({ ...spaced, drawings });
    assert.ok(named.includes(fileRule), 'the integration does not read drawings/Central station.json');
    assert.ok(!named.some((e) => e.includes('no drawing')), 'not reported as missing');
  }
  const top = Lib.layoutProblems({ version: 1, tabs: [{ id: 'a', drawing: 'a' }], drawings: { a: drawing('a') }, components: [], pipeStyle: {}, chips: [] }).errors;
  for (const key of ['components', 'pipeStyle', 'chips']) assert.ok(top.includes(`"${key}" belongs in a drawing, not in the project.`), key);
});

test('chips and pipe style belong to each drawing', () => {
  const P = project();
  P.drawings.plant.chips = [['pump_1', 'Pump'], ['dhw', 'Hot water']];
  const slots = Lib.deriveSlots(P);
  assert.deepEqual([...slots.get('dhw').owners], ['chips']);
  assert.ok(Lib.deriveSlots(drawing('x', [], { chips: [['solo', 'Solo']] })).has('solo'), 'a plain layout keeps its chips');
  const bad = project();
  bad.drawings.plant.pipeStyle = { cornerRadius: -1 };
  assert.ok(Lib.prepareLayout(bad).errors.includes('drawing "plant": pipeStyle: "cornerRadius" must be a non-negative number.'));
});

test('slots are shared by all tabs; owners name the drawing; drafts count only when asked', () => {
  const P = project();
  P.tabs.push({ id: 'again', drawing: 'plant' });
  P.drawings.draft = drawing('Draft', [pumpAt('pump_9')]);
  P.drawings.overview.components.push(pumpAt('pump_1', 200));
  const slots = Lib.deriveSlots(P);
  assert.deepEqual([...slots.get('pump_1').owners].sort(), ['overview.pump_1', 'plant.pump_1']);
  assert.equal(slots.get('flow').kind, 'temperature');
  assert.ok(!slots.has('pump_9'), 'a draft needs no entity assignments in the panel');
  assert.ok(Lib.deriveSlots(P, { drafts: true }).has('pump_9'));
  P.slots = { pump_1: { label: 'Main pump' } };
  P.drawings.plant.slots = { pump_1: { label: 'ignored' }, flow: { label: 'Flow (from the drawing)' } };
  const labelled = Lib.deriveSlots(P);
  assert.equal(labelled.get('pump_1').label, 'Main pump');
  assert.equal(labelled.get('flow').label, 'Flow (from the drawing)');
});

test('gate ports follow dir and width; tiles grow with their rows', () => {
  const at = (props) => Lib.TYPES.includes('gate') && HC.resolvePort({ type: 'gate', x: 100, y: 50, props }, 'port');
  assert.deepEqual(at({}), { point: [100, 72], dir: 'left' });
  assert.deepEqual(at({ dir: 'left', w: 200 }), { point: [300, 72], dir: 'right' });
  assert.deepEqual(at({ dir: 'down' }), { point: [165, 50], dir: 'up' });
  assert.deepEqual(at({ dir: 'up' }), { point: [165, 114], dir: 'down' });
  assert.equal(at({ dir: 'sideways' }), null);
  assert.deepEqual(HC.requiredPorts('gate'), [], 'a gate may stand alone');
  const size = (svg) => /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg).slice(1).map(Number);
  assert.deepEqual(size(HC.gate({ dir: 'up' })), [130, 64]);
  assert.deepEqual(size(HC.tile({ rows: [] })), [240, 70]);
  assert.deepEqual(size(HC.tile({ rows: [{}, {}, {}], w: 300 })), [300, 136]);
  const tile = HC.tile({ target: 'Heating', rows: [{ label: '<b>', value: 61.26, unit: '°C' }], status: 'alarm', link: true });
  assert.match(tile, />Heating</);
  assert.match(tile, /&lt;b&gt;/, 'text is escaped');
  assert.match(tile, />61\.3°C</);
  assert.match(tile, /class="hc-pulse"/);
  assert.match(HC.gate({ label: 'Mains', target: 'Home', t: 12 }), />12\.0°C · Home</);
});

test('a gate on a cold-water pipe draws its stub in the water colour', () => {
  const stub = (svg) => /stroke="([^"]+)" stroke-width="7"/.exec(svg)[1];
  assert.equal(stub(HC.gate({ t: 12 })), HC.tempColor(12));
  for (const dir of ['right', 'up']) assert.equal(stub(HC.gate({ dir, t: 12, kind: 'water' })), HC.WATER, dir);
  assert.match(HC.gate({ label: 'Cold water', target: 'Water', t: 12, kind: 'water' }), />12\.0°C · Water</, 'the temperature is still the reading');
  const ends = Lib.prepareLayout(demo).views.flatMap((v) => v.pipes.flatMap(({ p }) => [p.from, p.to].map((ref) =>
    [p.kind, v.drawing.components.find((c) => c.type === 'gate' && `${c.id}.port` === ref)]))).filter(([, gate]) => gate);
  assert.deepEqual(ends.map(([kind, gate]) => [gate.id, kind, stub(HC.gate(gate.props)) === HC.mediumColor(kind)]),
    [['gate_mains', 'water', true], ['gate_fws', 'water', true], ['gate_dhw', 'hotwater', true]], 'the demo gates match their pipes');
  for (const kind of ['hotwater', 'circulation']) assert.equal(stub(HC.gate({ t: 50, kind })), HC.mediumColor(kind), kind);
});

test('a status or temperature from an entity cannot leave its attribute', () => {
  const evil = 'rgb("/><img src=x onerror="alert&#40;document.domain&#41;" x=")';
  const grey = HC.statusColor(false);
  assert.equal(HC.statusColor(evil), grey);
  assert.equal(HC.statusColor('rgb(1,2,3" onload="x)'), grey);
  for (const ok of ['#0a0', '#1a2b3c80', 'rgb(1, 2, 3)', 'rgba(10,20,30,.5)', 'rgb(10%, 20%, 30%)']) assert.equal(HC.statusColor(ok), ok);
  const tile = HC.tile({ status: evil, rows: [{ label: evil, value: evil }] });
  assert.doesNotMatch(tile, /<img/);
  assert.match(tile, new RegExp(`<circle cx="20" cy="25" r="6" fill="${grey}"/>`));
  const gate = HC.gate({ t: '"><img src=x>', value: evil, label: evil });
  assert.doesNotMatch(gate, /<img/);
});

test('values with units follow the display units', () => {
  const f = HC.fmtValue;
  assert.deepEqual([f(1.234, 'bar'), f(950, 'W'), f(2500, 'W'), f(7.9, 'L/min'), f(42, '%'), f(3.75), f(null, 'kWh'), f(true), f('dhw')],
    ['1.23 bar', '950 W', '2.50 kW', '7.9 L/min', '42%', '3.75', '– kWh', 'on', 'dhw']);
  HC.setUnits({ temp: 'F', pressure: 'psi' });
  try { assert.deepEqual([f(100, '°C'), f(2, 'bar')], ['212.0°F', '29.0 psi']); } finally { HC.setUnits({ temp: 'C', pressure: 'bar' }); }
  assert.equal(HC.statusColor(true), HC.C.ok);
  assert.equal(HC.statusColor('Warn'), HC.C.warn);
  assert.equal(HC.statusColor('rgb(1,2,3)'), 'rgb(1,2,3)');
  assert.equal(HC.statusColor(false), HC.statusColor(null));
});

test('adding a tab turns a plain layout into a project; header and slot labels move to it', () => {
  const plain = drawing('Boiler room', [pumpAt('pump_1')], { header: { clock: '$t' }, slots: { t: { label: 'Time' } } });
  const ed = new Editor(clone(plain));
  assert.equal(ed.project, false);
  assert.deepEqual(ed.tabs().map((t) => [t.id, t.implicit]), [['main', true]]);
  const id = ed.addTab('Substation');
  assert.equal(id, 'substation');
  assert.equal(ed.currentTab, 'substation');
  assert.equal(ed.drawingId, 'substation');
  const L = ed.layout();
  assert.deepEqual(L.tabs, [{ id: 'main', title: 'Boiler room', drawing: 'main' }, { id: 'substation', title: 'Substation', drawing: 'substation' }]);
  assert.deepEqual([L.home, L.header, L.slots], ['main', { clock: '$t' }, { t: { label: 'Time' } }]);
  assert.deepEqual(Object.keys(L.drawings.main), ['version', 'title', 'width', 'height', 'components', 'pipes']);
  assert.deepEqual(L.drawings.substation.components, []);
  assert.equal(L.drawings.substation.width, 400, 'a new drawing starts at the size of the one on screen');
  assert.deepEqual(Lib.prepareLayout(L).errors, []);
  ed.undo();
  assert.deepEqual(ed.layout(), plain, 'one undo step restores the plain layout');
  assert.equal(ed.project, false);
});

test('an in-panel save marks all drawings clean without losing undo history or tab focus', () => {
  const layout = project();
  layout.drawings.draft = drawing('Draft');
  const ed = new Editor(layout, { tab: 'central' });
  assert.equal(ed.drawingId, 'plant');
  assert.equal(ed.unsaved, false);
  ed.setTab('central', 'title', 'Boiler room');
  assert.equal(ed.unsaved, true);
  const saved = JSON.parse(JSON.stringify(ed.layout()));
  assert.equal(saved.tabs.find((t) => t.id === 'central').title, 'Boiler room');
  assert.deepEqual(saved.drawings.draft, layout.drawings.draft);
  ed.markExported();
  assert.equal(ed.unsaved, false);
  ed.undo();
  assert.equal(ed.unsaved, true);
  ed.redo();
  assert.equal(ed.unsaved, false);
  assert.equal(ed.currentTab, 'central');
  assert.deepEqual(ed.layout(), saved);
});

test('tabs: rename follows into gates, tiles and home; delete keeps the drawing as a draft', () => {
  const ed = new Editor(project());
  assert.equal(ed.currentTab, 'home');
  assert.equal(ed.setTabId('central', 'a b'), 'A tab id uses letters, digits, "_" and "-" only (it is part of the address).');
  assert.equal(ed.setTabId('central', 'home'), '"home" is already used.');
  assert.equal(ed.setTabId('central', 'plant-room'), null);
  assert.equal(ed.drawingOf('overview').components[0].props.tab, 'plant-room');
  assert.equal(ed.setTabId('home', 'start'), null);
  assert.equal(ed.doc.home, 'start');
  assert.equal(ed.currentTab, 'start');

  ed.setTab('start', 'icon', 'mdi:home');
  ed.moveTab('plant-room', -1);
  assert.deepEqual(ed.tabs().map((t) => [t.id, t.home, t.icon]), [['plant-room', false, undefined], ['start', true, 'mdi:home']]);
  ed.setHome('plant-room');
  assert.equal(ed.tabs()[0].home, true);

  assert.equal(ed.removeTab('plant-room'), null);
  assert.deepEqual(ed.drawings().map((d) => [d.id, d.tabs]), [['overview', ['start']], ['plant', []]], 'its drawing is now a draft');
  assert.equal(ed.doc.home, 'start');
  assert.equal(ed.removeTab('start'), 'The only tab cannot be deleted.');
  assert.ok(ed.validate().some((m) => m.text === 'component "gate_1": unknown target tab "plant-room".'));
  ed.undo();
  assert.deepEqual(ed.tabs().map((t) => t.id), ['plant-room', 'start']);
});

test('drawing library: several tabs per drawing, drafts, duplicate, rename, delete only when unused', () => {
  const ed = new Editor(project());
  ed.addTab('Second home', { drawing: 'overview' });
  assert.deepEqual(ed.drawings().map((d) => [d.id, d.tabs]), [['overview', ['home', 'second-home']], ['plant', ['central']]]);
  assert.equal(Object.keys(ed.doc.drawings).length, 2, 'no new drawing for a tab that reuses one');

  const draft = ed.addDrawing('Water');
  assert.equal(ed.currentTab, null, 'a draft is edited without a tab');
  assert.equal(ed.drawingId, 'water');
  ed.addComponent('pump', 50, 50);
  assert.ok(!Lib.deriveSlots(ed.layout()).has('pump_2'), 'the panel ignores drafts');

  const copy = ed.duplicateDrawing('plant');
  assert.equal(copy, 'plant-copy');
  assert.equal(ed.drawingOf(copy).title, 'Plant (copy)');
  assert.deepEqual(ed.drawingOf(copy).components, ed.drawingOf('plant').components, 'a variant keeps its inputs');

  assert.equal(ed.setDrawingId('plant', 'water'), '"water" is already used.');
  assert.equal(ed.setDrawingId('plant', 'central-plant'), null);
  assert.equal(ed.tab('central').drawing, 'central-plant');
  ed.setTab('central', 'drawing', copy);
  assert.equal(ed.tab('central').drawing, copy);

  assert.match(ed.removeDrawing(copy), /^Tab "central" shows this drawing/);
  ed.openDrawing(draft);
  assert.equal(ed.removeDrawing(draft), null);
  assert.ok(!ed.drawingOf(draft));
  assert.equal(ed.currentTab, 'home', 'deleting the drawing on screen opens the home tab');

  ed.openTab('central');
  ed.undo();
  assert.ok(ed.drawingOf(draft));
  assert.equal(ed.drawingId, draft, 'undo returns to the drawing where the step was made');
});

test('new parts never share a slot with another drawing by accident; sharing stays possible', () => {
  const P = project();
  P.drawings.plant.components.push({ id: 'badge_9', type: 'badge', x: 50, y: 50, props: { t: '$pump_2' } });
  const ed = new Editor(P);
  const id = ed.addComponent('pump', 100, 100); // in the overview drawing
  assert.equal(id, 'pump_3', 'pump_1 exists in another drawing, and "$pump_2" is a slot there');
  assert.equal(ed.component(id).props.on, '$pump_3');
  assert.deepEqual(ed.slotUsedElsewhere('pump_3'), []);

  ed.setProp(id, 'on', '$pump_1'); // deliberate: the same pump shown in two drawings
  assert.deepEqual(ed.slotUsedElsewhere('pump_1'), [{ id: 'plant', title: 'Plant' }]);
  assert.deepEqual(ed.slotUsedElsewhere('flow'), [], 'only other drawings count');

  ed.openTab('central');
  const [dup] = ed.duplicate(['pump_1']);
  assert.equal(dup, 'pump_4');
  assert.equal(ed.component(dup).props.on, '$pump_4', 'a duplicate gets a slot no drawing uses');
});

test('copy and paste between drawings keeps ids, slots and position, inside the drawing area', () => {
  const P = project();
  P.drawings.plant.width = 1000;
  P.drawings.plant.components = [pumpAt('a', 700), { id: 'b', type: 'pump', x: 860, y: 20, props: { on: '$b' } }];
  P.drawings.plant.pipes = [{ from: 'a.out', to: 'b.in', via: [[800, 60]], t: '$t' }];
  const ed = new Editor(P, { tab: 'central' });
  const clip = ed.copy(['a', 'b']);
  assert.equal(clip.pipes.length, 1);

  ed.openTab('home'); // 400 wide
  assert.deepEqual(ed.paste(clip), ['a', 'b']);
  const a = ed.component('a'), b = ed.component('b');
  assert.equal(b.x + 80, 400, 'moved left just enough to fit');
  assert.equal(b.x - a.x, 160, 'the group keeps its shape');
  assert.deepEqual(ed.pipes.at(-1), { from: 'a.out', to: 'b.in', via: [[800 - 540, 60]], t: '$t' });
  assert.equal(a.props.on, '$a', 'the same inputs: the same entities in both tabs');

  assert.deepEqual(ed.paste(clip), ['a_1', 'b_1'], 'taken ids get new ones');
  ed.openTab('central');
  const again = ed.paste(clip);
  assert.equal(again.length, 2);
  assert.ok(again.every((id) => ed.component(id).props.on !== '$a' && ed.component(id).props.on !== '$b'), 'back in its own drawing, paste works like duplicate');
});

test('test values cover drafts; a click on a gate or tile goes to the tab it names', () => {
  const P = project();
  P.drawings.draft = drawing('Draft', [pumpAt('pump_9')]);
  const ed = new Editor(P, { drawing: 'draft' });
  const t = new TestValues().sync(ed.doc);
  assert.equal(t.controlSlot(ed.component('pump_9'), ed.ownerKey('pump_9')), 'pump_9');
  assert.equal(ed.ownerKey('pump_9'), 'draft.pump_9');
  assert.equal(new Editor(drawing('x')).ownerKey('p'), 'p');
});

test('export: a plain layout stays plain; a project carries every drawing, auto bends as points', () => {
  const plain = new Editor(clone(demo.drawings.heating));
  assert.deepEqual(JSON.parse(plain.exportText()), demo.drawings.heating);
  const ed = new Editor(clone(demo), { tab: 'heating' });
  assert.deepEqual(JSON.parse(ed.exportText()), demo);
  ed.splitPipe(0, ed.pipeSplitPoint(0, [340, 120]));
  assert.ok(ed.pipes.some((p) => Array.isArray(p.via) && p.via.some((q) => q[2] === 'auto')));
  const out = JSON.parse(ed.exportText());
  assert.ok(out.drawings.heating.pipes.every((p) => !Array.isArray(p.via) || p.via.every((q) => q.length === 2)));
  assert.throws(() => new Editor({ version: 1, tabs: [{ id: 'a', drawing: 'a' }] }), /panel\.json has no drawings: each drawing is a file of its own in drawings\/\. Use Open folder…/);
  assert.throws(() => new Editor({ version: 1, tabs: [{ id: 'a', drawing: 'a' }], drawings: { a: {} } }), /drawing "a": "components"/);
});

test('files: layout.json for a plain layout; panel.json without drawings plus one file per drawing', () => {
  const plain = new Editor(clone(demo.drawings.heating));
  assert.deepEqual(plain.files().map((f) => [f.dir, f.name, JSON.parse(f.text)]), [['', 'layout.json', demo.drawings.heating]]);
  const ed = new Editor(clone(demo));
  ed.addDrawing('Garden');
  const files = ed.files();
  assert.deepEqual(files.map((f) => [f.dir, f.name]), [['', 'panel.json'], ['drawings', 'home.json'], ['drawings', 'heating.json'], ['drawings', 'water.json'], ['drawings', 'garden.json']]);
  const { drawings, demo: mark, ...panel } = demo;
  assert.equal(mark, true);
  assert.deepEqual(JSON.parse(files[0].text), panel, 'a saved project is not the demo any more');
  assert.ok(!('drawings' in JSON.parse(files[0].text)));
  assert.deepEqual(JSON.parse(files[1].text), drawings.home);
  assert.deepEqual(files.slice(1).map((f) => f.id), ['home', 'heating', 'water', 'garden']);
  assert.ok(files.every((f) => f.text.endsWith('}\n')));
});

test('saving over a panel.json keeps the navigation settings the panel wrote there', () => {
  const ed = new Editor(project({ settings: { tabs: true, gates: true, tiles: true } }));
  const settingsOf = (files) => JSON.parse(files[0].text).settings;
  assert.deepEqual(settingsOf(ed.files()), { tabs: true, gates: true, tiles: true }, 'no folder: the editor\'s copy');
  assert.deepEqual(settingsOf(ed.files({ version: 1, tabs: [], settings: { tabs: false } })), { tabs: false });
  assert.equal(settingsOf(ed.files({ version: 1, tabs: [] })), undefined, 'none there, none written');
  assert.deepEqual(Object.keys(JSON.parse(ed.files({ settings: { tabs: false } })[0].text)), ['version', 'home', 'tabs', 'settings']);
});

test('deleting the drawing on screen opens a tab with a drawing when the home tab has none', () => {
  const P = project();
  P.tabs[0].drawing = 'missing';
  P.drawings.draft = drawing('Draft');
  const ed = new Editor(P);
  assert.equal(ed.currentTab, 'central', 'the home tab has no drawing');
  ed.openDrawing('draft');
  assert.equal(ed.removeDrawing('draft'), null);
  assert.equal(ed.currentTab, 'central');
  assert.equal(ed.cur, ed.drawingOf('plant'));

  assert.equal(ed.removeTab('central'), null);
  assert.equal(ed.currentTab, null, 'no tab shows a drawing any more');
  assert.equal(ed.drawingId, 'overview');
  assert.equal(ed.removeDrawing('plant'), null);
  assert.equal(ed.removeDrawing('overview'), 'The only drawing cannot be deleted.');
  assert.ok(ed.cur);
});

test('validation lists other drawings with their own target, so a click can open them', () => {
  const P = project();
  P.drawings.plant.components.push({ id: 'g', type: 'gate', x: 0, y: 0, props: { tab: 'ghost' } });
  P.drawings.draft = drawing('Draft', [{ id: 't', type: 'tile', x: 0, y: 0, props: { tab: 'ghost' } }]);
  const ed = new Editor(P);
  const other = ed.validate().filter((m) => m.level === 'error' && m.target && m.target.startsWith('d:'));
  assert.deepEqual(other.map((m) => [m.target, m.text]), [
    ['d:plant', 'drawing "Plant": component "g": unknown target tab "ghost".'],
    ['d:draft', 'drawing "Draft" (draft): component "t": unknown target tab "ghost".'],
  ]);
  assert.ok(ed.exists('d:draft'));
});
