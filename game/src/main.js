// Stillwater Pond — a day of fishing.
// One quiet pond, one dock, one rod. Cast with the mouse, wait for the
// bobber to dip, strike, then play the fish: hold to reel, ease off when
// the tension needle climbs into the red. Every catch goes in the log;
// sell the day's catch at the shop and spend the coins on a better rod,
// brighter lures and sweeter bait before the sun goes down.
//
// States: title -> aim -> cast(flying) -> wait -> bite -> fight -> caught
//         shop / log overlays, day-end summary, restart.
// Shot mode (?shot=start|play|end&seed=N) stages a deterministic scene
// for screenshots; normal play needs no query string.

const cv = document.getElementById('game');
const ctx = cv.getContext('2d');
const W = cv.width, H = cv.height;
const WATER_Y = 392;               // surface line
const DOCK_X = 150, DOCK_Y = WATER_Y - 26;
const ROD_TIP = { x: DOCK_X + 92, y: DOCK_Y - 118 };

const params = new URLSearchParams(location.search);
const SHOT = params.get('shot');
let seed = Number(params.get('seed') || 7) >>> 0;
function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
function rr(a, b) { return a + rnd() * (b - a); }
function pick(arr) { return arr[Math.floor(rnd() * arr.length) % arr.length]; }

// ---------------------------------------------------------------- species
// name, rarity weight, kg range, coins per kg, body colour, fin colour, fight
const SPECIES = [
  { name: 'Pond Perch',    w: 34, kg: [0.2, 0.9],  price: 14, body: '#7fae5a', fin: '#e08a3c', fight: 0.55 },
  { name: 'Silver Dace',   w: 26, kg: [0.1, 0.5],  price: 18, body: '#b9c9cf', fin: '#7d97a3', fight: 0.45 },
  { name: 'Mud Catfish',   w: 16, kg: [0.8, 3.4],  price: 12, body: '#6b6257', fin: '#4c463e', fight: 0.8 },
  { name: 'Golden Koi',    w: 9,  kg: [0.6, 2.2],  price: 46, body: '#e8a33d', fin: '#c96f2e', fight: 0.7 },
  { name: 'Glass Eel',     w: 7,  kg: [0.3, 1.1],  price: 38, body: '#9fd8d2', fin: '#5fa8a0', fight: 0.9 },
  { name: 'Old Pike',      w: 5,  kg: [2.0, 6.5],  price: 30, body: '#4e7d5b', fin: '#33543d', fight: 1.15 },
  { name: 'Moon Carp',     w: 2.4, kg: [3.0, 9.0], price: 64, body: '#d8d3c3', fin: '#a8a28c', fight: 1.0 },
  { name: 'The Lanternfish', w: 0.6, kg: [1.0, 1.6], price: 220, body: '#f2d06b', fin: '#e08a3c', fight: 1.3 },
];
function rollSpecies(luck) {
  let total = 0; const weights = SPECIES.map((s, i) => {
    const w = s.w * (1 + luck * i * 0.16); total += w; return w;
  });
  let r = rnd() * total;
  for (let i = 0; i < SPECIES.length; i++) { r -= weights[i]; if (r <= 0) return SPECIES[i]; }
  return SPECIES[0];
}

// ------------------------------------------------------------------- shop
const UPGRADES = [
  { id: 'rod',  name: 'Willow Rod',    desc: 'Reels 35% faster, line holds more', cost: 60,  max: 3 },
  { id: 'lure', name: 'Bright Lure',   desc: 'Fish notice the bobber sooner',     cost: 45,  max: 3 },
  { id: 'bait', name: 'Sweet Bait',    desc: 'Rarer fish come to look',           cost: 55,  max: 3 },
];

// ------------------------------------------------------------------ state
const DAY_SECONDS = 240;
let S;
function newDay() {
  S = {
    mode: 'title', t: 0, dayLeft: DAY_SECONDS, coins: 0,
    aim: { x: 640, y: WATER_Y }, charging: false, power: 0,
    bobber: null, fish: [], hooked: null, tension: 0, lineOut: 0,
    log: [], caught: 0, escaped: 0, sold: false,
    up: { rod: 0, lure: 0, bait: 0 }, msg: '', msgT: 0,
    ripples: [], particles: [], overlay: null, banner: null,
  };
  for (let i = 0; i < 9; i++) spawnFish(true);
}
function spawnFish(anywhere) {
  const sp = rollSpecies(S ? S.up.bait : 0);
  S.fish.push({
    sp, x: anywhere ? rr(300, W - 60) : (rnd() < 0.5 ? 260 : W - 40),
    y: rr(WATER_Y + 46, H - 56), vx: rr(14, 34) * (rnd() < 0.5 ? -1 : 1),
    ph: rr(0, 6.28), size: rr(0.7, 1.25), curious: 0,
  });
}
function say(text, secs = 2.6) { S.msg = text; S.msgT = secs; }

// ------------------------------------------------------------------ audio
let AC = null;
function tone(freq, dur, type = 'sine', gain = 0.05, slide = 0) {
  try {
    AC = AC || new (window.AudioContext || window.webkitAudioContext)();
    const o = AC.createOscillator(), g = AC.createGain();
    o.type = type; o.frequency.value = freq;
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), AC.currentTime + dur);
    g.gain.setValueAtTime(gain, AC.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, AC.currentTime + dur);
    o.connect(g).connect(AC.destination); o.start(); o.stop(AC.currentTime + dur);
  } catch (e) { /* sound is decoration */ }
}
const sfx = {
  cast: () => tone(620, 0.22, 'sine', 0.03, -380),
  plop: () => tone(210, 0.16, 'sine', 0.06, -120),
  bite: () => { tone(880, 0.09, 'triangle', 0.06); setTimeout(() => tone(1174, 0.12, 'triangle', 0.06), 90); },
  splash: () => tone(320, 0.3, 'sawtooth', 0.025, -200),
  caught: () => [523, 659, 784].forEach((f, i) => setTimeout(() => tone(f, 0.18, 'triangle', 0.05), i * 110)),
  snap: () => tone(1400, 0.08, 'square', 0.04, -900),
  coin: () => { tone(988, 0.08, 'square', 0.03); setTimeout(() => tone(1319, 0.16, 'square', 0.03), 70); },
};

// ------------------------------------------------------------------ input
let mouse = { x: 640, y: WATER_Y, down: false };
function toGame(e) {
  const r = cv.getBoundingClientRect();
  return { x: (e.clientX - r.left) * W / r.width, y: (e.clientY - r.top) * H / r.height };
}
cv.addEventListener('mousemove', e => { const p = toGame(e); mouse.x = p.x; mouse.y = p.y; });
cv.addEventListener('mousedown', e => { const p = toGame(e); mouse.x = p.x; mouse.y = p.y; mouse.down = true; press(); });
window.addEventListener('mouseup', () => { if (mouse.down) release(); mouse.down = false; });
window.addEventListener('keydown', e => {
  if (e.code === 'Space') { e.preventDefault(); if (!mouse.down) { mouse.down = true; press(); } }
  if (e.key === 's' || e.key === 'S') toggleOverlay('shop');
  if (e.key === 'l' || e.key === 'L') toggleOverlay('log');
  if (e.key === 'Escape') S.overlay = null;
  if ((e.key === 'r' || e.key === 'R') && S.mode === 'end') { newDay(); S.mode = 'aim'; }
});
window.addEventListener('keyup', e => {
  if (e.code === 'Space' && mouse.down) { mouse.down = false; release(); }
});
function toggleOverlay(name) {
  if (S.mode === 'title' || S.mode === 'end') return;
  S.overlay = S.overlay === name ? null : name;
}

function press() {
  if (S.overlay) { overlayClick(mouse.x, mouse.y); return; }
  if (S.mode === 'title') { S.mode = 'aim'; say('Hold to charge the cast, release to throw.'); return; }
  if (S.mode === 'end') return;
  if (S.mode === 'aim') { S.charging = true; S.power = 0; }
  else if (S.mode === 'bite') strike();
  else if (S.mode === 'wait') {  // reel the bobber back in and cast again
    S.bobber = null; S.mode = 'aim'; say('Reeled in. Cast somewhere fishier.');
  }
}
function release() {
  if (S.mode === 'aim' && S.charging) { S.charging = false; cast(); }
}

function cast() {
  const tx = clamp(S.aim.x, 320, W - 40);
  const dist = 0.35 + 0.65 * S.power;
  const lx = ROD_TIP.x + (tx - ROD_TIP.x) * dist;
  S.bobber = { x: ROD_TIP.x, y: ROD_TIP.y, tx: lx, t: 0, landed: false, dip: 0, nibble: 0 };
  S.mode = 'flying'; sfx.cast();
}
function strike() {
  const f = S.hooked;
  if (!f) { S.mode = 'wait'; return; }
  f.kg = rr(f.sp.kg[0], f.sp.kg[1]);
  f.stamina = 26 + f.kg * 9 * f.sp.fight;
  f.maxStamina = f.stamina;
  S.lineOut = Math.max(120, f.x - ROD_TIP.x);
  S.tension = 0.35; S.mode = 'fight'; sfx.splash();
  say('Hooked! Hold to reel — ease off in the red.', 2.2);
}
function landFish() {
  const f = S.hooked;
  const value = Math.round(f.kg * f.sp.price);
  S.log.push({ name: f.sp.name, kg: f.kg, value, body: f.sp.body, fin: f.sp.fin });
  S.caught++; S.banner = { fish: f, value, t: 0 };
  S.hooked = null; S.bobber = null; S.mode = 'caught'; sfx.caught();
  burst(DOCK_X + 130, WATER_Y - 40, '#cfe8f2', 26);
}
function loseFish(why) {
  S.escaped++; S.hooked = null; S.bobber = null; S.mode = 'aim'; sfx.snap();
  say(why, 2.6);
}
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function burst(x, y, colour, n) {
  for (let i = 0; i < n; i++) S.particles.push({
    x, y, vx: rr(-90, 90), vy: rr(-170, -30), life: rr(0.4, 0.9), colour, r: rr(1.5, 3.5),
  });
}

// ----------------------------------------------------------------- update
function update(dt) {
  S.t += dt;
  if (S.msgT > 0) S.msgT -= dt;
  for (const p of S.particles) { p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 420 * dt; p.life -= dt; }
  S.particles = S.particles.filter(p => p.life > 0);
  for (const r of S.ripples) { r.r += 26 * dt; r.a -= dt * 0.5; }
  S.ripples = S.ripples.filter(r => r.a > 0);
  if (rnd() < dt * 0.7) S.ripples.push({ x: rr(300, W - 40), y: WATER_Y + rr(6, 130), r: rr(3, 8), a: 0.35 });

  // free-swimming fish
  for (const f of S.fish) {
    if (f === S.hooked) continue;
    f.ph += dt * 3;
    let tx = null;
    if ((S.mode === 'wait' || S.mode === 'bite') && S.bobber && S.bobber.landed) {
      const d = Math.hypot(f.x - S.bobber.x, f.y - (WATER_Y + 30));
      const notice = 210 + S.up.lure * 70;
      if (d < notice) tx = S.bobber.x;
    }
    if (tx !== null) {
      f.vx += clamp((tx - f.x) * 0.6, -46, 46) * dt;
      f.y += clamp((WATER_Y + 34 - f.y) * 0.8, -30, 30) * dt;
    } else {
      f.y += Math.sin(f.ph) * 6 * dt;
    }
    f.vx = clamp(f.vx, -58, 58);
    f.x += f.vx * dt;
    if (f.x < 280) f.vx = Math.abs(f.vx);
    if (f.x > W - 36) f.vx = -Math.abs(f.vx);
    f.y = clamp(f.y, WATER_Y + 30, H - 44);
  }
  while (S.fish.length < 9) spawnFish(false);

  if (S.overlay || S.mode === 'title') return;
  if (S.mode !== 'end') {
    S.dayLeft -= dt;
    if (S.dayLeft <= 0) { endDay(); return; }
  }

  if (S.mode === 'aim') {
    S.aim.x = clamp(mouse.x, 320, W - 40);
    if (S.charging) S.power = clamp(S.power + dt * 0.85, 0, 1);
  } else if (S.mode === 'flying' && S.bobber) {
    const b = S.bobber; b.t += dt * 1.5;
    b.x = ROD_TIP.x + (b.tx - ROD_TIP.x) * Math.min(1, b.t);
    b.y = ROD_TIP.y + (WATER_Y - ROD_TIP.y) * Math.min(1, b.t) - Math.sin(Math.min(1, b.t) * Math.PI) * 130;
    if (b.t >= 1) {
      b.landed = true; b.y = WATER_Y; S.mode = 'wait'; sfx.plop();
      S.ripples.push({ x: b.x, y: WATER_Y + 4, r: 6, a: 0.8 });
      say('Wait for the dip…', 1.8);
    }
  } else if (S.mode === 'wait' && S.bobber) {
    const b = S.bobber;
    b.dip = Math.sin(S.t * 2.2) * 2;
    // nearest curious fish decides the bite
    let near = null, nd = 1e9;
    for (const f of S.fish) {
      const d = Math.hypot(f.x - b.x, f.y - (WATER_Y + 30));
      if (d < nd) { nd = d; near = f; }
    }
    if (near && nd < 46) {
      near.curious += dt * (0.55 + S.up.lure * 0.22);
      b.nibble = Math.max(0, Math.sin(S.t * 9)) * near.curious * 3;
      if (!near.biteAt) near.biteAt = rr(0.9, 1.6);
      if (near.curious > near.biteAt) {
        S.hooked = near; S.mode = 'bite'; S.biteT = 0.85; sfx.bite();
        say('STRIKE!', 0.9);
      }
    } else if (near) near.curious = Math.max(0, near.curious - dt * 0.4);
  } else if (S.mode === 'bite') {
    S.biteT -= dt;
    if (S.bobber) S.bobber.dip = 13;
    if (S.biteT <= 0) {
      if (S.hooked) { S.hooked.curious = 0; S.hooked.biteAt = 0; S.hooked.vx = rr(40, 70) * (rnd() < 0.5 ? -1 : 1); }
      S.hooked = null; S.mode = 'wait'; say('Too slow — it spat the hook.', 2.2);
    }
  } else if (S.mode === 'fight' && S.hooked) {
    const f = S.hooked;
    const surge = Math.max(0, Math.sin(S.t * 1.7 + f.ph)) ** 2;   // fish runs in pulses
    const reelPower = 46 * (1 + S.up.rod * 0.35);
    if (mouse.down) {
      S.lineOut -= reelPower * dt;
      S.tension += dt * (0.55 + surge * 0.85 * f.sp.fight);
      f.stamina -= dt * 7.5;
    } else {
      S.lineOut += dt * (10 + surge * 34 * f.sp.fight);
      S.tension -= dt * 0.85;
      f.stamina -= dt * 1.6;
    }
    S.tension = clamp(S.tension, 0, 1.25);
    f.x = ROD_TIP.x + S.lineOut;
    f.y = WATER_Y + 34 + Math.sin(S.t * 6) * 8 + surge * 26;
    if (rnd() < dt * 6) burst(f.x, WATER_Y + 4, '#dff2fa', 3);
    const holdLimit = 1 + S.up.rod * 0.08;
    if (S.tension >= holdLimit) { removeFish(f); loseFish('The line snapped! Ease off when it screams.'); }
    else if (f.stamina <= 0 || S.lineOut <= 118) { removeFish(f); landFish(); }
    else if (S.lineOut > W - ROD_TIP.x - 20) { removeFish(f); loseFish('It ran to the reeds and was gone.'); }
  } else if (S.mode === 'caught' && S.banner) {
    S.banner.t += dt;
    if (S.banner.t > 2.4) { S.banner = null; S.mode = 'aim'; }
  }
}
function removeFish(f) { S.fish = S.fish.filter(x => x !== f); }
function endDay() {
  S.mode = 'end'; S.overlay = null; S.bobber = null; S.hooked = null;
  const total = S.log.reduce((a, e) => a + e.value, 0);
  if (!S.sold) { S.coins += total; S.sold = true; if (total > 0) sfx.coin(); }
}

// ---------------------------------------------------------------- overlay
function overlayClick(x, y) {
  if (S.overlay !== 'shop') { S.overlay = null; return; }
  UPGRADES.forEach((u, i) => {
    const bx = W / 2 - 250, by = 196 + i * 92;
    if (x > bx && x < bx + 500 && y > by && y < by + 76) buy(u);
  });
  // sell button
  if (x > W / 2 - 250 && x < W / 2 + 250 && y > 478 && y < 528) sellCatch();
}
function sellCatch() {
  const total = S.log.reduce((a, e) => a + e.value, 0);
  if (total <= 0) { say('Nothing in the creel to sell yet.'); return; }
  S.coins += total; S.log = []; sfx.coin();
  say('Sold the catch for ' + total + ' coins.');
}
function buy(u) {
  const lvl = S.up[u.id];
  if (lvl >= u.max) { say(u.name + ' is already the finest there is.'); return; }
  const cost = u.cost * (lvl + 1);
  if (S.coins < cost) { say('Need ' + cost + ' coins — sell some fish first (button below).'); return; }
  S.coins -= cost; S.up[u.id]++; sfx.coin();
  say(u.name + ' level ' + S.up[u.id] + ' — ' + u.desc + '.');
}

// ------------------------------------------------------------------- draw
function skyColours() {
  const p = 1 - clamp(S.dayLeft / DAY_SECONDS, 0, 1);   // 0 dawn -> 1 dusk
  const lerp = (a, b) => a.map((v, i) => Math.round(v + (b[i] - v) * p));
  const top = lerp([86, 140, 180], [44, 52, 96]);
  const mid = lerp([168, 205, 224], [232, 150, 96]);
  const low = lerp([240, 226, 190], [250, 186, 120]);
  return { top, mid, low, p };
}
const rgb = c => 'rgb(' + c[0] + ',' + c[1] + ',' + c[2] + ')';

function drawScene() {
  const { top, mid, low, p } = skyColours();
  const g = ctx.createLinearGradient(0, 0, 0, WATER_Y);
  g.addColorStop(0, rgb(top)); g.addColorStop(0.62, rgb(mid)); g.addColorStop(1, rgb(low));
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, WATER_Y);
  // sun travelling down
  const sx = 180 + p * 700, sy = 86 + p * 240;
  const sg = ctx.createRadialGradient(sx, sy, 4, sx, sy, 90);
  sg.addColorStop(0, 'rgba(255,244,200,0.95)'); sg.addColorStop(0.25, 'rgba(255,220,150,0.55)');
  sg.addColorStop(1, 'rgba(255,220,150,0)');
  ctx.fillStyle = sg; ctx.beginPath(); ctx.arc(sx, sy, 90, 0, 7); ctx.fill();
  ctx.fillStyle = '#fff3cf'; ctx.beginPath(); ctx.arc(sx, sy, 26, 0, 7); ctx.fill();
  // clouds
  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  for (let i = 0; i < 5; i++) {
    const cx = ((i * 263 + S.t * (4 + i)) % (W + 240)) - 120, cy = 52 + i * 34;
    for (const [dx, dy, r] of [[0, 0, 30], [34, 6, 22], [-34, 8, 20], [8, -12, 20]]) {
      ctx.beginPath(); ctx.arc(cx + dx, cy + dy, r, 0, 7); ctx.fill();
    }
  }
  // far hills + pines
  ctx.fillStyle = 'rgba(70,104,92,0.75)';
  ctx.beginPath(); ctx.moveTo(0, WATER_Y);
  for (let x = 0; x <= W; x += 40) ctx.lineTo(x, WATER_Y - 58 - Math.sin(x * 0.008 + 2) * 34 - Math.sin(x * 0.021) * 12);
  ctx.lineTo(W, WATER_Y); ctx.fill();
  ctx.fillStyle = 'rgba(44,74,62,0.9)';
  for (let i = 0; i < 26; i++) {
    const x = 24 + i * 42 + Math.sin(i * 7.3) * 10;
    const base = WATER_Y - 30 - Math.sin(x * 0.008 + 2) * 30;
    const h = 34 + (Math.sin(i * 3.1) * 0.5 + 0.5) * 30;
    ctx.beginPath(); ctx.moveTo(x - 9, base); ctx.lineTo(x, base - h); ctx.lineTo(x + 9, base); ctx.fill();
  }
  // water
  const wg = ctx.createLinearGradient(0, WATER_Y, 0, H);
  wg.addColorStop(0, p > 0.6 ? '#3d6a86' : '#4d8aa8');
  wg.addColorStop(0.25, '#2e637f'); wg.addColorStop(1, '#173d52');
  ctx.fillStyle = wg; ctx.fillRect(0, WATER_Y, W, H - WATER_Y);
  // sun glitter path
  ctx.fillStyle = 'rgba(255,230,170,0.35)';
  for (let i = 0; i < 26; i++) {
    const y = WATER_Y + 8 + i * 7.4;
    const wob = Math.sin(S.t * 2 + i * 1.7) * (6 + i);
    ctx.fillRect(sx - 26 - i * 1.6 + wob, y, 52 + i * 3.2, 2.4);
  }
  // ripples
  ctx.strokeStyle = 'rgba(220,242,250,0.7)'; ctx.lineWidth = 1.4;
  for (const r of S.ripples) {
    ctx.globalAlpha = clamp(r.a, 0, 1);
    ctx.beginPath(); ctx.ellipse(r.x, r.y, r.r, r.r * 0.32, 0, 0, 7); ctx.stroke();
  }
  ctx.globalAlpha = 1;
  // reeds at the far bank
  ctx.strokeStyle = 'rgba(52,92,66,0.95)'; ctx.lineWidth = 3;
  for (let i = 0; i < 40; i++) {
    const x = 300 + i * 19 + Math.sin(i * 5.7) * 6;
    const sway = Math.sin(S.t * 1.3 + i) * 4;
    ctx.beginPath(); ctx.moveTo(x, WATER_Y + 4);
    ctx.quadraticCurveTo(x + sway, WATER_Y - 26, x + sway * 1.6, WATER_Y - 44 - (i % 5) * 5); ctx.stroke();
  }
}

function drawFishShape(x, y, size, body, fin, dir, wiggle, alpha) {
  ctx.save(); ctx.translate(x, y); ctx.scale(dir * size, size); ctx.globalAlpha = alpha;
  const w = Math.sin(wiggle) * 5;
  ctx.fillStyle = fin;
  ctx.beginPath(); ctx.moveTo(-24, 0); ctx.lineTo(-40, -13 + w); ctx.lineTo(-40, 13 + w); ctx.closePath(); ctx.fill();
  ctx.fillStyle = body;
  ctx.beginPath(); ctx.ellipse(0, 0, 30, 13, 0, 0, 7); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  ctx.beginPath(); ctx.ellipse(4, 4, 22, 7, 0, 0, 7); ctx.fill();
  ctx.fillStyle = fin;
  ctx.beginPath(); ctx.moveTo(-6, -11); ctx.lineTo(6, -20); ctx.lineTo(12, -10); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#14202a'; ctx.beginPath(); ctx.arc(19, -3, 3, 0, 7); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(20, -4, 1.2, 0, 7); ctx.fill();
  ctx.restore(); ctx.globalAlpha = 1;
}

function drawDockAndFisher() {
  // dock planks
  ctx.fillStyle = '#7a5a3d'; ctx.fillRect(0, DOCK_Y, 238, 14);
  ctx.fillStyle = '#8d6a47';
  for (let x = 4; x < 238; x += 30) ctx.fillRect(x, DOCK_Y, 26, 5);
  ctx.fillStyle = '#5f4630';
  ctx.fillRect(28, DOCK_Y + 14, 12, 66); ctx.fillRect(196, DOCK_Y + 14, 12, 66);
  // creel basket
  ctx.fillStyle = '#a87f4f';
  ctx.beginPath(); ctx.moveTo(52, DOCK_Y); ctx.lineTo(60, DOCK_Y - 30); ctx.lineTo(104, DOCK_Y - 30); ctx.lineTo(112, DOCK_Y); ctx.fill();
  ctx.strokeStyle = '#7d5c36'; ctx.lineWidth = 2;
  for (let i = 0; i < 4; i++) { ctx.beginPath(); ctx.moveTo(56 + i * 2, DOCK_Y - 6 - i * 7); ctx.lineTo(108 - i * 2, DOCK_Y - 6 - i * 7); ctx.stroke(); }
  if (S.log.length) drawFishShape(82, DOCK_Y - 34, 0.55, S.log[S.log.length - 1].body, S.log[S.log.length - 1].fin, 1, S.t * 4, 1);
  // fisher (simple, warm silhouette with hat + scarf)
  const fx = DOCK_X, fy = DOCK_Y;
  ctx.strokeStyle = '#33414e'; ctx.lineWidth = 9; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(fx, fy - 52); ctx.lineTo(fx - 4, fy - 4); ctx.stroke();       // leg
  ctx.beginPath(); ctx.moveTo(fx + 4, fy - 52); ctx.lineTo(fx + 16, fy - 4); ctx.stroke();  // leg
  ctx.strokeStyle = '#b3543f'; ctx.lineWidth = 13;
  ctx.beginPath(); ctx.moveTo(fx, fy - 96); ctx.lineTo(fx + 2, fy - 50); ctx.stroke();      // coat
  ctx.strokeStyle = '#9c4634'; ctx.lineWidth = 8;
  ctx.beginPath(); ctx.moveTo(fx + 2, fy - 88); ctx.lineTo(fx + 34, fy - 74); ctx.stroke(); // arm to rod
  ctx.fillStyle = '#e8b98d'; ctx.beginPath(); ctx.arc(fx + 2, fy - 110, 12, 0, 7); ctx.fill();
  ctx.fillStyle = '#476b57';
  ctx.beginPath(); ctx.ellipse(fx + 2, fy - 118, 21, 5.5, 0, 0, 7); ctx.fill();             // hat brim
  ctx.fillRect(fx - 9, fy - 134, 22, 17);                                                   // hat crown
  ctx.fillStyle = '#e3c46a'; ctx.fillRect(fx - 8, fy - 100, 20, 7);                         // scarf
  // rod, bending with tension / charge
  const bend = S.mode === 'fight' ? S.tension * 34 : (S.charging ? S.power * 22 : 4);
  ctx.strokeStyle = '#5a4230'; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(fx + 30, fy - 76);
  ctx.quadraticCurveTo(fx + 78, fy - 112 + bend * 0.4, ROD_TIP.x, ROD_TIP.y + bend);
  ctx.stroke();
  return { tipX: ROD_TIP.x, tipY: ROD_TIP.y + bend };
}

function drawLine(tip) {
  ctx.strokeStyle = 'rgba(240,248,252,0.85)'; ctx.lineWidth = 1.3;
  if (S.mode === 'aim') {
    const tx = clamp(S.aim.x, 320, W - 40);
    ctx.setLineDash([4, 6]); ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.beginPath(); ctx.moveTo(tip.tipX, tip.tipY);
    ctx.quadraticCurveTo((tip.tipX + tx) / 2, WATER_Y - 190, tx, WATER_Y); ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(255,255,255,0.7)';
    ctx.beginPath(); ctx.ellipse(tx, WATER_Y + 3, 16, 5, 0, 0, 7); ctx.stroke();
    if (S.charging) {  // power arc
      ctx.strokeStyle = S.power > 0.85 ? '#e86a4e' : '#f2d06b'; ctx.lineWidth = 6;
      ctx.beginPath(); ctx.arc(tip.tipX, tip.tipY, 30, -Math.PI / 2, -Math.PI / 2 + S.power * Math.PI * 2); ctx.stroke();
    }
  } else if (S.bobber) {
    const b = S.bobber;
    const by = b.landed ? WATER_Y + (b.dip || 0) + (b.nibble || 0) : b.y;
    ctx.beginPath(); ctx.moveTo(tip.tipX, tip.tipY);
    ctx.quadraticCurveTo((tip.tipX + b.x) / 2, Math.min(tip.tipY, by) - 26, b.x, by); ctx.stroke();
    // bobber: red top, white belly
    ctx.fillStyle = '#f4f1e6'; ctx.beginPath(); ctx.arc(b.x, by, 7, 0, 7); ctx.fill();
    ctx.fillStyle = '#d94f3d'; ctx.beginPath(); ctx.arc(b.x, by - 2.5, 6.4, Math.PI, 0); ctx.fill();
    ctx.strokeStyle = '#7d2c20'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(b.x, by - 8); ctx.lineTo(b.x, by - 15); ctx.stroke();
    if (S.mode === 'bite') {
      ctx.fillStyle = '#fff'; ctx.font = 'bold 34px Georgia';
      ctx.textAlign = 'center'; ctx.fillText('!', b.x, by - 30);
    }
  } else if (S.mode === 'fight' && S.hooked) {
    const f = S.hooked;
    ctx.beginPath(); ctx.moveTo(tip.tipX, tip.tipY);
    ctx.quadraticCurveTo((tip.tipX + f.x) / 2, WATER_Y - 60 - S.tension * 40, f.x + 26, f.y - 6); ctx.stroke();
  }
}

function panel(x, y, w, h, alpha = 0.82) {
  ctx.fillStyle = 'rgba(13,27,38,' + alpha + ')';
  ctx.beginPath(); ctx.roundRect(x, y, w, h, 12); ctx.fill();
  ctx.strokeStyle = 'rgba(180,215,230,0.35)'; ctx.lineWidth = 1.5; ctx.stroke();
}
function text(str, x, y, size, colour = '#eef6fa', align = 'left', bold = false) {
  ctx.fillStyle = colour; ctx.font = (bold ? 'bold ' : '') + size + 'px Georgia';
  ctx.textAlign = align; ctx.fillText(str, x, y);
}

function drawHUD() {
  panel(14, 12, 330, 64);
  const mins = Math.max(0, Math.ceil(S.dayLeft));
  text('☀ ' + Math.floor(mins / 60) + ':' + String(mins % 60).padStart(2, '0') + ' of daylight', 28, 40, 19, '#f2d06b', 'left', true);
  text('🪙 ' + S.coins + ' coins    🐟 ' + S.caught + ' caught', 28, 66, 17);
  panel(W - 252, 12, 238, 64);
  const creel = S.log.reduce((a, e) => a + e.value, 0);
  text('Creel: ' + S.log.length + ' fish · ' + creel + 'c', W - 236, 40, 17, '#cfe8f2');
  text('[S] shop   [L] log', W - 236, 66, 16, '#9db8c6');
  if (S.msgT > 0 && S.msg) {
    ctx.globalAlpha = clamp(S.msgT, 0, 1);
    panel(W / 2 - 300, H - 58, 600, 42, 0.7);
    text(S.msg, W / 2, H - 30, 19, '#fff', 'center');
    ctx.globalAlpha = 1;
  }
  if (S.mode === 'fight' && S.hooked) {
    const f = S.hooked, bx = W / 2 - 210, by = 92;
    panel(bx - 16, by - 30, 452, 100);
    text(f.sp.name + ' — ' + f.kg.toFixed(1) + ' kg', W / 2, by - 4, 19, '#fff', 'center', true);
    // tension bar with safe zone
    ctx.fillStyle = '#274b5e'; ctx.fillRect(bx, by + 8, 420, 16);
    ctx.fillStyle = '#5fae6e'; ctx.fillRect(bx, by + 8, 420 * 0.62, 16);
    ctx.fillStyle = '#e8b13c'; ctx.fillRect(bx + 420 * 0.62, by + 8, 420 * 0.23, 16);
    ctx.fillStyle = '#d94f3d'; ctx.fillRect(bx + 420 * 0.85, by + 8, 420 * 0.15, 16);
    const nx = bx + clamp(S.tension, 0, 1.08) / 1.08 * 420;
    ctx.fillStyle = '#fff'; ctx.fillRect(nx - 2.5, by + 3, 5, 26);
    text(mouse.down ? 'REELING…' : 'easing off…', W / 2, by + 46, 15, '#cfe8f2', 'center');
    // stamina
    ctx.fillStyle = '#274b5e'; ctx.fillRect(bx, by + 54, 420, 7);
    ctx.fillStyle = '#7fc4de'; ctx.fillRect(bx, by + 54, 420 * clamp(f.stamina / f.maxStamina, 0, 1), 7);
  }
  if (S.mode === 'caught' && S.banner) {
    const f = S.banner.fish;
    panel(W / 2 - 260, 150, 520, 168, 0.88);
    text('Caught!', W / 2, 192, 30, '#f2d06b', 'center', true);
    drawFishShape(W / 2, 238, 1.5, f.sp.body, f.sp.fin, 1, S.t * 7, 1);
    text(f.sp.name + ' · ' + f.kg.toFixed(2) + ' kg · worth ' + S.banner.value + ' coins',
         W / 2, 292, 20, '#fff', 'center');
  }
}

function drawOverlay() {
  if (!S.overlay) return;
  ctx.fillStyle = 'rgba(8,18,26,0.55)'; ctx.fillRect(0, 0, W, H);
  if (S.overlay === 'shop') {
    panel(W / 2 - 290, 96, 580, 452, 0.94);
    text('The Tackle Shop', W / 2, 142, 30, '#f2d06b', 'center', true);
    text('You have ' + S.coins + ' coins', W / 2, 172, 18, '#cfe8f2', 'center');
    UPGRADES.forEach((u, i) => {
      const bx = W / 2 - 250, by = 196 + i * 92, lvl = S.up[u.id];
      const cost = u.cost * (lvl + 1);
      ctx.fillStyle = lvl >= u.max ? 'rgba(70,90,80,0.5)' : 'rgba(38,70,90,0.85)';
      ctx.beginPath(); ctx.roundRect(bx, by, 500, 76, 10); ctx.fill();
      text(u.name + '  ' + '●'.repeat(lvl) + '○'.repeat(u.max - lvl), bx + 20, by + 32, 21, '#fff', 'left', true);
      text(u.desc, bx + 20, by + 58, 16, '#b9d4e2');
      text(lvl >= u.max ? 'MAX' : cost + 'c', bx + 478, by + 44, 22,
           lvl >= u.max ? '#8fae9d' : (S.coins >= cost ? '#f2d06b' : '#e08a7a'), 'right', true);
    });
    const creel = S.log.reduce((a, e) => a + e.value, 0);
    ctx.fillStyle = creel > 0 ? 'rgba(64,110,72,0.9)' : 'rgba(50,64,74,0.8)';
    ctx.beginPath(); ctx.roundRect(W / 2 - 250, 478, 500, 50, 10); ctx.fill();
    text('Sell the creel (' + S.log.length + ' fish) for ' + creel + ' coins', W / 2, 510, 19, '#fff', 'center', true);
    text('S or Esc to close', W / 2, 544, 14, '#9db8c6', 'center');
  } else {
    panel(W / 2 - 290, 96, 580, 452, 0.94);
    text("Today's Log", W / 2, 142, 30, '#f2d06b', 'center', true);
    if (!S.log.length) text('The creel is empty. The pond is patient.', W / 2, 220, 19, '#cfe8f2', 'center');
    S.log.slice(-9).forEach((e, i) => {
      const y = 196 + i * 36;
      drawFishShape(W / 2 - 220, y - 6, 0.62, e.body, e.fin, 1, i * 2, 1);
      text(e.name, W / 2 - 170, y, 19);
      text(e.kg.toFixed(2) + ' kg', W / 2 + 90, y, 18, '#b9d4e2', 'right');
      text(e.value + 'c', W / 2 + 230, y, 18, '#f2d06b', 'right', true);
    });
    const total = S.log.reduce((a, e) => a + e.value, 0);
    text('Creel total: ' + total + ' coins · ' + S.caught + ' caught · ' + S.escaped + ' lost',
         W / 2, 524, 18, '#fff', 'center');
  }
}

function drawTitle() {
  ctx.fillStyle = 'rgba(10,24,34,0.38)'; ctx.fillRect(0, 0, W, H);
  panel(W / 2 - 340, 92, 680, 330, 0.9);
  text('Stillwater Pond', W / 2, 176, 54, '#f6e3ae', 'center', true);
  text('a day of fishing', W / 2, 212, 22, '#cfe8f2', 'center');
  const lines = [
    'Aim with the mouse. Hold to charge, release to cast.',
    'When the bobber plunges and the ! appears — strike!',
    'Hold to reel the fish in; ease off when the needle',
    'climbs into the red, or the line will snap.',
    'Sell your catch at the shop [S], mind the log [L],',
    'and make the day worth something before dark.',
  ];
  lines.forEach((l, i) => text(l, W / 2, 256 + i * 26, 19, '#e8f2f7', 'center'));
  const pulse = 0.65 + Math.sin(S.t * 3) * 0.35;
  ctx.globalAlpha = pulse;
  text('— click to begin —', W / 2, 404, 22, '#f2d06b', 'center', true);
  ctx.globalAlpha = 1;
}

function drawEnd() {
  ctx.fillStyle = 'rgba(10,20,32,0.5)'; ctx.fillRect(0, 0, W, H);
  panel(W / 2 - 320, 84, 640, 420, 0.94);
  text('The sun is down.', W / 2, 146, 38, '#f6e3ae', 'center', true);
  const best = S.log.slice().sort((a, b) => b.value - a.value)[0];
  text(S.caught + ' fish caught · ' + S.escaped + ' got away', W / 2, 192, 21, '#fff', 'center');
  if (best) {
    drawFishShape(W / 2, 248, 1.4, best.body, best.fin, 1, S.t * 5, 1);
    text('Best of the day: ' + best.name + ', ' + best.kg.toFixed(2) + ' kg (' + best.value + 'c)',
         W / 2, 306, 20, '#cfe8f2', 'center');
  } else {
    text('An empty creel, but a quiet mind.', W / 2, 262, 20, '#cfe8f2', 'center');
  }
  const total = S.log.reduce((a, e) => a + e.value, 0);
  text('The catch sold for ' + total + ' coins.', W / 2, 348, 20, '#fff', 'center');
  text('Purse: ' + S.coins + ' coins', W / 2, 386, 24, '#f2d06b', 'center', true);
  const verdict = S.coins >= 400 ? 'A legendary day on the pond.'
    : S.coins >= 220 ? 'The shopkeeper nods with respect.'
    : S.coins >= 100 ? 'A respectable day’s fishing.'
    : S.coins > 0 ? 'Supper, at least.' : 'The fish win today.';
  text(verdict, W / 2, 426, 19, '#cfe8f2', 'center');
  text('Press R to fish another day', W / 2, 472, 19, '#f2d06b', 'center', true);
}

function draw() {
  drawScene();
  // underwater fish (shadows first, colour near the surface)
  for (const f of S.fish) {
    if (f === S.hooked) continue;
    const depth = clamp((f.y - WATER_Y) / 160, 0, 1);
    drawFishShape(f.x, f.y, f.size, f.sp.body, f.sp.fin, f.vx >= 0 ? 1 : -1,
                  S.t * 6 + f.ph, 0.92 - depth * 0.45);
  }
  const tip = drawDockAndFisher();
  drawLine(tip);
  if (S.mode === 'fight' && S.hooked) {
    const f = S.hooked;
    drawFishShape(f.x, f.y, f.size * 1.15, f.sp.body, f.sp.fin, -1, S.t * 14, 1);
  }
  for (const p of S.particles) {
    ctx.globalAlpha = clamp(p.life, 0, 1); ctx.fillStyle = p.colour;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.fill();
  }
  ctx.globalAlpha = 1;
  if (S.mode === 'title') drawTitle();
  else if (S.mode === 'end') { drawHUD(); drawEnd(); }
  else { drawHUD(); drawOverlay(); }
}

// ------------------------------------------------------------- shot staging
function stageShot() {
  if (SHOT === 'start') { S.mode = 'title'; S.dayLeft = DAY_SECONDS * 0.92; }
  else if (SHOT === 'play') {
    S.mode = 'fight'; S.dayLeft = DAY_SECONDS * 0.55; S.coins = 85; S.caught = 4;
    S.log = [
      { name: 'Pond Perch', kg: 0.62, value: 9, body: '#7fae5a', fin: '#e08a3c' },
      { name: 'Golden Koi', kg: 1.48, value: 68, body: '#e8a33d', fin: '#c96f2e' },
      { name: 'Silver Dace', kg: 0.31, value: 6, body: '#b9c9cf', fin: '#7d97a3' },
      { name: 'Mud Catfish', kg: 2.05, value: 25, body: '#6b6257', fin: '#4c463e' },
    ];
    const f = S.fish[0];
    f.sp = SPECIES[5]; f.kg = 4.2; f.size = 1.35;
    f.stamina = 30; f.maxStamina = 64; f.x = 700; f.y = WATER_Y + 44;
    S.hooked = f; S.lineOut = f.x - ROD_TIP.x; S.tension = 0.72;
    S.msg = 'Hold to reel — ease off in the red.'; S.msgT = 99;
  } else if (SHOT === 'end') {
    S.mode = 'aim'; S.dayLeft = DAY_SECONDS * 0.18; S.coins = 132; S.caught = 7; S.escaped = 2;
    S.up = { rod: 1, lure: 1, bait: 0 };
    S.log = [
      { name: 'Pond Perch', kg: 0.62, value: 9, body: '#7fae5a', fin: '#e08a3c' },
      { name: 'Golden Koi', kg: 1.48, value: 68, body: '#e8a33d', fin: '#c96f2e' },
      { name: 'Old Pike', kg: 3.9, value: 117, body: '#4e7d5b', fin: '#33543d' },
      { name: 'Glass Eel', kg: 0.74, value: 28, body: '#9fd8d2', fin: '#5fa8a0' },
    ];
    S.overlay = 'shop';
  }
}

newDay();
if (SHOT) stageShot();
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (!SHOT) update(dt); else { S.t += dt; }
  draw();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
