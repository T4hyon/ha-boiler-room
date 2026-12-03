// Run with chrome-devtools-axi run < dev/symbol-scale.axi.js in an isolated browser
// session on dist/designer.html or dist/preview.html. This replaces the open drawing.
console.log(await page.eval(async () => {
  const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  function check(condition, message) { if (!condition) throw new Error(message); }
  const near = (a, b) => Math.abs(a - b) < 0.01;
  const panel = document.querySelector('heating-panel');
  const layout = {
    version: 1, width: 420, height: 300,
    components: [
      { id: 'supply', type: 'pump', x: 30, y: 50, props: { on: true, speed: 0.8 } },
      { id: 'return', type: 'pump', x: 235, y: 30 },
      { id: 'buffer', type: 'tank', x: 190, y: 135, props: { w: 105, h: 90 } },
    ],
    pipes: [{ from: 'supply.out', to: 'return.in' }],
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
  const canvas = root.getElementById('canvas');
  root.getElementById('z-fit').click();
  const snap = root.getElementById('snap');
  if (!snap.checked) snap.click();
  await frame();
  const bodySelector = '[data-outline="body"]';
  const supply = () => canvas.querySelector('[data-component="supply"]');
  const body = () => supply().querySelector(bodySelector);
  const size = (el) => el.getScreenCTM().a / canvas.getScreenCTM().a;
  const field = () => root.querySelector('#props label[title="Symbol scale"]')?.control;
  async function pick(x, y) {
    const { x: clientX, y: clientY } = new DOMPoint(x, y).matrixTransform(canvas.getScreenCTM());
    const target = root.elementFromPoint(clientX, clientY);
    check(canvas.contains(target), `drawing point ${x},${y} is off the canvas`);
    for (const type of ['pointerdown', 'pointerup']) {
      target.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX, clientY, pointerId: 7 }));
    }
    await frame();
  }
  async function scale(value) {
    const input = field();
    input.value = value;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await frame();
  }
  const outline = () => canvas.querySelector('.shape-outlines circle');
  const note = (part) => part.querySelector('text');
  const chip = (part) => part.querySelector('rect[data-outline]');
  const marker = () => canvas.querySelector('[data-port-ref="supply.out"] g').transform.baseVal.getItem(0).matrix;
  await pick(70, 90);
  check(field()?.selectedOptions[0].textContent === '100% (default)', 'default scale in component properties');
  check(near(size(body()), 1) && near(size(outline()), 1), 'symbol and outline start at native scale');
  await scale('200');
  check(near(size(body()), 2) && near(size(outline()), 2), 'outline doubles with the artwork');
  check(near(size(note(supply())), 2) && near(size(chip(supply())), 2), 'text and chip double with the artwork');
  await scale('50');
  check(near(size(body()), 0.5) && near(size(outline()), 0.5), 'outline shrinks with the artwork');
  check(near(size(note(supply())), 0.5) && near(size(chip(supply())), 0.5), 'text and chip shrink with the artwork');
  check(near(marker().e, 70) && near(marker().f, 70), 'port marker follows the scaled stub onto the grid');
  root.getElementById('b-undo').click();
  await frame();
  check(near(size(body()), 2), 'undo restores the earlier symbol size');
  root.getElementById('b-redo').click();
  await frame();
  check(near(size(body()), 0.5), 'redo restores the smaller size');
  await pick(250, 190);
  check(root.querySelector('#props input')?.value === 'buffer' && !field(), 'tank keeps its own dimensions');
  await pick(50, 70);
  check(field()?.value === '50', 'scaled artwork can be picked at the new size');
  if (panel) {
    root.getElementById('b-save-ha').click();
    for (let i = 0; i < 10 && panel._designerSession.editor.unsaved; i++) await frame();
    check(!panel._designerSession.editor.unsaved, 'saved to the mock Home Assistant backend');
    root.getElementById('b-back').click();
    await frame();
    const part = panel.shadowRoot.querySelector('[data-cid="supply"]');
    const pipe = panel.shadowRoot.querySelector('[data-cid="pipe0"] path');
    check(part?.querySelector('svg').width.baseVal.value === 40, 'panel shows the saved size');
    const textScale = note(part).getScreenCTM().a / part.querySelector(bodySelector).getScreenCTM().a;
    check(near(textScale, 1), 'panel scales the text with the artwork');
    const start = pipe.getPointAtLength(0), end = pipe.getPointAtLength(pipe.getTotalLength());
    check(near(start.x, 70) && near(start.y, 70) && near(end.x, 235) && near(end.y, 70), 'panel pipe is attached at both ends');
  }
  return `${panel ? 'Embedded' : 'Standalone'} scale properties, artwork, text, outline, snapped port, undo and redo passed`;
}));
