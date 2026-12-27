// The same picture in any size: proves landscape, square and small films.  SIZE=1920x1080 FPS=30
const [W, H] = (globalThis.process?.env.SIZE || "1920x1080").split("x").map(Number), TAU = Math.PI * 2;
export default {
  width: W,
  height: H,
  fps: +(globalThis.process?.env.FPS || 60),
  duration: 4,
  fonts: [{family: "Rubik", weight: 900, file: "fonts/rubik-latin-900-normal.woff2"}],
  draw(c, t) {
    const g = c.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, "#ff6647");
    g.addColorStop(1, "#2438e8");
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
    for (let i = 0; i < 40; i++) {
      const a = i / 40 * TAU + t * .5, r = Math.min(W, H) * (.3 + .12 * Math.sin(i * 3 + t * 2));
      c.fillStyle = `hsl(${i * 9} 90% 60%)`;
      c.beginPath();
      c.arc(W / 2 + Math.cos(a) * r, H / 2 + Math.sin(a) * r, 24, 0, TAU);
      c.fill();
    }
    c.fillStyle = "#ffffff";
    c.fillRect(W - 40, H - 40, 40, 40);
    c.fillRect(0, 0, 40, 40);
    c.fillStyle = "#ffc62e";
    c.beginPath();
    c.moveTo(0, H);
    c.lineTo(120, H);
    c.lineTo(0, H - 120);
    c.fill();
    c.fillStyle = "#fff4e6";
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.font = `900 ${Math.round(Math.min(W, H) / 7)}px Rubik`;
    c.fillText(`${W}×${H}`, W / 2, H / 2);
    c.font = `900 ${Math.round(Math.min(W, H) / 14)}px Rubik`;
    c.fillText(t.toFixed(2) + " s", W / 2, H * .64);
  },
};
