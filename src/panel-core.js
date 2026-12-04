/* <heating-panel> — Home Assistant custom panel.
 *
 * Data flow
 *   layout.json (file in /config, no entity ids)  ─┐
 *   bindings (slot -> entity_id, stored by HA)    ─┼─> integration ──websocket──> panel ──> SVG
 *   options (title, read_only)                    ─┘
 *
 * The layout references inputs as "$slot". Slots are derived from the layout, and each
 * gets a kind (temperature, on/off, percent, ...) from where it is used, so the setup
 * mode can offer a filtered entity picker per slot.
 */
(function (root) {
  const HC = root.HC;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const isNum = (v) => typeof v === 'number' && isFinite(v);

  // ---------------------------------------------------------------- layout schema
  const TYPES = ['pump', 'valve3', 'mixer', 'valve2', 'valve', 'anglevalve', 'tank', 'collector', 'radiator', 'boiler', 'heatpump', 'pv', 'badge', 'vessel', 'gauge', 'hx', 'regulator', 'housing', 'tap', 'junction', 'watersource', 'checkvalve', 'meter', 'filter', 'pressurereducer', 'drain', 'consumer', 'gate', 'tile', 'text'];
  /** Component types that open another tab (their props.tab). */
  const LINK_TYPES = ['gate', 'tile'];
  const isPoint = (p) => Array.isArray(p) && isNum(p[0]) && isNum(p[1]);
  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

  // ---------------------------------------------------------------- projects, tabs, drawings
  // A layout is either
  //  - one drawing (a plain layout.json: width, height, components, pipes, ...), shown as one
  //    tab, or
  //  - a project (panel.json): tabs [{id, title, icon, drawing}], the home tab, navigation
  //    settings, header and slot labels, plus a library of drawings {id: drawing}. The
  //    integration reads each drawing from drawings/<id>.json and hands the panel the
  //    project with "drawings" filled in. Several tabs may show the same drawing; drawings
  //    no tab shows are drafts. Slots and their entity assignments are shared by all tabs.
  const TAB_ID = /^[A-Za-z0-9_-]+$/;
  /** Id of the single tab of a plain layout. */
  const MAIN_TAB = 'main';
  /** Keys of a drawing that a project keeps once for all tabs instead. */
  const PROJECT_KEYS = ['header', 'slots'];

  const isProject = (L) => isObj(L) && 'tabs' in L;
  /** The drawings of a project ({} if none); a plain layout has none. */
  const drawingsOf = (L) => (isProject(L) && isObj(L.drawings) ? L.drawings : {});

  /**
   * The tabs of a layout: [{id, title, icon, drawingId, drawing}]. A plain layout is one tab
   * ("main", drawingId null) showing the layout itself. drawing is null when the tab names
   * a drawing that does not exist. Entries that are not objects are skipped.
   */
  function layoutViews(L) {
    if (!isObj(L)) return [];
    if (!isProject(L)) return [{ id: MAIN_TAB, title: '', icon: undefined, drawingId: null, drawing: L, single: true }];
    const drawings = drawingsOf(L);
    return (Array.isArray(L.tabs) ? L.tabs : []).filter(isObj).map((t) => {
      const d = typeof t.drawing === 'string' && Object.hasOwn(drawings, t.drawing) && isObj(drawings[t.drawing]) ? drawings[t.drawing] : null;
      return { id: t.id, title: String(t.title || (d && d.title) || t.id || ''), icon: t.icon, drawingId: t.drawing, drawing: d };
    });
  }
  /** Id of the tab shown first: "home" if it names a tab, else the first tab. */
  function homeView(L) {
    const views = layoutViews(L);
    const home = views.find((v) => v.id === L.home) || views[0];
    return home ? home.id : null;
  }
  /** Owner key of a component in slot owner sets: "<drawing id>.<id>" in a project, else the id. */
  const ownerKey = (L, drawingId, id) => (isProject(L) ? `${drawingId}.${id}` : id);

  function validateLayout(L) {
    const { fatal, errors, warnings } = prepareLayout(L);
    return { fatal, errors, warnings };
  }

  const checkPipeSizes = (obj, keys, report) => {
    for (const key of keys) if (Object.hasOwn(obj, key) && (!isNum(obj[key]) || obj[key] < 0)) report(`"${key}" must be a non-negative number.`);
  };
  function checkPipeStyle(obj, errors) {
    if (!('pipeStyle' in obj)) return;
    const style = obj.pipeStyle;
    if (!isObj(style)) errors.push('"pipeStyle" must be an object.');
    else checkPipeSizes(style, ['cornerRadius', 'hopRadius', 'bridgeMerge'], (message) => errors.push(`pipeStyle: ${message}`));
  }

  /** Problems of the layout or project itself (version, tabs, home), not of its drawings. */
  function layoutProblems(L) {
    const errors = [], warnings = [];
    if (!isObj(L)) return { fatal: true, errors: ['Layout must be a JSON object.'], warnings };
    if (L.version !== 1) errors.push(`"version": expected 1, found ${JSON.stringify(L.version)}.`);
    if (!isProject(L)) return { fatal: false, errors, warnings };
    if (!Array.isArray(L.tabs) || !L.tabs.length) return { fatal: true, errors: errors.concat('"tabs" must be a non-empty list.'), warnings };
    if ('drawings' in L && !isObj(L.drawings)) errors.push('"drawings" must be an object of drawings by id.');
    for (const key of ['components', 'pipes', 'pipeStyle', 'flow', 'chips']) if (key in L) errors.push(`"${key}" belongs in a drawing, not in the project.`);
    const ids = new Set(), drawings = drawingsOf(L);
    L.tabs.forEach((t, i) => {
      if (!isObj(t)) return errors.push(`tabs[${i}]: not an object.`);
      if (typeof t.id !== 'string' || !TAB_ID.test(t.id)) errors.push(`tabs[${i}]: "id" must be letters, digits, "_" or "-" (it is part of the address).`);
      else if (ids.has(t.id)) errors.push(`tabs[${i}]: duplicate tab id "${t.id}".`);
      else ids.add(t.id);
      if (typeof t.drawing !== 'string' || !t.drawing) errors.push(`tabs[${i}]${t.id ? ` "${t.id}"` : ''}: "drawing" must name a drawing.`);
      else if (!TAB_ID.test(t.drawing)) errors.push(`tabs[${i}]${t.id ? ` "${t.id}"` : ''}: "drawing" must be letters, digits, "_" or "-" (it is the file name).`);
      else if (!Object.hasOwn(drawings, t.drawing) || !isObj(drawings[t.drawing])) errors.push(`tab "${t.id}": no drawing "${t.drawing}" (drawings/${t.drawing}.json).`);
    });
    if (L.home != null && !ids.has(L.home)) errors.push(`"home": no tab "${L.home}".`);
    return { fatal: !ids.size, errors, warnings };
  }

  /**
   * Validate and route a whole layout or project. Returns {fatal, errors, warnings, views};
   * each view (tab) has {id, title, icon, drawingId, drawing, fatal, errors, warnings, pipes}.
   * Each drawing is checked once, however many tabs show it, and its messages name it.
   * A plain layout also returns its pipes at the top.
   */
  function prepareLayout(L) {
    const top = layoutProblems(L);
    if (top.fatal) return { ...top, views: [] };
    const views = layoutViews(L).filter((v) => !isProject(L) || TAB_ID.test(v.id));
    const ids = views.map((v) => v.id);
    const errors = [...top.errors], warnings = [...top.warnings];
    const done = new Map();
    const out = views.map((v) => {
      if (!v.drawing) return { ...v, fatal: true, errors: [], warnings: [], pipes: [] };
      if (!done.has(v.drawing)) {
        const self = views.filter((w) => w.drawing === v.drawing).map((w) => w.id);
        const r = prepareDrawing(v.drawing, { viewIds: ids, self });
        const at = v.single ? '' : `drawing "${v.drawingId}": `;
        errors.push(...r.errors.map((e) => at + e));
        warnings.push(...r.warnings.map((w) => at + w));
        done.set(v.drawing, r);
      }
      return { ...v, ...done.get(v.drawing) };
    });
    const single = out.length === 1 && out[0].single ? out[0] : null;
    return { fatal: single ? single.fatal : !out.some((v) => !v.fatal), errors, warnings, views: out, ...(single ? { pipes: single.pipes } : {}) };
  }

  /**
   * Validate and route one drawing.
   * ctx.viewIds: the ids of the tabs that gates and tiles may open; ctx.self: the tab id(s)
   * showing this drawing (a link to one of them goes nowhere).
   */
  function prepareDrawing(L, { viewIds = [MAIN_TAB], self = MAIN_TAB } = {}) {
    const selves = Array.isArray(self) ? self : self == null ? [] : [self];
    const errors = [], warnings = [];
    if (!isObj(L)) return { fatal: true, errors: ['Layout must be a JSON object.'], warnings };
    if (!(L.width > 0) || !(L.height > 0)) errors.push('"width" and "height" must be positive numbers.');
    if (!Array.isArray(L.components)) return { fatal: true, errors: errors.concat('"components" is missing or not a list.'), warnings };
    checkPipeStyle(L, errors);
    if ('flow' in L && !['automatic', 'manual'].includes(L.flow)) errors.push('"flow" must be "automatic" or "manual".');
    const components = new Map(), indexes = new Map(), partIssues = new Map();
    const notePart = (index, level, text) => {
      if (index === undefined) return;
      if (!partIssues.has(index)) partIssues.set(index, []);
      partIssues.get(index).push({ level, text });
    };
    const report = (index, level, text) => {
      (level === 'error' ? errors : warnings).push(text);
      notePart(index, level, text);
    };
    L.components.forEach((c, i) => {
      const at = `components[${i}]${c && c.id ? ` "${c.id}"` : ''}`;
      if (!c || typeof c !== 'object' || Array.isArray(c)) return errors.push(`${at}: not an object.`);
      const error = (text) => report(i, 'error', text), warn = (text) => report(i, 'warning', text);
      if (!c.id) error(`${at}: missing "id".`);
      else if (String(c.id).includes('.')) error(`${at}: "id" must not contain "."; port references such as "pump.out" split at the first dot.`);
      else if (components.has(c.id)) error(`${at}: duplicate id.`);
      else { components.set(c.id, c); indexes.set(c.id, i); }
      if (!TYPES.includes(c.type)) error(`${at}: unknown type "${c.type}". Known: ${TYPES.join(', ')}.`);
      if (!isNum(c.x) || !isNum(c.y)) error(`${at}: "x" and "y" must be numbers.`);
      if ('scale' in c && !(HC.canScale(c) && HC.validScale(c.scale))) {
        warn(`${at}: ${HC.canScale(c) ? '"scale" must be a percentage from 50 to 200' : `type "${c.type}" cannot be scaled`}; it is drawn at 100%.`);
      }
      if (HC.LABEL_TYPES.includes(c.type) && isObj(c.props)) {
        const { labelPos, labelAt } = c.props;
        if (labelPos !== undefined && !HC.LABEL_SIDES.includes(labelPos)) warn(`${at}: unknown labelPos ${JSON.stringify(labelPos)}; use ${HC.LABEL_SIDES.join(', ')}.`);
        if (labelAt !== undefined && !(Array.isArray(labelAt) && labelAt.length === 2 && labelAt.every(isNum))) warn(`${at}: "labelAt" must be [dx, dy].`);
      }
      if (c.type === 'watersource' && c.props?.kind === 'well' && c.props.outlets !== undefined && !HC.validWellOutlets(c.props.outlets)) {
        warn(`${at}: "outlets" must be a whole number from 1 to ${HC.MAX_WELL_OUTLETS}; using the single side outlet.`);
      }
      if (LINK_TYPES.includes(c.type) && c.id) {
        const target = isObj(c.props) ? c.props.tab : undefined;
        if (target == null || target === '') warn(`component "${c.id}": no target tab; set props.tab.`);
        else if (!viewIds.includes(target)) error(`component "${c.id}": unknown target tab ${JSON.stringify(target)}.`);
        else if (selves.includes(target)) warn(`component "${c.id}": links to the tab it is shown in.`);
      }
    });
    if (L.pipes != null && !Array.isArray(L.pipes)) errors.push('"pipes" must be a list.');
    // Ports that must be connected (junctions and required fixed ports), keyed by
    // reference, with the outward directions of the pipe ends attached so far.
    const ends = new Map();
    for (const c of components.values()) {
      for (const name of HC.requiredPorts(c.type)) {
        const port = HC.resolvePort(c, name);
        if (port) ends.set(`${c.id}.${name}`, { c, name, point: port.point, count: 0, dirs: [] });
      }
    }
    const attach = (end, pts) => {
      if (!end) return;
      end.count++;
      const dir = leaving(pts);
      if (dir) end.dirs.push(dir);
    };
    const pipeProblem = (p, i, message) => {
      const text = `pipes[${i}]: ${message}`;
      errors.push(text);
      const ids = new Set([p?.from, p?.to].filter((ref) => typeof ref === 'string').map((ref) => ref.split('.', 1)[0]));
      for (const id of ids) notePart(indexes.get(id), 'error', text);
    };
    const pipes = [];
    (Array.isArray(L.pipes) ? L.pipes : []).forEach((p, i) => {
      const problem = (message) => pipeProblem(p, i, message);
      if (!p || typeof p !== 'object' || Array.isArray(p)) return problem('not an object.');
      if (p.kind && !HC.PIPE_KINDS.includes(p.kind)) return problem(`unknown kind "${p.kind}".`);
      checkPipeSizes(p, ['radius', 'hopRadius', 'bridgeMerge'], problem);
      if ('pts' in p) {
        if ('from' in p || 'to' in p || 'via' in p) return problem('use either "pts" or "from"/"to" with optional "via".');
        const bad = absolutePipeProblem(p.pts);
        if (bad) return problem(bad);
        for (const route of [p.pts, p.pts.slice().reverse()]) {
          for (const end of ends.values()) if (samePoint(end.point, route[0])) attach(end, route);
        }
        return pipes.push({ p, i, pts: p.pts });
      }
      const endpoint = (side) => {
        const ref = p[side];
        if (ref == null || ref === '') { problem(`open end: missing "${side}" port.`); return null; }
        const port = resolveEndpoint(components, ref);
        if (!port) problem(`unknown port ${JSON.stringify(ref)} at "${side}".`);
        return port && { ...port, end: ends.get(ref) };
      };
      const from = endpoint('from'), to = endpoint('to');
      const goodVia = !('via' in p) || (Array.isArray(p.via) && p.via.every(isPoint));
      if (!goodVia) problem('"via" must be a list of [x, y] points.');
      if (from && to && goodVia) pipes.push({ p, i, from, to });
    });
    // Absolute ends are fixed, so route only once all of them are attached. Then the pipes
    // whose leg next to a junction has the fewest bends claim their sides first, whatever
    // the list order; bends that waypoints force elsewhere do not count.
    const approach = (port, others) => {
      const next = !port.dir && others.find((stop) => !samePoint(stop.point, port.point));
      return (next && HC.routePorts(port, next)?.length) || Infinity;
    };
    const rank = ({ p, from, to }) => {
      const stops = [from, ...(p.via || []).map((point) => ({ point })), to];
      return Math.min(approach(from, stops.slice(1)), approach(to, stops.slice(0, -1).reverse()));
    };
    const pending = pipes.filter((pipe) => !pipe.pts).map((pipe) => [rank(pipe), pipe]).sort(([a], [b]) => a - b);
    for (const [, pipe] of pending) {
      const { p, from, to } = pipe;
      pipe.pts = HC.routePorts({ ...from, avoid: from.end?.dirs }, { ...to, avoid: to.end?.dirs }, p.via);
      if (!pipe.pts) continue;
      attach(from.end, pipe.pts);
      attach(to.end, pipe.pts.slice().reverse());
    }
    for (const { p, i, pts } of pipes) if (!pts) pipeProblem(p, i, 'cannot route between the specified ports and waypoints.');
    // A junction with one pipe is an open end: the pipe goes on, but is not connected here.
    const openEnds = {};
    for (const { c, name, count, dirs } of ends.values()) {
      const index = indexes.get(c.id);
      if (c.type === 'junction') {
        if (count === 1 && dirs.length === 1) openEnds[c.id] = OPPOSITE[dirs[0]];
        else if (count < 2) report(index, 'error', `junction "${c.id}": open end; connect at least two pipe ends.`);
      } else if (!count) report(index, 'warning', `port "${c.id}.${name}": open end; no pipe is connected.`);
    }
    return { fatal: false, errors, warnings, pipes: pipes.filter(({ pts }) => pts).map(({ p, i, pts }) => ({ p, i, pts })), openEnds, partIssues };
  }

  // Component ids contain no dot, so a reference splits at the first one ("tank.coil1.in").
  function resolveEndpoint(components, ref) {
    const dot = typeof ref === 'string' ? ref.indexOf('.') : -1;
    const component = dot > 0 ? components.get(ref.slice(0, dot)) : null;
    return component ? HC.resolvePort(component, ref.slice(dot + 1)) : null;
  }

  const samePoint = (a, b) => a[0] === b[0] && a[1] === b[1];
  const OPPOSITE = { left: 'right', right: 'left', up: 'down', down: 'up' };

  // Outward direction of a route at its first point, skipping repeated points.
  function leaving(pts) {
    const next = pts.find((q) => !samePoint(q, pts[0]));
    if (!next) return null;
    return next[0] === pts[0][0] ? (next[1] > pts[0][1] ? 'down' : 'up') : (next[0] > pts[0][0] ? 'right' : 'left');
  }

  function absolutePipeProblem(pts) {
    if (!Array.isArray(pts) || pts.length < 2) return '"pts" needs at least two points.';
    for (let k = 0; k < pts.length; k++) {
      const q = pts[k];
      if (!isPoint(q)) return `point ${k} is not [x, y].`;
      if (k && q[0] !== pts[k - 1][0] && q[1] !== pts[k - 1][1]) return `segment ${k - 1}→${k} is diagonal; pipes must run horizontally or vertically.`;
    }
    return null;
  }

  // ---------------------------------------------------------------- bindings
  // Resolve "$slot" references and binding expressions; val(slot) returns the slot's
  // value in internal units, or null. Unknown values become null, never undefined.
  function resolveBinding(x, val) {
    const out = resolveRaw(x, val);
    return out === undefined ? null : out;
  }
  function resolveRaw(x, val) {
    if (typeof x === 'string' && x[0] === '$') return val(x.slice(1));
    if (Array.isArray(x)) return x.map((v) => resolveBinding(v, val));
    if (x && typeof x === 'object') {
      if ('$' in x) {
        let v = val(x.$);
        if (v === null || v === undefined) return null;
        if (x.map) v = x.map[String(v)];
        if (x.scale != null && isNum(v)) v *= x.scale;
        if (x.eq !== undefined) v = v === x.eq;
        if (x.gt !== undefined) v = v > x.gt;
        if (x.lt !== undefined) v = v < x.lt;
        return v;
      }
      if (x.avg) { const a = resolveBinding(x.avg, val).filter(isNum); return a.length ? a.reduce((p, c) => p + c, 0) / a.length : null; }
      if (x.all) return resolveBinding(x.all, val).every(Boolean);
      if (x.any) return resolveBinding(x.any, val).some(Boolean);
      if (x.tc) return HC.tempColor(resolveBinding(x.tc, val));
      return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, resolveBinding(v, val)]));
    }
    return x;
  }
  /**
   * Whether water flows into each consumer, by id, from drawn components [{c, p}] (p = resolved
   * props): with flow bound, while flow is above 0; otherwise while active says it runs.
   */
  const consumerFeeds = (comps) => new Map(comps.filter(({ c }) => c?.type === 'consumer').map(({ c, p }) => [c.id, HC.consumerFeeding(p)]));
  /**
   * Whether a pipe has demand: its active expression, or, without one, whether water flows into
   * a consumer that one of its ends feeds (`in` or `hot`). null when it has neither signal, so a
   * valve run can tell "no signal" from "off" (pipeStates).
   */
  function pipeDemand(p, resolve, feeds) {
    if (p.active !== undefined) return !!resolve(p.active);
    let demand = null;
    for (const ref of [p.from, p.to]) {
      if (typeof ref !== 'string') continue;
      const dot = ref.indexOf('.'), name = ref.slice(dot + 1), id = ref.slice(0, dot);
      if (dot <= 0 || (name !== 'in' && name !== 'hot') || !feeds.has(id)) continue;
      if (feeds.get(id) === true) return true;
      demand = false;
    }
    return demand;
  }
  const pipeOn = (p, resolve, feeds) => pipeDemand(p, resolve, feeds) === true;
  /** Symbols whose port stubs follow an attached domestic water pipe (render-only prop media). */
  const MEDIA_TYPES = ['consumer', 'hx', 'tap', 'pressurereducer', 'drain'];
  /** Symbols whose port stubs animate with the attached pipe (render-only prop livePorts). */
  const LIVE_PORT_TYPES = ['watersource'];
  /**
   * Add the render-only props that come from the drawing rather than from bindings: fitted
   * port endpoints (anchors, with anchorScale for converting to artwork coordinates),
   * stub colours of attached domestic water pipes (media, from pipeStates), the ports
   * whose attached pipe carries flow (livePorts, from pipeStates) and the
   * open-end direction of a junction with one pipe (openEnds, from
   * prepareDrawing). Mutates and returns p.
   */
  function drawProps(c, p, { media, livePorts, openEnds, flow } = {}) {
    if (flow?.assumed.has(c.id)) {
      const setting = flow.assumed.get(c.id);
      if (c.type === 'valve2') p.open = setting;
      else if (c.type === 'valve3') p.path = setting;
      else if (c.type === 'mixer') { p.pos = setting; p.positionAssumed = true; }
      else if (HC.isPositionValve(c.type)) { p.position = setting; p.positionAssumed = true; }
    }
    if (isObj(c.portAnchors)) {
      p.anchors = c.portAnchors;
      p.anchorScale = c.scale;
    }
    if (MEDIA_TYPES.includes(c.type) && media && media.has(c.id)) p.media = media.get(c.id);
    const live = livePorts?.get(c.id);
    const waterAt = (name) => flow?.waterPorts.has(`${c.id}.${name}`);
    if (LIVE_PORT_TYPES.includes(c.type) && live) p.livePorts = [...live];
    if ((c.type === 'watersource' && waterAt('out')) || (['filter', 'checkvalve'].includes(c.type) && (waterAt('in') || waterAt('out')))) {
      p.active ??= !!live?.size;
    }
    if ((c.type === 'hx' && (waterAt('secondaryIn') || waterAt('secondaryOut'))) ||
        (c.type === 'consumer' && (waterAt('in') || waterAt('hot'))) || (c.type === 'tap' && waterAt('in'))) p.livePorts = [...(live || [])];
    if (c.type === 'drain' || c.type === 'pressurereducer') {
      p.active = !!(live?.has('in') || (c.type === 'pressurereducer' && live?.has('out')));
    }
    if (c.type === 'junction' && isObj(openEnds) && Object.hasOwn(openEnds, c.id)) p.open = openEnds[c.id];
    return p;
  }
  /** Geometry, text, label placement and flow assumptions are static, never bindings. */
  const staticProp = (c, key) => (c.type === 'tank' && (key === 'ports' || key === 'cornerRadius'))
    || (c.type === 'watersource' && key === 'outlets') || (c.type === 'gate' && key === 'waterRole')
    || c.type === 'text' || key === 'labelPos' || key === 'labelAt' || key === 'assumeClosed';
  /** A text without a "more" slot is decoration: not clickable, no setup status. */
  const passive = (c) => c.type === 'text' && !c.more;
  /** Props of a component with bindings resolved, except static ones. */
  function resolveProps(c, val) {
    const props = isObj(c.props) ? c.props : {};
    return Object.fromEntries(Object.entries(props).map(([k, v]) => [k, staticProp(c, k) ? v : resolveBinding(v, val)]));
  }

  // Home Assistant valves can report a numeric current_position even while moving.
  const valveBinaryState = (v) => typeof v === 'string' && /^(on|off|open|closed)$/i.test(v.trim());
  const entityNumber = (v) => isNum(v) ? v
    : typeof v === 'string' && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(v.trim()) ? Number(v) : null;
  function valveEntityPosition(id, st) {
    if (!st || ['unknown', 'unavailable'].includes(st.state)) return null;
    if (typeof id === 'string' && id.startsWith('valve.')) {
      const current = entityNumber(st.attributes?.current_position);
      if (current !== null) return current;
    }
    if (st.state === 'on' || st.state === 'off') return st.state === 'on';
    // Keep other state strings for explicit binding maps. Unmapped strings are
    // interpreted as unknown by the same normaliser used for the symbol and flow.
    return entityNumber(st.state) ?? st.state;
  }
  function hasPositionPercent(id, st) {
    if (typeof id !== 'string') return false;
    const attrs = st?.attributes;
    // HA ValveEntityFeature.SET_POSITION is bit 4.
    return /^(number|input_number)\./.test(id) || attrs?.unit_of_measurement === '%' ||
      (id.startsWith('valve.') && ((attrs?.supported_features & 4) !== 0 || Object.hasOwn(attrs || {}, 'current_position')));
  }

  /** A series run of port-connected position valves shares the most restrictive opening.
   * Valves only gate demand that a pipe in the run already signals; they never start flow.
   * Stop at other parts (especially tees); this is not pump or full circuit inference.
   * Also returns valveColors (valve id -> colour of its medium), media (component id ->
   * {port: colour} for ports attached to a domestic water pipe; see MEDIA_TYPES) and
   * livePorts (component id -> Set of port names attached to a pipe with flow). */
  function pipeStates(pipes, valveProps, resolve, feeds = new Map(), flow = null) {
    const incident = new Map(), valveColors = new Map(), media = new Map();
    const states = pipes.map(({ p, i }) => {
      const medium = HC.mediumColor(p.kind);
      const t = medium || p.t === undefined ? null : resolve(p.t);
      const color = medium || HC.tempColor(t);
      // Port stubs of a symbol take the colour of an attached domestic water pipe (first one wins).
      if (medium && p.pts === undefined) for (const ref of [p.from, p.to]) {
        const dot = typeof ref === 'string' ? ref.indexOf('.') : -1;
        if (dot <= 0) continue;
        const id = ref.slice(0, dot), name = ref.slice(dot + 1);
        if (!media.has(id)) media.set(id, {});
        media.get(id)[name] ??= medium;
      }
      const automatic = !!flow?.circuit.has(i);
      const derived = automatic ? flow.flows.get(i) : null;
      const on = automatic ? (p.active === undefined ? !!derived : !!resolve(p.active)) : pipeDemand(p, resolve, feeds);
      const sp = (p.speed === undefined ? derived?.speed : resolve(p.speed)) || 0.8;
      const pv = p.pv === undefined ? 1 : resolve(p.pv);
      const valves = new Set();
      const row = { t, color, on, sp, pv, direction: derived?.direction ?? 1, valves };
      if (p.kind !== 'wire' && p.pts === undefined && valveProps.size) for (const ref of [p.from, p.to]) {
        if (typeof ref !== 'string') continue;
        const dot = ref.indexOf('.'), name = ref.slice(dot + 1);
        if (dot < 0 || (name !== 'in' && name !== 'out')) continue;
        const id = ref.slice(0, dot);
        if (!valveProps.has(id)) continue;
        // Follow the pipe medium unless the drawing supplies an explicit valve colour.
        if (!valveColors.has(id) && (medium || p.t !== undefined)) valveColors.set(id, color);
        if (automatic || valves.has(id)) continue;
        valves.add(id);
        if (!incident.has(id)) incident.set(id, []);
        incident.get(id).push(row);
      }
      return row;
    });
    const seen = new Set(), visitedValves = new Set();
    for (const row of states) {
      if (!row.valves.size || seen.has(row)) continue;
      const run = [row];
      seen.add(row);
      let opening = 100;
      for (const pipe of run) for (const id of pipe.valves) {
        if (visitedValves.has(id)) continue;
        visitedValves.add(id);
        opening = Math.min(opening, HC.valvePosition(valveProps.get(id).position) ?? 0);
        for (const peer of incident.get(id)) if (!seen.has(peer)) { seen.add(peer); run.push(peer); }
      }
      const demand = run.some((pipe) => pipe.on === true);
      for (const pipe of run) {
        pipe.on = opening > 0 && (pipe.on ?? demand);
        pipe.sp *= opening / 100;
      }
    }
    const livePorts = HC.pipeRefs(pipes.filter(({ p }, i) => p.kind !== 'wire' && p.pts === undefined && states[i].on === true).map(({ p }) => p));
    return { states, valveColors, media, livePorts };
  }

  function automaticFlow(drawing, pipes, comps, hasBinding) {
    return drawing.flow === 'automatic' ? root.HeatingFlow.evaluate(pipes, comps, hasBinding) : null;
  }

  function explainPipe({ p, i, state, flow }) {
    if (!state) return 'Idle: the pipe could not be routed.';
    const status = state.on ? 'Flows' : 'Idle';
    if (flow?.circuit.has(i)) {
      return p.active === undefined ? flow.explain(i) : `${status}: this pipe’s active condition overrides automatic flow.`;
    }
    const scope = flow ? 'not on a pumped heating loop; ' : '';
    if (p.active !== undefined) return `${status}: ${scope}manual flow (active condition and any connected position valves).`;
    return state.on ? `Flows: ${scope}a connected consumer or valve run calls for flow.` : `Idle: ${scope}no manual flow demand is active.`;
  }

  // ---------------------------------------------------------------- units
  // Internally everything is °C, bar, W and metres; HC.setUnits() decides what is displayed.
  function toInternal(n, unit) {
    switch (unit) {
      case '°F': return (n - 32) * 5 / 9;
      case 'K': return n - 273.15;
      case 'kW': return n * 1000;
      case 'mbar': case 'hPa': return n / 1000;
      case 'kPa': return n / 100;
      case 'Pa': return n / 100000;
      case 'psi': return n / 14.5038;
      case 'mm': return n / 1000;
      case 'cm': return n / 100;
      case 'in': return n * 0.0254;
      case 'ft': return n * 0.3048;
      default: return n;
    }
  }
  /** The unit (°C, bar, W) that toInternal turns a value in unit u into; other units unchanged. */
  const internalUnit = (u) => (/^(°C|°F|K)$/.test(u) ? '°C' : /^(bar|mbar|hPa|kPa|Pa|psi)$/.test(u) ? 'bar' : u === 'kW' ? 'W' : u);

  // Water quantities use m³ and L/min. A bare number already uses the internal unit.
  function waterValue(n, unit, kind) {
    if (typeof n === 'string' && n.trim()) n = Number(n);
    if (!isNum(n) || n < 0) return null;
    if (!unit) return n;
    if (typeof unit !== 'string') return null;
    const [volume, period, extra] = unit.trim().replace('³', '3').split('/');
    const litres = { mL: .001, L: 1, l: 1, m3: 1000, ft3: 28.316846592, CCF: 2831.6846592, gal: 3.785411784, 'US gal': 3.785411784, 'imp gal': 4.54609 };
    if (!Object.hasOwn(litres, volume) || extra !== undefined) return null;
    if (kind === 'waterVolume') return period === undefined ? n * (litres[volume] / 1000) : null;
    const minutes = { s: 1 / 60, min: 1, h: 60, d: 1440 };
    const rate = Object.hasOwn(minutes, period) ? n * (litres[volume] / minutes[period]) : null;
    return isNum(rate) ? rate : null;
  }
  const waterKind = (prop) => prop === 'flow' ? 'waterRate' : 'waterVolume';
  const bindingSlot = (v) => typeof v === 'string' && v.startsWith('$') ? v.slice(1) : v?.$;
  const meterError = (v) => v === true || (typeof v === 'number' && v !== 0) ||
    (typeof v === 'string' && !/^(?:|0|false|ok|no error|none|idle|off|success)$/i.test(v.trim()));

  function meterSample(props, timestamp, now = Date.now()) {
    const reading = isNum(props.reading) && props.reading >= 0 ? props.reading : null;
    const freshness = isNum(props.freshness) && props.freshness > 0 ? props.freshness : 0;
    const deadline = reading !== null && timestamp != null && freshness ? timestamp + freshness * 1000 : null;
    const quality = reading === null ? 'unavailable' : deadline != null && now >= deadline ? 'stale'
      : meterError(props.error) ? 'error' : 'ok';
    return { deadline, props: { ...props, quality, reading, timestamp: reading === null ? null : timestamp,
      flow: quality === 'ok' ? props.flow : null } };
  }

  function meterDays(rows, now, timeZone) {
    const formatter = new Intl.DateTimeFormat('en', { timeZone, dateStyle: 'medium' });
    const dates = new Intl.DateTimeFormat('en', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric' });
    const civil = Object.fromEntries(dates.formatToParts(now).map(({ type, value }) => [type, +value]));
    const today = Date.UTC(civil.year, civil.month - 1, civil.day);
    const values = new Map();
    for (const row of Array.isArray(rows) ? rows : []) {
      const time = typeof row?.start === 'string' ? Date.parse(row.start) : row?.start;
      if (isNum(time) && isNum(row.change) && row.change >= 0) values.set(formatter.format(time), row.change);
    }
    const label = new Intl.DateTimeFormat('en', { timeZone: 'UTC', dateStyle: 'medium' });
    const days = Array.from({ length: 7 }, (_, i) => {
      const date = label.format(today - (6 - i) * 86400000);
      return { date, value: values.get(date) ?? null, partial: i === 6 };
    });
    return days.some((d) => d.value !== null) ? days : [];
  }

  // ---------------------------------------------------------------- slots
  const PROP_KIND = {
    t: 'temperature', tTop: 'temperature', tBot: 'temperature', tA: 'temperature', tB: 'temperature', tIn: 'temperature',
    tOut: 'temperature', tFlow: 'temperature', tRet: 'temperature', temps: 'temperature', tc: 'temperature',
    top: 'temperature', mid: 'temperature', bottom: 'temperature',
    tPin: 'temperature', tPout: 'temperature', tSin: 'temperature', tSout: 'temperature',
    primary: 'binary', secondary: 'binary', speedP: 'percent', speedS: 'percent',
    on: 'binary', flow: 'binary', active: 'binary', mode: 'binary', auto: 'binary',
    speed: 'percent', pos: 'percent', sun: 'percent', pv: 'percent', power: 'power', p: 'pressure', cop: 'number', path: 'state', clock: 'any',
    position: 'valvePosition',
  };
  const OPTIONAL_PROPS = new Set(['speed', 'speedP', 'speedS', 'sun', 'cop', 'clock', 'auto', 'chip', 'status', 'pelletLevel', 'tFlue', 'burnPhase']);
  const KINDS = {
    temperature: { label: 'temperature sensor', test: (id, st) => /^(sensor|number|input_number)\./.test(id) && (st.attributes.device_class === 'temperature' || /°|^K$/.test(st.attributes.unit_of_measurement || '')) },
    binary: { label: 'on/off entity', test: (id) => /^(switch|binary_sensor|input_boolean|fan|light)\./.test(id) },
    percent: { label: 'percentage', test: (id, st) => /^(sensor|number|input_number)\./.test(id) && st.attributes.unit_of_measurement === '%' },
    valvePosition: { label: 'valve, on/off or percentage entity', test: (id, st) =>
      /^(valve|switch|binary_sensor|input_boolean)\./.test(id) ||
      (/^(sensor|number|input_number|select|input_select)\./.test(id) &&
        (valveBinaryState(st.state) || st.attributes.unit_of_measurement === '%' ||
          (!st.attributes.unit_of_measurement && (/^(number|input_number)\./.test(id) || HC.valvePosition(st.state) !== null)))) },
    pressure: { label: 'pressure sensor', test: (id, st) => /^(sensor|number|input_number)\./.test(id) && (st.attributes.device_class === 'pressure' || /^(bar|mbar|hPa|kPa|Pa|psi)$/.test(st.attributes.unit_of_measurement || '')) },
    power: { label: 'power sensor', test: (id, st) => /^sensor\./.test(id) && (st.attributes.device_class === 'power' || /W$/.test(st.attributes.unit_of_measurement || '')) },
    number: { label: 'numeric entity', test: (id, st) => /^(sensor|number|input_number)\./.test(id) && isFinite(parseFloat(st.state)) },
    state: { label: 'state entity (select, text, sensor, …)', test: (id) => /^(select|input_select|text|input_text|sensor|switch|binary_sensor|input_boolean)\./.test(id) },
    waterVolume: { label: 'water volume sensor', test: (_id, st) => !!st.attributes.unit_of_measurement && waterValue(0, st.attributes.unit_of_measurement, 'waterVolume') !== null },
    running: { label: 'on/off or numeric entity (e.g. power)', test: (id, st) => KINDS.binary.test(id, st) || KINDS.number.test(id, st) },
    waterRate: { label: 'water flow sensor', test: (_id, st) => waterValue(0, st.attributes.unit_of_measurement, 'waterRate') !== null && !!st.attributes.unit_of_measurement },
    any: { label: 'entity', test: () => true },
  };

  const TYPE_PROP_KIND = {
    boiler: { pelletLevel: 'percent', tFlue: 'temperature', burnPhase: 'state' },
    tap: { flow: 'number', t: 'temperature' },
    watersource: { p: 'pressure', t: 'temperature', level: 'number', fill: 'percent', pumpOn: 'binary', open: 'valvePosition' },
    gate: { flow: 'waterRate' },
    meter: { reading: 'waterVolume', flow: 'waterRate', today: 'waterVolume', month: 'waterVolume', error: 'any', scan: 'any' },
    consumer: { active: 'running', flow: 'waterRate', today: 'waterVolume', month: 'waterVolume' },
    filter: { status: 'any' },
    pressurereducer: { pIn: 'pressure', pOut: 'pressure' },
  };

  /**
   * Slots (inputs) of a layout or project: Map key -> {key, kind, owners, optional, label}.
   * In a project, the drawings shown in tabs count (all drawings with drafts: true), each
   * once; owners are "<drawing id>.<component id>" (or ".pipe <i>"), "chips" or "header".
   */
  function deriveSlots(L, { drafts = false } = {}) {
    const slots = new Map();
    const add = (key, kind, owner, optional) => {
      if (typeof key !== 'string' || !key) return;
      let s = slots.get(key);
      if (!s) slots.set(key, s = { key, kind, owners: new Set(), optional: true, label: key.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) });
      if (s.kind === 'any' && kind !== 'any') s.kind = kind;
      s.owners.add(owner);
      if (!optional) s.optional = false;
    };
    const walk = (v, prop, owner, opt, override) => {
      if (typeof v === 'string' && v[0] === '$') return add(v.slice(1), override || PROP_KIND[prop] || 'any', owner, opt);
      if (Array.isArray(v)) return v.forEach((x, i) => walk(x, prop, owner, opt || (prop === 'temps' && i === 1), override));
      if (!v || typeof v !== 'object') return;
      if ('$' in v) {
        const kind = v.eq !== undefined ? 'state' : (v.gt !== undefined || v.lt !== undefined) ? 'number'
          : v.map && prop !== 'mode' ? 'state' : override || PROP_KIND[prop] || 'any';
        return add(v.$, kind, owner, opt);
      }
      if (v.avg) return walk(v.avg, prop, owner, opt, override);
      if (v.all) return walk(v.all, 'active', owner, opt);
      if (v.any) return walk(v.any, 'active', owner, opt);
      if (v.tc) return walk(v.tc, 'tc', owner, opt);
      for (const [k, x] of Object.entries(v)) walk(x, k, owner, opt || OPTIONAL_PROPS.has(k));
    };
    if (!isObj(L)) return slots;
    const project = isProject(L);
    const drawings = new Map();
    if (!project) drawings.set(null, L);
    else if (drafts) for (const [id, d] of Object.entries(drawingsOf(L))) { if (isObj(d)) drawings.set(id, d); }
    else for (const v of layoutViews(L)) if (v.drawing) drawings.set(v.drawingId, v.drawing);
    for (const [drawingId, D] of drawings) {
      const own = (id) => (project ? `${drawingId}.${id}` : id);
      const comps = Array.isArray(D.components) ? D.components.filter(isObj) : [];
      for (const c of comps) for (const [k, v] of Object.entries(isObj(c.props) ? c.props : {})) {
        if (staticProp(c, k)) continue;
        const special = (TYPE_PROP_KIND[c.type] || {})[k];
        const optional = ['watersource', 'checkvalve', 'filter', 'pressurereducer', 'consumer'].includes(c.type) || (c.type === 'meter' && k !== 'reading') || OPTIONAL_PROPS.has(k);
        walk(v, k, own(c.id), optional, special);
      }
      for (const c of comps) if (typeof c.more === 'string' && c.more && !slots.has(c.more)) add(c.more, 'any', own(c.id), true);
      (Array.isArray(D.pipes) ? D.pipes : []).forEach((p, i) => {
        if (!isObj(p)) return;
        if (!HC.mediumColor(p.kind)) walk(p.t, 't', own(`pipe ${i}`), false);
        walk(p.active, 'active', own(`pipe ${i}`), false);
        walk(p.speed, 'speed', own(`pipe ${i}`), true); walk(p.pv, 'pv', own(`pipe ${i}`), true);
      });
      for (const [k] of Array.isArray(D.chips) ? D.chips.filter(Array.isArray) : []) add(k, 'any', 'chips', true);
    }
    // A drawing's own slot labels apply too; the project's win.
    const labels = project ? Object.assign({}, ...[...drawings.values()].map((D) => (isObj(D.slots) ? D.slots : {})), isObj(L.slots) ? L.slots : {}) : L.slots;
    for (const [k, v] of Object.entries(isObj(L.header) ? L.header : {})) walk(v, k, 'header', true);
    for (const [k, o] of Object.entries(isObj(labels) ? labels : {})) { const s = slots.get(k); if (s && isObj(o)) Object.assign(s, o); }
    return slots;
  }

  // ---------------------------------------------------------------- parts list, shared by setup and the designer
  function drawingParts(drawing, prepared, slots, extraWarning) {
    if (!Array.isArray(drawing?.components)) return [];
    const ids = new Set();
    return drawing.components.flatMap((c, i) => {
      if (!isObj(c)) return [];
      // A malformed or duplicate id cannot reliably select a unique canvas object.
      const target = typeof c.id === 'string' && c.id && !ids.has(c.id) ? c.id : null;
      if (target) ids.add(target);
      const label = [c.label, c.props?.label, c.props?.title, c.props?.text].find((s) => typeof s === 'string' && s.trim() && !s.startsWith('$'));
      const id = String(c.id || ''), type = String(c.type || 'Unknown type');
      const issues = [...(prepared?.partIssues?.get(i) || [])];
      const warning = extraWarning?.(c);
      if (warning) issues.push({ level: 'warning', text: warning });
      return [{ i, target, name: label?.trim() || id || `Component ${i + 1}`, id, type, issues,
        slots: [...deriveSlots({ components: [c] }).keys()].map((key) => slots.get(key)) }];
    }).sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  }

  function partSlotIssue(slot, entity, states) {
    if (!states) return null; // No Home Assistant context (standalone designer).
    if (!entity) return slot.optional ? null : { level: 'warning', text: `Unlinked required slot: ${slot.key}.` };
    const state = Object.hasOwn(states, entity) ? states[entity]?.state : undefined;
    const reason = state === undefined ? 'not found in Home Assistant' : ['unknown', 'unavailable'].includes(state) ? state : null;
    return reason ? { level: 'warning', text: `${slot.key}: ${entity} is ${reason}.` } : null;
  }

  function filterParts(parts, query, problemsOnly, slotIssue = () => null) {
    const words = query.trim().toLowerCase().split(/\s+/);
    return parts.flatMap((p) => {
      const issues = [...p.issues, ...p.slots.map(slotIssue).filter(Boolean)];
      if (problemsOnly && !issues.length) return [];
      const text = [p.name, p.id, p.type, ...issues.map((m) => m.text)].join(' ').toLowerCase();
      return words.every((word) => text.includes(word)) ? [{ ...p, issues }] : [];
    });
  }

  const PARTS_CSS = `
.hp-parts{flex:none;padding:8px 12px;border-bottom:1px solid rgba(127,127,127,.3);margin:0}
.hp-parts summary{cursor:pointer;color:inherit;font-weight:600}
.hp-parts-controls{display:flex;flex-wrap:wrap;gap:4px 8px;align-items:center;margin:6px 0}
.hp-parts-controls input[type=search]{flex:1;min-width:100px;border:1px solid rgba(127,127,127,.4);border-radius:6px;background:transparent;color:inherit;padding:5px 6px;font:inherit}
.hp-parts-controls label{font-size:12px;white-space:nowrap}
.hp-parts-list{list-style:none;padding:0;margin:0;max-height:min(25vh,240px);overflow:auto;overscroll-behavior:contain}
.hp-parts-list:focus-visible{outline:2px solid currentColor;outline-offset:-2px}
.hp-parts-list li{margin:0 0 3px;padding:0;overflow-wrap:anywhere}
.hp-parts-list .hp-part-group{margin:8px 0 3px;font-size:11px;text-transform:uppercase;letter-spacing:.05em;opacity:.8}
.hp-parts-list button,.hp-part-static{display:block;width:100%;text-align:left;white-space:normal;border:1px solid transparent;border-radius:6px;background:rgba(127,127,127,.08);color:inherit;font:inherit;padding:5px 8px}
.hp-parts-list button{cursor:pointer}
.hp-parts-list button:hover,.hp-parts-list button[aria-current=true]{border-color:var(--hp-accent,var(--acc,#03a9f4))}
.hp-part-id,.hp-part-issue{display:block;font-size:12px}
.hp-part-id{opacity:.75}.hp-part-issue{color:var(--hp-parts-warning,#ffcb78)}.hp-part-issue.error{color:var(--hp-parts-error,#ff9d9d)}
`;

  const EMPTY_PARTS = [];
  const noParts = () => EMPTY_PARTS;

  class PartsList {
    constructor(section, select) {
      this.section = section;
      section.classList.add('hp-parts');
      section.innerHTML = `<summary>Parts</summary><div class="hp-parts-controls">
<input type="search" aria-label="Search parts" placeholder="Search parts" autocomplete="off">
<label><input type="checkbox"> Problems only</label></div>
<ul class="hp-parts-list" aria-label="Parts results" tabindex="0"></ul>`;
      this.search = section.querySelector('input[type=search]');
      this.problems = section.querySelector('input[type=checkbox]');
      this.list = section.querySelector('ul');
      section.addEventListener('toggle', () => this.render());
      this.search.addEventListener('input', () => this.render());
      this.problems.addEventListener('change', () => this.render());
      this.list.addEventListener('click', (e) => {
        const button = e.target.closest('button[data-part]');
        if (button) select(button.dataset.part);
      });
    }

    update(getParts, states, bindings = {}, selected) {
      Object.assign(this, { getParts, states, bindings, selected });
      this.render();
    }

    render() {
      if (!this.section.open || !this.getParts) return;
      const parts = this.getParts();
      const isNew = parts !== this.parts;
      if (isNew) {
        this.parts = parts;
        this.slots = new Map(parts.flatMap((p) => p.slots.map((s) => [s.key, s])));
      }
      const health = this.states && [...this.slots.keys()].map((key) => {
        const entity = Object.hasOwn(this.bindings, key) ? this.bindings[key] : null;
        const state = Object.hasOwn(this.states, entity) ? this.states[entity]?.state : undefined;
        return [entity, state === undefined || state === 'unknown' || state === 'unavailable' ? state : 'ok'];
      });
      const key = JSON.stringify([this.search.value, this.problems.checked, health]);
      if (isNew || this.key !== key) {
        const focused = this.list.getRootNode().activeElement?.dataset.part;
        const rows = filterParts(parts, this.search.value, this.problems.checked,
          (slot) => partSlotIssue(slot, Object.hasOwn(this.bindings, slot.key) ? this.bindings[slot.key] : null, this.states));
        this.list.innerHTML = rows.map((p, i) => {
          const group = p.type !== rows[i - 1]?.type ? `<li class="hp-part-group">${esc(p.type)}</li>` : '';
          const info = `<strong>${esc(p.name)}</strong><span class="hp-part-id">${esc(p.type)} · ${esc(p.id || 'no id')}</span>`;
          const issues = p.issues.map(({ level, text }) => `<span class="hp-part-issue ${level}">${level === 'error' ? 'Error' : 'Warning'}: ${esc(text)}</span>`).join('');
          return `${group}<li>${p.target ? `<button type="button" data-part="${esc(p.target)}">${info}${issues}</button>` : `<span class="hp-part-static">${info}${issues}</span>`}</li>`;
        }).join('') || `<li>${parts.length ? 'No matching parts.' : 'No parts in this drawing.'}</li>`;
        if (focused && !isNew) [...this.list.querySelectorAll('button')].find((b) => b.dataset.part === focused)?.focus({ preventScroll: true });
        this.key = key;
      } else if (this.shown === this.selected) return;
      this.shown = this.selected;
      for (const b of this.list.querySelectorAll('button')) b.setAttribute('aria-current', b.dataset.part === this.selected ? 'true' : 'false');
    }
  }

  // ---------------------------------------------------------------- styles
  const ICON = {
    menu: 'M3,6H21V8H3V6M3,11H21V13H3V11M3,16H21V18H3V16Z',
    setup: 'M22.7,19L13.6,9.9C14.5,7.6 14,4.9 12.1,3C10.1,1 7.1,0.6 4.7,1.7L9,6L6,9L1.6,4.7C0.4,7.1 0.9,10.1 2.9,12.1C4.8,14 7.5,14.5 9.8,13.6L18.9,22.7C19.3,23.1 19.9,23.1 20.3,22.7L22.6,20.4C23.1,20 23.1,19.3 22.7,19Z',
    lock: 'M12,17A2,2 0 0,0 14,15C14,13.89 13.1,13 12,13A2,2 0 0,0 10,15A2,2 0 0,0 12,17M18,8A2,2 0 0,1 20,10V20A2,2 0 0,1 18,22H6A2,2 0 0,1 4,20V10C4,8.89 4.9,8 6,8H7V6A5,5 0 0,1 12,1A5,5 0 0,1 17,6V8H18M12,3A3,3 0 0,0 9,6V8H15V6A3,3 0 0,0 12,3Z',
    settings: 'M12,15.5A3.5,3.5 0 0,1 8.5,12A3.5,3.5 0 0,1 12,8.5A3.5,3.5 0 0,1 15.5,12A3.5,3.5 0 0,1 12,15.5M19.43,12.97C19.47,12.65 19.5,12.33 19.5,12C19.5,11.67 19.47,11.34 19.43,11L21.54,9.37C21.73,9.22 21.78,8.95 21.66,8.73L19.66,5.27C19.54,5.05 19.27,4.96 19.05,5.05L16.56,6.05C16.04,5.66 15.5,5.32 14.87,5.07L14.5,2.42C14.46,2.18 14.25,2 14,2H10C9.75,2 9.54,2.18 9.5,2.42L9.13,5.07C8.5,5.32 7.96,5.66 7.44,6.05L4.95,5.05C4.73,4.96 4.46,5.05 4.34,5.27L2.34,8.73C2.21,8.95 2.27,9.22 2.46,9.37L4.57,11C4.53,11.34 4.5,11.67 4.5,12C4.5,12.33 4.53,12.65 4.57,12.97L2.46,14.63C2.27,14.78 2.21,15.05 2.34,15.27L4.34,18.73C4.46,18.95 4.73,19.03 4.95,18.95L7.44,17.94C7.96,18.34 8.5,18.68 9.13,18.93L9.5,21.58C9.54,21.82 9.75,22 10,22H14C14.25,22 14.46,21.82 14.5,21.58L14.87,18.93C15.5,18.67 16.04,18.34 16.56,17.94L19.05,18.95C19.27,19.03 19.54,18.95 19.66,18.73L21.66,15.27C21.78,15.05 21.73,14.78 21.54,14.63L19.43,12.97Z',
    back: 'M20,11V13H8L13.5,18.5L12.08,19.92L4.16,12L12.08,4.08L13.5,5.5L8,11H20Z',
  };
  /** Navigation settings of a project and their defaults (panel.json "settings", changed in the settings window). */
  const NAV_SETTINGS = [
    ['tabs', 'Tabs', 'A tab bar at the top of the panel (with two or more tabs).'],
    ['gates', 'Gates', 'Clicking a gate at a pipe end opens the tab it names.'],
    ['tiles', 'Tiles', 'Clicking a summary tile opens its tab.'],
  ];
  const CSS = `
:host{display:flex;flex-direction:column;height:100%;background:var(--primary-background-color,#111418);color:var(--primary-text-color,#e6ebf1);
 font-family:var(--paper-font-body1_-_font-family,Roboto,'Segoe UI',Helvetica,Arial,sans-serif);--hp-accent:var(--primary-color,#03a9f4)}
*{box-sizing:border-box}
#panel-view{display:flex;flex-direction:column;flex:1;min-height:0}
#designer{flex:1;min-height:0;min-width:0}
#panel-view[hidden],#designer[hidden]{display:none}
.toolbar{height:56px;flex:none;display:flex;align-items:center;gap:8px;padding:0 12px 0 16px;background:var(--app-header-background-color,#1c1f24);
 color:var(--app-header-text-color,#fff);border-bottom:1px solid var(--divider-color,rgba(255,255,255,.08))}
.tabs{flex:none;display:flex;overflow-x:auto;scrollbar-width:none;padding:0 8px;background:var(--app-header-background-color,#1c1f24);border-bottom:1px solid var(--divider-color,rgba(255,255,255,.08))}
.tabs[hidden]{display:none} .tabs::-webkit-scrollbar{display:none}
.tab{flex:none;display:flex;align-items:center;gap:8px;height:48px;padding:0 16px;border:0;border-bottom:2px solid transparent;background:transparent;
 color:var(--app-header-text-color,#fff);opacity:.72;font:inherit;font-size:14px;font-weight:500;cursor:pointer;white-space:nowrap}
.tab:hover{opacity:1;background:rgba(255,255,255,.04)}
.tab.active{opacity:1;color:var(--hp-accent);border-bottom-color:var(--hp-accent)}
.tab ha-icon{--mdc-icon-size:20px}
.crumbs{display:flex;align-items:center;gap:4px;flex-wrap:wrap;max-width:1400px;margin:-4px auto 10px;font-size:14px}
.crumbs[hidden]{display:none}
.crumbs .icon-btn{width:36px;height:36px} .crumbs .icon-btn svg{width:20px;height:20px}
.crumb{border:0;background:transparent;color:var(--hp-accent);font:inherit;cursor:pointer;padding:4px 6px;border-radius:6px}
.crumb:hover{background:rgba(255,255,255,.06)} .crumbs .here{padding:4px 6px;font-weight:500} .crumbs .sep{opacity:.5}
.dlg-wrap{position:fixed;inset:0;z-index:20;background:rgba(0,0,0,.55);display:grid;place-items:center;padding:16px}
.dlg-wrap[hidden]{display:none}
.dlg{width:min(440px,100%);max-height:100%;overflow:auto;background:var(--card-background-color,#1e2329);color:inherit;border-radius:var(--ha-dialog-border-radius,24px);box-shadow:0 12px 48px rgba(0,0,0,.6);padding:20px 24px}
.dlg h2{margin:0 0 4px;font-size:22px;font-weight:400} .dlg .sub{font-size:13px;opacity:.7;margin-bottom:12px}
.dlg .row{display:flex;align-items:center;gap:12px;padding:10px 0;border-top:1px solid rgba(255,255,255,.07)}
.dlg .row .txt{flex:1} .dlg .row b{display:block;font-weight:500} .dlg .row small{opacity:.65;font-size:12px}
.switch{width:36px;height:20px;flex:none;border-radius:10px;border:0;background:#555d69;position:relative;cursor:pointer;padding:0}
.switch:after{content:'';position:absolute;top:3px;left:3px;width:14px;height:14px;border-radius:50%;background:#fff;transition:left .2s}
.switch.on{background:var(--hp-accent)} .switch.on:after{left:19px}
.dlg .foot{display:flex;justify-content:flex-end;gap:8px;margin-top:14px} .dlg .warn{font-size:12px;color:#ffd27a;margin-top:8px}
.transfer fieldset{margin:12px 0;padding:8px 12px;border:1px solid rgba(127,127,127,.5);border-radius:8px;min-width:0}
.transfer label{display:block;margin:6px 0}.transfer select{max-width:100%;font:inherit}
.transfer label.file{display:inline-flex;align-items:center}.transfer .file input{position:absolute;width:1px;height:1px;opacity:0}
.transfer .file:focus-within{outline:2px solid currentColor}.transfer .file:has(:disabled){opacity:.5;cursor:default}
.transfer ul{padding-inline-start:20px}.transfer li,.transfer label,.transfer .warn{overflow-wrap:anywhere}
.transfer .choices{max-height:160px;overflow:auto}.transfer button:disabled{opacity:.5;cursor:default}
.title{font-size:20px;flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.icon-btn{width:40px;height:40px;border-radius:50%;border:0;background:transparent;color:inherit;display:grid;place-items:center;cursor:pointer}
.icon-btn:hover{background:rgba(255,255,255,.08)} .icon-btn svg{width:22px;height:22px;fill:currentColor}
.pill{display:flex;align-items:center;gap:8px;border:1px solid rgba(255,255,255,.2);border-radius:18px;padding:6px 12px;background:transparent;color:inherit;cursor:pointer;font:inherit;font-size:13px;white-space:nowrap}
.pill.primary{background:var(--hp-accent);border-color:var(--hp-accent);color:#04202e;font-weight:600}
.pill i{width:28px;height:16px;border-radius:8px;background:#555d69;position:relative}
.pill i:after{content:'';position:absolute;top:2px;left:2px;width:12px;height:12px;border-radius:50%;background:#fff;transition:left .2s}
.pill.on i{background:var(--hp-accent)} .pill.on i:after{left:14px}
.ro{display:flex;align-items:center;gap:4px;font-size:12px;opacity:.7} .ro svg{width:14px;height:14px;fill:currentColor}
.clock{font-size:13px;opacity:.75;font-variant-numeric:tabular-nums}
.body{display:flex;flex:1;min-height:0}
.content{flex:1;padding:16px;overflow:auto;position:relative}
.card{background:#151b23;border-radius:var(--ha-card-border-radius,12px);border:1px solid rgba(255,255,255,.07);padding:8px;max-width:1400px;margin:0 auto;overflow-x:auto}
.card>svg{display:block;width:100%;height:auto;min-width:760px}
.hc-flow-js{animation:none}
.comp{cursor:pointer} .comp:hover,.comp.link:focus-visible{filter:drop-shadow(0 0 6px rgba(255,255,255,.35))} .comp:focus{outline:none}
.comp.link:hover{filter:drop-shadow(0 0 7px rgba(3,169,244,.55))}
.pipe.idle{opacity:.45}
.outline{fill:none;stroke-width:2.5;pointer-events:none}
.outline.missing{stroke:#ff6b6b;stroke-dasharray:8 6} .outline.ok{stroke:#3ddc84;stroke-opacity:.45} .outline.sel{stroke:var(--hp-accent);stroke-width:3.5}
.banner{max-width:1400px;margin:0 auto 12px;padding:10px 14px;border-radius:10px;font-size:13px;line-height:1.45}
.banner.err{background:#3a1d21;border:1px solid #7a3138;color:#e6ebf1} .banner.warn{background:#33301b;border:1px solid #6d6227;color:#e6ebf1}
.banner ul{margin:6px 0 0;padding-left:18px} .banner button{margin-top:6px}
.chips{display:flex;flex-wrap:wrap;gap:8px;max-width:1400px;margin:12px auto 0}
.chip{display:flex;align-items:center;gap:8px;padding:8px 12px;border-radius:18px;background:var(--card-background-color,#1c2129);border:1px solid rgba(255,255,255,.08);cursor:pointer;font-size:13px;color:inherit;font-family:inherit}
.chip b{font-weight:600} .chip .dot{width:8px;height:8px;border-radius:50%;background:#5b6573}
.chip.on .dot{background:#3ddc84;box-shadow:0 0 8px #3ddc84}
.note{max-width:1400px;margin:10px auto 0;font-size:12px;opacity:.6}
.pop{position:absolute;z-index:5;min-width:220px;max-width:300px;background:#232a33;color:#e6ebf1;border:1px solid rgba(255,255,255,.12);border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,.5);padding:10px 12px;font-size:13px}
.pop h4{margin:0 0 6px;font-size:14px;font-weight:600} .pop .row{display:flex;justify-content:space-between;gap:12px;padding:3px 0}
.pop .row span:first-child{opacity:.7} .pop .row b{font-variant-numeric:tabular-nums}
.pop .water-history{margin-top:8px;border-top:1px solid #46515e;padding-top:6px}
.pop .water-history svg{display:block;width:100%;height:65px}
.pop .water-history small{opacity:.75}
aside{width:360px;flex:none;border-left:1px solid var(--divider-color,rgba(255,255,255,.08));background:var(--card-background-color,#1a1f26);display:flex;flex-direction:column;min-height:0}
aside[hidden],#setup-parts[hidden]{display:none}
#setup-parts{--hp-parts-warning:var(--warning-color,#ffcb78);--hp-parts-error:var(--error-color,#ff9d9d);font-size:14px}
#assign{display:flex;flex-direction:column;flex:1;min-height:0}
.side-head{padding:14px 16px 10px;border-bottom:1px solid rgba(255,255,255,.08)}
.side-head h3{margin:0;font-size:16px;font-weight:600} .side-head .sub{font-size:12px;opacity:.7;margin-top:4px}
.bar{height:6px;border-radius:3px;background:#2b323c;margin-top:8px;overflow:hidden} .bar i{display:block;height:100%;background:#3ddc84}
.side-body{flex:1;overflow:auto;padding:8px 8px 16px}
.sec{font-size:11px;text-transform:uppercase;letter-spacing:.06em;opacity:.55;margin:14px 8px 6px}
.slot{display:flex;align-items:center;gap:10px;padding:9px 10px;border-radius:10px;cursor:pointer;width:100%;border:0;background:transparent;color:inherit;font:inherit;text-align:left}
.slot:hover{background:rgba(255,255,255,.05)}
.slot .st{width:10px;height:10px;border-radius:50%;flex:none;background:#3ddc84} .slot.missing .st{background:#ff6b6b} .slot.opt .st{background:#5b6573}
.slot .txt{flex:1;min-width:0} .slot .name{font-size:14px} .slot .ent{font-size:12px;opacity:.6;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.slot .val{font-size:12px;opacity:.8;font-variant-numeric:tabular-nums;white-space:nowrap}
.linkbtn{border:0;background:transparent;color:var(--hp-accent);font:inherit;font-size:13px;cursor:pointer;padding:6px 8px}
.search{width:calc(100% - 16px);margin:8px;height:40px;border-radius:10px;border:1px solid rgba(255,255,255,.15);background:#12161c;color:inherit;font:inherit;font-size:15px;padding:0 12px}
.search:focus{outline:2px solid var(--hp-accent);border-color:transparent}
.chk{display:flex;align-items:center;gap:8px;font-size:12px;opacity:.8;margin:0 10px 6px}
.side-foot{display:flex;gap:8px;padding:10px 12px;border-top:1px solid rgba(255,255,255,.08);flex-wrap:wrap}
.empty{padding:20px 12px;opacity:.6;font-size:13px}
@media(max-width:870px){
 aside{position:fixed;left:0;right:0;bottom:0;width:auto;max-height:62%;border-left:0;border-top:1px solid rgba(255,255,255,.15);border-radius:16px 16px 0 0;z-index:10;box-shadow:0 -10px 30px rgba(0,0,0,.5);overflow-y:auto}
 #setup-parts .hp-parts-list{max-height:16vh}
 .body:has(>aside:not([hidden])) .content{padding-bottom:62vh}
}`;

  // ---------------------------------------------------------------- panel
  class HeatingPanel extends HTMLElement {
    constructor() {
      super();
      this.attachShadow({ mode: 'open' });
      this._setup = false; this._sel = null; this._pick = null; this._q = ''; this._all = false;
      this._sig = {}; this._motion = new Map();
      this._views = []; this._req = null; this._trail = []; this._shown = null; this._settingsOpen = false;
      this.shadowRoot.innerHTML = `<style>${CSS}${PARTS_CSS}</style>
<div id="panel-view"><div class="toolbar" id="tb"></div><nav class="tabs" id="tabs" hidden></nav>
<div class="body"><div class="content" id="content"><div class="crumbs" id="crumbs" hidden></div><div id="banner"></div><div class="card" id="card"></div>
<div class="chips" id="chips"></div><div class="note" id="note"></div><div class="pop" id="pop" hidden></div></div>
<aside id="side" hidden><details id="setup-parts"></details><div id="assign"></div></aside></div>
<div class="dlg-wrap" id="dlg" hidden></div></div>
<div id="designer" hidden></div>`;
      this.$ = (id) => this.shadowRoot.getElementById(id);
      this._parts = new PartsList(this.$('setup-parts'), (id) => {
        this._revealPart = true;
        this._selectPart(id);
      });
      this.shadowRoot.addEventListener('click', (e) => this._onClick(e));
      this.shadowRoot.addEventListener('keydown', (e) => {
        if (this._designerSession) return;
        if (e.key === 'Escape' && this._settingsOpen) return this._closeSettings();
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const comp = e.composedPath().find((n) => n.classList && n.classList.contains('link'));
        if (!comp) return;
        e.preventDefault();
        const c = (this._drawing ? this._drawing.components : []).find((x) => x?.id === comp.dataset.cid);
        const link = this._linkOf(c);
        if (link) this._go(link, { via: true });
      });
      this.shadowRoot.addEventListener('change', (e) => this._transferChange(e.target));
      this.shadowRoot.addEventListener('input', (e) => {
        if (e.target.id === 'q') { this._q = e.target.value; this._renderPickList(); }
        if (e.target.id === 'all') { this._all = e.target.checked; this._renderPickList(); }
      });
    }

    set hass(h) { const first = !this._hass; this._hass = h; if (first && this.isConnected) this._connect(); this._schedule(); }
    get hass() { return this._hass; }
    set narrow(n) { this._narrow = n; this._sig = {}; this._schedule(); }
    set panel(p) { this._panel = p; this._schedule(); }
    /** HA passes the panel route: prefix "/heating", path "/<tab id>" (empty for the home tab). */
    set route(r) {
      this._route = r;
      const seg = String((r && r.path) || '').split('/').filter(Boolean)[0];
      let id = null;
      try { id = seg ? decodeURIComponent(seg) : null; } catch (e) { id = seg; }
      const st = typeof history !== 'undefined' ? history.state : null;
      if (st && Array.isArray(st.heatingPanelTrail)) this._trail = st.heatingPanelTrail.filter((v) => typeof v === 'string');
      else if (id !== this._req) this._trail = [];
      this._req = id;
      this._viewChanged();
    }
    get route() { return this._route; }

    async _connect() {
      const token = this._connectToken = {};
      try {
        const unsub = await this._hass.connection.subscribeMessage((c) => {
          if (this._connectToken === token) this._setCfg(c);
        }, { type: 'heating_panel/subscribe' });
        if (this._connectToken === token) this._unsub = unsub;
        else this._unsubscribe(unsub);
      } catch (e) {
        if (this._connectToken === token) this._setCfg({ title: 'Heating', errors: [`Cannot reach the heating_panel integration (${e && (e.message || e.code) || e}). Is it set up under Settings → Devices & services?`] });
      }
    }
    async _unsubscribe(unsub) {
      try { await unsub(); } catch { /* The connection may already be closed. */ }
    }
    disconnectedCallback() {
      this._designerSession?.detach(true);
      this._connectToken = null;
      if (this._unsub) this._unsubscribe(this._unsub);
      this._unsub = null;
      if (this._loop) cancelAnimationFrame(this._loop); this._loop = null;
      clearTimeout(this._meterTimer);
      this._openMeter = null;
    }
    connectedCallback() {
      if (this._hass) this._connect();
      if (this._motion.size) this._bindMotion();
    }

    _setCfg(cfg) {
      this._cfg = cfg || {};
      HC.setUnits(this._cfg.units || {});
      const L = this._cfg.layout;
      const v = L ? prepareLayout(L) : { fatal: true, errors: [], warnings: [], views: [] };
      this._layoutOk = !v.fatal;
      this._errors = [...(this._cfg.errors || []), ...v.errors];
      this._warnings = v.warnings;
      this._slots = this._layoutOk ? deriveSlots(L) : new Map();
      this._multi = isProject(L);
      this._home = this._layoutOk ? homeView(L) : null;
      this._views = (v.views || []).map((view) => {
        const pipes = view.pipes || [];
        const paths = HC.routeWithHops(pipes, { ...(view.drawing && view.drawing.pipeStyle) });
        let parts;
        return { id: view.id, title: view.title, icon: view.icon, drawingId: view.drawingId, drawing: view.drawing, ok: !view.fatal, pipes: pipes.map(({ p, i }, k) => ({ p, i, d: paths[k] })), openEnds: view.openEnds,
          getParts: () => parts ??= drawingParts(view.drawing, view, this._slots) };
      });
      if (this._pick && !this._slots.has(this._pick)) this._pick = null;
      const cur = this._cur;
      if (this._sel && !(cur && cur.ok && cur.drawing.components.some((c) => c?.id === this._sel))) this._sel = null;
      this._shown = cur ? cur.id : null;
      this._sig = {};
      this._openMeter = null;
      const pop = this.$('pop'); if (pop) pop.hidden = true;
      this.$('card').hidden = !(cur && cur.ok);
      this._renderSide();
      if (this._settingsOpen) this._renderDialog();
      this._schedule();
    }

    // ---- tabs and navigation ----
    /** The tab on screen: the one the address names, else the home tab. */
    get _cur() {
      return this._views.find((v) => v.id === this._req) || this._views.find((v) => v.id === this._home) || this._views[0] || null;
    }
    get _pipes() { const cur = this._cur; return cur ? cur.pipes : []; }
    get _drawing() { const cur = this._cur; return cur && cur.ok ? cur.drawing : null; }
    _view(id) { return this._views.find((v) => v.id === id) || null; }
    _viewTitle(id) { const v = this._view(id); return v ? v.title || v.id : id; }
    _own(id) { return this._multi && this._cur ? `${this._cur.drawingId}.${id}` : id; }
    /** The panel's address prefix from HA's route ("/heating"), or null outside HA's router. */
    get _prefix() { return this._route && typeof this._route.prefix === 'string' ? this._route.prefix : null; }
    get _settings() { return { tabs: true, gates: true, tiles: true, ...((this._cfg && this._cfg.settings) || {}) }; }
    /** The tab a click on this gate or tile opens, or null. */
    _linkOf(c) {
      if (!c || !LINK_TYPES.includes(c.type) || this._setup) return null;
      const target = isObj(c.props) ? c.props.tab : null;
      const cur = this._cur;
      if (!this._settings[c.type === 'gate' ? 'gates' : 'tiles'] || !this._view(target) || (cur && target === cur.id)) return null;
      return target;
    }
    /** Open a tab. via: arrived through a gate or tile (adds the current tab to the breadcrumb). */
    _go(id, { via = false } = {}) {
      const cur = this._cur;
      if (!this._view(id) || (cur && cur.id === id && !via)) return;
      // Each step is one history entry, so crumb k from the end is history.go(-k).
      const trail = via && cur ? [...this._trail, cur.id].slice(-8) : [];
      const prefix = this._prefix;
      if (prefix != null && typeof history !== 'undefined') {
        history.pushState({ heatingPanelTrail: trail }, '', `${prefix}/${encodeURIComponent(id)}`);
        window.dispatchEvent(new CustomEvent('location-changed', { detail: { replace: false } }));
      }
      this._req = id; this._trail = trail;
      this._viewChanged();
    }
    /** Back k steps along the breadcrumb (in HA: k entries back in the browser history). */
    _back(k = 1) {
      const target = this._trail[this._trail.length - k];
      if (target == null) return;
      // Update the trail here too in HA: its router does not set the route again when the
      // address stays the same (a crumb back to the tab already on screen).
      this._req = target; this._trail = this._trail.slice(0, -k);
      this._viewChanged();
      if (this._prefix != null && typeof history !== 'undefined') history.go(-k);
    }
    _viewChanged() {
      const cur = this._cur, id = cur ? cur.id : null;
      if (id !== this._shown) {
        this._shown = id;
        this._sel = null;
        const pop = this.$('pop'); if (pop) pop.hidden = true;
        this.$('card').hidden = !(cur && cur.ok);
        if (this._setup) this._renderSide();
      }
      this._sig = {};
      this._schedule();
    }
    async _setSetting(key, value) {
      const before = this._cfg.settings;
      this._cfg = { ...this._cfg, settings: { ...this._settings, [key]: value } };
      this._sig = {}; this._renderDialog(); this._schedule();
      try { await this._hass.callWS({ type: 'heating_panel/set_settings', [key]: value }); } catch (e) {
        this._cfg = { ...this._cfg, settings: before };
        this._sig = {}; this._renderDialog(); this._schedule();
        alertInPanel(this, `Could not save the setting: ${e.message || e.code || e}`);
      }
    }

    /** The designer is a module of its own (HA registers its URL with the panel), loaded when an admin opens it. */
    get _canDesign() { return this._isAdmin && !!(root.HPPanelDesigner || this._panel?.config?.designer_url); }

    async _openDesigner() {
      if (!this._canDesign || this._openingDesigner || this._designerSession) return;
      this._openingDesigner = true;
      this._renderToolbar();
      try {
        if (!root.HPPanelDesigner) await import(this._panel.config.designer_url);
        await root.HPPanelDesigner.open(this);
      } catch (err) {
        if (this.isConnected) alertInPanel(this, `Could not open the layout editor: ${err.message || err.code || err}`);
      } finally {
        this._openingDesigner = false;
        if (this.isConnected) this._renderToolbar();
      }
    }

    get _bindings() { return (this._cfg && this._cfg.bindings) || {}; }
    get _isAdmin() { return !!(this._hass && this._hass.user && this._hass.user.is_admin); }
    get _readOnly() { return !!(this._cfg && this._cfg.read_only); }

    _schedule() {
      if (this._raf) return;
      this._raf = requestAnimationFrame(() => { this._raf = null; this._render(); });
    }

    // ---- values ----
    _state(key) { const id = this._bindings[key]; return id && this._hass && this._hass.states[id]; }
    _val(key) {
      const st = this._state(key);
      if (!st || st.state === 'unavailable' || st.state === 'unknown') return null;
      const v = st.state;
      if (v === 'on') return true;
      if (v === 'off') return false;
      if (/^-?\d+(\.\d+)?$/.test(v)) {
        const n = parseFloat(v);
        return toInternal(n, st.attributes.unit_of_measurement);
      }
      return v;
    }
    _r(x) { return resolveBinding(x, (key) => this._val(key)); }
    /** Water props (keys) of raw bound in any volume or rate unit, as m³ and L/min in props. */
    _waterProps(raw, props, keys) {
      for (const key of keys) {
        const kind = waterKind(key);
        const value = resolveBinding(raw[key], (name) => {
          const st = this._state(name);
          return st ? waterValue(st.state, st.attributes.unit_of_measurement, kind) : null;
        });
        props[key] = waterValue(value, null, kind);
      }
      return props;
    }
    _meter(c, now) {
      const raw = c.props || {};
      const props = this._waterProps(raw, this._r(raw), ['reading', 'flow', 'today', 'month']);
      const live = (prop) => {
        const st = this._state(bindingSlot(raw[prop]));
        return st && st.state !== 'unavailable' && st.state !== 'unknown' ? st : null;
      };
      const times = [Date.parse(live('scan')?.state), ...['scan', 'error', 'reading']
        .flatMap((prop) => [live(prop)?.last_updated, live(prop)?.last_reported].map(Date.parse))].filter(Number.isFinite);
      return meterSample(props, times.length ? Math.max(...times) : null, now);
    }
    _fmtState(st) {
      if (!st) return '–';
      const u = st.attributes.unit_of_measurement;
      const n = parseFloat(st.state);
      if (isFinite(n) && /^(°C|°F|K)$/.test(u || '')) return HC.ftL(toInternal(n, u));
      if (isFinite(n) && /^(bar|mbar|hPa|kPa|Pa|psi)$/.test(u || '')) return `${HC.fpv(toInternal(n, u))} ${HC.UNITS.pressure}`;
      return `${st.state}${u ? ` ${u}` : ''}`;
    }
    _missingRequired() {
      return [...this._slots.values()].filter((s) => !s.optional && !this._hass?.states[this._bindings[s.key]]);
    }

    // ---- render ----
    _render() {
      if (!this._hass || !this._cfg) return;
      if (this._designerSession) {
        if (this._isAdmin) { this._designerSession.refreshParts(); return; }
        this._designerSession.detach();
      }
      this._renderToolbar();
      this._renderTabs();
      this._renderCrumbs();
      this._renderBanner();
      if (this._layoutOk && this._drawing) { this._renderSchematic(); this._renderChips(); } else { this.$('card').innerHTML = ''; this.$('chips').innerHTML = ''; this._sig.card = this._sig.chips = ''; }
      this._renderNote();
      if (this._setup && this._layoutOk) this._parts.update(this._cur?.getParts || noParts, this._hass.states, this._bindings, this._sel);
      const outline = this._revealPart && this.$('card').querySelector('.outline.sel');
      this._revealPart = false;
      if (outline) {
        // On narrow screens the setup sheet overlays the bottom of the viewport. A scroll margin
        // of its height centres the part above it, whether .content or the page itself scrolls.
        const side = this.$('side');
        if (getComputedStyle(side).position === 'fixed') outline.style.scrollMarginBottom = `${side.getBoundingClientRect().height}px`;
        outline.scrollIntoView({ block: 'center', inline: 'center' });
      }
    }

    _renderTabs() {
      const show = this._settings.tabs && this._views.length > 1;
      const cur = this._cur;
      const icons = typeof customElements !== 'undefined' && !!customElements.get('ha-icon');
      const sig = JSON.stringify([show, cur && cur.id, this._views.map((v) => [v.id, v.title, v.icon]), icons]);
      this._once('tabs', sig, () => {
        const el = this.$('tabs');
        el.hidden = !show;
        el.innerHTML = show ? this._views.map((v) => `<button class="tab ${cur && v.id === cur.id ? 'active' : ''}" data-view="${esc(v.id)}" role="tab" aria-selected="${cur && v.id === cur.id}">${icons && v.icon ? `<ha-icon icon="${esc(v.icon)}"></ha-icon>` : ''}${esc(v.title || v.id)}</button>`).join('') : '';
        const active = el.querySelector && el.querySelector('.tab.active');
        if (active && active.scrollIntoView) active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      });
    }

    /** Breadcrumb: the tabs passed through gates and tiles, or Home › tab when the tab bar is off. */
    _renderCrumbs() {
      const cur = this._cur;
      const trail = this._trail.filter((id) => this._view(id));
      const homeLink = !trail.length && !this._settings.tabs && cur && cur.id !== this._home && this._view(this._home);
      const show = this._views.length > 1 && (trail.length > 0 || !!homeLink);
      const sig = JSON.stringify([show, trail, cur && cur.id, homeLink, this._views.map((v) => v.title)]);
      this._once('crumbs', sig, () => {
        const el = this.$('crumbs');
        el.hidden = !show;
        if (!show) { el.innerHTML = ''; return; }
        const sep = '<span class="sep">›</span>';
        const crumbs = trail.length
          ? trail.map((id, k) => `<button class="crumb" data-back="${trail.length - k}">${esc(this._viewTitle(id))}</button>`)
          : [`<button class="crumb" data-view="${esc(this._home)}">${esc(this._viewTitle(this._home))}</button>`];
        el.innerHTML = `${trail.length ? `<button class="icon-btn" data-back="1" title="Back" aria-label="Back"><svg viewBox="0 0 24 24"><path d="${ICON.back}"/></svg></button>` : ''}${crumbs.join(sep)}${sep}<span class="here">${esc(cur.title || cur.id)}</span>`;
      });
    }

    _closeSettings() {
      if (this._transfer?.busy) return;
      this._settingsOpen = false;
      this._transfer = null;
      this._renderDialog();
    }

    /** Settings window (admin): navigation and portable backups. */
    _renderDialog(force = false) {
      const el = this.$('dlg');
      if (this._transfer && this._settingsOpen) {
        if (force) this._renderTransfer(el);
        return;
      }
      if (!this._settingsOpen) { el.hidden = true; el.innerHTML = ''; return; }
      const s = this._settings, n = this._views.length;
      const allOff = NAV_SETTINGS.every(([k]) => !s[k]);
      el.hidden = false;
      el.innerHTML = `<div class="dlg" role="dialog" aria-modal="true" aria-labelledby="dlg-t"><h2 id="dlg-t">Panel settings</h2>
${this._cfg.project ? `<div class="sub">Navigation between tabs. The project has ${n} tab${n === 1 ? '' : 's'}. Saved in <code>panel.json</code> for all users.</div>
${NAV_SETTINGS.map(([k, label, help]) => `<div class="row"><span class="txt"><b>${esc(label)}</b><small>${esc(help)}</small></span><button class="switch ${s[k] ? 'on' : ''}" role="switch" aria-checked="${!!s[k]}" aria-label="${esc(label)}" data-setting="${k}"></button></div>`).join('')}
${allOff && n > 1 ? '<div class="warn">With all three off, only the home view is reachable (and views opened by their address).</div>' : ''}`
    : `<div class="sub"><code>${esc(this._cfg.layout_file || 'layout.json')}</code> is one drawing, shown as one tab. Tabs, gates and tiles need a project: <code>panel.json</code> with one file per drawing in <code>drawings/</code>. In the designer, <b>+ Tab</b> turns the layout into a project; save it into the same folder and reload the layout. The panel then reads <code>panel.json</code> instead of the layout file.</div>`}
${this._ignoredNotice() ? `<div class="warn">${this._ignoredNotice()}</div>` : ''}
<div class="sub" style="margin-top:12px">Title, read-only mode and units: Settings → Devices &amp; services → Heating Panel → Configure.</div>
<div class="foot"><button class="pill" data-action="transfer">Export &amp; import</button><button class="pill primary" data-action="settings-close">Close</button></div></div>`;
    }

    _renderTransfer(el) {
      const t = this._transfer;
      const disabled = t.busy ? ' disabled' : '';
      const choices = (kind) => (t.catalog?.[kind] || []).map(({ id, title }) =>
        `<label><input type="checkbox" data-transfer-kind="${kind}" value="${esc(id)}"${t[kind].has(id) ? ' checked' : ''}${disabled}> ${esc(title || id)} (${esc(id)})</label>`).join('');
      const preview = t.preview;
      const warnings = (title, items) => (items?.length ? `<div class="warn"><b>${title}</b><ul>${items.map((item) => `<li>${esc(item)}</li>`).join('')}</ul></div>` : '');
      const rows = [];
      if (preview) {
        if (preview.tab_order?.length) rows.push(`<li><b>New tab order:</b> ${preview.tab_order.map(esc).join(', ')}</li>`);
        for (const [kind, label] of [['tabs', 'Tabs'], ['drawings', 'Drawings'], ['bindings', 'Links'], ['panel', 'Panel settings and metadata']]) {
          for (const [action, verb] of [['add', 'add'], ['overwrite', 'overwrite (conflicts)'], ['remove', 'remove']]) {
            const entries = preview[kind][action];
            if (!entries.length) continue;
            rows.push(`<li><b>${label} to ${verb}:</b> ${entries.map((item) => esc(kind === 'bindings'
              ? `${item.slot}: ${item.before || 'unassigned'} → ${item.after || 'unassigned'}` : item)).join('; ')}</li>`);
          }
        }
      }
      el.hidden = false;
      el.innerHTML = `<div class="dlg transfer" role="dialog" aria-modal="true" aria-labelledby="dlg-t"><h2 id="dlg-t">Export &amp; import</h2>
<fieldset><legend>Export</legend>
${t.catalog ? `<label>Project scope <select id="transfer-scope"${disabled}><option value="all">Whole project</option><option value="partial"${t.partial ? ' selected' : ''}>Selected tabs and drawings</option></select></label>
${t.partial ? `<div class="sub">Selecting a tab includes its drawing. Selecting a drawing includes all its tabs.</div><div class="choices"><b>Tabs</b>${choices('tabs')}<b>Drawings</b>${choices('drawings')}</div>` : ''}
<label><input type="checkbox" id="transfer-links"${t.links ? ' checked' : ''}${disabled}> Include entity links</label>
<button class="pill" data-action="export-project"${disabled}>Download project</button>
${warnings('Left out of the project download:', t.catalog.problems)}` : ''}
<button class="pill" data-action="export-bindings"${disabled}>Download links only</button></fieldset>
<fieldset><legend>Import</legend><label class="pill file"><input type="file" id="transfer-file" accept=".json,application/json"${disabled}> Choose JSON file</label>
<div class="sub">${t.file ? `Selected: ${esc(t.file.name)}` : 'Choose a project bundle or bindings.json.'}</div>
<label>Import mode <select id="transfer-mode"${disabled}><option value="merge">Add / merge</option><option value="replace"${t.mode === 'replace' ? ' selected' : ''}>Replace</option></select></label>
<div class="sub">${t.mode === 'merge' ? 'Keep items not in the file; overwrite conflicting tabs, drawings and links listed in the preview.' : 'Replace the project or links from the file. Check what will be removed before applying.'}</div>
<button class="pill" data-action="preview-import"${t.file && !t.busy ? '' : ' disabled'}>Preview import</button>
${preview ? `<div aria-live="polite"><h3>Import preview</h3>${rows.length ? `<ul>${rows.join('')}</ul>` : '<p>No tabs, drawings, settings or links will change.</p>'}
${warnings('Missing on this Home Assistant (links will be kept):', preview.missing_entities.map(({ slot, entity_id }) => `${slot} → ${entity_id}`))}
${warnings('Problems in the current project:', preview.problems)}
<button class="pill primary" data-action="apply-import"${disabled}>Apply ${t.mode === 'merge' ? 'merge' : 'replacement'}</button></div>` : ''}</fieldset>
${t.error ? `<p class="warn" role="alert">${esc(t.error)}</p>` : ''}${t.busy || t.message ? `<p role="status">${esc(t.busy ? 'Working…' : t.message)}</p>` : ''}
<div class="foot"><button class="pill primary" data-action="transfer-back"${disabled}>Back to settings</button></div></div>`;
    }

    _transferChange(input) {
      const t = this._transfer;
      if (!t || t.busy) return;
      const kind = input.dataset.transferKind;
      if (kind) t[kind][input.checked ? 'add' : 'delete'](input.value);
      if (input.id === 'transfer-links') t.links = input.checked;
      if (input.id === 'transfer-scope') {
        t.partial = input.value === 'partial';
        this._renderDialog(true);
        this.$('transfer-scope')?.focus();
      }
      if (input.id === 'transfer-mode' || input.id === 'transfer-file') {
        if (input.id === 'transfer-mode') t.mode = input.value;
        else this._preselectImportMode(t, t.file = input.files[0]);
        t.preview = null; t.error = ''; t.message = '';
        this._renderDialog(true);
        this.$(input.id)?.focus();
      }
    }

    async _preselectImportMode(t, file) {
      let bundle;
      try { bundle = JSON.parse(await file.text()); } catch { return; }
      const tabs = bundle?.format === 'heating_panel.project' ? bundle.panel?.tabs : null;
      if (this._transfer !== t || t.file !== file || t.busy || !Array.isArray(tabs) || tabs.length) return;
      t.mode = 'merge';
      this._renderDialog(true);
    }

    async _transferAction(action) {
      if (!this._isAdmin || this._transfer?.busy) return;
      const ws = (command, args = {}) => this._hass.callWS({ type: `heating_panel/${command}`, ...args });
      if (action === 'transfer-back') { this._transfer = null; return this._renderDialog(); }
      if (action === 'transfer') {
        const demo = this._cfg.project && this._cfg.layout?.demo === true;
        this._transfer = { tabs: new Set(), drawings: new Set(), mode: demo ? 'replace' : 'merge' };
      }
      const t = this._transfer;
      if (!t) return;
      t.busy = true; t.error = ''; t.message = '';
      this._renderDialog(true);
      try {
        if (action === 'transfer') t.catalog = await ws('transfer_catalog');
        if (action.startsWith('export-')) {
          const kind = action === 'export-project' ? 'project' : 'bindings';
          const args = { kind, include_bindings: kind === 'project' && !!t.links };
          if (kind === 'project' && t.partial) {
            args.tabs = [...t.tabs]; args.drawings = [...t.drawings];
          }
          const result = await ws('export', args);
          const url = URL.createObjectURL(new Blob([JSON.stringify(result, null, 2) + '\n'], { type: 'application/json' }));
          const link = document.createElement('a');
          link.href = url;
          link.download = kind === 'project' ? 'heating-panel-project.json' : 'bindings.json';
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
        if (action === 'preview-import' && t.file) {
          t.preview = null;
          t.bundle = JSON.parse(await t.file.text());
          t.preview = await ws('import', { bundle: t.bundle, mode: t.mode });
        }
        if (action === 'apply-import' && t.preview) {
          const { token } = t.preview;
          t.preview = null;
          await ws('import', { bundle: t.bundle, mode: t.mode, token });
          t.file = null;
          t.message = 'Import applied.';
          t.catalog = null; t.tabs.clear(); t.drawings.clear();
          t.catalog = await ws('transfer_catalog');
        }
      } catch (e) {
        t.error = e.message || e.code || String(e);
      } finally {
        t.busy = false;
        this._renderDialog(true);
        const next = action === 'preview-import' && t.preview ? 'apply-import' : action;
        this.$('dlg').querySelector(`button[data-action="${next}"]:not(:disabled)`)?.focus();
      }
    }

    /** Notice (HTML) when panel.json hides the layout file next to it, else ''. */
    _ignoredNotice() {
      const f = this._cfg && this._cfg.ignored_layout_file;
      if (!f) return '';
      return `<code>${esc(f)}</code> is not shown: <code>${esc(this._cfg.layout_file || 'panel.json')}</code> exists, and the panel reads that instead. To show the layout file, remove <code>panel.json</code> and reload the layout; to keep the project, go on editing it in the designer (<i>Open folder…</i>).`;
    }
    _once(part, sig, fn) { if (this._sig[part] === sig) return; this._sig[part] = sig; fn(); }

    _renderToolbar() {
      const L = this._cfg.layout || {}, H = L.header || {};
      const clock = H.clock ? this._r(H.clock) : null, auto = H.auto ? this._r(H.auto) : null;
      // The clock ticks on its own, so the buttons are not replaced (and clicks not lost) every minute.
      const showClock = clock != null && !this._setup;
      const sig = JSON.stringify([this._cfg.title, showClock, auto, this._setup, this._narrow, this._readOnly, this._isAdmin, this._canDesign, this._openingDesigner]);
      this._once('tb', sig, () => {
        this.$('tb').innerHTML = `
${this._narrow ? `<button class="icon-btn" data-action="menu" title="Menu"><svg viewBox="0 0 24 24"><path d="${ICON.menu}"/></svg></button>` : ''}
<div class="title">${esc(this._cfg.title || 'Heating')}${this._setup ? ' · Setup' : ''}</div>
${showClock ? '<span class="clock" id="clock"></span>' : ''}
${this._readOnly && !this._setup ? `<span class="ro" title="Read-only: the panel shows values but switches nothing"><svg viewBox="0 0 24 24"><path d="${ICON.lock}"/></svg>Read-only</span>` : ''}
${auto != null && !this._setup && !this._readOnly ? `<button class="pill ${auto ? 'on' : ''}" data-action="auto"><i></i>Auto</button>` : ''}
${this._canDesign ? `<button class="pill" data-action="edit-layout"${this._openingDesigner ? ' disabled' : ''}>${this._openingDesigner ? 'Opening…' : 'Edit layout'}</button>` : ''}
${this._isAdmin && !this._setup ? `<button class="icon-btn" data-action="settings" title="Panel settings" aria-label="Panel settings"><svg viewBox="0 0 24 24"><path d="${ICON.settings}"/></svg></button>` : ''}
${this._isAdmin ? (this._setup ? '<button class="pill primary" data-action="done">Done</button>'
    : `<button class="icon-btn" data-action="setup" title="Setup: assign entities"><svg viewBox="0 0 24 24"><path d="${ICON.setup}"/></svg></button>`) : ''}`;
      });
      const el = showClock && this.$('clock');
      if (el && el.textContent !== String(clock)) el.textContent = String(clock);
    }

    _renderBanner() {
      const missing = this._layoutOk ? this._missingRequired() : [];
      const cur = this._cur;
      const lost = this._req != null && this._layoutOk && !this._view(this._req) ? this._req : null;
      const ignored = this._setup ? this._ignoredNotice() : '';
      const sig = JSON.stringify([this._errors, this._warnings, missing.length, this._setup, lost, cur && cur.id, ignored]);
      this._once('banner', sig, () => {
        let h = '';
        if (ignored) h += `<div class="banner warn">${ignored}</div>`;
        if (lost) h += `<div class="banner warn">There is no tab "${esc(lost)}"; showing ${esc(cur ? cur.title || cur.id : 'the home tab')}.</div>`;
        if (this._errors.length) h += `<div class="banner err"><b>Layout problems</b> (fix <code>${esc(this._cfg.layout_file || 'layout.json')}</code>, then reload):<ul>${this._errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>${this._isAdmin ? '<button class="pill" data-action="reload">Reload layout</button>' : ''}</div>`;
        if (this._warnings.length) h += `<div class="banner warn"><b>Layout warnings</b> in <code>${esc(this._cfg.layout_file || 'layout.json')}</code>:<ul>${this._warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></div>`;
        if (missing.length && !this._setup) h += `<div class="banner warn">${missing.length} required input${missing.length > 1 ? 's are' : ' is'} not assigned yet. The affected parts are shown without values.${this._isAdmin ? ' <button class="pill" data-action="setup">Open setup</button>' : ''}</div>`;
        this.$('banner').innerHTML = h;
      });
    }

    /**
     * Unit of a gate or tile value. A value bound directly to a slot is in internal units, so
     * its unit (given, else its entity's) becomes °C, bar or W where the panel converts it.
     */
    _valueUnit(raw, unit) {
      if (typeof raw !== 'string' || raw[0] !== '$') return unit;
      if (unit == null) { const st = this._state(raw.slice(1)); unit = st && st.attributes.unit_of_measurement; }
      return unit ? internalUnit(String(unit)) : undefined;
    }
    /** Props of a component as drawn: bindings resolved; gates and tiles get their target title, link state and units. */
    _props(c, refs = HC.pipeRefs(this._drawing.pipes)) {
      const p = resolveProps(c, (key) => this._val(key));
      let percentage = false;
      const position = (raw) => resolveBinding(raw, (key) => {
        const id = this._bindings[key], st = this._state(key);
        percentage ||= hasPositionPercent(id, st);
        return valveEntityPosition(id, st);
      });
      if (HC.isPositionValve(c.type)) {
        p.position = position(c.props?.position);
        p.positionMissing = percentage && HC.valvePosition(p.position) === null;
      }
      if (['valve2', 'watersource'].includes(c.type) && c.props?.open !== undefined) p.open = position(c.props.open);
      p.connected = [...(refs.get(c.id) || [])];
      if (c.type === 'consumer') { const raw = isObj(c.props) ? c.props : {}; this._waterProps(raw, p, ['flow', 'today', 'month'].filter((k) => raw[k] !== undefined)); }
      if (!LINK_TYPES.includes(c.type)) return p;
      const raw = isObj(c.props) ? c.props : {};
      p.target = this._view(raw.tab) ? this._viewTitle(raw.tab) : '';
      p.link = !!this._linkOf(c);
      if (c.type === 'gate') {
        p.unit = this._valueUnit(raw.value, p.unit);
        if (raw.waterRole === 'sink') this._waterProps(raw, p, ['flow']);
      }
      if (c.type === 'tile' && Array.isArray(p.rows)) {
        p.rows = p.rows.map((row, k) => (isObj(row) && Array.isArray(raw.rows) && isObj(raw.rows[k]) ? { ...row, unit: this._valueUnit(raw.rows[k].value, row.unit) } : row));
      }
      return p;
    }

    _renderSchematic() {
      const L = this._drawing;
      const now = Date.now();
      let next = Infinity;
      const refs = HC.pipeRefs(L.pipes);
      const comps = L.components.filter(isObj).map((c) => {
        if (c.type !== 'meter') return { c, p: this._props(c, refs) };
        const { props, deadline } = this._meter(c, now);
        if (deadline > now) next = Math.min(next, deadline);
        const { timestamp, error, scan, ...p } = props;
        return { c, p };
      });
      clearTimeout(this._meterTimer);
      if (this.isConnected && next < Infinity) this._meterTimer = setTimeout(() => this._schedule(), Math.min(next - now, 2147483647));
      if (this._openMeter && !this.$('pop').hidden) this._renderMeterRows(this._openMeter);
      const feeds = consumerFeeds(comps);
      const valves = new Map(comps.filter(({ c }) => HC.isPositionValve(c.type)).map(({ c, p }) => [c.id, p]));
      const flow = automaticFlow(L, this._pipes, comps, (key) => Object.hasOwn(this._bindings, key));
      const { states, valveColors, media, livePorts } = pipeStates(this._pipes, valves, (v) => this._r(v), feeds, flow);
      for (const [id, color] of valveColors) valves.get(id).color ??= color;
      const openEnds = this._cur?.openEnds;
      for (const { c, p } of comps) drawProps(c, p, { media, livePorts, openEnds, flow });
      const pipes = this._pipes.map((pipe, index) => ({ ...pipe, ...states[index] }));
      const status = this._setup ? this._compStatus() : null;
      const sig = JSON.stringify([this._shown, comps.map((x) => x.p), pipes.map((x) => [x.t == null ? null : Math.round(x.t * 2), x.on, x.direction, Math.round(x.sp * 20), Math.round((x.pv == null ? 1 : x.pv) * 20)]), status, this._sel]);
      this._once('card', sig, () => {
        const pipeSvg = pipes.map(({ p, i, d, color, on, sp, pv, direction }) => p.kind === 'wire'
          ? `<g data-cid="pipe${i}">${HC.wire(d, { on, speed: sp, pv })}</g>`
          : `<g data-cid="pipe${i}" class="pipe ${on ? 'live' : 'idle'}">${HC.pipePath(d, { color, flow: on ? direction : 0, speed: sp })}</g>`).join('');
        const outlineFor = (c, x, y, w, h, st) => this._setup && isNum(x) && isNum(y) && (this._sel === c.id || st)
          ? `<rect class="outline ${this._sel === c.id ? 'sel' : st}" x="${x - 6}" y="${y - 6}" width="${w + 12}" height="${h + 12}" rx="10"/>` : '';
        const housings = comps.filter(({ c }) => c.type === 'housing').map(({ c, p }) => {
          try {
            const art = HC.housing(p), [, w, h] = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(art) || [];
            return `<g pointer-events="none">${HC.place(art, c.x, c.y)}${w ? outlineFor(c, c.x, c.y, +w, +h) : ''}</g>`;
          } catch (e) { return ''; }
        }).join('');
        const junctionSvg = comps.filter(({ c }) => c.type === 'junction' && isNum(c.x) && isNum(c.y))
          .map(({ c, p }) => `<g pointer-events="none">${HC.place(HC.junction({ open: p.open }), c.x, c.y)}${outlineFor(c, c.x - 4, c.y - 4, 8, 8)}</g>`).join('');
        const compSvg = comps.filter(({ c }) => !['housing', 'junction'].includes(c.type)).map(({ c, p }) => {
          let art, w = 80, h = 40;
          try {
            if (!TYPES.includes(c.type)) throw new Error('type');
            const m = HC[c.type](p);
            const scale = HC.symbolScale(c);
            const vb = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(m); w = vb[1] * scale; h = vb[2] * scale;
            art = HC.portJoins(c, refs.get(c.id)) + HC.place(m, c.x, c.y, scale) + HC.partLabelSvg(c, p, w, h);
          } catch (e) {
            art = `<g transform="translate(${+c.x || 0} ${+c.y || 0})"><rect width="80" height="40" rx="6" fill="#3a1f22" stroke="#ff4d4f"/><text x="40" y="25" text-anchor="middle" fill="#ff8a8a" font-size="12">${esc(c.id)}?</text></g>`;
          }
          const outline = outlineFor(c, c.x, c.y, w, h, status?.[c.id]);
          if (passive(c)) return `<g pointer-events="none" data-cid="${esc(c.id)}">${art}${outline}</g>`;
          const link = this._linkOf(c);
          const label = link ? ` role="link" tabindex="0" aria-label="${esc(`Open ${this._viewTitle(link)}`)}"` : '';
          return `<g class="comp${link ? ' link' : ''}" data-cid="${esc(c.id)}"${label}>${art}${outline}</g>`;
        }).join('');
        this.$('card').innerHTML = `<svg viewBox="0 0 ${L.width} ${L.height}" xmlns="http://www.w3.org/2000/svg">${housings}${pipeSvg}${junctionSvg}${compSvg}</svg>`;
        this._bindMotion();
        this._syncAnimations();
      });
    }
    _compStatus() {
      const st = Object.create(null);
      for (const c of this._drawing.components) {
        if (!isObj(c) || ['housing', 'junction'].includes(c.type) || passive(c)) continue;
        const mine = [...this._slots.values()].filter((s) => s.owners.has(this._own(c.id)));
        st[c.id] = mine.some((s) => !s.optional && !this._hass.states[this._bindings[s.key]]) ? 'missing' : 'ok';
      }
      return st;
    }

    _renderChips() {
      const D = this._drawing;
      const chips = (Array.isArray(D.chips) ? D.chips : []).filter(Array.isArray).map(([k, label]) => [k, label, this._val(k), this._state(k)]);
      const sig = JSON.stringify(chips.map((c) => [c[0], c[1], c[2]]));
      this._once('chips', sig, () => {
        this.$('chips').innerHTML = chips.map(([k, label, v, st]) => {
          const shown = typeof v === 'boolean' ? (v ? 'on' : 'off') : v == null ? '–'
            : st && st.attributes.unit_of_measurement === 'W' && v >= 1000 ? `${(v / 1000).toFixed(1)} kW` : this._fmtState(st);
          return `<button class="chip ${v === true ? 'on' : ''}" data-slot="${esc(k)}"><span class="dot"></span>${esc(label)} <b>${esc(shown)}</b></button>`;
        }).join('');
      });
    }
    _renderNote() {
      const auto = this._cfg.layout && this._cfg.layout.header && this._cfg.layout.header.auto ? this._r(this._cfg.layout.header.auto) : null;
      const txt = this._setup ? 'Click a component to assign its inputs. Values update live.'
        : this._readOnly ? 'Read-only mode: click a component to see its values.'
          : auto ? 'Auto mode drives the actuators. Clicking a component opens its entity.' : '';
      this._once('note', txt, () => { this.$('note').textContent = txt; });
    }

    // ---- setup side panel ----
    _selectPart(id) {
      this._sel = id; this._pick = null; this._schedule(); this._renderSide();
    }
    _renderSide() {
      const side = this.$('side');
      if (!this._setup || !this._layoutOk) { side.hidden = true; return; }
      side.hidden = false;
      this.$('setup-parts').hidden = !!this._pick;
      const assign = this.$('assign');
      const slots = [...this._slots.values()];
      const req = slots.filter((s) => !s.optional);
      const done = req.filter((s) => this._hass && this._hass.states[this._bindings[s.key]]).length;
      const head = `<div class="side-head"><h3>Assign entities</h3><div class="sub">${done} of ${req.length} required inputs assigned · ${slots.length - req.length} optional</div><div class="bar"><i style="width:${req.length ? (100 * done / req.length).toFixed(0) : 100}%"></i></div></div>`;
      const row = (s) => {
        const id = this._bindings[s.key], st = id && this._hass && this._hass.states[id];
        const cls = st ? '' : s.optional ? 'opt' : 'missing';
        return `<button class="slot ${cls}" data-pick="${esc(s.key)}"><span class="st"></span><span class="txt"><div class="name">${esc(s.label)}${s.optional ? ' <small style="opacity:.5">optional</small>' : ''}</div>
<div class="ent">${id ? esc(st ? `${st.attributes.friendly_name || id} · ${id}` : `${id} (not found)`) : `Not assigned · ${esc(KINDS[s.kind].label)}`}</div></span><span class="val">${st ? esc(this._fmtState(st)) : ''}</span></button>`;
      };
      let body;
      if (this._pick) {
        const s = this._slots.get(this._pick);
        body = `<div class="side-head"><button class="linkbtn" data-action="back">‹ Back</button><h3>${esc(s.label)}</h3><div class="sub">${esc(this._usedBy(s))} · showing: ${esc(KINDS[s.kind].label)}</div></div>
<input class="search" id="q" placeholder="Search entities" value="${esc(this._q)}" autocomplete="off">
<label class="chk"><input type="checkbox" id="all" ${this._all ? 'checked' : ''}> Show all entities</label>
<div class="side-body" id="plist"></div>
<div class="side-foot">${this._bindings[s.key] ? `<button class="pill" data-clear="${esc(s.key)}">Remove assignment</button>` : ''}</div>`;
        assign.innerHTML = body;
        this._renderPickList();
        const q = this.$('q'); if (q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
        return;
      }
      if (this._sel) {
        const c = (this._drawing ? this._drawing.components : []).find((x) => x?.id === this._sel);
        const mine = slots.filter((s) => s.owners.has(this._own(this._sel)));
        body = `${head}<div class="side-body"><button class="linkbtn" data-action="all">‹ All inputs</button>
<div class="sec">${esc(c ? `${c.id} · ${c.type}` : this._sel)}</div>${mine.length ? mine.map(row).join('') : '<div class="empty">This component has no inputs.</div>'}</div>`;
      } else {
        const missing = slots.filter((s) => !s.optional && !(this._hass && this._hass.states[this._bindings[s.key]]));
        const rest = slots.filter((s) => !missing.includes(s));
        const orphans = Object.keys(this._bindings).filter((k) => !this._slots.has(k));
        body = `${head}<div class="side-body">
${missing.length ? `<div class="sec">Missing</div>${missing.map(row).join('')}` : ''}
<div class="sec">Inputs</div>${rest.map(row).join('')}
${orphans.length ? `<div class="sec">Not used by the layout</div>${orphans.map((k) => `<div class="slot opt"><span class="st"></span><span class="txt"><div class="name">${esc(k)}</div><div class="ent">${esc(this._bindings[k])}</div></span><button class="linkbtn" data-clear="${esc(k)}">Remove</button></div>`).join('')}` : ''}
</div>`;
      }
      assign.innerHTML = `${body}<div class="side-foot"><button class="pill" data-action="reload">Reload layout file</button><button class="pill primary" data-action="done">Done</button></div>`;
    }
    _renderPickList() {
      const list = this.$('plist'); if (!list) return;
      const s = this._slots.get(this._pick), test = KINDS[s.kind].test, q = this._q.trim().toLowerCase();
      const cur = this._bindings[s.key];
      const items = Object.entries(this._hass.states)
        .filter(([id, st]) => (this._all || test(id, st)) && (!q || id.toLowerCase().includes(q) || String(st.attributes.friendly_name || '').toLowerCase().includes(q)))
        .sort((a, b) => (a[0] === cur ? -1 : b[0] === cur ? 1 : a[0].localeCompare(b[0]))).slice(0, 80);
      list.innerHTML = items.length ? items.map(([id, st]) => `<button class="slot ${id === cur ? '' : 'opt'}" data-choose="${esc(id)}"><span class="st"></span><span class="txt"><div class="name">${esc(st.attributes.friendly_name || id)}</div><div class="ent">${esc(id)}</div></span><span class="val">${esc(this._fmtState(st))}</span></button>`).join('')
        : `<div class="empty">No matching ${esc(KINDS[s.kind].label)}. Tick "Show all entities" to choose any entity.</div>`;
    }

    _usedBy(s) {
      // Owners are component ids, "pipe <i>", "chips" or "header"; in a project prefixed "<drawing id>.".
      const groups = new Map();
      for (const o of s.owners) {
        if (o === 'chips' || o === 'header') continue;
        const dot = this._multi ? o.indexOf('.') : -1;
        const view = dot > 0 ? o.slice(0, dot) : '', name = dot > 0 ? o.slice(dot + 1) : o;
        if (!groups.has(view)) groups.set(view, { comps: [], pipes: 0 });
        const g = groups.get(view);
        if (/^pipe \d+$/.test(name)) g.pipes++; else g.comps.push(name);
      }
      const part = ({ comps, pipes }) => `${comps.join(', ') || 'no component'}${pipes ? ` and ${pipes} pipe${pipes > 1 ? 's' : ''}` : ''}`;
      if (!groups.size) return 'Used by no component';
      if (!this._multi) return `Used by ${part(groups.get(''))}`;
      const title = (id) => { const d = drawingsOf(this._cfg.layout)[id]; return (isObj(d) && d.title) || id; };
      return `Used by ${[...groups].map(([id, g]) => `${title(id)}: ${part(g)}`).join('; ')}`;
    }

    async _setBinding(slot, entityId) {
      try { await this._hass.callWS({ type: 'heating_panel/set_binding', slot, entity_id: entityId }); } catch (e) { alertInPanel(this, `Could not save: ${e.message || e.code || e}`); }
    }

    // ---- popover (read-only info) ----
    _showPop(compId, ev) {
      const pop = this.$('pop'), content = this.$('content');
      const slots = [...this._slots.values()].filter((s) => s.owners.has(this._own(compId)) || s.key === compId);
      const c = (this._drawing ? this._drawing.components : []).find((x) => x?.id === compId);
      const shown = c && HC.LABEL_TYPES.includes(c.type) && isObj(c.props) ? this._r(c.props.label) : null;
      const own = shown != null && typeof shown !== 'object' && String(shown).trim();
      const title = c ? (c.label || own || c.id.replace(/_/g, ' ').replace(/^./, (x) => x.toUpperCase())) : (this._slots.get(compId) || {}).label || compId;
      if (c?.type === 'meter') {
        pop.innerHTML = `<h4>${esc(title)}</h4><div class="meter-rows"></div><div class="meter-history"></div>`;
        const open = this._openMeter = { component: c, rows: pop.querySelector('.meter-rows') };
        this._renderMeterRows(open);
        this._loadMeterHistory(open, pop.querySelector('.meter-history'));
      } else {
        pop.innerHTML = `<h4>${esc(title)}</h4>${slots.map((s) => `<div class="row"><span>${esc(s.label)}</span><b>${esc(this._fmtState(this._state(s.key)))}</b></div>`).join('') || '<div class="row"><span>No inputs</span></div>'}`;
      }
      const r = content.getBoundingClientRect();
      pop.hidden = false;
      const x = Math.min(ev.clientX - r.left + content.scrollLeft + 12, content.scrollWidth - pop.offsetWidth - 8);
      pop.style.left = `${Math.max(8, x)}px`; pop.style.top = `${ev.clientY - r.top + content.scrollTop + 12}px`;
    }

    _meterZone() { return this._hass?.config?.time_zone || undefined; }
    _renderMeterRows(open) {
      const { props: p } = this._meter(open.component, Date.now());
      const time = p.timestamp == null ? '–' : new Intl.DateTimeFormat(this._hass.language || 'en', {
        timeZone: this._meterZone(), dateStyle: 'short', timeStyle: 'medium',
      }).format(p.timestamp);
      const volume = (v) => isNum(v) ? `${HC.meterTotal(v)} m³` : '–';
      const rows = [['Total reading', volume(p.reading)], ['Sample time', time],
        ['Current flow', isNum(p.flow) ? `${p.flow.toFixed(1)} L/min` : '–'],
        ['Today', volume(p.today)], ['Month', volume(p.month)]];
      if (p.quality !== 'ok') rows.push(['Status', { stale: 'Stale', error: 'Read error', unavailable: 'Unavailable' }[p.quality]]);
      if (meterError(p.error) && typeof p.error === 'string') rows.push(['Reader', p.error]);
      const html = rows.map(([label, value]) => `<div class="row"><span>${label}</span><b>${esc(value)}</b></div>`).join('');
      if (open.html !== html) { open.html = html; open.rows.innerHTML = html; }
    }
    async _loadMeterHistory(open, target) {
      const reading = open.component.props?.reading, id = this._bindings[bindingSlot(reading)];
      // Recorder statistics are in the source register's units, not arbitrary layout mappings.
      const unit = this._state(bindingSlot(reading))?.attributes.unit_of_measurement;
      if (!id || !unit || waterValue(0, unit, 'waterVolume') === null ||
          (typeof reading === 'object' && Object.keys(reading).some((k) => k !== '$'))) return;
      const now = Date.now();
      try {
        const data = await this._hass.callWS({ type: 'recorder/statistics_during_period', statistic_ids: [id],
          start_time: new Date(now - 8 * 86400000).toISOString(), end_time: new Date(now).toISOString(),
          period: 'day', types: ['change'], units: { volume: 'm³' } });
        if (this._openMeter !== open) return;
        const days = meterDays(data?.[id], now, this._meterZone());
        if (!days.length) return;
        const max = Math.max(...days.map((d) => d.value ?? 0)) || 1;
        const bars = days.map(({ date, value, partial }, i) => {
          const h = value === null ? 0 : Math.max(1, 44 * value / max);
          const info = `${date}${partial ? ' (partial)' : ''}: ${value === null ? 'No data' : `${HC.meterTotal(value)} m³`}`;
          return `<g><title>${esc(info)}</title>${value === null ? `<path d="M${i * 30 + 6} 49h18" stroke="#657181" stroke-dasharray="2 2"/>`
            : `<rect x="${i * 30 + 6}" y="${50 - h}" width="18" height="${h}" rx="2" fill="${HC.WATER}" opacity="${partial ? .55 : 1}"/>`}
<text x="${i * 30 + 15}" y="62" text-anchor="middle" fill="#c2ccd8" font-size="9">${esc(date.split(' ')[1]?.replace(',', '') || date)}</text></g>`;
        }).join('');
        target.innerHTML = `<div class="water-history"><b>Last 7 days</b><svg viewBox="0 0 210 65" role="img" aria-label="Daily water consumption in cubic metres">${bars}</svg><small>Today is partial · dashed = no data</small></div>`;
      } catch { /* Recorder may be disabled or unavailable for this entity. */ }
    }

    // ---- events ----
    _onClick(e) {
      if (this._designerSession) return;
      const path = e.composedPath();
      const pick = (attr) => path.find((n) => n.dataset && n.dataset[attr] !== undefined);
      const pop = this.$('pop');
      if (!path.includes(pop)) { pop.hidden = true; this._openMeter = null; }
      const a = pick('action');
      if (a) {
        const act = a.dataset.action;
        if (act === 'menu') return this._fire('hass-toggle-menu', {});
        if (act === 'auto') return this._hass.callService('switch', 'toggle', { entity_id: this._bindings.auto });
        if (act === 'edit-layout') return this._openDesigner();
        if (act === 'setup') { this._setup = true; this._sel = null; this._pick = null; this._sig = {}; this._renderSide(); return this._schedule(); }
        if (act === 'done') { this._setup = false; this._sel = null; this._pick = null; this._sig = {}; this._renderSide(); return this._schedule(); }
        if (act === 'reload') return this._hass.callWS({ type: 'heating_panel/reload' }).catch((err) => alertInPanel(this, err.message || err));
        if (act === 'back') { this._pick = null; return this._renderSide(); }
        if (act === 'all') { this._sel = null; this._sig.card = ''; this._schedule(); return this._renderSide(); }
        if (act === 'settings') { this._settingsOpen = true; return this._renderDialog(); }
        if (act === 'settings-close') return this._closeSettings();
        if (['transfer', 'transfer-back', 'export-project', 'export-bindings', 'preview-import', 'apply-import'].includes(act)) return this._transferAction(act);
      }
      const dlg = this.$('dlg');
      if (this._settingsOpen && path[0] === dlg) return this._closeSettings();
      const sw = pick('setting'); if (sw) return this._setSetting(sw.dataset.setting, !this._settings[sw.dataset.setting]);
      const tab = pick('view'); if (tab) return this._go(tab.dataset.view);
      const back = pick('back'); if (back) return this._back(+back.dataset.back || 1);
      const pk = pick('pick'); if (pk) { this._pick = pk.dataset.pick; this._q = ''; this._all = false; return this._renderSide(); }
      const ch = pick('choose'); if (ch) { const slot = this._pick; this._pick = null; return this._setBinding(slot, ch.dataset.choose); }
      const cl = pick('clear'); if (cl) { this._pick = null; return this._setBinding(cl.dataset.clear, null); }
      const chip = pick('slot');
      if (chip) {
        const key = chip.dataset.slot;
        if (this._setup) { this._pick = key; this._q = ''; return this._renderSide(); }
        if (this._readOnly || !this._bindings[key]) return this._showPop(key, e);
        return this._fire('hass-more-info', { entityId: this._bindings[key] });
      }
      const comp = path.find((n) => n.classList && n.classList.contains('comp'));
      if (comp) {
        const cid = comp.dataset.cid;
        if (this._setup) return this._selectPart(cid);
        const c = (this._drawing ? this._drawing.components : []).find((x) => x?.id === cid);
        const link = this._linkOf(c);
        if (link) return this._go(link, { via: true });
        const ent = c && c.more && this._bindings[c.more];
        if (c?.type === 'meter' || this._readOnly || !ent) return this._showPop(cid, e);
        return this._fire('hass-more-info', { entityId: ent });
      }
    }
    _fire(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true })); }

    // ---- motion engine ----
    // Variable-speed motion (impellers, fans, flow dots) is integrated in JS:
    // phase += rate * dt, with the rate easing toward its target. Each moving part
    // has a stable key (component id + kind + index), so its phase survives
    // re-renders and speed changes; pumps spin up and coast down smoothly.
    _bindMotion() {
      for (const st of this._motion.values()) { st.el = null; st.target = 0; }
      this.shadowRoot.querySelectorAll('[data-cid]').forEach((w) => {
        const n = { rot: 0, flow: 0 };
        w.querySelectorAll('.hc-rot, .hc-flow').forEach((el) => {
          const rot = el.classList.contains('hc-rot');
          const kind = rot ? 'rot' : 'flow';
          const key = `${w.dataset.cid}:${kind}:${n[kind]++}`;
          const d = parseFloat(el.style.getPropertyValue('--d')) || 0;
          let target = 0;
          if (rot) {
            if (el.classList.contains('hc-spin') && d) target = 360 / d;
            el.classList.remove('hc-spin');
          } else {
            target = d ? 12 / d : 0;
            if (el.classList.contains('hc-rev')) target = -target;
            el.classList.remove('hc-flow', 'hc-rev');
            el.classList.add('hc-flow-js');
          }
          let st = this._motion.get(key);
          if (!st) { st = { phase: Math.random() * (rot ? 360 : 12), rate: rot ? 0 : target }; this._motion.set(key, st); }
          Object.assign(st, { el, rot, target });
          this._applyMotion(st);
        });
      });
      for (const [k, st] of this._motion) if (!st.el && Math.abs(st.rate) < 0.5) this._motion.delete(k);
      if (!this._loop && this.isConnected) {
        let last = performance.now();
        const frame = (t) => {
          const dt = Math.min(0.1, (t - last) / 1000); last = t;
          for (const st of this._motion.values()) {
            const tau = st.rot ? 0.7 : 0.25; // spin-up / coast-down time constant (s)
            st.rate += (st.target - st.rate) * Math.min(1, dt / tau);
            st.phase += st.rate * dt;
            if (st.el) this._applyMotion(st);
          }
          this._loop = this.isConnected ? requestAnimationFrame(frame) : null;
        };
        this._loop = requestAnimationFrame(frame);
      }
    }
    _applyMotion(st) {
      if (st.rot) st.el.style.transform = `rotate(${(st.phase % 360).toFixed(2)}deg)`;
      else st.el.style.strokeDashoffset = (-(st.phase % 12)).toFixed(2);
    }
    // constant-speed decorative animations (flames, pulses, heat waves): phase = global clock
    _syncAnimations() {
      const now = performance.now() / 1000;
      this.shadowRoot.querySelectorAll('.hc-flick, .hc-pulse, .hc-rise, .hc-sweep').forEach((el) => {
        const d = parseFloat(getComputedStyle(el).animationDuration);
        if (!d) return;
        const own = parseFloat(el.style.animationDelay) || 0;
        el.style.animationDelay = `${(own - (now % d)).toFixed(3)}s`;
      });
    }
  }

  function alertInPanel(panel, msg) {
    const b = panel.$('banner');
    b.insertAdjacentHTML('afterbegin', `<div class="banner err">${esc(msg)}</div>`);
    panel._sig.banner = 'x';
  }

  if (!customElements.get('heating-panel')) customElements.define('heating-panel', HeatingPanel);
  root.HeatingPanelLib = {
    validateLayout, prepareLayout, prepareDrawing, layoutProblems, layoutViews, homeView, ownerKey, deriveSlots, resolveBinding, resolveProps, staticProp,
    drawingParts, partSlotIssue, filterParts, PartsList, PARTS_CSS,
    isProject, drawingsOf, waterValue, pipeOn, pipeStates, automaticFlow, explainPipe, drawProps, consumerFeeds, meterSample, meterDays, KINDS, TYPES, LINK_TYPES, TAB_ID, MAIN_TAB, PROJECT_KEYS,
  };
})(typeof window !== 'undefined' ? window : globalThis);
