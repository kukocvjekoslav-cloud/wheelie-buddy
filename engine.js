// Loft detection engine. No DOM: feed it motion and GPS, it reports tricks.
//   imu({t, a:[x,y,z] m/s² including gravity, w:[x,y,z] rad/s})   t in seconds
//   gps({t, v m/s, acc m})
// The phone may sit at any angle. "Up" comes from gravity; "forward" is learned by
// matching measured acceleration to GPS speed changes, so one pull-away or stop teaches it.
{
const G = 9.81, DEG = 180 / Math.PI;
const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
const add = (a, b, k = 1) => [a[0]+b[0]*k, a[1]+b[1]*k, a[2]+b[2]*k];
const len = a => Math.hypot(a[0], a[1], a[2]);
const unit = a => { const l = len(a) || 1; return [a[0]/l, a[1]/l, a[2]/l]; };
const flat = (a, n) => add(a, n, -dot(a, n));      // part of a perpendicular to n

const MPH30 = 13.4112, MPH60 = 26.8224;
const RULES = {
  wheelie: { enter: 12, exit: 4, rise: 8 },        // degrees relative to the road
  stoppie: { enter: 10, exit: 4, rise: 7 },
  minTime: 0.4, minSpeed: 2.2,                     // seconds, m/s (faster than walking)
};

class Engine {
  constructor(onEvent = () => {}, cal = null) {
    this.emit = onEvent;
    this.saved = cal;                              // {u0, f0} from an earlier ride
    this.fixes = []; this.F = [0,0,0]; this.S = 0;
    this.u0 = this.f0 = null; this.pending = []; this.bias = [0,0,0];
    this.v = 0; this.dv = 0; this.fixT = -1e9;
    this.restart();
  }
  restart() {                                      // after a gap in the motion stream
    this.t = null; this.u = null; this.hist = []; this.trick = null; this.run = null;
    this.stillSince = null; this.base = 0; this.warm = 0; this.pitch = 0; this.gyroPitch = 0;
  }
  get calibrated() { return !!this.f0; }
  // How far the phone has tipped from where it started, in degrees. Works before forward is known.
  get tilt() { return this.u && this.u0 ? Math.acos(Math.min(1, Math.max(-1, dot(this.u, this.u0)))) * DEG : null; }
  get cal() { return this.f0 ? { u0: this.u0, f0: this.f0 } : null; }

  imu({ t, a, w }) {
    if (this.t !== null && (t - this.t > 0.4 || t < this.t)) { this.finish(this.t); this.restart(); }
    if (this.t === null) { this.t = t; this.al = a; this.wl = w; this.u = unit(a); return; }
    const dt = t - this.t; if (dt <= 0) return;
    this.t = t;
    const k = Math.min(1, dt / 0.12);
    this.al = add(this.al, add(a, this.al, -1), k);
    this.wl = add(this.wl, add(w, this.wl, -1), k);
    this.warm += dt;
    const fresh = t - this.fixT < 2.5, still = fresh && this.v < 0.8 && len(this.wl) < 0.08 && Math.abs(len(this.al) - G) < 0.7;
    if (still) this.bias = add(this.bias, add(w, this.bias, -1), Math.min(1, dt / 4));
    const wc = add(w, this.bias, -1);

    // Rotate "up" with the gyro. With GPS and a known forward, level() corrects its
    // drift once per fix; until then, lean it gently toward the raw accelerometer.
    this.u = unit(add(this.u, cross(this.u, wc), dt));
    let h = null;
    const yaw = dot(wc, this.u);
    if (this.f0) h = unit(flat(this.f0, this.u));
    if (!h || !fresh) {
      const off = Math.abs(len(this.al) / G - 1);
      const tau = this.warm < 1.5 ? 0.4 : off < 0.06 ? 5 : off < 0.15 ? 15 : 80;
      this.u = unit(add(this.u, add(unit(this.al), this.u, -1), Math.min(1, dt / tau)));
    }

    if (!this.u0) {
      if (this.warm < 1.5) return;
      const s = this.saved; this.u0 = this.u;
      if (s && dot(s.u0, this.u) > 0.94) { this.u0 = s.u0; this.f0 = s.f0; this.F = add([0,0,0], s.f0, 15); this.S = 15; }
    }
    // Parked with the phone at a new angle: it was moved, so learn the mount again.
    this.stillSince = still ? this.stillSince ?? t : null;
    if (still && t - this.stillSince > 3 && dot(this.u, this.u0) < 0.9) {
      this.u0 = this.u; this.f0 = null; this.F = [0,0,0]; this.S = 0; this.base = 0; this.trick = null; this.run = null;
      this.emit('mount', null);
    }

    const row = { t, ah: flat(this.al, this.u), tilt: dot(this.u, this.u0), yaw, side: h && dot(this.al, cross(this.u, h)), fwd: h && dot(this.al, h), p: 0, gp: 0, vf: null };
    this.hist.push(row);
    while (this.hist[0].t < t - 4) this.hist.shift();
    if (!h) return;

    const l0 = cross(this.u0, this.f0), uf = dot(this.u, this.f0), uu = dot(this.u, this.u0), ul = dot(this.u, l0);
    const p = Math.atan2(uf, (uu < 0 ? -1 : 1) * Math.hypot(uu, ul)) * DEG;
    this.gyroPitch -= dot(wc, unit(cross(this.u, h))) * dt * DEG;   // nose-up positive
    row.p = p; row.gp = this.gyroPitch;
    this.roll = Math.atan2(ul, Math.abs(uu)) * DEG;
    this.watchTrick(row, dt);
    this.watchLaunch(row, a, h, dt, still);
    this.settle(t);

    // Slow tracking of road grade and of how the phone sits.
    if (!this.trick) {
      this.base += (p - this.base) * Math.min(1, dt / 6);
      if (this.v > 5 && Math.abs(this.dv) < 0.7 && Math.abs(yaw) < 0.1 && Math.abs(this.pitch) < 5) {
        this.u0 = unit(add(this.u0, add(this.u, this.u0, -1), dt / 40));
        this.f0 = unit(flat(this.f0, this.u0));
      }
    }
  }

  watchTrick(row, dt) {
    const t = row.t, rel = row.p - this.base; this.pitch = rel;
    if (!this.trick) {
      if (this.warm < 2) return;
      let lo = Infinity, hi = -Infinity;
      for (let i = this.hist.length - 1; i >= 0 && this.hist[i].t > t - 1.5; i--) { lo = Math.min(lo, this.hist[i].gp); hi = Math.max(hi, this.hist[i].gp); }
      const W = RULES.wheelie, S = RULES.stoppie;
      const type = rel > W.enter && row.gp - lo > W.rise ? 'wheelie' : rel < -S.enter && hi - row.gp > S.rise ? 'stoppie' : null;
      if (!type) return;
      const sign = type === 'wheelie' ? 1 : -1, exit = RULES[type].exit;
      let i = this.hist.length - 1; while (i > 0 && (this.hist[i].p - this.base) * sign > exit) i--;
      this.trick = { type, sign, exit, t0: this.hist[i].t, peak: 0, turn: 0, mark: t, min: rel, max: rel, trace: [] };
      for (let j = i; j < this.hist.length; j++) this.trace(this.trick, this.hist[j].t, this.hist[j].p - this.base);
      for (let j = i + 1; j < this.hist.length; j++) this.trick.turn += this.hist[j].yaw * (this.hist[j].t - this.hist[j-1].t);
      this.emit('up', this.trick);
    } else { this.trick.turn += row.yaw * dt; this.trace(this.trick, t, rel); }
    const k = this.trick; k.sm = (k.sm ?? rel) + (rel - (k.sm ?? rel)) * Math.min(1, dt / 0.15);   // one jolt is not a peak
    k.peak = Math.max(k.peak, k.sm * k.sign);
    k.min = Math.min(k.min, rel); k.max = Math.max(k.max, rel);
    if (k.max - k.min > 1.5) { k.mark = t; k.min = k.max = rel; }
    // Nobody holds an angle this still. It is a hill, or the phone moved.
    if (t - k.mark > 8) { this.trick = null; this.base = row.p; this.emit('cancel', null); return; }
    if (rel * k.sign < k.exit) this.finish(t);
  }
  trace(k, t, rel) {                               // angle every 0.1 s, for the replay
    while (k.t0 + k.trace.length * 0.1 <= t) k.trace.push(Math.max(0, Math.round(rel * k.sign)));
  }
  finish(t) {
    const k = this.trick; if (!k) return; this.trick = null;
    this.pending.push({ type: k.type, t0: k.t0, t1: t, peak: k.peak, trace: k.trace, circles: k.type === 'wheelie' ? Math.floor(Math.abs(k.turn) / (2*Math.PI) + 0.04) : 0 });
    this.emit('down', k);
  }
  settle(t) {                                      // wait for GPS to cover the landing
    this.pending = this.pending.filter(k => {
      const last = this.fixes.at(-1);
      if (!(last && last.t >= k.t1) && t - k.t1 < 2.5) return true;
      const time = k.t1 - k.t0, r = this.travel(k.t0, k.t1);
      if (time >= RULES.minTime && r.max >= RULES.minSpeed)
        this.emit('trick', { type: k.type, t: k.t1, time, dist: r.dist, angle: k.peak, circles: k.circles, trace: k.trace });
      else this.emit('cancel', null);
      return false;
    });
  }

  watchLaunch(row, a, h, dt, still) {
    const af = dot(add(a, this.u, -G), h), t = row.t;
    this.afl = (this.afl ?? 0) + (af - (this.afl ?? 0)) * Math.min(1, dt / 0.12);
    if (still && (!this.run || t - this.run.t0 > 2.5)) this.run = { armed: t };
    const r = this.run; if (!r) return;
    if (!r.t0) {
      if (this.afl > 0.8 && t - r.armed > 0.8) Object.assign(r, { t0: t - 0.1, v: this.afl * 0.1, top: 0 });
      else if (this.v > 2) this.run = null;
      return;
    }
    if (r.v < 2.5 && this.afl < 0.4) { this.run = { armed: r.armed }; return; }   // a twitch, not a launch
    const before = r.v;
    r.v += af * dt; r.top = Math.max(r.top, r.v); row.vf = r.v;
    const hit = x => t - dt + dt * (x - before) / ((r.v - before) || 1) - r.t0;
    if (!r.t30 && r.v >= MPH30) { r.t30 = hit(MPH30); this.emit('split', { t30: r.t30 }); }
    if (!r.t60 && r.v >= MPH60) { r.t60 = hit(MPH60); r.end = t + 1.5; }
    if (r.v < 1 && t - r.t0 > 1.5) this.run = null;                       // just a nudge
    else if ((r.end && t > r.end) || r.v < r.top - 2 || t - r.t0 > 30) {
      const top = Math.max(0, ...this.fixes.filter(f => f.t > r.t0).map(f => f.v));   // GPS has to agree
      const t30 = r.t30 && top > MPH30 * 0.95 ? r.t30 : null, t60 = r.t60 && top > MPH60 * 0.95 ? r.t60 : null;
      if (t30) this.emit('launch', { type: 'launch', t, t30, t60 });
      this.run = null;
    }
  }

  gps({ t, v, acc = 5 }) {
    if (!(v >= 0) || acc > 40) return;
    const last = this.fixes.at(-1); if (last && t <= last.t) return;
    this.fixes.push({ t, v }); while (this.fixes[0].t < t - 180) this.fixes.shift();
    this.v = v; this.fixT = t;
    if (!last || t - last.t > 3) { this.dv = 0; return; }
    const gap = t - last.t;
    this.dv = v < 0.8 ? 0 : (v - last.v) / gap;
    // only bridge short gaps, and ignore drift while parked
    if ((v + last.v) / 2 > 1) this.emit('dist', (v + last.v) / 2 * gap);

    this.level(last, { t, v });
    const r = this.run;
    if (r?.t0 && t > r.t0) { const s = this.hist.find(x => x.t >= t); if (s?.vf != null) r.v += 0.3 * (v - s.vf); }

    // Learn which way is forward.
    if (Math.abs(this.dv) < 1 || this.trick || !this.u0) return;
    let sum = [0,0,0], n = 0, ok = true;
    for (const x of this.hist) if (x.t > last.t && x.t <= t) { sum = add(sum, x.ah); n++; if (x.tilt < 0.97 || Math.abs(x.yaw) > 0.25) ok = false; }
    if (!ok || n < 5) return;
    this.F = add(this.F, sum, this.dv * gap / n); this.S += this.dv ** 2 * gap;
    if (this.S > 60) { this.F = this.F.map(x => x * 60 / this.S); this.S = 60; }
    if (this.S > 8 && len(this.F) > 0.5 * this.S) {
      const first = !this.f0; this.f0 = unit(flat(this.F, this.u0));
      if (first) { this.base = Math.atan2(dot(this.u, this.f0), dot(this.u, this.u0)) * DEG; this.emit('ready', this.cal); }
    }
  }
  // Whatever horizontal pull is left over the last GPS interval, after removing the
  // speed change and cornering that GPS and gyro account for, is tilt error in "up".
  level(a, b) {
    let ef = 0, es = 0, n = 0; const gap = b.t - a.t;
    for (const x of this.hist) if (x.t > a.t && x.t <= b.t && x.fwd != null) {
      ef += x.fwd - (b.v - a.v) / gap; es += x.side - x.yaw * (a.v + (b.v - a.v) * (x.t - a.t) / gap); n++;
    }
    if (!this.f0 || n < 5) return;
    const h = unit(flat(this.f0, this.u)), l = cross(this.u, h), k = Math.min(0.3, gap / 4) / n / G;
    const lim = x => Math.max(-0.05, Math.min(0.05, x));
    // The same error fix after fix means the gyro itself is drifting: learn that too.
    if (!this.trick) this.bias = add(this.bias, cross(this.u, add(h.map(x => x * lim(ef / n / G)), l, lim(es / n / G))), 0.01 * gap);
    this.u = unit(add(add(this.u, h, lim(ef * k)), l, lim(es * k)));
  }
  speedAt(t) {
    const f = this.fixes; if (!f.length) return 0;
    if (t <= f[0].t) return f[0].v;
    for (let i = f.length - 1; i > 0; i--) if (f[i-1].t <= t) return f[i].t < t ? f[i].v : f[i-1].v + (f[i].v - f[i-1].v) * (t - f[i-1].t) / (f[i].t - f[i-1].t);
    return f.at(-1).v;
  }
  travel(t0, t1) {
    const n = Math.max(1, Math.ceil((t1 - t0) / 0.1)), d = (t1 - t0) / n; let dist = 0, max = 0;
    for (let i = 0; i < n; i++) { const v = this.speedAt(t0 + (i + 0.5) * d); dist += v * d; max = Math.max(max, v); }
    return { dist, max };
  }
  get live() {
    const k = this.trick; if (!k) return null;
    return { type: k.type, time: this.t - k.t0, angle: Math.max(0, this.pitch * k.sign), peak: k.peak, dist: this.travel(k.t0, this.t).dist, circles: Math.floor(Math.abs(k.turn) / (2*Math.PI) + 0.04) };
  }
}
// A riding day runs 1 AM to 1 AM, local time.
const rideDay = ms => { const d = new Date(ms); if (d.getHours() < 1) d.setDate(d.getDate() - 1); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
globalThis.LoftEngine = { Engine, rideDay };
}
