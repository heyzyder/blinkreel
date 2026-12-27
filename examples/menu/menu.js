// A one-minute video for the screen in a café window. All of it is this file: change a word, a price or a colour and render again.
//   blinkreel examples/menu/menu.js menu.mp4
const TITLE = ["SUMMER", "MENU"], CAFE = "CORNER CAFE", LAST = ["OPEN", "TILL TEN"];
const DRINKS = [
  { name: ["ICED", "LATTE"], price: "4.50", ground: "#ff9e7d", type: "#fff3e2", top: "#fbe9d2", low: "#7a3f22", straw: "#e8402a" },
  { name: ["LEMON", "FIZZ"], price: "3.90", ground: "#2fb8a6", type: "#fff6c9", top: "#fff3a6", low: "#ffd21f", straw: "#ffffff", fruit: ["#ffd83a", "#fff2a8"], fizz: 1 },
  { name: ["ICED", "MATCHA"], price: "5.20", ground: "#f7b6cf", type: "#fffaf0", top: "#f6f3df", low: "#6fae3f", straw: "#2f6b3a" },
  { name: ["BLOOD", "ORANGE"], price: "4.80", ground: "#ffb52e", type: "#fff8e6", top: "#ffa23a", low: "#e0301e", straw: "#ffffff", fruit: ["#ff7a22", "#ffc07a"], fizz: 1 },
  { name: ["BERRY", "SODA"], price: "4.60", ground: "#6c5ce0", type: "#ffe3ee", top: "#ff9cc4", low: "#c21d63", straw: "#ffd23f", fruit: ["#8fd14f", "#e6f7b8"], fizz: 1 },
  { name: ["COLD", "BREW"], price: "4.20", ground: "#f0553c", type: "#ffe9cf", top: "#a8623a", low: "#2b1310", straw: "#ffd9a0" }
];
const OPEN = 6, EACH = 8, END = OPEN + EACH * DRINKS.length, LENGTH = END + 6;

const TAU = Math.PI * 2, clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x, mix = (a, b, k) => a + (b - a) * k, seg = (t, a, b) => clamp((t - a) / (b - a));
const out = (x) => 1 - (1 - x) ** 4, back = (x, s = 1.4) => 1 + (s + 1) * (x - 1) ** 3 + s * (x - 1) ** 2, rnd = (i) => { const x = Math.sin(i * 127.1) * 43758.5453; return x - Math.floor(x); };
const hex = (h, a) => `rgba(${parseInt(h.slice(1, 3), 16)},${parseInt(h.slice(3, 5), 16)},${parseInt(h.slice(5, 7), 16)},${a})`;

// a slice of fruit
function slice(c, x, y, r, turn, [skin, flesh]) {
  c.save(); c.translate(x, y); c.rotate(turn);
  c.fillStyle = skin; c.beginPath(); c.arc(0, 0, r, 0, TAU); c.fill();
  c.fillStyle = "#fffbe8"; c.beginPath(); c.arc(0, 0, r * .87, 0, TAU); c.fill();
  c.fillStyle = skin;
  for (let i = 0; i < 9; i++) { c.save(); c.rotate(i / 9 * TAU); c.beginPath(); c.moveTo(r * .1, 0); c.arc(0, 0, r * .78, -.29, .29); c.closePath(); c.fill(); c.fillStyle = flesh; c.beginPath(); c.moveTo(r * .22, 0); c.arc(0, 0, r * .66, -.17, .1); c.closePath(); c.fill(); c.fillStyle = skin; c.restore(); }
  c.restore();
}

// a tall glass, h high, standing on (x, y)
function glass(c, x, y, h, d, t, full = 1) {
  const w = h * .56, b = w * .78, r = h * .07, X = (v, k) => v * mix(b, w, k) / 2;  // k: 0 at the foot, 1 at the rim
  const wall = (inset) => { const T = -h + inset * .2, B = -inset; c.beginPath(); c.moveTo(-w / 2 + inset, T); c.lineTo(-b / 2 + inset, B - r); c.quadraticCurveTo(-b / 2 + inset + 2, B, -b / 2 + inset + r, B); c.lineTo(b / 2 - inset - r, B); c.quadraticCurveTo(b / 2 - inset - 2, B, b / 2 - inset, B - r); c.lineTo(w / 2 - inset, T); c.closePath(); };
  c.save(); c.translate(x, y);
  // its shadow on the table
  const s = c.createRadialGradient(0, 0, 0, 0, 0, w * .85); s.addColorStop(0, "rgba(40,10,30,.42)"); s.addColorStop(.55, "rgba(40,10,30,.2)"); s.addColorStop(1, "rgba(40,10,30,0)");
  c.save(); c.translate(w * .1, -h * .005); c.scale(1, .16); c.fillStyle = s; c.beginPath(); c.arc(0, 0, w * .85, 0, TAU); c.fill(); c.restore();
  const g = h * .035, level = -h * mix(.06, .86, full), half = X(1, -level / h) - g;
  // back of the glass
  wall(0); c.fillStyle = "rgba(255,255,255,.2)"; c.fill();
  // straw
  c.save(); c.translate(w * .06, -h * .08); c.rotate(.17); c.fillStyle = d.straw; c.beginPath(); c.roundRect(-h * .028, -h * 1.27, h * .056, h * 1.27, h * .02); c.fill(); c.fillStyle = "rgba(255,255,255,.35)"; c.fillRect(-h * .016, -h * 1.26, h * .012, h * 1.2); c.fillStyle = "rgba(0,0,0,.12)"; c.fillRect(h * .012, -h * 1.26, h * .016, h * 1.2); c.restore();
  // the drink
  c.save(); wall(g); c.clip();
  const q = c.createLinearGradient(0, level, 0, 0); q.addColorStop(0, d.top); q.addColorStop(.3, d.top); q.addColorStop(.72, d.low); q.addColorStop(1, d.low);
  const wave = (k) => level + Math.sin(k * 5 + t * 2.2) * h * .007 + Math.sin(k * 9 - t * 1.6) * h * .004;
  c.globalAlpha = .94; c.fillStyle = q; c.beginPath(); c.moveTo(-w, 0); for (let i = 0; i <= 24; i++) c.lineTo(mix(-w / 2, w / 2, i / 24), wave(i / 12 - 1)); c.lineTo(w, 0); c.closePath(); c.fill(); c.globalAlpha = 1;
  // clouds where the two colours meet
  for (let i = 0; i < 7; i++) { const u = rnd(i + 3), px = (u - .5) * w * .8 + Math.sin(t * .5 + i) * w * .05, py = level * (.36 + .3 * rnd(i + 20)) + Math.sin(t * .7 + i * 2) * h * .012, pr = h * (.1 + .08 * rnd(i + 40)), m = c.createRadialGradient(px, py, 0, px, py, pr); m.addColorStop(0, hex(i % 2 ? d.top : d.low, .55)); m.addColorStop(1, hex(i % 2 ? d.top : d.low, 0)); c.fillStyle = m; c.beginPath(); c.arc(px, py, pr, 0, TAU); c.fill(); }
  if (d.fruit) slice(c, -w * .14, level * .36 + Math.sin(t * .9) * h * .01, h * .13, t * .12, d.fruit);
  // ice
  for (let i = 0; i < 5; i++) {
    const a = w * (.27 - .02 * i), px = [-.2, .16, -.02, .22, -.22][i] * w + Math.sin(t * .8 + i * 1.7) * w * .012, py = level + [.03, .06, .2, .27, .29][i] * h + Math.sin(t * 1.3 + i * 2.1) * h * .008, turn = [.25, -.32, .12, .5, -.2][i] + Math.sin(t * .6 + i) * .05;
    c.save(); c.translate(px, py); c.rotate(turn);
    c.fillStyle = "rgba(255,255,255,.34)"; c.beginPath(); c.roundRect(-a / 2, -a / 2, a, a, a * .2); c.fill();
    c.fillStyle = "rgba(255,255,255,.3)"; c.beginPath(); c.roundRect(-a * .36, -a * .36, a * .72, a * .72, a * .14); c.fill();
    c.strokeStyle = "rgba(255,255,255,.75)"; c.lineWidth = h * .006; c.beginPath(); c.roundRect(-a / 2, -a / 2, a, a, a * .2); c.stroke();
    c.fillStyle = "rgba(255,255,255,.85)"; c.beginPath(); c.roundRect(-a * .34, -a * .36, a * .34, a * .09, a * .045); c.fill(); c.restore();
  }
  if (d.fizz) for (let i = 0; i < 34; i++) { const u = (rnd(i) + t * (.12 + .16 * rnd(i + 50))) % 1, px = (rnd(i + 90) - .5) * w * .72 + Math.sin(t * 3 + i) * w * .01, py = mix(-h * .05, level + h * .01, u), pr = h * mix(.004, .011, rnd(i + 130)); c.fillStyle = "rgba(255,255,255,.7)"; c.beginPath(); c.arc(px, py, pr, 0, TAU); c.fill(); }
  c.fillStyle = "rgba(255,255,255,.4)"; c.beginPath(); c.ellipse(0, level + h * .006, half, h * .018, 0, 0, TAU); c.fill();
  c.restore();
  // front of the glass: light on the left, a thin line on the right, drops of water
  c.save(); wall(0); c.clip();
  const l = c.createLinearGradient(-w / 2, 0, w / 2, 0); l.addColorStop(0, "rgba(255,255,255,.55)"); l.addColorStop(.09, "rgba(255,255,255,.1)"); l.addColorStop(.7, "rgba(255,255,255,0)"); l.addColorStop(1, "rgba(60,10,40,.2)"); c.fillStyle = l; c.fillRect(-w, -h * 1.1, 2 * w, h * 1.2);
  c.fillStyle = "rgba(255,255,255,.5)"; c.beginPath(); c.moveTo(-w * .4, -h * .92); c.lineTo(-w * .33, -h * .92); c.lineTo(-w * .275, -h * .16); c.lineTo(-w * .32, -h * .16); c.closePath(); c.fill();
  for (let i = 0; i < 22; i++) { const run = i % 5 ? 0 : ((t * .035 + rnd(i + 7)) % 1) * h * .3, px = (rnd(i + 200) - .5) * w * .84, py = -h * (.1 + .72 * rnd(i + 240)) + run, pr = h * mix(.005, .013, rnd(i + 280)); c.fillStyle = "rgba(255,255,255,.5)"; c.beginPath(); c.ellipse(px, py, pr * .85, pr, 0, 0, TAU); c.fill(); c.fillStyle = "rgba(255,255,255,.9)"; c.beginPath(); c.arc(px - pr * .3, py - pr * .3, pr * .3, 0, TAU); c.fill(); }
  c.restore();
  c.strokeStyle = "rgba(255,255,255,.85)"; c.lineWidth = h * .012; c.beginPath(); c.ellipse(0, -h, w / 2 - h * .006, h * .022, 0, 0, TAU); c.stroke();
  if (d.fruit) slice(c, w * .47, -h * .99, h * .15, .4 + Math.sin(t * 1.1) * .03, d.fruit);
  c.restore();
}

const font = (c, px) => c.font = `900 ${px}px Rubik`;
function fit(c, s, width, most) { font(c, 100); return Math.min(most, width / c.measureText(s).width * 100); }
function table(c, W, H, col, y) {
  c.fillStyle = col; c.fillRect(0, 0, W, H);
  const sun = c.createRadialGradient(W * .5, H * .42, 0, W * .5, H * .42, Math.max(W, H) * .62); sun.addColorStop(0, "rgba(255,255,255,.34)"); sun.addColorStop(1, "rgba(255,255,255,0)"); c.fillStyle = sun; c.fillRect(0, 0, W, H);
  c.fillStyle = "rgba(60,0,40,.13)"; c.fillRect(0, y, W, H - y); c.fillStyle = "rgba(255,255,255,.3)"; c.fillRect(0, y, W, Math.max(1, H * .004));
}
function badge(c, x, y, r, price, k, t) {
  c.save(); c.translate(x, y); c.rotate(-.14 + Math.sin(t * 1.4) * .03); c.scale(k, k); c.fillStyle = "#fffdf4"; c.beginPath();
  for (let i = 0; i <= 48; i++) { const a = i / 48 * TAU, q = r * (i % 2 ? .93 : 1.03); i ? c.lineTo(Math.cos(a) * q, Math.sin(a) * q) : c.moveTo(q, 0); }
  c.fill(); c.fillStyle = "#3a1026"; c.textAlign = "center"; font(c, r * .72); c.fillText(price, 0, r * .26); c.restore();
}

// The whole video at time t, drawn into a box of W x H. What comes after t is for the film about Blinkreel (../film), which shows this video being changed.
export function menu(c, W, H, t, { title = TITLE, tint = "#ff7f9f", caret = 0, wrong = 0, price } = {}) {
  const P = H > W, n = t < OPEN ? -1 : t < END ? Math.floor((t - OPEN) / EACH) : DRINKS.length;
  const slide = (from, until) => (1 - out(seg(t, from, from + .7))) * W - (seg(t, until - .35, until) ** 3) * W;
  c.save(); c.beginPath(); c.rect(0, 0, W, H); c.clip(); c.textBaseline = "alphabetic";
  if (n === -1 || n === DRINKS.length) {
    const first = n === -1, u = first ? t : t - END, words = first ? title : LAST, floor = H * (P ? .9 : .87); table(c, W, H, first ? tint : "#2fb8a6", floor);
    const lines = P ? [H * .19, H * .335] : [H * .37, H * .68], wide = P ? W * .88 : W * .62, most = P ? H * .15 : H * .31, left = P ? W * .06 : W * .05;
    const gh = P ? H * .42 : H * .6, spots = P ? [.22, .5, .78] : [.7, .92, .81];
    if (!P) [[1, 0], [5, 1], [3, 2]].forEach(([d, i]) => glass(c, W * spots[i], floor + (i === 2 ? H * .07 : H * .015), gh * (i === 2 ? 1 : .86) * mix(.6, 1, first ? 1 : back(seg(u, i * .1, .6 + i * .1))), DRINKS[d], t + i * 3));
    words.forEach((s, i) => {
      const px = fit(c, s, wide, most), y = lines[i] + (1 - (first && t >= 0 ? 1 : out(seg(u, i * .12, .6 + i * .12)))) * H * .3; font(c, px); c.textAlign = "left"; c.fillStyle = "#fffaf0"; c.fillText(s, left, y);
      if (wrong && i === 0) {  // the red line under a word that is spelt wrong
        const w = c.measureText(s).width * wrong, z = px * .055; c.strokeStyle = "#d4142a"; c.lineWidth = px * .05; c.lineCap = c.lineJoin = "round"; c.beginPath();
        for (let q = 0; q * z <= w; q++) q ? c.lineTo(left + q * z, y + px * .16 + (q % 2 ? -z : z) * .6) : c.moveTo(left, y + px * .16); c.stroke();
      }
      if (caret && i === 0) { const at = c.measureText(s.slice(0, caret)).width; c.fillStyle = "#3a1026"; c.fillRect(left + at - px * .02, y - px * .78, px * .045, px * .86); }
    });
    if (P) [[1, 0], [5, 2], [3, 1]].forEach(([d, i]) => glass(c, W * spots[i], floor + (i === 1 ? H * .035 : 0), gh * (i === 1 ? 1 : .84), DRINKS[d], t + i * 3));
    c.fillStyle = "#3a1026"; c.textAlign = "left"; font(c, P ? W * .052 : H * .05); c.fillText(CAFE, left + W * .004, P ? H * .075 : H * .1);
  } else {
    const d = DRINKS[n], a = OPEN + n * EACH, u = t - a, floor = H * (P ? .88 : .87); table(c, W, H, d.ground, floor);
    const off = slide(a, a + EACH), gh = P ? H * .48 : H * .7, big = d.name.map((s) => fit(c, s, P ? W * .9 : W * .47, P ? H * .16 : H * .32));
    c.fillStyle = d.type; c.textAlign = "left"; d.name.forEach((s, i) => { font(c, big[i]); c.fillText(s, W * .05 + off * (.35 + .2 * i), P ? H * (.17 + .13 * i) : H * (.42 + .32 * i)); });
    const gx = W * (P ? .5 : .77), lift = back(seg(u, .1, .8)); glass(c, gx + off * .9, floor + H * .035 + (1 - lift) * H * .4, gh, d, t + n * 5, mix(.45, 1, out(seg(u, .2, 1.8))));
    badge(c, P ? W * .17 : W * .595, P ? H * .425 : H * .715, P ? W * .125 : H * .115, n === 0 && price || d.price, Math.max(0, back(seg(u, .9, 1.35), 2)) * (1 - seg(t, a + EACH - .3, a + EACH)), t);
    for (let i = 0; i < DRINKS.length; i++) { c.fillStyle = hex(d.type, i === n ? 1 : .4); c.beginPath(); const s = P ? W * .012 : H * .01; c.arc(W * .06 + i * s * 4, H * .95, s, 0, TAU); c.fill(); }
  }
  c.restore();
}
export const make = (width, height) => ({
  width, height, fps: 60, duration: LENGTH,
  fonts: [{ family: "Rubik", weight: 900, file: "../fonts/rubik-latin-900-normal.woff2" }],
  cuts: [OPEN, ...DRINKS.map((_, i) => OPEN + (i + 1) * EACH)],
  draw: (c, t) => menu(c, width, height, t)
});
export default make(1920, 1080);
