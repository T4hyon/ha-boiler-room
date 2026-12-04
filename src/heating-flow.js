/* Topological flow for closed heating circuits. No pressure or flow balancing. */
(function (root) {
  const HC = root.HC;
  const DEFAULT_SPEED = 0.8;
  // Each physical edge has a passage: 0 = blocked, 1 = a → b, 2 = either way.
  const heatingPipe = (p) => p.kind === undefined || p.kind === 'pipe';
  const VALVE_PROPS = new Map(Object.entries({ valve2: 'open', valve: 'position', anglevalve: 'position', valve3: 'path', mixer: 'pos' }));
  // Setting of a valve without a signal: [assumed open, assumed closed]. A closed mixer sits at 0 % (B only).
  const ASSUMED = { open: [true, false], position: [true, false], path: ['A', null], pos: [0.5, 0] };
  const number = Number.isFinite;

  // A fixed value is a signal too. A configured slot with no entity assigned is unsensed,
  // but an assigned entity that does not currently have a reading is not assumed open.
  function hasSignal(raw, hasBinding) {
    if (typeof raw === 'string' && raw.startsWith('$')) return hasBinding(raw.slice(1));
    if (raw && typeof raw === 'object') {
      if ('$' in raw) return hasBinding(raw.$);
      for (const op of ['all', 'any', 'avg']) {
        if (Array.isArray(raw[op])) return !raw[op].length || raw[op].some((x) => hasSignal(x, hasBinding));
      }
      if ('tc' in raw) return hasSignal(raw.tc, hasBinding);
    }
    return raw !== undefined;
  }

  const PASSAGES = new Map([
    ...['radiator', 'collector', 'filter', 'meter', 'pressurereducer'].map((type) => [type, [['in', 'out']]]),
    ...['boiler', 'heatpump'].map((type) => [type, [['return', 'flow']]]),
    ['hx', [['primaryIn', 'primaryOut'], ['secondaryIn', 'secondaryOut']]],
  ]);
  const add = (map, key, item) => {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(item);
  };

  // Use only resolved/routed port pipes. Coordinates and crossings are not connections.
  function topology(pipes, comps) {
    const parts = new Map(comps.map(({ c }) => [c.id, c]));
    const attached = new Map();
    const node = (ref) => {
      const dot = ref.indexOf('.'), id = ref.slice(0, dot), name = ref.slice(dot + 1), c = parts.get(id);
      if (!c) return ref;
      add(attached, id, name);
      // All of a tank's body connections share one reservoir; its coils do not.
      return c.type === 'tank' && HC.tankConnection(name, c.props?.ports) ? `${id}.(reservoir)` : ref;
    };
    const edges = new Map(pipes.filter(({ p }) => heatingPipe(p) && p.pts === undefined)
      .map(({ p, i }) => [i, { a: node(p.from), b: node(p.to), pipe: i, pass: 2 }]));
    const passages = [];
    for (const [id, names] of attached) {
      const c = parts.get(id), { type } = c;
      const setting = VALVE_PROPS.get(type);
      const pairs = type === 'valve3' || type === 'mixer' ? [['AB', 'A'], ['AB', 'B']]
        : setting || type === 'pump' || type === 'checkvalve' ? [['in', 'out']]
        : type === 'tank' ? [...new Set(names)].filter((name) => /^coil[1-9]\d*\.in$/.test(name))
          .map((name) => [name, name.replace(/\.in$/, '.out')]) : PASSAGES.get(type) || [];
      for (const [from, to] of pairs) if (names.includes(from) && names.includes(to)) {
        passages.push({ a: `${id}.${from}`, b: `${id}.${to}`, id, type, to, setting });
      }
    }
    // A pipe is automatic when it shares a loop with a pump, whatever the pump and valve states.
    const groups = blocks([...edges.values(), ...passages]);
    const pumped = (edge) => groups.get(edge)?.some((e) => e.type === 'pump');
    const circuit = new Set([...edges].filter(([, edge]) => pumped(edge)).map(([i]) => i));
    const valves = new Set(passages.filter((edge) => edge.setting && pumped(edge)).map(({ id }) => id));
    return { edges, passages, circuit, valves };
  }

  // Keep the assumed position separate from sensor readings and legacy pipe demand.
  function valveAssumptions(comps, valves, hasBinding) {
    const assumed = new Map();
    for (const { c } of comps) {
      if (!valves.has(c.id)) continue;
      const setting = VALVE_PROPS.get(c.type);
      if (hasSignal(c.props?.[setting], hasBinding)) continue;
      assumed.set(c.id, ASSUMED[setting][c.props?.assumeClosed === true ? 1 : 0]);
    }
    return assumed;
  }

  function valvePassage(edge, value, assumed) {
    const { setting, id, type, to } = edge;
    const known = setting === 'path' ? value === 'A' || value === 'B'
      : setting === 'pos' ? number(value) && value >= 0 && value <= 1 : HC.valvePosition(value) !== null;
    const open = known && (setting === 'path' ? value === to
      : setting === 'pos' ? (to === 'A' ? value > 0 : value < 1) : HC.valvePosition(value) > 0);
    const label = `valve ${id}${type === 'valve3' || type === 'mixer' ? ` (${to})` : ''}`;
    if (open) return { ...edge, pass: 2, valve: `${label} open` };
    const reason = assumed ? 'assumed closed' : known ? 'closed' : 'position unknown';
    return { ...edge, pass: 0, blocked: `${label} (${reason})` };
  }

  function passageStates(passages, comps, assumed) {
    const parts = new Map(comps.map(({ c, p }) => [c.id, p]));
    return passages.map((edge) => {
      const { id, type, setting } = edge, p = parts.get(id);
      if (setting) return assumed.has(id) ? valvePassage(edge, assumed.get(id), true) : valvePassage(edge, p[setting], false);
      if (type === 'pump') {
        const speed = number(p.speed) ? Math.min(1, Math.max(0, p.speed)) : DEFAULT_SPEED;
        const running = !!p.on && !p.fault && speed > 0;
        return { ...edge, pass: running ? 1 : 0, speed, blocked: running ? null : `pump ${id} (${p.fault ? 'fault' : 'stopped'})` };
      }
      return { ...edge, pass: type === 'checkvalve' ? 1 : 2 };
    });
  }

  // Undirected biconnected edge blocks: a simple cycle cannot cross an articulation
  // (e.g. share only a tee or reservoir with the pump's circuit). Bridges form blocks of one.
  // Keep the edge identity: two pipes between the same endpoints can form a loop.
  function blocks(edges) {
    const incident = new Map(), index = new Map(), stack = [], groups = new Map();
    for (const e of edges) if (e.a !== e.b) { add(incident, e.a, e); add(incident, e.b, e); }
    function visit(node, parent) {
      let low = index.size;
      index.set(node, low);
      for (const edge of incident.get(node)) {
        if (edge === parent) continue;
        const other = edge.a === node ? edge.b : edge.a;
        if (!index.has(other)) {
          stack.push(edge);
          const child = visit(other, edge);
          low = Math.min(low, child);
          if (child >= index.get(node)) {
            const group = [];
            let item;
            do { item = stack.pop(); group.push(item); groups.set(item, group); } while (item !== edge);
          }
        } else if (index.get(other) < index.get(node)) {
          stack.push(edge);
          low = Math.min(low, index.get(other));
        }
      }
      return low;
    }
    for (const node of incident.keys()) if (!index.has(node)) visit(node);
    return groups;
  }

  function walk(adj, start, stop, blocked) {
    const came = new Map(), queue = [start];
    came.set(start, null);
    for (const from of queue) {
      if (from === stop) break;
      for (const step of adj.get(from) || []) {
        if (came.has(step.to) || blocked?.has(step.to)) continue;
        came.set(step.to, step); queue.push(step.to);
      }
    }
    return came;
  }

  function path(adj, start, stop, blocked) {
    const came = walk(adj, start, stop, blocked);
    if (!came.has(stop)) return null;
    const steps = [];
    for (let step = came.get(stop); step; step = came.get(step.from)) steps.push(step);
    return steps.reverse();
  }

  // Return a simple pump-out -> pipe -> pump-in path. Reachability alone is not enough:
  // the two legs might require reusing a tee. Try shortest legs first; only search for
  // alternatives if those legs overlap. Prune prefixes once either leg becomes impossible.
  function returnPaths(group, pump, relaxed = false) {
    const start = pump.b, stop = pump.a, adj = new Map(), rev = new Map();
    const arc = (edge, from, to, dir) => {
      add(adj, from, { edge, from, to, dir });
      add(rev, to, { to: from });
    };
    for (const e of group) if (e !== pump) {
      arc(e, e.a, e.b, 1);
      if (relaxed || e.pass === 2) arc(e, e.b, e.a, -1);
    }
    const fromPump = walk(adj, start, undefined, new Set([stop]));
    const toPump = walk(rev, stop, undefined, new Set([start]));
    return (edge, dir) => {
      const [a, b] = dir === 1 ? [edge.a, edge.b] : [edge.b, edge.a];
      if (a === stop || b === start || !fromPump.has(a) || !toPump.has(b)) return null;
      const prefix = path(adj, start, a, new Set([b, stop]));
      const suffix = path(adj, b, stop, new Set([start, a]));
      if (!prefix || !suffix) return null;
      const middle = { edge, from: a, to: b, dir };
      const used = new Set([start, ...prefix.map((step) => step.to)]);
      if (!suffix.some((step) => used.has(step.to))) return [...prefix, middle, ...suffix];

      const towardA = walk(rev, a, undefined, new Set([b, stop, start]));
      const visited = new Set([start, b, stop]), lead = [];
      // The sink and target head are reserved for the suffix, not blocked in it.
      const avoided = new Set([start]);
      function search(node) {
        const tail = path(adj, b, stop, avoided);
        if (!tail) return null;
        if (node === a) return [...lead, middle, ...tail];
        for (const step of adj.get(node) || []) {
          if (visited.has(step.to) || !towardA.has(step.to)) continue;
          lead.push(step); visited.add(step.to); avoided.add(step.to);
          const found = search(step.to);
          if (found) return found;
          lead.pop(); visited.delete(step.to); avoided.delete(step.to);
        }
        return null;
      }
      return search(start);
    };
  }

  function solve({ edges, circuit }, passages) {
    const all = [...edges.values(), ...passages], pumps = passages.filter((e) => e.type === 'pump');
    const running = pumps.filter((p) => p.pass).sort((a, b) => b.speed - a.speed);
    const groupOf = blocks(running.length ? all.filter((e) => e.pass) : []);
    const flows = new Map();
    for (const pump of running) {
      const group = groupOf.get(pump);
      if (!group || group.length === 1) continue;
      const route = returnPaths(group, pump);
      for (const edge of group) {
        if (edge.pipe === undefined || flows.has(edge.pipe)) continue;
        const loop = route(edge, 1) || route(edge, -1);
        if (!loop) continue;
        // Reuse the witness for every pipe it proves, not just the requested edge.
        for (const { edge: e, dir } of loop) if (e.pipe !== undefined && !flows.has(e.pipe)) {
          flows.set(e.pipe, { direction: dir, speed: pump.speed, pump: pump.id, loop });
        }
      }
    }
    let potential;
    const reasons = new Map();
    function explain(i) {
      if (reasons.has(i)) return reasons.get(i);
      const text = reason(i);
      reasons.set(i, text);
      return text;
    }
    function reason(i) {
      const flow = flows.get(i);
      if (flow) {
        const valves = [...new Set(flow.loop.map(({ edge }) => edge.valve).filter(Boolean))];
        return `Flows: closed loop via pump ${flow.pump}${valves.length ? `; ${valves.join(', ')}` : ''}.`;
      }
      const edge = edges.get(i);
      potential ??= blocks(all);
      const group = potential.get(edge);
      const candidates = group.filter((e) => e.type === 'pump' && e.pass);
      if (!candidates.length) return 'Idle: no running pump in this circuit.';
      for (const pump of candidates) {
        const route = returnPaths(group, pump, true);
        const loop = route(edge, 1) || route(edge, -1);
        const blocked = loop?.map(({ edge: e, dir }) => e.blocked || (dir === -1 && e.pass === 1
          ? `${e.type === 'checkvalve' ? 'check valve' : 'pump'} ${e.id} (opposite direction)` : null)).find(Boolean);
        if (blocked) return `Idle: a possible loop is blocked by ${blocked}.`;
      }
      return 'Idle: no open return path through this pipe in the pump’s direction.';
    }
    return { flows, explain, circuit };
  }

  // Routed arrays live until the drawing changes. Re-solve only when passage, direction
  // or speed changes; HA temperature updates and designer redraws reuse the same result.
  const cache = new WeakMap();
  function evaluate(pipes, comps, hasBinding = () => true) {
    if (!cache.has(pipes)) cache.set(pipes, { graph: topology(pipes, comps) });
    const memo = cache.get(pipes), assumed = valveAssumptions(comps, memo.graph.valves, hasBinding);
    const passages = passageStates(memo.graph.passages, comps, assumed);
    const key = JSON.stringify([passages.map((e) => [e.pass, e.speed, e.blocked]), [...assumed]]);
    if (key !== memo.key) { memo.key = key; memo.result = { ...solve(memo.graph, passages), assumed }; }
    return memo.result;
  }

  root.HeatingFlow = { evaluate };
})(typeof window !== 'undefined' ? window : globalThis);
