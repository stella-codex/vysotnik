import { STR } from "./strings.js";

/* ============================== INPUT ============================== */
const BIND = {
  KeyA: "left", KeyD: "right", ArrowLeft: "left", ArrowRight: "right",
  Space: "wash", KeyW: "wash", ArrowUp: "wash",
  KeyS: "brace", ArrowDown: "brace",
  Enter: "confirm", NumpadEnter: "confirm",
  Digit1: "pick1", Digit2: "pick2", Escape: "back",
};
const PAD = { 0: "wash", 1: "brace", 2: "wash", 9: "confirm", 12: "wash", 13: "brace", 14: "left", 15: "right" };
const held = new Set();
const pressedOnce = new Set(); // edge-triggered
addEventListener("keydown", e => {
  const c = BIND[e.code];
  if (c) { if (!held.has(c)) pressedOnce.add(c); held.add(c); e.preventDefault(); }
});
addEventListener("keyup", e => { const c = BIND[e.code]; if (c) held.delete(c); });

const touchCmd = new Set();
const touchZones = []; // {cmd,x,y,w,h} rebuilt each frame in render
let anyPointer = false, pointerX = 0, pointerY = 0, pointerTap = false;
let isTouchDevice = false;
const activeTouches = new Map(); // id -> cmd
function zoneAt(x, y) {
  for (const z of touchZones) if (x >= z.x && x <= z.x + z.w && y >= z.y && y <= z.y + z.h) return z;
  return null;
}
function recompute() {
  touchCmd.clear();
  for (const c of activeTouches.values()) if (c) touchCmd.add(c);
}
addEventListener("touchstart", e => {
  isTouchDevice = true; unlockAudio();
  for (const t of e.changedTouches) {
    const z = zoneAt(t.clientX, t.clientY);
    activeTouches.set(t.identifier, z ? z.cmd : null);
    if (z) pressedOnce.add(z.cmd);
    pointerX = t.clientX; pointerY = t.clientY; pointerTap = true;
  }
  recompute(); e.preventDefault();
}, { passive: false });
addEventListener("touchmove", e => {
  for (const t of e.changedTouches) {
    const z = zoneAt(t.clientX, t.clientY);
    activeTouches.set(t.identifier, z ? z.cmd : null);
  }
  recompute(); e.preventDefault();
}, { passive: false });
function touchEnd(e) {
  for (const t of e.changedTouches) activeTouches.delete(t.identifier);
  recompute(); e.preventDefault();
}
addEventListener("touchend", touchEnd, { passive: false });
addEventListener("touchcancel", touchEnd, { passive: false });
addEventListener("mousedown", e => { unlockAudio(); pointerX = e.clientX; pointerY = e.clientY; pointerTap = true; anyPointer = true; });

let padWasPressed = new Set();
function padCommands() {
  const out = new Set();
  for (const gp of navigator.getGamepads?.() ?? []) {
    if (!gp) continue;
    gp.buttons.forEach((b, i) => {
      if (b.pressed && PAD[i] !== undefined) {
        out.add(PAD[i]);
        const key = gp.index + ":" + i;
        if (!padWasPressed.has(key)) { pressedOnce.add(PAD[i]); padWasPressed.add(key); }
      } else padWasPressed.delete(gp.index + ":" + i);
    });
    if (gp.axes[0] < -0.4) out.add("left");
    if (gp.axes[0] > 0.4) out.add("right");
  }
  return out;
}
const commands = () => new Set([...held, ...touchCmd, ...padCommands()]);

/* ============================== CANVAS ============================== */
const canvas = document.getElementById("c"), ctx = canvas.getContext("2d");
const DPR_CAP = 1.5;
let W = innerWidth, H = innerHeight;
function resize() {
  W = innerWidth; H = innerHeight;
  const dpr = Math.min(devicePixelRatio || 1, DPR_CAP);
  canvas.width = W * dpr; canvas.height = H * dpr;
  canvas.style.width = W + "px"; canvas.style.height = H + "px";
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  layout();
}
addEventListener("resize", resize);
addEventListener("orientationchange", resize);

/* ============================== RNG (seeded, deterministic sim) ===== */
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
let rng = mulberry32(1);

/* ============================== ASSETS ============================== */
import { ASSETS, AUDIO } from "./assets.js";
const IMG = {};
const IMG_LIST = ["mikhail", "yura", "platform", "window_dirty", "window_clean",
  "pigeon", "falling_pot", "thermos", "facade_tile", "city_bg"];
let assetsReady = 0, assetsTotal = IMG_LIST.length;
// Runtime chroma key: sprites were generated on solid magenta/green backgrounds;
// key the background out into transparency (incl. enclosed regions — global rule).
function keyOut(im, key) {
  const c = document.createElement("canvas");
  c.width = im.naturalWidth; c.height = im.naturalHeight;
  const cc = c.getContext("2d", { willReadFrequently: true });
  cc.drawImage(im, 0, 0);
  const d = cc.getImageData(0, 0, c.width, c.height); // throws if CORS-tainted
  const p = d.data;
  for (let i = 0; i < p.length; i += 4) {
    const r = p[i], g = p[i + 1], b = p[i + 2];
    const isKey = key === "magenta"
      ? (r > 150 && b > 150 && g < 110 && Math.abs(r - b) < 90)
      : (g > 150 && r < 110 && b < 120);
    if (isKey) p[i + 3] = 0;
    else if (key === "magenta" && r > 120 && b > 120 && g < 140 && Math.abs(r - b) < 90) p[i + 3] = Math.max(0, g - 60) * 3; // soft edge
  }
  cc.putImageData(d, 0, 0);
  c.complete = true; c.naturalWidth = c.width; c.naturalHeight = c.height;
  return c;
}
function loadAsset(id) {
  const spec = ASSETS[id === "falling_pot" ? "pot" : id];
  const im = new Image();
  im.crossOrigin = "anonymous";
  IMG[id] = im;
  im.onload = () => {
    if (spec.key) {
      try { IMG[id] = keyOut(im, spec.key); } catch (_) { /* tainted: keep raw */ }
    }
    assetsReady++;
  };
  im.onerror = () => {
    // retry once without CORS (raw image, no keying), else placeholder
    const raw = new Image();
    raw.onload = () => { IMG[id] = raw; assetsReady++; };
    raw.onerror = () => assetsReady++;
    raw.src = spec.url;
    IMG[id] = raw;
  };
  im.src = spec.url;
}
for (const id of IMG_LIST) loadAsset(id);
const SND = {};
const SND_LIST = { music: 0.20, squeegee: 0.45, wind: 0.5, pigeon: 0.5, hit: 0.55, pickup: 0.5 };
for (const [id, vol] of Object.entries(SND_LIST)) {
  const a = new Audio(AUDIO[id]);
  a.volume = vol;
  if (id === "music") a.loop = true;
  SND[id] = a;
}
let audioUnlocked = false;
function unlockAudio() {
  if (audioUnlocked) return;
  audioUnlocked = true;
  SND.music.play().catch(() => {});
}
function sfx(id) {
  if (!audioUnlocked) return;
  const a = SND[id];
  try { a.currentTime = 0; a.play().catch(() => {}); } catch (_) {}
}

/* ============================== LAYOUT ============================== */
const L = {}; // layout metrics
function layout() {
  L.FW = Math.max(280, Math.min(W * 0.92, 600));       // facade width
  L.FX = (W - L.FW) / 2;
  L.cols = 3;
  L.colW = L.FW / L.cols;
  L.wW = L.colW * 0.74;                                 // window size
  L.wH = L.wW * 0.8;
  L.RS = L.wH * 1.55;                                   // row spacing
  L.PY = H * (isTouchDevice ? 0.52 : 0.58);             // wash line
  L.heroH = Math.min(L.colW * 0.9, 96);
  L.btnH = Math.min(86, H * 0.13);
}

/* ============================== CHARACTERS ========================== */
const CHARS = {
  mikhail: { name: STR.mikhail, desc: STR.mikhailDesc, stamMax: 120, stamRegen: 4, washSpeed: 1.0, moveSpeed: 0.85, img: "mikhail", stats: { stam: 5, speed: 3, wash: 3 } },
  yura:    { name: STR.yura,    desc: STR.yuraDesc,    stamMax: 85,  stamRegen: 3, washSpeed: 1.3, moveSpeed: 1.15, img: "yura",    stats: { stam: 3, speed: 5, wash: 4 } },
};

/* ============================== GAME STATE ========================== */
let mode = "title";            // title | select | play | over
let selIdx = 0;
const SEL = ["mikhail", "yura"];
let G = null;                  // run state
let best = 0;
try { best = +(localStorage.getItem("vysotnik_best") || 0) || 0; } catch (_) {}

function newRun(charId) {
  rng = mulberry32((Date.now() & 0xffff) | 1);
  const ch = CHARS[charId];
  G = {
    charId, ch,
    depth: 0, speed: 30,
    platX: W / 2, vx: 0,
    stamina: ch.stamMax, tired: false,
    harness: 3, invuln: 0, stun: 0,
    score: 0, combo: 0, windows: 0,
    rows: [], nextRowY: 0, rowIdx: 0,
    floors: 0, floorClean: true, rowsInFloor: 0,
    wind: { st: "idle", t: timeIn(9, 14), dir: 1 },
    pigeons: [], pigeonT: timeIn(6, 10),
    pots: [], potT: timeIn(8, 12),
    items: [],
    fx: [], msg: null, msgT: 0,
    washTarget: null, washing: false,
    over: false, time: 0,
  };
  // prefill facade above and around start
  G.nextRowY = -L.RS * 2;
  while (G.nextRowY < G.depth + H + L.RS) spawnRow();
}
function timeIn(a, b) { return a + rng() * (b - a); }

function spawnRow() {
  const wins = [];
  for (let c = 0; c < L.cols; c++) {
    if (rng() < 0.82) wins.push({ col: c, dirty: true, prog: 0, missed: false });
  }
  if (wins.length === 0) wins.push({ col: (rng() * L.cols) | 0, dirty: true, prog: 0, missed: false });
  const row = { y: G.nextRowY, wins, counted: false };
  // occasional thermos hanging beside a row
  if (rng() < 0.16) {
    const side = rng() < 0.5 ? 0 : L.cols - 1;
    G.items.push({ y: G.nextRowY, col: side, taken: false });
  }
  G.rows.push(row);
  G.nextRowY += L.RS;
  G.rowIdx++;
}

/* ============================== HELPERS ============================= */
const colCenter = c => L.FX + (c + 0.5) * L.colW;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
function say(text, t = 1.6) { G.msg = text; G.msgT = t; }

/* ============================== UPDATE ============================== */
function difficulty() { return Math.min(1, G.floors / 25); }

function update(dtms, cmds) {
  const dt = dtms / 1000;
  if (mode === "title") {
    if (pressedOnce.size || pointerTap) { mode = "select"; pressedOnce.clear(); pointerTap = false; }
    return;
  }
  if (mode === "select") {
    if (pressedOnce.has("left")) selIdx = 0;
    if (pressedOnce.has("right")) selIdx = 1;
    if (pressedOnce.has("pick1")) { selIdx = 0; startRun(); }
    else if (pressedOnce.has("pick2")) { selIdx = 1; startRun(); }
    else if (pressedOnce.has("confirm") || pressedOnce.has("wash")) startRun();
    if (pointerTap) {
      const cw = Math.min(W * 0.42, 280), gap = W * 0.04;
      const x0 = W / 2 - cw - gap / 2, x1 = W / 2 + gap / 2;
      const cy = H * 0.24, chh = H * 0.44;
      if (pointerX > x0 && pointerX < x0 + cw && pointerY > cy && pointerY < cy + chh) { selIdx = 0; startRun(); }
      else if (pointerX > x1 && pointerX < x1 + cw && pointerY > cy && pointerY < cy + chh) { selIdx = 1; startRun(); }
      else if (pointerY > H * 0.72) startRun();
      pointerTap = false;
    }
    pressedOnce.clear();
    return;
  }
  if (mode === "over") {
    if (pressedOnce.has("confirm") || pressedOnce.has("wash") || pointerTap) {
      mode = "select"; pointerTap = false;
    }
    pressedOnce.clear();
    return;
  }

  /* ---- play ---- */
  G.time += dt;
  const d = difficulty();
  G.speed = 30 + d * 55;
  G.depth += G.speed * dt;

  // spawn rows ahead
  while (G.nextRowY < G.depth + H + L.RS) spawnRow();

  // timers
  if (G.invuln > 0) G.invuln -= dt;
  if (G.stun > 0) G.stun -= dt;
  if (G.msgT > 0) { G.msgT -= dt; if (G.msgT <= 0) G.msg = null; }

  // ---- movement ----
  const braceHeld = cmds.has("brace");
  let mv = 0;
  if (cmds.has("left")) mv -= 1;
  if (cmds.has("right")) mv += 1;
  const tiredMul = G.stamina <= 0 ? 0.55 : 1;
  const stunMul = G.stun > 0 ? 0 : 1;
  const spd = L.FW * 0.95 * G.ch.moveSpeed * tiredMul * stunMul;
  G.platX += mv * spd * dt;

  // ---- wind ----
  const wd = G.wind;
  wd.t -= dt;
  if (wd.st === "idle" && wd.t <= 0) {
    wd.st = "warn"; wd.t = 1.4; wd.dir = rng() < 0.5 ? -1 : 1;
    say(STR.windWarn, 1.4); sfx("wind");
  } else if (wd.st === "warn" && wd.t <= 0) {
    wd.st = "gust"; wd.t = 1.3;
  } else if (wd.st === "gust") {
    if (braceHeld) {
      G.stamina = Math.max(0, G.stamina - 10 * dt);
    } else {
      G.platX += wd.dir * L.FW * 1.1 * dt;
      G.washTarget = null; // ветер срывает работу
    }
    if (wd.t <= 0) { wd.st = "idle"; wd.t = timeIn(Math.max(6, 13 - d * 7), Math.max(9, 17 - d * 7)); }
  }
  G.platX = clamp(G.platX, L.FX + L.colW / 2, L.FX + L.FW - L.colW / 2);

  // ---- washing ----
  const washHeld = cmds.has("wash") && G.stun <= 0 && !(wd.st === "gust" && !braceHeld);
  G.washing = false;
  if (washHeld) {
    // nearest dirty window in reach
    let tgt = null, bestDy = 1e9;
    for (const row of G.rows) {
      const sy = row.y - G.depth + L.PY;
      const dy = Math.abs(sy - L.PY);
      if (dy > L.wH * 0.65) continue;
      for (const wn of row.wins) {
        if (!wn.dirty) continue;
        if (Math.abs(colCenter(wn.col) - G.platX) < L.colW * 0.48 && dy < bestDy) { tgt = wn; bestDy = dy; }
      }
    }
    if (tgt) {
      G.washing = true;
      const tiredWash = G.stamina <= 0 ? 0.5 : 1;
      const before = tgt.prog;
      tgt.prog += G.ch.washSpeed * tiredWash * dt / 0.9; // ~0.9s per window
      G.stamina = Math.max(0, G.stamina - 7 * dt);
      if ((before * 3 | 0) !== (tgt.prog * 3 | 0)) sfx("squeegee");
      if (tgt.prog >= 1) {
        tgt.dirty = false; tgt.prog = 1;
        G.combo++;
        const pts = Math.round(10 * (1 + Math.min(10, G.combo) * 0.1));
        G.score += pts; G.windows++;
        addFx(colCenter(tgt.col), L.PY, "+" + pts, "#ffd27a");
      }
    }
  }
  if (!G.washing) G.stamina = Math.min(G.ch.stamMax, G.stamina + G.ch.stamRegen * dt);
  if (G.stamina <= 0 && !G.tired) { G.tired = true; say(STR.tiredHint, 1.8); }
  if (G.stamina > 25) G.tired = false;

  // ---- rows scrolled past: count misses / floor bonus ----
  for (const row of G.rows) {
    const sy = row.y - G.depth + L.PY;
    if (!row.counted && sy < L.PY - L.wH) {
      row.counted = true;
      let missed = false;
      for (const wn of row.wins) if (wn.dirty) { missed = true; wn.missed = true; }
      if (missed) { G.combo = 0; G.floorClean = false; }
      G.rowsInFloor++;
      if (G.rowsInFloor >= 3) {
        G.floors++;
        if (G.floorClean) { G.score += 25; addFx(W / 2, L.PY - L.wH * 1.6, STR.floorBonus + "25", "#8ef0a0"); }
        G.rowsInFloor = 0; G.floorClean = true;
      }
    }
  }
  while (G.rows.length && G.rows[0].y - G.depth + L.PY < -L.wH * 2) G.rows.shift();

  // ---- pigeons ----
  G.pigeonT -= dt;
  if (G.pigeonT <= 0) {
    const dir = rng() < 0.5 ? 1 : -1;
    G.pigeons.push({
      x: dir === 1 ? -60 : W + 60,
      y: L.PY + (rng() * 2 - 1) * L.wH * 1.6,
      vx: dir * (100 + rng() * 80 + d * 60),
      hit: false, t: 0,
    });
    G.pigeonT = timeIn(Math.max(3, 8 - d * 5), Math.max(5, 11 - d * 5));
  }
  for (const p of G.pigeons) {
    p.t += dt;
    p.x += p.vx * dt;
    p.y += Math.sin(p.t * 6) * 18 * dt;
    if (!p.hit && G.invuln <= 0 &&
        Math.abs(p.x - G.platX) < L.heroH * 0.45 &&
        Math.abs(p.y - (L.PY - L.heroH * 0.35)) < L.heroH * 0.5) {
      p.hit = true;
      G.stamina = Math.max(0, G.stamina - 25);
      G.stun = 0.45; G.combo = 0;
      G.platX += (p.vx > 0 ? 1 : -1) * L.colW * 0.3;
      sfx("pigeon");
    }
  }
  G.pigeons = G.pigeons.filter(p => p.x > -100 && p.x < W + 100);

  // ---- falling pots ----
  G.potT -= dt;
  if (G.potT <= 0) {
    const col = (rng() * L.cols) | 0;
    G.pots.push({ col, st: "warn", t: 1.0, y: -60 });
    G.potT = timeIn(Math.max(4, 10 - d * 6), Math.max(6, 13 - d * 6));
  }
  for (const pot of G.pots) {
    if (pot.st === "warn") {
      pot.t -= dt;
      if (pot.t <= 0) { pot.st = "fall"; pot.vy = 320 + d * 220; }
    } else {
      pot.y += pot.vy * dt;
      if (G.invuln <= 0 &&
          Math.abs(colCenter(pot.col) - G.platX) < L.colW * 0.42 &&
          Math.abs(pot.y - (L.PY - L.heroH * 0.3)) < L.heroH * 0.55) {
        pot.st = "dead";
        G.harness--; G.invuln = 1.6; G.stun = 0.5; G.combo = 0;
        sfx("hit");
        if (G.harness <= 0) return endRun();
      }
    }
  }
  G.pots = G.pots.filter(p => p.st !== "dead" && p.y < H + 80);

  // ---- thermos items ----
  for (const it of G.items) {
    if (it.taken) continue;
    const sy = it.y - G.depth + L.PY;
    const ix = it.col === 0 ? L.FX - L.colW * 0.28 : L.FX + L.FW + L.colW * 0.28;
    if (Math.abs(ix - G.platX) < L.colW * 0.55 && Math.abs(sy - L.PY) < L.wH * 0.7) {
      it.taken = true;
      G.stamina = Math.min(G.ch.stamMax, G.stamina + 50);
      G.score += 5;
      addFx(ix, sy, "☕ +50", "#8ef0a0");
      sfx("pickup");
    }
  }
  G.items = G.items.filter(it => !it.taken && it.y - G.depth + L.PY > -L.wH * 2);

  // ---- fx ----
  for (const f of G.fx) { f.t -= dt; f.y -= 30 * dt; }
  G.fx = G.fx.filter(f => f.t > 0);

  pressedOnce.clear();
}

function addFx(x, y, text, color) { G.fx.push({ x, y, text, color, t: 1.1 }); }

function startRun() {
  layout();
  newRun(SEL[selIdx]);
  mode = "play";
  pressedOnce.clear(); pointerTap = false;
  unlockAudio();
}
function endRun() {
  G.over = true;
  mode = "over";
  if (G.score > best) {
    best = G.score;
    try { localStorage.setItem("vysotnik_best", String(best)); } catch (_) {}
  }
}

/* ============================== RENDER ============================== */
let facadePattern = null;
function ensurePattern() {
  if (!facadePattern && IMG.facade_tile.complete && IMG.facade_tile.naturalWidth) {
    facadePattern = ctx.createPattern(IMG.facade_tile, "repeat");
  }
}
function drawImgC(im, cx, cy, w, h) {
  if (im.complete && im.naturalWidth) ctx.drawImage(im, cx - w / 2, cy - h / 2, w, h);
  else { ctx.fillStyle = "#4a5a75"; ctx.fillRect(cx - w / 2, cy - h / 2, w, h); }
}
function text(t, x, y, size, color = "#f4efe6", align = "center", weight = 700) {
  ctx.fillStyle = color;
  ctx.font = `${weight} ${size}px system-ui, sans-serif`;
  ctx.textAlign = align; ctx.textBaseline = "middle";
  ctx.fillText(t, x, y);
}

function render() {
  ctx.clearRect(0, 0, W, H);
  // background
  const bg = IMG.city_bg;
  if (bg.complete && bg.naturalWidth) {
    const s = Math.max(W / bg.naturalWidth, H / bg.naturalHeight);
    const bw = bg.naturalWidth * s, bh = bg.naturalHeight * s;
    const par = G ? (G.depth * 0.03) % 40 : 0;
    ctx.drawImage(bg, (W - bw) / 2, (H - bh) / 2 - 20 + par * 0.2, bw, bh);
  } else { ctx.fillStyle = "#28324a"; ctx.fillRect(0, 0, W, H); }

  if (mode === "title") return renderTitle();
  if (mode === "select") return renderSelect();

  renderWorld();
  if (mode === "over") renderOver();
}

function renderWorld() {
  ensurePattern();
  // facade
  ctx.save();
  ctx.translate(0, (-G.depth) % 256);
  ctx.fillStyle = facadePattern || "#5a6a85";
  ctx.fillRect(L.FX, -300, L.FW, H + 600);
  ctx.restore();
  ctx.strokeStyle = "rgba(20,28,46,.55)"; ctx.lineWidth = 6;
  ctx.strokeRect(L.FX + 3, -10, L.FW - 6, H + 20);

  // windows
  for (const row of G.rows) {
    const sy = row.y - G.depth + L.PY;
    if (sy < -L.wH || sy > H + L.wH) continue;
    for (const wn of row.wins) {
      const cx = colCenter(wn.col);
      const im = wn.dirty ? IMG.window_dirty : IMG.window_clean;
      drawImgC(im, cx, sy, L.wW, L.wH);
      if (wn.dirty && wn.prog > 0) {
        ctx.fillStyle = "rgba(160,220,255,.5)";
        ctx.fillRect(cx - L.wW / 2, sy + L.wH / 2 - 6, L.wW * Math.min(1, wn.prog), 6);
      }
      if (wn.missed) {
        ctx.strokeStyle = "rgba(255,110,90,.6)"; ctx.lineWidth = 3;
        ctx.strokeRect(cx - L.wW / 2, sy - L.wH / 2, L.wW, L.wH);
      }
    }
  }

  // thermos items
  for (const it of G.items) {
    const sy = it.y - G.depth + L.PY;
    if (sy < -60 || sy > H + 60) continue;
    const ix = it.col === 0 ? L.FX - L.colW * 0.28 : L.FX + L.FW + L.colW * 0.28;
    drawImgC(IMG.thermos, ix, sy, L.wW * 0.42, L.wW * 0.42);
  }

  // pot warnings + pots
  for (const pot of G.pots) {
    const cx = colCenter(pot.col);
    if (pot.st === "warn") {
      const a = 0.35 + 0.35 * Math.sin(performance.now() / 90);
      ctx.fillStyle = `rgba(255,110,90,${a})`;
      ctx.beginPath();
      ctx.moveTo(cx - 16, 14); ctx.lineTo(cx + 16, 14); ctx.lineTo(cx, 40);
      ctx.closePath(); ctx.fill();
    } else {
      drawImgC(IMG.falling_pot, cx, pot.y, L.wW * 0.5, L.wW * 0.5);
    }
  }

  // ropes + platform + hero
  const px = G.platX, py = L.PY;
  ctx.strokeStyle = "#2c3a55"; ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(px - L.colW * 0.4, py + L.heroH * 0.28); ctx.lineTo(px - L.colW * 0.4, -10);
  ctx.moveTo(px + L.colW * 0.4, py + L.heroH * 0.28); ctx.lineTo(px + L.colW * 0.4, -10);
  ctx.stroke();
  const flick = G.invuln > 0 && ((performance.now() / 90) | 0) % 2 === 0;
  if (!flick) {
    drawImgC(IMG.platform, px, py + L.heroH * 0.42, L.colW * 1.05, L.heroH * 0.7);
    const bob = G.washing ? Math.sin(performance.now() / 60) * 3 : 0;
    drawImgC(IMG[G.ch.img], px + bob, py - L.heroH * 0.28, L.heroH, L.heroH * 1.15);
  }

  // pigeons
  for (const p of G.pigeons) {
    ctx.save();
    ctx.translate(p.x, p.y);
    if (p.vx < 0) ctx.scale(-1, 1);
    drawImgC(IMG.pigeon, 0, 0, L.wW * 0.5, L.wW * 0.5);
    ctx.restore();
  }

  // wind fx (procedural, style formula: coral streaks)
  if (G.wind.st !== "idle") {
    const t = performance.now() / 1000;
    const strength = G.wind.st === "gust" ? 1 : 0.5;
    ctx.strokeStyle = G.wind.st === "gust" ? "rgba(255,110,90,.75)" : "rgba(255,150,120,.55)";
    ctx.lineWidth = 3; ctx.lineCap = "round";
    for (let i = 0; i < 10; i++) {
      const y = ((i * 97 + t * 260 * strength) % (H + 40)) - 20;
      const x = (i * 173 + t * 700 * strength * G.wind.dir) % (W + 200);
      const xx = G.wind.dir === 1 ? x - 100 : W - x + 100;
      ctx.beginPath();
      ctx.moveTo(xx, y);
      ctx.quadraticCurveTo(xx + 45 * G.wind.dir, y - 6, xx + 90 * G.wind.dir, y);
      ctx.stroke();
    }
  }

  // fx texts
  for (const f of G.fx) {
    ctx.globalAlpha = Math.min(1, f.t);
    text(f.text, f.x, f.y, 20, f.color);
    ctx.globalAlpha = 1;
  }

  renderHUD();
  if (isTouchDevice && mode === "play") renderTouchUI();
}

function renderHUD() {
  const pad = 12;
  // score / depth
  ctx.fillStyle = "rgba(20,28,46,.55)";
  roundRect(pad, pad, 170, 58, 10); ctx.fill();
  text(STR.score + ": " + G.score, pad + 12, pad + 18, 16, "#f4efe6", "left");
  text(STR.depth + ": " + G.floors, pad + 12, pad + 42, 15, "#cdd6e6", "left");
  if (G.combo >= 2) text("×" + G.combo + " " + STR.combo, pad + 12, pad + 74, 14, "#ffd27a", "left");
  // harness hearts
  for (let i = 0; i < 3; i++) {
    text(i < G.harness ? "🧗" : "▫️", W - pad - 20 - i * 30, pad + 20, 20, "#fff", "center");
  }
  // stamina bar
  const bw = Math.min(220, W * 0.4);
  ctx.fillStyle = "rgba(20,28,46,.55)";
  roundRect(W - pad - bw, pad + 40, bw, 16, 8); ctx.fill();
  const frac = G.stamina / G.ch.stamMax;
  ctx.fillStyle = frac > 0.3 ? "#8ef0a0" : "#ff6e5a";
  roundRect(W - pad - bw + 2, pad + 42, (bw - 4) * frac, 12, 6); ctx.fill();
  // message
  if (G.msg) {
    ctx.fillStyle = "rgba(20,28,46,.65)";
    const tw = ctx.measureText(G.msg).width + 60;
    roundRect(W / 2 - tw / 2, H * 0.16, tw, 40, 10); ctx.fill();
    text(G.msg, W / 2, H * 0.16 + 20, 19, "#ff9a86");
  }
}

function renderTouchUI() {
  touchZones.length = 0;
  const bh = L.btnH, y = H - bh - 10;
  const bw = Math.min(W * 0.2, 110);
  const defs = [
    { cmd: "left", label: STR.left, x: 10 },
    { cmd: "right", label: STR.right, x: 20 + bw },
    { cmd: "brace", label: STR.brace, x: W - bw * 2 - 20 },
    { cmd: "wash", label: STR.wash, x: W - bw - 10 },
  ];
  for (const d of defs) {
    touchZones.push({ cmd: d.cmd, x: d.x, y, w: bw, h: bh });
    ctx.fillStyle = touchCmd.has(d.cmd) ? "rgba(255,160,90,.85)" : "rgba(30,40,62,.72)";
    roundRect(d.x, y, bw, bh, 14); ctx.fill();
    ctx.strokeStyle = "rgba(244,239,230,.5)"; ctx.lineWidth = 2;
    roundRect(d.x, y, bw, bh, 14); ctx.stroke();
    text(d.label, d.x + bw / 2, y + bh / 2, d.label.length > 2 ? 15 : 26, "#f4efe6");
  }
}

function renderTitle() {
  ctx.fillStyle = "rgba(20,28,46,.45)"; ctx.fillRect(0, 0, W, H);
  text(STR.title, W / 2, H * 0.3, Math.min(64, W * 0.12), "#f4efe6");
  text(STR.subtitle, W / 2, H * 0.3 + 52, 20, "#ffd27a");
  if (assetsReady < assetsTotal) {
    text("…" + Math.round(assetsReady / assetsTotal * 100) + "%", W / 2, H * 0.6, 18, "#cdd6e6");
  } else {
    const blink = ((performance.now() / 600) | 0) % 2 === 0;
    if (blink) text(STR.tapToStart, W / 2, H * 0.6, 22, "#f4efe6");
  }
  text(isTouchDevice ? STR.controlsTouch : STR.controls, W / 2, H * 0.88, 14, "#aeb8cc");
}

function renderSelect() {
  ctx.fillStyle = "rgba(20,28,46,.45)"; ctx.fillRect(0, 0, W, H);
  text(STR.choose, W / 2, H * 0.12, Math.min(32, W * 0.07), "#f4efe6");
  const cw = Math.min(W * 0.42, 280), gap = W * 0.04;
  const xs = [W / 2 - cw - gap / 2, W / 2 + gap / 2];
  const cy = H * 0.24, chh = H * 0.44;
  for (let i = 0; i < 2; i++) {
    const id = SEL[i], ch = CHARS[id], x = xs[i];
    ctx.fillStyle = i === selIdx ? "rgba(255,160,90,.28)" : "rgba(30,40,62,.6)";
    roundRect(x, cy, cw, chh, 16); ctx.fill();
    ctx.strokeStyle = i === selIdx ? "#ffb066" : "rgba(244,239,230,.25)";
    ctx.lineWidth = i === selIdx ? 4 : 2;
    roundRect(x, cy, cw, chh, 16); ctx.stroke();
    drawImgC(IMG[ch.img], x + cw / 2, cy + chh * 0.34, chh * 0.42, chh * 0.5);
    text(ch.name, x + cw / 2, cy + chh * 0.66, 24, "#f4efe6");
    // stat bars
    const stats = [[STR.statStamina, ch.stats.stam], [STR.statSpeed, ch.stats.speed], [STR.statWash, ch.stats.wash]];
    stats.forEach(([label, v], k) => {
      const sy = cy + chh * 0.74 + k * 20;
      text(label, x + 16, sy, 12, "#cdd6e6", "left");
      for (let b = 0; b < 5; b++) {
        ctx.fillStyle = b < v ? "#ffd27a" : "rgba(244,239,230,.18)";
        ctx.fillRect(x + cw - 16 - (5 - b) * 16, sy - 5, 12, 10);
      }
    });
  }
  text(CHARS[SEL[selIdx]].desc, W / 2, cy + chh + 34, 16, "#ffd27a");
  ctx.fillStyle = "rgba(255,160,90,.9)";
  const bw2 = 200, by = H * 0.78;
  roundRect(W / 2 - bw2 / 2, by, bw2, 52, 14); ctx.fill();
  text(STR.confirm, W / 2, by + 26, 22, "#232c3d");
  if (best > 0) text(STR.best + ": " + best, W / 2, H * 0.92, 15, "#aeb8cc");
}

function renderOver() {
  ctx.fillStyle = "rgba(20,28,46,.7)"; ctx.fillRect(0, 0, W, H);
  text(STR.gameOver, W / 2, H * 0.28, Math.min(44, W * 0.09), "#f4efe6");
  text(STR.fell, W / 2, H * 0.28 + 40, 16, "#cdd6e6");
  text(STR.score + ": " + G.score, W / 2, H * 0.46, 28, "#ffd27a");
  text(STR.windows + ": " + G.windows, W / 2, H * 0.46 + 38, 18, "#f4efe6");
  text(STR.floors + ": " + G.floors, W / 2, H * 0.46 + 66, 18, "#f4efe6");
  text(STR.best + ": " + best, W / 2, H * 0.46 + 94, 16, "#aeb8cc");
  const blink = ((performance.now() / 600) | 0) % 2 === 0;
  if (blink) text(STR.restart + " →", W / 2, H * 0.78, 22, "#8ef0a0");
}

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/* ============================== LOOP ============================== */
const STEP = 1000 / 60;
let acc = 0, last = performance.now(), paused = false, frames = 0, fpsAt = last;
addEventListener("blur", () => { paused = true; if (audioUnlocked) SND.music.pause(); });
addEventListener("focus", () => { paused = false; last = performance.now(); if (audioUnlocked) SND.music.play().catch(() => {}); });

const dev = new URLSearchParams(location.search).has("dev");
if (dev) document.getElementById("dev").style.display = "block";
resize();

function frame(now) {
  requestAnimationFrame(frame);
  if (paused) {
    ctx.fillStyle = "rgba(20,28,46,.6)"; ctx.fillRect(0, 0, W, H);
    text(STR.paused, W / 2, H / 2, 30);
    return;
  }
  acc += now - last; last = now;
  if (acc > 250) acc = 250;
  const cmds = commands();
  while (acc >= STEP) { update(STEP, cmds); acc -= STEP; }
  render();
  pointerTap = false;
  if (dev) {
    frames++;
    if (now - fpsAt >= 500) {
      document.getElementById("dev").textContent =
        Math.round(frames * 1000 / (now - fpsAt)) + " fps · rows " + (G ? G.rows.length : 0);
      frames = 0; fpsAt = now;
    }
  }
}
requestAnimationFrame(frame);
