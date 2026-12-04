/* Layout designer — editing model. No DOM: the designer page and the Node tests share it.
 *
 * The model edits a layout object in the same format the panel reads (components, pipes
 * with from/to ports, junctions, housings). It keeps unknown keys untouched, so an import
 * followed by an export returns the same layout. Every edit is one undo step; drags are
 * gestures that become one undo step when they end.
 */
(function (root) {
  const HC = root.HC, Lib = root.HeatingPanelLib;
  const isNum = (v) => typeof v === 'number' && isFinite(v);
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const toJson = (v) => `${JSON.stringify(v, null, 2)}\n`;
  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const samePoint = (a, b) => a[0] === b[0] && a[1] === b[1];
  const HISTORY = 200;
  // Bends a split adds are kept as [x, y, 'auto'] inside the editor (never exported): they
  // hold the route only until an end of their pipe moves.
  const AUTO = 'auto';
  const isAuto = (q) => Array.isArray(q) && q[2] === AUTO;
  const hasAuto = (p) => isObj(p) && Array.isArray(p.via) && p.via.some(isAuto);
  function dropAuto(p) {
    p.via = p.via.filter((q) => !isAuto(q));
    if (!p.via.length) delete p.via;
  }
  const shifted = (q, dx, dy) => (Array.isArray(q) ? [q[0] + dx, q[1] + dy, ...q.slice(2)] : q);
  /** Axes (0 = x, 1 = y) across a port's direction; an undirected junction uses both. */
  const acrossAxes = (dir) => (dir === 'up' || dir === 'down' ? [0] : dir === 'left' || dir === 'right' ? [1] : [0, 1]);

  const blankLayout = () => ({ version: 1, flow: 'automatic', width: 1200, height: 800, components: [], pipes: [] });

  // ------------------------------------------------------------------ component catalogue
  const TITLES = {
    pump: 'Pump', valve3: '3-way valve', mixer: 'Mixing valve', valve2: 'Zone valve', tank: 'Storage tank (buffer / DHW)',
    hx: 'Plate heat exchanger', collector: 'Solar collector', radiator: 'Radiator / heating circuit', boiler: 'Boiler (oil/gas)',
    'boiler:pellet': 'Pellet boiler', 'boiler:wood gasification': 'Wood gasification boiler',
    heatpump: 'Heat pump', pv: 'PV panel', regulator: 'PV heater controller', vessel: 'Expansion vessel',
    gauge: 'Pressure gauge', tap: 'Tap', badge: 'Temperature badge', junction: 'Junction (tee)', housing: 'Housing', text: 'Text',
    watersource: 'Water source', 'watersource:mains': 'House connection', 'watersource:well': 'Well', 'watersource:cistern': 'Cistern',
    valve: 'Valve', 'valve:ball': 'Ball valve', 'valve:globe': 'Globe valve',
    'valve:diaphragm': 'Diaphragm valve', 'valve:control': 'Control valve', anglevalve: 'Angle valve',
    checkvalve: 'Check valve', meter: 'Water meter', filter: 'Water filter',
    pressurereducer: 'Pressure reducer', drain: 'Drain / sewer',
    consumer: 'Water consumer', 'consumer:toilet': 'Toilet', 'consumer:dishwasher': 'Dishwasher', 'consumer:washer': 'Washing machine',
    'consumer:shower': 'Shower', 'consumer:bathtub': 'Bathtub', 'consumer:basin': 'Washbasin / sink', 'consumer:garden': 'Garden tap',
    gate: 'Gate (pipe to another tab)', tile: 'Tile (tab summary)',
  };
  const SUBTITLES = {
    'boiler:pellet': 'Pelletkessel', 'boiler:wood gasification': 'Holzvergaser',
    'valve:ball': 'Kugelhahn', 'valve:globe': 'Durchgangsventil · Kegelventil',
    'valve:diaphragm': 'Membranventil', 'valve:control': 'Regelventil',
    anglevalve: 'Eckventil', checkvalve: 'Rückschlagventil',
  };
  /**
   * Palette sections: energy supplies (sources, storage, heat transfer, heat consumers),
   * water (sources, treatment, metering, consumers), piping (junction, pumps, valves,
   * gauges) and misc (housing, text, badges, tab links). The check valve is in water and piping.
   */
  const PALETTE_GROUPS = [
    { id: 'energy', title: 'Energy supplies', types: ['boiler', 'boiler:pellet', 'boiler:wood gasification', 'heatpump', 'collector', 'pv', 'regulator', 'tank', 'vessel', 'hx', 'radiator', 'tap'] },
    { id: 'water', title: 'Water', types: ['watersource:mains', 'watersource:well', 'watersource:cistern', 'filter', 'pressurereducer', 'meter', 'checkvalve', 'drain',
      'consumer:toilet', 'consumer:dishwasher', 'consumer:washer', 'consumer:shower', 'consumer:bathtub', 'consumer:basin', 'consumer:garden'] },
    { id: 'piping', title: 'Piping', types: ['junction', 'pump', 'valve3', 'mixer', 'valve2', ...HC.VALVE_TYPES.map((type) => `valve:${type}`),
      'anglevalve', 'checkvalve', 'gauge'] },
    { id: 'misc', title: 'Misc', types: ['housing', 'text', 'badge', 'gate', 'tile'] },
  ];
  const PALETTE = [...new Set(PALETTE_GROUPS.flatMap((g) => g.types))];
  // Extra words the palette search finds a part by.
  const KEYWORDS = {
    boiler: 'burner furnace', 'boiler:pellet': 'pellets heater pelletsheizung pelletheizung',
    'boiler:wood gasification': 'wood log furnace holzvergaserkessel scheitholzkessel stückholzkessel holzheizung',
    heatpump: 'hp', collector: 'solar thermal', pv: 'photovoltaic solar', regulator: 'heating rod',
    tank: 'boiler cylinder hot water', vessel: 'expansion pressure', pump: 'circulator', valve3: 'diverter diverting',
    mixer: 'mixer', valve2: 'shut-off', hx: 'fresh water station', radiator: 'floor', tap: 'hot water dhw',
    badge: 'sensor', gauge: 'manometer', junction: 'tee branch', housing: 'frame group', text: 'label note caption title comment annotation',
    'watersource:mains': 'municipal utility netz mains', 'watersource:well': 'borehole groundwater brunnen',
    'watersource:cistern': 'rainwater tank zisterne', checkvalve: 'non-return backflow one-way rueckschlagventil ruckschlagventil', meter: 'consumption volume register odometer camera',
    filter: 'strainer backwash wasserfilter rückspülfilter',
    pressurereducer: 'pressure reducing valve druckminderer druckreduzierventil',
    drain: 'wastewater abfluss kanal abwasser',
    'consumer:toilet': 'wc toilette loo flush consumer', 'consumer:dishwasher': 'geschirrspüler spülmaschine appliance consumer',
    'consumer:washer': 'waschmaschine laundry appliance consumer', 'consumer:shower': 'dusche bathroom consumer',
    'consumer:bathtub': 'badewanne bath bathroom consumer', 'consumer:basin': 'waschbecken spüle sink washbasin bathroom kitchen consumer',
    'consumer:garden': 'gartenwasserhahn außenhahn outside outdoor hose bib consumer',
    gate: 'link off-page connector view', tile: 'card overview summary link view',
  };

  /** Palette sections with the parts that match every word of the query (title, type, keywords or section). */
  function filterPalette(query) {
    const words = String(query == null ? '' : query).toLowerCase().split(/\s+/).filter(Boolean);
    return PALETTE_GROUPS.map((g) => ({
      ...g,
      types: g.types.filter((t) => {
        const text = `${t} ${TITLES[t]} ${SUBTITLES[t] || ''} ${KEYWORDS[t] || ''} ${g.title}`.toLowerCase();
        return words.every((w) => text.includes(w));
      }),
    })).filter((g) => g.types.length);
  }

  /**
   * Options of an enum field: [{ value, label, selected }]. The default (def; the first of
   * opts when not given) comes first as "<def> (default)" with value '' (= prop absent), and
   * is not repeated; def may also name a state outside opts, e.g. 'none'. def null: no
   * default option, every option is a value. A stored value outside opts stays selectable.
   * labels: optional display names by option value.
   */
  function enumOptions(opts, value, def = opts[0], labels = {}) {
    const out = [], name = (o) => (labels && Object.hasOwn(labels, o) ? labels[o] : o);
    const isDef = def != null && (value === undefined || value === '' || value === def);
    if (def != null) out.push({ value: '', label: `${name(def)} (default)`, selected: isDef });
    for (const o of opts) if (o !== def) out.push({ value: o, label: name(o), selected: !isDef && o === value });
    if (!isDef && value !== undefined && value !== '' && !opts.includes(value)) out.push({ value: String(value), label: String(value), selected: true });
    return out;
  }

  /** Props for a new component. The main inputs get slots named after the id. */
  function defaultProps(type, id, variant) {
    const s = (suffix = '') => `$${id}${suffix}`;
    switch (type) {
      case 'pump': return { on: s(), dir: 'right' };
      case 'valve3': return { path: s() };
      case 'valve2': return { open: s() };
      case 'valve': {
        const type = HC.VALVE_TYPES.includes(variant) ? variant : 'ball';
        return { type, actuator: type === 'control' ? 'motor' : 'manual', position: s() };
      }
      case 'anglevalve': return { actuator: 'manual', position: s() };
      case 'mixer': return { pos: { $: id, scale: 0.01 } };
      case 'tank': return { w: 150, h: 300, label: 'Tank', sensors: { top: s('_top'), bottom: s('_bottom') } };
      case 'hx': return { label: 'Heat exchanger', primary: s('_primary'), secondary: s('_secondary') };
      case 'collector': return { tTop: s('_top'), tBot: s('_bottom') };
      case 'radiator': return { tIn: s('_in'), tOut: s('_out') };
      case 'boiler': return { on: s(), tFlow: s('_flow'), side: 'right', fuel: HC.BOILER_FUELS.includes(variant) ? variant : 'oil' };
      case 'heatpump': return { mode: { $: id, map: { true: 'heat', false: 'off' } }, tFlow: s('_flow'), tRet: s('_return') };
      case 'pv': return { power: s('_power') };
      case 'regulator': return { power: s('_power') };
      case 'vessel': return { p: s('_pressure') };
      case 'gauge': return { label: 'Pressure', p: s('_pressure') };
      case 'tap': return { flow: s('_flow') };
      case 'watersource': return variant === 'well' ? { kind: 'well', outlets: 1 } : { kind: 'mains' };
      case 'meter': return { reading: s('_reading'), flow: s('_flow') };
      case 'filter': case 'pressurereducer': case 'drain': return {};
      case 'consumer': return { kind: 'toilet', active: s() };
      case 'badge': return { t: s() };
      case 'housing': return { w: 240, h: 160, label: 'Housing' };
      case 'text': return { text: 'Text', size: 14 };
      case 'gate': return { dir: 'right' };
      case 'tile': return { rows: [{ label: 'Temperature', value: s('_t') }] };
      default: return null;
    }
  }

  /**
   * Properties panel schema per type. Field kinds: bind ("$slot" or a binding expression),
   * text, multiline (text with line breaks), num, bool (def = value when the prop is absent),
   * enum (opts, optionally computed; a computed field spec can return null to hide a field; the
   * first option is what the symbol draws when the prop is absent, except tank sensorStyle
   * on legacy temps tanks: see defaultSensorStyle),
   * color ({ def: colour shown when the prop is absent, none: "none" allowed }).
   * Paths are dotted.
   */
  const DIR_FIELD = ['dir', 'enum', ['right', 'down', 'left', 'up']];
  const MOTOR_SIDE = ['motorSide', 'enum', ({ type, props = {} }) => {
    if (HC.isPositionValve(type) ? props.actuator !== 'motor' : type !== 'mixer' && props.motor === false) return null;
    return HC.motorSides(type, props);
  }];
  const ASSUME_CLOSED = ['assumeClosed', 'bool', false];
  const THREE_WAY_FIELDS = [DIR_FIELD, ['mirror', 'bool', false], MOTOR_SIDE, ASSUME_CLOSED];
  const VALVE_FIELDS = [['actuator', 'enum', ['manual', 'motor', 'diaphragm']], ['position', 'bind'], ['color', 'bind'], DIR_FIELD, MOTOR_SIDE, ASSUME_CLOSED];
  const SCHEMA = {
    pump: [['on', 'bind'], ['speed', 'bind'], ['fault', 'bind'], ['dir', 'enum', ['right', 'down', 'left', 'up']], ['showPct', 'bool', true]],
    valve3: [['path', 'bind'], ['color', 'bind'], ['motor', 'bool', true], ...THREE_WAY_FIELDS],
    mixer: [['pos', 'bind'], ['tA', 'bind'], ['tB', 'bind'], ...THREE_WAY_FIELDS],
    valve2: [['type', 'valveType'], ['open', 'bind'], ['color', 'bind'], ['motor', 'bool', true], DIR_FIELD, MOTOR_SIDE, ASSUME_CLOSED],
    valve: [['type', 'valveType'], ...VALVE_FIELDS],
    anglevalve: VALVE_FIELDS,
    checkvalve: [['dir', 'enum', ['right', 'down', 'left', 'up']], ['active', 'bind']],
    watersource: [['kind', 'enum', ['mains', 'well', 'cistern']], ['label', 'text'], ['p', 'bind'], ['t', 'bind'], ['level', 'bind'], ['pumpOn', 'bind'], ['fill', 'bind'], ['open', 'bind'], ['active', 'bind']],
    meter: [['dir', 'enum', ['right', 'down', 'left', 'up']], ['reading', 'bind'], ['flow', 'bind'], ['error', 'bind'],
      ['scan', 'bind'], ['freshness', 'num'], ['today', 'bind'], ['showToday', 'bool', false], ['month', 'bind'], ['showMonth', 'bool', false]],
    filter: [['dir', 'enum', ['right', 'down', 'left', 'up']], ['label', 'text'], ['active', 'bind'], ['status', 'bind']],
    pressurereducer: [DIR_FIELD, ['pIn', 'bind'], ['pOut', 'bind']],
    drain: [],
    consumer: [['kind', 'enum', HC.CONSUMER_KINDS], ['dir', 'enum', ['right', 'down', 'left', 'up']], ['label', 'text'], ['active', 'bind'],
      ['flow', 'bind'], ['today', 'bind'], ['month', 'bind']],
    tank: [['label', 'text'], ['sub', 'text'], ['w', 'num'], ['h', 'num'], ['cornerRadius', 'num'], ['sensorStyle', 'enum', ['badge', 'side', 'none']],
      ['sensors.top', 'bind'], ['sensors.mid', 'bind'], ['sensors.bottom', 'bind']],
    hx: [['label', 'text'], ['mirror', 'bool', false], ['primary', 'bind'], ['secondary', 'bind'], ['tPin', 'bind'], ['tPout', 'bind'],
      ['tSin', 'bind'], ['tSout', 'bind'], ['speedP', 'bind'], ['speedS', 'bind']],
    collector: [['connect', 'enum', ['same', 'opposite']], ['side', 'enum', ['right', 'left']], ['tTop', 'bind'], ['tBot', 'bind'], ['flow', 'bind'], ['sun', 'bind']],
    radiator: [['connect', 'enum', ['opposite', 'same']], ['side', 'enum', ['left', 'right']], ['tIn', 'bind'], ['tOut', 'bind'], ['flow', 'bind']],
    boiler: [['label', 'text'], ['fuel', 'enum', HC.BOILER_FUELS], ['side', 'enum', ['right', 'left']], ['on', 'bind'], ['fault', 'bind'],
      ['flow', 'bind'], ['speed', 'bind'], ['tFlow', 'bind'], ['tRet', 'bind'],
      ['pelletLevel', 'bind', ({ props }) => props.fuel === 'pellet' || props.pelletLevel !== undefined ? undefined : null],
      ...['tFlue', 'burnPhase'].map((key) => [key, 'bind', ({ props }) => props.fuel === 'wood gasification' || props[key] !== undefined ? undefined : null])],
    heatpump: [['mode', 'bind'], ['cop', 'bind'], ['tFlow', 'bind'], ['tRet', 'bind'], ['tOut', 'bind']],
    pv: [['power', 'bind'], ['sun', 'bind'], ['peak', 'num']],
    regulator: [['label', 'text'], ['power', 'bind'], ['maxPower', 'num']],
    vessel: [['label', 'text'], ['color', 'enum', ['red', 'white']], ['orientation', 'enum', ['vertical', 'horizontal']],
      ['portSide', 'enum', (c) => HC.vesselSides(c.props)], ['display', 'enum', ['analog-digital', 'analog', 'digital', 'level']],
      ['p', 'bind'], ['min', 'num'], ['max', 'num'], ['relief', 'num'], ['scaleMax', 'num']],
    gauge: [['label', 'text'], ['p', 'bind'], ['min', 'num'], ['max', 'num'], ['relief', 'num'], ['scaleMax', 'num']],
    tap: [['flow', 'bind'], ['t', 'bind'], ['mirror', 'bool', false]],
    badge: [['t', 'bind'], ['name', 'text']],
    housing: [['label', 'text'], ['w', 'num'], ['h', 'num'], ['labelPos', 'enum', ['top', 'bottom']], ['labelAlign', 'enum', ['left', 'right']]],
    junction: [],
    text: [['text', 'multiline'], ['size', 'num'], ['bold', 'bool', false], ['italic', 'bool', false], ['align', 'enum', HC.TEXT_ALIGN],
      ['color', 'color', { def: '#e6ebf1' }], ['bg', 'color', { def: 'none', none: true }], ['frame', 'color', { def: '#9aa6b5', none: true }],
      ['frameWidth', 'num'], ['frameStyle', 'enum', HC.TEXT_STYLES],
      ['padding', 'num'], ['radius', 'num'], ['w', 'num']],
    gate: [['tab', 'tab'], ['label', 'text'], ['dir', 'enum', ['right', 'down', 'left', 'up']], ['kind', 'enum', ['pipe', 'water', 'hotwater', 'circulation']], ['waterRole', 'enum', ['source', 'sink']], ['flow', 'bind'], ['value', 'bind'], ['unit', 'text'], ['t', 'bind'], ['w', 'num']],
    tile: [['tab', 'tab'], ['title', 'text'], ['status', 'bind'], ['w', 'num']],
  };
  /**
   * Text of a colour field -> prop value (undefined = unset). Throws on a value the drawing
   * would not show: "none" where the field does not allow it, or not a colour (#hex,
   * rgb()/rgba()/hsl()/hsla() of numbers, a CSS colour name the browser knows).
   */
  function parseColor(text, none = false) {
    const s = String(text == null ? '' : text).trim();
    if (!s) return undefined;
    if (HC.isNone(s)) {
      if (none) return s;
      throw new Error('This colour cannot be "none".');
    }
    if (!HC.cssColor(s) || (root.CSS && !root.CSS.supports('color', s))) {
      throw new Error(`"${s}" is not a colour: use #hex, rgb(), hsl() or a CSS colour name${none ? ', or none' : ''}.`);
    }
    return s;
  }
  // ------------------------------------------------------------------ zone valve <-> valve
  /**
   * The Type field of a zone valve (valve2) and an inline valve (valve) offers the zone/shut-off
   * valve plus the valve family. Picking another family converts the part (see Editor.setValveType).
   */
  const ZONE_VALVE = 'zone';
  const VALVE_TYPE_LABELS = { zone: 'Zone/shut-off valve', ball: 'ball', globe: 'globe/plug', diaphragm: 'diaphragm', control: 'control' };
  /** Motor side of a motorised part, re-expressed for its new type (unset = that type's default). */
  function carryMotorSide(fromType, toType, props, next) {
    const from = HC.motorSides(fromType, props), to = HC.motorSides(toType, next);
    const side = from.includes(props.motorSide) ? props.motorSide : from[0];
    if (side !== to[0] && to.includes(side)) next.motorSide = side;
  }
  /** Props of a valve converted from zone valve props, as `type`. open becomes position (unset: open). */
  function zoneToValveProps(props, type) {
    const { open, motor, motorSide, color, dir, ...rest } = isObj(props) ? props : {};
    const motorised = motor !== false;
    const next = { type, actuator: motorised ? 'motor' : 'manual' };
    if (open !== undefined || rest.assumeClosed !== true) next.position = open === undefined ? 'open' : open;
    if (color !== undefined) next.color = color;
    if (dir !== undefined) next.dir = dir;
    if (motorised) carryMotorSide('valve2', 'valve', { dir, motorSide }, next);
    return { ...next, ...rest };
  }
  /**
   * Props of a zone valve converted from valve props; null when the zone valve cannot show
   * them (a diaphragm actuator or an actuator the designer does not know).
   */
  function valveToZoneProps(props) {
    const { type, actuator = 'manual', position, motorSide, color, dir, ...rest } = isObj(props) ? props : {};
    if (actuator !== 'manual' && actuator !== 'motor') return null;
    const next = {};
    if (position !== undefined) next.open = position;
    if (color !== undefined) next.color = color;
    if (actuator === 'manual') next.motor = false;
    if (dir !== undefined) next.dir = dir;
    if (actuator === 'motor') carryMotorSide('valve', 'valve2', { dir, motorSide }, next);
    return { ...next, ...rest };
  }
  /** Type field of c: { opts, def, value, labels } for the enum select, or null for other parts. */
  function valveTypeField(c) {
    if (!c || (c.type !== 'valve2' && c.type !== 'valve')) return null;
    if (c.type === 'valve2') return { opts: [ZONE_VALVE, ...HC.VALVE_TYPES], def: ZONE_VALVE, value: undefined, labels: VALVE_TYPE_LABELS };
    const zone = valveToZoneProps(c.props) ? [ZONE_VALVE] : [];
    return { opts: [...HC.VALVE_TYPES, ...zone], def: HC.VALVE_TYPES[0], value: c.props?.type, labels: VALVE_TYPE_LABELS };
  }

  /** Fields of one tile row (props.rows[i]). */
  const ROW_FIELDS = [['label', 'text'], ['value', 'bind'], ['unit', 'text']];
  const COIL_FIELDS = [['side', 'enum', ['left', 'right']], ['y', 'num'], ['turns', 'num'], ['pitch', 'num'], ['t', 'bind'], ['active', 'bind']];
  const HEATER_FIELDS = [['power', 'bind'], ['on', 'bind'], ['maxPower', 'num'], ['side', 'enum', ['left', 'right']], ['y', 'num']];

  const WIRE_PORTS = { heatpump: ['power'], pv: ['out', 'aux'], regulator: ['left', 'right'], tank: ['heater'] };
  const canRotate = (c) => !!c && ['pump', 'valve2', 'valve3', 'mixer', 'valve', 'anglevalve', 'checkvalve', 'meter', 'filter', 'pressurereducer', 'consumer', 'gate'].includes(c.type);
  const canMirror = (c) => !!c && ['hx', 'tap', 'boiler', 'valve3', 'mixer'].includes(c.type);

  // ------------------------------------------------------------------ geometry
  const sizeCache = new Map();
  /** Width and height of a component symbol, as drawn with no values. */
  function symbolSize(c) {
    if (!c || c.type === 'junction') return [0, 0];
    if (!Lib.TYPES.includes(c.type) || typeof HC[c.type] !== 'function') return [80, 40];
    const props = Lib.resolveProps(c, () => null);
    const key = c.type + JSON.stringify(props);
    let size = sizeCache.get(key);
    if (!size) {
      try {
        const m = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(HC[c.type](props));
        size = [+m[1], +m[2]];
      } catch (e) { size = [80, 40]; }
      if (sizeCache.size > 500) sizeCache.clear();
      sizeCache.set(key, size);
    }
    const scale = HC.symbolScale(c);
    return scale === 1 ? size : size.map((v) => v * scale);
  }

  /**
   * The part's own label (see HC.partLabel), or null. props: the props it is drawn with
   * (bindings resolved, e.g. with test values); default the raw props.
   */
  function partLabel(c, props) {
    if (!isObj(c) || !HC.LABEL_TYPES.includes(c.type)) return null;
    const [w, h] = symbolSize(c);
    return HC.partLabel(c, isObj(props) ? props : isObj(c.props) ? c.props : {}, w, h);
  }

  /**
   * Keep a dragged label (labelAt) in place relative to the symbol when its pose changes
   * (dir, mirror): the offset goes back into the part's own frame under the old pose and
   * out again under the new one, so it stays beside the same side of the symbol. The text
   * itself stays upright. Named sides (labelPos) stay where they are.
   */
  function turnLabel(c, before, after) {
    const at = c.props?.labelAt;
    if (!Array.isArray(at) || !isNum(at[0]) || !isNum(at[1])) return;
    if (before.turns === after.turns && before.mirror === after.mirror) return;
    let [dx, dy] = at;
    for (let k = 0; k < before.turns; k++) [dx, dy] = [dy, -dx];
    if (before.mirror) dx = -dx;
    if (after.mirror) dx = -dx;
    for (let k = 0; k < after.turns; k++) [dx, dy] = [-dy, dx];
    c.props.labelAt = [dx + 0, dy + 0];
  }

  /** Bounding box in drawing coordinates. Junctions are anchored at their centre. */
  function bbox(c) {
    if (c.type === 'junction') return { x: c.x - 6, y: c.y - 6, w: 12, h: 12 };
    const [w, h] = symbolSize(c);
    return { x: c.x, y: c.y, w, h };
  }

  /** The dashed frame of a housing (the symbol keeps 16 units above it for the label). */
  function housingFrame(c) {
    const p = isObj(c.props) ? c.props : {};
    return { x: c.x, y: c.y + 16, w: isNum(p.w) ? p.w : 200, h: isNum(p.h) ? p.h : 120 };
  }

  const inside = (b, r) => b.x >= r.x && b.y >= r.y && b.x + b.w <= r.x + r.w && b.y + b.h <= r.y + r.h;
  /** Shift (in whole grid steps, never short) that moves the span lo..hi into 0..size; 0 if it fits. */
  function fitShift(lo, hi, size, grid) {
    let d = hi > size ? size - hi : 0;
    if (lo + d < 0) d = -lo;
    return (d < 0 ? Math.floor(d / grid) : Math.ceil(d / grid)) * grid;
  }
  const pointIn = ([x, y], r, pad = 0) => x >= r.x - pad && y >= r.y - pad && x <= r.x + r.w + pad && y <= r.y + r.h + pad;

  /** Defined ports of a component, including named tank water connections. */
  function portList(c) {
    if (!c || !c.id || !Object.hasOwn(HC.ports, c.type)) return [];
    const required = new Set(HC.requiredPorts(c.type));
    return HC.portNames(c).map((name) => {
      const r = HC.resolvePort(c, name);
      if (!r) return null;
      return { ref: `${c.id}.${name}`, name, point: r.point, dir: r.dir, optional: !required.has(name), wire: isWirePort(c.type, name) };
    }).filter(Boolean);
  }
  const isWirePort = (type, name) => (WIRE_PORTS[type] || []).includes(name);

  /** Rounded body in drawing coordinates (the symbol viewBox includes extra space). */
  function tankBody(c) {
    if (!isNum(c?.x) || !isNum(c?.y)) return null;
    const b = HC.tankBody(c.props || {});
    return b && { ...b, x: b.x + c.x, y: b.y + c.y };
  }
  function inTank(point, b) {
    if (!pointIn(point, b)) return false;
    const dx = Math.max(b.x + b.rx - point[0], point[0] - (b.x + b.w - b.rx), 0);
    const dy = Math.max(b.y + b.ry - point[1], point[1] - (b.y + b.h - b.ry), 0);
    return !b.rx || !b.ry || (dx / b.rx) ** 2 + (dy / b.ry) ** 2 <= 1 + 1e-9;
  }
  const sideSpan = (b, side) => side === 'left' || side === 'right' ? [b.y, b.h, 1] : [b.x, b.w, 0];
  const nozzleKey = (p) => `${p.side}@${p.at}`;
  const sameNozzle = (a, b) => b && nozzleKey(a) === nozzleKey(b);

  /** Project onto each side's actual arc or straight edge, preferring the facing side at a corner. */
  function tankEdge(c, point) {
    const b = tankBody(c);
    if (!b) return null;
    const [x, y] = point;
    const edgeDistance = [Math.abs(x - b.x), Math.abs(x - b.x - b.w), Math.abs(y - b.y), Math.abs(y - b.y - b.h)];
    let best = null;
    HC.TANK_SIDES.forEach((side, i) => {
      const [origin, span, axis] = sideSpan(b, side);
      const at = Math.max(0, Math.min(1, (point[axis] - origin) / span));
      const r = HC.resolvePort(c, `${side}@${fraction(at)}`);
      const d = Math.hypot(x - r.point[0], y - r.point[1]);
      if (!best || d < best.d - EPS || (Math.abs(d - best.d) <= EPS && edgeDistance[i] < best.bias)) best = { side, at, d, bias: edgeDistance[i] };
    });
    return best;
  }

  /** Default decimal places for fractions shown in the designer and for off-grid fractions written by drags and steps. */
  const PRECISION = 3;
  /** Decimal places to round to: a whole number from 0 to 12 (anything else = 12, i.e. exact). */
  const places = (p) => (Number.isInteger(p) && p >= 0 && p <= 12 ? p : 12);
  /** A fraction as plain decimal text (no exponent), at most `digits` places (default 12). */
  function fraction(f, digits) {
    const s = Math.max(0, Math.min(1, f)).toFixed(places(digits)).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
    return s === '' || s === '-0' ? '0' : s;
  }
  /** A fraction clamped to 0..1 and rounded to `digits` decimal places (default 12). */
  const roundFraction = (f, digits) => Number(fraction(f, digits));
  /** A stored fraction as shown: rounded to `digits` decimal places, not clamped (1.2 shows as 1.2). */
  const fracText = (f, digits) => String(Number(f.toFixed(places(digits))));
  const SIDE_FRAC = /(\.(?:left|right|top|bottom)@)(\d+(?:\.\d+)?|\.\d+)$/;
  /** A port reference as shown: a tank side fraction ("buffer.left@0.333333333333") rounded to `digits` places. */
  const refText = (ref, digits) => (typeof ref === 'string'
    ? ref.replace(SIDE_FRAC, (m, side, f) => side + fracText(Number(f), digits)) : ref);
  /**
   * A port reference typed over the `stored` one shown by refText: a tank side fraction left
   * as shown keeps its exact stored value (only the id or side changed); any other text is kept as typed.
   */
  function typedRef(typed, stored, digits) {
    const t = SIDE_FRAC.exec(typed), s = typeof stored === 'string' ? SIDE_FRAC.exec(stored) : null;
    return t && s && t[2] === fracText(Number(s[2]), digits) ? typed.slice(0, t.index) + t[1] + s[2] : typed;
  }

  // ------------------------------------------------------------------ position stepping
  // Steppers in the properties panel move positions in grid units by default, so ports,
  // coils and sensors stay on the grid lines that pipes snap to; pixel steps move by 1 unit.
  const EPS = 1e-6;
  const tidy = (v) => Math.round(v * 1e6) / 1e6;
  /** The next grid line strictly beyond v in direction dir; an off-grid value lands on the nearest line that way. */
  function gridStep(v, dir, grid) {
    const k = v / grid;
    return tidy((dir < 0 ? Math.ceil(k - EPS) - 1 : Math.floor(k + EPS) + 1) * grid);
  }
  /** Clamp v to [lo, hi], keeping to the grid lines inside that range when there are any. */
  function clampToGrid(v, lo, hi, grid) {
    if (grid > 0) {
      const a = Math.ceil(lo / grid - EPS) * grid, b = Math.floor(hi / grid + EPS) * grid;
      if (a <= b) { lo = a; hi = b; }
    }
    return Math.max(lo, Math.min(hi, v));
  }

  /**
   * One step (dir +1 or -1) of a numeric field. spec.kind:
   *  coord  - a drawing coordinate: to the next grid line
   *  length - a size or distance: to the next grid multiple, at least one grid unit (1 in pixel mode)
   *  count  - a whole number: by 1, at least spec.min
   *  frac   - a fraction of the span starting at drawing coordinate spec.origin: the absolute
   *           position goes to the next grid line inside the span; the result is a fraction again
   * A value that is not a number starts from spec.def. pixel: step by 1 drawing unit instead.
   * precision: decimal places of a pixel-step frac result (default 12). A grid step stores the
   * exact fraction of its grid line, so ports stay on the grid; a pixel step lands off the grid
   * and is rounded. A step always changes the value when there is room.
   */
  function stepValue(v, dir, spec, { grid = 10, pixel = false, precision } = {}) {
    dir = dir < 0 ? -1 : 1;
    if (!isNum(v)) v = isNum(spec.def) ? spec.def : 0;
    if (!(grid > 0)) pixel = true;
    const next = (u) => (pixel ? tidy(u + dir) : gridStep(u, dir, grid));
    switch (spec.kind) {
      case 'count': return Math.max(isNum(spec.min) ? spec.min : 0, Math.round(v) + dir);
      case 'length': {
        const min = spec.min ?? (pixel ? 1 : grid), n = next(v);
        return n < min ? (dir > 0 ? min : Math.min(v, min)) : n;
      }
      case 'frac': {
        const { origin, span } = spec;
        if (!isNum(origin) || !isNum(span) || span <= 0) return v;
        const cur = origin + span * v, lo = origin, hi = origin + span;
        for (let from = cur, k = 0; k < 1000; k++) {
          const at = clampToGrid(next(from), lo, hi, pixel ? 0 : grid);
          if (dir * (at - from) <= EPS) return v; // at the end of the span: no step back the other way
          const f = roundFraction((at - origin) / span, pixel ? precision : undefined);
          if (dir * (f - v) > 0) return f;
          from = at; // rounded back onto the current value: try the next line
        }
        return v;
      }
      default: return next(v);
    }
  }

  /**
   * Stepping spec of a numeric prop path ('w', 'coils.0.y', 'sensorPos.top', ...) of a
   * component, or null when the prop is not a position or size.
   */
  function positionSpec(c, path) {
    if (!isObj(c)) return null;
    const keys = (Array.isArray(path) ? path : String(path).split('.')).map(String), key = keys.join('.');
    const p = isObj(c.props) ? c.props : {};
    if (c.type === 'housing' && (key === 'w' || key === 'h')) return { kind: 'length', def: key === 'w' ? 200 : 120 };
    if (c.type !== 'tank') return null;
    const T = HC.tankDefaults;
    if (key === 'w' || key === 'h') return { kind: 'length', def: T[key] };
    if (key === 'cornerRadius') return { kind: 'length', def: HC.tankBody({ ...p, cornerRadius: undefined })?.rx, min: 0 };
    const body = tankBody(c);
    const frac = (def) => (body ? { kind: 'frac', def, origin: body.y, span: body.h } : null);
    if (keys.length === 2 && keys[0] === 'sensorPos' && Object.hasOwn(T.sensorPos, keys[1])) return frac(T.sensorPos[keys[1]]);
    if (key === 'heater.y') return frac(T.heaterY);
    if (keys.length === 3 && keys[0] === 'coils' && Array.isArray(p.coils)) {
      const n = +keys[1];
      if (!Number.isInteger(n) || n < 0 || n >= p.coils.length) return null;
      const def = T.coil(isNum(p.h) && p.h > 0 ? p.h : T.h, p.coils.length, n);
      if (keys[2] === 'y') return frac(def.y);
      if (keys[2] === 'turns') return { kind: 'count', def: def.turns, min: 1 };
      if (keys[2] === 'pitch') return { kind: 'length', def: def.pitch };
    }
    return null;
  }

  /** Sensors of a tank in the layout (top, mid, bottom), whether drawn or not. */
  function tankSensors(c) {
    const p = isObj(c && c.props) ? c.props : {};
    if (isObj(p.sensors)) return ['top', 'mid', 'bottom'].filter((k) => k in p.sensors);
    return Array.isArray(p.temps) ? ['top', 'mid', 'bottom'] : [];
  }

  /** The sensor style a tank draws without sensorStyle: legacy temps imply 'side' ('none' with showTemps false), else 'badge'. */
  function defaultSensorStyle(p) {
    return !isObj(p.sensors) && Array.isArray(p.temps) ? (p.showTemps === false ? 'none' : 'side') : 'badge';
  }

  /** Drawn sensor indicators of a tank, in drawing coordinates: [{key, f, x, y, w, h}]. */
  function sensorHandles(c) {
    if (!isObj(c) || c.type !== 'tank' || !isNum(c.x) || !isNum(c.y)) return [];
    const p = isObj(c.props) ? c.props : {};
    const body = tankBody(c);
    const style = p.sensorStyle || defaultSensorStyle(p);
    if (!body || (style !== 'badge' && style !== 'side')) return [];
    const pos = isObj(p.sensorPos) ? p.sensorPos : {};
    return tankSensors(c).map((key) => {
      const f = isNum(pos[key]) ? pos[key] : HC.tankDefaults.sensorPos[key];
      const { x, y, w } = HC.tankReading(body, f, style, p.cornerRadius);
      if (style === 'side') return { key, f, x: x + 3, y: y - 10, w: 62, h: 20 };
      return { key, f, x, y: y - 12, w, h: 24 };
    });
  }

  /**
   * Every draggable part of a tank, in drawing coordinates, drawn bottom to top: coils, the
   * heating rod, then the sensor indicators. [{kind: 'coil' | 'heater' | 'sensor', key, path,
   * f, anchor, x, y, w, h}] where path is the height prop, f its value (or default) and
   * anchor the dragged height (coil: top, the in port; heater and sensor: centre line).
   * Coils and the heater also carry side ('left' | 'right') and edge, the x of the tank side
   * they sit on; a coil also its index n and extent (turns × pitch). Parts with invalid
   * geometry are left out.
   */
  function tankHandles(c) {
    if (!isObj(c) || c.type !== 'tank' || !isNum(c.x) || !isNum(c.y)) return [];
    const p = isObj(c.props) ? c.props : {}, localBody = HC.tankBody(p), T = HC.tankDefaults;
    if (!localBody) return [];
    const body = { ...localBody, x: localBody.x + c.x, y: localBody.y + c.y }, out = [];
    const sideOk = (v) => v == null || v === 'left' || v === 'right';
    const coils = Array.isArray(p.coils) ? p.coils : [];
    coils.forEach((k, n) => {
      if (!isObj(k) || !sideOk(k.side) || [k.y, k.turns, k.pitch].some((v) => v != null && !isNum(v))) return;
      const def = T.coil(body.h, coils.length, n);
      const f = isNum(k.y) ? k.y : def.y, turns = k.turns || def.turns, pitch = k.pitch || def.pitch;
      const right = k.side === 'right', top = body.y + body.h * f, extent = turns * pitch;
      const xs = HC.tankCoilPoints(localBody, coils, n, p.cornerRadius).map(([x]) => c.x + x);
      const x0 = Math.min(...xs), x1 = Math.max(...xs);
      const edge = HC.resolvePort(c, `coil${n + 1}.in`)?.point[0] ?? (right ? body.x + body.w : body.x);
      out.push({ kind: 'coil', key: `coil${n + 1}`, n, path: ['coils', n, 'y'], f, anchor: top, side: right ? 'right' : 'left', extent,
        edge, x: x0, y: top - 5, w: x1 - x0, h: extent + 10 });
    });
    const r = p.heater;
    if (isObj(r) && sideOk(r.side) && (r.y == null || isNum(r.y))) {
      const f = isNum(r.y) ? r.y : T.heaterY, y = body.y + body.h * f, right = r.side === 'right';
      const len = Math.min(body.w * 0.6, 90), ring = 16 + 15; // flange ring centre 16 px outside, radius ~15
      const edge = HC.tankHeaterEdge(localBody, r, p.cornerRadius)[0] + c.x;
      const x0 = edge - (right ? len : ring), x1 = edge + (right ? ring : len);
      out.push({ kind: 'heater', key: 'heater', path: ['heater', 'y'], f, anchor: y, side: right ? 'right' : 'left',
        edge, x: x0, y: y - 15, w: x1 - x0, h: 30 });
    }
    for (const s of sensorHandles(c)) out.push({ kind: 'sensor', path: ['sensorPos', s.key], anchor: body.y + body.h * s.f, ...s });
    return out;
  }

  // ------------------------------------------------------------------ routes
  const segLen = (a, b) => Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1]);
  const onSeg = (p, a, b, eps = 1e-6) =>
    (Math.abs(a[0] - b[0]) < eps ? Math.abs(p[0] - a[0]) < eps && p[1] >= Math.min(a[1], b[1]) - eps && p[1] <= Math.max(a[1], b[1]) + eps
      : Math.abs(p[1] - a[1]) < eps && p[0] >= Math.min(a[0], b[0]) - eps && p[0] <= Math.max(a[0], b[0]) + eps);

  /** Distance along a route to the first place it passes through point p, or null. */
  function along(pts, p) {
    let d = 0;
    for (let i = 1; i < pts.length; i++) {
      if (onSeg(p, pts[i - 1], pts[i])) return d + segLen(pts[i - 1], p);
      d += segLen(pts[i - 1], pts[i]);
    }
    return null;
  }

  const pipeGeometry = new Set(['from', 'to', 'via', 'pts']);
  const pipeOptions = (p) => Object.fromEntries(Object.entries(p).filter(([k]) => !pipeGeometry.has(k)));

  /** Where this pipe attaches to a tee (legacy pipes attach by position). */
  function teeEnds({ from, to, p }, tee) {
    const ref = `${tee.id}.port`, point = [tee.x, tee.y];
    const at = (r, q) => r ? r === ref : Array.isArray(q) && samePoint(q, point);
    const pts = Array.isArray(p?.pts) ? p.pts : [];
    return [at(from, pts[0]), at(to, pts.at(-1))];
  }

  /**
   * A route's stops in traversal order: its waypoints as they are (explicit or auto), even
   * when they lie on a straight segment, and the router's own corners as auto bends.
   */
  function routeStops(pts, via) {
    const stops = [pts[0]];
    let j = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      let distance = 0;
      while (j < via.length && onSeg(via[j], a, b) && segLen(a, via[j]) >= distance) {
        const q = via[j++];
        distance = segLen(a, q);
        if (!samePoint(stops.at(-1), q)) stops.push(isAuto(q) ? [q[0], q[1], AUTO] : [q[0], q[1]]);
      }
      if (!samePoint(stops.at(-1), b)) stops.push(i < pts.length - 1 ? [b[0], b[1], AUTO] : b);
    }
    return stops;
  }

  /**
   * One pipe from the two legs of a tee, with the first leg's settings, direction and place
   * in draw order. Explicit bends and the points of an absolute route stay explicit, the tee
   * point is kept where the route turns, and the other corners are auto bends.
   */
  function joinAtTee(a, b) {
    const [start, end] = a.atTo ? [a, b] : [b, a];
    const other = (leg) => leg.atFrom ? leg.to : leg.from;
    const from = other(start), to = other(end);
    if (from && from === to) return null;
    const stops = (leg, reverse) => {
      const points = leg.stops ? leg.stops.slice()
        : Array.isArray(leg.p.pts) ? leg.pts.map((q) => [q[0], q[1]]) : routeStops(leg.pts, leg.p.via || []);
      return reverse ? points.reverse() : points;
    };
    const before = stops(start, start.atFrom), after = stops(end, end.atTo).slice(1);
    const join = before.pop(), prev = before.at(-1), following = after[0];
    if (!((prev[0] === following[0] || prev[1] === following[1]) && onSeg(join, prev, following))) before.push([join[0], join[1]]);
    const route = before.concat(after);
    if (samePoint(route[0], route.at(-1))) return null;
    const pts = route.map((q) => [q[0], q[1]]);
    const opts = pipeOptions(a.p);
    const p = from && to ? { ...opts, from, to } : { ...opts, pts };
    if (from && to && route.length > 2) p.via = route.slice(1, -1);
    // Keep track of any remaining reference while deleting other parts in this selection,
    // even if the result required an absolute route to preserve a legacy pipe's free end.
    return { i: a.i, p, pts, stops: route, from, to };
  }

  /** Nearest point on a route to p: {point, dist, seg}. */
  function nearestOnRoute(pts, [px, py]) {
    let best = null;
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]];
      const q = a[0] === b[0]
        ? [a[0], Math.max(Math.min(a[1], b[1]), Math.min(Math.max(a[1], b[1]), py))]
        : [Math.max(Math.min(a[0], b[0]), Math.min(Math.max(a[0], b[0]), px)), a[1]];
      const dist = Math.hypot(q[0] - px, q[1] - py);
      if (!best || dist < best.dist) best = { point: q, dist, seg: i - 1 };
    }
    return best;
  }

  // ------------------------------------------------------------------ messages
  /** Selection key that a validation message refers to, if any. */
  function targetOf(msg) {
    let m = /^pipes\[(\d+)\]/.exec(msg);
    if (m) return `p:${m[1]}`;
    m = /^(?:components\[\d+\] |junction |component )"([^"]+)"/.exec(msg);
    if (m) return `c:${m[1]}`;
    m = /^port "([^".]+)\./.exec(msg);
    return m ? `c:${m[1]}` : null;
  }

  /** Props of a component that may hold bindings. */
  const boundProps = (c) => (isObj(c.props) ? Object.fromEntries(Object.entries(c.props).filter(([k]) => !Lib.staticProp(c, k))) : c.props);

  /** Slot names a component (props and more) or binding value uses. */
  function slotsIn(v, out = new Set()) {
    if (typeof v === 'string') { if (v[0] === '$' && v.length > 1) out.add(v.slice(1)); return out; }
    if (Array.isArray(v)) { v.forEach((x) => slotsIn(x, out)); return out; }
    if (!isObj(v)) return out;
    if (typeof v.$ === 'string') out.add(v.$);
    for (const [k, x] of Object.entries(v)) if (k !== '$' && k !== 'id' && k !== 'type') slotsIn(k === 'more' && typeof x === 'string' ? `$${x}` : k === 'props' && typeof v.type === 'string' ? boundProps(v) : x, out);
    return out;
  }

  /** Copy of a binding value (props, pipe) with every slot name passed through rename(). */
  function renameSlots(v, rename) {
    if (typeof v === 'string') return v[0] === '$' ? `$${rename(v.slice(1))}` : v;
    if (Array.isArray(v)) return v.map((x) => renameSlots(x, rename));
    if (!isObj(v)) return v;
    if ('$' in v) return typeof v.$ === 'string' ? { ...v, $: rename(v.$) } : v;
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, renameSlots(x, rename)]));
  }

  /** An id from a title: "Heating – central station" -> "heating-central-station". */
  function slugify(title) {
    return String(title == null ? '' : title).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9_]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'tab';
  }
  /** A drawing with its auto bends turned into plain points (as exported). */
  function stripAuto(v) {
    if (!isObj(v) || !Array.isArray(v.pipes) || !v.pipes.some(hasAuto)) return v;
    return { ...v, pipes: v.pipes.map((p) => (hasAuto(p) ? { ...p, via: p.via.map((q) => (isAuto(q) ? [q[0], q[1]] : q)) } : p)) };
  }
  /** Check a drawing the editor is to work with; throws with a message naming it. */
  function checkDrawing(d, at) {
    if (!isObj(d)) throw new Error(`${at}is not a JSON object.`);
    if (!Array.isArray(d.components)) throw new Error(`${at}"components" is missing or not a list.`);
    if (d.pipes != null && !Array.isArray(d.pipes)) throw new Error(`${at}"pipes" must be a list.`);
  }
  let docCount = 0;

  // ------------------------------------------------------------------ editor
  /**
   * Edits a plain layout (one drawing) or a project: tabs that each show a drawing from a
   * library of drawings (drafts are drawings no tab shows). The editor keeps a project in
   * one document, panel.json with every drawing under "drawings"; files() splits it into
   * panel.json and drawings/<id>.json, the files the integration reads.
   *
   * The editor works on one drawing at a time (the current drawing, usually the one of the
   * current tab). Components, pipes and drawing edits refer to it; header and slot labels
   * belong to the project. A plain layout is exported unchanged until a tab is added.
   */
  class Editor {
    constructor(layout, opts) {
      this.grid = 10;
      this.precision = PRECISION; // decimal places of off-grid fractions written by drags and steps
      this.version = 0;
      this.load(layout || blankLayout(), opts);
    }

    /**
     * Replace the document (import). Throws on documents the editor cannot work with.
     * unsaved: the layout exists nowhere else yet (e.g. restored from the browser).
     * tab: the tab to open (default: the home tab); drawing: open this drawing instead.
     */
    load(L, { unsaved = false, tab, drawing } = {}) {
      if (!isObj(L)) throw new Error('Layout must be a JSON object.');
      if (Lib.isProject(L)) {
        if (!Array.isArray(L.tabs) || !L.tabs.length) throw new Error('"tabs" must be a non-empty list.');
        if (!isObj(L.drawings)) throw new Error('This panel.json has no drawings: each drawing is a file of its own in drawings/. Use Open folder… and choose the heating_panel folder.');
        const ids = new Set();
        L.tabs.forEach((t, i) => {
          if (!isObj(t) || typeof t.id !== 'string' || !t.id || ids.has(t.id)) throw new Error(`tabs[${i}] needs a unique "id".`);
          ids.add(t.id);
        });
        for (const [id, d] of Object.entries(L.drawings)) checkDrawing(d, `drawing "${id}": `);
        if (!L.tabs.some((t) => Object.hasOwn(L.drawings, t.drawing))) throw new Error('No tab shows an existing drawing.');
      } else checkDrawing(L, '');
      this.doc = clone(L);
      this.docId = ++docCount;
      this.tabId = null; this.drawingId = null;
      if (this.project && !(drawing && this.openDrawing(drawing, true)) && !(tab && this.openTab(tab, true))) this._openHome();
      this.undoStack = []; this.redoStack = []; this.sel = []; this._gesture = null; this._depth = 0;
      this._kept = unsaved ? null : this.exportText();
      this._changed();
    }

    /** The document as exported and as the panel reads it (auto bends are plain points). */
    layout() {
      const d = this.doc;
      if (!this.project) return stripAuto(d);
      const ds = Object.entries(d.drawings);
      return ds.some(([, v]) => stripAuto(v) !== v) ? { ...d, drawings: Object.fromEntries(ds.map(([id, v]) => [id, stripAuto(v)])) } : d;
    }
    /** The current drawing as exported. */
    viewLayout() { return stripAuto(this.cur); }
    exportText() { return toJson(this.layout()); }
    /**
     * The files to save, the way the integration reads them: [{dir, name, text}] with
     * layout.json for a plain layout, else panel.json (without the drawings) and
     * drawings/<id>.json for each drawing (id set). A saved project is the user's own, so
     * panel.json loses the demo mark (a demo panel.json gives way to a layout file).
     * current: the panel.json being replaced; its "settings" are kept (the panel's settings
     * window owns them).
     */
    files(current) {
      const L = this.layout();
      if (!this.project) return [{ dir: '', name: 'layout.json', text: toJson(L) }];
      const { drawings, demo, ...panel } = L;
      if (isObj(current)) { if (Object.hasOwn(current, 'settings')) panel.settings = current.settings; else delete panel.settings; }
      return [{ dir: '', name: 'panel.json', text: toJson(panel) },
        ...Object.entries(drawings).map(([id, d]) => ({ dir: 'drawings', id, name: `${id}.json`, text: toJson(d) }))];
    }
    /** The current document was downloaded, copied or saved. */
    markExported() { this._kept = this.exportText(); }
    /** True when the document differs from what was last loaded or exported. */
    get unsaved() { return this.exportText() !== this._kept; }
    /** True for a project (tabs and a drawing library), false for a plain layout. */
    get project() { return Lib.isProject(this.doc); }
    /** The drawing being edited. */
    get cur() { return this.project ? this.doc.drawings[this.drawingId] : this.doc; }
    /** Id of the current tab ("main" for a plain layout; null while editing a draft). */
    get currentTab() { return this.project ? this.tabId : Lib.MAIN_TAB; }
    get components() { const c = this.cur; return c && Array.isArray(c.components) ? c.components : []; }
    get pipes() { const c = this.cur; return c && Array.isArray(c.pipes) ? c.pipes : []; }
    /** Key of a current-drawing component in slot owner sets (see deriveSlots). */
    ownerKey(id) { return Lib.ownerKey(this.doc, this.drawingId, id); }
    snap(v) { return Math.round(v / this.grid) * this.grid; }
    /**
     * Decimal places for a fraction a drag writes: exact (undefined = 12) when it snapped to a
     * grid line, so pipes stay on the grid; the precision when it lands off the grid.
     */
    fracDigits(snap = true) { return snap && this.grid > 1 ? undefined : this.precision; }

    // ---- tabs and drawings
    /** [{id, title, icon, drawing, home}]; a plain layout lists itself as tab "main" (implicit). */
    tabs() {
      if (!this.project) return [{ id: Lib.MAIN_TAB, title: 'Main', icon: undefined, drawing: null, home: true, implicit: true }];
      const home = Lib.homeView(this.doc);
      return this.doc.tabs.filter(isObj).map((t) => {
        const d = this.drawingOf(t.drawing);
        return { id: t.id, title: String(t.title || (d && d.title) || t.id), icon: t.icon, drawing: t.drawing, home: t.id === home };
      });
    }
    tab(id) { return this.project ? this.doc.tabs.find((t) => isObj(t) && t.id === id) || null : null; }
    drawingOf(id) { return this.project && typeof id === 'string' && Object.hasOwn(this.doc.drawings, id) && isObj(this.doc.drawings[id]) ? this.doc.drawings[id] : null; }
    /** The drawing library: [{id, title, tabs: [tab ids showing it]}], drafts have no tabs. */
    drawings() {
      if (!this.project) return [];
      const tabs = this.tabs();
      return Object.entries(this.doc.drawings).filter(([, d]) => isObj(d))
        .map(([id, d]) => ({ id, title: String(d.title || id), tabs: tabs.filter((t) => t.drawing === id).map((t) => t.id) }));
    }
    /** Tabs that show the current drawing. */
    _selfTabs() { return this.project ? this.tabs().filter((t) => t.drawing === this.drawingId).map((t) => t.id) : [Lib.MAIN_TAB]; }
    /** Show a tab and edit its drawing (not an undo step). */
    openTab(id, force = false) {
      const t = this.tab(id);
      if (!t || !this.drawingOf(t.drawing) || this._gesture != null) return false;
      if (!force && id === this.tabId && t.drawing === this.drawingId) return false;
      this.tabId = id; this.drawingId = t.drawing; this.sel = [];
      if (!force) this._changed();
      return true;
    }
    /** Edit a drawing; the first tab that shows it becomes current, none for a draft. */
    openDrawing(id, force = false) {
      if (!this.drawingOf(id) || this._gesture != null) return false;
      if (!force && id === this.drawingId) return false;
      const keep = this.tab(this.tabId);
      this.tabId = keep && keep.drawing === id ? this.tabId : (this.tabs().find((t) => t.drawing === id) || { id: null }).id;
      this.drawingId = id; this.sel = [];
      if (!force) this._changed();
      return true;
    }
    /** Open the home tab, else the first tab with a drawing, else the first drawing (not an undo step). */
    _openHome() {
      const home = this.tab(Lib.homeView(this.doc));
      const t = [home, ...this.doc.tabs].find((x) => isObj(x) && this.drawingOf(x.drawing));
      if (t) return this.openTab(t.id, true);
      return this.openDrawing(Object.keys(this.doc.drawings).find((id) => this.drawingOf(id)), true);
    }
    /** Turn a plain layout into a project with one tab "main" showing it as drawing "main". */
    _toProject() {
      if (this.project) return;
      const d = this.doc;
      const project = { version: 1, home: Lib.MAIN_TAB, tabs: [{ id: Lib.MAIN_TAB, title: String(d.title || 'Main'), drawing: Lib.MAIN_TAB }] };
      for (const k of Lib.PROJECT_KEYS) if (k in d) project[k] = d[k];
      const drawing = Object.fromEntries(Object.entries(d).filter(([k]) => !Lib.PROJECT_KEYS.includes(k)));
      this.doc = { ...project, drawings: { [Lib.MAIN_TAB]: drawing } };
      this.tabId = Lib.MAIN_TAB; this.drawingId = Lib.MAIN_TAB;
    }
    _free(base, used) {
      let id = base;
      for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
      return id;
    }
    _newDrawing(title) {
      const { width, height } = this.cur;
      const id = this._free(slugify(title), new Set(Object.keys(this.doc.drawings)));
      const drawing = blankLayout();
      if (isNum(width) && width > 0) drawing.width = width;
      if (isNum(height) && height > 0) drawing.height = height;
      this.doc.drawings[id] = { ...drawing, title };
      return id;
    }
    /**
     * Add a tab and show it. It gets a new drawing of its own, or shows an existing drawing
     * (opts.drawing). A plain layout becomes a project first.
     */
    addTab(title = 'New tab', { drawing: existing } = {}) {
      title = String(title == null ? '' : title).trim() || 'New tab';
      if (existing != null && !this.drawingOf(existing)) return null;
      let id;
      this.edit(() => {
        this._toProject();
        const drawing = existing != null ? existing : this._newDrawing(title);
        id = this._free(slugify(title), new Set(this.tabs().map((t) => t.id)));
        this.doc.tabs.push({ id, title, drawing });
      });
      this.openTab(id);
      return id;
    }
    /** Delete a tab. Its drawing stays in the library (as a draft if no other tab shows it). Returns an error text or null. */
    removeTab(id) {
      if (!this.project || this.doc.tabs.length < 2) return 'The only tab cannot be deleted.';
      const k = this.doc.tabs.findIndex((t) => isObj(t) && t.id === id);
      if (k < 0) return `No tab "${id}".`;
      this.edit(() => {
        this.doc.tabs.splice(k, 1);
        if (this.doc.home === id) this.doc.home = this.doc.tabs[0].id;
      });
      if (this.tabId === id) { this.tabId = null; this._openHome(); this._changed(); }
      return null;
    }
    /** Change a tab's id; the home setting and gates and tiles that open it follow. Returns an error text or null. */
    setTabId(id, newId) {
      newId = String(newId == null ? '' : newId).trim();
      if (newId === id) return null;
      if (!Lib.TAB_ID.test(newId)) return 'A tab id uses letters, digits, "_" and "-" only (it is part of the address).';
      if (this.tabs().some((t) => t.id === newId)) return `"${newId}" is already used.`;
      if (!this.tabs().some((t) => t.id === id)) return `No tab "${id}".`;
      this.edit(() => {
        this._toProject();
        this.tab(id).id = newId;
        if (this.doc.home === id) this.doc.home = newId;
        for (const d of Object.values(this.doc.drawings)) {
          for (const c of isObj(d) && Array.isArray(d.components) ? d.components : []) {
            if (isObj(c) && Lib.LINK_TYPES.includes(c.type) && isObj(c.props) && c.props.tab === id) c.props.tab = newId;
          }
        }
        if (this.tabId === id) this.tabId = newId;
      });
      return null;
    }
    /** Set a tab's title, icon or drawing (undefined deletes title or icon). */
    setTab(id, key, value) {
      if (!['title', 'icon', 'drawing'].includes(key)) return false;
      if (key === 'drawing' && !this.drawingOf(value)) return false;
      this.edit(() => {
        this._toProject();
        const t = this.tab(id);
        if (!t) return;
        if (value === undefined) delete t[key]; else t[key] = value;
      });
      if (key === 'drawing' && this.tabId === id) { this.drawingId = value; this.sel = []; this._changed(); }
      return true;
    }
    /** Move a tab by delta places (the tab order). */
    moveTab(id, delta) {
      if (!this.project) return false;
      const k = this.doc.tabs.findIndex((t) => isObj(t) && t.id === id), to = k + delta;
      if (k < 0 || to < 0 || to >= this.doc.tabs.length) return false;
      this.edit(() => { const [t] = this.doc.tabs.splice(k, 1); this.doc.tabs.splice(to, 0, t); });
      return true;
    }
    /** The tab the panel opens first. */
    setHome(id) {
      if (!this.tab(id)) return false;
      this.edit(() => { this.doc.home = id; });
      return true;
    }
    /** Add an empty drawing to the library (a draft) and edit it. */
    addDrawing(title = 'New drawing') {
      title = String(title == null ? '' : title).trim() || 'New drawing';
      let id;
      this.edit(() => { this._toProject(); id = this._newDrawing(title); });
      this.openDrawing(id);
      return id;
    }
    /** Copy a drawing into the library (same inputs, so the same entities) and edit the copy. */
    duplicateDrawing(id) {
      const src = this.drawingOf(id);
      if (!src) return null;
      let copy;
      this.edit(() => {
        copy = this._free(`${id}-copy`, new Set(Object.keys(this.doc.drawings)));
        this.doc.drawings[copy] = { ...clone(stripAuto(src)), title: `${src.title || id} (copy)` };
      });
      this.openDrawing(copy);
      return copy;
    }
    /** Change a drawing's id (its file name); tabs that show it follow. Returns an error text or null. */
    setDrawingId(id, newId) {
      newId = String(newId == null ? '' : newId).trim();
      if (newId === id) return null;
      if (!Lib.TAB_ID.test(newId)) return 'A drawing id uses letters, digits, "_" and "-" only (it is the file name).';
      if (!this.drawingOf(id)) return `No drawing "${id}".`;
      if (Object.hasOwn(this.doc.drawings, newId)) return `"${newId}" is already used.`;
      this.edit(() => {
        this.doc.drawings = Object.fromEntries(Object.entries(this.doc.drawings).map(([k, d]) => [k === id ? newId : k, d]));
        for (const t of this.doc.tabs) if (isObj(t) && t.drawing === id) t.drawing = newId;
        if (this.drawingId === id) this.drawingId = newId;
      });
      return null;
    }
    /** Set a drawing's title (undefined deletes it). */
    setDrawingTitle(id, title) {
      if (!this.drawingOf(id)) return;
      this.edit(() => { const d = this.doc.drawings[id]; if (title === undefined) delete d.title; else d.title = title; });
    }
    /** Delete a drawing no tab shows. Returns an error text or null. */
    removeDrawing(id) {
      const d = this.drawings().find((x) => x.id === id);
      if (!d) return `No drawing "${id}".`;
      if (d.tabs.length) return `Tab${d.tabs.length > 1 ? 's' : ''} ${d.tabs.map((t) => `"${t}"`).join(', ')} show${d.tabs.length > 1 ? '' : 's'} this drawing; give ${d.tabs.length > 1 ? 'them' : 'it'} another drawing first.`;
      if (this.drawings().length < 2) return 'The only drawing cannot be deleted.';
      this.edit(() => { delete this.doc.drawings[id]; });
      if (this.drawingId === id) { this._openHome(); this._changed(); }
      return null;
    }

    // ---- history
    _snap() { return JSON.stringify([this.tabId, this.drawingId, this.doc]); }
    _restore(s) {
      const [tabId, drawingId, doc] = JSON.parse(s);
      this.doc = doc;
      this.tabId = null; this.drawingId = null;
      if (!this.project) return;
      if (this.drawingOf(drawingId)) { this.drawingId = drawingId; this.tabId = this.tab(tabId) && this.tab(tabId).drawing === drawingId ? tabId : null; }
      else this._openHome();
    }
    _changed() { this.version++; this._prep = null; }
    _push(before) {
      this.undoStack.push(before);
      if (this.undoStack.length > HISTORY) this.undoStack.shift();
      this.redoStack = [];
    }
    /**
     * Run fn(drawing) as one undo step, with the current drawing. Nested calls join the outer
     * step. Pipes whose ends moved relative to each other lose their auto bends (drags
     * handle that in applyDrag). An undo returns to the tab and drawing where the step was made.
     */
    edit(fn) {
      if (this._depth || this._gesture != null) { this._depth++; try { return fn(this.cur); } finally { this._depth--; this._changed(); } }
      const before = this._snap();
      const ends = new Map(this.pipes.filter(hasAuto).map((p) => [p, this._endsKey(p)]));
      this._depth++;
      let out;
      try { out = fn(this.cur); } finally { this._depth--; }
      for (const p of this.pipes) if (hasAuto(p) && ends.has(p) && this._endsKey(p) !== ends.get(p)) dropAuto(p);
      if (this._snap() !== before) { this._push(before); this._changed(); }
      return out;
    }
    /** Where a pipe's two ends sit relative to each other; the same for both orders and after shifting both. */
    _endsKey(p) {
      const ends = [p.from, p.to].map((r) => this.resolveRef(r));
      if (!ends[0] || !ends[1]) return null;
      const [a, b] = ends.sort((u, v) => u.point[0] - v.point[0] || u.point[1] - v.point[1] || String(u.dir).localeCompare(String(v.dir)));
      return `${(b.point[0] - a.point[0]).toFixed(3)},${(b.point[1] - a.point[1]).toFixed(3)},${a.dir},${b.dir}`;
    }
    beginGesture() { if (this._gesture == null) this._gesture = this._snap(); }
    endGesture() {
      if (this._gesture != null && this._gesture !== this._snap()) this._push(this._gesture);
      this._gesture = null;
    }
    cancelGesture() {
      if (this._gesture != null) { this._restore(this._gesture); this._changed(); }
      this._gesture = null;
    }
    get canUndo() { return this.undoStack.length > 0; }
    get canRedo() { return this.redoStack.length > 0; }
    undo() { return this._swap(this.undoStack, this.redoStack); }
    redo() { return this._swap(this.redoStack, this.undoStack); }
    _swap(from, to) {
      if (!from.length || this._gesture != null) return false;
      to.push(this._snap());
      this._restore(from.pop());
      this._changed();
      this.sel = this.sel.filter((k) => this.exists(k));
      return true;
    }

    // ---- lookup
    component(id) { return this.components.find((c) => isObj(c) && c.id === id) || null; }
    exists(key) {
      if (key.startsWith('c:')) return !!this.component(key.slice(2));
      if (key.startsWith('d:')) return !!this.drawingOf(key.slice(2));
      if (key.startsWith('tp:')) {
        const p = this.tankPort(key.slice(3));
        return !!p && this.portsOf(this.component(p.id)).some((q) => q.ref === key.slice(3));
      }
      const i = +key.slice(2);
      return Number.isInteger(i) && i >= 0 && i < this.pipes.length;
    }
    /** A component id not used in any drawing, so a new part's default slot names are new too. */
    uniqueId(base, free = () => true) {
      const ids = new Set(this.allComponents().map((c) => c.id));
      base = String(base).replace(/\./g, '_') || 'item';
      let n = 1;
      while (ids.has(`${base}_${n}`) || !free(`${base}_${n}`)) n++;
      return `${base}_${n}`;
    }
    /** Every slot name used in any drawing (drafts included). */
    slotNames() { return new Set(Lib.deriveSlots(this.doc, { drafts: true }).keys()); }
    /**
     * Other drawings that use a slot: [{id, title}] (none in a plain layout). Slots are
     * shared on purpose, so this only informs; the slot shows the same entity everywhere.
     */
    slotUsedElsewhere(slot) {
      if (!this.project || typeof slot !== 'string') return [];
      const s = Lib.deriveSlots(this.doc, { drafts: true }).get(slot);
      if (!s) return [];
      const ids = new Set([...s.owners].map((o) => o.slice(0, Math.max(0, o.indexOf('.')))).filter((id) => id && id !== this.drawingId));
      return this.drawings().filter((d) => ids.has(d.id)).map((d) => ({ id: d.id, title: d.title }));
    }
    resolveRef(ref) {
      const dot = typeof ref === 'string' ? ref.indexOf('.') : -1;
      const c = dot > 0 ? this.component(ref.slice(0, dot)) : null;
      return c ? HC.resolvePort(c, ref.slice(dot + 1)) : null;
    }
    isWire(ref) {
      const dot = ref.indexOf('.'), c = this.component(ref.slice(0, dot));
      return !!c && isWirePort(c.type, ref.slice(dot + 1));
    }

    /** Components of every drawing. */
    allComponents() {
      return (this.project ? Object.values(this.doc.drawings) : [this.doc]).flatMap((v) => (isObj(v) && Array.isArray(v.components) ? v.components.filter(isObj) : []));
    }

    /** prepareDrawing() of the current drawing, memoised per version. */
    prepared() {
      if (!this._prep || this._prep.version !== this.version) {
        const v = Lib.prepareDrawing(this.viewLayout(), { viewIds: this.tabs().map((x) => x.id), self: this._selfTabs() });
        const routes = new Map((v.pipes || []).map(({ i, pts }) => [i, pts]));
        this._prep = { version: this.version, v, routes };
      }
      return this._prep;
    }
    route(i) { return this.prepared().routes.get(i) || null; }

    outsideWarning(c) {
      if (!isObj(c) || !isNum(c.x) || !isNum(c.y) || !c.id) return null;
      const { width: w, height: h } = this.cur;
      return inside(bbox(c), { x: 0, y: 0, w, h }) ? null
        : `component "${c.id}" lies outside the drawing area (${w} × ${h}); use "Fit to content".`;
    }

    /**
     * Errors and warnings as [{level, text, target}]: the project or layout itself, the
     * current drawing (target: "c:<id>" or "p:<i>"), then other drawings (target: "d:<id>").
     */
    validate() {
      if (this._issues && this._issues.version === this.version) return this._issues.list;
      const { v } = this.prepared();
      const top = Lib.layoutProblems(this.layout());
      const msg = (level, at) => (text) => ({ level, text, target: at === undefined ? targetOf(text) : at });
      const out = [...top.errors.map(msg('error', null)), ...v.errors.map(msg('error')), ...top.warnings.map(msg('warning', null)), ...v.warnings.map(msg('warning'))];
      if (!v.fatal) {
        for (const c of this.components) {
          const warning = this.outsideWarning(c);
          if (warning) out.push(msg('warning', `c:${c.id}`)(warning));
        }
      }
      if (this.project) {
        const ids = this.tabs().map((x) => x.id);
        for (const d of this.drawings()) {
          if (d.id === this.drawingId) continue;
          const r = Lib.prepareDrawing(stripAuto(this.drawingOf(d.id)), { viewIds: ids, self: d.tabs });
          const at = `drawing "${d.title}"${d.tabs.length ? '' : ' (draft)'}: `;
          out.push(...r.errors.map((t) => msg('error', `d:${d.id}`)(at + t)), ...r.warnings.map((t) => msg('warning', `d:${d.id}`)(at + t)));
        }
      }
      this._issues = { version: this.version, list: out };
      return out;
    }

    /** Port references attached by pipes, with counts. */
    connections() {
      const n = new Map();
      for (const p of this.pipes) for (const end of ['from', 'to']) if (isObj(p) && typeof p[end] === 'string') n.set(p[end], (n.get(p[end]) || 0) + 1);
      for (const [i, pts] of this.prepared().routes) {
        const p = this.pipes[i];
        if (p && p.pts) for (const c of this.components) for (const port of portList(c)) if (samePoint(port.point, pts[0]) || samePoint(port.point, pts.at(-1))) n.set(port.ref, (n.get(port.ref) || 0) + 1);
      }
      return n;
    }

    /** Port names that pipe references use on component id. */
    pipeRefs(id) {
      if (this._pipeRefs?.version !== this.version) this._pipeRefs = { version: this.version, byId: HC.pipeRefs(this.pipes) };
      return [...(this._pipeRefs.byId.get(id) || [])];
    }

    /** Inline side connections ("left@0.33") that pipes attach to on tank id. */
    tankSideRefs(id) {
      return this.pipeRefs(id).filter((name) => HC.tankConnection(name));
    }

    /** Include inline legacy nozzles, once per attachment, without changing stored refs. */
    portsOf(c, tankRefs) {
      const ports = portList(c);
      if (c?.type !== 'tank') return ports;
      const keys = new Set();
      for (const name of tankRefs ?? this.tankSideRefs(c.id)) {
        const p = HC.tankConnection(name), r = p && HC.resolvePort(c, name);
        if (!r || keys.has(nozzleKey(p))) continue;
        keys.add(nozzleKey(p));
        ports.push({ ...r, name, ref: `${c.id}.${name}`, optional: true, wire: false });
      }
      return ports;
    }

    // ---- hit testing (drawing coordinates)
    portAt(point, radius, exclude, { discrete = false, nozzles = true } = {}) {
      let best = null;
      for (const c of this.components) {
        for (const p of nozzles ? this.portsOf(c) : portList(c)) {
          if (p.ref === exclude || (!nozzles && c.type === 'tank' && p.name.startsWith('port.'))) continue;
          const d = Math.hypot(p.point[0] - point[0], p.point[1] - point[1]);
          if (d <= radius && (!best || d < best.d)) best = { ref: p.ref, point: p.point, d };
        }
      }
      return best || (discrete ? null : this.tankSideAt(point, radius, { exclude, interior: true }));
    }

    /** Hit the rounded outline (or project an interior drop onto it), reusing a nozzle at the snapped point. */
    tankSideAt(point, radius, { exclude, interior = false } = {}) {
      for (let k = this.components.length - 1; k >= 0; k--) {
        const c = this.components[k];
        if (c?.type !== 'tank') continue;
        const b = tankBody(c);
        if (!b || !pointIn(point, b, radius)) continue;
        const edge = tankEdge(c, point);
        if (edge.d > radius && !(interior && inTank(point, b))) continue;
        const ref = this.tankSideRef(c, point, edge), at = this.resolveRef(ref).point;
        let hit = { ref, point: at }, gap = this.grid / 2;
        for (const q of this.portsOf(c)) {
          const d = Math.hypot(q.point[0] - at[0], q.point[1] - at[1]);
          if (d < gap && HC.tankConnection(q.name, c.props?.ports)) { hit = q; gap = d; }
        }
        if (hit.ref !== exclude) return { ref: hit.ref, point: hit.point, d: edge.d, c };
      }
      return null;
    }

    /** Legacy reference on the nearest side, retaining enough digits for grid routing. */
    tankSideRef(c, point, edge = tankEdge(c, point)) {
      if (!edge) return null;
      const [origin, span, axis] = sideSpan(tankBody(c), edge.side);
      return `${c.id}.${edge.side}@${this.snapTankFraction(point[axis], origin, span)}`;
    }

    snapTankFraction(value, origin, span) {
      const at = clampToGrid(this.snap(value), origin, origin + span, this.grid);
      return fraction((at - origin) / span, this.fracDigits());
    }

    /** Topmost component whose box contains a point; the UI hit-tests painted shapes instead. */
    componentAt(point, pad = 0) {
      let housing = null;
      for (let k = this.components.length - 1; k >= 0; k--) {
        const c = this.components[k];
        if (!isObj(c) || !isNum(c.x) || !isNum(c.y)) continue;
        if (c.type === 'housing') { if (!housing && pointIn(point, housingFrame(c), pad)) housing = c; continue; }
        if (pointIn(point, bbox(c), pad + (c.type === 'junction' ? 4 : 0))) return c;
      }
      return housing;
    }

    pipeAt(point, radius) {
      let best = null;
      for (const [i, pts] of this.prepared().routes) {
        const hit = nearestOnRoute(pts, point);
        if (hit && hit.dist <= radius && (!best || hit.dist < best.dist)) best = { i, ...hit };
      }
      return best;
    }

    /** Point on pipe i near p where a junction would go: on the route, snapped along it. */
    pipeSplitPoint(i, p) {
      const pts = this.route(i);
      if (!pts) return null;
      const hit = nearestOnRoute(pts, p);
      const [a, b] = [pts[hit.seg], pts[hit.seg + 1]];
      if (a[0] === b[0]) return [a[0], Math.max(Math.min(a[1], b[1]), Math.min(Math.max(a[1], b[1]), this.snap(hit.point[1])))];
      return [Math.max(Math.min(a[0], b[0]), Math.min(Math.max(a[0], b[0]), this.snap(hit.point[0]))), a[1]];
    }

    // ---- components
    /** Snap each port's position across its direction by translation. Symbols with incompatible
     * port spacings retain their native artwork; only the remaining endpoints need short joins. */
    portFit(c, tankRefs) {
      const ports = this.portsOf({ ...c, x: 0, y: 0, portAnchors: undefined }, tankRefs);
      const across = (axis) => ports.find((p) => acrossAxes(p.dir).includes(axis))?.point[axis];
      // Tank controls work relative to the body: keep its origin on the grid.
      const anchor = c.type === 'tank' ? [0, 0] : [across(0), across(1)];
      return { ports, anchor };
    }

    /**
     * Put the part at (x, y) with its ports on the grid. A move snaps each port from where it
     * would land (its endpoint under `anchors`, moved along), so ports on one line stay on one;
     * an axis that no port crosses (all of a portless part) snaps its origin. refit (after rotate
     * or mirror) keeps the origin's nearest grid point instead, so a full rotation or a second
     * mirror returns to the start. ports: false only places the origin and keeps the fitted
     * endpoints (a part in a group).
     */
    alignComponent(c, x, y, { grid = this.grid, tankRefs, anchors = c.portAnchors, refit = false, ports: fit = true } = {}) {
      const { ports, anchor } = this.portFit(c, tankRefs);
      const snap = (v) => Math.round(v / grid) * grid;
      const place = (v, a) => {
        if (a === undefined) return snap(v);
        return refit ? snap(v) + Math.ceil(a / grid - 0.5) * grid - a : snap(v + a) - a;
      };
      c.x = place(x, anchor[0]);
      c.y = place(y, anchor[1]);
      if (!fit) return;
      const origin = [c.x, c.y], fitted = {}, seen = new Set(), occupied = new Set();
      const [wanted, base] = refit ? [ports, origin] : [this.portsOf({ ...c, x: 0, y: 0, portAnchors: anchors }, tankRefs), [x, y]];
      for (const [k, p] of ports.entries()) {
        const key = HC.portKey(p);
        if (seen.has(key)) continue; // aliases of the same physical port
        seen.add(key);
        const native = p.point.map((v, i) => v + origin[i]), at = wanted[k].point.map((v, i) => v + base[i]), axes = acrossAxes(p.dir);
        const point = native.map((v, i) => (axes.includes(i) ? snap(at[i]) : v));
        // If two nozzles facing the same way fit the same line, use the next free line along the edge.
        const axis = axes.at(-1), lane = point[axis], toward = at[axis] < lane ? -1 : 1;
        for (let n = 1; n <= 2 * ports.length && occupied.has(`${p.dir}:${point[axis]}`); n++) {
          point[axis] = lane + Math.ceil(n / 2) * (n % 2 ? toward : -toward) * grid;
        }
        occupied.add(`${p.dir}:${point[axis]}`);
        if (!samePoint(native, point)) fitted[key] = point.map((v, i) => v - origin[i]);
      }
      if (Object.keys(fitted).length) c.portAnchors = fitted; else delete c.portAnchors;
    }

    /** Add a part. center: (x, y) is its centre; keepInside: move it onto the drawing area (it is not drawn outside). */
    addComponent(part, x, y, { center = false, keepInside = false } = {}) {
      const [type, variant] = part.split(':');
      if (!Lib.TYPES.includes(type)) throw new Error(`unknown type "${type}"`);
      // The id names the default slots, so pick one whose slots no drawing uses yet:
      // a new part never shares an entity by accident (sharing is typing an existing name).
      const used = this.slotNames();
      const slotsOf = (id) => Lib.deriveSlots({ version: 1, components: [{ id, type, x: 0, y: 0, props: defaultProps(type, id) || {} }] }).keys();
      const id = this.uniqueId(type === 'junction' ? 'tee' : type, (cand) => ![...slotsOf(cand)].some((k) => used.has(k)));
      const c = { id, type, x: 0, y: 0 };
      const props = defaultProps(type, id, variant);
      if (type === 'watersource' && ['mains', 'well', 'cistern'].includes(variant)) props.kind = variant;
      if (type === 'consumer' && HC.CONSUMER_KINDS.includes(variant)) props.kind = variant;
      if (props) c.props = props;
      if (Lib.LINK_TYPES.includes(type)) {
        const self = this._selfTabs(), target = this.tabs().find((t) => !self.includes(t.id));
        if (target) c.props = { tab: target.id, ...c.props };
      }
      if (center && type !== 'junction') {
        const [w, h] = symbolSize(c);
        x -= w / 2; y -= h / 2;
      }
      if (this.grid > 1) this.alignComponent(c, x, y);
      else { c.x = this.snap(x); c.y = this.snap(y); }
      if (keepInside) {
        const b = bbox(c), { width: W, height: H } = this.cur;
        if (isNum(W)) c.x += fitShift(b.x, b.x + b.w, W, this.grid);
        if (isNum(H)) c.y += fitShift(b.y, b.y + b.h, H, this.grid);
      }
      this.edit((d) => { d.components.push(c); });
      this.sel = [`c:${id}`];
      return id;
    }

    /** Components inside a housing frame (fully). */
    contents(housing) {
      const frame = housingFrame(housing);
      return this.components.filter((c) => isObj(c) && c !== housing && c.type !== 'housing' && isNum(c.x) && isNum(c.y) && inside(bbox(c), frame));
    }

    /** Keys (`c:<id>`) of the components that lie completely inside rect {x, y, w, h}: a selection box. */
    componentsIn(rect) {
      return this.components.filter((c) => isObj(c) && isNum(c.x) && isNum(c.y)
        && inside(c.type === 'housing' ? housingFrame(c) : (c.type === 'tank' && tankBody(c)) || bbox(c), rect)).map((c) => `c:${c.id}`);
    }

    /**
     * Start positions for dragging components: the ids, plus everything inside dragged
     * housings, plus bends of pipes that run between two moved components or (placed by
     * you) lie inside a moved housing. Auto bends of pipes with one moved end are dropped
     * once the drag moves. A snapped drag lines up the first entry and moves the rest by its step.
     */
    dragPlan(ids) {
      const moved = new Map();
      const add = (c) => { if (isObj(c) && !moved.has(c.id) && isNum(c.x) && isNum(c.y)) moved.set(c.id, c); };
      for (const id of ids) add(this.component(id));
      const frames = [];
      for (const c of [...moved.values()]) if (c.type === 'housing') { frames.push(housingFrame(c)); this.contents(c).forEach(add); }
      const comps = [...moved.values()].map((c) => ({ id: c.id, x: c.x, y: c.y, portAnchors: c.portAnchors }));
      const pipes = [];
      this.pipes.forEach((p, i) => {
        if (!isObj(p) || !Array.isArray(p.via)) return;
        const n = [p.from, p.to].filter((r) => typeof r === 'string' && moved.has(r.slice(0, r.indexOf('.')))).length;
        const via = p.via.map((q) => ({
          q, drop: isAuto(q) && n === 1,
          move: Array.isArray(q) && (n === 2 || (!isAuto(q) && frames.some((f) => pointIn(q, f)))),
        }));
        if (via.some((v) => v.move || v.drop)) pipes.push({ i, via });
      });
      return { comps, pipes };
    }

    /** Apply a drag delta to a plan (inside a gesture); returns the step every part moved by. */
    applyDrag(plan, dx, dy, snap = true) {
      const [lead] = plan.comps;
      if (!lead) return [0, 0];
      this.edit(() => {
        if (snap) {
          [dx, dy] = [this.snap(dx), this.snap(dy)];
          const c = this.component(lead.id);
          if (c) {
            this.alignComponent(c, lead.x + dx, lead.y + dy, { anchors: lead.portAnchors, ports: plan.comps.length === 1 });
            [dx, dy] = [c.x - lead.x, c.y - lead.y];
          }
        }
        for (const s of plan.comps) {
          const c = this.component(s.id);
          if (c && !(snap && s === lead)) { c.x = s.x + dx; c.y = s.y + dy; }
        }
        for (const s of plan.pipes) {
          const p = this.pipes[s.i];
          if (!isObj(p)) continue;
          const via = s.via.filter((v) => !(v.drop && (dx || dy))).map((v) => (v.move ? shifted(v.q, dx, dy) : v.q));
          if (via.length) p.via = via; else delete p.via;
        }
      });
      return [dx, dy];
    }

    /** Move components by a delta as one step (keyboard nudges, tests). */
    moveBy(ids, dx, dy, { snap = false } = {}) {
      this.applyDrag(this.dragPlan(ids), dx, dy, snap);
    }

    /** Resize only the housing, using the frame at pointer-down and keeping the opposite sides still. */
    resizeHousing(id, frame, edge, dx, dy, { snap = true } = {}) {
      const c = this.component(id);
      if (c?.type !== 'housing') return;
      const grid = snap ? this.grid : 1, min = Math.max(30, grid);
      const coord = (value) => snap ? this.snap(value) : value;
      const lower = (value, limit) => Math.min(coord(value), snap ? Math.floor(limit / grid) * grid : limit);
      const upper = (value, limit) => Math.max(coord(value), snap ? Math.ceil(limit / grid) * grid : limit);
      const west = edge.includes('w'), north = edge.includes('n');
      const { x, y, w, h } = frame;
      const right = x + w, bottom = y + h;
      const left = west ? lower(x + dx, right - min) : x;
      const top = north ? lower(y + dy - 16, bottom - min - 16) + 16 : y;
      const props = {};
      if (west || edge.includes('e')) props.w = (west ? right : upper(right + dx, x + min)) - left;
      if (north || edge.includes('s')) props.h = (north ? bottom : upper(bottom + dy, y + min)) - top;
      this.edit(() => {
        if (west) c.x = left;
        if (north) c.y = top - 16;
        c.props = { ...c.props, ...props };
      });
    }

    /**
     * Delete selected parts and pipes. A deleted tee with exactly two pipes joins them. An open
     * end goes with its pipe.
     */
    deleteSelection() {
      const ids = new Set(this.sel.filter((k) => k.startsWith('c:')).map((k) => k.slice(2)));
      const removed = new Set(this.sel.filter((k) => k.startsWith('p:')).map((k) => +k.slice(2)));
      const touches = ({ from, to }) => [from, to].some((r) => typeof r === 'string' && ids.has(r.slice(0, r.indexOf('.'))));
      const open = this._openEnds();
      this.edit((d) => {
        if (Array.isArray(d.pipes)) {
          const tees = d.components.filter((c) => c?.type === 'junction' && ids.has(c.id));
          const routes = tees.length ? this.prepared().routes : null;
          const next = d.pipes.map((p, i) => ({ p, i, pts: routes?.get(i), from: p?.from, to: p?.to }));
          for (const tee of tees) {
            // Count all attachments, including any pipe explicitly selected for deletion.
            const legs = next.flatMap((entry) => {
              if (!entry) return [];
              const [atFrom, atTo] = teeEnds(entry, tee);
              return atFrom || atTo ? [{ ...entry, atFrom, atTo }] : [];
            });
            if (legs.length !== 2 || legs.some(({ i, pts, atFrom, atTo }) => atFrom === atTo || removed.has(i) || !pts)) continue;
            const [a, b] = legs, joined = joinAtTee(a, b);
            if (!joined) continue;
            next[a.i] = joined;
            next[b.i] = null;
          }
          d.pipes = next.filter((entry) => entry && !removed.has(entry.i) && !touches(entry)).map(({ p }) => p);
        }
        d.components = d.components.filter((c) => !(isObj(c) && ids.has(c.id)));
        this._dropOpenEnds(d, open);
      });
      this.sel = [];
    }

    /**
     * Copy components and the pipes between them. Every slot the copies use gets a fresh
     * name, unique in the layout: "$pump_1" of pump_1 becomes "$pump_2" of pump_2, other
     * slots get a number ("$burner" -> "$burner_2"). Copies that shared a slot still share it.
     */
    duplicate(ids) {
      const clip = this.copy(ids);
      return clip ? this._insert(clip.components, clip.pipes, { offset: 2 * this.grid, fresh: true }) : [];
    }

    /** Components (and the pipes between them) of the current drawing, for paste(). Null if none. */
    copy(ids) {
      const src = ids.map((id) => this.component(id)).filter(Boolean);
      if (!src.length) return null;
      const set = new Set(src.map((c) => c.id));
      const inside = (r) => typeof r === 'string' && set.has(r.slice(0, r.indexOf('.')));
      const pipes = this.pipes.filter((p) => isObj(p) && inside(p.from) && inside(p.to));
      return { source: `${this.docId}:${this.drawingId}`, drawing: this.drawingId, title: String((this.cur && this.cur.title) || this.drawingId || 'the layout'), components: clone(src), pipes: clone(pipes) };
    }

    /**
     * Insert copied components into the current drawing. Into another drawing (or another
     * layout) they keep their ids where free, their position and their slot names, so they
     * show the same entities there. Into the drawing they were copied from, paste works like
     * duplicate(): offset copies with fresh slot names. Returns the new ids.
     */
    paste(clip) {
      if (!isObj(clip) || !Array.isArray(clip.components) || !clip.components.some(isObj)) return [];
      const same = clip.source === `${this.docId}:${this.drawingId}`;
      const comps = clip.components.filter(isObj), pipes = Array.isArray(clip.pipes) ? clip.pipes.filter(isObj) : [];
      if (same) return this._insert(comps, pipes, { offset: 2 * this.grid, fresh: true });
      // Same place as in the source drawing, moved inside this drawing if it would stick out.
      const boxes = comps.filter((c) => isNum(c.x) && isNum(c.y)).map((c) => (c.type === 'housing' ? housingFrame(c) : bbox(c)));
      let dx = 0, dy = 0;
      if (boxes.length) {
        const x0 = Math.min(...boxes.map((b) => b.x)), x1 = Math.max(...boxes.map((b) => b.x + b.w));
        const y0 = Math.min(...boxes.map((b) => b.y)), y1 = Math.max(...boxes.map((b) => b.y + b.h));
        const W = isNum(this.cur.width) ? this.cur.width : Infinity, H = isNum(this.cur.height) ? this.cur.height : Infinity;
        dx = fitShift(x0, x1, W, this.grid); dy = fitShift(y0, y1, H, this.grid);
      }
      return this._insert(comps, pipes, { offset: [dx, dy], fresh: false });
    }

    _insert(src, srcPipes, { offset = 0, fresh = false } = {}) {
      const map = new Map(), copies = [];
      let [dx, dy] = Array.isArray(offset) ? offset : [offset, offset];
      const used = this.slotNames(), freshNames = new Map();
      let fit = fresh && this.grid > 1;
      this.edit((d) => {
        for (const c of src) {
          const copy = clone(c);
          const id = String(c.id || copy.type || 'item');
          // A fresh copy's slots are named after its id ("$pump_2"), so the id must not name a slot in use.
          const own = fresh ? [...slotsIn(c)].filter((k) => k === c.id || k.startsWith(`${c.id}_`)) : [];
          const free = (cand) => own.every((k) => !used.has(cand + k.slice(String(c.id).length)));
          copy.id = fresh || this.component(id) || !c.id || id.includes('.') ? this.uniqueId(id.replace(/_\d+$/, ''), free) : id;
          if (isNum(copy.x)) copy.x += dx;
          if (isNum(copy.y)) copy.y += dy;
          if (fit && isNum(copy.x) && isNum(copy.y)) {
            fit = false;
            this.alignComponent(copy, copy.x, copy.y, { tankRefs: HC.tankSideRefs(srcPipes).get(c.id) ?? [], ports: src.length === 1 });
            [dx, dy] = [copy.x - c.x, copy.y - c.y];
          }
          map.set(c.id, copy.id);
          copies.push(copy);
          d.components.push(copy);
        }
        const origs = [...map.keys()].sort((a, b) => b.length - a.length);
        const slot = (s) => {
          if (!fresh) return s;
          if (freshNames.has(s)) return freshNames.get(s);
          const o = origs.find((id) => s === id || s.startsWith(`${id}_`));
          const base = o ? map.get(o) + s.slice(o.length) : s;
          let name = base;
          for (let n = 2; used.has(name); n++) name = `${base}_${n}`;
          used.add(name);
          freshNames.set(s, name);
          return name;
        };
        for (const copy of copies) {
          if (isObj(copy.props)) copy.props = Object.fromEntries(Object.entries(copy.props).map(([k, x]) => [k, Lib.staticProp(copy, k) ? x : renameSlots(x, slot)]));
          else if ('props' in copy) copy.props = renameSlots(copy.props, slot);
          if (typeof copy.more === 'string') copy.more = slot(copy.more);
        }
        const re = (r) => (typeof r === 'string' && map.has(r.slice(0, r.indexOf('.'))) ? map.get(r.slice(0, r.indexOf('.'))) + r.slice(r.indexOf('.')) : null);
        for (const p of srcPipes) {
          if (!isObj(p) || !re(p.from) || !re(p.to)) continue;
          const copy = { ...renameSlots(clone(p), slot), from: re(p.from), to: re(p.to) };
          if (Array.isArray(copy.via)) copy.via = copy.via.map((q) => shifted(q, dx, dy));
          if (Array.isArray(copy.pts)) copy.pts = copy.pts.map((q) => shifted(q, dx, dy));
          if (!Array.isArray(d.pipes)) d.pipes = [];
          d.pipes.push(copy);
        }
      });
      this.sel = [...map.values()].map((id) => `c:${id}`);
      return [...map.values()];
    }

    rotate(id) {
      const c = this.component(id);
      if (!canRotate(c)) return false;
      const dirs = ['right', 'down', 'left', 'up'];
      const dir = c.props?.dir;
      this.setProp(id, 'dir', dirs[(Math.max(0, dirs.indexOf(dir)) + 1) % 4]);
      return true;
    }

    mirror(id) {
      const c = this.component(id);
      if (!canMirror(c)) return false;
      if (c.type === 'boiler') this.setProp(id, 'side', c.props?.side === 'left' ? 'right' : 'left');
      else this.setProp(id, 'mirror', c.props?.mirror ? undefined : true);
      return true;
    }

    /**
     * Move the label of part id so its centre sits at point (drawing coordinates), snapped to
     * the grid unless snap is false. Stores the offset from the symbol centre at 100% in
     * labelAt and drops labelPos. Returns the stored offset, or null when there is no label.
     */
    moveLabel(id, point, { snap = true } = {}) {
      const c = this.component(id);
      if (!partLabel(c)) return null;
      const [w, h] = symbolSize(c);
      const scale = HC.symbolScale(c);
      const [x, y] = snap ? point.map((v) => this.snap(v)) : point;
      const at = [x - c.x - w / 2, y - c.y - h / 2].map((v) => +(v / scale).toFixed(scale === 1 ? 2 : 6));
      this.edit(() => {
        c.props.labelAt = at;
        delete c.props.labelPos;
      });
      return at;
    }

    /** Put the label of part id on a named side (undefined = the default, below); drops a dragged position. */
    setLabelPos(id, side) {
      const c = this.component(id);
      if (!c) return;
      this.edit(() => {
        if (!isObj(c.props)) c.props = {};
        if (side === undefined) delete c.props.labelPos; else c.props.labelPos = side;
        delete c.props.labelAt;
      });
    }

    /**
     * Change the Type of a zone valve or inline valve. Another valve family turns a zone valve
     * into a `valve` (open -> position, motor -> actuator); zone turns a valve back when
     * valveTypeField offers it. The id, bindings, rotation and motor side stay; the part moves
     * only when its ports would (a left-pointing valve mirrors instead of turning), so every
     * pipe end stays where it is. One undo step. Returns false when nothing could change.
     */
    setValveType(id, value) {
      const c = this.component(id);
      if (!c || (c.type !== 'valve2' && c.type !== 'valve')) return false;
      const zone = value === undefined ? c.type === 'valve2' : value === ZONE_VALVE;
      if (c.type === 'valve' && !zone) { this.setProp(id, 'type', value); return true; }
      if (c.type === 'valve2' && zone) return true;
      if (!zone && !HC.VALVE_TYPES.includes(value)) return false;
      const props = zone ? valveToZoneProps(c.props) : zoneToValveProps(c.props, value);
      if (!props) return false;
      this.edit(() => {
        const next = { ...c, type: zone ? 'valve2' : 'valve', props };
        // Use local coordinates directly: subtracting the origin from a fractional world
        // point can change the native key used to look up a scaled port's anchor.
        const native = (part) => new Map(HC.portNames(part).map((n) => [n, HC.resolvePort({ ...part, x: 0, y: 0, portAnchors: undefined }, n)]));
        const before = native(c), after = native(next);
        const delta = (a, b) => +(a - b).toFixed(9);
        const shifts = [...before].map(([n, p]) => p && after.get(n) && p.point.map((v, i) => delta(v, after.get(n).point[i])));
        const [dx, dy] = shifts.length && shifts.every((d) => d && d[0] === shifts[0][0] && d[1] === shifts[0][1]) ? shifts[0] : [0, 0];
        if (isObj(c.portAnchors)) {
          // Keep each fitted pipe end where it was: re-key it by the new native port.
          const anchors = {};
          for (const [n, p] of before) {
            const a = p && c.portAnchors[HC.portKey(p)];
            const q = after.get(n);
            if (!Array.isArray(a) || !q) continue;
            const fitted = [delta(a[0], dx), delta(a[1], dy)];
            if (fitted[0] !== q.point[0] || fitted[1] !== q.point[1]) anchors[HC.portKey(q)] = fitted;
          }
          if (Object.keys(anchors).length) c.portAnchors = anchors; else delete c.portAnchors;
        }
        c.type = next.type;
        c.props = props;
        if (isNum(c.x) && isNum(c.y)) { c.x += dx; c.y += dy; }
      });
      return true;
    }

    /** Set a prop by path (array or dotted string); undefined deletes it. */
    setProp(id, path, value) {
      const c = this.component(id);
      if (!c) return;
      const keys = Array.isArray(path) ? path : String(path).split('.');
      const [key] = keys;
      const vesselShape = c.type === 'vessel' && ['orientation', 'portSide'].includes(key);
      const sourceShape = c.type === 'watersource' && (key === 'kind' || (key === 'outlets' && c.props?.kind === 'well'));
      const portShape = keys.length === 1 && c.type !== 'tank' && (
        vesselShape || sourceShape || ['dir', 'mirror', 'side', 'connect'].includes(key) || (key === 'w' && c.type === 'gate')
      );
      const sides = key === 'orientation' && vesselShape ? HC.vesselSides
        : key === 'dir' && (HC.isPositionValve(c.type) || ['valve2', 'valve3', 'mixer'].includes(c.type)) ? (p) => HC.motorSides(c.type, p) : null;
      const sideProp = vesselShape ? 'portSide' : 'motorSide';
      this.edit(() => {
        if (!isObj(c.props)) c.props = {};
        let o = c.props;
        for (const k of keys.slice(0, -1)) {
          if (o[k] == null || typeof o[k] !== 'object') o[k] = {};
          o = o[k];
        }
        const last = keys.at(-1);
        const changed = o[last] !== value;
        const sideIndex = portShape && changed && sides ? sides(o).indexOf(o[sideProp]) : -1;
        const pose = portShape && changed ? HC.labelPose(c.type, c.props) : null;
        if (value === undefined) { if (Array.isArray(o)) o.splice(+last, 1); else delete o[last]; } else o[last] = value;
        if (sideIndex >= 0) o[sideProp] = sides(o)[sideIndex];
        if (pose) turnLabel(c, pose, HC.labelPose(c.type, c.props));
        if (portShape && changed && isNum(c.x) && isNum(c.y)) {
          if (this.grid > 1) this.alignComponent(c, c.x, c.y, { refit: true });
          else delete c.portAnchors;
        }
      });
    }
    getProp(id, path) {
      const c = this.component(id);
      let o = c && c.props;
      for (const k of Array.isArray(path) ? path : String(path).split('.')) { if (o == null || typeof o !== 'object') return undefined; o = o[k]; }
      return o;
    }

    /**
     * Step a position or size prop (see positionSpec) one grid unit, or 1 unit with pixel.
     * from: the value to step from (e.g. typed but not yet applied); default the current one.
     * Returns the new value, or undefined when the prop is not steppable.
     */
    stepProp(id, path, dir, { pixel = false, from, grid = this.grid, precision = this.precision } = {}) {
      const spec = positionSpec(this.component(id), path);
      if (!spec) return undefined;
      const v = stepValue(from !== undefined ? from : this.getProp(id, path), dir, spec, { grid, pixel, precision });
      if (Array.isArray(path) ? path[0] === 'sensorPos' : String(path).startsWith('sensorPos.')) {
        this.setSensorFraction(id, String(Array.isArray(path) ? path[1] : String(path).split('.')[1]), v);
      } else this.setProp(id, path, v);
      return v;
    }

    /** Step a component's x or y to the next grid line (or by 1 with pixel). */
    stepField(id, key, dir, { pixel = false, from, grid = this.grid } = {}) {
      const c = this.component(id);
      if (!c || (key !== 'x' && key !== 'y')) return undefined;
      const start = isNum(from) ? from : c[key];
      if (pixel || !(grid > 0) || this.grid <= 1 || !isNum(c.x) || !isNum(c.y)) {
        const v = stepValue(start, dir, { kind: 'coord', def: 0 }, { grid, pixel });
        this.setField(id, key, v);
        return v;
      }
      const offset = this.portFit(c).anchor[key === 'x' ? 0 : 1] ?? 0;
      const v = gridStep(start + offset, dir, grid) - offset;
      this.edit(() => this.alignComponent(c, key === 'x' ? v : c.x, key === 'y' ? v : c.y, { grid }));
      return c[key];
    }

    /** Set a tank sensor height (fraction of the body; undefined = default). Drops an empty sensorPos. */
    setSensorFraction(id, key, f) {
      const c = this.component(id);
      if (!c) return;
      const pos = isObj(c.props) && isObj(c.props.sensorPos) ? { ...c.props.sensorPos } : {};
      if (f === undefined) delete pos[key]; else pos[key] = f;
      this.setProp(id, 'sensorPos', Object.keys(pos).length ? pos : undefined);
    }

    /**
     * Move a tank sensor to drawing height y (a drag): snapped to the grid unless snap is
     * false, kept inside the tank body. Stores the height as sensorPos[key]; returns it.
     */
    dragSensor(id, key, y, { snap = true } = {}) {
      const c = this.component(id), body = c && c.type === 'tank' ? tankBody(c) : null;
      if (!body || !isNum(y) || !Object.hasOwn(HC.tankDefaults.sensorPos, key)) return null;
      const at = clampToGrid(snap ? this.snap(y) : y, body.y, body.y + body.h, snap ? this.grid : 0);
      const f = roundFraction((at - body.y) / body.h, this.fracDigits(snap));
      if (this.getProp(id, ['sensorPos', key]) !== f) this.setSensorFraction(id, key, f);
      return f;
    }

    /**
     * Drag a tank part (a handle key of tankHandles: 'top' | 'mid' | 'bottom' sensor,
     * 'coil1'…, 'heater'). y is the new height of the part's anchor in drawing coordinates
     * (sensor and heating rod: their centre line; coil: its top, the in port). It snaps
     * to the grid unless snap is false and stays inside the tank body (a coil with all its
     * turns). x, when given, is the new position of a coil's or heating rod's side edge (its
     * tankHandles edge plus the pointer's horizontal movement): left or right of the body's
     * centre picks the side, so only a sideways drag across the centre switches sides.
     * Returns {f, side} as stored, or null. An off-grid height (snap off) is rounded to the
     * precision.
     */
    dragTankPart(id, key, y, { snap = true, x } = {}) {
      const c = this.component(id), h = tankHandles(c).find((q) => q.key === key);
      if (!h || !isNum(y)) return null;
      if (h.kind === 'sensor') {
        const f = this.dragSensor(id, key, y, { snap });
        return f == null ? null : { f };
      }
      const body = tankBody(c), lo = body.y, hi = body.y + body.h - (h.extent || 0);
      const at = clampToGrid(snap ? this.snap(y) : y, lo, Math.max(lo, hi), snap ? this.grid : 0);
      const f = roundFraction((at - body.y) / body.h, this.fracDigits(snap));
      const side = isNum(x) ? (x < body.x + body.w / 2 ? 'left' : 'right') : h.side;
      const base = h.kind === 'coil' ? ['coils', h.n] : ['heater'];
      const cur = this.getProp(id, base);
      if (!isObj(cur)) return null;
      const next = { ...cur, y: f };
      if (side !== h.side) next.side = side;
      if (next.y !== cur.y || next.side !== cur.side) this.setProp(id, base, next);
      return { f, side };
    }

    /** A legacy or named tank connection, with the position stepper's coordinate span. */
    tankPort(ref) {
      const dot = typeof ref === 'string' ? ref.indexOf('.') : -1;
      const c = dot > 0 ? this.component(ref.slice(0, dot)) : null;
      const body = c?.type === 'tank' ? tankBody(c) : null;
      let name = body && ref.slice(dot + 1);
      const p = name && HC.tankConnection(name, c.props?.ports);
      if (!p) return null;
      if (!name.startsWith('port.')) {
        // Match the nozzle the canvas and the port list show for this inline pipe end.
        const canonical = this.tankSideRefs(c.id).find((n) => sameNozzle(p, HC.tankConnection(n)));
        if (canonical) {
          name = canonical;
          ref = `${c.id}.${name}`;
        }
      }
      const [origin, span] = sideSpan(body, p.side);
      return { ...p, ref, id: c.id, name, legacy: !name.startsWith('port.'), spec: { kind: 'frac', def: p.at, origin, span } };
    }

    /** Add a named connection. Its identity is stable when its geometry changes. */
    addTankPort(id, p) {
      const c = this.component(id), body = c?.type === 'tank' && tankBody(c);
      if (!body) return null;
      if (p === undefined) {
        const used = this.portsOf(c);
        const free = (side, at, clearance) => {
          const { point } = HC.resolvePort(c, `${side}@${at}`);
          return used.every((q) => Math.hypot(q.point[0] - point[0], q.point[1] - point[1]) > clearance);
        };
        // Prefer a grid line near the middle of a side, clear of the other nozzles.
        for (const f of [0.5, 0.35, 0.65, 0.2, 0.8]) {
          for (const side of HC.TANK_SIDES) {
            const [origin, span] = sideSpan(body, side), at = this.snapTankFraction(origin + span * f, origin, span);
            if (free(side, at, 12)) { p = { side, at: Number(at) }; break; }
          }
          if (p) break;
        }
        if (!p) for (const side of HC.TANK_SIDES) {
          const [origin, span] = sideSpan(body, side);
          for (let k = Math.ceil(origin / this.grid); k * this.grid <= origin + span; k++) {
            const at = fraction((k * this.grid - origin) / span, this.fracDigits());
            if (free(side, at, EPS)) { p = { side, at: Number(at) }; break; }
          }
          if (p) break;
        }
      }
      if (!HC.tankConnection('port.new', { new: p })) return null;
      const ports = isObj(c.props?.ports) ? c.props.ports : {};
      let n = 1;
      while (Object.hasOwn(ports, `p${n}`)) n++;
      const key = `p${n}`;
      this.setProp(id, 'ports', { ...ports, [key]: p });
      return `${id}.port.${key}`;
    }

    /** Editing a legacy connection promotes it once, updating every attached pipe in the same undo step. */
    editTankPort(ref, changes, { precision, snap = false } = {}) {
      const p = this.tankPort(ref);
      if (!p) return null;
      const old = p.legacy ? { side: p.side, at: p.at } : this.getProp(p.id, ['ports', p.name.slice(5)]);
      const next = { ...old, ...changes };
      if (!HC.tankConnection('port.new', { new: next })) return null;
      if (snap && next.side !== old.side) {
        const [origin, span] = sideSpan(tankBody(this.component(p.id)), next.side);
        next.at = Number(this.snapTankFraction(origin + span * next.at, origin, span));
      }
      if ('at' in changes && precision != null) next.at = +next.at.toFixed(precision);
      for (const k of ['label', 'direction']) if (next[k] === undefined || next[k] === '') delete next[k];
      if (toJson(old) === toJson(next)) return p.ref;
      const refs = this.tankPortRefs(p);
      return this.edit(() => {
        const named = p.legacy ? this.addTankPort(p.id, next) : p.ref;
        if (!p.legacy) this.setProp(p.id, ['ports', p.name.slice(5)], next);
        for (const pipe of this.pipes) {
          if (!isObj(pipe)) continue;
          const ends = ['from', 'to'].filter((end) => refs.has(pipe[end]));
          if (!ends.length) continue;
          for (const end of ends) pipe[end] = named;
          if (this._gesture != null && hasAuto(pipe) && (old.side !== next.side || old.at !== next.at)) dropAuto(pipe);
        }
        return named;
      });
    }

    dragTankPort(ref, point, { snap = true } = {}) {
      const p = this.tankPort(ref), c = p && this.component(p.id), edge = c && tankEdge(c, point);
      if (!edge) return null;
      const [origin, span, axis] = sideSpan(tankBody(c), edge.side);
      const at = snap ? Number(this.snapTankFraction(point[axis], origin, span)) : roundFraction(edge.at, this.fracDigits(false));
      return this.editTankPort(ref, { side: edge.side, at });
    }

    stepTankPort(ref, dir, { pixel = false, from, grid = this.grid } = {}) {
      const p = this.tankPort(ref);
      if (!p) return null;
      const onGrid = !pixel && grid > 0;
      let f = from ?? p.at;
      if (onGrid) {
        // A stored rounded fraction can sit slightly off the grid line it was snapped to.
        const { origin, span } = p.spec, line = Math.round((origin + span * f) / grid) * grid;
        const exact = (line - origin) / span;
        if (exact >= 0 && exact <= 1 && roundFraction(exact, this.precision) === f) f = exact;
      }
      return this.editTankPort(ref, { at: stepValue(f, dir, p.spec, { grid, pixel, precision: this.precision }) });
    }

    /** Stored refs of one nozzle: a named port's own ref, or every spelling of an inline connection. */
    tankPortRefs(p) {
      const refs = new Set([p.ref]);
      if (p.legacy) for (const name of this.tankSideRefs(p.id)) if (sameNozzle(p, HC.tankConnection(name))) refs.add(`${p.id}.${name}`);
      return refs;
    }

    tankPipesForPorts(ports) {
      return this.pipesForPortRefs(ports.flatMap((ref) => {
        const p = this.tankPort(ref);
        return p ? [...this.tankPortRefs(p)] : [ref];
      }));
    }

    /** Attached pipe indices, including old point-based routes that end on a port. */
    pipesForPortRefs(ports) {
      const refs = new Set(ports);
      const points = [...refs].map((r) => this.resolveRef(r)?.point).filter(Boolean);
      const indices = new Set();
      this.pipes.forEach((pipe, i) => {
        if (refs.has(pipe?.from) || refs.has(pipe?.to)) indices.add(i);
        else if (pipe?.pts) {
          const route = this.route(i);
          if (route && points.some((pt) => samePoint(pt, route[0]) || samePoint(pt, route.at(-1)))) indices.add(i);
        }
      });
      return indices;
    }

    wellOutletPipes(id, count) {
      const c = this.component(id);
      if (c?.type !== 'watersource' || c.props?.kind !== 'well') return new Set();
      return this.pipesForPortRefs(HC.portNames(c).slice(count).map((name) => `${id}.${name}`));
    }

    _dropWellOutletPipes(d, attached) {
      if (!attached.size) return;
      const open = this._openEnds();
      d.pipes = d.pipes.filter((_, i) => !attached.has(i));
      this._dropOpenEnds(d, open);
    }

    /** Later outlets can be removed without renaming any surviving ports. */
    setWellOutletCount(id, count, { removePipes = false } = {}) {
      const c = this.component(id);
      if (c?.type !== 'watersource' || c.props?.kind !== 'well' || !HC.validWellOutlets(count)) return false;
      const attached = this.wellOutletPipes(id, count);
      if (attached.size && !removePipes) return false;
      this.edit((d) => {
        this._dropWellOutletPipes(d, attached);
        this.setProp(id, 'outlets', count);
      });
      return true;
    }

    setWaterSourceKind(id, kind, { removePipes = false } = {}) {
      const c = this.component(id);
      if (c?.type !== 'watersource') return false;
      const attached = kind !== 'well' ? this.wellOutletPipes(id, 1) : new Set();
      if (attached.size && !removePipes) return false;
      this.edit((d) => {
        this._dropWellOutletPipes(d, attached);
        if (kind === 'well' && c.props?.kind !== 'well' && c.props?.outlets === undefined && c.props?.pumpOn === undefined) {
          this.setProp(id, 'outlets', 1);
        }
        this.setProp(id, 'kind', kind);
      });
      return true;
    }

    /** The caller must explicitly allow removal of pipes along with the port. */
    removeTankPort(ref, { removePipes = false } = {}) {
      const p = this.tankPort(ref);
      if (!p) return false;
      const attached = this.tankPipesForPorts([ref]);
      if ((attached.size && !removePipes) || (p.legacy && !attached.size)) return false;
      this.edit((d) => {
        if (attached.size) d.pipes = d.pipes.filter((_, i) => !attached.has(i));
        if (!p.legacy) {
          const ports = { ...this.getProp(p.id, 'ports') };
          delete ports[p.name.slice(5)];
          this.setProp(p.id, 'ports', Object.keys(ports).length ? ports : undefined);
        }
      });
      return true;
    }

    /** Remove a coil and its ports without reassigning pipes to a different coil. */
    removeTankCoil(id, index, { removePipes = false } = {}) {
      const c = this.component(id), coils = c?.props?.coils;
      if (c?.type !== 'tank' || !Array.isArray(coils) || !Number.isInteger(index) || !Object.hasOwn(coils, index)) return false;
      const refs = [`${id}.coil${index + 1}.in`, `${id}.coil${index + 1}.out`];
      const attached = this.tankPipesForPorts(refs);
      if (attached.size && !removePipes) return false;
      const body = tankBody(c), next = [];
      const remap = new Map();
      coils.forEach((coil, n) => {
        if (n === index) return;
        const newIndex = next.length;
        for (const end of ['in', 'out']) remap.set(`${id}.coil${n + 1}.${end}`, `${id}.coil${newIndex + 1}.${end}`);
        if (body && isObj(coil)) {
          const oldDefault = HC.tankDefaults.coil(body.h, coils.length, n);
          const newDefault = HC.tankDefaults.coil(body.h, coils.length - 1, newIndex);
          coil = { ...coil };
          for (const k of ['y', 'turns', 'pitch']) {
            if (oldDefault[k] !== newDefault[k] && (k === 'y' ? coil[k] == null : !coil[k])) coil[k] = oldDefault[k];
          }
        }
        next.push(coil);
      });
      this.edit((d) => {
        d.pipes = this.pipes.filter((_, i) => !attached.has(i));
        for (const pipe of d.pipes) for (const end of ['from', 'to']) if (remap.has(pipe?.[end])) pipe[end] = remap.get(pipe[end]);
        this.setProp(id, 'coils', next.length ? next : undefined);
      });
      return true;
    }

    removeTankHeater(id, { removePipes = false } = {}) {
      const c = this.component(id);
      if (c?.type !== 'tank' || !isObj(c.props?.heater)) return false;
      const attached = this.tankPipesForPorts([`${id}.heater`]);
      if (attached.size && !removePipes) return false;
      this.edit((d) => {
        if (attached.size) d.pipes = d.pipes.filter((_, i) => !attached.has(i));
        this.setProp(id, 'heater', undefined);
      });
      return true;
    }

    /** Resize fixed-size artwork and refit its ports in the same undo step. */
    setScale(id, value) {
      const c = this.component(id);
      if (!HC.canScale(c) || (value !== undefined && !HC.validScale(value))) return;
      const scale = value === 100 ? undefined : value;
      if (c.scale === scale) return;
      this.edit(() => {
        const before = HC.symbolScale(c);
        if (scale === undefined) delete c.scale; else c.scale = scale;
        if (before === HC.symbolScale(c)) return;
        delete c.portAnchors;
        if (this.grid > 1 && isNum(c.x) && isNum(c.y)) this.alignComponent(c, c.x, c.y, { refit: true });
      });
    }

    /** Set a top-level component field (x, y, more, props); undefined deletes it. */
    setField(id, key, value) {
      const c = this.component(id);
      if (!c || key === 'id' || key === 'type') return;
      this.edit(() => { if (value === undefined) delete c[key]; else c[key] = value; });
    }

    /** Rename a component and every pipe end that refers to it. Returns an error text or null. */
    rename(oldId, newId) {
      newId = String(newId || '').trim();
      if (newId === oldId) return null;
      if (!newId) return 'The id must not be empty.';
      if (newId.includes('.')) return 'The id must not contain ".".';
      if (this.component(newId)) return `"${newId}" is already used.`;
      const c = this.component(oldId);
      if (!c) return `No component "${oldId}".`;
      this.edit(() => {
        c.id = newId;
        for (const p of this.pipes) for (const end of ['from', 'to']) {
          if (isObj(p) && typeof p[end] === 'string' && p[end].startsWith(`${oldId}.`)) p[end] = newId + p[end].slice(oldId.length);
        }
      });
      this.sel = this.sel.map((k) => (k === `c:${oldId}` ? `c:${newId}` : k));
      return null;
    }

    /** Set a layout key: header and slot labels on the project (all tabs), anything else on the current drawing. */
    setLayout(key, value) {
      this.edit((d) => {
        const o = Lib.PROJECT_KEYS.includes(key) || ['home', 'tabs'].includes(key) ? this.doc : d;
        if (value === undefined) delete o[key]; else o[key] = value;
      });
    }

    /** Shift everything so the content starts at `margin`, and size the drawing to fit. */
    fitToContent(margin = 20) {
      const boxes = this.components.filter((c) => isObj(c) && isNum(c.x) && isNum(c.y)).map(bbox);
      for (const pts of this.prepared().routes.values()) for (const [x, y] of pts) boxes.push({ x, y, w: 0, h: 0 });
      if (!boxes.length) return;
      const x0 = Math.min(...boxes.map((b) => b.x)), y0 = Math.min(...boxes.map((b) => b.y));
      const x1 = Math.max(...boxes.map((b) => b.x + b.w)), y1 = Math.max(...boxes.map((b) => b.y + b.h));
      const dx = this.snap(margin - x0), dy = this.snap(margin - y0);
      this.edit((d) => {
        for (const c of d.components) if (isObj(c) && isNum(c.x) && isNum(c.y)) { c.x += dx; c.y += dy; }
        for (const p of this.pipes) {
          if (!isObj(p)) continue;
          for (const key of ['via', 'pts']) if (Array.isArray(p[key])) p[key] = p[key].map((q) => shifted(q, dx, dy));
        }
        d.width = Math.ceil(x1 + dx + margin);
        d.height = Math.ceil(y1 + dy + margin);
      });
    }

    // ---- pipes
    /** Connect two port references. Returns the pipe index, or -1 if not possible. */
    connect(fromRef, toRef) {
      if (!fromRef || !toRef || fromRef === toRef || !this.resolveRef(fromRef) || !this.resolveRef(toRef)) return -1;
      const dup = this.pipes.findIndex((p) => isObj(p) && ((p.from === fromRef && p.to === toRef) || (p.from === toRef && p.to === fromRef)));
      if (dup >= 0) return dup;
      const pipe = { from: fromRef, to: toRef };
      if (this.isWire(fromRef) || this.isWire(toRef)) pipe.kind = 'wire';
      const i = this.edit((d) => { if (!Array.isArray(d.pipes)) d.pipes = []; d.pipes.push(pipe); return d.pipes.length - 1; });
      this.sel = [`p:${i}`];
      return i;
    }

    /**
     * Split pipe i with a new junction at a point on its route. Both halves keep the
     * pipe's other fields; bends go to the half they lie on, and the route's corners are
     * added as auto bends, so the halves draw the same route until an end moves.
     * Returns the junction id.
     */
    splitPipe(i, point) {
      const p = this.pipes[i], pts = this.route(i);
      if (!isObj(p) || !pts) return null;
      const at = along(pts, point);
      if (at == null || at <= 0 || at >= along(pts, pts.at(-1))) return null;
      const id = this.uniqueId('tee'), ref = `${id}.port`;
      const first = clone(p), second = clone(p);
      if (Array.isArray(p.pts)) {
        let d = 0, k = 1;
        for (; k < pts.length; k++) { const l = segLen(pts[k - 1], pts[k]); if (d + l >= at) break; d += l; }
        first.pts = [...pts.slice(0, k), point].filter((q, n, a) => !n || !samePoint(q, a[n - 1]));
        second.pts = [point, ...pts.slice(k)].filter((q, n, a) => !n || !samePoint(q, a[n - 1]));
      } else {
        first.to = ref; second.from = ref;
        const bends = [...(Array.isArray(p.via) ? p.via.map((q) => [...q]) : []), ...pts.slice(1, -1).map((q) => [q[0], q[1], AUTO])]
          .map((q) => [along(pts, q) ?? 0, q]).sort((x, y) => x[0] - y[0])
          .filter(([, q], n, all) => !n || !samePoint(q, all[n - 1][1]));
        const a = bends.filter(([d]) => d < at).map(([, q]) => q), b = bends.filter(([d]) => d > at).map(([, q]) => q);
        if (a.length) first.via = a; else delete first.via;
        if (b.length) second.via = b; else delete second.via;
      }
      this.edit((d) => {
        d.components.push({ id, type: 'junction', x: point[0], y: point[1] });
        d.pipes.splice(i, 1, first, second);
      });
      this.sel = [`c:${id}`];
      return id;
    }

    /** Connect a port to a point on pipe i through a new junction, as one undo step. */
    connectToPipe(ref, i, point) {
      return this.edit(() => {
        const id = this.splitPipe(i, point);
        if (!id) return -1;
        return this.connect(ref, `${id}.port`);
      });
    }

    /**
     * Run a pipe from a port to a free point: it ends at a new junction there (snapped to the
     * grid unless snap is false), drawn as an open end (a pipe that goes on but is not
     * connected). One undo step; returns the pipe index, or -1 (also when the point lands on
     * the port itself).
     */
    connectToPoint(ref, point, { snap = true } = {}) {
      const from = this.resolveRef(ref);
      if (!from || !Array.isArray(point) || point.length !== 2 || !point.every(isNum)) return -1;
      const [x, y] = point.map((v) => (snap ? this.snap(v) : Math.round(v)));
      if (samePoint([x, y], from.point)) return -1;
      const id = this.uniqueId('end');
      return this.edit((d) => {
        d.components.push({ id, type: 'junction', x, y });
        const i = this.connect(ref, `${id}.port`);
        if (i < 0) d.components.pop();
        return i;
      });
    }

    /** Ids of junctions with exactly one pipe end (open ends); none while an absolute pipe may end at one. */
    _openEnds() {
      const n = new Map();
      for (const q of this.pipes) {
        if (!isObj(q)) continue;
        if (Array.isArray(q.pts)) return new Set();
        for (const r of [q.from, q.to]) if (typeof r === 'string') n.set(r, (n.get(r) || 0) + 1);
      }
      return new Set(this.components.filter((c) => isObj(c) && c.type === 'junction' && n.get(`${c.id}.port`) === 1).map((c) => c.id));
    }
    /** Inside an edit: remove the open ends in open (_openEnds before the edit) that no pipe uses any more. */
    _dropOpenEnds(d, open) {
      if (!open.size) return;
      const used = new Set(this.pipes.flatMap((q) => (isObj(q) ? [q.from, q.to] : [])));
      d.components = d.components.filter((c) => !(isObj(c) && open.has(c.id) && !used.has(`${c.id}.port`)));
    }

    /** Move one end of a port pipe to another port. An open end it leaves behind goes away. */
    reconnect(i, end, ref) {
      const p = this.pipes[i];
      if (!isObj(p) || p.pts || (end !== 'from' && end !== 'to') || !this.resolveRef(ref) || p[end === 'from' ? 'to' : 'from'] === ref) return false;
      const open = this._openEnds();
      this.edit((d) => { p[end] = ref; this._dropOpenEnds(d, open); });
      return true;
    }

    reverse(i) {
      const p = this.pipes[i];
      if (!isObj(p)) return;
      this.edit(() => {
        if (Array.isArray(p.pts)) p.pts.reverse();
        else {
          [p.from, p.to] = [p.to, p.from];
          if (Array.isArray(p.via)) p.via.reverse();
        }
      });
    }

    /** Set or (value undefined) remove a pipe field. An open end that from/to leaves behind goes away. */
    setPipe(i, key, value) {
      const p = this.pipes[i];
      if (!isObj(p)) return;
      const open = this._openEnds();
      this.edit((d) => { if (value === undefined) delete p[key]; else p[key] = value; this._dropOpenEnds(d, open); });
    }

    /** Index at which a bend dragged out of route segment `seg` joins the via list. */
    viaIndexForSegment(i, seg) {
      const p = this.pipes[i], pts = this.route(i);
      if (!isObj(p) || !pts) return 0;
      const via = Array.isArray(p.via) ? p.via : [];
      const at = along(pts, pts[seg]) + 0.5;
      return via.filter((q) => (along(pts, q) ?? Infinity) < at).length;
    }
    insertVia(i, k, point) { this.edit(() => { const p = this.pipes[i]; if (!Array.isArray(p.via)) p.via = []; p.via.splice(k, 0, point); }); }
    moveVia(i, k, point) {
      const q = this.pipes[i].via[k];
      if (Array.isArray(q) && samePoint(q, point)) return;
      this.edit(() => { this.pipes[i].via[k] = point; });
    }
    removeVia(i, k) {
      this.edit(() => {
        const p = this.pipes[i];
        p.via.splice(k, 1);
        if (!p.via.length) delete p.via;
      });
    }
  }

  // ------------------------------------------------------------------ test mode
  // Fake slot values, so pumps and valves can be switched to try both automatic flow
  // and explicit "active" expressions. Values are internal units, like the panel's.
  const ENUMS = { path: ['A', 'B'], mode: ['off', 'heat', 'defrost'], burnPhase: ['heating up', 'burning', 'burning out'] };
  const HIGH = { percent: 100, power: 2000, pressure: 1.5, number: 10, waterRate: 12 };
  const FREE = { percent: 70, power: 1500, pressure: 1.5, number: 3, waterVolume: 128.437, waterRate: 6.4 };
  const METER_VOLUMES = { reading: FREE.waterVolume, today: 0.148, month: 4.28 };
  const CONTROL = {
    pump: ['on', 'speed'], valve3: ['path'], valve2: ['open'], valve: ['position'], anglevalve: ['position'],
    mixer: ['pos'], boiler: ['on', 'flow'], heatpump: ['mode'],
    tap: ['flow'], gate: ['flow'], watersource: ['open', 'pumpOn'], meter: ['flow'], consumer: ['active', 'flow'], filter: ['active'], hx: ['primary', 'secondary'], collector: ['flow', 'sun'], pv: ['power', 'sun'], regulator: ['power'],
    tank: ['heater.power', 'heater.on'], radiator: ['flow'], vessel: ['p'], gauge: ['p'], badge: ['t'],
  };

  function firstSlot(v) {
    if (typeof v === 'string') return v[0] === '$' ? v.slice(1) : null;
    if (Array.isArray(v)) { for (const x of v) { const s = firstSlot(x); if (s) return s; } return null; }
    if (!isObj(v)) return null;
    if (typeof v.$ === 'string') return v.$;
    for (const x of Object.values(v)) { const s = firstSlot(x); if (s) return s; }
    return null;
  }

  /** How each slot is compared in the layout: map keys, eq values, numeric thresholds, and the props it feeds. */
  function slotUsage(L) {
    const use = new Map();
    const get = (k) => { if (!use.has(k)) use.set(k, { keys: new Set(), eqs: new Set(), gt: new Set(), lt: new Set(), scales: new Set(), enums: new Set(), props: new Set() }); return use.get(k); };
    const walk = (v, prop) => {
      if (typeof v === 'string') {
        if (v[0] !== '$') return;
        const u = get(v.slice(1));
        if (prop) u.props.add(prop);
        if (ENUMS[prop]) ENUMS[prop].forEach((e) => u.enums.add(e));
        return;
      }
      if (Array.isArray(v)) { v.forEach((x) => walk(x, prop)); return; }
      if (!isObj(v)) return;
      if (typeof v.$ === 'string') {
        const u = get(v.$);
        if (prop) u.props.add(prop);
        if (isObj(v.map)) Object.keys(v.map).forEach((k) => u.keys.add(k));
        if (v.eq !== undefined) u.eqs.add(v.eq);
        const scale = isNum(v.scale) && v.scale > 0 ? v.scale : 1;
        if (scale !== 1) u.scales.add(scale);
        for (const t of ['gt', 'lt']) if (isNum(v[t])) u[t].add(v[t] / scale);
        return;
      }
      for (const [k, x] of Object.entries(v)) walk(x, k);
    };
    for (const D of Lib.isProject(L) ? Object.values(Lib.drawingsOf(L)).filter(isObj) : [L]) {
      for (const c of Array.isArray(D.components) ? D.components : []) if (isObj(c)) {
        walk(boundProps(c), null);
        if (D.flow === 'automatic' && ['tap', 'consumer', 'gate'].includes(c.type)) {
          for (const key of slotsIn(c.props?.flow)) get(key).demand = true;
        }
        if (c.type === 'meter') for (const [prop, value] of Object.entries(METER_VOLUMES)) {
          for (const key of slotsIn(c.props?.[prop])) {
            const u = get(key);
            u.volume = Math.max(u.volume ?? 0, value);
          }
        }
      }
      for (const p of Array.isArray(D.pipes) ? D.pipes : []) if (isObj(p)) ['t', 'active', 'speed', 'pv'].forEach((k) => walk(p[k], k));
    }
    walk(L.header, null);
    return use;
  }

  /** Values a click cycles through, or null for a value without a known range (edit it in the list). */
  function candidates(kind, u) {
    const keys = u ? [...u.keys] : [];
    if (keys.length && keys.every((k) => k === 'true' || k === 'false')) return [false, true];
    if (u && (keys.length || u.eqs.size || u.enums.size)) return [...new Set([...keys, ...u.eqs, ...u.enums])];
    if (kind === 'binary') return [false, true];
    if (u && (u.gt.size || u.lt.size)) {
      // One value per distinct outcome of the comparisons, preferring 0 and a full value.
      const gt = [...u.gt], lt = [...u.lt];
      // A scaled slot is full at 1 after scaling (e.g. % with scale 0.01 -> 100).
      const full = u.scales.size ? Math.max(...[...u.scales].map((k) => 1 / k)) : HIGH[kind] || 100;
      const high = Math.max(full, ...gt.map((t) => t + 1), ...lt);
      const low = Math.min(0, ...lt.map((t) => t - 1), ...gt);
      const pts = [...new Set([low, 0, high, ...gt, ...lt])].sort((a, b) => a - b);
      const all = [...new Set([...pts, ...pts.slice(1).map((v, k) => (v + pts[k]) / 2)])].sort((a, b) => a - b);
      const groups = new Map();
      for (const v of all) {
        const sig = `${gt.map((t) => v > t)}|${lt.map((t) => v < t)}`;
        if (!groups.has(sig)) groups.set(sig, []);
        groups.get(sig).push(v);
      }
      return [...groups.values()].map((g) => (g.includes(0) ? 0 : g.includes(high) ? high : g[0])).sort((a, b) => a - b);
    }
    if (kind === 'percent' && u?.props.has('pos')) {
      const full = u.scales.size ? Math.max(...[...u.scales].map((scale) => 1 / scale)) : 1;
      return [0, full / 2, full];
    }
    if (kind === 'valvePosition') return [100, 35, 0];
    if (kind === 'waterVolume' && u?.volume !== undefined) return [u.volume, 0];
    if (kind === 'running') return [false, true];
    if (kind in FREE) return u?.demand ? [0, FREE[kind]] : [FREE[kind], 0];
    if (kind === 'temperature') return u?.props.has('tFlue') ? [140, 180, 90] : [20, 45, 65];
    return null;
  }

  function guessTemp(slot) {
    const s = slot.toLowerCase();
    if (/outdoor|outside/.test(s)) return 5;
    if (/cold/.test(s)) return 12;
    if (/return|ret\b|bottom|bot\b|circ/.test(s)) return 30;
    if (/hot|flow|top|collector|boiler/.test(s)) return 60;
    return 45;
  }
  /** A plausible water volume (m³) from the prop the slot feeds (u: its slotUsage), else from its name. */
  function guessVolume(slot, u) {
    const prop = ['today', 'month', 'reading'].find((k) => u?.props.has(k));
    if (prop) return METER_VOLUMES[prop];
    const s = slot.toLowerCase();
    if (/today|daily|day/.test(s)) return 0.148;
    if (/week/.test(s)) return 1.02;
    if (/month/.test(s)) return 4.28;
    if (/year/.test(s)) return 52.6;
    return FREE.waterVolume;
  }
  class TestValues {
    constructor() { this.values = new Map(); this.cands = new Map(); this.slots = new Map(); }
    /** Refresh slots and candidates from the layout; keeps values already chosen. */
    sync(L) {
      this.slots = Lib.deriveSlots(L, { drafts: true });
      const usage = slotUsage(L);
      this.cands = new Map();
      for (const s of this.slots.values()) {
        const u = usage.get(s.key), c = candidates(s.kind, u);
        this.cands.set(s.key, c);
        if (!this.values.has(s.key) || (c && !c.includes(this.values.get(s.key)) && typeof this.values.get(s.key) !== 'number')) {
          this.values.set(s.key, s.kind === 'temperature' && !u?.props.has('tFlue') ? guessTemp(s.key) : s.kind === 'waterVolume' ? guessVolume(s.key, u) : c ? c[0] : null);
        }
      }
      return this;
    }
    val(key) { return this.values.has(key) ? this.values.get(key) : null; }
    resolve(x) { return Lib.resolveBinding(x, (k) => this.val(k)); }
    set(key, v) { this.values.set(key, v); }
    /** Step a slot to its next candidate value; returns the new value. */
    cycle(key) {
      const c = this.cands.get(key);
      if (!c || !c.length) return undefined;
      const k = c.findIndex((v) => v === this.val(key));
      const next = c[(k + 1) % c.length];
      this.values.set(key, next);
      return next;
    }
    /** Slots a click on this component switches: a consumer's active and flow together, else its controlSlot. */
    controlSlots(c, owner = isObj(c) ? c.id : null) {
      if (isObj(c) && c.type === 'consumer') {
        const props = isObj(c.props) ? c.props : {};
        const slots = [...new Set(CONTROL.consumer.map((k) => firstSlot(props[k])))].filter((s) => typeof s === 'string' && this.ends(c, s));
        if (slots.length) return slots;
      }
      const slot = this.controlSlot(c, owner);
      return slot ? [slot] : [];
    }
    /**
     * For a consumer slot bound to its active or flow: the value that makes that prop read as
     * stopped (a candidate, else false), the one that makes it read as running (the last such
     * candidate), and the reader. null when the slot cannot switch the consumer both ways.
     */
    ends(c, slot) {
      if (!isObj(c) || c.type !== 'consumer' || !isObj(c.props)) return null;
      const prop = CONTROL.consumer.find((k) => firstSlot(c.props[k]) === slot);
      if (!prop) return null;
      const reads = (v) => HC.consumerRunning({ [prop]: Lib.resolveBinding(c.props[prop], (k) => (k === slot ? v : null)) });
      const pool = [...(this.cands.get(slot) || []), false];
      const off = pool.find((v) => !reads(v)), on = pool.findLast(reads);
      return off === undefined || on === undefined ? null : { off, on, reads };
    }
    /**
     * Switch the slots of one click on c. A consumer's slots switch on together when all read as
     * stopped, else off together; other slots cycle. Returns their new values.
     */
    press(slots, c) {
      const ends = slots.map((s) => this.ends(c, s));
      if (!ends.every(Boolean)) return slots.map((s) => this.cycle(s));
      const on = slots.every((s, i) => !ends[i].reads(this.val(s)));
      slots.forEach((s, i) => this.values.set(s, on ? ends[i].on : ends[i].off));
      return slots.map((s) => this.val(s));
    }
    /** The slot a click on this component switches (one with values to cycle through). owner: its key in slot owners. */
    controlSlot(c, owner = isObj(c) ? c.id : null) {
      if (!isObj(c)) return null;
      const props = isObj(c.props) ? c.props : {};
      const switchable = (s) => typeof s === 'string' && !!this.cands.get(s);
      for (const path of CONTROL[c.type] || []) {
        const s = firstSlot(path.split('.').reduce((o, k) => (isObj(o) ? o[k] : undefined), props));
        if (switchable(s)) return s;
      }
      if (switchable(c.more)) return c.more;
      for (const s of this.slots.values()) if (s.owners.has(owner) && switchable(s.key)) return s.key;
      return null;
    }
  }

  /**
   * What a press on the drawing does, from the button and modifiers (edit mode).
   * space: the Space key is held. onPart: the press hit a part, pipe or port.
   * 'pan' (middle button, Space, or Ctrl/Cmd on empty space), 'toggle' (Shift/Ctrl/Cmd on a part:
   * add or remove it), 'part' (the part's own gesture), 'marquee-add' (Shift on empty space) or
   * 'marquee' (selection box; a click without a drag clears the selection). null: ignore.
   */
  function pressIntent({ button = 0, shiftKey = false, ctrlKey = false, metaKey = false, space = false, onPart = false } = {}) {
    if (button === 1 || (space && button === 0)) return 'pan';
    if (button !== 0) return null;
    const mod = ctrlKey || metaKey;
    if (onPart) return shiftKey || mod ? 'toggle' : 'part';
    if (mod) return 'pan';
    return shiftKey ? 'marquee-add' : 'marquee';
  }

  root.HPDesigner = {
    pressIntent, Editor, TestValues, blankLayout, defaultProps, boundProps, symbolSize, partLabel, bbox, housingFrame, portList, tankBody, along,
    nearestOnRoute, targetOf, slotUsage, candidates, canRotate, canMirror, isWirePort, isAuto,
    TITLES, SUBTITLES, PALETTE, PALETTE_GROUPS, filterPalette, enumOptions, SCHEMA, valveTypeField, COIL_FIELDS, HEATER_FIELDS, ROW_FIELDS, parseColor,
    gridStep, stepValue, positionSpec, tankSensors, defaultSensorStyle, sensorHandles, tankHandles, roundFraction, fracText, refText, typedRef, PRECISION, slugify,
  };
})(typeof window !== 'undefined' ? window : globalThis);
