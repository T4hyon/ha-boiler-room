// Run on built dist/designer.html and dist/preview.html in an isolated Chrome session:
// chrome-devtools-axi run < dev/designer-properties.axi.js
console.log(await page.eval(async () => {
  const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  function check(condition, message) { if (!condition) throw new Error(message); }
  const panel = document.querySelector('heating-panel');
  const layout = {
    version: 1, width: 520, height: 390,
    components: [
      { id: 'a', type: 'pump', x: 55, y: 55, props: { on: '$running' } },
      { id: 'b', type: 'pump', x: 310, y: 55 },
      { id: 'tee', type: 'junction', x: 140, y: 210 },
      { id: 'buffer', type: 'tank', x: 65, y: 246, props: { w: 110, h: 80, sensors: { top: '$top' } } },
      { id: 'iv', type: 'valve', x: 420, y: 220 },
      { id: 'zv', type: 'valve2', x: 420, y: 300 },
    ],
    pipes: [{ from: 'a.out', to: 'b.in' }, { pts: [[310, 170], [450, 170]] }],
  };
  if (panel) {
    document.getElementById('edit').click();
    document.getElementById('ed-text').value = JSON.stringify(layout);
    document.getElementById('ed-save').click();
    await frame();
    panel.shadowRoot.querySelector('[data-action="edit-layout"]').click();
    for (let i = 0; i < 10 && !panel._designerSession; i++) await frame();
    check(panel._designerSession, 'embedded designer opened');
  } else {
    document.getElementById('b-paste').click();
    document.getElementById('paste-text').value = JSON.stringify(layout);
    document.getElementById('paste-ok').click();
  }
  const root = panel ? panel._designerSession.shadow : document;
  const svg = root.getElementById('canvas'), props = root.getElementById('props');
  root.getElementById('z-fit').click();
  await frame();
  async function select(x, y) {
    const { x: clientX, y: clientY } = new DOMPoint(x, y).matrixTransform(svg.getScreenCTM());
    for (const type of ['pointerdown', 'pointerup']) {
      const target = root.elementFromPoint(clientX, clientY);
      check(svg.contains(target), `drawing point ${x},${y} is off the canvas`);
      target.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX, clientY, pointerId: 7 }));
    }
    await frame();
  }
  const tabs = () => [...props.querySelectorAll('[role="tab"]')];
  const names = () => tabs().map((tab) => tab.textContent).join(', ');
  const button = (name) => tabs().find((tab) => tab.textContent === name);
  function visible(name) {
    const tab = button(name), panes = [...props.querySelectorAll('[role="tabpanel"]')];
    check(tab?.getAttribute('aria-selected') === 'true' && tab.tabIndex === 0, `${name} is selected`);
    check(tabs().filter((t) => t.tabIndex === 0).length === 1, 'only the active tab is in the tab order');
    const shown = panes.filter((p) => p.getClientRects().length);
    check(shown.length === 1 && shown[0].id === tab.getAttribute('aria-controls'), 'only the active pane is visible');
    const list = tab.parentElement;
    check(list.scrollWidth <= list.clientWidth, 'the tab strip fits the properties panel');
    return shown[0];
  }
  const field = (pane, name) => {
    const label = [...pane.querySelectorAll('label')].find((l) => l.textContent === name);
    check(label?.control, `visible field ${name}`);
    return label.control;
  };
  async function change(input, value) {
    input.value = value;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await frame();
  }
  await select(95, 95);
  check(names() === 'General, Connections, Values/Links', 'pump omits the empty Style tab');
  check(field(visible('General'), 'id').value === 'a', 'pump opens to General');
  const general = button('General');
  general.focus();
  general.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
  check(root.activeElement === button('Values/Links'), 'keyboard wraps and moves focus to the active tab');
  check(root.getElementById('b-undo').disabled, 'tab navigation does not edit the layout');
  const on = field(visible('Values/Links'), 'on');
  check(on.value === '$running', 'existing slot value is available');
  await change(on, '$new_slot');
  check(field(visible('Values/Links'), 'on').value === '$new_slot', 'slot edit retains the active tab');
  await select(350, 95);
  check(field(visible('Values/Links'), 'on').value === '', 'another pump opens to the last pump tab');
  await select(140, 210);
  check(names() === 'General, Connections', 'a tee has no Style or Values/Links tab');
  check(field(visible('General'), 'id').value === 'tee', 'tab choice does not carry across types');
  await select(119, 280);
  check(names() === 'General, Connections, Values/Links, Style', 'tank has all four tabs');
  button('Connections').click();
  check(/Ports[\s\S]*Coils[\s\S]*Heating rod/.test(visible('Connections').textContent), 'tank connections remain together');
  button('Values/Links').click();
  check(visible('Values/Links').textContent.includes('Sensor positions'), 'sensor positions are with readings');
  button('Style').click();
  await change(field(visible('Style'), 'Corner radius'), '12');
  button('General').click();
  check(JSON.parse(visible('General').querySelector('[data-json]').value).cornerRadius === 12, 'style updates raw props');
  await select(220, 95);
  check(names() === 'General, Style', 'pipe has two tabs');
  check(field(visible('General'), 'from').value === 'a.out', 'pipe routing is under General');
  button('Style').click();
  await change(field(visible('Style'), 'Corner radius'), '10');
  await select(370, 170);
  visible('Style');
  button('General').click();
  const raw = visible('General').querySelector('details');
  check(raw.open && JSON.parse(raw.querySelector('textarea').value).pts.length === 2, 'legacy route JSON is still directly editable');
  await select(220, 95);
  check(JSON.parse(visible('General').querySelector('[data-json]').value).radius === 10, 'pipe style persists after selection changes');
  await select(119, 280);
  visible('General');
  button('Style').click();
  check(field(visible('Style'), 'Corner radius').value === '12', 'tank choices and edits stay independent from pipe choices');
  const stepButton = (name) => [...visible('Style').querySelectorAll('button')].find((b) => b.textContent.startsWith(name));
  check(stepButton('1 px') && stepButton('Grid'), 'tank Style tab has the steps switch');
  stepButton('1 px').click();
  await frame();
  field(visible('Style'), 'Corner radius').parentElement.querySelector('button[data-dir="1"]').click();
  await frame();
  check(field(visible('Style'), 'Corner radius').value === '13', 'Style tab 1 px steps apply to the corner radius');
  stepButton('Grid').click();
  await frame();
  await select(350, 95);
  const pointerTab = button('General');
  pointerTab.focus();
  pointerTab.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
  check(!root.activeElement?.closest?.('#props'), 'a pointer click does not leave a property tab focused');
  const x = Number(field(visible('General'), 'x').value);
  (root.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
  await frame();
  check(Number(field(visible('General'), 'x').value) < x, 'ArrowLeft nudges the part after a tab click');
  const label = field(visible('General'), 'label');
  label.focus();
  label.select();
  document.execCommand('insertText', false, 'Pump B');
  check(label.value === 'Pump B', 'label edited like typing');
  const pressed = button('Values/Links');
  if (pressed.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, detail: 1 }))) pressed.focus();
  await frame();
  const released = pressed.isConnected ? pressed : props;
  released.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, detail: 1 }));
  released.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
  await frame();
  visible('Values/Links');
  check(!root.activeElement?.closest?.('#props'), 'a slow tab click leaves no property control focused');
  button('General').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
  await frame();
  check(JSON.parse(visible('General').querySelector('[data-json]').value).label === 'Pump B', 'a tab click commits the edited field');
  await select(460, 260);
  check(field(visible('General'), 'id').value === 'iv', 'inline valve selected');
  button('Values/Links').click();
  await select(460, 340);
  check(field(visible('General'), 'id').value === 'zv', 'zone valve opens to General');
  await change(field(visible('General'), 'type'), 'globe');
  check(field(visible('General'), 'type').value === 'globe', 'a type change keeps the current tab');
  await select(460, 260);
  check(field(visible('Values/Links'), 'more (slot)'), 'other valves keep their remembered tab');
  return `${panel ? 'Embedded' : 'Standalone'} designer: property tabs, focus, memory and edits passed at ${innerWidth}px`;
}));
