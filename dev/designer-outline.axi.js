// Browser regression for either dist/designer.html or dist/preview.html. Run in an isolated
// Chrome session (the fixture replaces the current drawing): chrome-devtools-axi run < dev/designer-outline.axi.js
console.log(await page.eval(async () => {
  const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  function check(condition, message) { if (!condition) throw new Error(message); }
  const panel = document.querySelector('heating-panel');
  const layout = {
    version: 1, width: 520, height: 540,
    components: [
      { id: 'case', type: 'housing', x: 255, y: 16, props: { w: 235, h: 125, label: 'Plant' } },
      { id: 'a', type: 'pump', x: 55, y: 55, props: { on: '$running' } },
      { id: 'b', type: 'pump', x: 310, y: 55 },
      { id: 'c', type: 'pump', x: 310, y: 183 },
      { id: 'zone', type: 'valve2', x: 180, y: 130, props: { dir: 'down', motor: false } },
      { id: 'tee', type: 'junction', x: 140, y: 210 },
      { id: 'buffer', type: 'tank', x: 65, y: 246, props: { w: 110, h: 80, ports: { eye: { side: 'right', at: 0.5 } } } },
      { id: 'solar', type: 'pv', x: 300, y: 275 },
      { id: 'rod', type: 'regulator', x: 400, y: 455 },
    ],
    pipes: [
      { from: 'a.out', to: 'b.in' },
      { pts: [[30, 61], [142, 61]] }, // pump's old viewBox corner
      { pts: [[410, 124], [470, 124]] }, // inside the housing
      { pts: [[224, 265], [224, 340]] }, // tank gutter, outside the body and nozzle
      { from: 'solar.out', to: 'rod.left', kind: 'wire' },
    ],
  };
  const powerNozzles = (scope) => [...scope.querySelectorAll('[data-power-nozzle]')].map((el) => el.dataset.powerNozzle).join();
  if (panel) {
    // Mock backend, real panel renderer and embedded designer bundle (including shadow CSS).
    document.getElementById('edit').click();
    document.getElementById('ed-text').value = JSON.stringify(layout);
    document.getElementById('ed-save').click();
    await frame();
    check(powerNozzles(panel.shadowRoot.querySelector('[data-cid="solar"]')) === 'out', 'panel marks only the wired PV output');
    panel.shadowRoot.querySelector('[data-action="edit-layout"]').click();
    for (let i = 0; i < 10 && !panel._designerSession; i++) await frame();
    check(panel._designerSession, 'embedded designer opened');
  } else {
    document.getElementById('b-paste').click();
    document.getElementById('paste-text').value = JSON.stringify(layout);
    document.getElementById('paste-ok').click();
  }
  const root = panel ? panel._designerSession.shadow : document;
  const svg = root.getElementById('canvas');
  root.getElementById('z-fit').click();
  await frame();
  const marker = (ref) => svg.querySelector(`[data-port-ref="${ref}"]`);
  const outline = () => svg.querySelector('.shape-outlines > g');
  const part = () => root.querySelector('#props input')?.value;
  function pointer(type, [x, y]) {
    const { x: clientX, y: clientY } = new DOMPoint(x, y).matrixTransform(svg.getScreenCTM());
    const target = root.elementFromPoint(clientX, clientY);
    check(svg.contains(target), `drawing point ${x},${y} is off the canvas`);
    target.dispatchEvent(new PointerEvent(`pointer${type}`, { bubbles: true, clientX, clientY, pointerId: 7 }));
  }
  async function click(point) {
    pointer('down', point); pointer('up', point);
    await frame();
  }
  check(marker('a.out')?.classList.contains('pc'), 'connected marker is visible without selecting the pump');
  check(marker('a.in')?.classList.contains('po'), 'unconnected marker is visible');
  check(svg.querySelector('[data-h="tank-port"][data-k="buffer.port.eye"]'), 'tank keeps its interactive nozzle');
  check(!svg.querySelector('[data-power-nozzle]'), 'editor draws only one marker per PV port');
  check(marker('solar.out')?.classList.contains('pc') && marker('solar.aux')?.classList.contains('pq'), 'editor marks wired and free PV ports');
  await click([64, 61]);
  check(svg.querySelector('.sel-pipe'), 'a pipe in the pump viewBox gutter is clickable');
  await click([450, 124]);
  check(svg.querySelector('.sel-pipe'), 'a pipe in a housing takes precedence over the housing');
  await click([224, 270]);
  check(svg.querySelector('.sel-pipe'), 'tank art still leaves its gutter free for pipes');
  await click([95, 95]);
  check(part() === 'a', 'actual pump body selects the pump');
  check(outline()?.querySelector('circle') && outline().getBBox().y > 55, 'outline traces the pump circle, not the viewBox');
  check(outline().querySelectorAll('rect').length === 4, 'outline also traces both nozzles');
  pointer('move', [135, 95]);
  await frame();
  check(marker('a.out').classList.contains('hot'), 'connected port highlights on hover');
  if (root.getElementById('snap').checked) root.getElementById('snap').click();
  pointer('down', [95, 95]); pointer('move', [105, 105]); pointer('up', [105, 105]);
  await frame();
  const moved = marker('a.out').querySelector('g').transform.baseVal.getItem(0).matrix;
  check(Math.abs(moved.e - 145) < 1 && Math.abs(moved.f - 105) < 1, 'port moves with the whole pump');
  root.getElementById('b-undo').click();
  await frame();
  await click([160, 95]);
  const end = svg.querySelector('.h-end[data-k="to"]');
  check(end, 'selected pipe has a reconnect handle');
  pointer('down', [310, 95 + +end.getAttribute('r')]);
  pointer('move', [310, 223]);
  await frame();
  check(marker('c.in').classList.contains('hot'), 'port highlights under a dragged pipe end');
  pointer('up', [310, 223]);
  await frame();
  check(marker('c.in').classList.contains('pc') && marker('b.in').classList.contains('po'), 'reconnect updates the pipe to the fixed port');
  await click([310, 95]);
  check(part() === 'b', 'clicking a fixed marker selects its component');
  pointer('down', [310, 95]); pointer('move', [390, 223]); pointer('up', [390, 223]);
  await frame();
  check(marker('b.in').classList.contains('pc') && marker('c.out').classList.contains('pc'), 'dragging between fixed markers starts a pipe');
  await click([210, 170]);
  check(part() === 'zone', 'rotated valve keeps its transformed hit shape');
  while (svg.getScreenCTM().a > 1) root.getElementById('z-out').click();
  await click([204, 170]);
  check(part() === 'zone', 'thin valve is easy to grab beside its painted centre when zoomed out');
  await click([140, 216]);
  check(part() === 'tee', 'junction is easy to grab just outside its painted dot');
  root.getElementById('m-test').click();
  await frame();
  const pump = () => svg.querySelector('[data-component="a"]');
  const running = !!pump().querySelector('.hc-spin');
  await click([95, 95]);
  check(!!pump().querySelector('.hc-spin') !== running, 'painted controls still work in test mode');
  check(powerNozzles(svg.querySelector('[data-component="solar"]')) === 'out', 'test mode marks only the wired PV output');
  return `${panel ? 'Embedded' : 'Standalone'} designer: outline, pipe picking, all-port markers, movement and reconnect passed`;
}));
