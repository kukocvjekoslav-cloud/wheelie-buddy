{
const { Engine, rideDay } = LoftEngine, $ = id => document.getElementById(id);
const KEY = 'stunt-buddy',   // the app's first name; kept so earlier rides still load
  framed = self !== top;
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const blank = () => ({ metric: false, voice: false, life: 0, today: 0, day: rideDay(Date.now()), log: [], cal: null });
const real = { ...blank(), ...load() };
let S = real, engine = null, demo = null, live = false, speed = null, acc = null, last = null, lastAt = 0, split = null, filter = 'all', shown = 20, bad = '', moving = 0;

const save = () => { if (S !== real) return; try { localStorage.setItem(KEY, JSON.stringify(real)); return; } catch {}
  // Full: let go of the oldest replays, never the results.
  for (const k of real.log.slice(200)) delete k.trace;
  try { localStorage.setItem(KEY, JSON.stringify(real)); } catch { bad = 'Storage is full or blocked, so rides are not being saved.'; } };
const newDay = () => { const d = rideDay(Date.now()); if (S.day !== d) { S.day = d; S.today = 0; save(); draw(); } };

// ---- numbers
const U = () => S.metric ? { v: 3.6, vn: 'km/h', d: 1, dn: 'm', l: .001, ln: 'km' } : { v: 2.236936, vn: 'mph', d: 3.28084, dn: 'ft', l: 1 / 1609.344, ln: 'mi' };
const secs = s => s >= 60 ? `${Math.floor(Math.round(s * 10) / 600)}:${(Math.round(s * 10) % 600 / 10).toFixed(1).padStart(4, '0')}` : s.toFixed(1) + ' s';
const dist = m => Math.round(m * U().d).toLocaleString() + ' ' + U().dn;
const long = m => { const x = m * U().l; return (x < 100 ? x.toFixed(1) : Math.round(x).toLocaleString()) + ' ' + U().ln; };
const deg = a => Math.round(a) + '°';
const circ = n => n + (n === 1 ? ' circle' : ' circles');
const NAME = { wheelie: 'Wheelie', stoppie: 'Stoppie', launch: 'Launch' };
const facts = k => k.type === 'launch' ? [`0–30 mph ${k.t30.toFixed(1)} s`, k.t60 && `0–60 mph ${k.t60.toFixed(1)} s`].filter(Boolean)
  : [secs(k.time), dist(k.dist), deg(k.angle), k.circles && circ(k.circles)].filter(Boolean);

// ---- records and voice
const AIM = { wheelie: [['time', 'longest'], ['dist', 'farthest'], ['angle', 'highest'], ['circles', 'most circles']], stoppie: [['time', 'longest'], ['dist', 'farthest'], ['angle', 'highest']], launch: [['t30', 'best 0–30'], ['t60', 'best 0–60']] };
const better = (type, f, a, b) => type === 'launch' ? a < b : a > b;
const records = (k, before) => { const L = before.filter(x => x.type === k.type); if (!L.length) return [];
  return AIM[k.type].filter(([f]) => k[f] && L.every(x => !x[f] || better(k.type, f, k[f], x[f]))).map(x => x[1]); };
function say(text) {
  if (!S.voice || !self.speechSynthesis) return;
  speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); u.lang = 'en-US'; u.rate = 1.05; speechSynthesis.speak(u);
}
const spoken = k => (k.type === 'launch' ? (k.t60 ? `Zero to sixty, ${k.t60.toFixed(1)} seconds` : `Zero to thirty, ${k.t30.toFixed(1)} seconds`)
  : `${NAME[k.type]}. ${k.time.toFixed(1)} seconds, ${Math.round(k.angle)} degrees` + (k.circles ? `, ${circ(k.circles)}` : '')) + (k.rec.length ? '. New record.' : '.');

// ---- engine wiring
function hook(store, quiet) {
  return (kind, d) => {
    if (kind === 'dist') { if (store === real) newDay(); store.life += d; store.today += d; }
    else if (kind === 'trick' || kind === 'launch') {
      const k = { ...d, t: Math.round(d.t * 1000), id: Math.random().toString(36).slice(2) }; k.rec = records(k, store.log);
      store.log.unshift(k); if (store.log.length > 5000) store.log.pop();
      if (!quiet) { last = k; lastAt = performance.now(); split = null; save(); draw(); say(spoken(k)); }
    }
    else if (kind === 'split') { if (!quiet) { split = d.t30; lastAt = performance.now(); } }
    else if (kind === 'ready' || kind === 'mount') { store.cal = d; if (!quiet) save(); }
  };
}

// ---- real sensors
const now = () => (performance.timeOrigin + performance.now()) / 1000;
let motionAt = 0, watch = null, lock = null, prev = null;
function onMotion(e) {
  const a = e.accelerationIncludingGravity, w = e.rotationRate;
  if (!a || a.x == null || !w || w.alpha == null) return;
  motionAt = performance.now();
  const r = Math.PI / 180;                       // browsers name rotation by axis: beta = x, gamma = y, alpha = z
  engine?.imu({ t: (performance.timeOrigin + e.timeStamp) / 1000, a: [a.x, a.y, a.z], w: [w.beta * r, w.gamma * r, w.alpha * r] });
}
function onFix(p) {
  const c = p.coords; let t = p.timestamp / 1000; if (Math.abs(t - now()) > 3) t = now();
  let v = c.speed;
  if (v == null || !(v >= 0)) {                  // some phones leave speed out
    if (prev && t > prev.t) { const q = Math.PI / 180, x = (c.longitude - prev.lon) * q * Math.cos(c.latitude * q), y = (c.latitude - prev.lat) * q, m = Math.hypot(x, y) * 6371000; v = m < Math.max(2, c.accuracy / 4) ? 0 : m / (t - prev.t); }
    else v = 0;
  }
  prev = { t, lat: c.latitude, lon: c.longitude };
  acc = c.accuracy; bad = ''; if (acc <= 40) speed = v; engine?.gps({ t, v, acc });
}
async function awake() { try { if (live && !document.hidden) lock = await navigator.wakeLock?.request('screen'); } catch {} }
async function start(fromTap) {
  if (live) return;
  bad = '';
  if (!isSecureContext) { bad = 'Sensors only work over https. Open the app from a secure address.'; return; }
  const M = self.DeviceMotionEvent;
  if (!M || !navigator.geolocation) { bad = 'This device has no motion sensor or GPS a web page can use. Open Loft on your phone.'; return; }
  if (M.requestPermission) {
    try { if (await M.requestPermission() !== 'granted') { bad = 'Motion access is off. Allow it for this site in your browser settings, then reload.'; return; } }
    catch { if (fromTap) bad = 'Motion access was refused. Reload and try again.'; return; }
  }
  if (S.voice || real.voice) { S = real; say('Voice on'); }
  navigator.storage?.persist?.().catch(() => {});
  stopDemo(); S = real; newDay(); live = true; last = null; motionAt = 0;
  engine = new Engine(hook(real), real.cal);
  addEventListener('devicemotion', onMotion);
  watch = navigator.geolocation.watchPosition(onFix, e => { if (e.code === 1) bad = 'Location access is off. Allow it for this site in your browser settings, then reload.'; }, { enableHighAccuracy: true, maximumAge: 0 });
  setTimeout(() => { if (!motionAt) bad = 'No motion readings are arriving. Open Loft on a phone.'; }, 3000);
  awake(); draw();
}

// ---- demo ride: simulated readings, same engine
function startDemo() {
  const D = { ...blank(), metric: S.metric, voice: S.voice, life: 1843 * 1609.344, today: 21.6 * 1609.344 };
  const e0 = new Engine(hook(D, true)), T = Date.now() / 1000 - 1500;
  for (const s of LoftSim.ride(LoftSim.DEMO, { seed: 7 })) { const x = { ...s, t: s.t + T }; s.kind === 'gps' ? e0.gps(x) : e0.imu(x); }
  S = D; last = null; bad = ''; split = null;
  engine = new Engine(hook(D));
  demo = { it: LoftSim.ride(LoftSim.DEMO, { seed: 11 }), t: 0, T: Date.now() / 1000 - 24, at: performance.now() };
  feed(24); draw();
}
function feed(until) {
  while (demo.t < until) {
    const { value: s, done } = demo.it.next(); if (done) { startDemo(); return; }
    const x = { ...s, t: s.t + demo.T };
    if (s.kind === 'gps') { engine.gps(x); speed = s.v; acc = 5; } else { engine.imu(x); demo.t = s.t; }
  }
}
function stopDemo() { demo = null; engine = null; speed = null; acc = null; S = real; }

// ---- drawing
function put(el, s) { if (el.textContent !== s) el.textContent = s; }
function show(label, big, sub) { put($('label'), label); put($('big').children[0], big); $('big').classList.toggle('long', big.length > 3); put($('sub'), sub); }
const calm = matchMedia('(prefers-reduced-motion: reduce)');
function frame() {
  requestAnimationFrame(frame); step();
  if (!$('replay').hidden) return demo && (demo.at = performance.now());
  if (demo) { const n = performance.now(), dt = Math.min(0.1, (n - demo.at) / 1000); demo.at = n; feed(demo.t + dt); }
  const u = U(), k = engine?.live, v = speed == null ? '–' : String(Math.round(speed * u.v)), hot = performance.now() - lastAt < 6000;
  $('stage').classList.toggle('up', !!k);
  const pace = v + ' ' + u.vn;
  if (k) show(NAME[k.type], deg(k.angle), [secs(k.time), dist(k.dist), k.circles && circ(k.circles)].filter(Boolean).join('   '));
  else if (split && hot) show('0 to 30 mph', split.toFixed(1) + ' s', pace);
  else if (last && hot) last.type === 'launch'
    ? show(last.t60 ? '0 to 60 mph' : '0 to 30 mph', (last.t60 || last.t30).toFixed(1) + ' s', last.t60 ? `0 to 30 mph in ${last.t30.toFixed(1)} s` : pace)
    : show(NAME[last.type] + ', highest angle', deg(last.angle), facts(last).filter(x => x !== deg(last.angle)).join('   '));
  else { const ang = engine?.calibrated ? Math.abs(engine.pitch) : engine?.tilt; show('Angle', ang == null ? '–' : deg(ang < 3 ? 0 : ang), pace); }
  put($('sp'), v); put($('spu'), u.vn);
  put($('rec'), !k && last && hot && last.rec.length ? 'New record: ' + last.rec.join(', ') : '');
  put($('status'), bad || (demo ? 'Demo ride with simulated sensors' : !live ? 'Sensors are off' : acc == null ? 'Finding GPS' : acc > 40 ? 'Weak GPS signal' : !engine.calibrated ? 'Pull away and brake once in a straight line to set forward' : 'Watching'));
  if (performance.now() - moving > 1000) { moving = performance.now(); put($('today'), long(S.today)); put($('life'), long(S.life)); put($('count'), String(S.log.filter(k => rideDay(k.t) === rideDay(Date.now())).length)); if (live) newDay(); }
}
function draw() {
  const L = S.log, of = t => L.filter(k => k.type === t), w = of('wheelie'), s = of('stoppie'), l = of('launch');
  const cell = (list, type, f, fmt) => { const k = list.filter(x => x[f]).reduce((b, x) => !b || better(type, f, x[f], b[f]) ? x : b, null); return !k ? '–' : k.trace ? `<button type="button" data-open="${k.id}">${fmt(k[f])}</button>` : fmt(k[f]); };
  const block = (name, list, rows) => `<div><h2>${name}<small>${list.length} logged</small></h2><dl>${rows.map(([a, f, fmt]) => `<div><dt>${a}</dt><dd>${cell(list, list[0]?.type, f, fmt)}</dd></div>`).join('')}</dl></div>`;
  const three = [['Longest time', 'time', secs], ['Farthest', 'dist', dist], ['Highest angle', 'angle', deg]], s1 = x => x.toFixed(1) + ' s';
  $('bests').innerHTML = block('Best wheelies', w, [...three, ['Most circles', 'circles', String]]) + block('Best stoppies', s, three) + block('Best launches', l, [['0 to 30 mph', 't30', s1], ['0 to 60 mph', 't60', s1]]);
  $('filter').innerHTML = [['all', 'All'], ['wheelie', 'Wheelies'], ['stoppie', 'Stoppies'], ['launch', 'Launches']].map(([k, n]) => `<button type="button" data-f="${k}" aria-pressed="${k === filter}">${n}</button>`).join('');
  const rows = filter === 'all' ? L : of(filter), today = rideDay(Date.now());
  let day = '';
  $('list').innerHTML = rows.slice(0, shown).map(k => {
    const d = new Date(k.t), key = rideDay(k.t); let head = '';
    if (key !== day) { day = key; const same = rows.filter(x => rideDay(x.t) === key).length, r = new Date(k.t - (d.getHours() < 1 ? 36e5 : 0));
      head = `<li class="day">${key === today ? 'Today' : r.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' })}<span>${same} logged</span></li>`; }
    return head + `<li><button type="button" class="open" ${k.trace ? `data-open="${k.id}"` : 'disabled'}><span class="k">${NAME[k.type]}<small>${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</small></span><span class="n">${facts(k).map(x => `<span>${x}</span>`).join('')}${k.rec?.length ? '<em>Record</em>' : ''}</span></button><button type="button" data-del="${k.id}" aria-label="Delete this ${k.type}">×</button></li>`; }).join('')
    || `<li class="none">${filter === 'all' ? 'Nothing yet. Your first wheelie, stoppie or launch shows up here by itself.' : 'None logged yet.'}</li>`;
  $('more').hidden = rows.length <= shown; $('csv').hidden = framed || !L.length;
  put($('units'), S.metric ? 'km/h' : 'mph'); put($('voice'), S.voice ? 'Voice on' : 'Voice off'); $('voice').setAttribute('aria-pressed', S.voice); $('voice').hidden = !self.speechSynthesis; $('go').hidden = live || framed; put($('demo'), demo ? 'Stop the demo' : 'Watch a demo ride');
  moving = -1e9;
}

// ---- replay
let rep = null, back = null;
const angleAt = t => { const T = rep.k.trace, x = Math.min(T.length - 1, t * 10), i = Math.floor(x); return T[i] + ((T[i + 1] ?? 0) - T[i]) * (x - i); };
function openReplay(id, from) {
  const k = S.log.find(x => x.id === id); if (!k?.trace) return;
  rep = { k, t: 0, on: !calm.matches, at: performance.now() }; back = from;
  if (calm.matches) rep.t = k.trace.indexOf(Math.max(...k.trace)) / 10;
  put($('rt'), NAME[k.type]); put($('rd'), new Date(k.t).toLocaleString([], { weekday: 'long', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }));
  $('rf').innerHTML = [['Time', secs(k.time)], ['Distance', dist(k.dist)], ['Highest angle', deg(k.angle)], ['Average speed', Math.round(k.dist / k.time * U().v) + ' ' + U().vn], k.type === 'wheelie' && ['Circles', k.circles]].filter(Boolean).map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('');
  $('scrub').max = k.time.toFixed(2); $('replay').hidden = false; document.body.style.overflow = 'hidden'; plot(); pose(); $('rx').focus();
}
function closeReplay() { $('replay').hidden = true; document.body.style.overflow = ''; rep = null; $('list').querySelector(`[data-open="${back}"]`)?.focus(); }
function plot() {
  if (!rep) return;
  const W = $('chart').clientWidth, H = 150, T = rep.k.trace, D = rep.k.time, top = Math.max(30, Math.ceil(Math.max(...T) / 30) * 30), X = t => 34 + t / D * (W - 44), Y = a => 122 - a / top * 108;
  const pts = T.map((a, i) => [Math.min(D, i / 10), a]).concat([[D, T.at(-1)]]).map(([t, a]) => `${X(t).toFixed(1)} ${Y(a).toFixed(1)}`);
  const gap = [1, 2, 5, 10, 20, 30, 60, 120].find(g => D / g <= Math.max(3, W / 90)) || 300, ticks = []; for (let t = 0; t <= D; t += gap) ticks.push(t);
  rep.X = X; rep.Y = Y; rep.W = W;
  $('chart').setAttribute('viewBox', `0 0 ${W} ${H}`);
  $('chart').innerHTML = Array.from({ length: top / 30 + 1 }, (_, i) => `<path d="M34 ${Y(i * 30)}H${W - 10}" stroke="#fff" opacity=".35"/><text x="0" y="${Y(i * 30) + 5}" fill="#fff">${i * 30}°</text>`).join('')
    + ticks.map(t => `<text x="${X(t)}" y="144" fill="#fff" text-anchor="middle">${t}s</text>`).join('')
    + `<path d="M${X(0)} ${Y(0)}L${pts.join('L')}L${X(D)} ${Y(0)}Z" fill="#fff" opacity=".18"/><path d="M${pts.join('L')}" fill="none" stroke="#fff" stroke-width="3" stroke-linejoin="round"/><path id="cur" stroke="#ffd21f" stroke-width="2"/><circle id="dot" r="7" fill="#ffd21f"/>`;
}
function pose() {
  const a = angleAt(rep.t);
  put($('na'), deg(a)); put($('nt'), `at ${rep.t.toFixed(1)} s`); put($('play'), rep.on ? 'Pause' : 'Play'); $('scrub').value = rep.t;
  const x = rep.X(rep.t); $('cur').setAttribute('d', `M${x} 10V122`); $('dot').setAttribute('cx', x); $('dot').setAttribute('cy', rep.Y(a));
}
function step() {
  if (!rep) return; const n = performance.now(), dt = Math.min(0.1, (n - rep.at) / 1000); rep.at = n; if (!rep.on) return;
  rep.t += dt; if (rep.t >= rep.k.time) { rep.t = rep.k.time; rep.on = false; } pose();
}
$('play').onclick = () => { if (!rep.on && rep.t >= rep.k.time) rep.t = 0; rep.on = !rep.on; pose(); };
$('scrub').oninput = e => { rep.on = false; rep.t = +e.target.value; pose(); };
$('chart').onpointerdown = $('chart').onpointermove = e => { if (!rep || (e.type === 'pointermove' && !e.buttons)) return; const f = (e.clientX - $('chart').getBoundingClientRect().left - 34) / (rep.W - 44); rep.on = false; rep.t = Math.max(0, Math.min(1, f)) * rep.k.time; pose(); };
$('rx').onclick = closeReplay;
const chartRO = new ResizeObserver(() => { if (rep) { plot(); pose(); } }); chartRO.observe($('chart'));
$('bests').onclick = e => { const id = e.target.dataset.open; if (id) openReplay(id, id); };

// ---- controls
let undo = null, toastT;
$('start').onclick = () => start(true);
$('demo').onclick = () => { if (demo) { stopDemo(); last = null; draw(); } else startDemo(); };
$('units').onclick = () => { S.metric = real.metric = !S.metric; try { localStorage.setItem(KEY, JSON.stringify(real)); } catch {} draw(); };
$('voice').onclick = () => { S.voice = real.voice = !S.voice; try { localStorage.setItem(KEY, JSON.stringify(real)); } catch {} draw(); if (S.voice) say('Voice on'); else self.speechSynthesis?.cancel(); };
$('units').setAttribute('aria-label', 'Units: switch between mph and km/h');
$('dash').onclick = () => { $('speedo').hidden = false; $('close').focus(); };
$('close').onclick = () => { $('speedo').hidden = true; $('dash').focus(); };
addEventListener('keydown', e => { if (e.key === 'Escape' && rep) closeReplay(); else if (e.key === 'Escape' && !$('speedo').hidden) $('close').click(); });
$('filter').onclick = e => { const f = e.target.dataset.f; if (f) { filter = f; shown = 20; draw(); } };
$('more').onclick = () => { shown += 50; draw(); };
$('list').onclick = e => { const go = e.target.closest('[data-open]'); if (go) return openReplay(go.dataset.open, go.dataset.open); const id = e.target.dataset.del; if (!id) return; const store = S, i = store.log.findIndex(k => k.id === id), [k] = store.log.splice(i, 1); undo = () => { store.log.splice(i, 0, k); }; save(); draw();
  $('toast').children[0].textContent = NAME[k.type] + ' deleted'; $('toast').hidden = false; clearTimeout(toastT); toastT = setTimeout(() => $('toast').hidden = true, 6000); };
$('toast').children[1].onclick = () => { undo?.(); undo = null; $('toast').hidden = true; save(); draw(); };
$('csv').onclick = () => {
  const rows = [['date', 'type', 'seconds', 'metres', 'degrees', 'circles', '0-30 mph s', '0-60 mph s'], ...S.log.map(k => [new Date(k.t).toISOString(), k.type, k.time?.toFixed(1), k.dist?.toFixed(1), k.angle?.toFixed(0), k.circles, k.t30?.toFixed(2), k.t60?.toFixed(2)])];
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([rows.map(r => r.map(x => x ?? '').join()).join('\n')], { type: 'text/csv' })); a.download = 'loft.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};
addEventListener('visibilitychange', () => { if (document.hidden) save(); else awake(); });
addEventListener('pagehide', save); setInterval(() => live && save(), 10000);

draw(); requestAnimationFrame(frame);
if (framed) startDemo();
else {
  if ('serviceWorker' in navigator && isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => {});
  // After the first yes, Android starts by itself. iPhone needs one tap each time the app opens.
  // There the untapped request is refused and the button stays.
  navigator.permissions?.query({ name: 'geolocation' }).then(p => { if (p.state === 'granted' && real.cal) start(false); }).catch(() => {});
}
}
