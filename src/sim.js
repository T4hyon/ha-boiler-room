/* Toy heating-system simulator (not physics-accurate — just plausible numbers).
 * Mirrors custom_components/heating_panel/sim.py so the browser preview and
 * the Home Assistant test integration behave the same.
 * One tick = 2 simulated minutes.
 */
(function (root) {
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  /** Share of a shower, bathtub or washbasin draw that is hot water from the fresh-water station. */
  const HOT_SHARE = 0.6;

  class HeatingSim {
    constructor() {
      this.minutes = 9 * 60;
      this.s = { col: 34, bt: 50, bm: 40, bb: 29, dt: 46, db: 31, boil: 28, hpf: 27, hpr: 26,
        out: 3, flow: 38, ret: 31, cop: 0, sun: 0, pv: 0, vsol: 0, vhc: 0, vboil: 0, radiatorPos: 65, ph: 1.6, ps: 3.2,
        rod: 0, hpPv: 0, tap: 4, fwCirc: 22, fwFlow: 0, fwHot: 25, fwCold: 12, fwRet: 25, vfw: 0,
        waterReading: 128.437, waterToday: .148, waterMainsFlow: 0, waterWellFlow: 0, waterColdFlow: 0,
        toilet: 0, basin: 0, toiletFlow: 0, basinFlow: 0, showerFlow: 0, bathFlow: 0, gardenFlow: 0,
        dishPower: 0, dishFlow: 0, washerPower: 0, washerFlow: 0, washerToday: 0 };
      this.a = { auto: true, psol: false, pboil: false, burner: false, hp: false, vhp: 'buffer', mix: 50, phc: true, pcirc: false, mainsOpen: true, wellOpen: false };
    }

    control() {
      const s = this.s, a = this.a;
      a.psol = a.psol ? s.col > s.bb + 3 : s.col > s.bb + 7;
      const dhwNeed = a.hp && a.vhp === 'dhw' ? s.dt < 52 : s.dt < 45;
      const bufNeed = a.hp && a.vhp === 'buffer' ? s.bt < 47 : s.bt < 40;
      a.hp = dhwNeed || bufNeed;
      a.vhp = dhwNeed ? 'dhw' : 'buffer';
      a.burner = a.burner ? s.bt < 42 : s.bt < 33;
      a.pboil = a.burner || s.boil > s.bt + 4;
      a.phc = s.out < 16;
      a.pcirc = this.minutes >= 360 && this.minutes < 1320 && this.minutes % 30 < 10; // DHW circulation: 10 of every 30 min, 6–22 h
      const target = 40;
      a.mix = Math.round((s.bt > s.ret + 1 ? clamp((target - s.ret) / (s.bt - s.ret), 0, 1) : 1) * 100);
    }

    tick() {
      const s = this.s, a = this.a;
      this.minutes = (this.minutes + 2) % 1440;
      const h = this.minutes / 60;
      s.sun = Math.max(0, Math.sin(Math.PI * (h - 6.5) / 12));
      s.out = 0.5 + 6 * s.sun;
      s.pv = s.sun > 0.02 ? 6000 * s.sun * (0.85 + 0.15 * Math.random()) : 0;
      if (a.auto) this.control();

      // pump speeds (%): solar PWM follows the collector/buffer delta
      s.vsol = a.psol ? clamp(30 + (s.col - s.bb - 3) * 7, 30, 100) : 0;
      s.vhc = a.phc ? clamp(45 + (s.flow - 30) * 3, 35, 85) : 0;
      s.vboil = a.pboil ? 100 : 0;

      // collector
      s.col += s.sun * 1.7 - (s.col - s.out) * 0.012;
      if (a.psol) { const q = (s.col - s.bb) * 0.16; s.col -= q; s.bb += q * 0.2; s.bm += q * 0.06; }

      // boiler
      if (a.burner) s.boil += 2.4;
      s.boil = Math.min(78, s.boil - (s.boil - 18) * 0.012);
      if (a.pboil) { const q = (s.boil - s.bt) * 0.12; s.boil -= q; s.bt += q * 0.16; }

      // heat pump
      if (a.hp) {
        const sink = a.vhp === 'dhw' ? s.db : s.bm;
        s.hpr = sink;
        s.hpf = Math.min(58, s.hpf + (sink + 7 - s.hpf) * 0.3);
        const q = (s.hpf - sink) * 0.05;
        if (a.vhp === 'dhw') { s.dt += q * 0.7; s.db += q * 0.5; } else { s.bm += q * 0.6; s.bt += q * 0.45; }
        s.cop = Math.max(1.6, 5.4 - (s.hpf - s.out) * 0.05);
      } else {
        s.hpf += (20 - s.hpf) * 0.05; s.hpr += (20 - s.hpr) * 0.05; s.cop = 0;
      }

      // heating circuit (mixer + modulating radiator valve)
      s.radiatorPos = a.phc ? Math.round(clamp(80 - 5 * s.out, 35, 85)) : 0;
      const pos = a.mix / 100;
      if (a.phc) {
        s.flow = s.ret + (s.bt - s.ret) * pos;
        s.ret = s.flow - (s.flow - 21) * 0.2 * (s.radiatorPos / 100);
        const draw = pos * (s.bt - s.ret);
        s.bt -= draw * 0.035; s.bm -= draw * 0.01;
        s.bb += (s.ret - s.bb) * pos * 0.04;
      } else {
        s.flow += (22 - s.flow) * 0.05; s.ret += (21 - s.ret) * 0.05;
      }

      // stratification, losses, hot-water draw
      s.bm += ((s.bt + s.bb) / 2 - s.bm) * 0.04;
      if (s.bm > s.bt) { const m = (s.bm + s.bt) / 2; s.bt = m + 0.1; s.bm = m; }
      if (s.bb > s.bm) { const m = (s.bb + s.bm) / 2; s.bm = m + 0.1; s.bb = m; }
      for (const k of ['bt', 'bm', 'bb', 'dt', 'db']) s[k] -= (s[k] - 18) * 0.0015;
      s.db += (s.dt - s.db) * 0.008;
      if (Math.random() < 0.04) { s.dt -= 1.2; s.db -= 3; }
      s.db = Math.min(s.db, s.dt);

      // fresh-water station: random tapping plus the hot share of the consumers; primary pump follows the flow
      if (s.tap > 0) s.tap--; else if (Math.random() < 0.05) s.tap = 2 + Math.floor(Math.random() * 5);
      const supplied = a.mainsOpen !== a.wellOpen;
      const [consumers, hotDraw] = this.consumers(supplied);
      const tapping = s.tap > 0 && supplied;
      if (tapping || hotDraw > 0) {
        s.fwFlow = (tapping ? 6 + Math.random() * 6 : 0) + hotDraw;
        s.fwHot = Math.min(s.bt - 3, 50); s.fwRet = s.fwCold + 9;
        s.bt -= 0.025 * s.fwFlow; s.bb += (s.fwRet - s.bb) * 0.03;
        s.vfw = clamp(35 + s.fwFlow * 5, 30, 100);
      } else if (a.pcirc) {
        // circulation only: small secondary flow keeps the hot line warm
        s.fwFlow = 0; s.vfw = 30;
        s.fwHot += (Math.min(s.bt - 4, 48) - s.fwHot) * 0.3; s.fwRet += (s.fwHot - 2 - s.fwRet) * 0.3;
        s.bt -= 0.01;
      } else {
        s.fwFlow = 0; s.vfw = 0;
        s.fwHot += (25 - s.fwHot) * 0.08; s.fwRet += (25 - s.fwRet) * 0.08;
      }
      s.fwCirc += ((a.pcirc ? s.fwHot - 4 : 22) - s.fwCirc) * 0.2;

      // Only a single selected source supplies the toy circuit; this is not a hardware interlock.
      s.waterColdFlow = supplied && this.minutes % 18 < 4 ? 4.2 : 0;
      const demand = s.waterColdFlow + s.fwFlow + consumers;
      s.waterMainsFlow = supplied && a.mainsOpen ? demand : 0;
      s.waterWellFlow = supplied && a.wellOpen ? demand : 0;
      if (!this.minutes) s.waterToday = 0;
      s.waterReading += s.waterMainsFlow * .002;
      s.waterToday += s.waterMainsFlow * .002;

      // PV heating rod: surplus after house load and heat pump
      const surplus = s.pv - 450 - (a.hp ? 1800 : 0);
      s.rod = s.bt < 80 && surplus > 100 ? Math.min(3000, surplus) : 0;
      if (s.rod) { s.bt += s.rod / 3000 * 0.35; s.bm += s.rod / 3000 * 0.15; }
      s.hpPv = a.hp ? clamp((s.pv - 450) / 1800, 0, 1) : 0;

      // pressures (bar): thermal expansion of the water + sensor noise
      s.ph = 1.35 + ((s.bt + s.bm + s.bb) / 3 - 30) * 0.012 + (Math.random() - 0.5) * 0.02;
      s.ps = 2.9 + (s.col - 20) * 0.012 + (a.psol ? 0.15 : 0) + (Math.random() - 0.5) * 0.02;
    }

    /**
     * Water consumers: fixed daily cycles and random short draws. Returns [cold, hot] flow (L/min):
     * the hot share (HOT_SHARE) of shower, bathtub and washbasin comes from the fresh-water station.
     */
    consumers(supplied) {
      const s = this.s, m = this.minutes;
      const within = (start, length) => m >= start && m < start + length;
      if (s.toilet > 0) s.toilet--; else if (Math.random() < 0.04) s.toilet = 1;
      if (s.basin > 0) s.basin--; else if (m >= 360 && m < 1380 && Math.random() < 0.06) s.basin = 1;
      s.toiletFlow = supplied && s.toilet > 0 ? 6 : 0;
      s.basinFlow = supplied && s.basin > 0 ? 4.5 : 0;
      s.showerFlow = supplied && (within(420, 10) || within(1290, 10)) ? 9 : 0;
      s.bathFlow = supplied && within(1140, 14) ? 12 : 0;
      s.gardenFlow = supplied && within(1080, 30) ? 14 : 0;
      // Dishwasher 13:00 and 20:00, 90 min: heating phases draw 2 kW, water intake at the start of every 30 min.
      const dish = within(780, 90) ? m - 780 : within(1200, 90) ? m - 1200 : -1;
      s.dishPower = dish < 0 ? 0 : dish < 20 || (dish >= 50 && dish < 66) ? 2000 : 120;
      s.dishFlow = supplied && dish >= 0 && dish % 30 < 2 ? 2.5 : 0;
      // Washing machine 10:00 and 17:00, 116 min: heating, washing, spin; intake at the start of every 40 min.
      const wash = within(600, 116) ? m - 600 : within(1020, 116) ? m - 1020 : -1;
      s.washerPower = wash < 0 ? 0 : wash < 20 ? 2000 : wash >= 106 ? 500 : 300;
      s.washerFlow = supplied && wash >= 0 && wash % 40 < 4 ? 8 : 0;
      if (!m) s.washerToday = 0;
      s.washerToday += s.washerFlow * .002;
      const hot = HOT_SHARE * (s.showerFlow + s.bathFlow + s.basinFlow);
      return [s.toiletFlow + s.basinFlow + s.showerFlow + s.bathFlow + s.gardenFlow + s.dishFlow + s.washerFlow - hot, hot];
    }

    /** state as HA-style entity map */
    entities() {
      const s = this.s, a = this.a, r = (v) => (Math.round(v * 10) / 10).toFixed(1);
      const t = (id, name, v) => [`sensor.heating_${id}`, { state: r(v), attributes: { friendly_name: name, unit_of_measurement: '°C', device_class: 'temperature' } }];
      const sw = (id, name, v) => [`switch.heating_${id}`, { state: v ? 'on' : 'off', attributes: { friendly_name: name } }];
      const water = (id, name, value, unit, decimals) => [`sensor.heating_water_${id}`, {
        state: value.toFixed(decimals), last_updated: new Date().toISOString(), attributes: { friendly_name: name, unit_of_measurement: unit },
      }];
      return Object.fromEntries([
        water('reading', 'Mains water reading', s.waterReading, 'm³', 3), water('today', 'Mains water today', s.waterToday * 1000, 'L', 0),
        water('mains_flow', 'Mains water flow', s.waterMainsFlow, 'L/min', 1), water('well_flow', 'Well water flow', s.waterWellFlow, 'L/min', 1),
        water('cold_flow', 'Cold tap flow', s.waterColdFlow, 'L/min', 1),
        water('toilet_flow', 'Toilet flow', s.toiletFlow, 'L/min', 1), water('basin_flow', 'Washbasin flow', s.basinFlow, 'L/min', 1),
        water('shower_flow', 'Shower flow', s.showerFlow, 'L/min', 1), water('bath_flow', 'Bathtub flow', s.bathFlow, 'L/min', 1),
        water('garden_flow', 'Garden tap flow', s.gardenFlow, 'L/min', 1), water('washer_flow', 'Washing machine water flow', s.washerFlow, 'L/min', 1),
        water('dishwasher_flow', 'Dishwasher water flow', s.dishFlow, 'L/min', 1),
        water('washer_today', 'Washing machine water today', s.washerToday * 1000, 'L', 0),
        ['sensor.heating_dishwasher_power', { state: String(Math.round(s.dishPower)), attributes: { friendly_name: 'Dishwasher power', unit_of_measurement: 'W', device_class: 'power' } }],
        ['sensor.heating_washer_power', { state: String(Math.round(s.washerPower)), attributes: { friendly_name: 'Washing machine power', unit_of_measurement: 'W', device_class: 'power' } }],
        sw('water_mains', 'Mains shut-off', a.mainsOpen), sw('water_well', 'Well shut-off', a.wellOpen),
        t('collector', 'Collector', s.col), t('buffer_top', 'Buffer top', s.bt), t('buffer_mid', 'Buffer middle', s.bm),
        t('buffer_bottom', 'Buffer bottom', s.bb), t('dhw_top', 'DHW top', s.dt), t('dhw_bottom', 'DHW bottom', s.db),
        t('boiler', 'Boiler', s.boil), t('hp_flow', 'Heat pump flow', s.hpf), t('hp_return', 'Heat pump return', s.hpr),
        t('outdoor', 'Outdoor', s.out), t('flow', 'Heating flow', s.flow), t('return', 'Heating return', s.ret),
        ['sensor.heating_hp_cop', { state: s.cop.toFixed(2), attributes: { friendly_name: 'Heat pump COP' } }],
        ['sensor.heating_pump_solar_speed', { state: String(Math.round(s.vsol)), attributes: { friendly_name: 'Solar pump speed', unit_of_measurement: '%' } }],
        ['sensor.heating_radiator_valve_position', { state: String(s.radiatorPos), attributes: { friendly_name: 'Radiator valve position', unit_of_measurement: '%' } }],
        ['sensor.heating_pump_heating_speed', { state: String(Math.round(s.vhc)), attributes: { friendly_name: 'Heating pump speed', unit_of_measurement: '%' } }],
        ['sensor.heating_pump_boiler_speed', { state: String(Math.round(s.vboil)), attributes: { friendly_name: 'Boiler pump speed', unit_of_measurement: '%' } }],
        ['sensor.heating_pressure_heating', { state: s.ph.toFixed(2), attributes: { friendly_name: 'Heating circuit pressure', unit_of_measurement: 'bar', device_class: 'pressure' } }],
        ['sensor.heating_pressure_solar', { state: s.ps.toFixed(2), attributes: { friendly_name: 'Solar circuit pressure', unit_of_measurement: 'bar', device_class: 'pressure' } }],
        t('fw_hot', 'Fresh water hot', s.fwHot), t('fw_cold', 'Fresh water cold', s.fwCold), t('fw_return', 'Fresh water primary return', s.fwRet), t('fw_circ', 'Circulation return', s.fwCirc),
        ['sensor.heating_fw_flow', { state: s.fwFlow.toFixed(1), attributes: { friendly_name: 'Fresh water flow', unit_of_measurement: 'L/min' } }],
        ['sensor.heating_fw_pump_speed', { state: String(Math.round(s.vfw)), attributes: { friendly_name: 'Fresh water pump speed', unit_of_measurement: '%' } }],
        ['sensor.heating_hp_pv_share', { state: String(Math.round(s.hpPv * 100)), attributes: { friendly_name: 'Heat pump PV share', unit_of_measurement: '%' } }],
        ['sensor.heating_rod_power', { state: String(Math.round(s.rod)), attributes: { friendly_name: 'Heating rod power', unit_of_measurement: 'W', device_class: 'power' } }],
        ['sensor.heating_pv_power', { state: String(Math.round(s.pv)), attributes: { friendly_name: 'PV power', unit_of_measurement: 'W', device_class: 'power' } }],
        ['sensor.heating_sun', { state: String(Math.round(s.sun * 100)), attributes: { friendly_name: 'Irradiance', unit_of_measurement: '%' } }],
        ['sensor.heating_sim_time', { state: `${String(Math.floor(this.minutes / 60)).padStart(2, '0')}:${String(this.minutes % 60).padStart(2, '0')}`, attributes: { friendly_name: 'Simulation time' } }],
        sw('auto', 'Auto mode', a.auto), sw('pump_solar', 'Solar pump', a.psol), sw('pump_boiler', 'Boiler pump', a.pboil),
        sw('burner', 'Oil burner', a.burner), sw('heat_pump', 'Heat pump', a.hp), sw('pump_heating', 'Heating circuit pump', a.phc), sw('pump_circ', 'DHW circulation pump', a.pcirc),
        ['select.heating_valve_hp', { state: a.vhp, attributes: { friendly_name: 'Heat pump diverter valve', options: ['buffer', 'dhw'] } }],
        ['number.heating_mixer', { state: String(a.mix), attributes: { friendly_name: 'Mixing valve', min: 0, max: 100, step: 1, unit_of_measurement: '%' } }],
      ].map(([id, e]) => [id, { entity_id: id, ...e }]));
    }

    /** handle an HA service call */
    call(domain, service, data) {
      const id = data.entity_id, a = this.a;
      const key = { 'switch.heating_auto': 'auto', 'switch.heating_pump_solar': 'psol', 'switch.heating_pump_boiler': 'pboil',
        'switch.heating_burner': 'burner', 'switch.heating_heat_pump': 'hp', 'switch.heating_pump_heating': 'phc', 'switch.heating_pump_circ': 'pcirc',
        'switch.heating_water_mains': 'mainsOpen', 'switch.heating_water_well': 'wellOpen' }[id];
      if (domain === 'switch' && key) a[key] = service === 'toggle' ? !a[key] : service === 'turn_on';
      if (domain === 'select' && id === 'select.heating_valve_hp') a.vhp = data.option;
      if (domain === 'number' && id === 'number.heating_mixer') a.mix = clamp(Math.round(+data.value), 0, 100);
      if ((key && !['auto', 'mainsOpen', 'wellOpen'].includes(key)) || domain !== 'switch') a.auto = false; // manual override switches auto off
    }
  }
  root.HeatingSim = HeatingSim;
})(typeof window !== 'undefined' ? window : globalThis);
