// The film about Blinkreel: a typo, the wait, the way out of it. One video, the café menu from ../menu, stays in the picture from the first second to the last.
// Every picture waits for its word: film.words.js says when each one is spoken.
import { menu } from "../menu/menu.js";
import { FRAMES, USUAL, TIMES } from "./numbers.js";
import words from "./film.words.js";

const TAU = Math.PI * 2, clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x, mix = (a, b, k) => a + (b - a) * k, seg = (t, a, b) => clamp((t - a) / (b - a));
const io = (x) => x < .5 ? 8 * x ** 4 : 1 - (2 - 2 * x) ** 4 / 2, out = (x) => 1 - (1 - x) ** 4, back = (x, s = 1.3) => x <= 0 ? 0 : 1 + (s + 1) * (x - 1) ** 3 + s * (x - 1) ** 2;
const INK = "#1b1626", SOFT = "#77708a", GREY = "#d9d7e2", CARD = "#ffffff", TRACK = "#e8e6ef", SLOW = "#9a93ad", BLUE = "#2a1df0", DEEP = "#1c10b8", SUN = "#ffc61a", RED = "#d4142a", WHITE = "#ffffff";
const BIG = "900 $px \"Archivo X\"", UI = "500 $px Rubik", BOLD = "900 $px Rubik", MONO = "700 $px \"Geist M\"";

// at("wait") is the moment a word is said, at("wait", 2) the second time, at("wait", 1, 1) the end of it
const heard = {};
for (const [w, a, b] of words) (heard[w.toLowerCase().replace(/[^a-z]/g, "")] ||= []).push([a, b]);
const at = (w, n = 1, end = 0) => heard[w][n - 1][end], LAST = words.at(-1)[2];
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`, comma = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, ",");

export function make(W, H) {
  const P = H > W, pick = (a, b) => P ? b : a, cx = W / 2, M = pick(110, 70);
  const set = (c, font, px) => c.font = font.replace("$", px.toFixed(2)), width = (c, s, font, px) => (set(c, font, px), c.measureText(s).width), fit = (c, s, font, w, most) => Math.min(most, w / width(c, s, font, 100) * 100);
  const text = (c, s, x, y, font, px, col, align = "left", a = 1) => { if (a <= .004) return; c.save(); c.globalAlpha *= a; set(c, font, px); c.fillStyle = col; c.textAlign = align; c.textBaseline = "alphabetic"; c.fillText(s, x, y); c.restore(); };
  const box = (c, x, y, w, h, r, col) => { c.fillStyle = col; c.beginPath(); c.roundRect(x, y, w, h, r); c.fill(); };
  const card = (c, x, y, w, h, r, col = CARD, lift = 1) => { c.save(); c.shadowColor = "rgba(20,8,50,.28)"; c.shadowBlur = 54 * lift; c.shadowOffsetY = 20 * lift; box(c, x, y, w, h, r, col); c.restore(); };
  const bar = (c, x, y, w, h, k, col, track = TRACK) => { box(c, x, y, w, h, h / 2, track); if (k > 0) { c.save(); c.beginPath(); c.roundRect(x, y, w, h, h / 2); c.clip(); c.fillStyle = col; c.fillRect(x, y, w * k, h); c.restore(); } };
  const tick = (c, x, y, r, k, col, ink) => { if (k <= 0) return; c.save(); c.translate(x, y); c.scale(k, k); c.fillStyle = col; c.beginPath(); c.arc(0, 0, r, 0, TAU); c.fill(); c.strokeStyle = ink; c.lineWidth = r * .24; c.lineCap = c.lineJoin = "round"; c.beginPath(); c.moveTo(-r * .42, r * .04); c.lineTo(-r * .1, r * .36); c.lineTo(r * .46, -r * .32); c.stroke(); c.restore(); };
  // a line of big letters that rises into its place, and leaves upwards
  function headline(c, lines, t, from, until, y, col = INK, most = pick(104, 118)) {
    if (t < from || t > until + .3) return;
    const px = Math.min(...lines.map((s) => fit(c, s, BIG, W - 2 * M, most))), gone = seg(t, until, until + .28) ** 2;
    lines.forEach((s, i) => { const k = out(seg(t, from + i * .1, from + .45 + i * .1)), Y = y + i * px * 1.08; c.save(); c.beginPath(); c.rect(0, Y - px * .95, W, px * 1.25); c.clip(); text(c, s, cx, Y + px * 1.2 * (1 - k) - px * 1.3 * gone, BIG, px, col, "center"); c.restore(); });
  }

  // ------------------------------------------------------------------ when what happens
  const typo = at("typo"), wait = at("now") - .1, you = at("if") - .2, change = at("change") - .1, again = at("renders") - .05, list = at("new") - .25, tall1 = at("tall") - .05, ten = at("ten") - .05, why = at("why") - .2,
        opens = at("because") + .05, shot = at("screenshot") - .05, turn = at("blinkreel") - .2, skips = at("skips") - .05, straight = at("straight") - .1, comes = at("comes") - .05, same = at("same") - .25,
        go = at("computer", 1, 1) + .02, fix = at("typo", 2) - .25, colour = at("colour", 2) - .15, tall2 = at("tall", 2) - .15, name = at("blinkreel", 2) - .3, link = at("link") - .55, END = LAST + 3;

  // ------------------------------------------------------------------ the café video: where it is, how large, what it shows
  const wide = (x, y, w) => [x - w / 2, y - w * 9 / 32, w, w * 9 / 16];
  const PLACES = [  // from when, the place, the round of its corners
    [-9, [0, 0, W, H], 0],
    [wait, pick(wide(cx, 520, 1150), wide(cx, 900, 900)), 14],
    [you, pick(wide(1400, 520, 820), wide(cx, 1240, 900)), 14],
    [list, pick(wide(480, 400, 660), wide(cx, 420, 640)), 14],
    [opens - .15, pick(wide(cx, 520, 800), wide(cx, 800, 880)), 6],
    [turn - .1, pick(wide(cx, -400, 800), wide(cx, -400, 880)), 14]
  ];
  const TALLS = pick([480 - 146, 400 - 260, 292, 520], [cx - 132, 180, 264, 469]), CHAIN = pick(wide(1650, 660, 440), wide(360, 1530, 520)), SMALL = pick(wide(cx, 330, 640), wide(cx, 540, 860));
  const LARGE = pick(wide(cx, 430, 1130), wide(cx, 760, 940)), LARGET = pick([cx - 184, 104, 368, 654], [cx - 270, 300, 540, 960]);
  const between = (a, b, k) => a.map((v, i) => mix(v, b[i], k));
  function video(c, t) {
    let r = PLACES[0][1], q = 0, squash = 1, lift = 1, T = 2 + t * .55, o = {};
    for (const [a, p, e] of PLACES) if (t > a) { const k = io(seg(t, a, a + .7)); r = between(r, p, k); q = mix(q, e, k); }
    const flip = (from, a, b) => { const k = seg(t, from, from + .5); squash = Math.abs(Math.cos(k * Math.PI)); return k < .5 ? a : b; };
    if (t < you) {  // the typo
      const typed = t >= typo; T = 2 + t * .5; o = { title: [typed ? "SUMMER" : "SUMER", "MENU"], caret: t > typo - .7 && t < wait + .4 && (t < typo - .1 || t > typo + .35 ? Math.sin(t * 11) > -.35 : 1) ? (typed ? 3 : 2) : 0, wrong: typed ? 0 : out(seg(t, .15, .6)) };
    } else if (t < list) { T = 7.6 + (t - you) * .4; o = { price: t < change + .25 ? "4.50" : "4.80" }; }
    else if (t < opens - .15) { T = 2 + (t - list) * .5; o = { tint: t < list + .7 ? "#ff7f9f" : "#8a6bff" }; if (t > tall1) r = flip(tall1, r, TALLS); if (t > why - .1) { const k = io(seg(t, why - .1, why + .4)); r = [r[0] - k * W, r[1], r[2], r[3]]; } }
    else if (t < comes) { const n = shots(t); T = 14.4 + n * .9; o = {}; if (t > turn + .7) return; }
    else if (t < same) { const k = back(seg(t, comes, comes + .45)); r = CHAIN; squash = k; T = 9 + (t - comes) * .45; o = { price: "4.80" }; if (k < .02) return; q = 14; }
    else if (t < name + .1) {
      r = between(CHAIN, SMALL, io(seg(t, same, same + .6))); r = between(r, LARGE, io(seg(t, fix - .1, fix + .5))); q = 14; T = t < fix ? 9 + (t - comes) * .45 : 2 + (t - fix) * .5; o = { price: "4.80" };
      if (t >= fix) o = { title: [t < fix + .75 ? "SUMER" : "SUMMER", "MENU"], caret: t < fix + 1.2 ? (t < fix + .75 ? 2 : 3) : 0, wrong: t < fix + .75 ? 1 : 0, tint: t < colour + .3 ? "#ff7f9f" : "#ff9a1f" };
      if (t > tall2) r = flip(tall2, r, LARGET);
      const g = seg(t, name - .35, name + .1) ** 3; r = [r[0], r[1] - g * H, r[2], r[3]];
    } else return;
    c.save(); c.translate(r[0] + r[2] / 2, r[1] + r[3] / 2); c.scale(t > comes && t < same ? squash : Math.max(.004, squash), t > comes && t < same ? squash : 1); c.translate(-r[2] / 2, -r[3] / 2);
    if (q > .5) card(c, 0, 0, r[2], r[3], q, INK, .8);
    c.beginPath(); c.roundRect(0, 0, r[2], r[3], q); c.clip(); menu(c, r[2], r[3], T, o); c.restore();
  }

  // ------------------------------------------------------------------ hook: one letter, then the bar
  function hook(c, t) {
    const k = out(seg(t, wait + .2, wait + .8)), gone = io(seg(t, you, you + .5)); if (k <= 0 || gone >= 1) return;
    const [x, y, w, h] = PLACES[1][1], pad = 30, foot = pick(176, 210), dy = (1 - k) * 90 + gone * H;
    c.save(); c.globalAlpha = k; c.translate(0, dy); card(c, x - pad, y - pad, w + 2 * pad, h + foot + 2 * pad, 30);
    const p = .006 + .011 * seg(t, wait + .6, you + .5); text(c, `Rendering ${Math.floor(p * 100)} %`, x + 6, y + h + pick(74, 82), UI, pick(44, 46), INK); text(c, `${clock(USUAL - Math.max(0, t - wait - .6))} left`, x + w - 6, y + h + pick(74, 82), BOLD, pick(44, 46), INK, "right"); bar(c, x, y + h + pick(108, 120), w, pick(44, 52), p, SLOW); c.restore();
  }
  // ------------------------------------------------------------------ problem 1: code, a change, everything again
  const K = "#8b3ff0", S = "#1b1626", N = "#c2410c";
  const LINES = [[[K, "title"], [S, "("], [N, "\"SUMMER MENU\""], [S, ")"]], [[K, "color"], [S, "("], [N, "\"#ff7f9f\""], [S, ")"]], [[S, ""]], [[K, "drink"], [S, "("], [N, "\"ICED LATTE\""], [S, ", "], [N, "$"], [S, ")"]], [[K, "drink"], [S, "("], [N, "\"LEMON FIZZ\""], [S, ", 3.90)"]], [[K, "drink"], [S, "("], [N, "\"ICED MATCHA\""], [S, ", 5.20)"]], [[K, "drink"], [S, "("], [N, "\"COLD BREW\""], [S, ", 4.20)"]]];
  function problem(c, t) {
    const k = out(seg(t, you + .05, you + .6)), gone = io(seg(t, list - .25, list + .15)); if (k <= 0 || gone >= 1) return;
    const x = pick(100, 90), y = pick(250, 420), w = pick(840, 900), h = pick(540, 500), px = pick(39, 41), lead = pick(62, 58), left = -(1 - k) * W - gone * W;
    c.save(); c.translate(left, 0); card(c, x, y, w, h, 24); [RED, SUN, "#19b88a"].forEach((q, i) => { c.fillStyle = q; c.beginPath(); c.arc(x + 38 + i * 30, y + 36, 9, 0, TAU); c.fill(); }); text(c, "menu.js", x + w / 2, y + 46, UI, 28, SOFT, "center");
    const done = t > change + .25; let left_ = seg(t, you + .4, at("ai") + .2) * LINES.reduce((m, l) => m + l.reduce((q, [, s]) => q + (s === "$" ? 4 : s.length), 0), 0);
    LINES.forEach((l, i) => { let X = x + 44; const Y = y + 118 + i * lead; for (const [col, s0] of l) { const s = (s0 === "$" ? (done ? "4.80" : "4.50") : s0).slice(0, Math.max(0, Math.floor(left_))); left_ -= s0 === "$" ? 4 : s0.length; if (s0 === "$") { const q = back(seg(t, change, change + .35)); if (q > 0) box(c, X - 10, Y - px * .92, (px * .6 * 4 + 20) * q, px * 1.24, 10, SUN); } text(c, s, X, Y, MONO, px, s0 === "$" ? INK : col); X += s.length * px * .6; } });
    c.restore();
    // the message to the AI
    const m = back(seg(t, at("ai") - .15, at("ai") + .3), 1.1); if (m > 0 && gone < 1) { const s = "Make a summer menu video", bw = width(c, s, UI, 38) + 150, bx = pick(100, 90) + left, by = pick(110, 270); c.save(); c.translate(bx + 60, by + 50); c.scale(m, m); c.translate(-60, -50); card(c, 0, 0, bw, 96, [48, 48, 48, 12], BLUE, .7); c.fillStyle = SUN; c.beginPath(); c.arc(50, 48, 32, 0, TAU); c.fill(); text(c, "AI", 50, 61, BOLD, 34, INK, "center"); text(c, s, 102, 61, UI, 38, WHITE); c.restore(); }
    // and the bar begins again
    const b = out(seg(t, at("know") - .2, at("know") + .3)), bx = pick(100, 90), bw = W - 2 * bx, by = pick(890, 1590), p = t < again ? mix(.86, .97, seg(t, at("know"), again)) : mix(.97, 0, io(seg(t, again, again + .3))) + .006 * seg(t, again + .4, list);
    c.save(); c.globalAlpha = b * (1 - gone); text(c, t < again ? "Rendering" : "Rendering the whole video again", bx + 6, by - 26, UI, pick(44, 46), INK); text(c, `${Math.floor(p * 100)} %`, bx + bw - 6, by - 26, UI, pick(44, 46), SOFT, "right"); bar(c, bx, by, bw, pick(50, 56), p, SLOW, WHITE); c.restore();
  }
  // ------------------------------------------------------------------ problem 2: ten changes
  const ROWS = ["Fix the typo", "New colour", "Tall version", "New price", "Bigger title", "Other font", "Slower intro", "Swap two drinks", "Square version", "Shorter ending"];
  const START = ROWS.map((_, i) => i === 0 ? list + .3 : i === 1 ? list + .55 : i === 2 ? tall1 : ten + (i - 3) * .13);
  function changes(c, t) {
    if (t < list || t > why + .4) return;
    const gone = io(seg(t, why - .1, why + .35)), x = pick(960, 70), w = pick(850, 940), h = pick(74, 84), gap = pick(14, 14), y = pick(108, 930);
    c.save(); c.translate(gone * W, 0);
    ROWS.forEach((s, i) => { const k = back(seg(t, START[i], START[i] + .35), 1); if (k <= 0) return; const Y = y + i * (h + gap); c.save(); c.globalAlpha = clamp(k); c.translate((1 - k) * 160, 0); box(c, x, Y, w, h, 18, WHITE); text(c, s, x + 28, Y + h * .64, UI, pick(38, 42), INK); bar(c, x + w * .47, Y + h / 2 - 11, w * .33, 22, 1 * seg(t, START[i] + .1, START[i] + .9), SLOW); text(c, clock(USUAL), x + w - 28, Y + h * .64, BOLD, pick(38, 42), INK, "right"); c.restore(); });
    c.restore();
    // all of it added up
    const sum = START.reduce((m, a) => m + USUAL * io(seg(t, a + .1, a + .9)), 0), X = pick(480, cx), Y = pick(880, 855), px = pick(190, 150);
    c.save(); c.translate(-gone * W, 0); text(c, "Time spent waiting", X, pick(720, 742), UI, pick(44, 42), INK, "center", out(seg(t, list + .3, list + .6))); const s = clock(sum); text(c, s, X, Y, BIG, px, t > at("twenty") - .05 ? RED : INK, "center", out(seg(t, list + .3, list + .6))); c.restore();
  }
  // ------------------------------------------------------------------ why: a photograph of every frame
  const TAKE = [shot, at("every", 2) - .02], RUN = at("single") - .3, shots = (t) => TAKE.filter((q) => t >= q).length + Math.max(0, Math.floor((t - RUN) * 7));
  function reason(c, t) {
    headline(c, ["WHY SO SLOW?"], t, why, turn - .05, pick(150, 290));
    const k = out(seg(t, opens, opens + .5)), gone = seg(t, turn - .05, turn + .35) ** 2; if (k <= 0 || gone >= 1) return;
    const [x, y, w, h] = PLACES[4][1], top = 74;
    c.save(); c.translate(0, -gone * H); c.globalAlpha = k; card(c, x - 14, y - top, w + 28, h + top + 14, 22); [0, 1, 2].forEach((i) => { c.fillStyle = "#cfccd9"; c.beginPath(); c.arc(x + 20 + i * 30, y - top / 2, 9, 0, TAU); c.fill(); }); box(c, x + 116, y - top + 14, w - 136, 46, 23, TRACK); text(c, "browser", x + 146, y - top + 47, UI, 30, SOFT); c.restore();
  }
  function camera(c, t) {
    if (t < opens || t > turn + .4) return;
    const [x, y, w, h] = PLACES[4][1], gone = seg(t, turn - .05, turn + .35) ** 2, k = out(seg(t, shot - .45, shot - .05)), n = shots(t); if (k <= 0) return;
    c.save(); c.translate(0, -gone * H);
    // the corners of the finder, and a soft white blink inside the picture only
    const since = n && n <= 2 ? t - TAKE[n - 1] : 1, m = mix(-70, 26, k) + 10 * (1 - out(clamp(since / .25))), l = 60; c.strokeStyle = RED; c.lineWidth = 9; c.lineCap = "round"; for (const [a, b, u, v] of [[x + m, y + m, 1, 1], [x + w - m, y + m, -1, 1], [x + m, y + h - m, 1, -1], [x + w - m, y + h - m, -1, -1]]) { c.beginPath(); c.moveTo(a + u * l, b); c.lineTo(a, b); c.lineTo(a, b + v * l); c.stroke(); }
    if (since < .25) { c.fillStyle = `rgba(255,255,255,${(.4 * (1 - since / .25)).toFixed(3)})`; c.fillRect(x, y, w, h); }
    c.restore();
    // the prints: the newest on the right, the row moves on to the left
    const pw = pick(230, 300), ph = pw * 9 / 16, step = pw + 24, Y = pick(828, 1150) + gone * 400, edge = pick(cx + 415, cx + 440), slide = TAKE.reduce((s, a, i) => s + (i ? io(seg(t, a, a + .25)) : 0), 0) + Math.max(0, (t - RUN) * 7);
    c.save(); c.beginPath(); c.rect(0, Y - 20, W, ph + 60); c.clip();
    for (let i = Math.max(0, n - 12); i < n; i++) { const X = edge - pw - (slide - i) * step, q = i < 2 ? back(seg(t, TAKE[i], TAKE[i] + .3), 1) : 1; if (X < -pw || X > W) continue; c.save(); c.translate(X + pw / 2, Y + ph / 2); c.scale(q, q); c.fillStyle = WHITE; c.fillRect(-pw / 2 - 8, -ph / 2 - 8, pw + 16, ph + 16); c.beginPath(); c.rect(-pw / 2, -ph / 2, pw, ph); c.clip(); c.translate(-pw / 2, -ph / 2); menu(c, pw, ph, 14.4 + (i + 1) * .9, {}); c.restore(); }
    c.restore();
    const f = seg(t, RUN, turn - .3), count = n <= 2 ? n : Math.round(2 + (FRAMES - 2) * f * f), a = out(seg(t, shot, shot + .3)) * (1 - gone);
    text(c, `${comma(count)} screenshot${count === 1 ? "" : "s"}`, cx, pick(1040, 1480), BIG, pick(58, 78), INK, "center", a);
  }

  // ------------------------------------------------------------------ the solution
  const BOXES = pick([[270, 660], [730, 660], [1190, 660], [1650, 660]], [[360, 600], [360, 910], [360, 1220], [360, 1530]]), BW = pick(390, 520), BH = pick(270, 236);
  const mini = {
    code(c) { [[0, .5, K], [1, .7, N], [1, .55, INK], [1, .64, N], [0, .3, K]].forEach(([q, w, col], i) => box(c, -BW * .32 + q * 26, -66 + i * 29, BW * .6 * w, 15, 7, col)); },
    browser(c) { c.fillStyle = TRACK; c.fillRect(-BW / 2, -BH / 2 + 24, BW, 40); [0, 1, 2].forEach((i) => { c.fillStyle = "#bdb8ca"; c.beginPath(); c.arc(-BW / 2 + 30 + i * 26, -BH / 2 + 44, 8, 0, TAU); c.fill(); }); box(c, -BW * .34, -8, BW * .68, 20, 10, TRACK); box(c, -BW * .34, 30, BW * .5, 20, 10, TRACK); },
    camera(c) { box(c, -80, -46, 160, 108, 20, SOFT); box(c, -34, -68, 68, 36, 10, SOFT); c.fillStyle = CARD; c.beginPath(); c.arc(0, 8, 38, 0, TAU); c.fill(); c.fillStyle = SOFT; c.beginPath(); c.arc(0, 8, 22, 0, TAU); c.fill(); },
    chip(c) { c.fillStyle = INK; for (let i = 0; i < 5; i++) { c.fillRect(-52 + i * 23, -84, 11, 168); c.fillRect(-84, -52 + i * 23, 168, 11); } box(c, -66, -66, 132, 132, 16, INK); box(c, -36, -36, 72, 72, 10, SUN); }
  };
  function station(c, [x, y], art, label, k, fall = 0, tilt = 0, col = CARD) {
    if (k <= 0 || fall >= 1) return;
    c.save(); c.translate(x, y + fall * fall * H * .9); c.rotate(tilt * fall); c.scale(k, k); card(c, -BW / 2, -BH / 2, BW, BH, 26, col, .8); c.save(); c.beginPath(); c.roundRect(-BW / 2, -BH / 2, BW, BH, 26); c.clip(); art?.(c); c.restore(); c.restore();
    if (!fall) text(c, label, x + pick(0, BW / 2 + 30), y + pick(BH / 2 + 62, 14), UI, pick(38, 40), WHITE, pick("center", "left"), clamp(k));
  }
  function solution(c, t) {
    if (t < turn || t > same + .4) return;
    const gone = io(seg(t, same - .05, same + .35)), px = fit(c, "BLINKREEL", BIG, W - 2 * M, 300), up = io(seg(t, skips - .15, skips + .3)), size = mix(px, pick(130, 124), up), y = mix(H / 2 + px * .35, pick(270, 320), up);
    c.save(); c.globalAlpha = 1 - gone; const k = out(seg(t, turn + .12, turn + .6)); c.save(); c.beginPath(); c.rect(0, y - size, W, size * 1.3); c.clip(); text(c, "BLINKREEL", cx, y + (1 - k) * size * 1.2, BIG, size, SUN, "center"); c.restore();
    const s = (i) => back(seg(t, skips + .1 + i * .05, skips + .45 + i * .05), 1), drop = at("browser", 2, 1) - .1, f1 = seg(t, drop, drop + .75), f2 = seg(t, drop + .1, drop + .85), mid = [(BOXES[1][0] + BOXES[2][0]) / 2, (BOXES[1][1] + BOXES[2][1]) / 2], g = back(seg(t, straight, straight + .45), 1.3);
    // the way from the code to the video
    const [a, b] = [BOXES[0], BOXES[3]], run = seg(t, straight, comes + .1), way = (k) => pick([mix(a[0], b[0], k), a[1]], [a[0], mix(a[1], b[1], k)]);
    if (run > 0) { c.strokeStyle = SUN; c.lineWidth = 14; c.lineCap = "round"; c.beginPath(); c.moveTo(...way(0)); c.lineTo(...way(io(run))); c.stroke(); }
    station(c, BOXES[0], mini.code, "your code", s(0)); station(c, BOXES[1], mini.browser, "browser", s(1), f1, -.3); station(c, BOXES[2], mini.camera, "screenshots", s(2), f2, .35);
    station(c, mid, mini.chip, "graphics card", g);
    const e = clamp(s(3)); if (e > 0) { const [x, Y] = b; c.save(); c.globalAlpha *= e * (t < comes ? 1 : 0); c.setLineDash([18, 16]); c.lineWidth = 5; c.strokeStyle = "rgba(255,255,255,.55)"; c.beginPath(); c.roundRect(CHAIN[0], CHAIN[1], CHAIN[2], CHAIN[3], 14); c.stroke(); c.restore(); text(c, "your video", x + pick(0, BW / 2 + 30), Y + pick(BH / 2 + 62, 14), UI, pick(38, 40), WHITE, pick("center", "left"), e); }
    c.restore();
  }
  // ------------------------------------------------------------------ proof: the same video, both ways, in real time
  function proof(c, t) {
    if (t < same || t > fix + .3) return;
    const k = out(seg(t, same + .3, same + .75)) * (1 - seg(t, fix - .1, fix + .2)), x = M, w = W - 2 * M, h = pick(76, 96), y1 = pick(640, 1010), y2 = pick(860, 1330), run = t - go;
    c.save(); c.globalAlpha = k; text(c, "1 minute of video", cx, pick(100, 230), UI, pick(48, 56), WHITE, "center");
    text(c, "The usual way", x + 6, y1 - 26, UI, pick(46, 52), WHITE); text(c, run > 0 ? `${Math.floor(USUAL / 60)} min ${USUAL % 60} s` : "", x + w - 6, y1 - 26, UI, pick(46, 52), "rgba(255,255,255,.75)", "right"); bar(c, x, y1, w, h, clamp(run / USUAL), "#b9b2ff", "rgba(255,255,255,.2)");
    text(c, "Blinkreel", x + 6, y2 - 26, BOLD, pick(46, 52), SUN); text(c, run >= 1 ? "1 second" : "", x + w - 6, y2 - 26, BOLD, pick(46, 52), SUN, "right"); bar(c, x, y2, w, h, clamp(run), SUN, "rgba(255,255,255,.2)");
    const q = back(seg(run, 1, 1.35), 1.4); if (q > 0) { c.save(); c.translate(cx, pick(1022, 1590)); c.scale(q, q); text(c, `${TIMES}× FASTER`, 0, 0, BIG, pick(84, 104), WHITE, "center"); c.restore(); }
    c.restore();
  }
  // ------------------------------------------------------------------ and so: three changes, three seconds
  const THREE = [["Typo", fix + .75, at("done", 1)], ["Colour", colour + .15, at("done", 2)], ["Tall version", tall2 + .2, at("done", 3)]];
  function three(c, t) {
    if (t < fix || t > name + .2) return;
    const k = out(seg(t, fix + .1, fix + .5)) * (1 - seg(t, name - .3, name)), gap = 40, w = pick((W - 2 * M - 2 * gap) / 3, W - 2 * M), y = pick(880, 1400);
    c.save(); c.globalAlpha = k;
    THREE.forEach(([s, a, b], i) => { const x = pick(M + i * (w + gap), M), Y = y + pick(0, i * 140), p = clamp((t - (b - 1)) / 1), on = t >= a - .2 ? 1 : .45, d = back(seg(t, b, b + .3), 1.8); text(c, s, x + 6, Y - 24, BOLD, pick(42, 48), WHITE, "left", on); bar(c, x, Y, w, pick(44, 44), t < b - 1 ? 0 : p, SUN, "rgba(255,255,255,.2)"); text(c, "1 second", x + w - 70, Y - 24, UI, pick(36, 44), SUN, "right", clamp(d)); tick(c, x + w - 30, Y - pick(38, 40), 27, d, SUN, BLUE); });
    c.restore();
  }
  // ------------------------------------------------------------------ what to do now
  function ending(c, t) {
    if (t < name) return;
    const px = fit(c, "BLINKREEL", BIG, W - 2 * M, 250), y = pick(370, 560), k = out(seg(t, name + .1, name + .6)); c.save(); c.beginPath(); c.rect(0, y - px, W, px * 1.3); c.clip(); text(c, "BLINKREEL", cx, y + (1 - k) * px * 1.2, BIG, px, SUN, "center"); c.restore();
    text(c, "Free and open source", cx, y + pick(100, 110), UI, pick(64, 70), WHITE, "center", out(seg(t, at("free") - .1, at("free") + .3)));
    const q = back(seg(t, at("give") - .1, at("give") + .4), 1), w = pick(1500, 940), h = pick(270, 420), x = cx - w / 2, Y = pick(610, 900); if (q <= 0) return;
    c.save(); c.translate(cx, Y + h / 2); c.scale(q, q); c.translate(-cx, -Y - h / 2); card(c, x, Y, w, h, 44); text(c, "Tell your AI:", x + 54, Y + pick(84, 92), UI, pick(46, 50), SOFT);
    const url = out(seg(t, link, link + .5)), mark = io(seg(t, link + .1, link + .7));
    if (P) { text(c, "Make my video with", x + 54, Y + 176, UI, 56, INK); const s = fit(c, "github.com/heyzyder/", MONO, w - 108, 90); box(c, x + 40, Y + 206, (w - 80) * mark, 176, 20, SUN); text(c, "github.com/heyzyder/", x + 54, Y + 276, MONO, s, INK, "left", url); text(c, "blinkreel", x + 54, Y + 354, MONO, s, INK, "left", url); }
    else { text(c, "Make my video with", x + 54, Y + 188, UI, 54, INK); const u = "github.com/heyzyder/blinkreel", l = x + 54 + width(c, "Make my video with ", UI, 54) + 12, s = fit(c, u, MONO, x + w - l - 70, 54); box(c, l - 14, Y + 126, (width(c, u, MONO, s) + 28) * mark, 88, 18, SUN); text(c, u, l, Y + 188, MONO, s, INK, "left", url); }
    c.restore();
  }

  function draw(c, t) {
    // two grounds only: grey while one waits, blue with Blinkreel. The change is a single, slow movement
    c.fillStyle = GREY; c.fillRect(0, 0, W, H);
    const b = io(seg(t, turn - .25, turn + .45));
    if (t < turn + .5) { hook(c, t); problem(c, t); reason(c, t); video(c, t); camera(c, t); changes(c, t); }
    if (b > 0) { const y = H * (1 - b); c.fillStyle = BLUE; c.fillRect(0, y, W, H); const g = c.createRadialGradient(cx, y + H * .45, 0, cx, y + H * .45, Math.max(W, H) * .7); g.addColorStop(0, "rgba(110,120,255,.35)"); g.addColorStop(1, "rgba(28,16,184,.5)"); c.fillStyle = g; c.fillRect(0, y, W, H); }
    if (t >= turn) { solution(c, t); proof(c, t); if (t >= comes) video(c, t); three(c, t); ending(c, t); }
  }
  return {
    width: W, height: H, fps: 60, frames: Math.round(END * 60), audio: "film.flac", cuts: [], draw,
    fonts: [{ family: "Archivo X", weight: 900, file: "../fonts/archivo-expanded-black.ttf" }, { family: "Rubik", weight: 500, file: "../fonts/rubik-latin-500-normal.woff2" }, { family: "Rubik", weight: 900, file: "../fonts/rubik-latin-900-normal.woff2" }, { family: "Geist M", weight: 700, file: "../fonts/geist-mono-bold.ttf" }]
  };
}
export default make(1920, 1080);
