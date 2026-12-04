/* Topological flow for heating loops and domestic water. No pressure or flow balancing. */
(function (root) {
  const HC = root.HC;
  const DEFAULT_SPEED = 0.8;
  // Each physical edge has a passage: 0 = blocked, 1 = a → b, 2 = either way.
  const waterKind = (kind) => kind === 'water' || kind === 'hotwater' || kind === 'circulation';
  const WATER_ENDPOINTS = new Set(['watersource', 'tap', 'consumer', 'drain']);
  const gateRole = (c) => ['source', 'sink'].includes(c.props?.waterRole) ? c.props.waterRole : null;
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
    const edges = new Map(pipes.filter(({ p }) => p.pts === undefined && (p.kind === undefined || p.kind === 'pipe' || waterKind(p.kind)))
      .map(({ p, i }) => [i, { a: node(p.from), b: node(p.to), pipe: i, pass: 2, kind: p.kind }]));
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
    // Classify by actual hydraulic connectivity, independent of the current valve states.
    // In particular, two sides of an exchanger and two inlets of a consumer do not mix.
    const incident = new Map(), seeds = new Set(), ports = new Map();
    for (const e of [...edges.values(), ...passages]) {
      add(incident, e.a, e); add(incident, e.b, e);
      if (waterKind(e.kind)) seeds.add(e.a);
    }
    for (const [id, names] of attached) {
      const c = parts.get(id);
      for (const name of new Set(names)) {
        const ref = `${id}.${name}`;
        ports.set(ref, { c, name });
        if (WATER_ENDPOINTS.has(c.type) || (c.type === 'gate' && (waterKind(c.props?.kind) || gateRole(c)))) seeds.add(ref);
      }
    }
    const water = new Set(), networks = [];
    for (const start of seeds) {
      if (water.has(start)) continue;
      const nodes = [start], network = { edges: new Set(), terminals: [] };
      water.add(start);
      for (const ref of nodes) {
        if (ports.has(ref)) network.terminals.push(ports.get(ref));
        for (const e of incident.get(ref) || []) {
          network.edges.add(e);
          const next = e.a === ref ? e.b : e.a;
          if (!water.has(next)) { water.add(next); nodes.push(next); }
        }
      }
      networks.push(network);
    }
    // A drain never draws by itself: only a valve in front of it opens it. Its zone is what
    // it reaches without crossing a valve; a source there has nothing to open.
    const drains = new Map(), lone = new Set();
    for (const [ref, { c }] of ports) if (c.type === 'drain') {
      const zone = new Set([ref]), bounds = new Set();
      for (const node of zone) for (const e of incident.get(node) || []) {
        if (e.setting) bounds.add(e);
        else zone.add(e.a === node ? e.b : e.a);
      }
      const front = new Set([...bounds].filter((e) => !zone.has(e.a) || !zone.has(e.b)));
      drains.set(ref, { zone, front });
      const shared = [...zone].some((node) => {
        const type = ports.get(node)?.c.type;
        return type !== 'drain' && (WATER_ENDPOINTS.has(type) || type === 'gate');
      });
      if (front.size === 1 && !shared) front.forEach((e) => lone.add(e));
    }
    // A valve whose every passage is the only way into a zone of drains feeds nothing else.
    const drainValves = new Set(passages.filter((e) => lone.has(e)).map(({ id }) => id)
      .filter((id) => passages.every((e) => e.id !== id || lone.has(e))));
    // Heating pipes only opt in when they share a closed loop with a pump, even if it is stopped.
    const loopGroups = blocks([...edges.values(), ...passages]);
    const pumped = (edge) => loopGroups.get(edge)?.some((e) => e.type === 'pump');
    const loops = new Set([...edges].filter(([, edge]) => pumped(edge)).map(([i]) => i));
    const circuit = new Set([...loops, ...[...edges].filter(([, edge]) => water.has(edge.a)).map(([i]) => i)]);
    const valves = new Set(passages.filter((e) => e.setting && (pumped(e) || water.has(e.a))).map(({ id }) => id));
    const waterPorts = new Set([...ports.keys()].filter((ref) => water.has(ref)));
    return { edges, passages, loops, circuit, valves, drainValves, networks, waterPorts, drains };
  }

  // Keep the assumed position separate from sensor readings and legacy pipe demand.
  // An unsensed valve that feeds only drains is closed.
  function valveAssumptions(comps, { valves, drainValves }, hasBinding) {
    const assumed = new Map();
    for (const { c } of comps) {
      if (!valves.has(c.id)) continue;
      const setting = VALVE_PROPS.get(c.type);
      if (hasSignal(c.props?.[setting], hasBinding)) continue;
      assumed.set(c.id, ASSUMED[setting][c.props?.assumeClosed === true || drainValves.has(c.id) ? 1 : 0]);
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

  function adjacency(edges, relaxed = false) {
    const adj = new Map(), rev = new Map();
    const arc = (edge, from, to, dir) => {
      add(adj, from, { edge, from, to, dir });
      add(rev, to, { to: from });
    };
    for (const e of edges) if (e.pass || relaxed) {
      arc(e, e.a, e.b, 1);
      if (relaxed || e.pass === 2) arc(e, e.b, e.a, -1);
    }
    return { adj, rev };
  }

  const pumpsForward = ({ edge, dir }) => edge.type === 'pump' && edge.pass === 1 && dir === 1;
  // Find a simple path that contains a running pump, if the shortest path bypasses it.
  function pumpedPath({ adj, rev }, start, stop, avoid) {
    const towardStop = walk(rev, stop, undefined, avoid);
    const reachable = walk(adj, start, undefined, new Set([...avoid, stop]));
    if (![...reachable.keys()].some((n) => adj.get(n)?.some((step) => pumpsForward(step) && !avoid.has(step.to) && towardStop.has(step.to)))) return null;
    const used = new Set([...avoid, start]);
    function search(node) {
      for (const step of adj.get(node) || []) {
        if (used.has(step.to) || !towardStop.has(step.to)) continue;
        if (pumpsForward(step)) {
          const tail = path(adj, step.to, stop, used);
          if (tail) return [step, ...tail];
        }
        if (step.to === stop) continue;
        used.add(step.to);
        const found = search(step.to);
        used.delete(step.to);
        if (found) return [step, ...found];
      }
      return null;
    }
    return search(start);
  }

  // Reachability alone is not enough: two legs might require reusing a tee. Try
  // shortest legs first, then search alternatives only if they overlap or miss the pump.
  function pathsThrough(graph, start, stop, needsPump = false) {
    const { adj, rev } = graph;
    const fromStart = walk(adj, start, undefined, new Set([stop]));
    const toStop = walk(rev, stop, undefined, new Set([start]));
    if (needsPump && ![...fromStart.keys()].some((n) => adj.get(n)?.some((s) => pumpsForward(s) && toStop.has(s.to)))) return () => null;
    return (edge, dir) => {
      const [a, b] = dir === 1 ? [edge.a, edge.b] : [edge.b, edge.a];
      if (a === b || a === stop || b === start || !fromStart.has(a) || !toStop.has(b)) return null;
      const middle = { edge, from: a, to: b, dir };
      const prefix = path(adj, start, a, new Set([b, stop]));
      if (!prefix) return null;
      const suffix = (used, pumped) => {
        const tail = path(adj, b, stop, used);
        if (!tail || !needsPump || pumped || tail.some(pumpsForward)) return tail;
        return pumpedPath(graph, b, stop, used);
      };
      const first = suffix(new Set([start, ...prefix.map((step) => step.to)]), [...prefix, middle].some(pumpsForward));
      if (first) return [...prefix, middle, ...first];
      if (!path(adj, b, stop, new Set([start, a]))) return null;
      // The suffix can only get harder to reach as the prefix claims more vertices.
      const towardA = walk(rev, a, undefined, new Set([b, stop, start]));
      const visited = new Set([start, b, stop]), lead = [], avoided = new Set([start]);
      function search(node, pumped) {
        if (node === a) {
          const tail = suffix(avoided, pumped);
          return tail && [...lead, middle, ...tail];
        }
        if (!path(adj, b, stop, avoided)) return null;
        for (const step of adj.get(node) || []) {
          if (visited.has(step.to) || !towardA.has(step.to)) continue;
          lead.push(step); visited.add(step.to); avoided.add(step.to);
          const found = search(step.to, pumped || pumpsForward(step));
          if (found) return found;
          lead.pop(); visited.delete(step.to); avoided.delete(step.to);
        }
        return null;
      }
      return search(start, pumpsForward(middle));
    };
  }

  function returnPaths(group, pump, relaxed = false) {
    return pathsThrough(adjacency(group.filter((e) => e !== pump), relaxed), pump.b, pump.a);
  }
  const blocker = ({ edge: e, dir }) => e.blocked || (dir === -1 && e.pass === 1
    ? `${e.type === 'checkvalve' ? 'check valve' : 'pump'} ${e.id} (opposite direction)` : null);

  function solveLoops({ edges }, passages) {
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
        const loop = flow.loop.some(({ edge }) => waterKind(edge.kind)) ? 'circulation loop' : 'closed loop';
        return `Flows: ${loop} via pump ${flow.pump}${valves.length ? `; ${valves.join(', ')}` : ''}.`;
      }
      const edge = edges.get(i);
      potential ??= blocks(all);
      const group = potential.get(edge);
      const candidates = group.filter((e) => e.type === 'pump' && e.pass);
      if (!candidates.length) return 'Idle: no running pump in this circuit.';
      for (const pump of candidates) {
        const route = returnPaths(group, pump, true);
        const loop = route(edge, 1) || route(edge, -1);
        const blocked = loop?.map(blocker).find(Boolean);
        if (blocked) return `Idle: a possible loop is blocked by ${blocked}.`;
      }
      return 'Idle: no open return path through this pipe in the pump’s direction.';
    }
    return { flows, explain };
  }

  const positive = (v) => number(v) && v > 0;
  const rateOf = (p) => positive(p.flow) ? p.flow : null;
  const partName = (c, fallback = c.id) => c.props?.label || c.label || fallback;

  function waterStates({ networks, waterPorts }, comps, hasBinding) {
    const props = new Map(comps.map(({ c, p }) => [c.id, p]));
    return networks.map(({ terminals }) => {
      const sources = [], sinks = [], meters = new Map();
      for (const { c, name } of terminals) {
        const { id, type } = c, p = props.get(id), ref = `${id}.${name}`;
        if (type === 'watersource') {
          const kind = p.kind || 'mains';
          const label = partName(c, kind === 'well' ? `Well ${id}${name === 'out' ? '' : ` (${name})`}` : kind === 'cistern' ? 'Cistern' : 'Mains');
          const blocked = hasSignal(c.props?.open, hasBinding) && !(HC.valvePosition(p.open) > 0) ? `supply ${label} (closed or unavailable)` : null;
          const builtIn = kind === 'well' && !HC.validWellOutlets(c.props?.outlets) && p.pumpOn === true;
          sources.push({ ref, label, blocked, needsPump: kind !== 'mains' && !builtIn });
        } else if (type === 'hx' && name === 'secondaryOut' && !waterPorts.has(`${id}.secondaryIn`)) {
          sources.push({ ref, label: partName(c, 'Fresh-water station') });
        } else if (type === 'gate' && gateRole(c) === 'source') {
          sources.push({ ref, label: partName(c) });
        } else if (type === 'meter' && name === 'in' && !['stale', 'error'].includes(p.quality)) {
          meters.set(id, rateOf(p));
        } else if (type === 'consumer') {
          // A measured zero is authoritative (e.g. a powered washer between fills).
          const drawing = number(p.flow) ? positive(p.flow) : HC.consumerRunning({ active: p.active });
          sinks.push({ ref, drawing, rate: rateOf(p), label: `${partName(c, HC.CONSUMER_LABELS[p.kind || 'toilet'])} (running)` });
        } else if (type === 'tap' || type === 'drain' || (type === 'gate' && gateRole(c) === 'sink')) {
          const drawing = type === 'drain' || positive(p.flow);
          sinks.push({ ref, drawing, rate: rateOf(p), label: partName(c, type === 'tap' ? 'Tap (open)' : type === 'drain' ? 'Drain' : c.id) });
        }
      }
      return { sources, sinks, meters };
    });
  }

  // Measure only animation speed; do not infer hydraulic rates or add up shared feeds.
  const waterSpeed = (rate) => Math.min(1, Math.max(0.15, rate / 15));

  function solveWater(graph, passages, state, loops, assumed) {
    const parts = new Map(passages.map((e, i) => [graph.passages[i], e]));
    const flows = new Map(loops.flows), reasons = new Map();
    graph.networks.forEach((network, n) => {
      const { sources, sinks, meters } = state[n];
      const demand = sinks.filter((s) => s.drawing);
      const pipes = [...network.edges].filter((e) => e.pipe !== undefined);
      const edges = [...network.edges].map((e) => parts.get(e) || e);
      const base = { edges, open: adjacency(edges) }, views = new Map();
      // An unsensed valve in front of a drain counts as closed for routes to that drain only.
      const view = (sink) => {
        const drain = graph.drains.get(sink.ref);
        if (!drain) return base;
        if (!views.has(sink)) {
          const own = [...network.edges].map((e) => drain.front.has(e) && assumed.has(e.id) ? valvePassage(e, null, true) : parts.get(e) || e);
          views.set(sink, { edges: own, open: adjacency(own) });
        }
        return views.get(sink);
      };
      const unopened = (source, sink) => graph.drains.get(sink.ref)?.zone.has(source.ref);
      for (const source of sources) if (!source.blocked) for (const sink of demand) {
        if (unopened(source, sink)) continue;
        const route = pathsThrough(view(sink).open, source.ref, sink.ref, source.needsPump);
        const witnessed = new Set();
        for (const edge of pipes) {
          if (witnessed.has(edge)) continue;
          const steps = route(edge, 1) || route(edge, -1);
          if (!steps) continue;
          const rate = sink.rate ?? steps.map(({ edge: e }) => e.type === 'meter' ? meters.get(e.id) : null).find(positive);
          const rank = rate ?? 0;
          const witness = { source, sink, steps, rank, speed: rate ? waterSpeed(rate) : DEFAULT_SPEED };
          for (const { edge: e, dir } of steps) if (e.pipe !== undefined) {
            witnessed.add(e);
            const previous = flows.get(e.pipe);
            const improves = !previous || (previous.loop ? rank > 0 && dir === previous.direction : rank > previous.rank);
            if (improves) flows.set(e.pipe, { ...witness, direction: dir });
          }
        }
      }
      const possible = new Map();
      const blockedReason = (edge) => {
        for (const source of sources) for (const sink of demand) {
          if (!possible.has(source)) possible.set(source, new Map());
          const routes = possible.get(source), v = view(sink);
          v.relaxed ??= adjacency(v.edges, true);
          if (!routes.has(sink)) routes.set(sink, pathsThrough(v.relaxed, source.ref, sink.ref));
          const route = routes.get(sink), steps = route(edge, 1) || route(edge, -1);
          if (!steps) continue;
          if (unopened(source, sink)) return `Idle: no valve opens the path to ${sink.label}; a drain does not draw by itself.`;
          const blocked = source.blocked || steps.map(blocker).find(Boolean);
          if (blocked) return `Idle: a possible supply path is blocked by ${blocked}.`;
          if (source.needsPump && !steps.some(pumpsForward)) return 'Idle: no running pump on an open path from this water source.';
        }
        return null;
      };
      for (const edge of pipes) reasons.set(edge.pipe, () => {
        const loopReason = () => graph.loops.has(edge.pipe) ? loops.explain(edge.pipe) : null;
        if (!waterKind(edge.kind) && graph.loops.has(edge.pipe)) return loopReason();
        if (!demand.length) return loopReason() || 'Idle: no consumer drawing.';
        if (!sources.length) return loopReason() || 'Idle: no water source connected.';
        return blockedReason(edge) || loopReason() || 'Idle: not on an open path from a source to a drawing consumer.';
      });
    });
    const partsById = new Map(graph.networks.flatMap(({ terminals }) => terminals.map(({ c }) => [c.id, c])));
    const explain = (i) => {
      const flow = flows.get(i);
      if (flow?.steps) {
        const inline = flow.steps.filter(({ edge }) => edge.id).map(({ edge }) => partName(partsById.get(edge.id)));
        return `Flows: ${[flow.source.label, ...new Set(inline), flow.sink.label].join(' → ')}.`;
      }
      if (flow?.loop || !reasons.has(i)) return loops.explain(i);
      return reasons.get(i)();
    };
    return { flows, explain };
  }

  // Routed arrays live until the drawing changes. Re-solve only when passage, direction
  // or speed changes; HA temperature updates and designer redraws reuse the same result.
  const cache = new WeakMap();
  function evaluate(pipes, comps, hasBinding = () => true) {
    if (!cache.has(pipes)) cache.set(pipes, { graph: topology(pipes, comps) });
    const memo = cache.get(pipes), assumed = valveAssumptions(comps, memo.graph, hasBinding);
    const graph = memo.graph, passages = passageStates(graph.passages, comps, assumed);
    const water = waterStates(graph, comps, hasBinding);
    const key = JSON.stringify([passages.map((e) => [e.pass, e.speed, e.blocked]), [...assumed], water.map(({ sources, sinks, meters }) => [sources, sinks, [...meters]])]);
    if (key !== memo.key) {
      const loops = solveLoops(graph, passages);
      memo.result = { ...solveWater(graph, passages, water, loops, assumed), assumed, circuit: graph.circuit, waterPorts: graph.waterPorts };
      memo.key = key;
    }
    return memo.result;
  }

  root.HeatingFlow = { evaluate };
})(typeof window !== 'undefined' ? window : globalThis);
