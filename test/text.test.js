const assert = require('node:assert/strict');
const test = require('node:test');

// The text component: a free label with style, background and frame.
let HeatingPanel;
globalThis.HTMLElement = class {
  attachShadow() {
    const nodes = new Map();
    this.shadowRoot = {
      addEventListener() {},
      querySelectorAll: () => [],
      getElementById(id) {
        if (!nodes.has(id)) nodes.set(id, id === 'setup-parts'
          ? { classList: { add() {} }, addEventListener() {}, querySelector: () => ({ addEventListener() {} }) }
          : { hidden: true, innerHTML: '', value: '', style: {}, focus() {}, querySelector: () => null });
        return nodes.get(id);
      },
    };
  }
};
globalThis.customElements = { get: () => undefined, define: (_, cls) => { HeatingPanel = cls; } };
globalThis.requestAnimationFrame = () => 1;
require('../src/components.js');
require('../src/panel-core.js');
require('../src/designer-model.js');
const { HC, HeatingPanelLib: Lib, HPDesigner: D } = globalThis;
const size = (svg) => /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg).slice(1).map(Number);
const lines = (svg) => [...svg.matchAll(/<tspan[^>]*>([^<]*)<\/tspan>/g)].map((m) => m[1]);

test('text draws each line, escaped, and the box grows with the text', () => {
  const one = HC.text({ text: 'Boiler room' });
  const two = HC.text({ text: 'Boiler room\nBasement <b> & "x"' });
  assert.deepEqual(lines(two), ['Boiler room', 'Basement &lt;b&gt; &amp; &quot;x&quot;']);
  assert.ok(size(two)[1] > size(one)[1], 'two lines are taller');
  assert.ok(size(two)[0] > size(one)[0], 'the longer line widens the box');
  assert.ok(size(HC.text({ text: 'Boiler room', size: 28 }))[0] > size(one)[0] * 1.8, 'size scales the box');
  assert.match(one, /<rect data-outline="body"[^>]*fill="transparent"\/>/, 'without a background the box is still selectable');
  assert.doesNotMatch(one, /stroke=/, 'no frame by default');
  assert.doesNotMatch(one, /font-weight|font-style/);
});

test('text styles, colours and frame styles', () => {
  const svg = HC.text({ text: 'A', bold: true, italic: true, color: '#ff0000', bg: 'rgb(10, 20, 30)', frame: 'gold', frameWidth: 2, frameStyle: 'dashed', radius: 0 });
  assert.match(svg, /font-weight="700"/);
  assert.match(svg, /font-style="italic"/);
  assert.match(svg, /<text[^>]*fill="#ff0000"/);
  assert.match(svg, /fill="rgb\(10, 20, 30\)" stroke="gold" stroke-width="2" stroke-dasharray="6 4"/);
  assert.match(svg, /rx="0"/);
  assert.match(HC.text({ frameWidth: 3, frameStyle: 'dotted' }), /stroke-dasharray="0 6" stroke-linecap="round"/);
  assert.doesNotMatch(HC.text({ frameWidth: 3, frameStyle: 'solid' }), /stroke-dasharray/);
  assert.doesNotMatch(HC.text({ frame: 'red' }), /stroke=/, 'frame width 0 = no frame');
  // Invalid colours fall back instead of breaking the markup.
  const bad = HC.text({ color: '"/><script>', bg: 'url(#x)', frame: 'url(#y)', frameWidth: 1 });
  assert.doesNotMatch(bad, /script|url\(/);
  assert.match(bad, /fill="transparent" stroke="#9aa6b5"/);
  assert.match(HC.text({ color: 'none' }), /<text[^>]*fill="#e6ebf1"/, 'the text colour is never none');
  assert.match(HC.text({ bg: 'none' }), /fill="transparent"/);
  assert.equal(HC.text({ text: 'A', frame: ' None ', frameWidth: 2, frameStyle: 'dashed' }), HC.text({ text: 'A', frameStyle: 'dashed' }),
    'frame "none" = no frame, like frame width 0');
});

test('the designer accepts only colours the text can show; "none" only for background and frame', () => {
  assert.equal(D.parseColor('  #ff0000 '), '#ff0000');
  assert.equal(D.parseColor('rgb(10, 20, 30)'), 'rgb(10, 20, 30)');
  assert.equal(D.parseColor(' '), undefined, 'empty = default');
  assert.equal(D.parseColor('none', true), 'none');
  assert.throws(() => D.parseColor('none'), /cannot be "none"/);
  for (const v of ['url(#x)', 'red;', '#12', 'var(--x)', '"/><script>']) assert.throws(() => D.parseColor(v, true), /is not a colour/, v);
  globalThis.CSS = { supports: (prop, v) => prop === 'color' && v !== 'gren' };
  try {
    assert.throws(() => D.parseColor('gren'), /"gren" is not a colour/, 'in the page the browser checks colour names');
    assert.equal(D.parseColor('green'), 'green');
  } finally { delete globalThis.CSS; }
  const colours = D.SCHEMA.text.filter(([, kind]) => kind === 'color').map(([path, , opt]) => [path, opt.def, !!opt.none]);
  assert.deepEqual(colours, [['color', '#e6ebf1', false], ['bg', 'none', true], ['frame', '#9aa6b5', true]]);
  for (const [path, def] of colours) assert.equal(HC.text({ [path]: def, frameWidth: 1 }), HC.text({ frameWidth: 1 }), `${path}: the shown default is drawn`);
});

test('a fixed width wraps the text; alignment moves the anchor', () => {
  const svg = HC.text({ text: 'one two three four five six seven', w: 100 });
  assert.equal(size(svg)[0], 100);
  assert.ok(lines(svg).length > 2);
  assert.equal(lines(svg).join(' '), 'one two three four five six seven');
  assert.ok(lines(HC.text({ text: 'x'.repeat(80), w: 60 })).length > 1, 'a long word is split');
  // Spaces stay as typed inside a line; a line ends without its trailing spaces.
  assert.deepEqual(lines(HC.text({ text: '  a  b ', w: 200 })), ['  a  b']);
  assert.deepEqual(lines(HC.text({ text: 'Boiler  room   ', w: 100, size: 14 })), ['Boiler  room']);
  assert.deepEqual(lines(HC.text({ text: 'aaaa  bbbb cc', w: 75, size: 14 })), ['aaaa', 'bbbb cc']);
  assert.deepEqual(lines(HC.text({ text: 'a\n\n   \nb', w: 100 })), ['a', '', '', 'b'], 'empty and blank lines stay');
  assert.match(HC.text({ text: 'A', w: 100, align: 'center' }), /text-anchor="middle"[^>]*><tspan x="50"/);
  assert.match(HC.text({ text: 'A', w: 100, align: 'right', padding: 10 }), /text-anchor="end"[^>]*><tspan x="90"/);
  assert.match(HC.text({ text: 'A', align: 'bogus' }), /text-anchor="start"/);
});

test('text has no ports and its props are never bindings', () => {
  assert.deepEqual(HC.portNames({ type: 'text' }), []);
  const L = { version: 1, width: 400, height: 300, pipes: [], components: [
    { id: 'note', type: 'text', x: 10, y: 10, props: { text: '$5 per kWh', color: '$note' } },
    { id: 'p', type: 'pump', x: 100, y: 100, props: { on: '$p' } },
  ] };
  assert.deepEqual([...Lib.deriveSlots(L).keys()], ['p']);
  assert.equal(Lib.resolveProps(L.components[0], () => 'bound').text, '$5 per kWh');
  assert.deepEqual(Lib.validateLayout(L).errors || [], []);

  const ed = new D.Editor(L);
  ed.sel = ['c:note'];
  const [copy] = ed.duplicate(['note']).map((id) => ed.component(id));
  assert.deepEqual(copy.props, L.components[0].props, 'a duplicate keeps the text as written');
  assert.deepEqual(JSON.parse(ed.exportText()).components[0], L.components[0], 'export keeps the text unchanged');
});

test('the designer adds a text with its properties and keeps it through export and import', () => {
  assert.equal(D.TITLES.text, 'Text');
  assert.deepEqual(D.SCHEMA.text.map(([path, kind]) => `${path}:${kind}`), ['text:multiline', 'size:num', 'bold:bool', 'italic:bool', 'align:enum',
    'color:color', 'bg:color', 'frame:color', 'frameWidth:num', 'frameStyle:enum', 'padding:num', 'radius:num', 'w:num']);
  assert.deepEqual(D.filterPalette('label').map((g) => g.types), [['text']]);
  const ed = new D.Editor(D.blankLayout());
  const id = ed.addComponent('text', 100, 100);
  ed.setProp(id, 'text', 'Line 1\nLine 2');
  ed.setProp(id, 'bg', '#202830');
  ed.setProp(id, 'frameWidth', 2);
  ed.setProp(id, 'frameStyle', 'dotted');
  const out = JSON.parse(ed.exportText());
  const c = out.components.find((x) => x.id === id);
  assert.deepEqual(c.props, { text: 'Line 1\nLine 2', size: 14, bg: '#202830', frameWidth: 2, frameStyle: 'dotted' });
  assert.deepEqual(new D.Editor(out).components.find((x) => x.id === id), c);
  const [w, h] = D.symbolSize(c);
  assert.ok(w > 40 && h > 40);
  assert.deepEqual(ed.validate().filter((m) => m.level === 'error'), []);
});

test('the panel draws a text above pipes; it is clickable only with a "more" slot', () => {
  const panel = new HeatingPanel();
  panel.hass = { states: {} };
  const layout = { version: 1, width: 400, height: 300, pipes: [], components: [
    { id: 'note', type: 'text', x: 10, y: 10, props: { text: 'Hello', bold: true } },
    { id: 'more', type: 'text', x: 10, y: 80, more: 'temp', props: { text: 'Click me' } },
  ] };
  panel._setCfg({ layout });
  panel._render();
  const card = panel.$('card').innerHTML;
  assert.match(card, /<g pointer-events="none" data-cid="note">[\s\S]*>Hello</);
  assert.match(card, /<g class="comp" data-cid="more">/);
  panel._onClick({ composedPath: () => [{ action: 'setup', dataset: { action: 'setup' } }] });
  assert.deepEqual(Object.keys(panel._compStatus()), ['more']);
});
