const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
const { runInNewContext } = require('node:vm');

globalThis.HTMLElement = class {};
globalThis.customElements = { get: () => true };
require('../src/components.js');
require('../src/panel-core.js');
require('../src/designer-model.js');

test('Home Assistant Save is highlighted only when the drawing differs from disk', async () => {
  const nodes = new Map();
  const shadow = { getElementById(id) {
    if (!nodes.has(id)) {
      const classes = new Set();
      nodes.set(id, {
        classes, classList: { toggle: (cls, on) => on ? classes.add(cls) : classes.delete(cls) },
        addEventListener() {}, append() {}, close() {}, focus() {},
      });
    }
    return nodes.get(id);
  } };
  const window = {
    HPDesigner: globalThis.HPDesigner,
    HPDesignerUI: { mount: (_, { editor, onDraw }) => ({
      refreshParts() {}, cancelGesture() {}, load(layout) { editor.load(layout); onDraw(); },
    }) },
    addEventListener() {}, removeEventListener() {},
  };
  const document = { createElement: () => ({ attachShadow: () => shadow }) };
  runInNewContext(readFileSync(require.resolve('../src/panel-designer.js'), 'utf8'), { window, document });

  let layout = window.HPDesigner.blankLayout(), failSave = false;
  const panel = {
    isConnected: true, _isAdmin: true, $: shadow.getElementById,
    hass: { user: { id: 'admin' }, async callWS(msg) {
      if (msg.type === 'heating_panel/editor_save') {
        if (failSave) throw new Error('Write failed');
        layout = msg.layout;
        return { revision: 'saved' };
      }
      return { layout, revision: 'loaded', warnings: [] };
    } },
  };
  await window.HPPanelDesigner.open(panel);
  const session = panel._designerSession, ed = session.editor;
  const primary = () => panel.$('b-save-ha').classes.has('primary');
  const edit = () => { ed.addComponent('pump', 100, 100); session.updateStatus(); };
  assert.equal(primary(), false);
  edit();
  assert.equal(primary(), true);
  ed.undo();
  session.updateStatus();
  assert.equal(primary(), false);
  ed.redo();
  session.updateStatus();
  assert.equal(primary(), true);
  failSave = true;
  await session.save();
  assert.equal(primary(), true);
  failSave = false;
  await session.save();
  assert.equal(primary(), false);
  edit();
  assert.equal(primary(), true);
  await session.reload();
  assert.equal(primary(), false);
});
