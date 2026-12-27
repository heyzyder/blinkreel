// The smallest film: a ball, a shadow and a word.   blinkreel examples/hello.js hello.mp4
export default {
  width: 1080,
  height: 1920,
  fps: 60,
  duration: 4,
  fonts: [{family: "Rubik", weight: 900, file: "fonts/rubik-latin-900-normal.woff2"}],
  draw(ctx, t, {width: W, height: H}) {
    ctx.fillStyle = "#1b2fd6";
    ctx.fillRect(0, 0, W, H);
    const b = Math.abs(Math.sin(t * Math.PI)), y = 1250 - b * 620, flat = 1 + .25 * Math.max(0, 1 - b * 8);
    ctx.fillStyle = "rgba(0,0,40,.35)";
    ctx.beginPath();
    ctx.ellipse(W / 2, 1400, 170 * (1.2 - b * .6), 26, 0, 0, 7);
    ctx.fill();
    const g = ctx.createRadialGradient(W / 2 - 50, y - 60, 20, W / 2, y, 170);
    g.addColorStop(0, "#fff3b8");
    g.addColorStop(.5, "#ffc21a");
    g.addColorStop(1, "#ff7a1a");
    ctx.save();
    ctx.translate(W / 2, y + 150);
    ctx.scale(flat, 1 / flat);
    ctx.fillStyle = g;
    ctx.translate(-W / 2, -y - 150);
    ctx.beginPath();
    ctx.arc(W / 2, y, 150, 0, 7);
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = "#fff";
    ctx.font = "900 150px Rubik";
    ctx.textAlign = "center";
    ctx.fillText("hello", W / 2, 420);
  },
};
