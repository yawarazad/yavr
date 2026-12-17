// Layered contour lines and a striped setting sun.
const canvas = document.querySelector("canvas"),
  ctx = canvas.getContext("2d");
function draw() {
  const w = canvas.clientWidth,
    h = canvas.clientHeight,
    d = Math.min(devicePixelRatio, 2);
  canvas.width = w * d;
  canvas.height = h * d;
  ctx.scale(d, d);
  const mobile = w <= 800,
    x = w * (mobile ? 0.64 : 0.768),
    y = h * (mobile ? 0.47 : 0.428),
    r = Math.min(w * (mobile ? 0.25 : 0.133), h * 0.293);
  const glow = ctx.createRadialGradient(x, y, 0, x, y, r * 2.15);
  glow.addColorStop(0, "#ff532b77");
  glow.addColorStop(1, "#ff552200");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);
  for (let j = 1; j < 450; j++) {
    ctx.fillStyle = "rgba(255,215,180," + (j % 7) / 14 + ")";
    ctx.fillRect(
      w * ((j * 0.618) % 1),
      h * ((Math.sin(j * 88) + 1) / 2),
      1.2,
      1.2,
    );
  }
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.clip();
  let sky = ctx.createLinearGradient(0, y - r, 0, y + r);
  sky.addColorStop(0, "#ffd595");
  sky.addColorStop(0.5, "#ff6938");
  sky.addColorStop(1, "#d53218");
  ctx.fillStyle = sky;
  for (let j = 0; j < 55; j++)
    ctx.fillRect(
      x - r,
      y - r + (j * r) / 27,
      2 * r,
      (r / 27) * Math.min(1.04, 1.55 - j / 41),
    );
  ctx.restore();
  for (let j = 0; j < 104; j++) {
    const t = j / 103;
    ctx.beginPath();
    for (let a = 0; a <= w + 3; a += 3) {
      const u = (a - x) / r;
      const z =
        y +
        r *
          (0.31 +
            t * 2.45 +
            0.35 * Math.sin(3 * u + 4 * t) +
            0.14 * Math.sin(6 * u - 6 * t) +
            0.045 * Math.cos(14 * u + 4 * t) -
            0.7 * Math.exp(-((u - 1.16) ** 2) * 2) +
            0.17 * Math.cos(u * 2 - 8 * t));
      ctx.lineTo(a, z);
    }
    ctx.lineTo(w, h + 10);
    ctx.lineTo(0, h + 10);
    ctx.closePath();
    ctx.fillStyle = "#0c0e13";
    ctx.fill();
    ctx.lineWidth = 0.85;
    ctx.strokeStyle =
      "rgba(255," + (105 + t * 50) + ",65," + (0.93 - t * 0.6) + ")";
    ctx.stroke();
  }
  const shade = ctx.createLinearGradient(0, 0, mobile ? 0 : w, mobile ? h : 0);
  shade.addColorStop(0, "#0c0e13");
  shade.addColorStop(mobile ? 0.03 : 0.39, "#0c0e13");
  shade.addColorStop(mobile ? 0.3 : 0.615, "#0c0e1300");
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, w, h);
}
draw();
window.addEventListener("resize", draw);
