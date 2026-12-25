// A simulated ride: turns a script of speed, pitch and heading into the raw readings
// a phone would give. Used by the demo and by the tests.
{
const ease = x => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);
const mul = (A, B) => A.map(r => B[0].map((_, j) => r[0]*B[0][j] + r[1]*B[1][j] + r[2]*B[2][j]));
const tr = A => A[0].map((_, j) => A.map(r => r[j]));
const app = (A, v) => A.map(r => r[0]*v[0] + r[1]*v[1] + r[2]*v[2]);
const Rx = a => [[1,0,0],[0,Math.cos(a),-Math.sin(a)],[0,Math.sin(a),Math.cos(a)]];
const Ry = a => [[Math.cos(a),0,Math.sin(a)],[0,1,0],[-Math.sin(a),0,Math.cos(a)]];
const Rz = a => [[Math.cos(a),-Math.sin(a),0],[Math.sin(a),Math.cos(a),0],[0,0,1]];
function rng(s) { return () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

// script: [{dur, v: end speed m/s, up: peak degrees (+wheelie, -stoppie), turn: radians, grade: degrees}]
function* ride(script, { seed = 1, hz = 60, noise = 1.2, mount = [0.5, -0.9, 0.7], bias = 0.01 } = {}) {
  const R = rng(seed), n = s => s * Math.sqrt(-2 * Math.log(R() + 1e-12)) * Math.cos(6.2832 * R());
  const M = mul(mul(Rz(mount[0]), Ry(mount[1])), Rx(mount[2])), dt = 1 / hz;
  let v0 = 0, h0 = 0, g0 = 0, T = 0; const seg = [];
  for (const s of script) { const g1 = s.grade ?? g0; seg.push({ ...s, T, v0, v1: s.v ?? v0, h0, g0, g1 }); T += s.dur; v0 = s.v ?? v0; h0 += s.turn || 0; g0 = g1; }
  const at = t => {
    const s = seg.findLast(s => s.T <= t) || seg[0], x = (t - s.T) / s.dur;
    // linear speed with soft ends, so hard launches stay hard
    const e = Math.min(0.12, 0.25 / s.dur), y = Math.max(0, Math.min(1, x));
    const ramp = y < e ? y*y/(2*e*(1-e)) : y > 1-e ? 1 - (1-y)**2/(2*e*(1-e)) : (y - e/2)/(1-e);
    let th = s.g0 + (s.g1 - s.g0) * ease(x);
    if (s.up) { const r = 0.55, u = t - s.T, up = ease(u / r) * ease((s.dur - u) / 0.45); th += s.up * up * (0.86 + 0.14 * Math.cos(u * 1.9 - 1.5)); }
    const tl = Math.min(0.3, 1 / s.dur);
    const hr = y < tl ? y*y/(2*tl*(1-tl)) : y > 1-tl ? 1 - (1-y)**2/(2*tl*(1-tl)) : (y - tl/2)/(1-tl);
    return { v: s.v0 + (s.v1 - s.v0) * ramp, th: th / 57.29578, psi: s.h0 + (s.turn || 0) * hr };
  };
  const pose = t => { const p = at(t), w = (at(t + .02).psi - at(t - .02).psi) / .04; return { ...p, w, B: mul(mul(Rz(p.psi), Ry(-p.th)), Rx(-Math.atan(p.v * w / 9.81))) }; };
  const b = [n(bias), n(bias), n(bias)]; let nextFix = 0; const out = [];
  for (let t = 0.05; t < T; t += dt) {
    const p = pose(t), q = pose(t + 0.004), e = 0.03, ac = (at(t + e).v - at(t - e).v) / (2 * e);
    const c = Math.cos(p.psi), s = Math.sin(p.psi), F = [ac*c - p.v*p.w*s, ac*s + p.v*p.w*c, 9.81];
    const D = mul(tr(p.B), q.B), W = [(D[2][1]-D[1][2])/.008, (D[0][2]-D[2][0])/.008, (D[1][0]-D[0][1])/.008];
    yield { kind: 'imu', t, a: app(tr(M), app(tr(p.B), F)).map(x => x + n(noise)), w: app(tr(M), W).map((x, i) => x + b[i] + n(0.03)), truth: p };
    if (t >= nextFix) { nextFix += 1; out.push({ kind: 'gps', t, at: t + 0.35, v: Math.max(0, p.v + n(0.12)), acc: 5 }); }
    while (out.length && out[0].at <= t) yield out.shift();
  }
}
const DEMO = [
  { dur: 5 }, { dur: 4, v: 11 }, { dur: 4 }, { dur: 4, v: 5 }, { dur: 5, turn: 1.6 }, { dur: 2, v: 9 },
  { dur: 6.5, up: 46, v: 13 }, { dur: 4 }, { dur: 2.6, up: -38, v: 3 }, { dur: 4, v: 0 }, { dur: 4 },
  { dur: 4.6, v: 30 }, { dur: 3 }, { dur: 6, v: 6 }, { dur: 2 },
  { dur: 17, up: 58, turn: 19.6, v: 5 }, { dur: 4, v: 12 }, { dur: 3 }, { dur: 9.4, up: 63, v: 15 }, { dur: 4 },
  { dur: 3.2, up: -47, v: 2.5 }, { dur: 3, v: 0 }, { dur: 3 },
];
globalThis.LoftSim = { ride, DEMO };
}
