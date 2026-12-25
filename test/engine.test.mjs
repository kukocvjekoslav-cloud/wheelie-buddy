import test from 'node:test'; import assert from 'node:assert/strict';
import '../engine.js'; import '../sim.js';
const { Engine, rideDay } = LoftEngine, { ride, DEMO } = LoftSim;
const WARM = [{ dur: 5 }, { dur: 4, v: 12 }, { dur: 4 }, { dur: 4, v: 6 }, { dur: 4 }];
function run(script, opt, flip) {
  const log = []; let dist = 0;
  const e = new Engine((k, d) => { if (k === 'dist') dist += d; if (k === 'trick' || k === 'launch') log.push(d); });
  for (const s of ride(script, opt)) s.kind === 'gps' ? e.gps(s) : e.imu(flip ? { ...s, a: s.a.map(x => -x) } : s);
  return { log, dist, e };
}
const near = (a, b, tol, m) => assert.ok(Math.abs(a - b) <= tol, `${m}: got ${a}, want ${b} ± ${tol}`);
const mounts = [[0,0,0],[0.5,-0.9,0.7],[2.8,0.4,-1.3],[-1.2,1.2,3]];

for (const [i, mount] of mounts.entries()) for (const flip of [false, true]) {
  const o = { mount, seed: i + 3 }, n = `mount ${i}${flip ? ' iPhone sign' : ''}`;
  test('wheelie, ' + n, () => {
    const { log } = run([...WARM, { dur: 8, up: 50 }, { dur: 5 }], o, flip);
    assert.equal(log.length, 1, JSON.stringify(log)); const k = log[0];
    assert.equal(k.type, 'wheelie'); near(k.time, 7.8, .3, 'time'); near(k.dist, 46.5, 3, 'dist'); near(k.angle, 50, 4, 'angle'); assert.equal(k.circles, 0);
    near(k.trace.length / 10, k.time, .2, 'trace length'); near(Math.max(...k.trace), k.angle, 1.5, 'trace peak');
  });
  test('stoppie, ' + n, () => {
    const { log } = run([...WARM, { dur: 3, v: 14 }, { dur: 3 }, { dur: 2.6, up: -40, v: 4 }, { dur: 5 }], o, flip);
    assert.equal(log.length, 1, JSON.stringify(log)); const k = log[0];
    assert.equal(k.type, 'stoppie'); near(k.time, 2.4, .3, 'time'); near(k.angle, 40, 5, 'angle'); near(k.dist, 22, 3, 'dist');
  });
  test('circles, ' + n, () => {
    const { log } = run([...WARM, { dur: 20, up: 55, turn: 3.3 * 2 * Math.PI }, { dur: 5 }], o, flip);
    assert.equal(log.length, 1, JSON.stringify(log)); assert.equal(log[0].circles, 3); near(log[0].angle, 55, 6, 'angle');
  });
  test('launch without a false wheelie, ' + n, () => {
    const { log } = run([...WARM, { dur: 4, v: 0 }, { dur: 4 }, { dur: 4, v: 30 }, { dur: 4 }], o, flip);
    assert.deepEqual(log.map(k => k.type), ['launch'], JSON.stringify(log)); near(log[0].t30, 1.9, .3, '0-30'); near(log[0].t60, 3.6, .3, '0-60');
  });
}
test('ordinary riding logs nothing', () => {
  const s = [...WARM, { dur: 10, v: 25 }, { dur: 5, v: 8 }, { dur: 4, turn: 1.57 }, { dur: 5, v: 20 }, { dur: 8, grade: 9 }, { dur: 15 }, { dur: 8, grade: -9 }, { dur: 15 }, { dur: 5, grade: 0 }, { dur: 3, v: 3 }, { dur: 5, turn: -3.1 }, { dur: 4, v: 15 }];
  for (let seed = 1; seed < 9; seed++) { const { log } = run(s, { seed, noise: 2 }); assert.deepEqual(log, []); }
});
test('distance ridden', () => { const { dist } = run([{ dur: 5 }, { dur: 5, v: 20 }, { dur: 300 }, { dur: 5, v: 0 }, { dur: 60 }]); near(dist, 6100, 40, 'metres'); });
test('picking up the phone is not a wheelie', () => {
  const { e, log } = run(WARM);
  const e2 = new Engine((k, d) => k === 'trick' && log.push(d), e.cal);
  for (const s of ride([{ dur: 6 }, { dur: 2, up: 60 }, { dur: 5 }])) s.kind === 'gps' ? e2.gps(s) : e2.imu(s);
  assert.deepEqual(log, []);
});
test('demo ride', () => { const { log } = run(DEMO); assert.deepEqual(log.map(k => k.type), ['wheelie','stoppie','launch','wheelie','wheelie','stoppie']); });
test('riding day turns over at 1 AM', () => {
  const d = (...a) => new Date(...a).getTime();
  assert.equal(rideDay(d(2026,5,2,0,59)), rideDay(d(2026,5,1,20))); assert.notEqual(rideDay(d(2026,5,2,1,0)), rideDay(d(2026,5,2,0,59)));
});
