/* Layout designer — page controller (DOM, pointer input, panels). The editing itself
 * lives in designer-model.js; drawing reuses the component library in components.js.
 */
window.HPDesignerUI = { mount(root, embedded) {
  'use strict';
  const HC = window.HC, Lib = window.HeatingPanelLib, D = window.HPDesigner;
  const PRECISIONS = [1, 2, 3, 4, 5, 6];
  const DEMO = window.HP_DEMO_LAYOUT || D.blankLayout();
  const $ = (id) => root.getElementById(id);
  const surface = root.body || $('app');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const isNum = (v) => typeof v === 'number' && isFinite(v);
  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const NON_TEXT_INPUTS = new Set(['checkbox', 'radio', 'range', 'color', 'button', 'submit', 'reset', 'file', 'image']);
  const MARGIN = 80, HIT = 11, LS_KEY = 'hp-designer-layout', LS_EXPORTED = 'hp-designer-exported', LS_VIEW = 'hp-designer-view', LS_CURRENT = 'hp-designer-current';
  // In Home Assistant only the precision is kept between sessions (per browser).
  const LS_HA_VIEW = 'hp-panel-designer-view', VIEW_KEY = embedded ? LS_HA_VIEW : LS_VIEW;
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } },
  };

  // ------------------------------------------------------------------ state
  let ed = embedded?.editor;
  if (!ed) try {
    const saved = store.get(LS_KEY);
    const at = safeParse(store.get(LS_CURRENT)) || {};
    ed = saved ? new D.Editor(JSON.parse(saved), { unsaved: store.get(LS_EXPORTED) !== '1', tab: at.tab, drawing: at.drawing }) : new D.Editor(DEMO);
  } catch (e) { ed = new D.Editor(DEMO); }
  let clipboard = null; // components copied with Ctrl+C, for pasting into this or another drawing
  const test = new D.TestValues();
  // pxSteps: position steppers move by 1 px instead of one grid unit
  // precision: decimal places of fractional positions (tank heights, tank side ends)
  let viewSaved = store.get(VIEW_KEY); // the view settings as last read or written, written again only when they change
  const view = Object.assign({ zoom: 1, grid: 10, snap: true, precision: D.PRECISION },
    embedded ? pick1(safeParse(viewSaved), 'precision') : safeParse(viewSaved), { mode: 'edit', pxSteps: false });
  if (!PRECISIONS.includes(view.precision)) view.precision = D.PRECISION;
  let gesture = null, hover = null, syncedAt = -1, testRev = 0, lastTap = null, spaceHold = null, overCanvas = false;
  const svg = $('canvas'), stage = $('stage');
  const pointers = new Map();
  $('styles').innerHTML = `${HC.junction()}<style>${Lib.PARTS_CSS}</style>`;
  applyGrid();

  function safeParse(s) { try { return s ? JSON.parse(s) : null; } catch (e) { return null; } }
  function saveView() {
    const s = JSON.stringify(embedded ? { precision: view.precision } : { zoom: view.zoom, grid: view.grid, snap: view.snap, precision: view.precision });
    if (s !== viewSaved && store.set(VIEW_KEY, s)) viewSaved = s;
  }
  function pick1(o, key) { return isObj(o) && Object.hasOwn(o, key) ? { [key]: o[key] } : null; }
  function applyGrid() { ed.grid = view.snap ? view.grid : 1; ed.precision = view.precision; }
  /** A fraction as shown in fields and hints: rounded to the precision, not clamped. */
  const fmtFrac = (f) => D.fracText(f, view.precision);
  /** A port reference as shown: a tank side fraction rounded to the precision. */
  const fmtRef = (ref) => D.refText(ref, view.precision);
  const dim = (v, d) => (isNum(v) && v > 0 ? v : d);
  const px = (n) => n / view.zoom; // screen pixels -> drawing units

  // ------------------------------------------------------------------ drawing
  let raf = 0;
  function schedule() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); }); }

  const artCache = new Map();
  /** Title of a gate's or tile's target tab, or '' when it names no tab. */
  function targetTitle(c) {
    const t = isObj(c.props) && ed.tabs().find((x) => x.id === c.props.tab);
    return t ? t.title : '';
  }
  function art(c, props = Lib.resolveProps(c, (k) => test.val(k))) {
    if (view.mode !== 'edit') props = { ...props, connected: ed.pipeRefs(c.id) };
    else if (c.type === 'tank') props = { ...props, ports: undefined }; // interactive nozzles have their own layer
    if (c.type === 'meter') props = Lib.meterSample(props, null).props;
    if (Lib.LINK_TYPES.includes(c.type) && isObj(props)) {
      props.target = targetTitle(c);
      props.link = !!linkTarget(c);
    }
    const key = c.type + JSON.stringify(props);
    let m = artCache.get(key);
    if (m === undefined) {
      try { m = Lib.TYPES.includes(c.type) && typeof HC[c.type] === 'function' ? HC[c.type](props) : null; } catch (e) { m = null; }
      if (artCache.size > 400) artCache.clear();
      artCache.set(key, m);
    }
    if (!m) return `<g transform="translate(${c.x} ${c.y})"><rect data-outline="body" class="bad" width="80" height="40" rx="6"/><text x="40" y="25" text-anchor="middle" fill="#ff8a8a" font-size="12">${esc(c.id)}?</text></g>`;
    const scale = HC.symbolScale(c);
    const [, w, h] = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(m) || [];
    return HC.portJoins(c, c.portAnchors ? ed.pipeRefs(c.id) : []) + HC.place(m, c.x, c.y, scale)
      + HC.partLabelSvg(c, props, w * scale, h * scale);
  }

  function draw() {
    if (syncedAt !== ed.version) { test.sync(ed.doc); syncedAt = ed.version; }
    const L = ed.cur, W = dim(L.width, 1200), H = dim(L.height, 800);
    svg.setAttribute('viewBox', `${-MARGIN} ${-MARGIN} ${W + 2 * MARGIN} ${H + 2 * MARGIN}`);
    svg.style.width = `${Math.round((W + 2 * MARGIN) * view.zoom)}px`;
    svg.style.height = `${Math.round((H + 2 * MARGIN) * view.zoom)}px`;
    svg.innerHTML = scene(W, H);
    drawOutlines();
    surface.classList.toggle('test', view.mode === 'test');
    renderToolbar();
    renderViews();
    if (!gesture) { renderSide(); renderIssues(); refreshParts(); }
    if (embedded) embedded.onDraw();
    else updateSaveButtons();
    saveView();
  }

  function symbol(c, props) {
    return `<g data-component="${esc(c.id)}" pointer-events="none">${art(c, props)}</g>`;
  }

  // A screen-sized grab area at the centre of thin parts, behind their visible artwork.
  const smallParts = new Set(['junction', 'valve2', 'valve', 'valve3', 'mixer', 'checkvalve']);
  function grabZone(c) {
    if (!smallParts.has(c.type)) return '';
    const [a, b = a] = ed.portsOf(c);
    if (!a) return '';
    const [x, y] = a.point.map((v, i) => (v + b.point[i]) / 2);
    return `<circle data-grab="${esc(c.id)}" cx="${x}" cy="${y}" r="${px(8)}" fill="transparent"/>`;
  }

  let pipeExplanation = '';
  function scene(W, H) {
    const { v } = ed.prepared();
    const edit = view.mode === 'edit';
    const sel = new Set(ed.sel);
    const comps = ed.components.filter((c) => isObj(c) && isNum(c.x) && isNum(c.y));
    let s = `<defs><pattern id="gp" width="${view.grid}" height="${view.grid}" patternUnits="userSpaceOnUse"><rect width="${px(1.3)}" height="${px(1.3)}" fill="#3a4554"/></pattern>
<filter id="selection-edge" x="-80%" y="-80%" width="260%" height="260%">
  <feMorphology in="SourceAlpha" operator="dilate" radius="${px(2)}"/>
  <feComposite in2="SourceAlpha" operator="out" result="edge"/>
  <feFlood class="selection-color"/><feComposite in2="edge" operator="in"/>
</filter></defs>
<rect x="${-MARGIN}" y="${-MARGIN}" width="${W + 2 * MARGIN}" height="${H + 2 * MARGIN}" fill="#0b0e12"/>
<rect width="${W}" height="${H}" fill="#151b23"/>${edit ? `<rect width="${W}" height="${H}" fill="url(#gp)"/>` : ''}<rect class="area" width="${W}" height="${H}"/>`;
    for (const c of comps) if (c.type === 'housing') s += symbol(c);
    const pipes = v.pipes || [];
    const paths = HC.routeWithHops(pipes, { ...ed.cur.pipeStyle });
    const resolved = comps.map((c) => ({ c, p: Lib.resolveProps(c, (k) => test.val(k)) }));
    const props = new Map(resolved.map(({ c, p }) => [c, p]));
    const valves = new Map(resolved.filter(({ c }) => HC.isPositionValve(c.type)).map(({ c, p }) => [c.id, p]));
    const flow = Lib.automaticFlow(ed.cur, pipes, resolved);
    const { states, valveColors, media, livePorts } = Lib.pipeStates(pipes, valves, (v) => test.resolve(v), Lib.consumerFeeds(resolved), flow);
    for (const [id, color] of valveColors) valves.get(id).color ??= color;
    const drawn = (c) => Lib.drawProps(c, props.get(c), { media, livePorts, openEnds: v.openEnds, flow });
    const i = selectedPipe();
    pipeExplanation = isObj(ed.pipes[i]) ? Lib.explainPipe({ p: ed.pipes[i], i, state: states[pipes.findIndex((r) => r.i === i)], flow }) : '';
    pipes.forEach(({ p, i }, k) => {
      const d = paths[k], { color, on, sp, pv, direction } = states[k];
      s += p.kind === 'wire' ? `<g pointer-events="none">${HC.wire(d, { on, speed: sp, pv })}</g>`
        : `<g pointer-events="none" opacity="${on ? 1 : 0.45}">${HC.pipePath(d, { color, flow: on ? direction : 0, speed: sp })}</g>`;
      if (sel.has(`p:${i}`)) s += `<path class="sel-pipe" d="${d}" stroke-width="${px(2)}"/>`;
    });
    for (const c of comps) s += grabZone(c);
    for (const c of comps) if (c.type === 'junction') s += symbol(c, drawn(c));
    for (const c of comps) if (c.type !== 'housing' && c.type !== 'junction') s += symbol(c, drawn(c));
    s += '<g class="shape-outlines" pointer-events="none" aria-hidden="true"/>';
    if (edit) s += housingHandles() + tankLayer() + labelHandle() + portLayer(comps) + pipeHandles() + junctionHandle();
    s += overlay();
    return s;
  }

  /** Trace the union of the painted body, protrusions and nozzles, without outlining their seams. */
  function drawOutlines() {
    const selected = new Set(ed.sel.filter((key) => key.startsWith('c:')).map((key) => key.slice(2)));
    const port = selectedTankPort();
    if (port) selected.add(port.id);
    if (!selected.size) return;
    const fromScreen = svg.getScreenCTM()?.inverse();
    if (!fromScreen) return;
    const layer = svg.querySelector('.shape-outlines'), ns = svg.namespaceURI;
    const groups = new Map();
    for (const part of svg.querySelectorAll('[data-component], [data-port-owner]')) {
      const id = part.dataset.component ?? part.dataset.portOwner;
      if (!selected.has(id)) continue;
      let group = groups.get(id);
      if (!group) {
        group = document.createElementNS(ns, 'g');
        group.setAttribute('filter', 'url(#selection-edge)');
        groups.set(id, group);
      }
      for (const el of part.querySelectorAll('[data-outline]')) {
        const screen = el.getScreenCTM();
        if (!screen) continue;
        let shape;
        if (el.localName === 'text') {
          const box = el.getBBox();
          if (!box.width || !box.height) continue;
          shape = document.createElementNS(ns, 'rect');
          for (const key of ['x', 'y', 'width', 'height']) shape.setAttribute(key, box[key]);
        } else {
          shape = el.cloneNode(false);
          for (const attr of ['data-outline', 'class', 'opacity', 'fill-opacity', 'stroke-opacity', 'stroke-dasharray']) shape.removeAttribute(attr);
          if (shape.getAttribute('fill') !== 'none') shape.setAttribute('fill', '#000');
        }
        const { a, b, c, d, e, f } = fromScreen.multiply(screen);
        shape.setAttribute('transform', `matrix(${a} ${b} ${c} ${d} ${e} ${f})`);
        group.append(shape);
      }
    }
    layer.replaceChildren(...groups.values());
  }

  function portLayer(comps) {
    const conn = ed.connections(), selected = selectedTankPort();
    const mark = gesture ? gesture.target : hover;
    let s = '';
    for (const c of comps) {
      for (const port of ed.portsOf(c)) {
        const tank = c.type === 'tank' && HC.tankConnection(port.name, c.props?.ports);
        if (tank) {
          const on = port.ref === selected?.ref;
          const [x, y] = port.point;
          s += `<g class="h-nozzle${mark?.ref === port.ref ? ' hot' : ''}" data-port-owner="${esc(c.id)}" data-h="tank-port" data-k="${esc(port.ref)}">${HC.tankNozzle(port, tank, Math.max(1, px(0.75)))}<title>${esc(tank.label || port.name)}: drag to move; select for properties and wiring</title></g>`;
          if (on) {
            s += `<circle class="sel-nozzle" cx="${x}" cy="${y}" r="${px(8)}" stroke-width="${px(1.5)}"/>`;
            const [dx, dy] = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] }[port.dir];
            s += connectHandle(x, y, x + dx * px(25) - dy * px(14), y + dy * px(25) + dx * px(14), port.ref);
          }
          continue;
        }
        const cls = conn.get(port.ref) ? 'pc' : port.optional ? 'pq' : 'po';
        const [x, y] = port.point;
        // A junction is already a dot; its undirected port has no inward side for a nozzle.
        const marker = port.dir ? HC.tankNozzle(port, {}, px(0.65))
          : `<circle data-outline class="nozzle-rim" cx="${x}" cy="${y}" r="${px(3.5)}" stroke-width="${px(1)}"/>`;
        s += `<g class="fixed-port ${cls}${mark?.ref === port.ref ? ' hot' : ''}" data-port-owner="${esc(c.id)}" data-port-ref="${esc(port.ref)}">${marker}</g>`;
      }
    }
    if (mark?.point && mark.c?.type === 'tank') s += `<circle class="hotmark" cx="${mark.point[0]}" cy="${mark.point[1]}" r="${px(6)}" stroke-width="${px(1.5)}"/>`;
    return s;
  }

  /** Bend, segment and end handles of the one selected pipe. */
  function pipeHandles() {
    const i = selectedPipe();
    if (i < 0) return '';
    const p = ed.pipes[i], pts = ed.route(i);
    if (!isObj(p) || !pts || p.pts) return '';
    let s = '';
    pts.slice(1).forEach((q, k) => {
      const a = pts[k];
      if (Math.abs(q[0] - a[0]) + Math.abs(q[1] - a[1]) < px(36)) return;
      const [mx, my] = [(a[0] + q[0]) / 2, (a[1] + q[1]) / 2], h = px(5.5);
      s += `<rect data-h="seg" data-k="${k}" class="h-seg" x="${mx - h}" y="${my - h}" width="${2 * h}" height="${2 * h}" transform="rotate(45 ${mx} ${my})" stroke-width="${px(1.2)}"><title>Drag to add a bend</title></rect>`;
    });
    (Array.isArray(p.via) ? p.via : []).forEach((q, k) => {
      if (Array.isArray(q)) s += `<circle data-h="via" data-k="${k}" class="h-via" cx="${q[0]}" cy="${q[1]}" r="${px(6.5)}" stroke-width="${px(2)}"><title>Drag to move the bend; double-tap to remove it</title></circle>`;
    });
    s += `<circle data-h="end" data-k="from" class="h-end" cx="${pts[0][0]}" cy="${pts[0][1]}" r="${px(9)}" stroke-width="${px(2)}"><title>Drag to another port</title></circle>`;
    s += `<circle data-h="end" data-k="to" class="h-end" cx="${pts.at(-1)[0]}" cy="${pts.at(-1)[1]}" r="${px(9)}" stroke-width="${px(2)}"><title>Drag to another port</title></circle>`;
    return s;
  }

  function selectedHousing() {
    const c = ed.sel.length === 1 && ed.sel[0].startsWith('c:') ? ed.component(ed.sel[0].slice(2)) : null;
    return c?.type === 'housing' && isNum(c.x) && isNum(c.y) ? c : null;
  }

  /** A selected frame has edge hit areas and four visible corner grips. */
  function housingHandles() {
    const c = selectedHousing();
    if (!c) return '';
    const { x, y, w, h } = D.housingFrame(c);
    if (!(w > 0 && h > 0)) return '';
    const hit = Math.min(px(7), w / 4, h / 4), grip = Math.min(px(3), hit);
    const handle = (edge, cursor) => `data-h="housing" data-k="${edge}" style="cursor:${cursor}-resize"`;
    const title = '<title>Drag to resize the housing without moving its contents</title>';
    const line = (edge, cursor, x1, y1, x2, y2) => `<line ${handle(edge, cursor)} class="h-frame-edge" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke-width="${2 * hit}">${title}</line>`;
    const corner = (edge, cursor, cx, cy) => `<g ${handle(edge, cursor)}><rect class="h-frame-hit" x="${cx - hit}" y="${cy - hit}" width="${2 * hit}" height="${2 * hit}"/><rect class="h-frame-grip" x="${cx - grip}" y="${cy - grip}" width="${2 * grip}" height="${2 * grip}"/>${title}</g>`;
    const r = x + w, b = y + h;
    return line('n', 'ns', x, y, r, y) + line('s', 'ns', x, b, r, b)
      + line('w', 'ew', x, y, x, b) + line('e', 'ew', r, y, r, b)
      + corner('nw', 'nwse', x, y) + corner('ne', 'nesw', r, y)
      + corner('sw', 'nesw', x, b) + corner('se', 'nwse', r, b);
  }

  /** What dragging a tank part does, for its tooltip and the hint line. */
  function tankPartTip(s) {
    return s.kind === 'sensor' ? `Drag to move the ${s.key} sensor up or down`
      : `Drag to move ${s.kind === 'coil' ? `coil ${s.n + 1}` : 'the heating rod'} up or down, or across the tank to the other side`;
  }
  /** The selected tank and its handle with this key, or null. */
  function tankPartAt(key) {
    const c = ed.sel.length === 1 && ed.sel[0].startsWith('c:') ? ed.component(ed.sel[0].slice(2)) : null;
    const s = D.tankHandles(c).find((q) => q.key === key);
    return s ? { c, s } : null;
  }
  /** Drag handles over the coils, heating rod and sensor indicators of the one selected tank. */
  function tankLayer() {
    const c = ed.sel.length === 1 && ed.sel[0].startsWith('c:') ? ed.component(ed.sel[0].slice(2)) : null;
    const active = gesture && gesture.type === 'tank' ? gesture.key : null;
    return D.tankHandles(c).map((s) => {
      const rx = s.kind === 'sensor' ? px(6) + s.h / 2 : px(6);
      return `<rect data-h="tank" data-k="${s.key}" class="h-sensor${s.kind === 'sensor' ? '' : ' h-part'}${s.key === active ? ' on' : ''}" x="${s.x - px(3)}" y="${s.y - px(3)}" width="${s.w + px(6)}" height="${s.h + px(6)}" rx="${rx}" stroke-width="${px(1.5)}"><title>${esc(tankPartTip(s))}</title></rect>`;
    }).join('');
  }

  /** The label of part c as the canvas draws it (bindings resolved with the test values), or null. */
  function shownLabel(c) {
    return c && HC.LABEL_TYPES.includes(c.type) ? D.partLabel(c, Lib.resolveProps(c, (k) => test.val(k))) : null;
  }
  /** Drag area over the label of the one selected part: drag to place the label. */
  function labelHandle() {
    const c = ed.sel.length === 1 && ed.sel[0].startsWith('c:') ? ed.component(ed.sel[0].slice(2)) : null;
    const l = shownLabel(c);
    if (!l) return '';
    const { x, y, w, h } = l.box, pad = px(3);
    return `<rect data-h="label" data-k="${esc(c.id)}" class="h-label${gesture?.type === 'label' ? ' on' : ''}" x="${x - pad}" y="${y - pad}" width="${w + 2 * pad}" height="${h + 2 * pad}" rx="${px(4)}" stroke-width="${px(1.2)}"><title>Drag to place the label</title></rect>`;
  }

  /** Connect handle of the one selected junction: drag it (mouse or touch) to start a pipe there. */
  function junctionHandle() {
    const c = ed.sel.length === 1 && ed.sel[0].startsWith('c:') ? ed.component(ed.sel[0].slice(2)) : null;
    if (!c || c.type !== 'junction' || !isNum(c.x) || !isNum(c.y)) return '';
    return connectHandle(c.x, c.y, c.x + px(24), c.y - px(24), `${c.id}.port`);
  }

  function connectHandle(x, y, hx, hy, ref) {
    const a = px(4.5);
    return `<line class="h-link-stem" x1="${x}" y1="${y}" x2="${hx}" y2="${hy}" stroke-width="${px(1.5)}"/>`
      + `<g data-h="link" data-k="${esc(ref)}" class="h-link"><circle cx="${hx}" cy="${hy}" r="${px(10)}" stroke-width="${px(2)}"/>`
      + `<path d="M${hx - a} ${hy}H${hx + a}M${hx} ${hy - a}V${hy + a}" stroke-width="${px(2)}"/><title>Drag to start a pipe</title></g>`;
  }

  function overlay() {
    if (!gesture) return '';
    if (gesture.type === 'marquee') {
      const r = rectOf(gesture.start, gesture.cur);
      return `<rect class="marquee" x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" stroke-width="${px(1)}"/>`;
    }
    const ending = gesture.type === 'end';
    if ((!ending && gesture.type !== 'connect') || ((ending || gesture.selectOnClick) && !gesture.started)) return '';
    const anchor = ed.resolveRef(gesture.anchor);
    if (!anchor) return '';
    const target = gesture.target && { point: gesture.target.point, dir: ed.resolveRef(gesture.target.ref)?.dir };
    const free = target || { point: gesture.cur, dir: null };
    const [from, to] = ending && gesture.end === 'from' ? [free, anchor] : [anchor, free];
    const pts = HC.routePorts(from, to, gesture.via) || [from.point, to.point];
    let s = `<path class="preview" d="M${pts.map((q) => q.join(' ')).join(' L')}" stroke-width="${px(2.5)}"/>`;
    if (ending && target) s += `<circle class="h-end-target" cx="${target.point[0]}" cy="${target.point[1]}" r="${px(12)}" stroke-width="${px(2.5)}"/>`;
    else if (gesture.target?.pipe != null) s += `<circle class="tee-ghost" cx="${target.point[0]}" cy="${target.point[1]}" r="${px(6)}" stroke-width="${px(1.5)}"/>`;
    return s;
  }

  const rectOf = (a, b) => ({ x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(a[0] - b[0]), h: Math.abs(a[1] - b[1]) });
  /** The tab a gate or tile opens (in test mode), or null. */
  function linkTarget(c) {
    if (!isObj(c) || !Lib.LINK_TYPES.includes(c.type) || !isObj(c.props)) return null;
    const t = ed.tab(c.props.tab);
    return t && t.drawing !== ed.drawingId && ed.drawingOf(t.drawing) ? t.id : null;
  }
  function selectedPipe() { return ed.sel.length === 1 && ed.sel[0].startsWith('p:') ? +ed.sel[0].slice(2) : -1; }
  function selectedTankPort() { return ed.sel.length === 1 && ed.sel[0].startsWith('tp:') ? ed.tankPort(ed.sel[0].slice(3)) : null; }
  function selectTankPort(ref) {
    const port = ed.tankPort(ref);
    if (!port) return;
    if (!selectedTankPort()) $('props').parentElement.scrollTop = 0;
    ed.sel = [`tp:${port.ref}`];
  }
  function withoutTankPort() { return ed.sel.filter((k) => !k.startsWith('tp:')); }
  const editsInGesture = (g) => ['move', 'via', 'seg', 'tank', 'tank-port', 'housing', 'label'].includes(g.type);

  // ------------------------------------------------------------------ pointer input
  function capture(el, id) { try { el.setPointerCapture(id); } catch (e) { /* pointer already gone */ } }

  function toLayout(ev) {
    const m = svg.getScreenCTM();
    if (!m) return [0, 0];
    const pt = svg.createSVGPoint();
    pt.x = ev.clientX; pt.y = ev.clientY;
    const q = pt.matrixTransform(m.inverse());
    return [q.x, q.y];
  }

  function componentAt(target) {
    // The browser resolves painted fills/strokes and SVG transforms in actual draw order.
    const id = target.closest?.('[data-outline]')?.closest('[data-component]')?.dataset.component;
    return id ? ed.component(id) : null;
  }
  function smallComponentAt(target) {
    const id = target.dataset?.grab;
    return id ? ed.component(id) : null;
  }

  /** A free tank edge starts a pipe on drag, but clicks still select the tank. */
  function pick(p, target, alt = false) {
    const c = componentAt(target);
    const port = ed.portAt(p, px(8), undefined, { discrete: true, nozzles: false });
    const pipe = !c || c.type === 'housing' ? ed.pipeAt(p, px(7)) : null;
    if (port && (alt || !pipe || port.d <= px(5) || port.d <= pipe.dist)) {
      const owner = ed.component(port.ref.slice(0, port.ref.indexOf('.')));
      if (owner?.type === 'junction' && !alt) return { kind: 'comp', c: owner, ref: port.ref };
      return { kind: 'port', ref: port.ref, point: port.point, c: owner };
    }
    if (pipe) return { kind: 'pipe', i: pipe.i };
    if (c?.type === 'tank' && target.matches?.('[data-outline="body"]')) {
      const edge = ed.tankSideAt(p, px(6));
      if (edge?.c === c) return { kind: 'port', ...edge };
    }
    const part = c || smallComponentAt(target);
    return part ? { kind: 'comp', c: part } : null;
  }

  /** Drop target for a pipe end: a port (or tank side), else a pipe to tee into. */
  function dropTarget(p, g) {
    const ending = g.type === 'end', radius = px(HIT + 4);
    const port = ed.portAt(p, radius, ending ? undefined : g.anchor, { discrete: ending });
    if (ending) return port ? (port.ref === g.anchor ? null : port) : ed.tankSideAt(p, radius, { exclude: g.anchor });
    if (port) return port;
    const hit = ed.pipeAt(p, px(8));
    if (hit) {
      const point = ed.pipeSplitPoint(hit.i, p);
      if (point) return { pipe: hit.i, point };
    }
    return null;
  }

  svg.addEventListener('pointerdown', (ev) => {
    pointers.set(ev.pointerId, [ev.clientX, ev.clientY]);
    if (pointers.size === 2) { // pinch to zoom
      if (gesture) cancelEdit(gesture);
      const [a, b] = [...pointers.values()];
      gesture = { type: 'pinch', d0: Math.hypot(a[0] - b[0], a[1] - b[1]), z0: view.zoom, mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
      return;
    }
    if (pointers.size > 2) return;
    const mods = { button: ev.button, shiftKey: ev.shiftKey, ctrlKey: ev.ctrlKey, metaKey: ev.metaKey, space: !!spaceHold };
    // Middle button or Space+drag pans anywhere, also over parts.
    const early = D.pressIntent({ ...mods, onPart: true });
    if (!early) return;
    if (embedded) svg.focus({ preventScroll: true });
    capture(svg, ev.pointerId);
    if (early === 'pan') { ev.preventDefault(); startPan(ev); return; }
    const p = toLayout(ev);
    const add = early === 'toggle';
    if (view.mode === 'test') {
      const c = componentAt(ev.target) || smallComponentAt(ev.target);
      const target = linkTarget(c);
      if (target) { const title = targetTitle(c); goTab(target); flash(`Opened tab "${title}"`); return; }
      const slots = c ? test.controlSlots(c, ed.ownerKey(c.id)) : [];
      if (slots.length) {
        const values = test.press(slots, c);
        testRev++;
        flash(slots.map((s, i) => `${s} → ${fmtValue(values[i])}`).join(', '));
        schedule();
        return;
      }
      const pipe = !c && ed.pipeAt(p, px(7));
      if (pipe) { ed.sel = [`p:${pipe.i}`]; schedule(); return; }
      if (!c && ed.sel.length) { ed.sel = []; schedule(); }
      startPan(ev);
      return;
    }
    const handle = ev.target.closest && ev.target.closest('[data-h]');
    if (handle?.dataset.h === 'housing' && !add) {
      const c = selectedHousing();
      if (!c) return;
      gesture = { type: 'housing', id: c.id, frame: D.housingFrame(c), edge: handle.dataset.k, start: p, started: false };
      return;
    }
    if (handle?.dataset.h === 'label' && !add) {
      const l = shownLabel(ed.component(handle.dataset.k));
      if (!l) return;
      gesture = { type: 'label', id: handle.dataset.k, at: [l.x, l.y], start: p, started: false };
      return;
    }
    if (handle?.dataset.h === 'tank-port') {
      const ref = handle.dataset.k, port = ed.resolveRef(ref);
      if (!port) return;
      selectTankPort(ref);
      gesture = ev.altKey ? { type: 'connect', anchor: ref, cur: p, start: p, target: null }
        : { type: 'tank-port', ref, original: ref, start: p, at: port.point, started: false };
      schedule();
      return;
    }
    if (handle && handle.dataset.h === 'link') {
      gesture = { type: 'connect', anchor: handle.dataset.k, cur: p, start: p, target: null };
      schedule();
      return;
    }
    const part = handle?.dataset.h === 'tank' ? tankPartAt(handle.dataset.k) : null;
    // A coil or heating rod's fixed routing ports still take priority over its drag handle.
    if (part && (part.s.kind === 'sensor' || pick(p, ev.target, ev.altKey)?.kind !== 'port')) {
      const { c, s } = part;
      gesture = { type: 'tank', id: c.id, key: s.key, kind: s.kind, y0: s.anchor, x0: s.edge, start: p, started: false };
      schedule();
      return;
    }
    const i = selectedPipe();
    if (handle && i >= 0) {
      const h = handle.dataset.h, k = handle.dataset.k;
      if (h === 'via') {
        const now = Date.now();
        if (lastTap && lastTap.key === `${i}:${k}` && now - lastTap.t < 400) { lastTap = null; ed.removeVia(i, +k); schedule(); return; }
        lastTap = { key: `${i}:${k}`, t: now };
        gesture = { type: 'via', i, k: +k, start: p, started: false };
      } else if (h === 'seg') {
        gesture = { type: 'seg', i, k: ed.viaIndexForSegment(i, +k), start: p, started: false };
      } else if (h === 'end') {
        const p0 = ed.pipes[i];
        const via = (p0.via || []).filter((q) => !D.isAuto(q));
        gesture = { type: 'end', i, end: k, anchor: k === 'from' ? p0.to : p0.from, start: p, cur: p, target: null, via, started: false };
      }
      return;
    }
    const hit = handle?.dataset.h === 'housing' ? { kind: 'comp', c: selectedHousing() } : pick(p, ev.target, ev.altKey);
    if (hit && hit.kind === 'port') {
      gesture = { type: 'connect', anchor: hit.ref, cur: p, target: null, start: p, selectOnClick: hit.c?.id, shift: add };
      schedule();
      return;
    }
    if (hit && hit.kind === 'comp') {
      const key = `c:${hit.c.id}`;
      if (add) ed.sel = ed.sel.includes(key) ? ed.sel.filter((x) => x !== key) : [...withoutTankPort(), key];
      else if (!ed.sel.includes(key)) ed.sel = [key];
      const ids = [hit.c.id, ...ed.sel.filter((x) => x.startsWith('c:') && x !== key).map((x) => x.slice(2))];
      ed.beginGesture();
      gesture = { type: 'move', key, plan: ed.dragPlan(ids), start: p, moved: false, shift: add };
      schedule();
      return;
    }
    if (hit && hit.kind === 'pipe') {
      const key = `p:${hit.i}`;
      ed.sel = add ? (ed.sel.includes(key) ? ed.sel.filter((x) => x !== key) : [...withoutTankPort(), key]) : [key];
      schedule();
      return;
    }
    // Empty space: drag a selection box (Shift adds to the selection), Ctrl/Cmd+drag pans.
    const intent = D.pressIntent({ ...mods, onPart: false });
    if (intent === 'pan') startPan(ev);
    else gesture = { type: 'marquee', start: p, cur: p, add: intent === 'marquee-add', moved: false };
    schedule();
  });

  function startPan(ev) {
    gesture = { type: 'pan', x: ev.clientX, y: ev.clientY, sl: stage.scrollLeft, st: stage.scrollTop };
    svg.style.cursor = 'grabbing';
  }
  // macOS turns Ctrl+click into a context menu; on the drawing it toggles the selection instead.
  svg.addEventListener('contextmenu', (ev) => { if (ev.ctrlKey && view.mode !== 'test') ev.preventDefault(); });

  svg.addEventListener('pointerenter', () => { overCanvas = true; });
  svg.addEventListener('pointerleave', () => { overCanvas = false; });

  svg.addEventListener('pointermove', (ev) => {
    if (pointers.has(ev.pointerId)) pointers.set(ev.pointerId, [ev.clientX, ev.clientY]);
    const p = toLayout(ev);
    $('pos').textContent = `${Math.round(p[0])}, ${Math.round(p[1])}`;
    if (!gesture) { updateHover(p, ev.target, ev.altKey); return; }
    const g = gesture;
    if (g.type === 'pinch') {
      if (pointers.size < 2) return;
      // Two fingers: the midpoint pans, the distance zooms around it.
      const [a, b] = [...pointers.values()], mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      stage.scrollLeft -= mid[0] - g.mid[0];
      stage.scrollTop -= mid[1] - g.mid[1];
      g.mid = mid;
      setZoom(g.z0 * Math.hypot(a[0] - b[0], a[1] - b[1]) / (g.d0 || 1), mid);
      return;
    }
    if (g.type === 'pan') {
      stage.scrollLeft = g.sl - (ev.clientX - g.x);
      stage.scrollTop = g.st - (ev.clientY - g.y);
      return;
    }
    if (g.type === 'move') {
      const dx = p[0] - g.start[0], dy = p[1] - g.start[1];
      if (!g.moved && Math.hypot(dx, dy) < px(4)) return;
      g.moved = true;
      ed.applyDrag(g.plan, dx, dy, view.snap);
    } else if (g.type === 'via') {
      if (!g.started) {
        if (Math.hypot(p[0] - g.start[0], p[1] - g.start[1]) < px(4)) return;
        ed.beginGesture();
        g.started = true;
      }
      ed.moveVia(g.i, g.k, [ed.snap(p[0]), ed.snap(p[1])]);
    } else if (g.type === 'seg') {
      if (!g.started) {
        if (Math.hypot(p[0] - g.start[0], p[1] - g.start[1]) < px(4)) return;
        ed.beginGesture();
        ed.insertVia(g.i, g.k, [ed.snap(p[0]), ed.snap(p[1])]);
        g.started = true;
      } else ed.moveVia(g.i, g.k, [ed.snap(p[0]), ed.snap(p[1])]);
    } else if (g.type === 'tank') {
      if (!g.started) {
        if (Math.hypot(p[0] - g.start[0], p[1] - g.start[1]) < px(3)) return;
        ed.beginGesture();
        g.started = true;
      }
      const r = ed.dragTankPart(g.id, g.key, g.y0 + p[1] - g.start[1], { snap: view.snap, x: g.kind === 'sensor' ? undefined : g.x0 + p[0] - g.start[0] });
      if (r) {
        const what = g.kind === 'sensor' ? `${g.key} sensor` : g.kind === 'coil' ? `Coil ${g.key.slice(4)}` : 'Heating rod';
        hint(`${what} at ${fmtFrac(r.f)} of the tank height${r.side ? `, ${r.side} side` : ''}`);
      }
    } else if (g.type === 'tank-port') {
      const dx = p[0] - g.start[0], dy = p[1] - g.start[1];
      if (!g.started) {
        if (Math.hypot(dx, dy) < px(4)) return;
        ed.beginGesture();
        g.started = true;
      }
      g.ref = ed.dragTankPort(g.ref, [g.at[0] + dx, g.at[1] + dy], { snap: view.snap }) || g.ref;
      selectTankPort(g.ref);
      const port = ed.tankPort(g.ref);
      if (port) hint(`${port.side} · ${fmtFrac(port.at)}`);
    } else if (g.type === 'label') {
      const dx = p[0] - g.start[0], dy = p[1] - g.start[1];
      if (!g.started) {
        if (Math.hypot(dx, dy) < px(4)) return;
        ed.beginGesture();
        g.started = true;
      }
      const at = ed.moveLabel(g.id, [g.at[0] + dx, g.at[1] + dy], { snap: view.snap });
      if (at) {
        const scale = HC.symbolScale(ed.component(g.id));
        const offset = at.map((v) => +(v * scale).toFixed(2));
        hint(`Label ${offset[0]}, ${offset[1]} from the centre of ${g.id}`);
      }
    } else if (g.type === 'housing') {
      const dx = p[0] - g.start[0], dy = p[1] - g.start[1];
      if (!g.started) {
        if (Math.hypot(dx, dy) < px(4)) return;
        ed.beginGesture();
        g.started = true;
      }
      ed.resizeHousing(g.id, g.frame, g.edge, dx, dy, { snap: view.snap });
    } else if (g.type === 'connect' || g.type === 'end') {
      if ((g.selectOnClick || g.type === 'end') && !g.started) {
        if (Math.hypot(p[0] - g.start[0], p[1] - g.start[1]) < px(4)) return;
        g.started = true;
      }
      g.cur = p;
      g.target = dropTarget(p, g);
    } else if (g.type === 'marquee') {
      g.cur = p;
      g.moved ||= Math.hypot(p[0] - g.start[0], p[1] - g.start[1]) >= px(4);
    }
    schedule();
  });

  function finish(ev, cancelled) {
    pointers.delete(ev.pointerId);
    const g = gesture;
    if (!g) return;
    if (g.type === 'pinch') { if (pointers.size < 2) gesture = null; return; }
    gesture = null;
    if (cancelled) { cancelEdit(g); schedule(); return; }
    if (g.type === 'move') {
      ed.endGesture();
      if (!g.moved && !g.shift) ed.sel = [g.key];
    } else if (editsInGesture(g) && g.started) ed.endGesture();
    else if (g.type === 'connect') {
      if (g.selectOnClick && !g.started) {
        const key = `c:${g.selectOnClick}`;
        ed.sel = g.shift ? (ed.sel.includes(key) ? ed.sel.filter((x) => x !== key) : [...withoutTankPort(), key]) : [key];
      } else if (g.target && g.target.ref) { if (ed.connect(g.anchor, g.target.ref) < 0) flash('These ports cannot be connected.', true); }
      else if (g.target && g.target.pipe != null) { if (ed.connectToPipe(g.anchor, g.target.pipe, g.target.point) < 0) flash('Cannot add a junction there.', true); }
      else {
        // Dragged into free space: the pipe ends there, open.
        const far = Math.hypot(g.cur[0] - g.start[0], g.cur[1] - g.start[1]) >= px(16);
        if (far && ed.connectToPoint(g.anchor, g.cur, { snap: view.snap }) >= 0) flash('Open pipe end added. Drag the end onto a port to connect it.');
        else flash('Drop the pipe on a port, a tank side or another pipe, or in free space for an open end.');
      }
    } else if (g.type === 'end' && g.started) {
      const target = dropTarget(toLayout(ev), g);
      if (target?.ref && !ed.reconnect(g.i, g.end, target.ref)) flash('Cannot reconnect there.', true);
    } else if (g.type === 'marquee') {
      // A click on empty space clears the selection; Shift+click keeps it.
      const keys = g.moved ? ed.componentsIn(rectOf(g.start, g.cur)) : [];
      ed.sel = g.add ? [...new Set([...withoutTankPort(), ...keys])] : keys;
    }
    if (g.type === 'pan') updateHover(toLayout(ev), ev.target, ev.altKey);
    schedule();
  }
  svg.addEventListener('pointerup', (ev) => finish(ev, false));
  svg.addEventListener('pointercancel', (ev) => finish(ev, true));

  function cancelEdit(g) {
    if (editsInGesture(g)) ed.cancelGesture();
    if (g.type === 'tank-port') selectTankPort(g.original);
  }

  function updateHover(p, targetEl, alt) {
    if (view.mode === 'test') {
      const c = componentAt(targetEl) || smallComponentAt(targetEl);
      const target = linkTarget(c), slots = !target && c ? test.controlSlots(c, ed.ownerKey(c.id)) : [];
      svg.style.cursor = slots.length || target ? 'pointer' : 'grab';
      hint(target ? `Click to open the tab "${targetTitle(c)}".` : slots.length ? `Click to switch ${slots.map((s) => `"${s}" (now ${fmtValue(test.val(s))})`).join(' and ')}.` : 'Test mode: click pumps, valves and other parts to switch them; gates and tiles open their tab.');
      return;
    }
    const prev = hover?.ref;
    if (spaceHold) {
      hover = null;
      svg.style.cursor = 'grab';
      hint('Space+drag pans the drawing.');
      if (prev) schedule();
      return;
    }
    const handle = targetEl.closest?.('[data-h="housing"], [data-h="end"], [data-h="label"]');
    if (handle) {
      hover = null;
      hint(handle.dataset.h === 'housing' ? 'Drag to resize the housing without moving its contents.'
        : handle.dataset.h === 'label' ? 'Drag to place the label; pick a side under Label position to reset it.' : 'Drag this end to a highlighted port to reconnect it.');
      if (prev) schedule();
      return;
    }
    const nozzle = targetEl.closest?.('[data-h="tank-port"]');
    hover = nozzle ? { kind: 'tank-port', ref: nozzle.dataset.k } : pick(p, targetEl, alt);
    const k = hover && hover.kind;
    svg.style.cursor = k === 'port' ? 'crosshair' : k === 'comp' || k === 'tank-port' ? 'move' : k === 'pipe' ? 'pointer' : '';
    hint(k === 'tank-port' ? 'Click for port properties; drag to move, or Alt+drag to wire.'
      : k === 'port' ? `${fmtRef(hover.ref)}: drag to another port, a tank side or a pipe to connect.`
      : k === 'comp' ? `${hover.c.id} (${hover.c.type}): drag to move${hover.c.type === 'housing' ? ' with its contents' : hover.c.type === 'junction' ? '; select it and drag its + handle (or Alt+drag it) to start a pipe' : D.tankHandles(hover.c).length ? '; select it to drag its sensors, coils and heating rod' : ''}; Shift or Ctrl/Cmd+click adds to the selection.`
        : k === 'pipe' ? 'Click to select the pipe, then drag its handles to bend or reconnect it.'
          : 'Drag to select an area; Space+drag, middle-drag or Ctrl/Cmd+drag pans. Drag parts from the palette.');
    if (hover?.ref !== prev) schedule();
  }

  svg.addEventListener('pointerleave', () => { if (!gesture && hover) { hover = null; schedule(); } });

  stage.addEventListener('wheel', (ev) => {
    if (!ev.ctrlKey && !ev.metaKey) return;
    ev.preventDefault();
    setZoom(view.zoom * Math.exp(-ev.deltaY * 0.0015), [ev.clientX, ev.clientY]);
  }, { passive: false });

  function setZoom(z, anchor) {
    z = Math.max(0.15, Math.min(4, z));
    const r = stage.getBoundingClientRect();
    const [ax, ay] = anchor ? [anchor[0] - r.left, anchor[1] - r.top] : [r.width / 2, r.height / 2];
    const k = z / view.zoom;
    const [sx, sy] = [(stage.scrollLeft + ax) * k - ax, (stage.scrollTop + ay) * k - ay];
    view.zoom = z;
    draw();
    stage.scrollLeft = sx; stage.scrollTop = sy;
  }
  function zoomFit() {
    const L = ed.cur, W = dim(L.width, 1200) + 2 * MARGIN, H = dim(L.height, 800) + 2 * MARGIN;
    const r = stage.getBoundingClientRect();
    view.zoom = Math.max(0.15, Math.min(2, Math.min((r.width - 8) / W, (r.height - 8) / H)));
    draw();
    stage.scrollLeft = 0; stage.scrollTop = 0;
  }

  // ------------------------------------------------------------------ palette
  const THUMB = {
    tank: () => HC.tank({ w: 90, h: 180, sensors: { top: 60, bottom: 30 } }),
    housing: () => HC.housing({ w: 120, h: 80, label: '' }),
    junction: () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40">${HC.pipePath('M4 20H36 M20 20V36', { width: 5 })}${HC.place(HC.junction(), 20, 20)}</svg>`,
    badge: () => HC.badge({ t: 45 }),
    text: () => HC.text({ text: 'Aa', size: 22, bold: true, frameWidth: 1.5 }),
    valve3: () => HC.valve3({ color: HC.tempColor(55) }),
    'boiler:pellet': () => HC.boiler({ fuel: 'pellet' }),
    'boiler:wood gasification': () => HC.boiler({ fuel: 'wood gasification' }),
    'watersource:mains': () => HC.watersource(),
    'watersource:well': () => HC.watersource({ kind: 'well', level: 2.8, outlets: 1 }),
    'watersource:cistern': () => HC.watersource({ kind: 'cistern', fill: 68 }),
    meter: () => HC.meter({ reading: 128.437, flow: 0 }),
    // A consumer thumbnail shows only the stub and tile, not the text column.
    ...Object.fromEntries(HC.CONSUMER_KINDS.map((kind) => [`consumer:${kind}`,
      () => HC.consumer({ kind, label: '' }).replace('viewBox="0 0 200 120"', 'viewBox="0 15 105 90"')])),
  };
  const palButtons = new Map(D.PALETTE.map((part) => {
    const [type, variant] = part.split(':');
    let icon = '';
    try {
      icon = THUMB[part] ? THUMB[part]() : HC[type](HC.isPositionValve(type)
        ? { ...D.defaultProps(type, '', variant), position: variant === 'control' ? 60 : true } : {});
    } catch (e) { icon = ''; }
    const subtitle = D.SUBTITLES[part];
    return [part, `<button class="pal" data-type="${part}" title="Click to add, or drag onto the drawing"><span class="ico">${icon.replace('<svg ', '<svg preserveAspectRatio="xMidYMid meet" ')}</span><span>${esc(D.TITLES[part])}${subtitle ? `<small>${esc(subtitle)}</small>` : ''}</span></button>`];
  }));
  $('palette').innerHTML = `<h4>Add</h4><input type="search" id="pal-q" placeholder="Search parts" aria-label="Search parts" autocomplete="off" spellcheck="false"><div id="pal-list"></div>`;
  function renderPalette() {
    const q = $('pal-q').value.trim(), groups = D.filterPalette(q);
    $('pal-list').innerHTML = groups.length ? groups.map((g) => `<details class="psec" open><summary>${esc(g.title)}</summary><div class="pitems">${g.types.map((t) => palButtons.get(t)).join('')}</div></details>`).join('')
      : '<p class="help pnone">No parts match.</p>';
  }
  renderPalette();
  $('pal-q').addEventListener('input', renderPalette);
  $('pal-q').addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && ev.target.value) { ev.target.value = ''; renderPalette(); } });

  $('palette').addEventListener('pointerdown', (ev) => {
    const btn = ev.target.closest('.pal');
    if (!btn || ev.button > 0) return;
    ev.preventDefault();
    if (embedded) svg.focus({ preventScroll: true });
    capture(btn, ev.pointerId);
    const type = btn.dataset.type, start = [ev.clientX, ev.clientY];
    let ghost = null;
    const move = (e) => {
      if (!ghost && Math.hypot(e.clientX - start[0], e.clientY - start[1]) > 6) {
        ghost = document.createElement('div');
        ghost.className = 'ghost';
        ghost.innerHTML = btn.querySelector('.ico').innerHTML;
        surface.appendChild(ghost);
      }
      if (ghost) { ghost.style.left = `${e.clientX}px`; ghost.style.top = `${e.clientY}px`; }
    };
    const up = (e) => {
      btn.removeEventListener('pointermove', move);
      btn.removeEventListener('pointerup', up);
      btn.removeEventListener('pointercancel', up);
      if (ghost) ghost.remove();
      if (e.type === 'pointercancel') return;
      const r = stage.getBoundingClientRect();
      const overStage = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      if (ghost && !overStage) return;
      setMode('edit');
      const at = ghost ? toLayout(e) : toLayout({ clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 });
      // A click aims at the middle of the visible canvas, which can lie below a short drawing.
      ed.addComponent(type, at[0], at[1], { center: true, keepInside: !ghost });
      schedule();
    };
    btn.addEventListener('pointermove', move);
    btn.addEventListener('pointerup', up);
    btn.addEventListener('pointercancel', up);
  });

  // ------------------------------------------------------------------ side panel
  const handlers = new Map(), actions = new Map(), steps = new Map();
  let sideKey = '';

  function fmtValue(v) { return v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v); }
  /** Text of a binding field -> value. "$slot" stays a string; JSON is parsed; empty = unset. */
  function parseBinding(text) {
    const s = text.trim();
    if (!s) return undefined;
    if (/^[[{"]/.test(s) || /^(true|false|null|-?\d+(\.\d+)?([eE][-+]?\d+)?)$/.test(s)) {
      try { return JSON.parse(s); } catch (e) { throw new Error(`Not valid JSON: ${e.message}`); }
    }
    return s;
  }

  let fieldNo = 0;
  /** One labelled input. commit(value) receives the parsed value (undefined = remove). */
  function field(label, kind, value, commit, opt, optionLabels = {}) {
    const k = `f${fieldNo++}`;
    const id = `in-${k}`;
    let input;
    if (kind === 'bool') {
      const def = opt;
      input = `<input type="checkbox" id="${id}" data-k="${k}" ${(value === undefined ? def : !!value) ? 'checked' : ''}>`;
      handlers.set(k, (el) => commit(el.checked === def ? undefined : el.checked));
    } else if (kind === 'enum') {
      // opt: the options (the first is the default), or { opts, def } (see HPDesigner.enumOptions).
      // optionLabels: display names by option value.
      const { opts, def } = Array.isArray(opt) ? { opts: opt, def: opt[0] } : opt;
      input = `<select id="${id}" data-k="${k}">${D.enumOptions(opts, value, def, optionLabels).map((o) => `<option value="${esc(o.value)}"${o.selected ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`;
      handlers.set(k, (el) => commit(el.value === '' ? undefined : el.value));
    } else if (kind === 'num') {
      input = `<input type="number" step="any" id="${id}" data-k="${k}" value="${isNum(value) ? value : ''}" ${value !== undefined && !isNum(value) ? `placeholder="${esc(fmtValue(value))}"` : ''}>`;
      handlers.set(k, (el) => commit(el.value === '' ? undefined : Number(el.value)));
    } else if (kind === 'text') {
      input = `<input type="text" id="${id}" data-k="${k}" value="${esc(value == null ? '' : value)}">`;
      handlers.set(k, (el) => commit(el.value === '' ? undefined : el.value));
    } else if (kind === 'multiline') { // Enter adds a line; the change commits when the field loses focus
      const s = value == null ? '' : String(value);
      input = `<textarea id="${id}" class="multi" data-k="${k}" rows="${Math.min(8, Math.max(2, s.split('\n').length))}" spellcheck="false">${esc(s)}</textarea>`;
      handlers.set(k, (el) => commit(el.value === '' ? undefined : el.value));
    } else if (kind === 'color') { // free text (#hex, rgb(), a name; none where allowed) plus the native picker
      const { def, none } = opt, s = value == null ? '' : String(value);
      const hex = (v) => (/^#[0-9a-f]{6}$/i.test(v) ? v : /^#[0-9a-f]{3}$/i.test(v) ? `#${[...v.slice(1)].map((ch) => ch + ch).join('')}` : null);
      const kp = `f${fieldNo++}`;
      input = `<span class="color"><input type="text" id="${id}" data-k="${k}" value="${esc(s)}" placeholder="${esc(def)} (default)" autocomplete="off" spellcheck="false">`
        + `<input type="color" data-k="${kp}" value="${hex(s) || hex(def) || '#000000'}" title="Pick a colour" aria-label="${esc(label)} colour"></span>`;
      handlers.set(k, (el) => commit(D.parseColor(el.value, none)));
      handlers.set(kp, (el) => commit(el.value));
    } else if (kind === 'tab' || kind === 'drawing') {
      const list = kind === 'tab' ? ed.tabs().filter((t) => !t.implicit).map((t) => [t.id, `${t.title}${t.drawing === ed.drawingId ? ' (shows this drawing)' : ''}`])
        : ed.drawings().map((d) => [d.id, `${d.title}${d.tabs.length ? '' : ' (draft)'}`]);
      const missing = value !== undefined && value !== '' && !list.some(([v]) => v === value);
      input = `<select id="${id}" data-k="${k}">${kind === 'tab' ? '<option value="">(none)</option>' : ''}${list.map(([v, label]) => `<option value="${esc(v)}" ${v === value ? 'selected' : ''}>${esc(label)}</option>`).join('')}${missing ? `<option value="${esc(value)}" selected>${esc(value)} (missing)</option>` : ''}</select>`;
      handlers.set(k, (el) => commit(el.value === '' ? undefined : el.value));
    } else if (kind === 'ports') {
      const raw = value == null ? '' : String(value), shown = fmtRef(raw);
      input = `<input type="text" id="${id}" data-k="${k}" list="dl-ports" value="${esc(shown)}" autocomplete="off"${shown !== raw ? ` title="Stored: ${esc(raw)}"` : ''}>`;
      handlers.set(k, (el) => {
        const s = el.value.trim();
        if (s === shown) return; // only the display was rounded
        commit(s === '' ? undefined : D.typedRef(s, raw, view.precision));
      });
    } else if (value && typeof value === 'object') { // expressions get room to read
      input = `<textarea id="${id}" data-k="${k}" rows="${Math.min(6, 1 + Math.ceil(JSON.stringify(value).length / 34))}" spellcheck="false">${esc(JSON.stringify(value))}</textarea>`;
      handlers.set(k, (el) => commit(parseBinding(el.value)));
    } else {
      input = `<input type="text" id="${id}" data-k="${k}" list="dl-slots" placeholder="$slot or expression" value="${esc(fmtValue(value))}" autocomplete="off" spellcheck="false">`;
      handlers.set(k, (el) => commit(parseBinding(el.value)));
    }
    return `<div class="f"><label for="${id}" title="${esc(label)}">${esc(label)}</label>${input}</div>`;
  }
  /**
   * Number field with − / + buttons. The buttons, the arrow keys and the mouse wheel (while
   * the field has focus) call step(from, dir, pixel): one grid unit, or 1 px in pixel mode or
   * with Alt held. from is the typed number, or undefined to step the stored value.
   */
  function stepper(label, value, commit, step, { def, note = '', noteTip = '', frac = false } = {}) {
    const k = `f${fieldNo++}`, id = `in-${k}`;
    // A fraction shows rounded to the precision; the stored value stays as it is until edited.
    const shown = isNum(value) ? (frac ? fmtFrac(value) : String(value)) : '';
    const typed = (el) => { const s = el.value.trim(); return s === '' ? undefined : Number(s.replace(',', '.')); };
    handlers.set(k, (el) => {
      const n = typed(el);
      if (n !== undefined && !isFinite(n)) throw new Error(`"${el.value.trim()}" is not a number.`);
      if (el.value.trim() === shown) return; // only the display was rounded
      commit(n);
    });
    steps.set(k, (el, dir, alt) => {
      const n = typed(el);
      step(isNum(n) && !(isNum(value) && (n === value || el.value.trim() === shown)) ? n : undefined, dir, view.pxSteps || alt);
    });
    const tip = view.pxSteps ? 'Steps by 1 px (switch to grid steps above)' : `Steps by one grid unit (${view.grid}); hold Alt for 1 px`;
    const ph = value !== undefined && !isNum(value) ? fmtValue(value) : isNum(def) ? `${def} (default)` : '';
    return `<div class="f"><label for="${id}" title="${esc(label)}">${esc(label)}</label><span class="stepper" title="${esc(tip)}">`
      + `<input type="text" inputmode="decimal" id="${id}" data-k="${k}" data-step="${k}" value="${esc(shown)}" placeholder="${esc(ph)}" autocomplete="off" spellcheck="false"${shown !== '' && shown !== String(value) ? ` title="Stored: ${value}"` : ''}>`
      + `<button type="button" data-step="${k}" data-dir="-1" tabindex="-1" aria-label="Step down">−</button><button type="button" data-step="${k}" data-dir="1" tabindex="-1" aria-label="Step up">+</button>`
      + `${note ? `<span class="unit" title="${esc(noteTip)}">${esc(note)}</span>` : ''}</span></div>`;
  }
  /** Stepper for a position or size prop of component c (see HPDesigner.positionSpec); a plain number field for any other number prop. */
  function propStepper(c, path, label) {
    const id = c.id, spec = D.positionSpec(c, path), value = ed.getProp(id, path);
    const commit = (v) => {
      if (path[0] === 'sensorPos') ed.setSensorFraction(id, path[1], v);
      else {
        if (path[0] === 'cornerRadius' && v < 0) throw new Error('Corner radius must be zero or greater.');
        ed.setProp(id, path, v);
      }
    };
    if (!spec) return field(label, 'num', value, commit);
    const frac = spec.kind === 'frac', radius = path[0] === 'cornerRadius';
    return stepper(label, value, commit, (from, dir, pixel) => ed.stepProp(id, path, dir, { pixel, from, grid: view.grid }),
      { def: spec.def, note: frac ? offsetNote(spec, value) : radius ? 'px' : '', noteTip: radius ? '0 = square; blank = original outline' : 'From the top of the tank body', frac });
  }
  /** A fraction field's distance from the start of its span, in drawing units. */
  function offsetNote(spec, v) {
    const f = isNum(v) ? v : spec.def;
    return isNum(f) ? `${Math.round(spec.span * f * 10) / 10} px` : '';
  }
  /** Grid / 1 px switch for the steppers. */
  function stepMode() {
    const set = (v) => () => { view.pxSteps = v; };
    return `<div class="f"><label title="How − / +, arrow keys and the wheel step positions and sizes">steps</label><span class="seg mini" title="Grid steps keep ports, coils and sensors on the grid. Alt steps 1 px once.">${action(`Grid (${view.grid})`, set(false), view.pxSteps ? '' : 'on')}${action('1 px', set(true), view.pxSteps ? 'on' : '')}</span></div>`;
  }
  function action(label, fn, cls = '') {
    const k = `a${fieldNo++}`;
    actions.set(k, fn);
    return `<button data-act="${k}" class="${cls}">${esc(label)}</button>`;
  }
  function jsonEditor(label, value, commit, open = false) {
    const k = `j${fieldNo++}`;
    actions.set(k, () => {
      const el = root.querySelector(`[data-json="${k}"]`);
      let v;
      try { v = el.value.trim() ? JSON.parse(el.value) : undefined; } catch (e) { return flash(`Not valid JSON: ${e.message}`, true); }
      commit(v);
    });
    return `<details ${open ? 'open' : ''}><summary>${esc(label)}</summary><textarea rows="8" id="in-${k}" data-json="${k}" spellcheck="false">${esc(value === undefined ? '' : JSON.stringify(value, null, 2))}</textarea>
<div class="acts"><button data-act="${k}">Apply</button></div></details>`;
  }

  const propertyTabs = { general: 'General', connections: 'Connections', values: 'Values/Links', style: 'Style' };
  const propertyTabByType = new Map();
  function propertyPanels(type, sections) {
    const tabs = Object.keys(propertyTabs).filter((key) => sections[key]);
    if (tabs.length === 1) return sections[tabs[0]];
    const sel = ed.sel.join(), list = $('props').querySelector('.prop-tabs');
    const shown = list && list.dataset.propSel === sel ? list.querySelector('[aria-selected="true"]').dataset.propTab : null;
    const preferred = tabs.includes(shown) ? shown : propertyTabByType.get(type);
    const active = tabs.includes(preferred) ? preferred : tabs[0];
    return `<div class="prop-tabs" role="tablist" aria-label="Properties" data-prop-type="${esc(type)}" data-prop-sel="${esc(sel)}">${tabs.map((key) =>
      `<button type="button" role="tab" id="prop-tab-${key}" data-prop-tab="${key}" aria-controls="prop-panel-${key}" aria-selected="${key === active}" tabindex="${key === active ? 0 : -1}">${propertyTabs[key]}</button>`).join('')}</div>`
      + tabs.map((key) => `<div role="tabpanel" id="prop-panel-${key}" aria-labelledby="prop-tab-${key}" tabindex="0"${key === active ? '' : ' hidden'}>${sections[key]}</div>`).join('');
  }
  function activatePropertyTab(button) {
    const tablist = button.parentElement;
    propertyTabByType.set(tablist.dataset.propType, button.dataset.propTab);
    for (const tab of tablist.children) {
      const active = tab === button;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
      $(tab.getAttribute('aria-controls')).hidden = !active;
    }
  }

  function renderSide() {
    const focus = root.activeElement?.closest?.('#props') ? root.activeElement.id : null;
    const key = `${view.mode}|${view.grid}|${view.pxSteps}|${view.precision}|${ed.version}|${ed.sel.join()}|${testRev}`;
    if (key === sideKey) return;
    sideKey = key;
    handlers.clear(); actions.clear(); steps.clear(); fieldNo = 0;
    const slots = [...test.slots.keys()].sort();
    $('dl-slots').innerHTML = slots.map((s) => `<option value="$${esc(s)}">`).join('');
    $('dl-ports').innerHTML = ed.components.flatMap((c) => ed.portsOf(c)).map((p) => `<option value="${esc(p.ref)}">`).join('');
    const port = selectedTankPort();
    let h;
    if (view.mode === 'test') h = testPanel();
    else if (!ed.sel.length) h = layoutPanel();
    else if (ed.sel.length > 1) h = multiPanel();
    else if (ed.sel[0].startsWith('c:')) h = componentPanel(ed.component(ed.sel[0].slice(2)));
    else if (port) h = tankPortPanel(port);
    else h = pipePanel(+ed.sel[0].slice(2));
    $('props').innerHTML = h;
    if (focus) { const el = $(focus); if (el) el.focus(); }
  }

  $('props').addEventListener('change', (ev) => {
    const fn = handlers.get(ev.target.dataset.k);
    if (!fn) return;
    try { fn(ev.target); } catch (e) { flash(e.message, true); sideKey = ''; }
    schedule();
  });
  function doStep(k, dir, alt) {
    const fn = steps.get(k), el = fn && $('props').querySelector(`input[data-step="${k}"]`);
    if (!el) return;
    const a = root.activeElement;
    if (a !== el && $('props').contains(a)) a.blur();
    try { fn(el, dir, alt); delete el.dataset.k; } catch (e) { flash(e.message, true); }
    sideKey = '';
    schedule();
  }
  $('props').addEventListener('keydown', (ev) => {
    const tab = ev.target.closest('[data-prop-tab]');
    if (tab && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(ev.key)) {
      const tabs = [...tab.parentElement.children], index = tabs.indexOf(tab);
      const next = tabs[ev.key === 'Home' ? 0 : ev.key === 'End' ? tabs.length - 1
        : (index + (ev.key === 'ArrowLeft' ? -1 : 1) + tabs.length) % tabs.length];
      ev.preventDefault();
      ev.stopPropagation();
      activatePropertyTab(next);
      next.focus();
      return;
    }
    if (ev.key === 'Enter' && ev.target.tagName === 'INPUT') ev.target.blur();
    if ((ev.key === 'ArrowUp' || ev.key === 'ArrowDown') && ev.target.dataset && ev.target.dataset.step) {
      ev.preventDefault();
      doStep(ev.target.dataset.step, ev.key === 'ArrowUp' ? 1 : -1, ev.altKey);
    }
  });
  let wheelSum = 0;
  $('props').addEventListener('wheel', (ev) => {
    const el = ev.target;
    if (!el.dataset || !el.dataset.step || el.tagName !== 'INPUT' || root.activeElement !== el) return;
    ev.preventDefault();
    wheelSum += ev.deltaMode ? ev.deltaY * 40 : ev.deltaY;
    if (Math.abs(wheelSum) < 40) return;
    const dir = wheelSum < 0 ? 1 : -1;
    wheelSum = 0;
    doStep(el.dataset.step, dir, ev.altKey);
  }, { passive: false });
  $('props').addEventListener('mousedown', (ev) => { if (ev.target.closest('button[data-step], [data-prop-tab]')) ev.preventDefault(); });
  $('props').addEventListener('click', (ev) => {
    const tab = ev.target.closest('[data-prop-tab]');
    if (tab) {
      if (ev.detail) { root.activeElement?.blur(); if (embedded) svg.focus({ preventScroll: true }); }
      activatePropertyTab(tab);
      return;
    }
    const s = ev.target.closest('button[data-step]');
    if (s) { doStep(s.dataset.step, +s.dataset.dir, ev.altKey); return; }
    const b = ev.target.closest('[data-act]');
    if (!b) return;
    const fn = actions.get(b.dataset.act);
    if (fn) { try { fn(b); } catch (e) { flash(e.message, true); } sideKey = ''; schedule(); }
  });

  const paletteSection = (type) => D.PALETTE_GROUPS.find((g) => g.types.includes(type)).title;
  const pipeStyleFields = [['Corner radius', 'cornerRadius'], ['Hop radius', 'hopRadius'], ['Bridge merge distance', 'bridgeMerge']];

  function tabSection() {
    if (!ed.project) {
      return `<h3>Tabs</h3><p class="help">This layout is one drawing, shown as one tab. <b>+ Tab</b> above the drawing adds another tab with a drawing of its own, for example an overview with tiles or the substation of a district heating system. That turns the layout into a project: <code>panel.json</code> plus one file per drawing. Inputs (<code>$slots</code>) and their entity assignments are shared by all tabs. Link tabs with <b>gates</b> at pipe ends and <b>tiles</b> (palette: <i>${esc(paletteSection('gate'))}</i>).</p>`;
    }
    const tid = ed.currentTab;
    if (tid == null) {
      const d = ed.drawings().find((x) => x.id === ed.drawingId);
      return `<h3>Draft<small>no tab shows it</small></h3><p class="help">Drafts stay in the drawing library until a tab shows them. Pick it in a tab's <i>drawing</i> list, or:</p>
<div class="acts">${action('Add a tab for this drawing', () => ed.addTab(d ? d.title : 'New tab', { drawing: ed.drawingId }))}</div>`;
    }
    const me = ed.tabs().find((t) => t.id === tid), T = ed.tab(tid);
    return `<h3>Tab<small>${esc(tid)}</small></h3>
${field('title', 'text', T.title, (v) => ed.setTab(tid, 'title', v))}
${field('id', 'text', tid, (v) => { const err = ed.setTabId(tid, v); if (err) throw new Error(err); })}
${field('icon', 'text', T.icon, (v) => ed.setTab(tid, 'icon', v))}
${field('drawing', 'drawing', T.drawing, (v) => { if (v !== undefined) ed.setTab(tid, 'drawing', v); })}
<div class="acts">${me && me.home ? '' : action('Set as home', () => ed.setHome(tid))}${action('\u2190 Move', () => ed.moveTab(tid, -1))}${action('Move \u2192', () => ed.moveTab(tid, 1))}${action('Delete tab\u2026', () => askDeleteTab(tid), 'danger')}</div>
<p class="help">${me && me.home ? '\u2302 Home tab: the panel opens it first. ' : ''}The id is part of the panel address (<code>/heating/${esc(tid)}</code>); gates and tiles name it. Icon: an <code>mdi:</code> name, e.g. <code>mdi:radiator</code>. Several tabs may show the same drawing.</p>`;
  }

  function librarySection() {
    if (!ed.project) return '';
    const rows = ed.drawings().map((d) => {
      const here = d.id === ed.drawingId;
      return `<div class="lib${here ? ' on' : ''}"><span class="lt" title="drawings/${esc(d.id)}.json">${esc(d.title)}<small>${d.tabs.length ? `tab${d.tabs.length > 1 ? 's' : ''} ${esc(d.tabs.join(', '))}` : 'draft'}</small></span>`
        + `${here ? '<span class="lhere">editing</span>' : action('Open', () => goDrawing(d.id))}${action('Duplicate', () => { ed.duplicateDrawing(d.id); afterViewChange(); })}${d.tabs.length ? '' : action('Delete\u2026', () => askDeleteDrawing(d.id), 'danger')}</div>`;
    }).join('');
    return `<h4>Drawing library</h4>${rows}<div class="acts">${action('New drawing (draft)', () => { ed.addDrawing('New drawing'); afterViewChange(); })}</div>
<p class="help">Each drawing is one file, <code>drawings/&lt;id&gt;.json</code>. Drafts are drawings no tab shows; only drafts can be deleted.</p>`;
  }

  function layoutPanel() {
    const L = ed.cur, hd = isObj(ed.doc.header) ? ed.doc.header : {};
    const style = isObj(L.pipeStyle) ? L.pipeStyle : {};
    const setNested = (section, values, k) => (v) => {
      const next = { ...values };
      if (v === undefined) delete next[k]; else next[k] = v;
      ed.setLayout(section, Object.keys(next).length ? next : undefined);
    };
    const did = ed.drawingId;
    return `${tabSection()}
<h4>${ed.project ? 'Drawing' : 'Layout'}</h4>
${ed.project ? field('title', 'text', L.title, (v) => ed.setDrawingTitle(did, v)) + field('id (file)', 'text', did, (v) => { const err = ed.setDrawingId(did, v); if (err) throw new Error(err); }) : ''}
${field('width', 'num', L.width, (v) => ed.setLayout('width', v))}
${field('height', 'num', L.height, (v) => ed.setLayout('height', v))}
${field('Flow', 'enum', L.flow, (v) => ed.setLayout('flow', v ?? 'manual'), ['manual', 'automatic'], { manual: 'Manual', automatic: 'Automatic' })}
<p class="help">Automatic flow finds pumped loops and open paths from water supplies to drawing consumers. Select a pipe to see why it flows or is idle.</p>
<div class="acts">${action('Fit to content', () => { ed.fitToContent(20); zoomFit(); })}</div>
${clipboard ? `<div class="acts">${action(`Paste ${clipboard.components.length} copied part${clipboard.components.length > 1 ? 's' : ''} (Ctrl+V)`, pasteClip)}</div>` : ''}
${jsonEditor('Chips (quick-access buttons)', L.chips, (v) => ed.setLayout('chips', v))}
<h4>Pipe style</h4>
${pipeStyleFields.map(([label, key]) => field(label, 'num', style[key], setNested('pipeStyle', style, key))).join('')}
<p class="help">Drawing units. Blank defaults: sharp corners (0), hops of 9, and merging within twice the hop radius plus 1. Use 0 to turn a feature off.</p>
${librarySection()}
<h4>${ed.project ? 'All tabs' : 'Header and inputs'}</h4>
${field('header clock', 'bind', hd.clock, setNested('header', hd, 'clock'))}
${field('header auto', 'bind', hd.auto, setNested('header', hd, 'auto'))}
${jsonEditor('Slot labels', ed.doc.slots, (v) => ed.setLayout('slots', v))}
<p class="help">New here? <b>? Help</b> in the toolbar (or <kbd>?</kbd>) explains how to add parts, connect pipes and the keyboard shortcuts.</p>`;
  }

  function multiPanel() {
    const comps = ed.sel.filter((k) => k.startsWith('c:')).map((k) => k.slice(2));
    return `<h3>${ed.sel.length} items selected</h3>
<div class="acts">${comps.length ? action('Duplicate', () => ed.duplicate(comps)) + action('Copy', () => copySel(comps)) : ''}${action('Delete', () => ed.deleteSelection(), 'danger')}</div>
<p class="help">Drag one of them to move all. Shift+click or Ctrl/Cmd+click toggles an item; a click on empty space clears the selection.</p>`;
  }

  const SCALE_PRESETS = [50, 75, 100, 125, 150, 175, 200];
  function scaleField(c) {
    const scale = HC.validScale(c.scale) ? c.scale : 100;
    const choices = SCALE_PRESETS.includes(scale) ? SCALE_PRESETS : [...SCALE_PRESETS, scale].sort((a, b) => a - b);
    const labels = Object.fromEntries(choices.map((v) => [v, `${v}%`]));
    return field('Symbol scale', 'enum', String(scale),
      (v) => ed.setScale(c.id, v === undefined ? undefined : Number(v)), { opts: choices.map(String), def: '100' }, labels);
  }

  const connectionProps = new Set(['connect', 'side', 'portSide', 'motorSide']);
  const valueProps = new Set(['display', 'sensorStyle', 'unit', 'showPct', 'showToday', 'showMonth', 'freshness', 'peak', 'maxPower', 'min', 'max', 'relief', 'scaleMax']);
  const styleProps = new Set(['color', 'cornerRadius', 'labelAlign', 'labelPos']);
  function componentPropertyTab(type, path, kind) {
    if (connectionProps.has(path) || (type === 'gate' && ['kind', 'waterRole'].includes(path))) return 'connections';
    if (styleProps.has(path) || (type === 'text' && path !== 'text')) return 'style';
    if (kind === 'bind' || kind === 'tab' || valueProps.has(path)) return 'values';
    return 'general';
  }

  function componentPanel(c) {
    if (!c) return layoutPanel();
    const id = c.id, props = isObj(c.props) ? c.props : {};
    const set = (path) => (v) => ed.setProp(id, path, v);
    const title = `<h3>${esc(D.TITLES[c.type === 'boiler' ? `boiler:${props.fuel}` : c.type] || D.TITLES[c.type] || c.type)}<small>${esc(c.type)}</small></h3>`;
    const sections = { general: '', connections: '', values: '', style: '' };
    let h = '';
    h += field('id', 'text', id, (v) => { const err = ed.rename(id, v); if (err) throw new Error(err); });
    h += stepMode();
    for (const key of ['x', 'y']) {
      h += stepper(key, c[key], (v) => ed.setField(id, key, v === undefined ? 0 : v),
        (from, dir, pixel) => ed.stepField(id, key, dir, { pixel, from, grid: view.grid }));
    }
    if (HC.canScale(c)) h += scaleField(c);
    if (c.type !== 'junction' && c.type !== 'housing') sections.values += field('more (slot)', 'text', c.more, (v) => ed.setField(id, 'more', v && v.replace(/^\$/, '')));
    h += `<div class="acts">${D.canRotate(c) ? action('Rotate (R)', () => ed.rotate(id)) : ''}${D.canMirror(c) ? action('Mirror (M)', () => ed.mirror(id)) : ''}${action('Duplicate', () => ed.duplicate([id]))}${action('Copy', () => copySel([id]))}${action('Delete', () => { ed.sel = [`c:${id}`]; ed.deleteSelection(); }, 'danger')}</div>`;
    sections.general = h;
    const source = c.type === 'watersource', sourceKind = props.kind || 'mains';
    const well = source && sourceKind === 'well', cover = well && HC.validWellOutlets(props.outlets);
    for (const [path, kind, spec] of D.SCHEMA[c.type] || []) {
      if (source && path === 'kind') {
        sections.general += field(path, kind, props.kind, (v) => {
          const count = v === 'well' ? 0 : ed.wellOutletPipes(id, 1).size;
          if (confirmRemoval('the extra well outlets', count)) ed.setWaterSourceKind(id, v, { removePipes: true });
          else sideKey = '';
        }, spec);
        continue;
      }
      if (source && !['label', 'active', 'open'].includes(path) && !({ mains: ['p', 't'], well: ['level', 'pumpOn'], cistern: ['fill'] }[sourceKind] || []).includes(path)) continue;
      if (well && path === 'pumpOn' && props.pumpOn == null) continue;
      if (cover && path === 'active') continue;
      if (c.type === 'gate' && path === 'flow' && props.waterRole !== 'sink') continue;
      if (kind === 'valveType') {
        const t = D.valveTypeField(c);
        sections.general += field('type', 'enum', t.value, (v) => ed.setValveType(id, v), { opts: t.opts, def: t.def }, t.labels);
        continue;
      }
      const opt = typeof spec === 'function' ? spec({ ...c, props }) : spec;
      if (opt === null) continue;
      const titles = { freshness: 'freshness (seconds; empty or 0 = off)', scan: 'scan (last-scan timestamp)',
        motorSide: 'Motor side', orientation: 'Orientation', portSide: 'Connection side', display: 'Display', cornerRadius: 'Corner radius',
        pumpOn: 'Legacy built-in pump', pelletLevel: 'Pellet level (%)', tFlue: 'Flue gas temperature', burnPhase: 'Burn phase',
        pIn: 'Inlet pressure', pOut: 'Outlet pressure (bar or slot)', assumeClosed: 'Assume closed without a signal',
        waterRole: 'Automatic water flow', ...(source ? { open: 'Supply open (optional)' } : {}) };
      const labels = path === 'display' && c.type === 'vessel'
        ? { 'analog-digital': 'Analog + digital', analog: 'Analog only', digital: 'Digital only', level: 'Digital + pressure level' }
        : path === 'kind' && c.type === 'gate' ? PIPE_KIND_LABELS
        : path === 'waterRole' ? { source: 'Supply from another drawing', sink: 'Demand in another drawing' } : undefined;
      const o = c.type === 'tank' && path === 'sensorStyle' ? { opts: opt, def: D.defaultSensorStyle(props) } : opt;
      const value = ed.getProp(id, path);
      sections[componentPropertyTab(c.type, path, kind)] += kind === 'num'
        ? propStepper(c, path.split('.'), titles[path] || path) : field(titles[path] || path, kind, value, set(path), o, labels);
    }
    if (HC.LABEL_TYPES.includes(c.type)) {
      const custom = Array.isArray(props.labelAt);
      sections.general += field('label', 'text', props.label, set('label'));
      sections.general += field('Label position', 'enum', custom ? 'dragged' : props.labelPos, (v) => { if (v !== 'dragged') ed.setLabelPos(id, v); }, HC.LABEL_SIDES);
      if (props.label != null && props.label !== '') sections.general += `<p class="help">Drag the label on the canvas to place it freely; it turns with the part and stays upright.</p>`;
    }
    sections.values += sharedNote([D.boundProps(c), typeof c.more === 'string' ? `$${c.more}` : null]);
    if (Lib.LINK_TYPES.includes(c.type)) sections.values += linkHelp(c);
    if (c.type === 'tile') sections.values += tileRows(c, props);
    if (c.type === 'text') sections.style += '<p class="help">Colours: <code>#hex</code>, <code>rgb()</code>, <code>hsl()</code> or a CSS name. Background <code>none</code> = transparent; frame <code>none</code> or frame width 0 = no frame. Size and padding in px. Width empty: the box fits the text; a number wraps the lines to that width. The text shows as written (no inputs).</p>';
    const ports = ed.portsOf(c), conn = ed.connections();
    h = '';
    if (ports.length || c.type === 'tank') {
      h += `<h4>Ports</h4><div class="ports">${ports.map((p) => {
        const tank = c.type === 'tank' && ed.tankPort(p.ref);
        if (tank) return action(tank.label || `${tank.side} @ ${fmtFrac(tank.at)}`, () => selectTankPort(p.ref));
        return `<span class="${conn.get(p.ref) ? '' : p.optional ? 'opt' : 'open'}" title="${conn.get(p.ref) ? 'connected' : 'not connected'}">${esc(p.name)}</span>`;
      }).join('')}</div>`;
      if (well) {
        const count = ports.length;
        h += `<div class="acts">${count < HC.MAX_WELL_OUTLETS ? action('Add outlet', () => ed.setWellOutletCount(id, count + 1)) : ''}${count > 1 ? action(`Remove outlet (${ports.at(-1).name})`, () => {
          const connected = ed.wellOutletPipes(id, count - 1).size;
          if (confirmRemoval(`outlet ${ports.at(-1).name}`, connected)) ed.setWellOutletCount(id, count - 1, { removePipes: true });
        }, 'danger') : ''}</div><p class="help">Connect a pipe to each outlet you need. Place pumps separately on the pipes.</p>`;
      }
      if (c.type === 'tank') h += `<div class="acts">${action('Add port', () => {
        const ref = ed.addTankPort(id);
        if (ref) selectTankPort(ref);
        else flash('No free tank port position on the grid. Try a finer grid.', true);
      })}</div><p class="help">Select a nozzle to edit or remove it. Drag from an empty tank edge or use a selected nozzle’s + handle to start a pipe. Coil and heating rod ports are managed below.</p>`;
    }
    sections.connections += h;
    if (c.type === 'tank') {
      sections.values += tankSensorPositions(c);
      sections.connections += stepMode() + tankExtras(c, props);
      sections.style = stepMode() + sections.style;
    }
    if (c.type !== 'junction') sections.general += jsonEditor('Raw props (JSON)', c.props, (v) => ed.setField(id, 'props', v));
    return title + propertyPanels(`component:${c.type}`, sections);
  }

  function confirmRemoval(label, count) {
    return !count || confirm(`Remove ${label} and ${count === 1 ? 'its connected pipe' : `its ${count} connected pipes`}?`);
  }

  function removeTankPort(ref) {
    const p = ed.tankPort(ref);
    if (!p) return;
    const connected = ed.tankPipesForPorts([p.ref]).size;
    if (confirmRemoval('this tank port', connected) && ed.removeTankPort(p.ref, { removePipes: true })) ed.sel = [`c:${p.id}`];
  }

  function tankPortPanel(p) {
    let ref = p.ref;
    function select(next) { if (next) { ref = next; selectTankPort(ref); } }
    const set = (key) => (v) => select(ed.editTankPort(ref, { [key]: v }, { snap: view.snap }));
    const back = () => { ed.sel = [`c:${p.id}`]; };
    const horizontal = p.side === 'top' || p.side === 'bottom';
    const connected = ed.tankPipesForPorts([p.ref]).size;
    return `<h3>Tank port<small>${esc(fmtRef(p.name))}</small></h3><div class="acts">${action('Back to tank', back)}${action('Remove port', () => removeTankPort(ref), 'danger')}</div>`
      + stepMode()
      + field('Side', 'enum', p.side, set('side'), { opts: HC.TANK_SIDES, def: null })
      + stepper('Position', p.at, (v) => {
        if (!isNum(v) || v < 0 || v > 1) throw new Error('Position must be a fraction from 0 to 1.');
        set('at')(v);
      }, (from, dir, pixel) => select(ed.stepTankPort(ref, dir, { pixel, from, grid: view.grid })),
      { frac: true, note: offsetNote(p.spec, p.at), noteTip: horizontal ? 'From the left end of the side' : 'From the top of the side' })
      + field('Label', 'text', p.label, set('label')) + field('Flow arrow', 'enum', p.direction, set('direction'), { opts: ['in', 'out'], def: 'none' })
      + `<p class="help">Position is a fraction measured from the ${horizontal ? 'left' : 'top'}. The arrow is visual only. Drag the + handle to start a pipe.${connected ? ` Connected to ${connected} ${connected === 1 ? 'pipe' : 'pipes'}.` : ''}</p>`;
  }

  /** Slot names in binding values ("$slot", { "$": "slot", ... }, nested). */
  function slotsIn(v, out = new Set()) {
    if (typeof v === 'string') { if (v[0] === '$' && v.length > 1) out.add(v.slice(1)); } else if (Array.isArray(v)) v.forEach((x) => slotsIn(x, out));
    else if (isObj(v)) { if (typeof v.$ === 'string') out.add(v.$); Object.entries(v).forEach(([k, x]) => { if (k !== '$') slotsIn(x, out); }); }
    return out;
  }
  /** A note listing the inputs of these values that other drawings use too (they share one entity). */
  function sharedNote(values) {
    if (!ed.project) return '';
    const rows = [...slotsIn(values)].sort().map((k) => [k, ed.slotUsedElsewhere(k)]).filter(([, ds]) => ds.length);
    if (!rows.length) return '';
    return `<p class="help shared" title="Inputs are shared: one entity assignment shows in every drawing that names the input.">${rows.map(([k, ds]) => `<code>$${esc(k)}</code> also used in: ${ds.map((d) => esc(d.title)).join(', ')}`).join('<br>')}</p>`;
  }

  function linkHelp(c) {
    const target = linkTarget(c);
    const what = c.type === 'gate' ? 'A gate marks where a pipe continues in another tab. Connect a pipe to its port; the label defaults to the target tab\'s title, value (or t) shows a live reading under it.'
      : 'A tile summarises another tab: title (defaults to the target tab\'s title), a few readings and an optional status dot (true/false, "ok"/"warn"/"alarm", or a colour such as <code>{ "tc": "$slot" }</code>).';
    return `<p class="help">${what} In the panel a click opens the tab (if enabled in the panel settings).${!ed.project ? ' Add a tab first (<b>+ Tab</b> above the drawing).' : ''}</p>${target ? `<div class="acts">${action(`Open "${targetTitle(c)}"`, () => goTab(target))}</div>` : ''}`;
  }

  function tileRows(c, props) {
    const id = c.id, rows = Array.isArray(props.rows) ? props.rows : [];
    let h = '<h4>Rows</h4>';
    rows.forEach((row, n) => {
      h += `<div class="sub"><div class="hd">Row ${n + 1} ${action('Remove', () => {
        const next = rows.filter((_, k) => k !== n);
        ed.setProp(id, 'rows', next.length ? next : undefined);
      }, 'danger')}</div>`;
      for (const [key, kind] of D.ROW_FIELDS) h += field(key, kind, isObj(row) ? row[key] : undefined, (v) => ed.setProp(id, ['rows', n, key], v));
      h += '</div>';
    });
    if (rows.length < 6) h += `<div class="acts">${action('Add row', () => ed.setProp(id, 'rows', [...rows, { label: 'Value', value: `$${id}_${rows.length + 1}` }]))}</div>`;
    return `${h}<p class="help">unit: <code>°C</code>, <code>bar</code> and <code>W</code> follow the panel's display units; other text is shown as is. Left blank, the panel takes the unit of the assigned entity.</p>`;
  }

  function tankSensorPositions(c) {
    const sensors = D.tankSensors(c);
    if (!sensors.length) return '';
    let h = '<h4>Sensor positions</h4>' + stepMode();
    for (const k of sensors) h += propStepper(c, ['sensorPos', k], k);
    return h + `<p class="help">Height in the tank: 0 = top, 1 = bottom (<code>sensorPos</code>).${D.sensorHandles(c).length ? ' Or drag a sensor up or down on the drawing.' : ''}</p>`;
  }

  function tankExtras(c, props) {
    const id = c.id;
    const coils = Array.isArray(props.coils) ? props.coils : [];
    let h = '<h4>Coils</h4>';
    coils.forEach((coil, n) => {
      h += `<div class="sub"><div class="hd">Coil ${n + 1} · ports coil${n + 1}.in / coil${n + 1}.out ${action('Remove', () => {
        const attached = ed.tankPipesForPorts([`${id}.coil${n + 1}.in`, `${id}.coil${n + 1}.out`]);
        if (confirmRemoval(`coil ${n + 1}`, attached.size)) ed.removeTankCoil(id, n, { removePipes: true });
      }, 'danger')}</div>`;
      for (const [key, kind, opt] of D.COIL_FIELDS) {
        const path = ['coils', n, key];
        h += kind === 'num' ? propStepper(c, path, key) : field(key, kind, isObj(coil) ? coil[key] : undefined, (v) => ed.setProp(id, path, v), opt);
      }
      h += '</div>';
    });
    h += `<div class="acts">${action('Add coil', () => ed.setProp(id, 'coils', [...coils, { side: 'left' }]))}</div>`;
    const heater = isObj(props.heater) ? props.heater : null;
    h += `<h4>Heating rod</h4>`;
    h += field('fitted', 'bool', !!heater, (v) => {
      if (v) ed.setProp(id, 'heater', { power: `$${id}_rod_power`, maxPower: 3000 });
      else if (confirmRemoval('the heating rod', ed.tankPipesForPorts([`${id}.heater`]).size)) ed.removeTankHeater(id, { removePipes: true });
      else sideKey = ''; // restore the checkbox after cancel
    }, false);
    if (heater) {
      for (const [key, kind, opt] of D.HEATER_FIELDS) {
        const path = ['heater', key];
        h += kind === 'num' ? propStepper(c, path, key) : field(key, kind, heater[key], (v) => ed.setProp(id, path, v), opt);
      }
    }
    const parts = D.tankHandles(c).filter((s) => s.kind !== 'sensor').length;
    if (parts) h += `<p class="help">Drag a coil or the heating rod on the drawing to move it up or down; drag it sideways across the middle of the tank to switch sides. Heights show ${view.precision} decimal place${view.precision === 1 ? '' : 's'} (<b>Precision</b> in the toolbar). On the grid they keep their exact fraction; off the grid they are stored rounded to ${view.precision} place${view.precision === 1 ? '' : 's'}; typed values stay as typed.</p>`;
    return h;
  }

  // Domestic water kinds have a fixed colour; heating pipes ('pipe') take theirs from t.
  const PIPE_KIND_LABELS = { pipe: 'Heating pipe', water: 'Cold-water pipe', hotwater: 'Hot-water pipe', circulation: 'Hot-water circulation', wire: 'Wire' };
  function pipePanel(i) {
    const p = ed.pipes[i];
    if (!isObj(p)) return layoutPanel();
    const set = (key) => (v) => ed.setPipe(i, key, v);
    const wire = p.kind === 'wire', medium = HC.mediumColor(p.kind);
    const title = `<h3>${wire ? 'Wire' : medium ? PIPE_KIND_LABELS[p.kind] : 'Pipe'}<small>pipes[${i}]</small></h3>`;
    let h = `<p class="help">${esc(pipeExplanation)}</p>`;
    if (Array.isArray(p.pts)) h += `<p class="help">Absolute route with ${p.pts.length} points (<code>pts</code>). Edit it as JSON below.</p>`;
    else {
      h += field('from', 'ports', p.from, set('from'));
      h += field('to', 'ports', p.to, set('to'));
      const sides = ['from', 'to'].map((end) => [end, ed.tankPort(p[end])]).filter(([, s]) => s);
      if (sides.length) h += stepMode();
      for (const [end, s] of sides) {
        h += stepper(`${end} position`, s.at, (v) => {
          if (!isNum(v) || v < 0 || v > 1) throw new Error('A tank side position is a fraction from 0 to 1.');
          ed.editTankPort(p[end], { at: v });
        }, (from, dir, pixel) => ed.stepTankPort(p[end], dir, { pixel, from, grid: view.grid }),
        { frac: true, note: offsetNote(s.spec, s.at), noteTip: s.side === 'top' || s.side === 'bottom' ? 'From the left end of the side' : 'From the top of the side' });
        h += `<div class="acts">${action(`Edit ${end} tank port`, () => selectTankPort(p[end]))}</div>`;
      }
    }
    h += field('kind', 'enum', p.kind, set('kind'), HC.PIPE_KINDS, PIPE_KIND_LABELS);
    if (!wire && !medium) h += field('t (temperature)', 'bind', p.t, set('t'));
    h += field('active (flow)', 'bind', p.active, set('active'));
    h += sharedNote([p.t, p.active, p.speed, p.pv]);
    h += field('speed', 'bind', p.speed, set('speed'));
    if (wire) h += field('pv share', 'bind', p.pv, set('pv'));
    const via = Array.isArray(p.via) ? p.via : [];
    if (!p.pts) {
      h += `<h4>Bends (via)</h4>${via.length ? via.map((q, k) => `<div class="f"><label>${k + 1}</label><span>${esc(JSON.stringify(q))} ${action('Remove', () => ed.removeVia(i, k))}</span></div>`).join('') : '<p class="help">None. Drag a ◆ handle on the pipe to add one.</p>'}`;
    }
    h += `<div class="acts">${action('Reverse direction', () => ed.reverse(i))}${!p.pts && via.length ? action('Clear bends', () => ed.setPipe(i, 'via', undefined)) : ''}${ed.route(i) ? action('Add junction', () => {
      const pts = ed.route(i);
      let best = 0, at = 0;
      pts.slice(1).forEach((q, k) => { const l = Math.abs(q[0] - pts[k][0]) + Math.abs(q[1] - pts[k][1]); if (l > best) { best = l; at = k; } });
      const mid = [(pts[at][0] + pts[at + 1][0]) / 2, (pts[at][1] + pts[at + 1][1]) / 2];
      if (!ed.splitPipe(i, ed.pipeSplitPoint(i, mid))) flash('Cannot add a junction on this pipe.', true);
    }) : ''}${action('Delete', () => { ed.sel = [`p:${i}`]; ed.deleteSelection(); }, 'danger')}</div>`;
    h += jsonEditor('Raw pipe (JSON)', p, (v) => {
      if (!isObj(v)) throw new Error('A pipe must be a JSON object.');
      ed.edit((d) => { d.pipes[i] = v; });
    }, !!p.pts);
    let style = '';
    for (const [label, key] of pipeStyleFields) {
      const prop = key === 'cornerRadius' ? 'radius' : key;
      style += field(label, 'num', p[prop], set(prop));
    }
    style += '<p class="help">Blank inherits the layout setting; 0 turns a feature off.</p>';
    return title + propertyPanels('pipe', { general: h, style });
  }

  function testPanel() {
    const rows = [...test.slots.values()].sort((a, b) => a.key.localeCompare(b.key)).map((s) => {
      const v = test.val(s.key), c = test.cands.get(s.key);
      const k = `t${fieldNo++}`;
      let input;
      if (c && c.every((x) => typeof x === 'boolean')) {
        input = `<input type="checkbox" id="in-${k}" data-k="${k}" ${v ? 'checked' : ''}>`;
        handlers.set(k, (el) => test.set(s.key, el.checked));
      } else if (c && !c.every(isNum)) {
        input = `<select id="in-${k}" data-k="${k}">${c.map((x, n) => `<option value="${n}" ${x === v ? 'selected' : ''}>${esc(fmtValue(x))}</option>`).join('')}</select>`;
        handlers.set(k, (el) => test.set(s.key, c[+el.value]));
      } else if (s.kind === 'any') {
        input = `<input type="text" id="in-${k}" data-k="${k}" value="${esc(v == null ? '' : v)}">`;
        handlers.set(k, (el) => test.set(s.key, el.value === '' ? null : el.value));
      } else {
        input = `<input type="number" step="any" id="in-${k}" data-k="${k}" value="${isNum(v) ? v : ''}">`;
        handlers.set(k, (el) => test.set(s.key, el.value === '' ? null : Number(el.value)));
      }
      return `<label class="k" for="in-${k}" title="${esc(s.key)} · ${esc(s.kind)}">${esc(s.key)}<small>${esc(s.kind)}</small></label>${input}`;
    });
    return `<h3>Test mode</h3>
<p class="help">Click pumps, valves, the boiler, a tap or a water consumer to switch them. Select a pipe to see why it flows or is idle. Automatic mode finds pumped loops and open paths from water sources to drawing consumers; a pipe’s own <code>active</code> condition still wins. These test values are not exported.</p>
${pipeExplanation ? `<p class="help"><b>Pipe ${selectedPipe()}</b> · ${esc(pipeExplanation)}</p>` : ''}
<div class="acts">${action('Reset values', () => { test.values.clear(); test.sync(ed.doc); testRev++; })}${action('Back to editing', () => setMode('edit'))}</div>
${rows.length ? `<div class="tv">${rows.join('')}</div>` : '<p class="help">The layout has no <code>$slot</code> inputs yet.</p>'}`;
  }
  // test values change without a document change
  $('props').addEventListener('change', () => { if (view.mode === 'test') { testRev++; schedule(); } });

  let issuesKey = '';
  function renderIssues() {
    if (issuesKey === `${ed.version}`) return;
    issuesKey = `${ed.version}`;
    const list = ed.validate();
    const errors = list.filter((m) => m.level === 'error').length, warnings = list.length - errors;
    $('issues').innerHTML = `<h4>Validation · ${errors} error${errors === 1 ? '' : 's'}, ${warnings} warning${warnings === 1 ? '' : 's'}</h4>${list.length
      ? `<ul>${list.map((m) => `<li class="${m.level}" data-target="${esc(m.target || '')}">${esc(m.text)}</li>`).join('')}</ul>` : '<p class="ok">✓ No problems found.</p>'}`;
    const badge = $('count');
    badge.textContent = errors ? `${errors} error${errors === 1 ? '' : 's'}` : warnings ? `${warnings} warning${warnings === 1 ? '' : 's'}` : '✓ valid';
    badge.className = `badge ${errors ? 'err' : warnings ? 'warn' : ''}`;
  }
  $('issues').addEventListener('click', (ev) => {
    const li = ev.target.closest('li[data-target]');
    if (!li || !li.dataset.target || !ed.exists(li.dataset.target)) return;
    if (li.dataset.target.startsWith('d:')) { goDrawing(li.dataset.target.slice(2)); return; }
    setMode('edit');
    ed.sel = [li.dataset.target];
    reveal(li.dataset.target);
    schedule();
  });
  $('count').addEventListener('click', () => $('issues').scrollIntoView({ behavior: 'smooth' }));

  /** Scroll the stage so a component or pipe is visible. */
  function reveal(key) {
    let pt = null;
    if (key.startsWith('c:')) { const c = ed.component(key.slice(2)); if (c && isNum(c.x)) { const b = D.bbox(c); pt = [b.x + b.w / 2, b.y + b.h / 2]; } } else { const pts = ed.route(+key.slice(2)); if (pts) pt = pts[Math.floor(pts.length / 2)]; }
    if (!pt) return;
    const r = stage.getBoundingClientRect();
    stage.scrollLeft = (pt[0] + MARGIN) * view.zoom - r.width / 2;
    stage.scrollTop = (pt[1] + MARGIN) * view.zoom - r.height / 2;
  }

  const partsList = new Lib.PartsList($('editor-parts'), (id) => {
    if (gesture || !ed.exists(`c:${id}`)) return;
    setMode('edit');
    ed.sel = [`c:${id}`];
    reveal(ed.sel[0]);
    schedule();
  });
  let partsVersion = -1, parts;
  function getParts() {
    if (partsVersion !== ed.version) {
      parts = Lib.drawingParts(ed.cur, ed.prepared().v, Lib.deriveSlots(ed.doc, { drafts: true }), (c) => ed.outsideWarning(c));
      partsVersion = ed.version;
    }
    return parts;
  }
  function refreshParts() {
    const { states, bindings = {} } = embedded?.partsContext?.() || {};
    const selected = ed.sel.length === 1 && ed.sel[0].startsWith('c:') ? ed.sel[0].slice(2) : null;
    partsList.update(getParts, states, bindings, selected);
  }

  // ------------------------------------------------------------------ tabs and drawings
  let viewsKey = '';
  function renderViews() {
    const list = ed.tabs(), n = clipboard ? clipboard.components.length : 0;
    const draft = ed.project && ed.currentTab == null ? ed.drawings().find((d) => d.id === ed.drawingId) : null;
    const key = JSON.stringify([list, ed.currentTab, ed.drawingId, draft && draft.title, n, folder && folder.name]);
    if (key === viewsKey) return;
    viewsKey = key;
    $('vbar').innerHTML = list.map((t) => `<button class="vt ${t.id === ed.currentTab ? 'on' : ''}" data-tab="${esc(t.id)}" title="${esc(t.implicit ? 'The layout is one drawing. + Tab adds another tab.' : `Tab "${t.id}" shows drawing "${t.drawing}"${t.home ? ' · home tab' : ''}`)}">${t.home && ed.project ? '<span class="home" title="Home tab">⌂</span>' : ''}${esc(t.title)}</button>`).join('')
      + (draft ? `<button class="vt on draft" title="A draft: no tab shows this drawing">Draft: ${esc(draft.title)}</button>` : '')
      + '<button class="vadd" id="b-addtab" title="Add a tab with a drawing of its own. Inputs and entity assignments are shared by all tabs.">+ Tab</button><span class="vsp"></span>'
      + (n ? `<span class="vclip">${n} part${n > 1 ? 's' : ''} copied · Ctrl+V pastes</span>` : '')
      + (folder ? `<span class="vclip" title="Save writes here">Folder: ${esc(folder.name)}</span>` : '');
  }
  $('vbar').addEventListener('click', (ev) => {
    const t = ev.target.closest('[data-tab]');
    if (t) { goTab(t.dataset.tab); return; }
    if (ev.target.closest('#b-addtab')) {
      setMode('edit');
      ed.addTab(`Tab ${ed.project ? ed.tabs().length + 1 : 2}`);
      afterViewChange();
      const title = $('props').querySelector('input[type=text]');
      if (title) { title.focus(); title.select(); }
      flash('Added a tab with its own drawing. Give it a title; gates and tiles in other tabs can link to it.');
    }
  });
  function goTab(id) { if (!gesture && ed.openTab(id)) afterViewChange(); }
  function goDrawing(id) { if (!gesture && ed.openDrawing(id)) afterViewChange(); }
  function afterViewChange() { hover = null; zoomFit(); }
  let confirmed = null;
  function ask(text, ok, fn) {
    confirmed = fn;
    $('confirm-text').textContent = text;
    $('confirm-ok').textContent = ok;
    $('dlg-confirm').showModal();
  }
  function askDeleteTab(id) {
    const t = ed.tabs().find((x) => x.id === id);
    if (!t) return;
    if (ed.tabs().length < 2) { flash('The only tab cannot be deleted.', true); return; }
    const links = Object.values(ed.doc.drawings).flatMap((d) => (isObj(d) && Array.isArray(d.components) ? d.components : []).filter((c) => isObj(c) && Lib.LINK_TYPES.includes(c.type) && isObj(c.props) && c.props.tab === id)).length;
    const others = ed.tabs().filter((x) => x.id !== id && x.drawing === t.drawing).length;
    ask(`The tab "${t.title}" will be removed. Its drawing "${t.drawing}" stays in the library${others ? '' : ' as a draft'}.${links ? ` ${links} gate${links > 1 ? 's' : ''} or tile${links > 1 ? 's' : ''} link${links > 1 ? '' : 's'} to this tab.` : ''} Undo brings it back.`, 'Delete tab', () => ed.removeTab(id));
  }
  function askDeleteDrawing(id) {
    const d = ed.drawings().find((x) => x.id === id);
    if (!d) return;
    const n = ed.drawingOf(id).components.length;
    ask(`The draft "${d.title}" (drawings/${id}.json) and its ${n} part${n === 1 ? '' : 's'} will be removed${folder || embedded ? '; Save deletes the file' : ''}. Undo brings it back.`, 'Delete drawing', () => ed.removeDrawing(id));
  }
  $('confirm-cancel').onclick = () => { confirmed = null; $('dlg-confirm').close(); };
  $('confirm-ok').onclick = () => {
    $('dlg-confirm').close();
    const fn = confirmed;
    confirmed = null;
    if (!fn) return;
    const err = fn();
    if (err) flash(err, true); else afterViewChange();
  };
  function copySel(ids) {
    const clip = ed.copy(ids);
    if (!clip) return;
    clipboard = clip;
    const n = clip.components.length;
    flash(`Copied ${n} part${n > 1 ? 's' : ''}. In another drawing, Ctrl+V shows ${n > 1 ? 'them' : 'it'} there with the same inputs.`);
    viewsKey = ''; sideKey = '';
    schedule();
  }
  function pasteClip() {
    if (!clipboard) { flash('Nothing copied yet: select parts and press Ctrl+C.'); return; }
    const same = clipboard.source === `${ed.docId}:${ed.drawingId}`;
    const ids = ed.paste(clipboard);
    if (ids.length) flash(same ? `Pasted ${ids.length} cop${ids.length > 1 ? 'ies' : 'y'} with new input names.` : `Pasted ${ids.length} part${ids.length > 1 ? 's' : ''} with the same inputs (same entities as in "${clipboard.title}").`);
    schedule();
  }

  // ------------------------------------------------------------------ toolbar
  function renderToolbar() {
    $('b-undo').disabled = !ed.canUndo;
    $('b-redo').disabled = !ed.canRedo;
    $('zoom').textContent = `${Math.round(view.zoom * 100)}%`;
    $('m-edit').classList.toggle('on', view.mode === 'edit');
    $('m-test').classList.toggle('on', view.mode === 'test');
    $('grid').value = String(view.grid);
    $('snap').checked = view.snap;
    $('precision').value = String(view.precision);
  }
  function setMode(m) {
    if (view.mode === m) return;
    view.mode = m;
    if (m === 'test') { ed.sel = []; hint('Test mode: click pumps, valves and other parts to switch them.'); } else hint('');
    schedule();
  }
  function hint(t) { $('hint').textContent = t; }
  function flash(msg, error = false) {
    const t = $('toast');
    t.textContent = msg;
    t.className = error ? 'err' : '';
    t.hidden = false;
    clearTimeout(flash.timer);
    flash.timer = setTimeout(() => { t.hidden = true; }, error ? 4000 : 2200);
  }

  function importText(text, source) {
    let L;
    try { L = JSON.parse(text); } catch (e) { flash(`${source} is not valid JSON: ${e.message}`, true); return false; }
    return importDoc(L, source);
  }
  /** Load a layout or project; keeps the opened folder only when it came from there. */
  function importDoc(L, source, fromFolder = null, folderFiles = []) {
    try { ed.load(L); } catch (e) { flash(`${source}: ${e.message}`, true); return false; }
    setFolder(fromFolder, folderFiles, fromFolder ? ed.exportText() : null);
    resetView();
    const n = ed.validate().length;
    flash(`Loaded ${source}${n ? ` · ${n} validation message${n > 1 ? 's' : ''}` : ''}.`);
    return true;
  }

  function resetView() {
    view.mode = 'edit'; test.values.clear(); syncedAt = -1; hover = null; hint('');
    zoomFit();
  }

  const confirmReplace = () => !ed.unsaved || confirm('Replace the current drawing? It has changes that were not saved, downloaded or copied.');
  $('b-new').onclick = () => { if (confirmReplace()) { ed.load(D.blankLayout()); setFolder(null); test.values.clear(); zoomFit(); } };

  // ---- the heating_panel folder (Chrome/Edge: File System Access API)
  // A project is saved as panel.json plus drawings/<id>.json, the way the integration reads
  // it; a plain layout as layout.json. Other browsers download the same files instead.
  let folder = null, folderDrawings = new Set(), folderSaved = null, buttonsAt = -1;
  const canFolder = typeof window.showDirectoryPicker === 'function';
  $('b-folder').hidden = !canFolder;
  function updateSaveButtons(force) {
    if (!force && buttonsAt === ed.version) return;
    buttonsAt = ed.version;
    // Downloading or copying doesn't update the open folder.
    $('b-save').classList.toggle('primary', !!folder && ed.exportText() !== folderSaved);
    $('b-download').classList.toggle('primary', !folder && ed.unsaved);
  }
  function setFolder(dir, drawings = [], saved = null) {
    folder = dir; folderDrawings = new Set(drawings); folderSaved = saved;
    $('b-save').hidden = !canFolder || !folder;
    $('b-save').title = folder ? `Save into the folder "${folder.name}"` : '';
    updateSaveButtons(true);
    viewsKey = '';
  }
  async function fileIn(dir, name) {
    try { return await dir.getFileHandle(name); } catch (e) { if (e.name === 'NotFoundError' || e.name === 'TypeMismatchError') return undefined; throw e; }
  }
  async function readJson(dir, name) {
    const fh = await fileIn(dir, name);
    if (!fh) return undefined;
    const text = await (await fh.getFile()).text();
    try { return JSON.parse(text); } catch (e) { throw new Error(`${name} is not valid JSON: ${e.message}`); }
  }
  async function writeText(dir, name, text) {
    const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
    await w.write(text);
    await w.close();
  }
  /** True when the folder has a panel.json other than the demo, which the panel reads instead of layout.json. */
  async function hasOwnProject(dir) {
    const fh = await fileIn(dir, 'panel.json');
    if (!fh) return false;
    try { const p = JSON.parse(await (await fh.getFile()).text()); return !(isObj(p) && p.demo === true); } catch (e) { return true; }
  }
  /** Read a folder like the integration: panel.json with drawings/*.json, else (or instead of the demo) layout.json. */
  async function readFolder(dir) {
    const panel = await readJson(dir, 'panel.json');
    if (panel !== undefined && !(isObj(panel) && panel.demo === true && await fileIn(dir, 'layout.json'))) {
      const drawings = {}, files = [];
      let sub = null;
      try { sub = await dir.getDirectoryHandle('drawings'); } catch (e) { sub = null; }
      if (sub) {
        for await (const [name, h] of sub.entries()) {
          const m = /^([A-Za-z0-9_-]+)\.json$/.exec(name);
          if (!m || h.kind !== 'file') continue;
          try { drawings[m[1]] = JSON.parse(await (await h.getFile()).text()); } catch (e) { throw new Error(`drawings/${name} is not valid JSON: ${e.message}`); }
          files.push(m[1]);
        }
      }
      return { L: isObj(panel) ? { ...panel, drawings } : panel, files, name: 'panel.json' };
    }
    const layout = await readJson(dir, 'layout.json');
    if (layout === undefined) throw new Error(`No panel.json or layout.json in "${dir.name}". Choose the heating_panel folder in your Home Assistant config.`);
    return { L: layout, files: [], name: 'layout.json' };
  }
  $('b-folder').onclick = async () => {
    if (!confirmReplace()) return;
    let dir;
    try { dir = await window.showDirectoryPicker({ id: 'heating-panel', mode: 'readwrite' }); } catch (e) { return; }
    try {
      const { L, files, name } = await readFolder(dir);
      importDoc(L, `${dir.name}/${name}`, dir, files);
    } catch (e) { flash(e.message || String(e), true); }
  };
  async function saveFolder() {
    if (!folder) {
      try { setFolder(await window.showDirectoryPicker({ id: 'heating-panel', mode: 'readwrite' })); } catch (e) { return; }
    }
    try {
      if ((await folder.requestPermission({ mode: 'readwrite' })) !== 'granted') throw new Error('No permission to write to the folder.');
      if (!ed.project && await hasOwnProject(folder)) {
        throw new Error(`"${folder.name}" has a panel.json, and the panel reads it instead of layout.json. Add a tab (+ Tab) to save this layout as a project there, or use Open folder… to edit that project.`);
      }
      const current = ed.project ? await readJson(folder, 'panel.json').catch(() => undefined) : undefined;
      const savedText = ed.exportText();
      const files = ed.files(current), drawings = files.filter((f) => f.dir === 'drawings');
      if (ed.project) {
        const sub = await folder.getDirectoryHandle('drawings', { create: true });
        for (const f of drawings) await writeText(sub, f.name, f.text);
        const ids = new Set(drawings.map((f) => f.id));
        for (const id of folderDrawings) if (!ids.has(id)) { try { await sub.removeEntry(`${id}.json`); } catch (e) { /* already gone */ } }
        folderDrawings = ids;
      }
      for (const f of files) if (!f.dir) await writeText(folder, f.name, f.text);
      folderSaved = savedText;
      updateSaveButtons(true);
      if (ed.exportText() === savedText) exported();
      flash(ed.project ? `Saved panel.json and ${folderDrawings.size} drawing${folderDrawings.size === 1 ? '' : 's'} to "${folder.name}"${exportNote()}. Reload the layout in the panel.`
        : `Saved layout.json to "${folder.name}"${exportNote()}. Reload the layout in the panel.`);
    } catch (e) { flash(`Could not save: ${e.message || e}`, true); }
  }
  $('b-save').onclick = saveFolder;
  $('b-demo').onclick = () => { if (confirmReplace()) importText(JSON.stringify(DEMO), 'the demo project'); };
  $('b-open').onclick = () => $('file').click();
  $('file').onchange = async (ev) => {
    const f = ev.target.files[0];
    ev.target.value = '';
    if (f && confirmReplace()) importText(await f.text(), f.name);
  };
  $('b-paste').onclick = () => { $('paste-text').value = ''; $('dlg-paste').showModal(); $('paste-text').focus(); };
  $('paste-cancel').onclick = () => $('dlg-paste').close();
  $('paste-ok').onclick = () => { if (confirmReplace() && importText($('paste-text').value, 'the pasted JSON')) $('dlg-paste').close(); };
  $('export-close').onclick = () => $('dlg-export').close();

  // Built-in help: how to use the designer, for the standalone page and the editor in Home Assistant.
  function helpHtml() {
    const k = (...keys) => keys.map((x) => `<kbd>${x}</kbd>`).join('+');
    const sections = D.PALETTE_GROUPS.map((g) => `<i>${esc(g.title)}</i>`);
    const save = embedded
      ? `<li><b>Save</b> (${k('Ctrl', 'S')}) writes <code>panel.json</code> and <code>drawings/*.json</code> (or <code>layout.json</code>) to <code>/config/heating_panel/</code> in Home Assistant. If the files changed on disk meanwhile, you choose to reload or overwrite.</li>
<li><b>Back to panel</b> leaves the editor; unsaved changes ask first.</li>`
      : `<li>Your work is kept in this browser. To use it in Home Assistant, <b>Download</b> or <b>Copy</b> the files${canFolder ? ', or <b>Open folder…</b> and <b>Save</b> (' + k('Ctrl', 'S') + ') straight into the <code>heating_panel</code> folder' : ''}, and put them into <code>/config/heating_panel/</code>. Then reload the layout in the panel.</li>
<li>Easier: in Home Assistant, open the panel and press <b>Edit layout</b>. The same editor saves directly there.</li>
<li><b>Open…</b>, <b>Paste…</b> and <b>Demo</b> load a layout; <b>New</b> starts empty.</li>`;
    return `<h4>Add parts</h4><ul>
<li>Click a part in the palette on the left, or drag it onto the drawing. Sections: ${sections.slice(0, -1).join(', ')} and ${sections[sections.length - 1]}; click a section title to fold it.</li>
<li><i>Search parts</i> filters by name, e.g. <code>dhw</code>, <code>tee</code> or <code>Kugelhahn</code>; ${k('Esc')} clears it.</li>
</ul>
<h4>Select, move, rotate</h4><ul>
<li>Click a part to select it and edit its properties on the right; drag it to move it. With <i>Snap</i> on, ports land on the grid.</li>
<li><i>Symbol scale</i> resizes fixed-size parts and their ports. Sized parts such as tanks keep their own dimensions.</li>
<li>Drag on empty space to draw a selection box: it selects every part completely inside (with ${k('Shift')}, adds them). A click on empty space clears the selection.</li>
<li>${k('Shift')}+click or ${k('Ctrl')}/${k('Cmd')}+click adds a part or pipe to the selection or removes it; ${k('Ctrl', 'A')} selects all parts. Drag one selected part to move all of them.</li>
<li>${k('R')} rotates, ${k('M')} mirrors (or the buttons in the properties). Arrow keys nudge by one grid step, with ${k('Shift')} by 1 px.</li>
<li>Drag a housing by its interior to move it with everything inside. Select it, then drag an edge or corner to resize it without moving any parts.</li>
<li>Pan: hold ${k('Space')} and drag, drag with the middle mouse button, ${k('Ctrl')}/${k('Cmd')}+drag on empty space, or scroll with two fingers on a trackpad. ${k('Ctrl')}+wheel or pinch zooms; <b>Fit</b> shows the whole drawing.</li>
<li>Touch: one finger on empty space draws a selection box; two fingers pan, pinch zooms.</li>
</ul>
<h4>Connect pipes</h4><ul>
<li>Drag from a port marker to another port. Drop on a tank edge to connect at that height, on a pipe to add a tee (junction), or in free space for an open end (a pipe that goes on but is not connected).</li>
<li>To start a pipe at a junction or tank nozzle, select it and drag its + handle (or ${k('Alt')}+drag it).</li>
<li>Select a pipe to bend it: drag a ◆ to add a bend, drag a ● to move it, double-tap a ● to remove it. Drag an end ring to a highlighted port to reconnect the pipe. Deleting a tee with two pipes joins them.</li>
<li>A pipe's <i>kind</i> picks a heating pipe (coloured by <i>t</i>), cold water, hot water, hot-water circulation or a wire (power).</li>
</ul>
<h4>Properties and inputs</h4><ul>
<li><code>$slot</code> names an input, e.g. <code>$pump_heating</code>. Entities are assigned later in the panel's setup mode, not here.</li>
<li>In lists, the entry marked <i>(default)</i> is what the part shows when the property is not set.</li>
<li>Click empty space for the tab, drawing, pipe style and header settings.</li>
</ul>
<h4>Tabs and drawings</h4><ul>
<li>The tab bar above the drawing switches tabs; <b>+ Tab</b> adds a tab with a drawing of its own. Inputs and their entities are shared by all tabs.</li>
<li>The drawing library (click empty space) opens, duplicates and adds drawings; a draft is a drawing no tab shows.</li>
<li>Gates and tiles (<i>${esc(paletteSection('gate'))}</i>) link tabs: a gate where a pipe continues in another tab, a tile as a summary card.</li>
<li>${k('Ctrl', 'C')} / ${k('Ctrl', 'V')} copies parts, also into another drawing.</li>
</ul>
<h4>Test and save</h4><ul>
<li><b>Test</b> (${k('T')}): click pumps and valves to switch them. Click a pipe to see why it flows or is idle. Gates and tiles open their tab.</li>
<li>Open <b>Parts</b> to search the current drawing by name, type or ID. Use <b>Problems only</b> to find parts needing attention and select a row to jump to it.</li>
<li>The badge next to Test counts validation problems; the list below the properties jumps to each.</li>
${save}
</ul>
<h4>Keyboard</h4><ul>
<li>${k('Del')} delete · ${k('R')} rotate · ${k('M')} mirror · ${k('Ctrl', 'D')} duplicate · ${k('Ctrl', 'C')} / ${k('Ctrl', 'V')} copy and paste · ${k('Ctrl', 'A')} select all · arrows nudge · ${k('Esc')} deselect</li>
<li>${k('Ctrl', 'Z')} undo · ${k('Ctrl', 'Shift', 'Z')} or ${k('Ctrl', 'Y')} redo · ${k('Ctrl', 'S')} save · ${k('T')} test mode · ${k('?')} this help</li>
</ul>`;
  }
  function openHelp() {
    $('help-body').innerHTML = helpHtml();
    $('dlg-help').showModal();
    $('help-close').focus();
  }
  $('b-help').onclick = openHelp;
  $('help-close').onclick = () => $('dlg-help').close();

  function exportNote() {
    const n = ed.validate().filter((m) => m.level === 'error').length;
    return n ? ` (${n} validation error${n > 1 ? 's' : ''} remain)` : '';
  }
  const filePath = (f) => (f.dir ? `${f.dir}/${f.name}` : f.name);
  function download(f) {
    const url = URL.createObjectURL(new Blob([f.text], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url; a.download = f.name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  $('b-download').onclick = () => {
    const files = ed.files(), drawings = files.filter((f) => f.dir);
    files.forEach((f, k) => setTimeout(() => download(f), k * 250));
    exported();
    flash(ed.project ? `Downloading panel.json and ${drawings.length} drawing${drawings.length === 1 ? '' : 's'} (${drawings.map((f) => f.name).join(', ')})${exportNote()}. Put panel.json into /config/heating_panel/ and the drawings into /config/heating_panel/drawings/, then reload the layout.`
      : `Downloaded layout.json${exportNote()}.`);
  };
  // The export window shows one file at a time; a project lists all of its files.
  const exporting = { files: [], copied: new Set(), text: '' };
  function showExportFile() {
    const k = +$('export-file').value || 0, f = exporting.files[k];
    $('export-title').textContent = filePath(f);
    $('export-help').innerHTML = `Copy this text into <code>/config/heating_panel/${esc(filePath(f))}</code>${exporting.files.length > 1 ? `, and each of the other ${exporting.files.length - 1} files into its own file` : ''}, then press <i>Reload layout file</i> in the panel's setup mode.`;
    $('export-text').value = f.text;
    $('export-text').select();
  }
  function openExport(files) {
    Object.assign(exporting, { files, copied: new Set(), text: ed.exportText() });
    $('export-file').innerHTML = files.map((f, k) => `<option value="${k}">${esc(filePath(f))}</option>`).join('');
    $('export-file').hidden = files.length < 2;
    $('dlg-export').showModal();
    showExportFile();
  }
  $('export-file').onchange = showExportFile;
  $('export-copy').onclick = async () => {
    const k = +$('export-file').value || 0, f = exporting.files[k];
    try { await navigator.clipboard.writeText(f.text); } catch (e) { $('export-text').select(); flash('Could not copy: select the text and copy it with Ctrl+C.', true); return; }
    exporting.copied.add(k);
    if (exporting.copied.size === exporting.files.length && ed.exportText() === exporting.text) exported();
    flash(`Copied ${filePath(f)} to the clipboard${exportNote()}.`);
  };
  $('b-copy').onclick = async () => {
    const files = ed.files();
    if (files.length > 1) { openExport(files); return; }
    const text = ed.exportText();
    try {
      await navigator.clipboard.writeText(files[0].text);
      if (ed.exportText() === text) exported();
      flash(`Copied ${files[0].name} to the clipboard${exportNote()}.`);
    } catch (e) { openExport(files); }
  };
  $('b-undo').onclick = () => { ed.undo(); schedule(); };
  $('b-redo').onclick = () => { ed.redo(); schedule(); };
  $('grid').onchange = (ev) => { view.grid = +ev.target.value; applyGrid(); schedule(); };
  $('snap').onchange = (ev) => { view.snap = ev.target.checked; applyGrid(); schedule(); };
  $('precision').onchange = (ev) => { const n = +ev.target.value; if (PRECISIONS.includes(n)) view.precision = n; applyGrid(); schedule(); };
  $('z-in').onclick = () => setZoom(view.zoom * 1.25);
  $('z-out').onclick = () => setZoom(view.zoom / 1.25);
  $('z-fit').onclick = zoomFit;
  $('m-edit').onclick = () => setMode('edit');
  $('m-test').onclick = () => setMode('test');

  // files dropped onto the page
  const dropRoot = embedded ? root : window;
  dropRoot.addEventListener('dragover', (ev) => { if (ev.dataTransfer && [...ev.dataTransfer.types].includes('Files')) ev.preventDefault(); });
  dropRoot.addEventListener('drop', async (ev) => {
    const f = ev.dataTransfer && ev.dataTransfer.files[0];
    if (!f) return;
    ev.preventDefault();
    if (!embedded && confirmReplace()) importText(await f.text(), f.name);
  });

  // ------------------------------------------------------------------ keyboard
  root.addEventListener('keydown', (ev) => {
    const tag = ev.target.tagName;
    const mod = ev.ctrlKey || ev.metaKey, key = ev.key.toLowerCase();
    if (root.querySelector('dialog[open]')) return;
    if (embedded && mod && key === 's') { ev.preventDefault(); embedded.save(); return; }
    const typing = tag === 'TEXTAREA' || ev.target.isContentEditable || (tag === 'INPUT' && !NON_TEXT_INPUTS.has(ev.target.type));
    // Space held: dragging pans (text fields keep Space; away from the drawing, so do buttons, folds and form controls).
    if (ev.key === ' ' && !mod && !typing && (spaceHold || overCanvas || !ev.target.closest?.('button, a, summary, input, select, .hp-parts-list'))) {
      ev.preventDefault();
      holdSpace();
      return;
    }
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || ev.target.isContentEditable) return;
    const comps = ed.sel.filter((k) => k.startsWith('c:')).map((k) => k.slice(2));
    let handled = true;
    if (mod && key === 'z') { if (ev.shiftKey) ed.redo(); else ed.undo(); } else if (mod && key === 'y') ed.redo();
    else if (mod && key === 's') { if (canFolder) saveFolder(); else $('b-download').click(); }
    else if (mod && key === 'd') ed.duplicate(comps);
    else if (mod && key === 'c' && comps.length) copySel(comps);
    else if (mod && key === 'v' && clipboard) { setMode('edit'); pasteClip(); }
    else if (mod && key === 'a') ed.sel = ed.components.filter(isObj).map((c) => `c:${c.id}`);
    else if (mod || ev.target.closest?.('.hp-parts')) handled = false;
    else if (ev.key === '?') openHelp();
    else if (key === 'delete' || key === 'backspace') {
      const p = selectedTankPort();
      if (!p) ed.deleteSelection();
      else removeTankPort(p.ref);
    } else if (key === 'escape') {
      const p = selectedTankPort();
      if (gesture) { cancelEdit(gesture); gesture = null; }
      else ed.sel = p ? [`c:${p.id}`] : [];
    } else if (key === 'r') comps.forEach((id) => ed.rotate(id));
    else if (key === 'm') comps.forEach((id) => ed.mirror(id));
    else if (key === 't') setMode(view.mode === 'test' ? 'edit' : 'test');
    else if (ev.key.startsWith('Arrow') && comps.length) {
      const step = ev.shiftKey ? 1 : view.grid;
      const [dx, dy] = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[ev.key];
      ed.moveBy(comps, dx, dy, { snap: view.snap && !ev.shiftKey });
    } else handled = false;
    if (handled) { ev.preventDefault(); schedule(); }
  });

  function holdSpace() {
    if (spaceHold) return;
    spaceHold = new AbortController();
    window.addEventListener('blur', releaseSpace, { signal: spaceHold.signal });
    document.addEventListener('visibilitychange', releaseSpace, { signal: spaceHold.signal });
    if (!gesture) svg.style.cursor = 'grab';
  }
  function releaseSpace() {
    if (!spaceHold) return;
    spaceHold.abort();
    spaceHold = null;
    if (!gesture) svg.style.cursor = '';
  }
  root.addEventListener('keyup', (ev) => {
    if (ev.key !== ' ' || !spaceHold) return;
    ev.preventDefault();
    releaseSpace();
  });

  // ------------------------------------------------------------------ autosave
  let savedAt = -1;
  function autosave() {
    savedAt = ed.version;
    const ok = store.set(LS_KEY, JSON.stringify(ed.doc)) && store.set(LS_EXPORTED, ed.unsaved ? '0' : '1') && store.set(LS_CURRENT, JSON.stringify({ tab: ed.tabId, drawing: ed.drawingId }));
    $('saved').textContent = ok ? 'Saved in this browser' : 'Not saved (storage unavailable)';
  }
  function exported() { ed.markExported(); autosave(); updateSaveButtons(true); }
  if (embedded) {
    $('ha-tools').hidden = false;
    $('file-tools').hidden = $('export-tools').hidden = true;
    svg.setAttribute('tabindex', '0');
    zoomFit();
  } else {
    setInterval(() => { if (savedAt !== ed.version && !gesture) autosave(); }, 800);
    const firstVisit = !safeParse(store.get(LS_VIEW));
    draw();
    if (firstVisit) zoomFit();
  }
  hint('Drag parts from the palette; drag from a port marker to connect.');
  return {
    refreshParts,
    load(layout) { ed.load(layout, { tab: ed.currentTab, drawing: ed.currentTab == null ? ed.drawingId : null }); resetView(); },
    cancelGesture() {
      if (gesture) { cancelEdit(gesture); gesture = null; pointers.clear(); schedule(); }
      releaseSpace();
    },
  };
} };
