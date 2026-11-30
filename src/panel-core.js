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
  const TYPES = ['pump', 'valve3', 'mixer', 'valve2', 'tank', 'collector', 'radiator', 'boiler', 'heatpump', 'pv', 'badge', 'vessel', 'gauge', 'hx', 'regulator', 'housing', 'tap', 'junction', 'watersource', 'checkvalve', 'meter'];
  const isPoint = (p) => Array.isArray(p) && isNum(p[0]) && isNum(p[1]);

  function validateLayout(L) {
    const { fatal, errors, warnings } = prepareLayout(L);
    return { fatal, errors, warnings };
  }

  function prepareLayout(L) {
    const errors = [], warnings = [];
    if (!L || typeof L !== 'object' || Array.isArray(L)) return { fatal: true, errors: ['Layout must be a JSON object.'], warnings };
    if (L.version !== 1) errors.push(`"version": expected 1, found ${JSON.stringify(L.version)}.`);
    if (!(L.width > 0) || !(L.height > 0)) errors.push('"width" and "height" must be positive numbers.');
    if (!Array.isArray(L.components)) return { fatal: true, errors: errors.concat('"components" is missing or not a list.'), warnings };
    const checkPipeSizes = (obj, keys, report) => {
      for (const key of keys) if (Object.hasOwn(obj, key) && (!isNum(obj[key]) || obj[key] < 0)) report(`"${key}" must be a non-negative number.`);
    };
    if ('pipeStyle' in L) {
      const style = L.pipeStyle;
      if (!style || typeof style !== 'object' || Array.isArray(style)) errors.push('"pipeStyle" must be an object.');
      else checkPipeSizes(style, ['cornerRadius', 'hopRadius', 'bridgeMerge'], (message) => errors.push(`pipeStyle: ${message}`));
    }
    const components = new Map();
    L.components.forEach((c, i) => {
      const at = `components[${i}]${c && c.id ? ` "${c.id}"` : ''}`;
      if (!c || typeof c !== 'object' || Array.isArray(c)) return errors.push(`${at}: not an object.`);
      if (!c.id) errors.push(`${at}: missing "id".`);
      else if (String(c.id).includes('.')) errors.push(`${at}: "id" must not contain "."; port references such as "pump.out" split at the first dot.`);
      else if (components.has(c.id)) errors.push(`${at}: duplicate id.`);
      else components.set(c.id, c);
      if (!TYPES.includes(c.type)) errors.push(`${at}: unknown type "${c.type}". Known: ${TYPES.join(', ')}.`);
      if (!isNum(c.x) || !isNum(c.y)) errors.push(`${at}: "x" and "y" must be numbers.`);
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
    const pipes = [];
    (Array.isArray(L.pipes) ? L.pipes : []).forEach((p, i) => {
      const problem = (message) => errors.push(`pipes[${i}]: ${message}`);
      if (!p || typeof p !== 'object' || Array.isArray(p)) return problem('not an object.');
      if (p.kind && !['pipe', 'wire', 'water'].includes(p.kind)) return problem(`unknown kind "${p.kind}".`);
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
    for (const { i, pts } of pipes) if (!pts) errors.push(`pipes[${i}]: cannot route between the specified ports and waypoints.`);
    for (const { c, name, count } of ends.values()) {
      if (c.type === 'junction') { if (count < 2) errors.push(`junction "${c.id}": open end; connect at least two pipe ends.`); }
      else if (!count) warnings.push(`port "${c.id}.${name}": open end; no pipe is connected.`);
    }
    return { fatal: false, errors, warnings, pipes: pipes.filter(({ pts }) => pts).map(({ p, i, pts }) => ({ p, i, pts })) };
  }

  // Component ids contain no dot, so a reference splits at the first one ("tank.coil1.in").
  function resolveEndpoint(components, ref) {
    const dot = typeof ref === 'string' ? ref.indexOf('.') : -1;
    const component = dot > 0 ? components.get(ref.slice(0, dot)) : null;
    return component ? HC.resolvePort(component, ref.slice(dot + 1)) : null;
  }

  const samePoint = (a, b) => a[0] === b[0] && a[1] === b[1];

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

  // ---------------------------------------------------------------- units
  // Internally everything is °C, bar and W; HC.setUnits() decides what is displayed.
  function toInternal(n, unit) {
    switch (unit) {
      case '°F': return (n - 32) * 5 / 9;
      case 'K': return n - 273.15;
      case 'kW': return n * 1000;
      case 'mbar': case 'hPa': return n / 1000;
      case 'kPa': return n / 100;
      case 'Pa': return n / 100000;
      case 'psi': return n / 14.5038;
      default: return n;
    }
  }

  // Water quantities use m³ and L/min. A bare number already uses the internal unit.
  function waterValue(n, unit, kind) {
    if (typeof n === 'string' && n.trim()) n = Number(n);
    if (!isNum(n) || n < 0) return null;
    if (!unit) return n;
    if (typeof unit !== 'string') return null;
    const [volume, period, extra] = unit.trim().replace('³', '3').split('/');
    const litres = { L: 1, l: 1, m3: 1000, gal: 3.785411784, 'US gal': 3.785411784, 'imp gal': 4.54609 };
    if (!Object.hasOwn(litres, volume) || extra !== undefined) return null;
    if (kind === 'waterVolume') return period === undefined ? n * (litres[volume] / 1000) : null;
    const minutes = { s: 1 / 60, min: 1, h: 60 };
    const rate = Object.hasOwn(minutes, period) ? n * (litres[volume] / minutes[period]) : null;
    return isNum(rate) ? rate : null;
  }
  const waterKind = (prop) => prop === 'flow' ? 'waterRate' : 'waterVolume';
  const bindingSlot = (v) => typeof v === 'string' && v.startsWith('$') ? v.slice(1) : v?.$;
  const meterError = (v) => v === true || (typeof v === 'number' && v !== 0) ||
    (typeof v === 'string' && !/^(?:|0|false|ok|no error|none|idle|off|success)$/i.test(v.trim()));

  function meterSample(props, prev, timestamp, now = Date.now()) {
    const numeric = isNum(props.reading) && props.reading >= 0;
    const reportedError = meterError(props.error);
    // Clearing the status alone must not promote the same rejected register update.
    const rejectedAt = timestamp != null && numeric && reportedError && props.reading !== prev?.sample?.reading
      ? timestamp : prev?.rejectedAt;
    const error = reportedError || (timestamp != null && timestamp === rejectedAt);
    const good = numeric && !error;
    const sample = good ? { reading: props.reading, timestamp, today: props.today, month: props.month } : prev?.sample;
    const freshness = isNum(props.freshness) && props.freshness >= 0 ? props.freshness : 900;
    const deadline = sample?.timestamp != null && freshness > 0 ? sample.timestamp + freshness * 1000 : null;
    const quality = deadline != null && now >= deadline ? 'stale' : error ? 'error' : good ? 'ok' : 'unavailable';
    return { sample, rejectedAt: good ? undefined : rejectedAt, deadline, props: { ...props, quality,
      reading: quality === 'unavailable' ? null : sample?.reading,
      timestamp: quality === 'unavailable' ? null : sample?.timestamp,
      flow: quality === 'ok' ? props.flow : null,
      today: error ? sample?.today : props.today, month: error ? sample?.month : props.month } };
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
  };
  const OPTIONAL_PROPS = new Set(['speed', 'speedP', 'speedS', 'sun', 'cop', 'clock', 'auto', 'chip']);
  const KINDS = {
    temperature: { label: 'temperature sensor', test: (id, st) => /^(sensor|number|input_number)\./.test(id) && (st.attributes.device_class === 'temperature' || /°|^K$/.test(st.attributes.unit_of_measurement || '')) },
    binary: { label: 'on/off entity', test: (id) => /^(switch|binary_sensor|input_boolean|fan|light)\./.test(id) },
    percent: { label: 'percentage', test: (id, st) => /^(sensor|number|input_number)\./.test(id) && st.attributes.unit_of_measurement === '%' },
    pressure: { label: 'pressure sensor', test: (id, st) => /^(sensor|number|input_number)\./.test(id) && (st.attributes.device_class === 'pressure' || /^(bar|mbar|hPa|kPa|Pa|psi)$/.test(st.attributes.unit_of_measurement || '')) },
    power: { label: 'power sensor', test: (id, st) => /^sensor\./.test(id) && (st.attributes.device_class === 'power' || /W$/.test(st.attributes.unit_of_measurement || '')) },
    number: { label: 'numeric entity', test: (id, st) => /^(sensor|number|input_number)\./.test(id) && isFinite(parseFloat(st.state)) },
    state: { label: 'state entity (select, switch, …)', test: (id) => /^(select|input_select|sensor|switch|binary_sensor|input_boolean)\./.test(id) },
    waterVolume: { label: 'water volume sensor', test: (_id, st) => !!st.attributes.unit_of_measurement && waterValue(0, st.attributes.unit_of_measurement, 'waterVolume') !== null },
    waterRate: { label: 'water flow sensor', test: (_id, st) => waterValue(0, st.attributes.unit_of_measurement, 'waterRate') !== null && !!st.attributes.unit_of_measurement },
    any: { label: 'entity', test: () => true },
  };

  const TYPE_PROP_KIND = {
    tap: { flow: 'number', t: 'temperature' },
    watersource: { p: 'pressure', t: 'temperature', level: 'number', fill: 'percent', pumpOn: 'binary' },
    meter: { reading: 'waterVolume', flow: 'waterRate', today: 'waterVolume', month: 'waterVolume', error: 'any' },
  };

  function deriveSlots(L) {
    const slots = new Map();
    const add = (key, kind, owner, optional) => {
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
    for (const c of L.components || []) for (const [k, v] of Object.entries(c?.props || {})) {
      const special = (TYPE_PROP_KIND[c.type] || {})[k];
      const optional = c.type === 'watersource' || (c.type === 'meter' && k !== 'reading') || OPTIONAL_PROPS.has(k);
      walk(v, k, c.id, optional, special);
    }
    for (const c of L.components || []) if (c?.more && !slots.has(c.more)) add(c.more, 'any', c.id, true);
    (Array.isArray(L.pipes) ? L.pipes : []).forEach((p, i) => {
      if (!p) return;
      if (p.kind !== 'water') walk(p.t, 't', `pipe ${i}`, false);
      walk(p.active, 'active', `pipe ${i}`, false);
      walk(p.speed, 'speed', `pipe ${i}`, true); walk(p.pv, 'pv', `pipe ${i}`, true);
    });
    for (const [k, v] of Object.entries(L.header || {})) walk(v, k, 'header', true);
    for (const [k] of L.chips || []) add(k, 'any', 'chips', true);
    for (const [k, o] of Object.entries(L.slots || {})) { const s = slots.get(k); if (s) Object.assign(s, o); }
    return slots;
  }

  // ---------------------------------------------------------------- styles
  const ICON = {
    menu: 'M3,6H21V8H3V6M3,11H21V13H3V11M3,16H21V18H3V16Z',
    setup: 'M22.7,19L13.6,9.9C14.5,7.6 14,4.9 12.1,3C10.1,1 7.1,0.6 4.7,1.7L9,6L6,9L1.6,4.7C0.4,7.1 0.9,10.1 2.9,12.1C4.8,14 7.5,14.5 9.8,13.6L18.9,22.7C19.3,23.1 19.9,23.1 20.3,22.7L22.6,20.4C23.1,20 23.1,19.3 22.7,19Z',
    lock: 'M12,17A2,2 0 0,0 14,15C14,13.89 13.1,13 12,13A2,2 0 0,0 10,15A2,2 0 0,0 12,17M18,8A2,2 0 0,1 20,10V20A2,2 0 0,1 18,22H6A2,2 0 0,1 4,20V10C4,8.89 4.9,8 6,8H7V6A5,5 0 0,1 12,1A5,5 0 0,1 17,6V8H18M12,3A3,3 0 0,0 9,6V8H15V6A3,3 0 0,0 12,3Z',
  };
  const CSS = `
:host{display:block;height:100%;background:var(--primary-background-color,#111418);color:var(--primary-text-color,#e6ebf1);
 font-family:var(--paper-font-body1_-_font-family,Roboto,'Segoe UI',Helvetica,Arial,sans-serif);--hp-accent:var(--primary-color,#03a9f4)}
*{box-sizing:border-box}
.toolbar{height:56px;display:flex;align-items:center;gap:8px;padding:0 12px 0 16px;background:var(--app-header-background-color,#1c1f24);
 color:var(--app-header-text-color,#fff);border-bottom:1px solid var(--divider-color,rgba(255,255,255,.08))}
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
.body{display:flex;height:calc(100% - 56px)}
.content{flex:1;padding:16px;overflow:auto;position:relative}
.card{background:#151b23;border-radius:var(--ha-card-border-radius,12px);border:1px solid rgba(255,255,255,.07);padding:8px;max-width:1400px;margin:0 auto;overflow-x:auto}
.card>svg{display:block;width:100%;height:auto;min-width:760px}
.hc-flow-js{animation:none}
.comp{cursor:pointer} .comp:hover{filter:drop-shadow(0 0 6px rgba(255,255,255,.35))}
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
aside[hidden]{display:none}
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
 aside{position:fixed;left:0;right:0;bottom:0;width:auto;max-height:62%;border-left:0;border-top:1px solid rgba(255,255,255,.15);border-radius:16px 16px 0 0;z-index:10;box-shadow:0 -10px 30px rgba(0,0,0,.5)}
}`;

  // ---------------------------------------------------------------- panel
  class HeatingPanel extends HTMLElement {
    constructor() {
      super();
      this.attachShadow({ mode: 'open' });
      this._setup = false; this._sel = null; this._pick = null; this._q = ''; this._all = false;
      this._sig = {}; this._motion = new Map(); this._meterSamples = new Map();
      this.shadowRoot.innerHTML = `<style>${CSS}</style>
<div class="toolbar" id="tb"></div>
<div class="body"><div class="content" id="content"><div id="banner"></div><div class="card" id="card"></div>
<div class="chips" id="chips"></div><div class="note" id="note"></div><div class="pop" id="pop" hidden></div></div>
<aside id="side" hidden></aside></div>`;
      this.$ = (id) => this.shadowRoot.getElementById(id);
      this.shadowRoot.addEventListener('click', (e) => this._onClick(e));
      this.shadowRoot.addEventListener('input', (e) => {
        if (e.target.id === 'q') { this._q = e.target.value; this._renderPickList(); }
        if (e.target.id === 'all') { this._all = e.target.checked; this._renderPickList(); }
      });
    }

    set hass(h) { const first = !this._hass; this._hass = h; if (first && this.isConnected) this._connect(); this._schedule(); }
    get hass() { return this._hass; }
    set narrow(n) { this._narrow = n; this._sig = {}; this._schedule(); }
    set panel(p) { this._panel = p; }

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
      const v = L ? prepareLayout(L) : { fatal: true, errors: [], warnings: [] };
      this._layoutOk = !v.fatal;
      this._errors = [...(this._cfg.errors || []), ...v.errors];
      this._warnings = v.warnings;
      this._slots = this._layoutOk ? deriveSlots(L) : new Map();
      if (this._pick && !this._slots.has(this._pick)) this._pick = null;
      if (this._sel && (!this._layoutOk || !L.components.some((c) => c?.id === this._sel))) this._sel = null;
      const paths = HC.routeWithHops(v.pipes || [], { ...L?.pipeStyle });
      this._pipes = (v.pipes || []).map(({ p, i }, k) => ({ p, i, d: paths[k] }));
      const meters = new Set((this._layoutOk ? L.components : []).filter((c) => c?.type === 'meter').map((c) => c.id));
      for (const id of this._meterSamples.keys()) if (!meters.has(id)) this._meterSamples.delete(id);
      this._sig = {};
      this._openMeter = null;
      const pop = this.$('pop'); if (pop) pop.hidden = true;
      this.$('card').hidden = !this._layoutOk;
      this._renderSide();
      this._schedule();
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
    _meter(c, now) {
      const raw = c.props || {}, slot = bindingSlot(raw.reading);
      const props = this._r(raw);
      for (const key of ['reading', 'flow', 'today', 'month']) {
        const kind = waterKind(key);
        const value = resolveBinding(raw[key], (name) => {
          const st = this._state(name);
          return st ? waterValue(st.state, st.attributes.unit_of_measurement, kind) : null;
        });
        props[key] = waterValue(value, null, kind);
      }
      const time = Date.parse(this._state(slot)?.last_updated);
      const key = JSON.stringify([raw.reading, raw.today, raw.month, raw.error,
        ...['reading', 'today', 'month', 'error'].map((prop) => this._bindings[bindingSlot(raw[prop])])]);
      const prev = this._meterSamples.get(c.id);
      const result = meterSample(props, key === prev?.key ? prev : null, Number.isFinite(time) ? time : null, now);
      this._meterSamples.set(c.id, { key, sample: result.sample, rejectedAt: result.rejectedAt });
      return result;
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
      this._renderToolbar();
      this._renderBanner();
      if (this._layoutOk) { this._renderSchematic(); this._renderChips(); } else { this.$('card').innerHTML = ''; this.$('chips').innerHTML = ''; }
      this._renderNote();
    }
    _once(part, sig, fn) { if (this._sig[part] === sig) return; this._sig[part] = sig; fn(); }

    _renderToolbar() {
      const L = this._cfg.layout || {}, H = L.header || {};
      const clock = H.clock ? this._r(H.clock) : null, auto = H.auto ? this._r(H.auto) : null;
      const sig = JSON.stringify([this._cfg.title, clock, auto, this._setup, this._narrow, this._readOnly, this._isAdmin]);
      this._once('tb', sig, () => {
        this.$('tb').innerHTML = `
${this._narrow ? `<button class="icon-btn" data-action="menu" title="Menu"><svg viewBox="0 0 24 24"><path d="${ICON.menu}"/></svg></button>` : ''}
<div class="title">${esc(this._cfg.title || 'Heating')}${this._setup ? ' · Setup' : ''}</div>
${clock != null && !this._setup ? `<span class="clock">${esc(clock)}</span>` : ''}
${this._readOnly && !this._setup ? `<span class="ro" title="Read-only: the panel shows values but switches nothing"><svg viewBox="0 0 24 24"><path d="${ICON.lock}"/></svg>Read-only</span>` : ''}
${auto != null && !this._setup && !this._readOnly ? `<button class="pill ${auto ? 'on' : ''}" data-action="auto"><i></i>Auto</button>` : ''}
${this._isAdmin ? (this._setup ? '<button class="pill primary" data-action="done">Done</button>'
    : `<button class="icon-btn" data-action="setup" title="Setup: assign entities"><svg viewBox="0 0 24 24"><path d="${ICON.setup}"/></svg></button>`) : ''}`;
      });
    }

    _renderBanner() {
      const missing = this._layoutOk ? this._missingRequired() : [];
      const sig = JSON.stringify([this._errors, this._warnings, missing.length, this._setup]);
      this._once('banner', sig, () => {
        let h = '';
        if (this._errors.length) h += `<div class="banner err"><b>Layout problems</b> (fix <code>${esc(this._cfg.layout_file || 'layout.json')}</code>, then reload):<ul>${this._errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>${this._isAdmin ? '<button class="pill" data-action="reload">Reload layout</button>' : ''}</div>`;
        if (this._warnings.length) h += `<div class="banner warn"><b>Layout warnings</b> in <code>${esc(this._cfg.layout_file || 'layout.json')}</code>:<ul>${this._warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></div>`;
        if (missing.length && !this._setup) h += `<div class="banner warn">${missing.length} required input${missing.length > 1 ? 's are' : ' is'} not assigned yet. The affected parts are shown without values.${this._isAdmin ? ' <button class="pill" data-action="setup">Open setup</button>' : ''}</div>`;
        this.$('banner').innerHTML = h;
      });
    }

    _renderSchematic() {
      const L = this._cfg.layout;
      const now = Date.now();
      let next = Infinity;
      const comps = L.components.filter((c) => c && typeof c === 'object' && !Array.isArray(c)).map((c) => {
        if (c.type !== 'meter') return { c, p: this._r(c.props || {}) };
        const { props, deadline } = this._meter(c, now);
        if (deadline > now) next = Math.min(next, deadline);
        const { timestamp, error, ...p } = props;
        return { c, p };
      });
      clearTimeout(this._meterTimer);
      if (this.isConnected && next < Infinity) this._meterTimer = setTimeout(() => this._schedule(), Math.min(next - now, 2147483647));
      if (this._openMeter && !this.$('pop').hidden) this._renderMeterRows(this._openMeter);
      const pipes = this._pipes.map((x) => ({ ...x, t: x.p.kind === 'water' || x.p.t === undefined ? null : this._r(x.p.t), on: !!this._r(x.p.active), sp: x.p.speed === undefined ? 0.8 : this._r(x.p.speed), pv: x.p.pv === undefined ? 1 : this._r(x.p.pv) }));
      const status = this._setup ? this._compStatus() : null;
      const sig = JSON.stringify([comps.map((x) => x.p), pipes.map((x) => [x.t == null ? null : Math.round(x.t * 2), x.on, Math.round((x.sp || 0) * 20), Math.round((x.pv == null ? 1 : x.pv) * 20)]), status, this._sel]);
      this._once('card', sig, () => {
        const pipeSvg = pipes.map(({ p, i, d, t, on, sp, pv }) => p.kind === 'wire'
          ? `<g data-cid="pipe${i}">${HC.wire(d, { on, speed: sp || 0.8, pv })}</g>`
          : `<g data-cid="pipe${i}" class="pipe ${on ? 'live' : 'idle'}">${HC.pipePath(d, { color: p.kind === 'water' ? HC.WATER : HC.tempColor(t), flow: on ? 1 : 0, speed: sp || 0.8 })}</g>`).join('');
        const housings = comps.filter(({ c }) => c.type === 'housing').map(({ c, p }) => {
          try { return `<g pointer-events="none">${HC.place(HC.housing(p), c.x, c.y)}</g>`; } catch (e) { return ''; }
        }).join('');
        const junctionSvg = comps.filter(({ c }) => c.type === 'junction' && isNum(c.x) && isNum(c.y))
          .map(({ c }) => `<g pointer-events="none">${HC.place(HC.junction(), c.x, c.y)}</g>`).join('');
        const compSvg = comps.filter(({ c }) => !['housing', 'junction'].includes(c.type)).map(({ c, p }) => {
          let art, w = 80, h = 40;
          try {
            if (!TYPES.includes(c.type)) throw new Error('type');
            const m = HC[c.type](p);
            const vb = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(m); w = +vb[1]; h = +vb[2];
            art = HC.place(m, c.x, c.y);
          } catch (e) {
            art = `<g transform="translate(${+c.x || 0} ${+c.y || 0})"><rect width="80" height="40" rx="6" fill="#3a1f22" stroke="#ff4d4f"/><text x="40" y="25" text-anchor="middle" fill="#ff8a8a" font-size="12">${esc(c.id)}?</text></g>`;
          }
          const st = status && status[c.id];
          const outline = st ? `<rect class="outline ${this._sel === c.id ? 'sel' : st}" x="${c.x - 6}" y="${c.y - 6}" width="${w + 12}" height="${h + 12}" rx="10"/>` : '';
          return `<g class="comp" data-cid="${esc(c.id)}">${art}${outline}</g>`;
        }).join('');
        this.$('card').innerHTML = `<svg viewBox="0 0 ${L.width} ${L.height}" xmlns="http://www.w3.org/2000/svg">${housings}${pipeSvg}${junctionSvg}${compSvg}</svg>`;
        this._bindMotion();
        this._syncAnimations();
      });
    }
    _compStatus() {
      const st = {};
      for (const c of this._cfg.layout.components) {
        if (!c || ['housing', 'junction'].includes(c.type)) continue;
        const mine = [...this._slots.values()].filter((s) => s.owners.has(c.id));
        st[c.id] = mine.some((s) => !s.optional && !this._hass.states[this._bindings[s.key]]) ? 'missing' : 'ok';
      }
      return st;
    }

    _renderChips() {
      const chips = (this._cfg.layout.chips || []).map(([k, label]) => [k, label, this._val(k), this._state(k)]);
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
    _renderSide() {
      const side = this.$('side');
      if (!this._setup || !this._layoutOk) { side.hidden = true; return; }
      side.hidden = false;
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
        side.innerHTML = body;
        this._renderPickList();
        const q = this.$('q'); if (q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
        return;
      }
      if (this._sel) {
        const c = this._cfg.layout.components.find((x) => x?.id === this._sel);
        const mine = slots.filter((s) => s.owners.has(this._sel));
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
      side.innerHTML = `${body}<div class="side-foot"><button class="pill" data-action="reload">Reload layout file</button><button class="pill primary" data-action="done">Done</button></div>`;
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
      const own = [...s.owners];
      const comps = own.filter((o) => !/^pipe \d+$/.test(o) && o !== 'chips' && o !== 'header');
      const pipes = own.length - comps.length - own.filter((o) => o === 'chips' || o === 'header').length;
      return `Used by ${comps.join(', ') || 'no component'}${pipes ? ` and ${pipes} pipe${pipes > 1 ? 's' : ''}` : ''}`;
    }

    async _setBinding(slot, entityId) {
      try { await this._hass.callWS({ type: 'heating_panel/set_binding', slot, entity_id: entityId }); } catch (e) { alertInPanel(this, `Could not save: ${e.message || e.code || e}`); }
    }

    // ---- popover (read-only info) ----
    _showPop(compId, ev) {
      const pop = this.$('pop'), content = this.$('content');
      const slots = [...this._slots.values()].filter((s) => s.owners.has(compId) || s.key === compId);
      const c = this._cfg.layout.components.find((x) => x?.id === compId);
      const title = c ? (c.label || c.id.replace(/_/g, ' ').replace(/^./, (x) => x.toUpperCase())) : (this._slots.get(compId) || {}).label || compId;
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
      const rows = [['Total reading', volume(p.reading)], ['Last good sample', time],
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
      const path = e.composedPath();
      const pick = (attr) => path.find((n) => n.dataset && n.dataset[attr] !== undefined);
      const pop = this.$('pop');
      if (!path.includes(pop)) { pop.hidden = true; this._openMeter = null; }
      const a = pick('action');
      if (a) {
        const act = a.dataset.action;
        if (act === 'menu') return this._fire('hass-toggle-menu', {});
        if (act === 'auto') return this._hass.callService('switch', 'toggle', { entity_id: this._bindings.auto });
        if (act === 'setup') { this._setup = true; this._sel = null; this._pick = null; this._sig = {}; this._renderSide(); return this._schedule(); }
        if (act === 'done') { this._setup = false; this._sel = null; this._pick = null; this._sig = {}; this._renderSide(); return this._schedule(); }
        if (act === 'reload') return this._hass.callWS({ type: 'heating_panel/reload' }).catch((err) => alertInPanel(this, err.message || err));
        if (act === 'back') { this._pick = null; return this._renderSide(); }
        if (act === 'all') { this._sel = null; this._sig.card = ''; this._schedule(); return this._renderSide(); }
      }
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
        if (this._setup) { this._sel = cid; this._pick = null; this._sig.card = ''; this._schedule(); return this._renderSide(); }
        const c = this._cfg.layout.components.find((x) => x?.id === cid);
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
  root.HeatingPanelLib = { validateLayout, prepareLayout, deriveSlots, resolveBinding, waterValue, meterSample, meterDays, KINDS, TYPES };
})(typeof window !== 'undefined' ? window : globalThis);
