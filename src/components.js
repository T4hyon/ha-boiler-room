/* Heating schematic component library — pure functions: state -> SVG string.
 * Every component returns a complete <svg> with its own viewBox, so it can be
 * used standalone or nested (<svg x y width height>) inside a larger schematic.
 * Port coordinates (where pipes attach) are listed in HC.ports.
 * The designer hit-tests and outlines the shapes marked data-outline ("body" = main body);
 * test/components.test.js checks that every type marks some.
 */
(function (root) {
  const C = {
    hot: '#e8412f', cold: '#2f7fe0', ink: '#e6ebf1', muted: '#6c7786',
    line: '#9aa6b5', ok: '#3ddc84', warn: '#ffb020', fault: '#ff4d4f',
    dark: '#161b22', panel: '#2a313b',
  };
  let _id = 0;
  const uid = (p) => `${p}${++_id}`;

  // ---------- temperature -> colour ----------
  const STOPS = [
    [5, [38, 98, 214]], [20, [47, 127, 224]], [30, [92, 96, 205]],
    [38, [146, 72, 176]], [46, [204, 62, 96]], [58, [232, 65, 47]], [80, [255, 120, 40]],
  ];
  function tempColor(t) {
    if (t == null || isNaN(t)) return '#5b6573';
    if (t <= STOPS[0][0]) return rgb(STOPS[0][1]);
    for (let i = 1; i < STOPS.length; i++) {
      const [t1, c1] = STOPS[i];
      const [t0, c0] = STOPS[i - 1];
      if (t <= t1) {
        const f = (t - t0) / (t1 - t0);
        return rgb(c0.map((v, k) => v + (c1[k] - v) * f));
      }
    }
    return rgb(STOPS[STOPS.length - 1][1]);
  }
  /** number formatting tolerant of missing values (null/undefined/NaN -> '–') */
  const f = (v, d = 1) => (typeof v === 'number' && isFinite(v) ? v.toFixed(d) : '–');
  const num = (v) => typeof v === 'number' && isFinite(v);
  const WATER = '#79c9f3';
  // Domestic hot water and its circulation: light tones like cold water, off the heating
  // temperature scale, so they never read as a heating flow or return.
  const HOT_WATER = '#ff9a8b';
  const CIRCULATION = '#d6a8ff';
  /** Pipe kinds. The domestic water kinds have a fixed colour and ignore t. */
  const PIPE_KINDS = ['pipe', 'water', 'hotwater', 'circulation', 'wire'];
  const MEDIA = { water: WATER, hotwater: HOT_WATER, circulation: CIRCULATION };
  /** Fixed colour of a domestic water pipe kind, or null (heating pipe, wire, unknown). */
  const mediumColor = (kind) => (typeof kind === 'string' && Object.hasOwn(MEDIA, kind) ? MEDIA[kind] : null);
  const IDLE = 0.45; // opacity of pipes without flow

  // ---- display units. Values are always °C and bar internally; only text is converted.
  const UNITS = { temp: 'C', pressure: 'bar' };
  const tConv = (t) => (UNITS.temp === 'F' ? t * 9 / 5 + 32 : UNITS.temp === 'K' ? t + 273.15 : t);
  /** compact temperature label: 46.2°C | 115.2°F | 319.4 K */
  const ft = (t, d = 1) => `${num(t) ? tConv(t).toFixed(d) : '–'}${{ C: '°C', F: '°F', K: ' K' }[UNITS.temp]}`;
  /** long temperature label: 46 °C | 115 °F | 319 K */
  const ftL = (t, d = 1) => `${num(t) ? tConv(t).toFixed(d) : '–'} ${{ C: '°C', F: '°F', K: 'K' }[UNITS.temp]}`;
  const PSI = 14.5038;
  const pConv = (p) => (UNITS.pressure === 'psi' ? p * PSI : p);
  const fpv = (p) => (num(p) ? pConv(p).toFixed(UNITS.pressure === 'psi' ? 1 : 2) : '–');
  const pUnit = () => UNITS.pressure;
  function rgb(a) { return `rgb(${a.map((v) => Math.round(v)).join(',')})`; }

  // ---------- shared CSS (animations) ----------
  const STYLE = `<style>
.hc-rot,.hc-spin{transform-box:fill-box;transform-origin:center}
.hc-spin{animation:hc-spin var(--d,1s) linear infinite}
@keyframes hc-spin{to{transform:rotate(360deg)}}
.hc-flow{animation:hc-flow var(--d,.8s) linear infinite}
.hc-rev{animation-direction:reverse}
@keyframes hc-flow{to{stroke-dashoffset:-12}}
.hc-flick{transform-box:fill-box;transform-origin:50% 100%;animation:hc-flick .22s ease-in-out infinite alternate}
@keyframes hc-flick{from{transform:scale(1.04,.9)}to{transform:scale(.95,1.08)}}
.hc-pulse{animation:hc-pulse 1.1s ease-in-out infinite}
@keyframes hc-pulse{50%{opacity:.2}}
.hc-rise{animation:hc-rise 2.6s ease-in infinite;opacity:0}
@keyframes hc-rise{0%{transform:translateY(4px);opacity:0}35%{opacity:.75}100%{transform:translateY(-16px);opacity:0}}
@keyframes hc-sweep{from{transform:skewX(-20deg) translateX(0)}to{transform:skewX(-20deg) translateX(330px)}}
.hc-sweep{animation:hc-sweep 3.2s ease-in-out infinite}
.hc-txt{font-family:Inter,Segoe UI,Roboto,Helvetica,Arial,sans-serif}
</style>`;

  const svg = (vb, body, w, h) =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}"${w ? ` width="${w}"` : ''}${h ? ` height="${h}"` : ''}>${STYLE}${body}</svg>`;

  // ---------- pipe ----------
  /** flow: 0 none, 1 forward, -1 reverse; speed 0..1 */
  function pipePath(d, { color = C.hot, flow = 0, speed = 1, width = 7, outline = false } = {}) {
    let s = `<path${outline ? ' data-outline' : ''} d="${d}" fill="none" stroke="#06090d" stroke-opacity=".45" stroke-width="${width + 3}" stroke-linejoin="round" stroke-linecap="round"/>`;
    s += `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="round"/>`;
    s += `<path d="${d}" fill="none" stroke="#fff" stroke-opacity=".18" stroke-width="${Math.max(1, width / 4)}" stroke-linejoin="round" stroke-linecap="round" transform="translate(0,-${width / 5})"/>`;
    if (flow) {
      const dur = (0.9 / Math.max(0.15, num(speed) ? speed : 0.8)).toFixed(2);
      s += `<path class="hc-flow${flow < 0 ? ' hc-rev' : ''}" style="--d:${dur}s" d="${d}" fill="none" stroke="#fff" stroke-opacity=".92" stroke-width="${width * 0.38}" stroke-dasharray="0 12" stroke-linecap="round" stroke-linejoin="round"/>`;
    }
    return s;
  }

  // ---------- circulation pump ----------
  const DIRECTIONS = ['right', 'down', 'left', 'up'];
  const pumpTurns = (dir) => Math.max(0, DIRECTIONS.indexOf(dir));
  /** speed: 0..1 (omit for plain on/off pumps → full ring); showPct: small % label */
  function pump({ on = false, speed, fault = false, dir = 'right', showPct = true, flat = false } = {}) {
    const g = flat ? null : uid('pg');
    const rot = pumpTurns(dir) * 90;
    const blades = [0, 1, 2, 3, 4, 5].map((k) =>
      `<path d="M40 40 Q46 31 44 21.5 Q40.5 28 40 40Z" transform="rotate(${k * 60} 40 40)"/>`).join('');
    const running = on && !fault;
    const frac = speed == null ? 1 : Math.max(0, Math.min(1, speed));
    const dur = (0.9 / Math.max(0.15, speed == null ? 1 : frac)).toFixed(2);
    const R = 27, CIRC = 2 * Math.PI * R;
    let ring = `<circle cx="40" cy="40" r="${R}" fill="none" stroke="#3a424e" stroke-width="4.5"/>`;
    if (fault) ring += `<circle class="hc-pulse" cx="40" cy="40" r="${R}" fill="none" stroke="${C.fault}" stroke-width="4.5"/>`;
    else if (running && frac > 0) ring += `<circle cx="40" cy="40" r="${R}" fill="none" stroke="${C.ok}" stroke-width="4.5" stroke-linecap="round"
      stroke-dasharray="${(CIRC * frac).toFixed(2)} ${CIRC.toFixed(2)}" transform="rotate(-90 40 40)"${g ? ` filter="url(#${g}g)"` : ''}/>`;
    const vert = rot === 90 || rot === 270;
    const [lx, ly] = vert ? [67, 33.5] : [25, 70];
    const pct = showPct && running && speed != null
      ? `<rect data-outline x="${lx}" y="${ly}" width="30" height="13" rx="6.5" fill="#0e131a" stroke="#3e4754" stroke-width=".8"/>
<text x="${lx + 15}" y="${ly + 9.6}" text-anchor="middle" class="hc-txt" font-size="8" font-weight="700" fill="${C.ink}">${Math.round(frac * 100)}%</text>` : '';
    return svg(vert ? '0 0 98 80' : '0 0 80 86', `
${g ? `<defs>
 <radialGradient id="${g}" cx="35%" cy="28%" r="80%"><stop offset="0" stop-color="#7b8696"/><stop offset=".65" stop-color="#3a424e"/><stop offset="1" stop-color="#232931"/></radialGradient>
 <filter id="${g}g" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="1.6" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
</defs>` : ''}
<path data-outline d="M0 40H12M68 40H80" stroke="#4a5361" stroke-width="7" transform="rotate(${rot} 40 40)"/>
<circle cx="40" cy="42" r="29" fill="#000" opacity=".35"/>
<circle data-outline="body" cx="40" cy="40" r="29.5" fill="${g ? `url(#${g})` : '#4a5361'}"/>
${ring}
<circle cx="40" cy="40" r="20.5" fill="${C.dark}" stroke="#0a0d11" stroke-width="1.5"/>
<g class="hc-rot${running ? ' hc-spin' : ''}" style="--d:${dur}s" fill="${running ? '#7d8a9c' : '#3a4350'}">
 <circle cx="40" cy="40" r="19.5" fill="none"/>${blades}<circle cx="40" cy="40" r="4.2" fill="#8b97a6"/>
</g>
<polygon points="30.5,25.5 30.5,54.5 57.5,40" fill="#fff" fill-opacity="${running ? .1 : .04}" stroke="#fff" stroke-opacity="${running ? 1 : .5}" stroke-width="2.6" stroke-linejoin="round" transform="rotate(${rot} 40 40)"/>
${pct}`);
  }

  // ---------- valves ----------
  const VSTROKE = 'stroke="#e3e9f0" stroke-width="1.4" stroke-linejoin="round"';
  const stub = (d, c) => `<path data-outline d="${d}" stroke="${c}" stroke-width="7" stroke-linecap="butt"/>`;
  const SIDES = ['right', 'bottom', 'left', 'top'];
  const inlineTransform = (dir, cx = 40, cy = 40) => `rotate(${pumpTurns(dir) * 90} ${cx} ${cy})`;

  // Reflect in the symbol's own frame, then rotate its rectangle into a zero-origin viewBox.
  function quarterTurn(dir, w, h, mirror) {
    const turns = pumpTurns(dir), vertical = turns % 2 !== 0;
    function point(x, y) {
      if (mirror) x = w - x;
      return [[x, y], [h - y, x], [w - x, h - y], [y, w - x]][turns];
    }
    function direction(d) {
      if (mirror) d = ({ left: 'right', right: 'left' })[d] || d;
      return DIRECTIONS[(DIRECTIONS.indexOf(d) + turns) % 4];
    }
    const transform = (w === h ? inlineTransform(dir, w / 2, h / 2)
      : ['rotate(0)', `translate(${h} 0) rotate(90)`, `translate(${w} ${h}) rotate(180)`, `translate(0 ${w}) rotate(270)`][turns])
      + (mirror ? ` translate(${w} 0) scale(-1 1)` : '');
    return { point, direction, transform, w: vertical ? h : w, h: vertical ? w : h };
  }

  function valveOrientation(angle, dir) {
    // Leftward straight position valves mirror rather than rotating the handle off the top.
    return !angle && dir === 'left' ? quarterTurn('right', 80, 80, true) : quarterTurn(dir, 80, 80);
  }
  const threeWayOrientation = ({ dir, mirror } = {}) => quarterTurn(dir, 80, 96, mirror === true);

  /** [default, alternate] motor sides in drawing coordinates. */
  function motorSides(type, props = {}) {
    const { dir } = props;
    const turned = type === 'valve' && dir === 'left' ? 0 : pumpTurns(dir);
    return [SIDES[(turned + 3) % 4], SIDES[(turned + 1) % 4]];
  }

  function motorHead(frame, { from, x = 40, y = 16, w = 26, h = 18, bent = false }) {
    const end = y < from ? y + h / 2 - 1 : y - h / 2 + 1;
    const stem = bent ? `M40 ${from}H${x}V${end}` : `M40 ${from}V${end}`;
    const [tx, ty] = frame.point(x, y);
    return {
      art: `<path data-outline d="${stem}" fill="none" stroke="${C.line}" stroke-width="2.2"/>
<rect data-outline x="${x - w / 2}" y="${y - h / 2}" width="${w}" height="${h}" rx="4" fill="#3a424e" stroke="${C.line}" stroke-width="1.2"/>`,
      label: `<text x="${tx}" y="${ty + 4.5}" text-anchor="middle" class="hc-txt" font-size="12" font-weight="700" fill="${C.ink}">M</text>`,
    };
  }

  function percentChip(x, cy, value) {
    return `<rect data-outline x="${x - 12.5}" y="${cy - 7}" width="25" height="14" rx="7" fill="#0e131a" stroke="#3e4754" stroke-width=".8"/>
<text x="${x}" y="${cy + 3}" text-anchor="middle" class="hc-txt" font-size="8" font-weight="700" fill="${C.ink}">${value}%</text>`;
  }

  function threeWayMotor(frame, type, props) {
    // Leave room for the common port and its pipe when the motor is on the AB side.
    return motorHead(frame, props.motorSide === motorSides(type, props)[1]
      ? { from: 50, x: 67.5, y: 84, w: 23, bent: true } : { from: 50 });
  }

  /** 3-way diverting valve. path: 'A' (A<->AB) | 'B' (B<->AB) */
  function valve3(props = {}) {
    const { path = 'A', color = C.hot, motor = true } = props;
    const frame = threeWayOrientation(props);
    const head = motor ? threeWayMotor(frame, 'valve3', props) : null;
    const on = (p) => (p === path || p === 'AB');
    const fill = (p) => (on(p) ? color : '#252c36');
    const sc = (p) => (on(p) ? color : '#3b4451');
    const abLabelX = head && props.motorSide === motorSides('valve3', props)[1] ? 28.5 : 51.5;
    const labels = [['A', 8, 41], ['B', 72.5, 41], ['AB', abLabelX, 89]].map(([name, x, y]) => {
      const [tx, ty] = frame.point(x, y);
      return `<text data-outline x="${tx}" y="${ty + 3}" text-anchor="middle" class="hc-txt" font-size="8" fill="${C.muted}">${name}</text>`;
    }).join('');
    return svg(`0 0 ${frame.w} ${frame.h}`, `<g transform="${frame.transform}">
${stub('M2 50H16', sc('A'))}${stub('M64 50H78', sc('B'))}${stub('M40 78V94', color)}
${head?.art || ''}
<polygon data-outline points="14,35 14,65 40,50" fill="${fill('A')}" ${VSTROKE}/>
<polygon data-outline points="66,35 66,65 40,50" fill="${fill('B')}" ${VSTROKE}/>
<polygon data-outline points="25,78 55,78 40,50" fill="${fill('AB')}" ${VSTROKE}/>
<circle cx="40" cy="50" r="3" fill="#e3e9f0"/>
</g>${labels}${head?.label || ''}`);
  }

  /** 3-way mixing valve. pos 0..1 = share of A (hot) in AB */
  function mixer(props = {}) {
    let { pos = 0.5 } = props;
    const { tA = 60, tB = 30 } = props;
    const frame = threeWayOrientation(props);
    const head = threeWayMotor(frame, 'mixer', props);
    const known = num(pos);
    if (!known) pos = 0.5;
    const cA = tempColor(tA), cB = tempColor(tB);
    const tAB = num(tA) && num(tB) ? tB + (tA - tB) * pos : null;
    const cAB = tempColor(tAB);
    return svg(`0 0 ${frame.w} ${frame.h}`, `<g transform="${frame.transform}">
${stub('M2 50H16', cA)}${stub('M64 50H78', cB)}${stub('M40 78V94', cAB)}
${head.art}
<polygon data-outline points="14,35 14,65 40,50" fill="#252c36" ${VSTROKE}/>
<polygon points="14,35 14,65 40,50" fill="${cA}" opacity="${(0.15 + 0.85 * pos).toFixed(2)}"/>
<polygon data-outline points="66,35 66,65 40,50" fill="#252c36" ${VSTROKE}/>
<polygon points="66,35 66,65 40,50" fill="${cB}" opacity="${(0.15 + 0.85 * (1 - pos)).toFixed(2)}"/>
<polygon data-outline points="25,78 55,78 40,50" fill="${cAB}" ${VSTROKE}/>
<polygon points="14,35 14,65 40,50" fill="none" ${VSTROKE}/><polygon points="66,35 66,65 40,50" fill="none" ${VSTROKE}/>
<circle cx="40" cy="50" r="3" fill="#e3e9f0"/>
</g>${head.label}${percentChip(...frame.point(67.5, 16), known && !props.positionAssumed ? Math.round(pos * 100) : '–')}`);
  }

  /** 2-way zone valve. open reads like a valve position (> 0 is open); unset draws open. */
  function valve2(props = {}) {
    const { color = C.hot, motor = true, dir, motorSide } = props;
    const open = props.open === undefined || valvePosition(props.open) > 0;
    const f = open ? color : '#252c36';
    const frame = quarterTurn(dir, 80, 80);
    const alternate = motorSide === motorSides('valve2', props)[1];
    const head = motor ? motorHead(frame, alternate ? { from: 50, y: 73, h: 12 } : { from: 50 }) : null;
    return svg('0 0 80 80', `<g transform="${frame.transform}">
${stub('M2 50H16', open ? color : '#3b4451')}${stub('M64 50H78', open ? color : '#3b4451')}
${head?.art || ''}
<polygon data-outline points="14,35 14,65 40,50" fill="${f}" ${VSTROKE}/>
<polygon data-outline points="66,35 66,65 40,50" fill="${f}" ${VSTROKE}/>
<circle cx="40" cy="50" r="3" fill="#e3e9f0"/>
${open ? '' : '<line x1="40" y1="36" x2="40" y2="64" stroke="#ff4d4f" stroke-width="2.4" stroke-linecap="round"/>'}</g>${head?.label || ''}`);
  }

  const VALVE_TYPES = ['ball', 'globe', 'diaphragm', 'control'];
  const isPositionValve = (type) => type === 'valve' || type === 'anglevalve';

  /** Normalise a binary or numeric valve position to 0–100, or null if unknown. */
  function valvePosition(value) {
    if (typeof value === 'string') {
      value = value.trim().toLowerCase();
      if (value === 'open' || value === 'on') return 100;
      if (value === 'closed' || value === 'off') return 0;
      if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/.test(value)) return null;
      value = Number(value);
    }
    if (typeof value === 'boolean') return value ? 100 : 0;
    return num(value) && value >= 0 && value <= 100 ? value : null;
  }

  function positionValve({ type, actuator: head = 'manual', position, positionMissing, positionAssumed, color = C.hot, dir, motorSide } = {}, angle = false) {
    if (!VALVE_TYPES.includes(type)) type = angle ? 'globe' : 'ball';
    const pct = valvePosition(position), open = pct > 0, closed = pct === 0;
    const partial = pct > 0 && pct < 100;
    const ink = pct === null ? '#8f9bab' : '#e3e9f0';
    const medium = color || C.hot;
    const nozzle = pct === null ? '#4a5361' : open ? medium : '#3b4451';
    const y = angle ? 40 : 50, top = angle ? (head === 'motor' ? -6 : -10) : 0;
    const ball = type === 'ball', control = type === 'control';
    const markY = y - (ball ? 9 : type === 'globe' ? 6 : type === 'diaphragm' ? 11 : 0);
    const frame = valveOrientation(angle, dir);
    const { point, transform } = frame;
    const polygon = (points) => `<polygon data-outline points="${points}" fill="${pct === null ? '#353d48' : pct === 100 ? medium : '#252c36'}" stroke="${ink}" stroke-width="1.4" stroke-linejoin="round"/>
${partial ? `<polygon points="${points}" fill="${medium}" opacity="${(0.15 + 0.85 * pct / 100).toFixed(2)}"/>
<polygon points="${points}" fill="none" ${VSTROKE}/>` : ''}`;
    let mark;
    if (ball) {
      // Draw the intersection of a 6.8 px bore with the inner circle, without a clip
      // path ID (the designer caches and reuses symbol markup across components).
      mark = `<circle data-outline cx="40" cy="${y}" r="9" fill="${pct === null ? '#3a424e' : '#4a5361'}" stroke="${ink}" stroke-width="1.4"/>
${pct === null ? '' : `<path d="M32.43 ${y - 3.4}H47.57A8.3 8.3 0 0 1 47.57 ${y + 3.4}H32.43A8.3 8.3 0 0 1 32.43 ${y - 3.4}Z" fill="${closed ? C.fault : medium}" transform="rotate(${(90 * (1 - pct / 100)).toFixed(2)} 40 ${y})"/>`}`;
    } else if (type === 'diaphragm') {
      mark = `<path data-outline d="M29.5 ${y - 1}A10.5 10.5 0 0 1 50.5 ${y - 1}" fill="none" stroke="${ink}" stroke-width="2"/>`;
    } else if (control) {
      mark = `<path data-outline d="M17 69L59 31" fill="none" stroke="${ink}" stroke-width="1.6" stroke-linecap="round"/>
<path data-outline d="M62 28L52.6 31.6L58.4 37.4Z" fill="${ink}"/><circle cx="40" cy="50" r="3" fill="${ink}"/>`;
    } else {
      mark = `<circle data-outline cx="40" cy="${y}" r="${angle ? 5 : 5.5}" fill="${ink}" stroke="#0e131a" stroke-width="1"/>`;
    }
    const stemY = top + (head === 'diaphragm' ? 25 : head !== 'motor' && ball ? 27 : 24);
    const stem = head === 'motor' ? '' : `<line data-outline x1="40" y1="${markY}" x2="40" y2="${stemY}" stroke="${C.line}" stroke-width="2.2"/>`;
    let handle, motorLabel = '';
    if (head === 'motor') {
      const alternate = motorSide === motorSides(angle ? 'anglevalve' : 'valve', { dir })[1];
      const mount = !alternate ? { from: markY, y: top + 16 } : angle
        ? { from: y, x: 13.5, y: 65, w: 24, h: 16, bent: true } : { from: y, y: 73, h: 12 };
      ({ art: handle, label: motorLabel } = motorHead(frame, mount));
    } else if (head === 'diaphragm') {
      handle = `<path data-outline d="M26 ${stemY}A14 14 0 0 1 54 ${stemY}Z" fill="#3a424e" stroke="${C.line}" stroke-width="1.2" stroke-linejoin="round"/>`;
    } else {
      handle = `<path data-outline d="M${ball ? 38 : 29} ${stemY}H${ball ? 63 : 51}" fill="none" stroke="#c3ccd8" stroke-width="${ball ? 3.4 : 3.2}" stroke-linecap="round"/>
${ball ? `<circle data-outline cx="63" cy="${stemY}" r="3" fill="#c3ccd8"/>` : ''}`;
    }
    let chip = '';
    if (partial || control || ((pct === null || positionAssumed) && positionMissing)) {
      const [x, cy] = angle ? point(67.5, 16) : dir === 'down' ? [62.5, 73] : dir === 'up' ? [14.5, 71] : [67.5, 16];
      const label = pct === null || positionAssumed ? '–' : partial && pct < 1 ? '&lt;1' : partial && pct > 99 ? '&gt;99' : Math.round(pct);
      chip = percentChip(x, cy, label);
    }
    // The box/dome are shifted just enough to stay inside the angle valve's viewBox.
    return svg('0 0 80 80', `<g transform="${transform}">
${stub(angle ? 'M40 64V80' : 'M0 50H16', nozzle)}${stub(`M64 ${y}H80`, nozzle)}
${stem}${handle}${polygon(angle ? '25,66 55,66 40,40' : '14,35 14,65 40,50')}${polygon(`66,${y - 15} 66,${y + 15} 40,${y}`)}${mark}
${closed && !ball ? `<path d="${angle ? 'M31 49L49 31' : 'M40 36V64'}" fill="none" stroke="${C.fault}" stroke-width="2.4" stroke-linecap="round"/>` : ''}</g>${motorLabel}${chip}`);
  }

  const valve = (props) => positionValve(props);
  const anglevalve = (props) => positionValve({ ...props, type: 'globe' }, true);

  // ---------- water supply ----------
  const waterStub = (d, live = false, color = WATER) => `<g opacity="${live ? 1 : IDLE}">${pipePath(d, { color, flow: +live, outline: true })}</g>`;
  /** Colour of a port's stub: media (render-only) maps port names to the domestic water colour of the attached pipe. */
  const mediumAt = (media, name, fallback) => (media && typeof media === 'object' && typeof media[name] === 'string' ? media[name] : fallback);
  const waterChip = (x, y, w, text, color = C.ink) => `<rect data-outline x="${x}" y="${y}" width="${w}" height="18" rx="9" fill="#10151c" stroke="#46515e"/>
<text data-outline x="${x + w / 2}" y="${y + 12.4}" text-anchor="middle" class="hc-txt" font-size="10" font-weight="700" fill="${color}">${text}</text>`;
  const sleeve = (x, y) => `<rect data-outline x="${x - 4}" y="${y - 8}" width="8" height="16" rx="2" fill="#4e5968" stroke="#919daa"/>`;

  const MAX_WELL_OUTLETS = 8;
  const validWellOutlets = (count) => Number.isInteger(count) && count >= 1 && count <= MAX_WELL_OUTLETS;
  const wellOutletName = (index) => index === 0 ? 'out' : `out${index + 1}`;
  // New wells have evenly spaced upward nozzles; without an explicit count, retain the v1 side outlet.
  const wellCoverPorts = (count) => validWellOutlets(count)
    ? Object.fromEntries(Array.from({ length: count }, (_, i) => [wellOutletName(i), [60 + 40 * i, 0, 'up']])) : {};

  /**
   * livePorts (render-only): names of the ports whose attached pipe carries flow; a well's
   * cover outlets follow them one by one. Mains, cisterns and side-outlet wells use active.
   */
  function watersource({ kind = 'mains', label, p, t, level, fill, pumpOn, active, outlets, livePorts } = {}) {
    const flowing = active != null ? !!active : kind === 'well' && pumpOn === true;
    if (kind === 'well' || kind === 'cistern') {
      const well = kind === 'well';
      if (label === undefined) label = well ? 'Well' : 'Cistern';
      const y = well ? 23 : 87;
      const value = well ? level : fill;
      const known = num(value) && (well || (value >= 0 && value <= 100));
      // A well level in metres has no implied full-scale depth; show a schematic waterline.
      const fy = well ? 55 : 98 - value * 0.74;
      const cover = well && validWellOutlets(outlets);
      const width = cover ? 120 + 40 * (outlets - 1) : 154;
      const body = cover ? width - 18 : well ? 84 : 107;
      const x = well ? 19 : 15, end = cover ? width - 19 : well ? 86 : 110;
      const nozzles = cover ? Object.entries(wellCoverPorts(outlets)).map(([name, [px]]) =>
        `${waterStub(`M${px} 30V0`, Array.isArray(livePorts) && livePorts.includes(name))}<g transform="rotate(90 ${px} 11)">${sleeve(px, 11)}</g>`).join('')
        : waterStub(well ? 'M77 92V23H154' : 'M116 87H154', flowing) + sleeve(well ? 102 : 118, y);
      return svg(`0 0 ${width} 124`, `
<rect data-outline="body" x="9" y="8" width="${body}" height="96" rx="${well ? 7 : 21}" fill="#262d37" stroke="#8896a7"/>
<rect x="${x}" y="20" width="${end - x}" height="79" rx="5" fill="#121820"/>
${known ? `<path d="M${x} ${fy} q8 -4 16 0t16 0t16 0 H${end} V94 Q${end} 99 ${end - 5} 99 H${x + 5} Q${x} 99 ${x} 94Z" fill="#21536b" stroke="${WATER}" stroke-width=".9"/>` : ''}
<rect data-outline x="${well ? 3 : 44}" y="7" width="${cover ? width - 6 : well ? 96 : 33}" height="9" rx="3" fill="#495361" stroke="#8896a7"/>
${nozzles}
${well && pumpOn != null ? `<g transform="translate(58 64) scale(.48)">${place(pump({ on: pumpOn === true, showPct: false, flat: true }), 0, 0)}</g>` : ''}
${known ? waterChip(well ? 21 : 35, well ? 65 : 59, well ? 36 : 55, well ? `${f(value)} m` : `${f(value, 0)}%`) : ''}
<text data-outline x="${cover ? width / 2 : 64}" y="119" text-anchor="middle" class="hc-txt" font-size="11" fill="${C.muted}">${label}</text>`);
    }
    if (label === undefined) label = 'Mains';
    return svg('0 0 154 124', `
<rect data-outline="body" x="5" y="11" width="119" height="83" rx="10" fill="#262d37" stroke="#697787"/>
<rect x="13" y="18" width="102" height="68" rx="6" fill="#161c24" stroke="#424d5b"/>
<text data-outline x="64" y="39" text-anchor="middle" class="hc-txt" font-size="14" font-weight="700" fill="${C.ink}">${label}</text>
${waterStub('M22 61H154', flowing)}${sleeve(130, 61)}
<path d="M50 51V71L78 51V71Z M64 61V49M56 49H72" fill="#262d37" ${VSTROKE}/>
${num(p) ? waterChip(4, 100, 68, `${fpv(p)} ${pUnit()}`) : ''}${num(t) ? waterChip(77, 100, 68, ft(t)) : ''}`);
  }

  function checkvalve({ dir, active } = {}) {
    return svg('0 0 80 80', `<g transform="${inlineTransform(dir)}">
${waterStub('M0 40H80', !!active)}
<path data-outline d="M22 26V54L54 40Z" fill="#254658" ${VSTROKE}/><path data-outline d="M55 25V55" ${VSTROKE}/>
<path data-outline d="M24 15H54M47 9L54 15L47 21" fill="none" stroke="${WATER}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
</g>`);
  }

  const meterVertical = (dir) => pumpTurns(dir) % 2 === 1;
  const meterTotal = (value) => new Intl.NumberFormat('en', { useGrouping: false, minimumFractionDigits: 3, maximumFractionDigits: 3 }).format(value);
  function meter({ dir, reading, flow, today, month, showToday = false, showMonth = false, quality } = {}) {
    const vertical = meterVertical(dir), x = vertical ? 66 : 95, y = vertical ? 95 : 58;
    quality ||= num(reading) ? 'ok' : 'unavailable';
    const live = quality === 'ok' && num(flow) && flow > 0;
    const [whole, fraction] = num(reading) ? meterTotal(reading).split('.') : ['–'];
    const digits = whole === '–' ? whole : whole.padStart(5, '0');
    const registerWidth = Math.min(100, (digits.length + 4) * 9 + 8);
    const rate = quality === 'stale' ? 'Stale' : quality === 'error' ? 'Read error' : quality === 'unavailable' ? 'Unavailable' : `${f(flow)} L/min`;
    const tagX = vertical ? 130 : 35, tagY = vertical ? 71 : 116;
    const tag = (day, value, bx, by) => waterChip(bx, by, 92, volumeText(day, value));
    return svg(vertical ? '0 0 256 190' : '0 0 190 160', `
<g transform="${inlineTransform(dir, x, y)}">
${waterStub(`M${x - 95} ${y}H${x + 95}`, live)}${sleeve(x - 55, y)}${sleeve(x + 55, y)}
</g>
<circle data-outline="body" cx="${x}" cy="${y}" r="52" fill="#495361" stroke="#8590a0"/>
<circle cx="${x}" cy="${y}" r="47" fill="#151b23" stroke="#080d13" stroke-width="2"/>
<circle cx="${x}" cy="${y}" r="43" fill="none" stroke="#475361" stroke-dasharray="1 4"/>
<g opacity="${quality === 'ok' ? 1 : .55}">
<text x="${x}" y="${y - 23}" text-anchor="middle" class="hc-txt" font-size="10" fill="${C.muted}">m³</text>
<rect x="${x - registerWidth / 2}" y="${y - 17}" width="${registerWidth}" height="18" rx="3" fill="#252d38" stroke="#485361"/>
<text x="${x}" y="${y - 4}" text-anchor="middle" font-family="monospace" font-size="13" font-weight="bold" textLength="${Math.min(registerWidth - 6, (digits.length + (fraction ? 4 : 0)) * 9)}" lengthAdjust="spacingAndGlyphs" fill="${C.ink}">${digits}${fraction ? `<tspan fill="${WATER}">.${fraction}</tspan>` : ''}</text>
</g>
<circle cx="${x}" cy="${y + 19}" r="10" fill="#10151c" stroke="#455260"/>
<g class="${quality === 'ok' ? 'hc-rot' : ''}${live ? ' hc-spin' : ''}" style="--d:${live ? Math.max(.22, 2 / Math.sqrt(flow)) : 1}s" fill="${live ? WATER : '#74849a'}">
${[0, 90, 180, 270].map((a) => `<path d="M${x - 1} ${y + 19}l-3 -6 6 4Z" transform="rotate(${a} ${x} ${y + 19})"/>`).join('')}</g>
${waterChip(tagX, tagY, 120, rate, quality === 'error' ? '#ff9393' : quality === 'stale' ? '#ffd081' : live ? WATER : C.muted)}
${showToday ? tag('Today', today, vertical ? 130 : 1, vertical ? 95 : 140) : ''}
${showMonth ? tag('Month', month, vertical ? 130 : 97, vertical ? 119 : 140) : ''}`);
  }

  /** Period total for a chip: today in L, month in m³ (values in m³). */
  const volumeText = (day, value) => `${day} · ${num(value) ? day === 'Today' ? `${f(value * 1000, 0)} L` : `${f(value, 2)} m³` : '–'}`;

  // ---------- inline water filter ----------
  /**
   * Filter head with a mesh bowl, rotated by dir. active animates the pipe; status shows a dot (see statusColor).
   * The label sits under a horizontal filter and beside a vertical one, clear of the pipe and the bowl.
   */
  function filter({ dir, active, label = '', status } = {}) {
    const vertical = pumpTurns(dir) % 2 === 1, lx = dir === 'up' ? 84 : 56;
    const text = label ? xml(clip(String(label), 16)) : '';
    return svg(vertical && text ? `0 0 ${lx + 100} 92` : '0 0 80 92', `<g transform="${inlineTransform(dir)}">
${waterStub('M0 40H80', !!active)}
<rect data-outline="body" x="22" y="30" width="36" height="18" rx="4" fill="#495361" stroke="#8896a7"/>
<rect data-outline x="27" y="48" width="26" height="26" rx="7" fill="#254658" fill-opacity=".85" stroke="#8896a7"/>
<path d="M31 54H49M31 60H49M31 66H49M35 50V72M40 50V72M45 50V72" stroke="${WATER}" stroke-opacity="${active ? .8 : .35}" stroke-width=".9"/>
<path data-outline d="M36 74V79H44V74" fill="#495361" stroke="#8896a7"/>
</g>
${status !== undefined ? `<circle cx="70" cy="10" r="5" fill="${xml(statusColor(status))}" stroke="#10151c" stroke-width="1.5"${statusColor(status) === C.fault ? ' class="hc-pulse"' : ''}/>` : ''}
${text ? `<text data-outline x="${vertical ? lx : 40}" y="${vertical ? 44 : 90}" text-anchor="${vertical ? 'start' : 'middle'}" class="hc-txt" font-size="10" fill="${C.muted}">${text}</text>` : ''}`);
  }

  // ---------- pressure reducer and drain ----------
  function pressurereducer({ dir, pIn, pOut, active, media } = {}) {
    const { transform } = valveOrientation(false, dir);
    const vertical = pumpTurns(dir) % 2 !== 0;
    const chips = [['In', pIn], ['Out', pOut]].filter(([, p]) => p !== undefined);
    const w = vertical && chips.length ? 155 : 80;
    const h = vertical ? 80 : Math.max(80, 56 + 20 * chips.length);
    const chipX = vertical ? 75 : 0, chipY = vertical ? 40 - 10 * chips.length : 57;
    return svg(`0 0 ${w} ${h}`, `<g transform="${transform}">
${waterStub('M0 40H26', !!active, mediumAt(media, 'in', WATER))}
${waterStub('M54 40H80', !!active, mediumAt(media, 'out', WATER))}
${sleeve(12, 40)}${sleeve(68, 40)}
<path data-outline="body" d="M22 30H58V50H22Z M27 30V23Q27 18 32 18H48Q53 18 53 23V30Z" fill="#495361" ${VSTROKE}/>
<path data-outline d="M40 11V18M34 11H46" fill="none" ${VSTROKE}/>
<path d="M31 39H49M44 34L49 39L44 44" fill="none" stroke="${WATER}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
</g>${chips.map(([side, p], i) => waterChip(chipX, chipY + 20 * i, 80,
    `${side} · ${num(p) ? `${fpv(p)} ${pUnit()}` : '–'}`, num(p) ? C.ink : C.muted)).join('')}`);
  }

  function drain({ active, media } = {}) {
    const color = mediumAt(media, 'in', WATER);
    return svg('0 0 80 64', `
<path data-outline="body" d="M13 21H67L48 42V53H32V42Z" fill="#35404c" ${VSTROKE}/>
<path d="M19 24H61L44 41H36Z" fill="#151b23"/>
${waterStub('M40 0V47', !!active, color)}
<path data-outline d="M12 21H68M27 56H53M33 61H47" fill="none" stroke="#8896a7" stroke-width="2" stroke-linecap="round"/>`);
  }

  // ---------- water consumers ----------
  const CONSUMER_KINDS = ['toilet', 'dishwasher', 'washer', 'shower', 'bathtub', 'basin', 'garden'];
  const CONSUMER_LABELS = { toilet: 'Toilet', dishwasher: 'Dishwasher', washer: 'Washing machine', shower: 'Shower', bathtub: 'Bathtub', basin: 'Washbasin', garden: 'Garden tap' };
  /** Kinds that may take a second, hot-water inlet (port `hot`). */
  const HOT_KINDS = ['shower', 'bathtub', 'basin'];
  const CER = '#aeb9c7';
  const flowing = (flow) => num(flow) && flow > 0.05;
  /** Running: active is on or a number above 0 (e.g. power in W), or water flows (flow > 0). */
  const consumerRunning = ({ active, flow } = {}) => active === true || (num(active) && active > 0) || flowing(flow);
  /** Water flows into the consumer: with flow bound, while flow is above 0; otherwise while it runs. */
  const consumerFeeding = ({ active, flow } = {}) => (flow !== undefined ? flowing(flow) : consumerRunning({ active }));
  /**
   * Geometry of a consumer: an 80×80 tile at (bx, 20) in a 200×120 symbol, text column at tx.
   * dir is the flow direction into the tile: right = inlets on the left (default), down = on top.
   * Ports are on multiples of 20, so they stay on the grid. The hot inlet sits 20 below (or right of) `in`.
   */
  function consumerFrame(dir = 'right') {
    const bx = dir === 'left' ? 100 : 20, cx = bx + 40;
    const ports = {
      right: { in: [0, 60, 'left'], hot: [0, 80, 'left'] },
      left: { in: [200, 60, 'right'], hot: [200, 80, 'right'] },
      down: { in: [60, 0, 'up'], hot: [80, 0, 'up'] },
      up: { in: [60, 120, 'down'], hot: [80, 120, 'down'] },
    }[dir];
    return { bx, cx, tx: dir === 'left' ? 0 : 108, ports };
  }
  /** Pipe stub from a port to the tile edge. */
  function consumerStub([x, y, side]) {
    return side === 'left' ? `M${x} ${y}H${x + 22}` : side === 'right' ? `M${x} ${y}H${x - 22}` : side === 'up' ? `M${x} ${y}V${y + 22}` : `M${x} ${y}V${y - 22}`;
  }
  const FALL = (x, y1, y2, d = .4) => `<path class="hc-flow" style="--d:${d}s" d="M${x} ${y1}V${y2}" stroke="${WATER}" stroke-width="2" stroke-dasharray="6 6" stroke-linecap="round"/>`;
  const LED = (on) => `<circle cx="60" cy="14" r="2.6" fill="${on ? C.ok : '#5b6573'}"/>`;
  const APPLIANCE = `<rect data-outline x="12" y="8" width="56" height="64" rx="4" fill="#c9d1db" stroke="#e6ebf1" stroke-opacity=".6"/>
<path d="M12 20V12Q12 8 16 8H64Q68 8 68 12V20Z" fill="#3a424e"/><path d="M16 72V75M64 72V75" stroke="#6c7786" stroke-width="3"/>`;
  // Icons in tile coordinates (80×80).
  const CONSUMER_ICONS = {
    toilet: (run) => `<rect data-outline x="24" y="10" width="32" height="24" rx="3" fill="${CER}"/>
<rect x="35" y="15" width="10" height="5" rx="2" fill="${run ? WATER : '#6c7786'}"/>
<rect data-outline x="16" y="36" width="48" height="7" rx="3.5" fill="${CER}"/>
<path data-outline d="M19 43H61Q60 56 50 60L48 70H32L30 60Q20 56 19 43Z" fill="${CER}"/>
${run ? `<path class="hc-flow" style="--d:.5s" d="M26 47Q40 57 54 47" fill="none" stroke="${WATER}" stroke-width="2.4" stroke-dasharray="5 7" stroke-linecap="round"/>` : ''}`,
    dishwasher: (run) => `${APPLIANCE}${LED(run)}<rect x="20" y="11" width="16" height="6" rx="1.5" fill="#10151c"/>
<rect x="28" y="24" width="24" height="3" rx="1.5" fill="#6c7786"/>
<g class="hc-rot${run ? ' hc-spin' : ''}" style="--d:1.2s"><circle cx="40" cy="52" r="16" fill="none"/><rect x="24" y="50.5" width="32" height="3" rx="1.5" fill="#6c7786"/><circle cx="40" cy="52" r="3" fill="#5b6573"/></g>
${run ? [28, 40, 52].map((x, i) => `<circle class="hc-rise" style="animation-delay:${-i * .8}s" cx="${x}" cy="${i === 1 ? 46 : 48}" r="1.8" fill="${WATER}"/>`).join('') : ''}`,
    washer: (run) => `${APPLIANCE}${LED(run)}<circle cx="20" cy="14" r="3.5" fill="#6c7786"/><rect x="28" y="11" width="14" height="6" rx="1.5" fill="#10151c"/>
<circle cx="40" cy="46" r="20" fill="#3a424e" stroke="#9aa6b5" stroke-width="2.5"/><circle cx="40" cy="46" r="15" fill="#121820"/>
${run ? `<path d="M27.6 50A13 13 0 0 0 52.4 50Z" fill="${WATER}" fill-opacity=".45"/>` : ''}
<g class="hc-rot${run ? ' hc-spin' : ''}" style="--d:.9s"><circle cx="40" cy="46" r="13" fill="none" stroke="#5b6573" stroke-dasharray="2 3"/>${[0, 120, 240].map((a) => `<rect x="38.5" y="33.5" width="3" height="5" rx="1" fill="#8b97a6" transform="rotate(${a} 40 46)"/>`).join('')}</g>`,
    shower: (run) => `<path data-outline d="M18 70V14H50" fill="none" stroke="#9aa6b5" stroke-width="3" stroke-linejoin="round"/>
<rect data-outline x="13" y="40" width="10" height="10" rx="2" fill="#6c7786" stroke="#9aa6b5"/>
<path data-outline d="M44 16H66L61 23H49Z" fill="#9aa6b5"/>
<rect data-outline x="10" y="68" width="60" height="5" rx="2" fill="${CER}"/>
${run ? [50, 54, 58, 62].map((x) => FALL(x, 26, 64)).join('') : ''}`,
    bathtub: (run) => `<path data-outline d="M8 40H72V46Q72 63 56 63H24Q8 63 8 46Z" fill="#1b222b" stroke="${CER}" stroke-width="3"/>
${run ? `<path d="M10 47H70Q70 61 56 61H24Q10 61 10 47Z" fill="${WATER}" fill-opacity=".45"/>` : ''}
<rect data-outline x="5" y="36" width="70" height="5" rx="2.5" fill="${CER}"/>
<path d="M18 63V69M62 63V69" stroke="${CER}" stroke-width="3"/>
<path data-outline d="M16 36V24H28V29" fill="none" stroke="#c3ccd8" stroke-width="3" stroke-linejoin="round"/>
${run ? FALL(28, 32, 46) : ''}`,
    basin: (run) => `<path data-outline d="M14 34H66Q64 52 40 54Q16 52 14 34Z" fill="#1b222b" stroke="${CER}" stroke-width="3"/>
${run ? `<path d="M22 40H58Q54 49 40 50Q26 49 22 40Z" fill="${WATER}" fill-opacity=".45"/>` : ''}
<rect data-outline x="11" y="31" width="58" height="5" rx="2.5" fill="${CER}"/>
<rect data-outline x="35" y="54" width="10" height="18" rx="2" fill="${CER}"/>
<path data-outline d="M40 31V20H50V24M35 17H45" fill="none" stroke="#c3ccd8" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>
${run ? FALL(50, 27, 42) : ''}`,
    garden: (run) => `<rect data-outline x="8" y="8" width="14" height="64" fill="#6b5249"/>
<path d="M8 20H22M8 34H22M8 48H22M8 62H22M15 8V20M15 34V48M15 62V72" stroke="#3d302b" stroke-width="1.2"/>
<path d="M22 72H74" stroke="#3d6b3a" stroke-width="3"/>
<path data-outline d="M22 32H36" stroke="#9aa6b5" stroke-width="5"/>
<rect data-outline="body" x="34" y="26" width="12" height="12" rx="2" fill="#b08d57"/>
<path data-outline d="M40 26V19M46 33H52Q56 33 56 38V42" fill="none" stroke="#b08d57" stroke-width="4" stroke-linecap="round"/>
<circle data-outline cx="40" cy="16" r="5" fill="none" stroke="#b08d57" stroke-width="2.5"/>
${run ? `${FALL(56, 46, 66)}<ellipse cx="56" cy="70" rx="10" ry="2.5" fill="${WATER}" fill-opacity=".45"/>` : ''}`,
  };

  /**
   * Water consumer (toilet, dishwasher, washing machine, shower, bathtub, washbasin, garden tap).
   * active: on/off or a number > 0 (e.g. power); flow in L/min; today/month in m³ (chips when the
   * prop is set). The inlet stubs follow consumerFeeding. The status reads Running, Idle for a
   * real off/0, "–" while a set active/flow has no value (null), and nothing without either.
   * Inlets follow dir; the symbol stays upright. Hot-capable kinds draw a hot
   * stub when a pipe is connected to `hot` (always, when connected is not given). media
   * (render-only) colours a stub like its attached domestic water pipe.
   */
  function consumer({ kind = 'toilet', dir = 'right', label, active, flow, today, month, connected, media, livePorts } = {}) {
    if (!CONSUMER_KINDS.includes(kind)) kind = 'toilet';
    if (!DIRECTIONS.includes(dir)) dir = 'right';
    const run = consumerRunning({ active, flow });
    const feed = (port) => livePorts ? livePorts.includes(port) : consumerFeeding({ active, flow });
    const bound = [active, flow].filter((v) => v !== undefined);
    const status = run ? ['Running', C.ok] : bound.includes(null) ? ['–', C.muted] : bound.length ? ['Idle', '#8f9bab'] : null;
    const { bx, tx, ports } = consumerFrame(dir);
    if (label === undefined) label = CONSUMER_LABELS[kind];
    const hot = HOT_KINDS.includes(kind) && (!Array.isArray(connected) || connected.includes('hot'));
    const right = dir === 'left', ax = right ? 92 : tx + 2, anchor = right ? 'end' : 'start';
    const chips = [];
    if (flow !== undefined) chips.push([`${f(num(flow) ? flow : null)} L/min`, feed ? WATER : C.muted]);
    if (today !== undefined) chips.push([volumeText('Today', today), C.ink]);
    if (month !== undefined) chips.push([volumeText('Month', month), C.ink]);
    return svg('0 0 200 120', `
${waterStub(consumerStub(ports.in), feed('in'), mediumAt(media, 'in', WATER))}
${hot ? waterStub(consumerStub(ports.hot), feed('hot'), mediumAt(media, 'hot', C.hot)) : ''}
<g transform="translate(${bx} 20)">
<rect data-outline="body" width="80" height="80" rx="10" fill="#262d37" stroke="${run ? WATER : '#697787'}"/>
<rect x="5" y="5" width="70" height="70" rx="7" fill="#161c24"/>
${CONSUMER_ICONS[kind](run)}</g>
${label ? `<text data-outline x="${ax}" y="32" text-anchor="${anchor}" class="hc-txt" font-size="10" font-weight="700" fill="${C.ink}">${xml(clip(String(label), 17))}</text>` : ''}
${status ? `<text x="${ax}" y="46" text-anchor="${anchor}" class="hc-txt" font-size="9.5" fill="${status[1]}">${status[0]}</text>` : ''}
${chips.map(([text, color], i) => waterChip(tx, 54 + i * 22, 92, text, color)).join('')}`);
  }

  // ---------- storage tanks ----------
  const TANK_X = 30, TANK_Y = 10;
  const TANK_W = 150, TANK_H = 300;
  const HEATER_OFFSET = 16;
  const hasTankRadius = (radius) => num(radius) && radius >= 0;
  function tankBody({ w = TANK_W, h = TANK_H, cornerRadius } = {}) {
    if (!num(w) || !num(h) || w <= 0 || h <= 0) return null;
    const rx = hasTankRadius(cornerRadius)
      ? Math.min(cornerRadius, w / 2, h / 2)
      : Math.max(0, Math.min(w / 2 - 6, 64));
    return { x: TANK_X, y: TANK_Y, w, h, rx, ry: Math.min(rx, h / 2) };
  }

  // Intersect the actual outline at a height or width, not the bounding rectangle.
  function tankSide({ x, y, w, h, rx, ry }, side, offset) {
    const vertical = side === 'left' || side === 'right';
    const [span, along, across] = vertical ? [h, ry, rx] : [w, rx, ry];
    if (offset < 0 || offset > span) return null;
    const d = along ? Math.min(offset, span - offset) / along : 1;
    const inset = d >= 1 ? 0 : across * (1 - Math.sqrt(d * (2 - d)));
    return vertical ? [x + (side === 'left' ? inset : w - inset), y + offset, side]
      : [x + offset, y + (side === 'up' ? inset : h - inset), side];
  }
  const TANK_SIDES = ['left', 'right', 'top', 'bottom'];
  const TANK_PORT_ID = /^[a-zA-Z][a-zA-Z0-9_-]*$/;
  const LEGACY_TANK_PORT = /^(left|right|top|bottom)@(\d+(?:\.\d+)?|\.\d+)$/;

  /** A water connection (not a coil or heater). Legacy refs have no separate definition. */
  function tankConnection(name, ports) {
    if (typeof name !== 'string') return null;
    const legacy = LEGACY_TANK_PORT.exec(name);
    if (legacy) return +legacy[2] <= 1 ? { side: legacy[1], at: +legacy[2] } : null;
    const id = name.startsWith('port.') ? name.slice(5) : '';
    const p = TANK_PORT_ID.test(id) && ports && Object.hasOwn(ports, id) ? ports[id] : null;
    return p && TANK_SIDES.includes(p.side) && num(p.at) && p.at >= 0 && p.at <= 1 ? p : null;
  }

  /** Port names that pipe ends reference, as component id -> Set of names. */
  function pipeRefs(pipes, keep = () => true) {
    const byId = new Map();
    for (const p of Array.isArray(pipes) ? pipes : []) for (const ref of [p?.from, p?.to]) {
      if (typeof ref !== 'string') continue;
      const dot = ref.indexOf('.'), id = ref.slice(0, dot), name = ref.slice(dot + 1);
      if (dot < 1 || !keep(name)) continue;
      if (!byId.has(id)) byId.set(id, new Set());
      byId.get(id).add(name);
    }
    return byId;
  }
  /** Inline side connections ("left@0.33") that pipes attach to, as component id -> Set of names. */
  const tankSideRefs = (pipes) => pipeRefs(pipes, (name) => tankConnection(name));

  /** Draw the nozzle inward from the pipe attachment, keeping existing routes on the outline. */
  function tankNozzle({ point: [x, y], dir }, { label, direction } = {}, scale = 1) {
    const angle = { right: 0, down: 90, left: 180, up: 270 }[dir];
    // Offset the caption from the attached pipe, outside the body and its readings.
    const left = angle === 180;
    const arrow = direction === 'out' ? 'M-17 0H-7m-4 -3 4 3-4 3' : direction === 'in' ? 'M-7 0H-17m4 -3-4 3 4 3' : '';
    return `<g transform="translate(${x} ${y}) scale(${scale})">
<g transform="rotate(${angle})">
<rect data-outline x="-9" y="-3" width="9" height="6" rx="1" fill="#6b7480" stroke="#141a22"/>
<rect data-outline class="nozzle-rim" x="-3" y="-5.5" width="4" height="11" rx="1" fill="#d5dce5" stroke="#141a22"/>
${arrow ? `<path d="${arrow}" fill="none" stroke="#fff" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>` : ''}</g>
${typeof label === 'string' && label ? `<text data-outline x="${left ? -8 : 8}" y="${angle === 90 ? 15 : -7}" text-anchor="${left ? 'end' : 'start'}" class="hc-txt" font-size="11" font-weight="600" fill="#fff" stroke="#141a22" stroke-width="2.5" paint-order="stroke">${xml(label)}</text>` : ''}</g>`;
  }
  // Unlike the hydraulic ports, these optional electrical ports have no stub; mark the ones a wire uses.
  const powerNozzles = (type, names, connected, anchors, anchorScale) => names.filter((name) => Array.isArray(connected) && connected.includes(name)).map((name) => {
    const port = drawnPort(type, { anchors, anchorScale }, name);
    return `<g data-power-nozzle="${name}">${tankNozzle(port, {}, 0.65)}</g>`;
  }).join('');
  const SENSOR_POS = { top: 0.2, mid: 0.5, bottom: 0.82 };
  const HEATER_Y = 0.42;
  const heaterHeight = (h, heater) => TANK_Y + h * (heater.y ?? HEATER_Y);
  /** Coil i of n in a tank of body height h, when the layout leaves y/turns/pitch out. */
  const coilDefaults = (h, n, i) => ({
    y: n === 1 ? 0.6 : i === 0 ? 0.3 : 0.62, turns: n > 1 && i === 0 ? 2 : 3, pitch: Math.max(10, Math.round(h * 0.05)),
  });
  /** Tank geometry defaults, for editors that step or drag these values. */
  const tankDefaults = { w: TANK_W, h: TANK_H, sensorPos: SENSOR_POS, heaterY: HEATER_Y, coil: coilDefaults };

  function coilGeometry(w, h, coils, i) {
    const c = coils[i], n = coils.length, def = coilDefaults(h, n, i);
    const turns = c.turns || def.turns;
    const pitch = c.pitch || def.pitch;
    const y = TANK_Y + h * (c.y ?? def.y);
    const right = c.side === 'right';
    const x0 = right ? TANK_X + w - 16 : TANK_X + 16;
    return { x0, x1: right ? TANK_X + 18 : TANK_X + w - 18, y, turns, pitch, right };
  }

  function tankCoilPoints(body, coils, i, cornerRadius) {
    const { x0, x1, y, turns, pitch, right } = coilGeometry(body.w, body.h, coils, i);
    const side = right ? 'right' : 'left', opposite = right ? 'left' : 'right', inward = right ? -1 : 1;
    const sx = x0 - 22 * inward;
    const at = (height, sameSide, inset, fallback) => {
      // Without an explicit radius, preserve the original straight-sided coil clipped by the body.
      const edge = hasTankRadius(cornerRadius) && tankSide(body, sameSide ? side : opposite, height - body.y);
      return [edge ? edge[0] + (sameSide ? inward : -inward) * Math.min(inset, body.w / 4) : fallback, height];
    };
    const points = [at(y, true, -6, sx), at(y, true, 16, x0)];
    for (let k = 0; k < turns * 2; k++) {
      const sameSide = k % 2 === 1;
      points.push(at(y + pitch * (k + 1) / 2, sameSide, sameSide ? 16 : 18, sameSide ? x0 : x1));
    }
    points.push(at(y + pitch * turns, true, -6, sx));
    return points;
  }

  function tankHeaterEdge(body, heater, cornerRadius) {
    const side = heater.side === 'right' ? 'right' : 'left';
    const y = heaterHeight(body.h, heater), edge = hasTankRadius(cornerRadius) && tankSide(body, side, y - body.y);
    return edge || [body.x + (side === 'right' ? body.w : 0), y, side];
  }

  /** Shared placement of readings and their drag handles. */
  function tankReading(body, f, style, cornerRadius) {
    const { x, y, w, h } = body, adjusted = hasTankRadius(cornerRadius);
    let sy = y + h * f;
    if (style === 'side') {
      const edge = adjusted && tankSide(body, 'right', sy - y);
      return { x: edge ? edge[0] : x + w, y: sy };
    }
    const bw = Math.min(78, w - 20), bx = x + w / 2 - bw / 2;
    if (adjusted) {
      // Keep the badge readable at a rounded end without changing the sensor's gradient stop.
      const inset = tankSide(body, 'up', bx - x)?.[1] - y || 0;
      const pad = Math.min(h / 2, inset + 12);
      sy = Math.max(y + pad, Math.min(y + h - pad, sy));
    }
    return { x: bx, y: sy, w: bw };
  }

  /** A fitted lead jogs to the port without moving the coil inside the tank. */
  function tankCoilLead(props, name, inner) {
    const native = localPort({ type: 'tank', props }, name), port = drawnPort('tank', props, name);
    if (!port || samePoint(port.point, native.point)) return null;
    const [x, y] = port.point, [ix, iy] = inner;
    if (y === iy) return [port.point, inner];
    const jog = (ix + native.point[0]) / 2;
    return [[x, y], [jog, y], [jog, iy], inner];
  }
  /**
   * Storage tank (buffer / DHW). Everything optional and combinable:
   *  sensors:    { top, mid, bottom } — only listed sensors exist; value null = sensor without value.
   *              Colour gradient is built from the sensors that have values (1 sensor = uniform).
   *  sensorPos:  override sensor heights as fraction of the body, e.g. { top: 0.15 }
   *  sensorStyle:'badge' (values inside the tank, default) | 'side' (ticks + values to the right) | 'none'
   *  cornerRadius: optional radius in drawing units; 0 = square, omitted = original outline
   *  coils:      0–2 (or more) [{ y, turns, pitch, side: 'left'|'right', t, active }]; y/turns/pitch default sensibly
   *  heater:     electric heating rod { on, y = 0.42, side = 'left' }
   *  temps:      legacy [top, mid, bottom] array (implies sensorStyle 'side')
   *  ports:      named water connections { id: { side, at, label, direction } }, each drawn as a nozzle
   *  connected:  render-only: port names pipes use; inline side connections (["left@0.33"]) are also drawn as nozzles
   *  anchors:    render-only: fitted port endpoints (portAnchors); nozzles and coil leads end at them
   */
  function tank({ w = TANK_W, h = TANK_H, temps, sensors, sensorPos = {}, sensorStyle, label = '', sub = '', labelY,
    coils = [], heater, showTemps, ports, connected, cornerRadius, anchors } = {}) {
    const g = uid('tk');
    const body = tankBody({ w, h, cornerRadius }) || { x: TANK_X, y: TANK_Y, w, h, rx: 0, ry: 0 };
    const { x: X, y: Y, rx, ry } = body;
    let style = sensorStyle;
    if (!sensors && Array.isArray(temps)) {
      sensors = { top: temps[0], mid: temps[1], bottom: temps[2] };
      style = style || (showTemps === false ? 'none' : 'side');
    }
    sensors = sensors || {};
    style = style || 'badge';
    if (labelY == null) labelY = style === 'badge' ? 0.1 : 0.34;
    const POS = Object.assign({}, SENSOR_POS, sensorPos);
    const present = ['top', 'mid', 'bottom'].filter((k) => k in sensors);
    const known = present.filter((k) => num(sensors[k])).map((k) => [POS[k], sensors[k]]).sort((a, b) => a[0] - b[0]);
    const stops = known.length ? [[0, known[0][1]], ...known, [1, known[known.length - 1][1]]] : [[0, null], [1, null]];

    // coils
    let coilSvg = '', coilLeads = '';
    coils.forEach((c, i) => {
      const points = tankCoilPoints(body, coils, i, cornerRadius), props = { w, h, coils, cornerRadius, anchors };
      const inlet = anchors && tankCoilLead(props, `coil${i + 1}.in`, points[1]);
      const outlet = anchors && tankCoilLead(props, `coil${i + 1}.out`, points.at(-2));
      if (inlet) points.shift();
      if (outlet) points.pop();
      const draw = (points) => {
        const d = `M${points.map((p) => p.join(' ')).join(' L')}`, col = tempColor(c.t);
        let art = `<path d="${d}" fill="none" stroke="#06090d" stroke-opacity=".5" stroke-width="7" stroke-linejoin="round" stroke-linecap="round"/>`;
        art += `<g opacity="${c.active ? 1 : IDLE}"><path d="${d}" fill="none" stroke="${col}" stroke-width="4.6" stroke-linejoin="round" stroke-linecap="round"/>`;
        art += `<path d="${d}" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="1.2" stroke-linejoin="round" transform="translate(0,-1)"/></g>`;
        if (c.active) art += `<path class="hc-flow" style="--d:.7s" d="${d}" fill="none" stroke="#fff" stroke-width="2" stroke-dasharray="0 12" stroke-linecap="round" stroke-linejoin="round"/>`;
        return art;
      };
      coilSvg += draw(points);
      // A fitted endpoint can lie outside the curved wall, so don't clip its lead.
      if (inlet) coilLeads += draw(inlet);
      if (outlet) coilLeads += draw(outlet.reverse());
    });

    // electric heating rod — heater: { on, power (W), maxPower (W), y, side, showPower }
    let rod = '', flange = '';
    if (heater) {
      const pw = num(heater.power) ? heater.power : null;
      const maxP = heater.maxPower || 3000;
      const on = pw != null ? pw > 20 : !!heater.on;
      const k = !on ? 0 : pw != null ? Math.max(0.15, Math.min(1, pw / maxP)) : 1;
      const right = heater.side === 'right';
      const [x0, y] = tankHeaterEdge(body, heater, cornerRadius);
      const dir = right ? -1 : 1, len = Math.min(w * 0.6, 90);
      let d = `M${x0} ${y} h${dir * 10}`;
      for (let i = 0; i < Math.floor((len - 14) / 8); i++) d += ` l${dir * 4} ${i % 2 ? 5 : -5} l${dir * 4} ${i % 2 ? -5 : 5}`;
      // colour: grey (off) -> dark orange (low) -> bright yellow-orange (full)
      const col = !on ? '#7d8794' : rgb([255, 90 + 120 * k, 26 + 40 * k]);
      rod = `${on ? `<path d="${d}" fill="none" stroke="#ffb15c" stroke-width="${6 + 8 * k}" stroke-linejoin="round" opacity="${(0.15 + 0.35 * k).toFixed(2)}" filter="url(#${g}b)"/>` : ''}
<path d="${d}" fill="none" stroke="#06090d" stroke-opacity=".5" stroke-width="5" stroke-linejoin="round"/>
<path d="${d}" fill="none" stroke="${col}" stroke-width="3" stroke-linejoin="round"/>`;
      // ring at the flange (like the pumps): fills with power/maxPower, solid when relay-only
      const cx = x0 - dir * HEATER_OFFSET, R = 12, CIRC = 2 * Math.PI * R;
      const frac = !on ? 0 : pw != null ? Math.max(0.04, Math.min(1, pw / maxP)) : 1;
      flange = `<path data-outline d="M${x0 + dir * 2} ${y}H${cx + dir * R}" stroke="#6b7480" stroke-width="4"/>
<circle cx="${cx}" cy="${y + 1.5}" r="${R + 3}" fill="#000" opacity=".35"/>
<circle data-outline cx="${cx}" cy="${y}" r="${R + 2.5}" fill="#2a3039"/>
<circle cx="${cx}" cy="${y}" r="${R}" fill="none" stroke="#3a424e" stroke-width="3.5"/>
${frac > 0 ? `<circle cx="${cx}" cy="${y}" r="${R}" fill="none" stroke="${C.ok}" stroke-width="3.5" stroke-linecap="round" stroke-dasharray="${(CIRC * frac).toFixed(2)} ${CIRC.toFixed(2)}" transform="rotate(-90 ${cx} ${y})" filter="url(#${g}g)"/>` : ''}
<path d="M${cx + 1.5} ${y - 7}l-5 8h4l-2 6 6-9h-4l2-5z" fill="${on ? '#ffcc33' : '#6b7480'}"/>`;
      if (pw != null && on && heater.showPower !== false) {
        const txt = pw >= 1000 ? `${(pw / 1000).toFixed(2)} kW` : `${Math.round(pw)} W`;
        const bx = right ? x0 - 72 : x0 + 8;
        flange += `<rect data-outline x="${bx}" y="${y - 31}" width="64" height="17" rx="8.5" fill="#0e131a" fill-opacity=".88" stroke="${on ? '#d9a91c' : '#3e4754'}"/>
<text x="${bx + 32}" y="${y - 19}" text-anchor="middle" class="hc-txt" font-size="10" font-weight="700" fill="${on ? '#ffd76a' : '#8f9bab'}">${txt}</text>`;
      }
    }

    // sensors
    let sens = '';
    present.forEach((k) => {
      const t = sensors[k], { x: bx, y: sy, w: bw } = tankReading(body, POS[k], style, cornerRadius);
      if (style === 'side') {
        sens += `<line data-outline x1="${bx - 4}" y1="${sy}" x2="${bx + 12}" y2="${sy}" stroke="${C.line}" stroke-width="1"/>
<circle data-outline cx="${bx - 2}" cy="${sy}" r="3.4" fill="${tempColor(t)}" stroke="#fff" stroke-width="1.2"/>
<text data-outline x="${bx + 15}" y="${sy + 4}" class="hc-txt" font-size="12" font-weight="600" fill="${C.ink}">${ft(t)}</text>`;
      } else if (style === 'badge') {
        sens += `<rect data-outline x="${bx}" y="${sy - 12}" width="${bw}" height="24" rx="12" fill="#0e131a" fill-opacity=".88" stroke="#3e4754"/>
<circle cx="${bx + 13}" cy="${sy}" r="5" fill="${tempColor(t)}" stroke="#fff" stroke-width="1.2"/>
<text x="${bx + 24}" y="${sy + 4.5}" class="hc-txt" font-size="12" font-weight="700" fill="${num(t) ? C.ink : '#8f9bab'}">${ft(t)}</text>`;
      }
    });

    const attached = new Set();
    const nozzles = [...Object.keys(ports || {}).map((id) => `port.${id}`), ...(Array.isArray(connected) ? connected : [])].map((name) => {
      const p = tankConnection(name, ports), at = p && `${p.side}@${p.at}`;
      if (!p || attached.has(at)) return '';
      attached.add(at);
      const r = drawnPort('tank', { w, h, ports, cornerRadius, anchors }, name);
      return r ? tankNozzle(r, p) : '';
    }).join('');
    return svg(`0 0 ${w + (style === 'side' ? 100 : 80)} ${h + 20}`, `
<defs>
 <linearGradient id="${g}" x1="0" y1="0" x2="0" y2="1">${stops.map(([o, t]) => `<stop offset="${o}" stop-color="${tempColor(t)}"/>`).join('')}</linearGradient>
 <linearGradient id="${g}s" x1="0" y1="0" x2="1" y2="0">
  <stop offset="0" stop-color="#fff" stop-opacity=".22"/><stop offset=".18" stop-color="#fff" stop-opacity=".06"/>
  <stop offset=".55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".38"/>
 </linearGradient>
 <clipPath id="${g}c"><rect x="${X}" y="${Y}" width="${w}" height="${h}" rx="${rx}" ry="${ry}"/></clipPath>
 <filter id="${g}b" x="-20%" y="-100%" width="140%" height="300%"><feGaussianBlur stdDeviation="2.5"/></filter>
 <filter id="${g}g" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="1.4" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
</defs>
<rect x="${X + 3}" y="${Y + 5}" width="${w}" height="${h}" rx="${rx}" ry="${ry}" fill="#000" opacity=".35"/>
<rect x="${X}" y="${Y}" width="${w}" height="${h}" rx="${rx}" ry="${ry}" fill="url(#${g})"/>
<g clip-path="url(#${g}c)">${coilSvg}${rod}</g>
${coilLeads}<rect data-outline="body" x="${X}" y="${Y}" width="${w}" height="${h}" rx="${rx}" ry="${ry}" fill="url(#${g}s)" stroke="#dfe6ee" stroke-opacity=".45" stroke-width="1.5"/>
${flange}
${label ? `<text data-outline x="${X + w / 2}" y="${Y + h * labelY + 6}" text-anchor="middle" class="hc-txt" font-size="15" font-weight="700" fill="#fff" paint-order="stroke" stroke="#000" stroke-opacity=".25" stroke-width="3">${label}</text>` : ''}
${sub ? `<text data-outline x="${X + w / 2}" y="${Y + h * labelY + 22}" text-anchor="middle" class="hc-txt" font-size="11" fill="#fff" fill-opacity=".8">${sub}</text>` : ''}
${sens}${nozzles}`);
  }

  // ---------- plate heat exchanger ----------
  /**
   * Counterflow plate heat exchanger (e.g. fresh-water station).
   * Primary (heating side) on the left: in top [0,35], out bottom [0,115].
   * Secondary (e.g. drinking water) on the right: in bottom [130,115], out top [130,35].
   * primary / secondary: flow active; tPin, tPout, tSin, tSout in °C. media (render-only)
   * colours a stub like its attached domestic water pipe instead of by temperature.
   */
  function hx({ primary = false, secondary = false, tPin = 60, tPout = 30, tSin = 12, tSout = 50, label = '', speedP = 1, speedS = 1, mirror = false, media, livePorts } = {}) {
    const g = uid('hx');
    const inlet = livePorts ? livePorts.includes('secondaryIn') : secondary;
    const outlet = livePorts ? livePorts.includes('secondaryOut') : secondary;
    // mirror: primary on the right, secondary on the left (ports mirrored at x = 130 - x)
    const plates = [];
    const n = 11;
    for (let i = 0; i < n; i++) {
      const x = 42 + i * 4.6;
      plates.push(`<rect x="${x.toFixed(1)}" y="26" width="3" height="98" rx="1.2" fill="url(#${g}${i % 2 ? 's' : 'p'})"/>`);
    }
    const pipe = (d, t, on, sp, port) => `<path data-outline d="${d}" fill="none" stroke="#06090d" stroke-opacity=".45" stroke-width="10" stroke-linejoin="round"/>
<g opacity="${on ? 1 : IDLE}"><path d="${d}" fill="none" stroke="${mediumAt(media, port, tempColor(t))}" stroke-width="7" stroke-linejoin="round"/></g>
${on ? `<path class="hc-flow" style="--d:${(0.9 / Math.max(0.15, num(sp) ? sp : 1)).toFixed(2)}s" d="${d}" fill="none" stroke="#fff" stroke-opacity=".92" stroke-width="2.6" stroke-dasharray="0 12" stroke-linecap="round"/>` : ''}`;
    return svg('0 0 130 150', `
<defs>
 <linearGradient id="${g}p" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${tempColor(tPin)}"/><stop offset="1" stop-color="${tempColor(tPout)}"/></linearGradient>
 <linearGradient id="${g}s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${tempColor(tSout)}"/><stop offset="1" stop-color="${tempColor(tSin)}"/></linearGradient>
 <linearGradient id="${g}b" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#5b6573"/><stop offset=".5" stop-color="#8d98a6"/><stop offset="1" stop-color="#4a5361"/></linearGradient>
</defs>
<g${mirror ? ' transform="translate(130 0) scale(-1 1)"' : ''}>
${pipe('M0 35H36', tPin, primary, speedP, 'primaryIn')}
${pipe('M36 115H0', tPout, primary, speedP, 'primaryOut')}
${pipe('M130 115H94', tSin, inlet, speedS, 'secondaryIn')}
${pipe('M94 35H130', tSout, outlet, speedS, 'secondaryOut')}
<rect x="33" y="17" width="68" height="118" rx="5" fill="#000" opacity=".35"/>
<rect data-outline="body" x="30" y="14" width="68" height="118" rx="5" fill="#2a3039" stroke="#b5bfcc" stroke-opacity=".5"/>
<rect x="30" y="14" width="68" height="8" rx="3" fill="url(#${g}b)"/><rect x="30" y="124" width="68" height="8" rx="3" fill="url(#${g}b)"/>
<g opacity="${primary || inlet || outlet ? 1 : 0.6}">${plates.join('')}</g>
<rect x="34" y="31" width="7" height="8" rx="2" fill="#6b7480"/><rect x="34" y="111" width="7" height="8" rx="2" fill="#6b7480"/>
<rect x="87" y="31" width="7" height="8" rx="2" fill="#6b7480"/><rect x="87" y="111" width="7" height="8" rx="2" fill="#6b7480"/>
</g>
<text data-outline x="${mirror ? 129 : 1}" y="27" text-anchor="${mirror ? 'end' : 'start'}" class="hc-txt" font-size="7.5" fill="#8f9bab">${ft(tPin)}</text>
<text data-outline x="${mirror ? 129 : 1}" y="130" text-anchor="${mirror ? 'end' : 'start'}" class="hc-txt" font-size="7.5" fill="#8f9bab">${ft(tPout)}</text>
<text data-outline x="${mirror ? 1 : 129}" y="27" text-anchor="${mirror ? 'start' : 'end'}" class="hc-txt" font-size="7.5" fill="#8f9bab">${ft(tSout)}</text>
<text data-outline x="${mirror ? 1 : 129}" y="130" text-anchor="${mirror ? 'start' : 'end'}" class="hc-txt" font-size="7.5" fill="#8f9bab">${ft(tSin)}</text>
${label ? `<text data-outline x="64" y="147" text-anchor="middle" class="hc-txt" font-size="9" fill="#c3ccd8">${label}</text>` : ''}`);
  }

  // Port layout presets of the radiator and the collector: both connections on the same side
  // or on opposite sides. `side` places the first connection (radiator in, collector out, both
  // at the top); the second one sits on the same or the opposite side at the bottom.
  const SIDE_PRESETS = {
    radiator: { first: 'in', second: 'out', connect: 'opposite', side: 'left' },
    collector: { first: 'out', second: 'in', connect: 'same', side: 'right' },
  };
  const CONNECT_MODES = ['same', 'opposite'];
  /** Sides of both connections, e.g. {in: 'left', out: 'right'}; null for invalid props. */
  function presetSides(type, { connect, side } = {}) {
    const d = SIDE_PRESETS[type];
    if (connect != null && !CONNECT_MODES.includes(connect)) return null;
    if (side != null && side !== 'left' && side !== 'right') return null;
    const a = side || d.side, other = a === 'left' ? 'right' : 'left';
    return { [d.first]: a, [d.second]: (connect || d.connect) === 'same' ? a : other };
  }
  const drawnSides = (type, p) => presetSides(type, p) || presetSides(type);

  // Keep the solid weather indicator in the silhouette, but not the animated rays.
  const weatherIcon = (x, y, sun) => `<g transform="translate(${x} ${y})">${sun > 0
    ? `<g class="hc-rot hc-spin" style="--d:14s">${[0, 45, 90, 135, 180, 225, 270, 315].map((a) => `<line x1="0" y1="-13" x2="0" y2="-18" stroke="#ffd24a" stroke-width="2.4" stroke-linecap="round" transform="rotate(${a})" opacity="${0.4 + 0.6 * sun}"/>`).join('')}<circle r="18.5" fill="none"/></g><circle data-outline r="9.5" fill="#ffcc33" stroke="#fff2b0" stroke-width="1.2"/>`
    : '<path data-outline d="M3 -9 A9.5 9.5 0 1 0 9 4 A7.5 7.5 0 1 1 3 -9Z" fill="#c9d3e6"/>'}</g>`;

  // ---------- flat-plate solar collector ----------
  /** anchors: render-only fitted port endpoints (portAnchors); a stub jogs outside the body to reach one. */
  function collector({ tTop = 20, tBot = 15, flow = false, sun = 0, connect, side, anchors, anchorScale } = {}) {
    const at = drawnSides('collector', { connect, side });
    const fit = presetSides('collector', { connect, side }) ? { connect, side, anchors, anchorScale } : {};
    const stub = (s, y, t, name) => {
      const fy = drawnPort('collector', fit, name)?.point[1] ?? y;
      const d = fy === y ? (s === 'left' ? `M0 ${y}H10` : `M140 ${y}H156`) : s === 'left' ? `M0 ${fy}H5V${y}H10` : `M140 ${y}H148V${fy}H156`;
      return `<path data-outline d="${d}" fill="none" stroke="${tempColor(t)}" stroke-width="7" stroke-linejoin="round"/>`;
    };
    const g = uid('sc');
    const risers = [];
    for (let x = 30; x <= 120; x += 15) risers.push(`M${x} 158V36`);
    const hdrs = 'M24 36H126M24 158H126';
    const night = sun <= 0;
    return svg('0 0 160 200', `
<defs>
 <linearGradient id="${g}" gradientUnits="userSpaceOnUse" x1="0" y1="158" x2="0" y2="36"><stop offset="0" stop-color="${tempColor(tBot)}"/><stop offset="1" stop-color="${tempColor(tTop)}"/></linearGradient>
 <linearGradient id="${g}a" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${night ? '#101826' : '#1b2c48'}"/><stop offset="1" stop-color="${night ? '#0b111b' : '#132036'}"/></linearGradient>
</defs>
<rect x="13" y="23" width="128" height="160" rx="7" fill="#000" opacity=".35"/>
<rect data-outline="body" x="10" y="20" width="130" height="160" rx="7" fill="#3a424e" stroke="#b5bfcc" stroke-opacity=".6" stroke-width="1.2"/>
<rect x="17" y="27" width="116" height="146" rx="3" fill="url(#${g}a)"/>
<path d="${risers.join('')}" fill="none" stroke="url(#${g})" stroke-width="4" stroke-linecap="round"/>
<path d="${hdrs}" fill="none" stroke="url(#${g})" stroke-width="6" stroke-linecap="round"/>
${flow ? `<path class="hc-flow" style="--d:1.1s" d="${risers.join('')}" fill="none" stroke="#fff" stroke-opacity=".85" stroke-width="1.8" stroke-dasharray="0 12" stroke-linecap="round"/>` : ''}
<polygon points="17,120 75,27 100,27 17,160" fill="#fff" opacity=".06"/>
<polygon points="17,173 33,173 133,60 133,40" fill="#fff" opacity=".04"/>
${stub(at.out, 36, tTop, 'out')}${stub(at.in, 158, tBot, 'in')}
${weatherIcon(132, 20, sun)}
<text data-outline x="75" y="196" text-anchor="middle" class="hc-txt" font-size="11" fill="${C.ink}">${ft(tTop)} / ${ft(tBot)}</text>`);
  }

  // ---------- radiator ----------
  /** anchors: render-only fitted port endpoints (portAnchors); a stub jogs outside the body to reach one. */
  function radiator({ tIn = 45, tOut = 35, flow = true, connect, side, anchors, anchorScale } = {}) {
    const g = uid('rd');
    const at = drawnSides('radiator', { connect, side });
    const fit = presetSides('radiator', { connect, side }) ? { connect, side, anchors, anchorScale } : {};
    const stub = (s, y, t, name) => {
      const fy = drawnPort('radiator', fit, name)?.point[1] ?? y;
      const d = fy === y ? (s === 'left' ? `M2 ${y}H12` : `M168 ${y}H178`) : s === 'left' ? `M14 ${y}H7V${fy}H2` : `M166 ${y}H173V${fy}H178`;
      return `<path data-outline d="${d}" fill="none" stroke="${tempColor(t)}" stroke-width="7" stroke-linejoin="round"/>`;
    };
    const hot = tIn >= 33 && flow;
    const fins = [];
    for (let i = 0; i < 7; i++) fins.push(`<rect x="${22 + i * 19}" y="34" width="10" height="52" rx="5" fill="none" stroke="#fff" stroke-opacity=".6" stroke-width="2"/>`);
    const waves = hot ? [35, 62, 89, 116, 143].map((x, i) =>
      `<path class="hc-rise" style="animation-delay:${(i * 0.53).toFixed(2)}s" d="M${x} 22 q5 -4 0 -8 q-5 -4 0 -8" fill="none" stroke="${tempColor(tIn)}" stroke-width="2.6" stroke-linecap="round"/>`).join('') : '';
    return svg('0 0 180 112', `
<defs><linearGradient id="${g}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${tempColor(tIn)}"/><stop offset="1" stop-color="${tempColor(tOut)}"/></linearGradient></defs>
${waves}
${stub(at.in, 36, tIn, 'in')}${stub(at.out, 86, tOut, 'out')}
<rect x="13" y="29" width="155" height="66" rx="9" fill="#000" opacity=".35"/>
<rect data-outline="body" x="10" y="26" width="155" height="66" rx="9" fill="url(#${g})" opacity="${flow ? 1 : .6}" stroke="#e3e9f0" stroke-opacity=".5" stroke-width="1.2"/>
<rect x="10" y="26" width="155" height="22" rx="9" fill="#fff" opacity=".1"/>
${fins.join('')}
<text data-outline x="88" y="108" text-anchor="middle" class="hc-txt" font-size="11" fill="${C.ink}">${ft(tIn)} → ${ft(tOut)}</text>`);
  }

  // ---------- boiler ----------
  const BOILER_FUELS = ['oil', 'gas', 'pellet', 'wood gasification'];
  const BURN_PHASES = { 'heating up': 'Heating up', burning: 'Burning', 'burning out': 'Burning out' };

  function pelletFeed(g, level) {
    const pct = num(level) ? Math.min(100, Math.max(0, level)) : null;
    const hopper = 'M50 72H100V91L83 105H67L50 91Z';
    return `<defs>
<clipPath id="${g}h"><path d="${hopper}"/></clipPath>
<pattern id="${g}s" width="10" height="7" patternUnits="userSpaceOnUse"><rect width="10" height="7" fill="#775027"/><path d="M1 2l3 1m2 2l3 -1" stroke="#d8ab65" stroke-width="2" stroke-linecap="round"/></pattern>
</defs>
<g data-pellet-store="">
<path d="${hopper}" fill="#14191f" stroke="#9b8871"/>
<rect x="50" y="${105 - (pct ?? (level === undefined ? 50 : 0)) * .33}" width="50" height="33" fill="url(#${g}s)" clip-path="url(#${g}h)"/>
<path d="M48 72H102" stroke="#c2aa8b" stroke-width="3" stroke-linecap="round"/>
${level === undefined ? '' : `<rect x="57" y="76" width="36" height="16" rx="4" fill="#16191d"/><text x="75" y="88" text-anchor="middle" class="hc-txt" font-size="11" fill="${pct === null ? C.muted : C.ink}">${pct === null ? '–' : `${Math.round(pct)}%`}</text>`}
</g>
<g data-pellet-auger="">
<path d="M75 105V129L88 144" fill="none" stroke="#8f806d" stroke-width="9" stroke-linejoin="round"/>
<path d="M72 117l6 3 -6 3 6 3 -3 3 6 1 -2 5 6 0 -2 5" fill="none" stroke="#3b3024" stroke-width="1.5"/>
</g>`;
  }

  function woodDoors() {
    return `<g data-wood-fill-door="">
<rect x="46" y="79" width="58" height="29" rx="4" fill="#242025" stroke="#9c8476"/>
<path d="M54 84v19m6 -5l15 -10m-9 13l15 -10" stroke="#b58a65" stroke-width="3" stroke-linecap="round"/>
<path d="M93 87v12h5" fill="none" stroke="#c3a78d" stroke-width="2.5" stroke-linecap="round"/>
</g>
<rect data-wood-firebox="" x="45" y="121" width="62" height="47" rx="5" fill="#141113" stroke="#846b61"/>`;
  }

  /**
   * anchors: render-only fitted port endpoints (portAnchors). The internal loop keeps its
   * place above the burner; between the body and a fitted port it jogs to the port's height.
   */
  function boiler({ on = false, fault = false, tFlow = 60, tRet = 40, label, side = 'right', flow = false, speed = 1,
    fuel = 'oil', pelletLevel, tFlue, burnPhase, anchors, anchorScale } = {}) {
    const L = side === 'left';
    const at = (name, y) => drawnPort('boiler', { side: L ? 'left' : 'right', anchors, anchorScale }, name)?.point[1] ?? y;
    const fy = at('flow', 112), ry = at('return', 156), e = L ? 0 : 156, j = L ? 5 : 148;
    const gas = fuel === 'gas', pellet = fuel === 'pellet', wood = fuel === 'wood gasification';
    const solid = pellet || wood;
    if (label === undefined) label = pellet ? 'Pellet boiler' : wood ? 'Wood gasification' : gas ? 'Gas boiler' : 'Oil boiler';
    const g = uid('bo');
    const burning = on && !fault;
    const phase = typeof burnPhase === 'string' ? burnPhase.trim().toLowerCase().replace(/[-_\s]+/g, ' ') : '';
    const telemetry = (x, y, value, known, anchor = 'start') => `<text x="${x}" y="${y}" text-anchor="${anchor}" class="hc-txt" font-size="10" fill="${known ? C.ink : C.muted}">${value}</text>`;
    const readings = [
      wood && tFlue !== undefined && telemetry(24, 65, `Flue ${num(tFlue) ? ftL(tFlue, 0) : '–'}`, num(tFlue)),
      wood && burnPhase !== undefined && telemetry(75, 76, Object.hasOwn(BURN_PHASES, phase) ? BURN_PHASES[phase] : '–', Object.hasOwn(BURN_PHASES, phase), 'middle'),
    ].filter(Boolean).join('');
    const flames = !burning ? '' : gas
      ? [58, 66, 74, 82, 90, 98, 106].map((x, i) => `
<path class="hc-flick" style="animation-delay:${(i * 0.05).toFixed(2)}s" d="M${x} 160 C${x - 4} 154 ${x - 3} 148 ${x} ${140 + (i % 2) * 4} C${x + 3} 148 ${x + 4} 154 ${x} 160Z" fill="url(#${g}b)"/>`).join('')
      : (pellet ? [86, 96] : wood ? [59, 73, 87] : [62, 76, 90, 104]).map((x, i) => `
<path class="hc-flick" style="animation-delay:${i * 0.07}s" d="M${x} 160 C${x - 8} 150 ${x - 5} 140 ${x} ${128 + (i % 2) * 6} C${x + 5} 140 ${x + 8} 150 ${x} 160Z" fill="url(#${g}f)"/>`).join('');
    return svg('0 0 160 200', `
<defs>
 <linearGradient id="${g}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${pellet ? '#63736b' : wood ? '#70605b' : gas ? '#7d8796' : '#4d5665'}"/><stop offset="1" stop-color="${pellet ? '#323d39' : wood ? '#393033' : gas ? '#4e5765' : '#2b313b'}"/></linearGradient>
 <linearGradient id="${g}p" gradientUnits="userSpaceOnUse" x1="0" y1="108" x2="0" y2="158"><stop offset="0" stop-color="${tempColor(tFlow)}"/><stop offset="1" stop-color="${tempColor(tRet)}"/></linearGradient>
 <radialGradient id="${g}f" cx=".5" cy=".85" r=".8"><stop offset="0" stop-color="#fff7c2"/><stop offset=".35" stop-color="#ffc233"/><stop offset=".75" stop-color="#ff6a1a"/><stop offset="1" stop-color="#d2301a" stop-opacity=".2"/></radialGradient>
 <radialGradient id="${g}b" cx=".5" cy=".9" r=".9"><stop offset="0" stop-color="#e8f6ff"/><stop offset=".35" stop-color="#6cc0ff"/><stop offset=".8" stop-color="#2f6be0"/><stop offset="1" stop-color="#ffb040" stop-opacity=".5"/></radialGradient>
 <radialGradient id="${g}g" cx=".5" cy=".8" r=".7"><stop offset="0" stop-color="${gas ? '#4aa8ff' : '#ff8a2a'}" stop-opacity="${gas ? .4 : .55}"/><stop offset="1" stop-color="${gas ? '#4aa8ff' : '#ff8a2a'}" stop-opacity="0"/></radialGradient>
</defs>
<rect data-outline="" x="62" y="2" width="26" height="22" rx="2" fill="#555e6b" stroke="#8f9bab" stroke-opacity=".5"/>
<rect x="13" y="23" width="130" height="165" rx="10" fill="#000" opacity=".35"/>
<rect data-outline="body" x="10" y="20" width="130" height="165" rx="10" fill="url(#${g})" stroke="#b5bfcc" stroke-opacity=".45" stroke-width="1.2"/>
<rect x="22" y="32" width="62" height="24" rx="4" fill="#0c1117" stroke="#3e4754"/>
<text x="53" y="49" text-anchor="middle" class="hc-txt" font-size="13" font-weight="700" fill="${fault ? C.fault : burning ? '#ffb44a' : '#7f8a99'}">${fault ? 'F 28' : ftL(tFlow, 0)}</text>
<circle cx="102" cy="44" r="4" fill="${fault ? C.fault : burning ? C.ok : C.muted}"${fault ? ' class="hc-pulse"' : ''}/>
<circle cx="118" cy="44" r="4" fill="#3b4451"/>
<rect x="22" y="98" width="106" height="74" rx="8" fill="#0a0e13" stroke="#56606d" stroke-width="1.4"/>
${pellet ? pelletFeed(g, pelletLevel) : wood ? woodDoors() : ''}${readings}${burning ? `<rect x="22" y="98" width="106" height="74" rx="8" fill="url(#${g}g)"/>` : ''}
${flames}
${burning ? '<rect x="52" y="160" width="62" height="5" rx="2" fill="#6b7480"/>' : '<rect x="52" y="160" width="62" height="5" rx="2" fill="#3b4451"/>'}
${(() => { const d = `M${e} ${ry}${ry === 156 ? '' : `H${j}V156`}${L ? 'H104Q114 156 114 146V122Q114 112 104 112' : 'H46Q36 156 36 146V122Q36 112 46 112'}${fy === 112 ? '' : `H${j}V${fy}`}H${e}`;
  const dots = flow ? `<path class="hc-flow" style="--d:${(0.9 / Math.max(0.15, num(speed) ? speed : 1)).toFixed(2)}s" d="${d}" fill="none" stroke="#fff" stroke-opacity=".92" stroke-width="2.6" stroke-dasharray="0 12" stroke-linecap="round" stroke-linejoin="round"/>` : '';
  return `<path data-outline="" d="${d}" fill="none" stroke="#06090d" stroke-opacity=".6" stroke-width="10" stroke-linejoin="round"/><path d="${d}" fill="none" stroke="url(#${g}p)" stroke-width="7" stroke-linejoin="round" opacity="${flow ? 1 : IDLE}"/>${dots}`; })()}
<text data-outline="" x="75" y="${solid ? 181 : 80}" text-anchor="middle" class="hc-txt" font-size="10" fill="#c3ccd8">${label == null ? '' : xml(label)}</text>`);
  }

  // ---------- heat pump (monobloc outdoor unit) ----------
  /**
   * connected: render-only port names pipes use; the power port gets a nozzle when wired.
   * anchors: render-only fitted port endpoints (portAnchors); flow and return lines jog
   * outside the body to reach one.
   */
  function heatpump({ mode = 'off', cop = 0, tFlow = 35, tRet = 30, tOut = 4, connected, anchors, anchorScale } = {}) {
    const g = uid('hp');
    const line = (name, y, x) => {
      const fy = drawnPort('heatpump', { anchors, anchorScale }, name)?.point[1] ?? y;
      return fy === y ? `M0 ${y}H${x}` : `M0 ${fy}H4V${y}H${x}`;
    };
    const running = mode === 'heat';
    const defrost = mode === 'defrost';
    const blades = [0, 120, 240].map((a) => `<path d="M0 0 C10 -6 24 -22 20 -40 C10 -40 2 -22 0 0Z" transform="rotate(${a})"/>`).join('');
    const grille = [14, 24, 34, 44, 52].map((r) => `<circle r="${r}" fill="none" stroke="#5a6574" stroke-opacity=".55" stroke-width="1"/>`).join('');
    const STATUS = { off: ['Off', C.muted], heat: ['Heating', '#ff9a4a'], defrost: ['Defrost', '#8fd3ff'] };
    // null (unassigned/unavailable) or an unknown mode draws as off instead of breaking the drawing
    const status = Object.hasOwn(STATUS, mode) ? STATUS[mode] : STATUS.off;
    return svg('0 0 260 180', `
<defs>
 <linearGradient id="${g}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4a5361"/><stop offset="1" stop-color="#2a3039"/></linearGradient>
 <radialGradient id="${g}f" r=".5"><stop offset="0" stop-color="#9fdcff" stop-opacity=".45"/><stop offset="1" stop-color="#9fdcff" stop-opacity=".08"/></radialGradient>
</defs>
<rect x="11" y="13" width="230" height="155" rx="10" fill="#000" opacity=".35"/>
<rect data-outline="body" x="8" y="10" width="230" height="155" rx="10" fill="url(#${g})" stroke="#b5bfcc" stroke-opacity=".45" stroke-width="1.2"/>
<rect x="20" y="24" width="88" height="54" rx="6" fill="#0c1117" stroke="#3e4754"/>
<text x="30" y="44" class="hc-txt" font-size="11" fill="#8f9bab">COP</text>
<text x="30" y="68" class="hc-txt" font-size="22" font-weight="700" fill="${running ? C.ink : '#5f6a79'}">${running ? f(cop) : '–'}</text>
<circle cx="96" cy="38" r="4" fill="${status[1]}"${defrost ? ' class="hc-pulse"' : ''}/>
<text x="20" y="98" class="hc-txt" font-size="12" font-weight="600" fill="${status[1]}">${status[0]}</text>
<text x="20" y="116" class="hc-txt" font-size="10" fill="#8f9bab">Outdoor ${ft(tOut)}</text>
<g opacity="${running ? 1 : IDLE}"><path data-outline d="${line('flow', 134, 58)}" fill="none" stroke="${tempColor(tFlow)}" stroke-width="7" stroke-linejoin="round"/>
<path data-outline d="${line('return', 152, 58)}" fill="none" stroke="${tempColor(tRet)}" stroke-width="7" stroke-linejoin="round"/></g>
<circle cx="58" cy="134" r="5" fill="#59636f"/><circle cx="58" cy="152" r="5" fill="#59636f"/>
${running ? `<path class="hc-flow hc-rev" style="--d:.8s" d="${line('flow', 134, 52)}" fill="none" stroke="#fff" stroke-width="2.6" stroke-dasharray="0 12" stroke-linecap="round" stroke-linejoin="round"/><path class="hc-flow" style="--d:.8s" d="${line('return', 152, 52)}" fill="none" stroke="#fff" stroke-width="2.6" stroke-dasharray="0 12" stroke-linecap="round" stroke-linejoin="round"/>` : ''}
<text x="68" y="138" class="hc-txt" font-size="10" fill="#c3ccd8">Flow ${ft(tFlow)}</text>
<text x="68" y="156" class="hc-txt" font-size="10" fill="#c3ccd8">Return ${ft(tRet)}</text>
<g transform="translate(184 88)">
 <circle data-outline r="58" fill="#1a1f27" stroke="#6b7685" stroke-opacity=".6" stroke-width="2"/>
 <g class="hc-rot${running ? ' hc-spin' : ''}" style="--d:.55s" fill="${running ? '#aab6c4' : '#5b6675'}"><circle r="42" fill="none"/>${blades}</g>
 <circle r="9" fill="#7d8999" stroke="#1a1f27" stroke-width="2"/>
 ${grille}
 <path d="M-56 0H56M0 -56V56" stroke="#5a6574" stroke-opacity=".5" stroke-width="1"/>
 ${defrost ? `<circle r="56" fill="url(#${g}f)"/><g stroke="#e6f6ff" stroke-width="2.4" stroke-linecap="round" class="hc-pulse">${[0, 60, 120].map((a) => `<g transform="rotate(${a})"><line y1="-16" y2="16"/><line x1="-5" y1="-11" x2="0" y2="-16"/><line x1="5" y1="-11" x2="0" y2="-16"/><line x1="-5" y1="11" x2="0" y2="16"/><line x1="5" y1="11" x2="0" y2="16"/></g>`).join('')}</g>` : ''}
</g>${powerNozzles('heatpump', ['power'], connected, anchors, anchorScale)}`);
  }

  // ---------- PV panel ----------
  /** connected: render-only port names pipes use; wired outputs get a nozzle (at its fitted endpoint, render-only anchors). */
  function pv({ power = 0, sun = 0, peak = 6000, connected, anchors, anchorScale } = {}) {
    const g = uid('pv');
    if (!num(power)) power = null;
    const producing = power > 20;
    const cells = [];
    for (let r = 0; r < 4; r++) for (let c = 0; c < 6; c++)
      cells.push(`<rect x="${22 + c * 27}" y="${22 + r * 24}" width="25" height="22" rx="1.5" fill="url(#${g}c)"/>`);
    const kw = power == null ? '– W' : power >= 1000 ? `${(power / 1000).toFixed(2)} kW` : `${Math.round(power)} W`;
    const pct = Math.max(0, Math.min(1, power / peak));
    return svg('0 0 210 160', `
<defs>
 <linearGradient id="${g}c" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${producing ? '#2c4f8f' : '#1b2a45'}"/><stop offset="1" stop-color="${producing ? '#16305f' : '#0f1828'}"/></linearGradient>
 <linearGradient id="${g}s" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".22"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
 <clipPath id="${g}k"><rect x="18" y="18" width="166" height="102" rx="3"/></clipPath>
</defs>
<rect x="17" y="17" width="172" height="110" rx="6" fill="#000" opacity=".35"/>
<rect data-outline="body" x="14" y="14" width="172" height="110" rx="6" fill="#3a424e" stroke="#b5bfcc" stroke-opacity=".6" stroke-width="1.2"/>
<rect x="18" y="18" width="164" height="102" rx="3" fill="#0b1220"/>
${cells.join('')}
<path d="M18 120 L182 18" stroke="#fff" stroke-opacity=".05" stroke-width="30" clip-path="url(#${g}k)"/>
${producing ? `<g clip-path="url(#${g}k)"><rect class="hc-sweep" x="-60" y="18" width="60" height="102" fill="url(#${g}s)" transform="skewX(-20)"/></g>` : ''}
${weatherIcon(184, 16, sun)}
<rect data-outline x="40" y="132" width="120" height="24" rx="12" fill="#0e131a" stroke="#3e4754"/>
<rect x="44" y="136" width="${(112 * pct).toFixed(1)}" height="16" rx="8" fill="#ffcc33" opacity=".22"/>
<path d="M54 139l-5 9h5l-2 6 7-10h-5l2-5z" fill="${producing ? '#ffcc33' : '#5b6573'}"/>
<text x="104" y="149" text-anchor="middle" class="hc-txt" font-size="12" font-weight="700" fill="${producing ? C.ink : '#7f8a99'}">${kw}</text>
${powerNozzles('pv', ['out', 'aux'], connected, anchors, anchorScale)}`);
  }

  /**
   * electric line. pv = share of PV power 0..1 (amber) vs grid (electric blue); unknown = amber.
   * Unpowered lines are dark without dots.
   */
  function wire(d, { on = false, speed = 1, pv = 1 } = {}) {
    // PV = amber, grid = electric blue; mixed = amber line with blue stripes in proportion
    // (no blended colour: a blend of the two reads as grey, i.e. "off")
    const k = num(pv) ? Math.max(0, Math.min(1, pv)) : 1;
    const AMBER = '#e9b220', BLUE = '#4aa3ff';
    let s = `<path d="${d}" fill="none" stroke="#06090d" stroke-opacity=".45" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/>`;
    if (!on) return s + `<path d="${d}" fill="none" stroke="#3d4350" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>`;
    s += `<path d="${d}" fill="none" stroke="${k > 0 ? AMBER : BLUE}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>`;
    if (k > 0.02 && k < 0.98) s += `<path d="${d}" fill="none" stroke="${BLUE}" stroke-width="3" stroke-linejoin="round" stroke-dasharray="${(12 * (1 - k)).toFixed(1)} ${(12 * k).toFixed(1)}"/>`;
    s += `<path class="hc-flow" style="--d:${(0.6 / Math.max(0.15, num(speed) ? speed : 1)).toFixed(2)}s" d="${d}" fill="none" stroke="#fff" stroke-opacity=".9" stroke-width="2.4" stroke-dasharray="0 12" stroke-linecap="round"/>`;
    return s;
  }

  function pressureState(p, min, max, relief) {
    return !num(p) ? 'none' : p < min || p >= relief ? 'alarm' : p > max ? 'warn' : 'ok';
  }

  // ---------- expansion vessel (MAG) = pressure display ----------
  const vesselSides = ({ orientation } = {}) => orientation === 'horizontal' ? ['right', 'left'] : ['bottom', 'top'];

  function vesselFrame(props) {
    const sides = vesselSides(props);
    const side = sides.includes(props.portSide) ? props.portSide : sides[0];
    // The unrotated nozzle starts on the bottom side.
    return quarterTurn(DIRECTIONS[(SIDES.indexOf(side) + 3) % 4], 84, 144);
  }

  /** Pressure in bar, with an optional level representing pressure (not fluid volume). */
  function vessel(props = {}) {
    const { label = '', color = 'red', p, min = 1.0, max = 2.5, relief = 3.0, display } = props;
    const scaleMax = num(props.scaleMax) && props.scaleMax > 0 ? props.scaleMax : 4;
    const g = uid('mg'), frame = vesselFrame(props);
    const horizontal = props.orientation === 'horizontal';
    const [cx, cy] = frame.point(42, 63);
    const st = pressureState(p, min, max, relief);
    const rim = color === 'white' ? ['#eef1f5', '#aab3bf'] : ['#e0584c', '#9e2e26'];
    const valCol = { none: '#8f9bab', ok: C.ink, warn: C.warn, alarm: '#ff8a8a' }[st];
    const analog = display === 'analog', showDial = display !== 'digital' && display !== 'level';
    const combined = showDial && !analog;
    const dialX = cx - 37 - (combined && horizontal ? 23 : 0);
    const dialY = cy - 37 - (combined && !horizontal ? 11 : analog ? 5 : 0);
    const dial = showDial ? gauge({ p, min, max, relief, scaleMax, compact: combined, bare: true, analogOnly: analog })
      .replace('<svg ', `<svg x="${dialX}" y="${dialY}" width="74" height="74" `) : '';
    const tx = cx + (combined && horizontal ? 25 : 0);
    const ty = cy + (combined && !horizontal ? (label ? 29 : 33) : 1);
    const labelY = analog ? cy + 26 : ty + 12;
    const innerW = horizontal ? 102 : 68, innerH = horizontal ? 68 : 102;
    const innerX = cx - innerW / 2, innerY = cy - innerH / 2;
    const inner = `x="${innerX}" y="${innerY}" width="${innerW}" height="${innerH}" rx="34"`;
    const level = display === 'level' && num(p) ? Math.min(1, Math.max(0, p / scaleMax)) : 0;
    const fillH = (innerH * level).toFixed(2), fillY = (innerY + innerH - fillH).toFixed(2);
    const levelColor = { ok: C.ok, warn: C.warn, alarm: C.fault }[st];
    return svg(`0 0 ${frame.w} ${frame.h}`, `
<defs>
 <linearGradient id="${g}r" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${rim[1]}"/><stop offset=".35" stop-color="${rim[0]}"/><stop offset="1" stop-color="${rim[1]}"/></linearGradient>
 <radialGradient id="${g}f" cx="40%" cy="30%" r="85%"><stop offset="0" stop-color="#2a313b"/><stop offset="1" stop-color="#0f1419"/></radialGradient>
 ${level > 0 ? `<clipPath id="${g}k"><rect ${inner}/></clipPath>` : ''}
</defs>
<g transform="${frame.transform}">
<path data-outline d="M42 122V144" stroke="#4a5361" stroke-width="7"/>
<rect data-outline x="35" y="117" width="14" height="9" rx="2" fill="#6b7480"/>
<rect x="6" y="11" width="76" height="110" rx="38" fill="#000" opacity=".35"/>
<rect data-outline="body" x="3" y="7" width="78" height="112" rx="39" fill="url(#${g}r)"/>
<rect data-outline x="36" y="0" width="12" height="9" rx="2" fill="#8d97a4"/>
</g>
<rect ${inner} fill="url(#${g}f)"/>
${level > 0 ? `<g clip-path="url(#${g}k)"><rect x="${innerX}" y="${fillY}" width="${innerW}" height="${fillH}" fill="${levelColor}" fill-opacity=".36"/>
<path d="M${innerX} ${fillY}h${innerW}" stroke="${levelColor}" stroke-opacity=".65"/></g>` : ''}
${st === 'alarm' ? `<rect class="hc-pulse" ${inner} fill="none" stroke="${C.fault}" stroke-width="3"/>` : ''}
${dial}
${analog ? '' : `<text x="${tx}" y="${ty}" text-anchor="middle" class="hc-txt" font-size="16" font-weight="700" fill="${valCol}">${fpv(p)}</text>`}
<text data-outline x="${tx}" y="${labelY}" text-anchor="middle" class="hc-txt" font-size="9" fill="#8f9bab">${pUnit()}${label ? ` · ${xml(label)}` : ''}</text>`);
  }

  // ---------- pressure gauge ----------
  /**
   * p: pressure in bar (null = no sensor). Green band min..max, amber max..relief,
   * red below min and from relief (safety valve) up. scaleMax = end of the dial.
   */
  function gauge({ p = null, min = 1.0, max = 2.5, relief = 3.0, scaleMax = 4, label = '', compact = false, bare = false, analogOnly = false } = {}) {
    const g = uid('gg');
    const CX = 50, CY = 50, R = 38;
    const ang = (v) => (225 - 270 * Math.max(0, Math.min(1, v / scaleMax))) * Math.PI / 180;
    const pt = (v, r) => [CX + r * Math.cos(ang(v)), CY - r * Math.sin(ang(v))];
    const arc = (v1, v2, r, col, w) => {
      if (v2 <= v1) return '';
      const [x1, y1] = pt(v1, r), [x2, y2] = pt(v2, r);
      const large = (270 * (v2 - v1) / scaleMax) > 180 ? 1 : 0;
      return `<path d="M${x1.toFixed(2)} ${y1.toFixed(2)} A${r} ${r} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}" fill="none" stroke="${col}" stroke-width="${w}"/>`;
    };
    const known = num(p);
    const state = !known ? 'none' : p < min || p >= relief ? 'alarm' : p > max ? 'warn' : 'ok';
    const col = { none: '#6c7786', ok: C.ok, warn: C.warn, alarm: C.fault }[state];
    // ticks at "nice" steps in the display unit (bar: 1 / 0.5, psi: 10 or 20 / half)
    let ticks = '';
    const dMax = pConv(scaleMax);
    const major = [0.5, 1, 2, 5, 10, 20, 25, 50, 100].find((m) => dMax / m <= 5) || 100;
    for (let k = 0; k * major / 2 <= dMax + 1e-9; k++) {
      const dv = k * major / 2, v = dv / pConv(1), isMajor = k % 2 === 0;
      const [a, b] = pt(v, R - 7), [c, d] = pt(v, R - (isMajor ? 13 : 10));
      ticks += `<line x1="${a.toFixed(2)}" y1="${b.toFixed(2)}" x2="${c.toFixed(2)}" y2="${d.toFixed(2)}" stroke="#c3ccd8" stroke-width="${isMajor ? 1.4 : .8}"/>`;
      if (isMajor && !compact) { const [tx, ty] = pt(v, R - 20); ticks += `<text x="${tx.toFixed(1)}" y="${(ty + 3).toFixed(1)}" text-anchor="middle" class="hc-txt" font-size="7" fill="#8f9bab">${+dv.toFixed(1)}</text>`; }
    }
    const nAng = ang(known ? p : 0) * 180 / Math.PI;
    return svg('0 0 100 100', `
<defs><radialGradient id="${g}" cx="40%" cy="30%" r="80%"><stop offset="0" stop-color="#2a313b"/><stop offset="1" stop-color="#11161c"/></radialGradient></defs>
${bare ? '' : `<circle cx="50" cy="52" r="47" fill="#000" opacity=".35"/>
<circle data-outline="body" cx="50" cy="50" r="47" fill="#59636f"/>
<circle cx="50" cy="50" r="44" fill="url(#${g})"${state === 'alarm' ? ` stroke="${C.fault}" stroke-width="2.5" class="hc-pulse"` : ''}/>`}
${arc(0, min, R - 3, C.fault, 4)}${arc(min, max, R - 3, C.ok, 4)}${arc(max, relief, R - 3, C.warn, 4)}${arc(relief, scaleMax, R - 3, C.fault, 4)}
${ticks}
<g transform="rotate(${(-nAng).toFixed(1)} ${CX} ${CY})" opacity="${known ? 1 : .25}">
 <path d="M${CX - 4} ${CY + 2} L${CX + R - 8} ${CY} L${CX - 4} ${CY - 2} Z" fill="${known ? '#f2f5f8' : '#8f9bab'}"/>
</g>
<circle cx="${CX}" cy="${CY}" r="4.5" fill="#8b97a6" stroke="#11161c" stroke-width="1.5"/>
${compact || analogOnly ? '' : `<rect x="28" y="71" width="44" height="15" rx="7.5" fill="#0c1117" stroke="${col}" stroke-opacity=".7"/>
<text x="50" y="82" text-anchor="middle" class="hc-txt" font-size="9.5" font-weight="700" fill="${state === 'none' ? '#8f9bab' : C.ink}">${fpv(p)} ${pUnit()}</text>`}
${label && !compact ? `<text data-outline x="50" y="93" text-anchor="middle" class="hc-txt" font-size="6.5" fill="#8f9bab">${label}</text>` : ''}`);
  }

  // ---------- PV power controller for a heating rod (e.g. Ohmpilot, ELWA) ----------
  /** power in W, maxPower in W. Wire ports: left [0, 36], right [110, 36]. */
  function regulator({ power = null, maxPower = 3000, label = 'PV heater' } = {}) {
    const g = uid('rg');
    const known = num(power), on = known && power > 20;
    const k = known ? Math.max(0, Math.min(1, power / maxPower)) : 0;
    const txt = !known ? '– W' : power >= 1000 ? `${(power / 1000).toFixed(2)} kW` : `${Math.round(power)} W`;
    return svg('0 0 110 72', `
<defs><linearGradient id="${g}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4a5361"/><stop offset="1" stop-color="#2b313b"/></linearGradient></defs>
<path data-outline d="M0 36H12M98 36H110" stroke="${on ? '#d9a91c' : '#4d4a3c'}" stroke-width="3"/>
<rect x="13" y="7" width="86" height="62" rx="8" fill="#000" opacity=".35"/>
<rect data-outline="body" x="10" y="4" width="90" height="62" rx="8" fill="url(#${g})" stroke="#b5bfcc" stroke-opacity=".45"/>
<path d="M22 13l-6 10h5l-3 8 8-11h-5l3-7z" fill="${on ? '#ffcc33' : '#6b7480'}"/>
<text data-outline x="33" y="22" class="hc-txt" font-size="9" fill="#c3ccd8">${label}</text>
<text x="55" y="44" text-anchor="middle" class="hc-txt" font-size="15" font-weight="700" fill="${on ? '#ffd76a' : '#8f9bab'}">${txt}</text>
<rect x="18" y="52" width="74" height="6" rx="3" fill="#161b22"/>
<rect x="18" y="52" width="${(74 * k).toFixed(1)}" height="6" rx="3" fill="#ffb020"/>`);
  }


  // ---------- housing: components sharing one casing ----------
  /** dashed frame with a label tab; drawn behind pipes and components. labelPos: 'top' | 'bottom' */
  function housing({ w = 200, h = 120, label = '', labelPos = 'top', labelAlign = 'left' } = {}) {
    // frame occupies y 16 .. 16+h inside the symbol (room for the label tab above/below)
    const tw = Math.max(40, label.length * 6.2 + 18);
    const ty = labelPos === 'bottom' ? 16 + h - 1 : 1;
    return svg(`0 0 ${w} ${h + 32}`, `
<rect data-outline="body" x="1" y="17" width="${w - 2}" height="${h - 2}" rx="12" fill="#ffffff" fill-opacity=".03" stroke="#9aa6b5" stroke-opacity=".5" stroke-width="1.5" stroke-dasharray="7 5"/>
${label ? `<rect data-outline x="${labelAlign === 'right' ? w - tw - 14 : 14}" y="${ty}" width="${tw}" height="16" rx="8" fill="#232a33" stroke="#9aa6b5" stroke-opacity=".5"/>
<text x="${(labelAlign === 'right' ? w - tw - 14 : 14) + tw / 2}" y="${ty + 11.5}" text-anchor="middle" class="hc-txt" font-size="9.5" fill="#c3ccd8">${label}</text>` : ''}`);
  }

  // ---------- text: a free label on the drawing ----------
  const TEXT_STYLES = ['solid', 'dashed', 'dotted'];
  const TEXT_ALIGN = ['left', 'center', 'right'];
  /** The colour value "none" (any case). */
  const isNone = (v) => typeof v === 'string' && v.trim().toLowerCase() === 'none';
  /** A colour from a layout, or null: #hex, rgb()/rgba()/hsl()/hsla() of numbers, or a CSS colour name. */
  function cssColor(v) {
    if (typeof v !== 'string') return null;
    const s = v.trim();
    return /^(#[0-9a-f]{3,8}|(rgba?|hsla?)\([\d.,%\s]+\)|[a-z]{3,20})$/i.test(s) && !isNone(s) ? s : null;
  }
  // Approximate advance widths (em) of the UI sans-serif; the symbol has no DOM to measure text.
  function textWidth(s, size, bold) {
    let em = 0;
    for (const ch of s) {
      em += /[ijl.,:;'!|`]/.test(ch) ? 0.28 : /[ frt()[\]{}\-"/\\]/.test(ch) ? 0.36 : /[MW@]/.test(ch) ? 0.92 : /[mw]/.test(ch) ? 0.84
        : /[A-Z#$%&?<>=+~^*_]/.test(ch) ? 0.66 : ch.charCodeAt(0) > 0x2e7f ? 1 : 0.56;
    }
    return em * size * (bold ? 1.03 : 0.96);
  }
  /** Break one paragraph into lines no wider than max (greedy, at spaces; a long word is split). */
  function wrapLine(para, max, size, bold) {
    const lines = [];
    let line = '';
    for (const word of para.match(/[^ ]+ ?| /g) || []) {
      if (line && textWidth((line + word).trimEnd(), size, bold) > max) { lines.push(line.trimEnd()); line = ''; }
      let rest = word;
      while (!line && textWidth(rest.trimEnd(), size, bold) > max && rest.trim().length > 1) {
        let n = 1;
        while (n < rest.length && textWidth(rest.slice(0, n + 1), size, bold) <= max) n++;
        lines.push(rest.slice(0, n));
        rest = rest.slice(n);
      }
      line += rest;
    }
    lines.push(line.trimEnd());
    return lines;
  }
  /**
   * Multi-line text with an optional background and frame. The box grows with the text; a
   * width w (>= 20) fixes it and wraps the lines. size in px; frameWidth 0 or frame 'none' =
   * no frame; frameStyle solid | dashed | dotted; bg 'none' (default) = transparent.
   */
  function text({ text = 'Text', size = 14, bold = false, italic = false, align = 'left', color, bg, frame, frameWidth = 0,
    frameStyle = 'solid', padding = 8, radius = 6, w } = {}) {
    const fs = num(size) ? Math.max(6, Math.min(200, size)) : 14;
    const pad = num(padding) ? Math.max(0, Math.min(100, padding)) : 8;
    const bw = num(frameWidth) && !isNone(frame) ? Math.max(0, Math.min(20, frameWidth)) : 0;
    const rx = num(radius) ? Math.max(0, radius) : 6;
    const anchor = TEXT_ALIGN.includes(align) ? align : 'left';
    const fixed = num(w) && w >= 20 ? w : null;
    const paras = String(text == null ? '' : text).replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n');
    const lines = fixed ? paras.flatMap((p) => wrapLine(p, Math.max(1, fixed - 2 * pad - bw), fs, !!bold)) : paras;
    const lh = Math.round(fs * 1.3 * 10) / 10;
    const W = fixed || Math.max(20, Math.ceil(Math.max(...lines.map((l) => textWidth(l, fs, !!bold))) + 2 * pad + bw));
    const H = Math.max(20, Math.ceil(lines.length * lh + 2 * pad + bw));
    const fill = cssColor(bg), stroke = cssColor(frame) || '#9aa6b5';
    const dash = frameStyle === 'dashed' ? ` stroke-dasharray="${3 * bw} ${2 * bw}"`
      : frameStyle === 'dotted' ? ` stroke-dasharray="0 ${2 * bw}" stroke-linecap="round"` : '';
    const box = `<rect data-outline="body" x="${bw / 2}" y="${bw / 2}" width="${W - bw}" height="${H - bw}" rx="${rx}" fill="${fill ? xml(fill) : 'transparent'}"${bw ? ` stroke="${xml(stroke)}" stroke-width="${bw}"${dash}` : ''}/>`;
    const x = anchor === 'center' ? W / 2 : anchor === 'right' ? W - pad - bw / 2 : pad + bw / 2;
    const top = pad + bw / 2 + (lh + fs * 0.7) / 2;
    const rows = lines.map((l, i) => `<tspan x="${x}" y="${Math.round((top + i * lh) * 10) / 10}">${xml(l)}</tspan>`).join('');
    return svg(`0 0 ${W} ${H}`, `${box}
<text class="hc-txt" text-anchor="${{ left: 'start', center: 'middle', right: 'end' }[anchor]}" font-size="${fs}"${bold ? ' font-weight="700"' : ''}${italic ? ' font-style="italic"' : ''} fill="${xml(cssColor(color) || C.ink)}" style="white-space:pre">${rows}</text>`);
  }

  // ---------- tap / consumer ----------
  /** faucet as end point of a hot-water line. flow in L/min (> 0 = open), t = water temp. Port [0,30] ([70,30] if mirror). */
  /** media (render-only): the inlet and stream take the colour of an attached domestic water pipe. */
  function tap({ flow = null, t = null, mirror = false, media, livePorts } = {}) {
    const open = num(flow) && flow > (livePorts ? 0 : 0.05);
    const live = livePorts ? livePorts.includes('in') : open;
    const col = mediumAt(media, 'in', tempColor(t));
    const body = `<path data-outline d="M0 30H24" stroke="${col}" stroke-width="7"${live ? '' : ` opacity="${IDLE}"`}/>
<rect data-outline="body" x="22" y="22" width="20" height="16" rx="4" fill="#9aa6b5" stroke="#d6dde6" stroke-opacity=".6"/>
<path data-outline d="M32 22V14" stroke="#c3ccd8" stroke-width="3" stroke-linecap="round"/><path data-outline d="M32 14L${open ? 22 : 42} 11" stroke="#c3ccd8" stroke-width="3.2" stroke-linecap="round"/>
<path data-outline d="M42 27H54Q61 27 61 34V38" fill="none" stroke="#c3ccd8" stroke-width="6" stroke-linecap="round"/>
${open && live ? `<path class="hc-flow" style="--d:.35s" d="M61 41V62" stroke="${col}" stroke-width="3.2" stroke-dasharray="7 5" stroke-linecap="round"/>` : ''}`;
    const txt = open ? `${flow.toFixed(1)} L/min · ${ft(t)}` : 'closed';
    return svg('0 0 70 76', `
<g${mirror ? ' transform="translate(70 0) scale(-1 1)"' : ''}>${body}</g>
<text data-outline x="${mirror ? 66 : 4}" y="8" text-anchor="${mirror ? 'end' : 'start'}" class="hc-txt" font-size="8" font-weight="${open ? 700 : 400}" fill="${open ? C.ink : '#8f9bab'}">${txt}</text>`);
  }

  function wireDemo({ on = true, pv = 1 } = {}) {
    return svg('0 0 200 40', wire('M10 20H190', { on, pv }));
  }

  // ---------- pipe crossing demo ----------
  function crossing({ flowH = 0, flowV = 0, tH = 55, tV = 30 } = {}) {
    return svg('0 0 260 150', `
${pipePath('M130 10V140', { color: tempColor(tV), flow: flowV })}
${pipePath('M10 75H116A14 14 0 0 1 144 75H250', { color: tempColor(tH), flow: flowH })}`);
  }

  // ---------- temperature badge ----------
  function badge({ t = 42.5, name = '' } = {}) {
    const w = name ? 132 : 76;
    return svg(`0 0 ${w} 30`, `
<rect data-outline="body" x="1" y="1" width="${w - 2}" height="28" rx="14" fill="#0e131a" stroke="#3e4754"/>
<circle cx="15" cy="15" r="5.5" fill="${tempColor(t)}" stroke="#fff" stroke-width="1.2"/>
<text x="27" y="19.5" class="hc-txt" font-size="12" font-weight="700" fill="${C.ink}">${ft(t)}</text>
${name ? `<text data-outline x="70" y="19.5" class="hc-txt" font-size="10" fill="#8f9bab">${name}</text>` : ''}`);
  }

  // ---------- values with units (gates, tiles) ----------
  const xml = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  /** Power in W as "850 W" or "1.25 kW". */
  const fw = (w) => (!num(w) ? '– W' : Math.abs(w) >= 1000 ? `${(w / 1000).toFixed(2)} kW` : `${Math.round(w)} W`);
  /**
   * A value for display. Numbers are internal units: unit '°C' shows in the display
   * temperature unit, 'bar' in the display pressure unit, 'W' as W or kW; any other unit is
   * appended as given. Booleans read on/off; text is shown as is; null is a dash.
   */
  function fmtValue(v, unit) {
    if (unit === '°C') return ft(num(v) ? v : null);
    if (unit === 'bar') return `${fpv(num(v) ? v : null)} ${pUnit()}`;
    if (unit === 'W') return fw(v);
    if (v == null || (typeof v === 'number' && !isFinite(v))) return unit ? `– ${unit}` : '–';
    if (typeof v === 'boolean') return v ? 'on' : 'off';
    if (typeof v !== 'number') return String(v);
    const d = Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : 2;
    const s = String(Number(v.toFixed(d)));
    return unit ? `${s}${unit === '%' ? '' : ' '}${unit}` : s;
  }
  /** Shorten text to about n characters. */
  const clip = (s, n) => (s.length > n ? `${s.slice(0, Math.max(1, n - 1))}…` : s);
  /**
   * Status colour: true/'ok'/'on' green, 'warn' amber, 'alarm'/'fault' red, false/'off'/unknown
   * grey, or a colour: #hex, or rgb()/rgba() of numbers only.
   */
  function statusColor(s) {
    if (s === true) return C.ok;
    if (typeof s === 'string') {
      if (/^(#[0-9a-f]{3,8}|rgba?\([\d.,%\s]+\))$/i.test(s)) return s;
      const k = s.toLowerCase();
      if (['ok', 'on', 'good', 'running', 'heat', 'heating'].includes(k)) return C.ok;
      if (['warn', 'warning'].includes(k)) return C.warn;
      if (['alarm', 'fault', 'error', 'problem'].includes(k)) return C.fault;
    }
    return '#5b6573';
  }

  // ---------- gate: off-page connector to another view ----------
  const GATE_DIRS = ['right', 'down', 'left', 'up'];
  const gateSize = (dir, w) => (dir === 'up' || dir === 'down' ? [num(w) && w > 40 ? w : 130, 64] : [num(w) && w > 60 ? w : 150, 44]);
  /**
   * Tag-shaped connector where a pipe leaves this view. The port sits on the blunt end, the
   * point shows dir (the way the pipe continues). label defaults to target (the title of
   * the target view); value + unit (or temperature t) is shown under it; t also colours the
   * pipe stub, unless kind is a domestic water kind ('water', 'hotwater', 'circulation'):
   * then the stub has that pipe's fixed colour.
   * link: drawn as a link (the panel opens the target view on click).
   */
  function gate({ label = '', target = '', value, unit, t, kind, dir = 'right', w, link = false } = {}) {
    if (!GATE_DIRS.includes(dir)) dir = 'right';
    const [W, H] = gateSize(dir, w);
    const col = xml(mediumColor(kind) || (t === undefined ? '#6b7685' : tempColor(t)));
    const title = String(label || target || 'View');
    let sub = value !== undefined ? fmtValue(value, unit) : t !== undefined ? ft(num(t) ? t : null) : '';
    if (target && label && label !== target) sub = sub ? `${sub} · ${target}` : String(target);
    const edge = link ? 'stroke="#03a9f4" stroke-opacity=".85"' : 'stroke="#9aa6b5" stroke-opacity=".5"';
    const body = (d) => `<path d="${d}" fill="#000" opacity=".3" transform="translate(2 3)"/><path data-outline="body" d="${d}" fill="#1f2630" ${edge} stroke-width="1.5" stroke-linejoin="round"/>`;
    let art, tx, anchor = 'start', y1, y2, chars;
    if (dir === 'right' || dir === 'left') {
      const d = `M14 6H${W - 22}L${W - 4} 22L${W - 22} 38H14Z`;
      art = `<g${dir === 'left' ? ` transform="translate(${W} 0) scale(-1 1)"` : ''}><path data-outline d="M0 22H15" stroke="${col}" stroke-width="7"/>${body(d)}<rect x="14" y="6" width="5" height="32" fill="${col}"/></g>`;
      tx = dir === 'right' ? 26 : 24; y1 = 19; y2 = 33; chars = Math.floor((W - 50) / 6.6);
    } else {
      const down = dir === 'down';
      const d = down ? `M8 12H${W - 8}V44L${W / 2} 58L8 44Z` : `M8 52H${W - 8}V20L${W / 2} 6L8 20Z`;
      art = `<path data-outline d="${down ? `M${W / 2} 0V13` : `M${W / 2} 51V64`}" stroke="${col}" stroke-width="7"/>${body(d)}<rect x="8" y="${down ? 12 : 47}" width="${W - 16}" height="5" fill="${col}"/>`;
      tx = W / 2; anchor = 'middle'; y1 = down ? 32 : 34; y2 = down ? 44 : 46; chars = Math.floor((W - 20) / 6.6);
    }
    return svg(`0 0 ${W} ${H}`, `${art}
<text x="${tx}" y="${y1}" text-anchor="${anchor}" class="hc-txt" font-size="11.5" font-weight="700" fill="${C.ink}">${xml(clip(title, chars))}${link ? ' ›' : ''}</text>
${sub ? `<text x="${tx}" y="${y2}" text-anchor="${anchor}" class="hc-txt" font-size="9.5" fill="#a9b4c2">${xml(clip(sub, chars + 2))}</text>` : ''}`);
  }

  // ---------- tile: summary card for an overview ----------
  /**
   * Card with a title, up to six rows { label, value, unit } and an optional status dot
   * (see statusColor). title defaults to target (the title of the target view). link:
   * drawn as a link (the panel opens the target view on click).
   */
  function tile({ title = '', target = '', rows = [], status, w = 240, link = false } = {}) {
    const W = num(w) && w >= 120 ? w : 240;
    const list = (Array.isArray(rows) ? rows : []).filter((r) => r && typeof r === 'object').slice(0, 6);
    const H = Math.max(70, 64 + list.length * 24);
    const name = String(title || target || 'View');
    const dot = status !== undefined, color = dot ? statusColor(status) : null;
    const tx = dot ? 36 : 16;
    const rowSvg = list.map((r, k) => {
      const y = 70 + k * 24;
      return `<text x="16" y="${y}" class="hc-txt" font-size="12" fill="#a9b4c2">${xml(clip(String(r.label == null ? '' : r.label), Math.floor((W - 32) / 13)))}</text>
<text x="${W - 16}" y="${y}" text-anchor="end" class="hc-txt" font-size="13" font-weight="700" fill="${C.ink}">${xml(fmtValue(r.value, r.unit))}</text>`;
    }).join('');
    return svg(`0 0 ${W} ${H}`, `
<rect x="3" y="4" width="${W - 3}" height="${H - 4}" rx="12" fill="#000" opacity=".3"/>
<rect data-outline="body" x=".75" y=".75" width="${W - 3}" height="${H - 4}" rx="12" fill="#1c2129" stroke="${link ? '#03a9f4' : '#3e4754'}" stroke-opacity="${link ? 0.55 : 1}" stroke-width="1.5"/>
${dot ? `<circle cx="20" cy="25" r="6" fill="${xml(color)}"${color === C.fault ? ' class="hc-pulse"' : ''}/>` : ''}
<text x="${tx}" y="30" class="hc-txt" font-size="15" font-weight="700" fill="${C.ink}">${xml(clip(name, Math.floor((W - tx - 30) / 8.5)))}</text>
${link ? `<path d="M${W - 24} 19l7 7-7 7" fill="none" stroke="#a9b4c2" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>` : ''}
<path d="M12 44H${W - 14}" stroke="#3e4754" stroke-width="1"/>
${rowSvg}`);
  }

  /**
   * Open pipe end, centred on the end point: a cap across the pipe and a short dashed tail
   * where it would go on. dir is that way (away from the pipe).
   */
  function pipeCap(dir) {
    const angle = { right: 0, down: 90, left: 180, up: 270 }[dir] || 0;
    return `<g class="hc-cap" transform="rotate(${angle})"><path d="M8 0H22" stroke="#9aa6b5" stroke-opacity=".75" stroke-width="2.4" stroke-dasharray="3 3.5" stroke-linecap="round"/>
<rect data-outline="body" x="-1.5" y="-7.5" width="5.5" height="15" rx="1.5" fill="#c3ccd8" stroke="#232a33" stroke-width="1.2"/></g>`;
  }
  /** Open end at a drawing point [x, y], facing dir. */
  const openEnd = ([x, y], dir) => `<g transform="translate(${x} ${y})">${pipeCap(dir)}</g>`;

  // A tee is anchored at its centre, not at the top-left of the dot. open (render-only): with
  // only one pipe attached, the way that pipe would go on; drawn as an open end instead.
  function junction({ open } = {}) {
    if (DIRECTIONS.includes(open)) return svg('0 0 12 12', pipeCap(open));
    return svg('0 0 12 12', '<circle data-outline="body" r="5" fill="#9aa6b5" stroke="#232a33" stroke-width="1.5"/>');
  }

  const SCALE_MIN = 50, SCALE_MAX = 200;
  // Sized parts, standalone readouts and schematic marks keep their own geometry.
  const unscaledTypes = new Set(['tank', 'housing', 'gate', 'tile', 'text', 'badge', 'junction']);
  const canScale = (c) => c != null && Object.hasOwn(ports, c.type) && !unscaledTypes.has(c.type);
  const validScale = (value) => num(value) && value >= SCALE_MIN && value <= SCALE_MAX;
  const symbolScale = (c) => canScale(c) && validScale(c.scale) ? c.scale / 100 : 1;

  /** Position a component SVG at (x,y), scaled uniformly from its native size. */
  function place(markup, x, y, scale = 1) {
    const m = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(markup);
    return markup.replace('<svg ', `<svg x="${x}" y="${y}" width="${m[1] * scale}" height="${m[2] * scale}" overflow="visible" `);
  }

  // ---------- part label: an optional caption beside a symbol ----------
  /** Types whose symbol draws no name of its own; they take the props label, labelPos and labelAt. */
  const LABEL_TYPES = ['pump', 'valve3', 'mixer', 'valve2', 'valve', 'anglevalve', 'checkvalve', 'meter', 'collector', 'radiator', 'heatpump', 'pv', 'tap'];
  /** Named label positions around the symbol; the first is the default. */
  const LABEL_SIDES = ['below', 'above', 'left', 'right'];
  const LABEL_SIZE = 11, LABEL_GAP = 4;
  /**
   * The label of part c (props resolved) for its drawn symbol of w × h at (c.x, c.y),
   * in drawing coordinates: { text, x, y, anchor, box }, where (x, y) is the centre of
   * the text and box its approximate extent; null when the part has no label. labelAt
   * [dx, dy] is the offset from the symbol centre at 100% and wins over labelPos
   * (below | above | left | right). The text always stays upright.
   */
  function partLabel(c, props, w, h) {
    if (!c || !LABEL_TYPES.includes(c.type) || !num(c.x) || !num(c.y) || !num(w) || !num(h)) return null;
    const p = props && typeof props === 'object' ? props : {};
    if (p.label == null || typeof p.label === 'object') return null;
    const text = String(p.label).trim();
    if (!text) return null;
    const scale = symbolScale(c), gap = LABEL_GAP * scale;
    const tw = textWidth(text, LABEL_SIZE, true) * scale, th = LABEL_SIZE * 1.3 * scale;
    const cx = c.x + w / 2, cy = c.y + h / 2, at = p.labelAt;
    let x = cx, y, anchor = 'middle';
    if (Array.isArray(at) && num(at[0]) && num(at[1])) { x = cx + at[0] * scale; y = cy + at[1] * scale; }
    else {
      const side = LABEL_SIDES.includes(p.labelPos) ? p.labelPos : LABEL_SIDES[0];
      if (side === 'above') y = c.y - gap - th / 2;
      else if (side === 'below') y = c.y + h + gap + th / 2;
      else {
        y = cy;
        x = side === 'left' ? c.x - gap - tw / 2 : c.x + w + gap + tw / 2;
        anchor = side === 'left' ? 'end' : 'start';
      }
    }
    return { text, x, y, anchor, box: { x: x - tw / 2, y: y - th / 2, w: tw, h: th } };
  }
  /**
   * How a label-carrying part is posed in the drawing: { turns, mirror } (clockwise quarter
   * turns after reflecting its own frame). A straight valve pointing left is a mirrored
   * right-pointing one, as the symbol draws it (see valveOrientation).
   */
  function labelPose(type, props) {
    const p = props && typeof props === 'object' ? props : {};
    if (type === 'tap') return { turns: 0, mirror: p.mirror === true };
    if (type === 'valve' && p.dir === 'left') return { turns: 0, mirror: true };
    if (['pump', 'valve2', 'valve', 'anglevalve', 'checkvalve', 'meter'].includes(type)) return { turns: pumpTurns(p.dir), mirror: false };
    if (type === 'valve3' || type === 'mixer') return { turns: pumpTurns(p.dir), mirror: p.mirror === true };
    return { turns: 0, mirror: false };
  }
  /** SVG text of a part label (see partLabel), or '' when there is none. */
  function partLabelSvg(c, props, w, h) {
    const l = partLabel(c, props, w, h);
    if (!l) return '';
    const tx = l.anchor === 'end' ? l.box.x + l.box.w : l.anchor === 'start' ? l.box.x : l.x;
    const r = (v) => Math.round(v * 100) / 100;
    const scale = symbolScale(c), size = LABEL_SIZE * scale;
    return `<text data-outline data-part-label x="${r(tx)}" y="${r(l.y + size * 0.36)}" text-anchor="${l.anchor}" class="hc-txt" font-size="${size}" font-weight="600" fill="#c3ccd8" stroke="#151b23" stroke-width="${3 * scale}" stroke-linejoin="round" paint-order="stroke">${xml(l.text)}</text>`;
  }

  // Local [x, y, outward direction, 'optional'?], before any component-specific transforms.
  // Optional ports (power wires) may stay unconnected. A function entry resolves ports on
  // variable geometry instead of listing fixed ones; those ports are never required.
  const THREE_WAY_PORTS = { A: [0, 50, 'left'], B: [80, 50, 'right'], AB: [40, 94, 'down'] };
  const ports = {
    pump: { in: [0, 40, 'left'], out: [80, 40, 'right'] },
    valve3: THREE_WAY_PORTS,
    mixer: THREE_WAY_PORTS,
    valve2: { in: [0, 50, 'left'], out: [80, 50, 'right'] },
    valve: { in: [0, 50, 'left'], out: [80, 50, 'right'] },
    anglevalve: { in: [40, 80, 'down'], out: [80, 40, 'right'] },
    checkvalve: { in: [0, 40, 'left'], out: [80, 40, 'right'] },
    meter: { in: [0, 58, 'left'], out: [190, 58, 'right'] },
    watersource: { out: [154, 61, 'right'] },
    filter: { in: [0, 40, 'left'], out: [80, 40, 'right'] },
    pressurereducer: { in: [0, 40, 'left'], out: [80, 40, 'right'] },
    drain: { in: [40, 0, 'up'] },
    consumer: { in: [0, 60, 'left'], hot: [0, 80, 'left', 'optional'] },
    tank: tankPort,
    radiator: { in: [0, 36, 'left'], out: [180, 86, 'right'] },
    boiler: { flow: [156, 112, 'right'], return: [156, 156, 'right'] },
    collector: { out: [156, 36, 'right'], in: [156, 158, 'right'] },
    heatpump: { flow: [0, 134, 'left'], return: [0, 152, 'left'], power: [175, 12, 'up', 'optional'] },
    pv: { out: [105, 156, 'down', 'optional'], aux: [30, 124, 'down', 'optional'] },
    vessel: { port: [42, 144, 'down'] },
    hx: { primaryIn: [0, 35, 'left'], primaryOut: [0, 115, 'left'], secondaryIn: [130, 115, 'right'], secondaryOut: [130, 35, 'right'] },
    regulator: { left: [0, 36, 'left', 'optional'], right: [110, 36, 'right', 'optional'] },
    tap: { in: [0, 30, 'left'] },
    junction: { port: [0, 0, null] },
    gate: { port: [0, 22, 'left', 'optional'] },
    badge: {}, gauge: {}, housing: {}, tile: {}, text: {},
  };

  function tankPort(name, props) {
    const { coils, heater, ports, cornerRadius } = props, body = tankBody(props);
    if (!body) return null;
    const { w, h } = body;
    const p = tankConnection(name, ports);
    if (p) {
      const dir = p.side === 'top' ? 'up' : p.side === 'bottom' ? 'down' : p.side;
      const span = dir === 'up' || dir === 'down' ? w : h;
      return tankSide(body, dir, span * p.at);
    }
    const coil = /^coil([1-9]\d*)\.(in|out)$/.exec(name);
    const i = coil ? +coil[1] - 1 : -1;
    const config = Array.isArray(coils) ? coils[i] : null;
    if (config && typeof config === 'object') {
      if ([config.y, config.turns, config.pitch].some((v) => v != null && !num(v))) return null;
      if (config.side != null && !['left', 'right'].includes(config.side)) return null;
      const { y, turns, pitch, right } = coilGeometry(w, h, coils, i);
      return tankSide(body, right ? 'right' : 'left', y - TANK_Y + (coil[2] === 'out' ? turns * pitch : 0));
    }
    if (name === 'heater' && heater && typeof heater === 'object') {
      if (heater.y != null && !num(heater.y)) return null;
      if (heater.side != null && !['left', 'right'].includes(heater.side)) return null;
      const [x, y, side] = tankHeaterEdge(body, heater, cornerRadius), edge = HEATER_OFFSET + 13;
      return [x + (side === 'right' ? edge : -edge), y, side];
    }
    return null;
  }

  /** Names of the fixed ports that a complete layout connects to a pipe. */
  function requiredPorts(type) {
    const table = Object.hasOwn(ports, type) ? ports[type] : null;
    return table && typeof table === 'object' ? Object.keys(table).filter((name) => table[name][3] !== 'optional') : [];
  }

  /** Port geometry in drawing units relative to the symbol's origin. */
  function localPort(c, name) {
    const { type, props } = c;
    if (!Object.hasOwn(ports, type)) return null;
    const table = ports[type], p = props || {};
    const geometry = type === 'watersource' && p.kind === 'well' && validWellOutlets(p.outlets) ? wellCoverPorts(p.outlets) : table;
    const local = typeof geometry === 'function' ? geometry(name, p) : Object.hasOwn(geometry, name) ? geometry[name] : null;
    if (!local) return null;
    let [px, py, dir] = local;
    if (type === 'pump') {
      if (p.dir != null && !DIRECTIONS.includes(p.dir)) return null;
      const turns = pumpTurns(p.dir);
      for (let i = 0; i < turns; i++) [px, py] = [80 - py, px];
      dir = DIRECTIONS[(DIRECTIONS.indexOf(dir) + turns) % 4];
    } else if (type === 'gate') {
      if (p.dir != null && !GATE_DIRS.includes(p.dir)) return null;
      if (p.w != null && !num(p.w)) return null;
      const [W, H] = gateSize(p.dir, p.w);
      [px, py, dir] = { right: [0, 22, 'left'], left: [W, 22, 'right'], down: [W / 2, 0, 'up'], up: [W / 2, H, 'down'] }[p.dir || 'right'];
    } else if (type === 'consumer') {
      if (p.dir != null && !DIRECTIONS.includes(p.dir)) return null;
      if (name === 'hot' && !HOT_KINDS.includes(p.kind)) return null;
      [px, py, dir] = consumerFrame(p.dir || 'right').ports[name];
    } else if (type === 'valve3' || type === 'mixer' || type === 'valve2' || type === 'pressurereducer' || isPositionValve(type)) {
      if (p.dir != null && !DIRECTIONS.includes(p.dir)) return null;
      const threeWay = type === 'valve3' || type === 'mixer';
      if (threeWay && p.mirror != null && typeof p.mirror !== 'boolean') return null;
      const orientation = threeWay ? threeWayOrientation(p) : type === 'valve2' ? quarterTurn(p.dir, 80, 80) : valveOrientation(type === 'anglevalve', p.dir);
      [px, py] = orientation.point(px, py);
      dir = orientation.direction(dir);
    } else if (type === 'vessel') {
      const frame = vesselFrame(p);
      [px, py] = frame.point(px, py);
      dir = frame.direction(dir);
    } else if (['checkvalve', 'meter', 'filter'].includes(type)) {
      if (p.dir != null && !DIRECTIONS.includes(p.dir)) return null;
      const meter = type === 'meter', turns = pumpTurns(p.dir);
      if (meter && meterVertical(p.dir)) {
        [px, py] = [66, px];
        if (turns === 3) py = 190 - py;
      } else if (meter) {
        if (turns === 2) px = 190 - px;
      } else {
        for (let i = 0; i < turns; i++) [px, py] = [80 - py, px];
      }
      dir = DIRECTIONS[(DIRECTIONS.indexOf(dir) + turns) % 4];
    } else if (type === 'watersource') {
      if (p.kind === 'well' && !validWellOutlets(p.outlets)) py = 23;
      else if (p.kind === 'cistern') py = 87;
    } else if (type === 'radiator' || type === 'collector') {
      const sides = presetSides(type, p);
      if (!sides) return null;
      dir = sides[name];
      px = dir === 'left' ? 0 : type === 'radiator' ? 180 : 156;
    } else if (type === 'boiler') {
      if (p.side != null && !['left', 'right'].includes(p.side)) return null;
      if (p.side === 'left') [px, dir] = [0, 'left'];
    } else if (type === 'hx' || type === 'tap') {
      if (p.mirror != null && typeof p.mirror !== 'boolean') return null;
      if (p.mirror) {
        px = (type === 'hx' ? 130 : 70) - px;
        dir = dir === 'left' ? 'right' : 'left';
      }
    }
    // Stabilise fractional tank and scaled port geometry for grid fitting and anchor keys.
    const scale = symbolScale(c);
    if (type === 'tank' || scale !== 1) [px, py] = [+(px * scale).toFixed(9), +(py * scale).toFixed(9)];
    return [px, py].every(num) ? { point: [px, py], dir } : null;
  }

  // Key the adjustment by native geometry so equivalent tank refs share one endpoint,
  // and a nozzle moved independently can use its new, exact geometry immediately.
  const portKey = ({ point, dir }) => `${dir}:${point.join(',')}`;
  function fittedPort(c, port) {
    const p = c.portAnchors?.[portKey(port)];
    return Array.isArray(p) && p.length === 2 && p.every(num) ? p : null;
  }

  // Symbols whose artwork reaches a fitted endpoint itself (internal pipes, stubs, nozzles),
  // given the render-only prop anchors (the component's portAnchors). Fitting moves a port by
  // less than one step of the coarsest grid (20 units); anything further keeps a join.
  const FIT_REACH = 20;
  const DRAWS_FIT = { boiler: ['flow', 'return'], collector: ['in', 'out'], radiator: ['in', 'out'], heatpump: ['flow', 'return', 'power'], pv: ['out', 'aux'] };
  const drawsFit = (type, name) => (type === 'tank' ? name !== 'heater' : Object.hasOwn(DRAWS_FIT, type) && DRAWS_FIT[type].includes(name));
  const withinReach = (port, p) => Array.isArray(p) && p.length === 2 && p.every(num)
    && Math.abs(p[0] - port.point[0]) + Math.abs(p[1] - port.point[1]) <= FIT_REACH;
  /** A port as its artwork draws it, in SVG viewBox coordinates. Anchor keys and reach
   * are in drawing units; divide a fitted point by the scale before SVG placement. */
  function drawnPort(type, props, name) {
    const c = { type, props, scale: props?.anchorScale, portAnchors: props?.anchors };
    const port = localPort(c, name);
    if (!port) return null;
    const fitted = fittedPort(c, port), scale = symbolScale(c);
    if (drawsFit(type, name) && withinReach(port, fitted)) {
      return { ...port, point: scale === 1 ? fitted : fitted.map((v) => +(v / scale).toFixed(9)) };
    }
    return scale === 1 ? port : localPort({ type, props }, name);
  }

  /** Resolve a named port to {point: [x, y], dir}, in drawing coordinates. */
  function resolvePort(c, name) {
    const { x, y } = c;
    if (!num(x) || !num(y)) return null;
    const port = localPort(c, name);
    if (!port) return null;
    const fitted = fittedPort(c, port), [px, py] = fitted || port.point;
    const point = [x + px, y + py];
    return point.every(num) ? { point: fitted || symbolScale(c) !== 1 ? point.map((v) => +v.toFixed(9)) : point, dir: port.dir } : null;
  }

  function portNames(c) {
    if (!Object.hasOwn(ports, c.type)) return [];
    const table = ports[c.type], p = c.props || {};
    if (c.type === 'watersource' && p.kind === 'well' && validWellOutlets(p.outlets)) return Object.keys(wellCoverPorts(p.outlets));
    if (typeof table !== 'function') return Object.keys(table);
    const names = [];
    if (Array.isArray(p.coils)) p.coils.forEach((_, i) => names.push(`coil${i + 1}.in`, `coil${i + 1}.out`));
    if (p.heater && typeof p.heater === 'object') names.push('heater');
    if (p.ports && typeof p.ports === 'object') names.push(...Object.keys(p.ports).map((id) => `port.${id}`));
    return names;
  }

  /** Short joins under the artwork; the actual pipe route starts at the fitted end. */
  function portJoins(c, refs = []) {
    if (!c.portAnchors || !num(c.x) || !num(c.y)) return '';
    const connected = new Set(refs), joins = new Set();
    const names = c.type === 'tank' ? [...portNames(c), ...connected] : portNames(c);
    for (const name of names) {
      if (c.type === 'pv' && !connected.has(name)) continue;
      const port = localPort(c, name), fitted = port && fittedPort(c, port);
      if (!fitted || samePoint(port.point, fitted) || (drawsFit(c.type, name) && withinReach(port, fitted))) continue;
      joins.add(`M${port.point.join(' ')}L${fitted.join(' ')}`);
    }
    return joins.size ? `<path transform="translate(${c.x} ${c.y})" d="${[...joins].join(' ')}" fill="none" stroke="#4a5361" stroke-width="7" stroke-linecap="round"/>` : '';
  }

  const samePoint = (a, b) => a[0] === b[0] && a[1] === b[1];
  const stepDir = (a, b) => a[0] === b[0] ? (a[1] < b[1] ? 'down' : 'up') : (a[0] < b[0] ? 'right' : 'left');
  const opposite = (dir) => DIRECTIONS[(DIRECTIONS.indexOf(dir) + 2) % 4];

  function simplifyRoute(points) {
    const result = [];
    for (const p of points) {
      const [a, b] = result.slice(-2);
      const last = result[result.length - 1];
      if (last && samePoint(last, p)) continue;
      if (b && stepDir(a, b) === stepDir(b, p)) result.pop();
      result.push(p);
    }
    return result;
  }

  // Prefer straight, L, or Z paths. If the ports face away and none fits, offset
  // the endpoints with short lead segments and try the same shapes between them.
  // avoidStart/avoidEnd list outward directions that an endpoint without its own
  // direction must keep clear.
  function routeLeg(a, b, start, end, avoidStart, avoidEnd) {
    const clearance = 12;
    const offset = ([x, y], dir) => [x + (dir === 'right' ? clearance : dir === 'left' ? -clearance : 0),
      y + (dir === 'down' ? clearance : dir === 'up' ? -clearance : 0)];
    const candidates = ([x, y], [u, v]) => {
      const paths = x === u || y === v ? [[]] : [[[u, y]], [[x, v]]];
      const lanes = (p, q) => [p / 2 + q / 2, Math.min(p, q) - clearance, Math.max(p, q) + clearance];
      for (const c of lanes(x, u)) paths.push([[c, y], [c, v]]);
      for (const c of lanes(y, v)) paths.push([[x, c], [u, c]]);
      return paths;
    };
    const leads = (p, dir, avoid) => dir ? [p, offset(p, dir)]
      : [p, ...(avoid.length ? DIRECTIONS.filter((d) => !avoid.includes(d)).map((d) => offset(p, d)) : [])];
    let best = null, distance = Infinity;
    for (const s of leads(a, start, avoidStart)) for (const t of leads(b, end, avoidEnd)) {
      for (const bends of candidates(s, t)) {
        const points = simplifyRoute([a, s, ...bends, t, b]);
        if (points.length < 2 || (best && points.length > best.length)) continue;
        const dirs = points.slice(1).map((p, i) => stepDir(points[i], p));
        if ((start && dirs[0] !== start) || avoidStart.includes(dirs[0]) || (end && dirs.at(-1) !== opposite(end)) ||
          avoidEnd.includes(opposite(dirs.at(-1))) || dirs.some((dir, i) => i > 0 && dir === opposite(dirs[i - 1]))) continue;
        const length = points.slice(1).reduce((sum, [x, y], i) =>
          sum + Math.abs(x - points[i][0]) + Math.abs(y - points[i][1]), 0);
        if (!best || points.length < best.length || length < distance) {
          best = points;
          distance = length;
        }
      }
    }
    return best;
  }

  /**
   * Route through absolute waypoints in order, honouring the directions at both ports.
   * A port without a direction (junction) may list `avoid`: outward directions already
   * taken by other pipes, which this route must not leave or approach along.
   */
  function routePorts(from, to, via = []) {
    const stops = [from.point, ...via, to.point].filter((p, i, points) => !i || !samePoint(points[i - 1], p));
    const points = [stops[0]];
    const avoid = (port) => port.dir ? [] : port.avoid || [];
    for (let i = 1; i < stops.length; i++) {
      const first = i === 1, last = i === stops.length - 1;
      const start = first ? from.dir : null, end = last ? to.dir : null;
      const avoidStart = first ? avoid(from) : [opposite(stepDir(points.at(-2), points.at(-1)))];
      const leg = routeLeg(stops[i - 1], stops[i], start, end, avoidStart, last ? avoid(to) : []);
      if (!leg) return null;
      points.push(...leg.slice(1));
    }
    return points.length > 1 ? simplifyRoute(points) : null;
  }

  const pipeSize = (value, fallback) => num(value) && value >= 0 ? value : fallback;
  const PIPE_END_GAP = 0.5;

  function pipeSegment(a, b) {
    const axis = a[1] === b[1] ? 0 : 1;
    const dir = Math.sign(b[axis] - a[axis]), length = Math.abs(b[axis] - a[axis]);
    const offset = a[1 - axis];
    return {
      axis, dir, length, offset, hits: new Set(), stops: new Set(), clearance: [length / 2, length / 2],
      distance: (coord) => dir * (coord - a[axis]),
      point: (distance, lift = 0) => {
        const coord = distance === length ? b[axis] : a[axis] + dir * distance;
        return axis === 0 ? `${coord} ${offset - lift}` : `${offset + lift} ${coord}`;
      },
    };
  }

  // A corner may only borrow straight line up to the nearest crossing, tee, or hop.
  function keepStraight(seg, start, end = start) {
    seg.clearance[0] = Math.min(seg.clearance[0], start);
    seg.clearance[1] = Math.min(seg.clearance[1], seg.length - end);
  }

  function markCrossing(seg, earlier) {
    if (seg.axis === earlier.axis) return;
    const a = seg.distance(earlier.offset), b = earlier.distance(seg.offset);
    if (a < 0 || a > seg.length || b < 0 || b > earlier.length) return;
    keepStraight(seg, a);
    keepStraight(earlier, b);
    const interior = (dist, length) => dist > PIPE_END_GAP && dist < length - PIPE_END_GAP;
    earlier.stops.add(b);
    if (interior(a, seg.length) && interior(b, earlier.length)) seg.hits.add(a);
    else seg.stops.add(a);
  }

  function pipeBridges(seg, radius, merge) {
    if (!radius || !seg.hits.size) return [];
    // A bridge cannot span a tee or a later pipe's crossing. Group consecutive hits
    // only within each interval of the segment between those points.
    const stops = [...seg.stops, seg.length].sort((a, b) => a - b);
    let from = 0, stop = 0;
    const groups = [];
    for (const hit of [...seg.hits].sort((a, b) => a - b)) {
      while (hit >= stops[stop]) from = stops[stop++];
      const to = stops[stop];
      if (hit <= from + PIPE_END_GAP || hit >= to - PIPE_END_GAP) continue;
      const group = groups.at(-1);
      if (group?.to === to && hit - group.last <= merge) group.last = hit;
      else groups.push({ first: hit, last: hit, from, to });
    }
    return groups.map(({ first, last, from, to }, i) => {
      // Fit the arc between stops and its neighbours, even with merging off.
      const prev = groups[i - 1], next = groups[i + 1];
      const before = prev?.to === to ? (first - prev.last) / 2 : first - from - PIPE_END_GAP;
      const after = next?.to === to ? (next.first - last) / 2 : to - last - PIPE_END_GAP;
      const rise = Math.min(radius, before, after);
      const start = first - rise, end = last + rise;
      keepStraight(seg, start, end);
      const arc = ` A${rise} ${rise} 0 0 ${seg.dir > 0 ? 1 : 0} `;
      if (first === last) return ` L${seg.point(start)}${arc}${seg.point(end)}`;
      return ` L${seg.point(start)}${arc}${seg.point(first, rise)} L${seg.point(last, rise)}${arc}${seg.point(end)}`;
    });
  }

  /** Build SVG paths from raw or prepared orthogonal routes. A later pipe bridges
   * earlier pipes it crosses. Find all crossings before rounding either route. */
  function routeWithHops(pipes, style = {}) {
    const segments = [];
    const routes = pipes.map((route) => {
      const { pts, p = route } = route;
      const points = simplifyRoute(pts);
      const segs = points.slice(1).map((b, i) => pipeSegment(points[i], b));
      for (const seg of segs) for (const earlier of segments) markCrossing(seg, earlier);
      segments.push(...segs);
      const hop = pipeSize(p.hopRadius, pipeSize(style?.hopRadius, 9));
      const merge = pipeSize(p.bridgeMerge, pipeSize(style?.bridgeMerge, 2 * hop + 1));
      return {
        start: points[0], segs, hop, merge,
        radius: pipeSize(p.radius, pipeSize(style?.cornerRadius, 0)),
      };
    });
    return routes.map(({ start, segs, radius, hop, merge }) => {
      const bridges = segs.map((seg) => pipeBridges(seg, hop, merge));
      let d = `M${start[0]} ${start[1]}`;
      segs.forEach((seg, i) => {
        const next = segs[i + 1];
        const r = next && seg.axis !== next.axis ? Math.min(radius, seg.clearance[1], next.clearance[0]) : 0;
        d += bridges[i].join('') + ` L${seg.point(seg.length - r)}`;
        if (r) {
          const sweep = seg.dir * next.dir === (seg.axis === 0 ? 1 : -1) ? 1 : 0;
          d += ` A${r} ${r} 0 0 ${sweep} ${next.point(r)}`;
        }
      });
      return d;
    });
  }

  /** set display units: { temp: 'C'|'F'|'K', pressure: 'bar'|'psi' } */
  function setUnits(u = {}) {
    if (['C', 'F', 'K'].includes(u.temp)) UNITS.temp = u.temp;
    if (['bar', 'psi'].includes(u.pressure)) UNITS.pressure = u.pressure;
  }

  root.HC = {
    UNITS, setUnits, ft, ftL, fpv, fmt: f, place, canScale, validScale, symbolScale, routeWithHops,
    MAX_WELL_OUTLETS, validWellOutlets,
    C, WATER, HOT_WATER, CIRCULATION, PIPE_KINDS, mediumColor, openEnd, tempColor, pipePath, pump, valve3, mixer, valve2, valve, anglevalve, valvePosition, VALVE_TYPES, isPositionValve, watersource, checkvalve, filter, pressurereducer, drain, consumer, consumerRunning, consumerFeeding, CONSUMER_KINDS, CONSUMER_LABELS, HOT_KINDS, meter, meterTotal, tank, collector, radiator, boiler, BOILER_FUELS, heatpump, crossing, badge, pv, wire, vessel, gauge, hx, regulator, wireDemo, housing, text, TEXT_STYLES, TEXT_ALIGN, cssColor, isNone, tap, junction,
    gate, tile, fmtValue, statusColor, motorSides, vesselSides,
    LABEL_TYPES, LABEL_SIDES, partLabel, partLabelSvg, labelPose,
    ports, requiredPorts, resolvePort, drawnPort, portNames, portKey, portJoins, routePorts, tankDefaults, tankBody, tankCoilPoints, tankHeaterEdge, tankReading, tankConnection, pipeRefs, tankSideRefs, tankNozzle, TANK_SIDES,
  };
})(typeof window !== 'undefined' ? window : globalThis);
