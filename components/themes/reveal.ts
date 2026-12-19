// One transient sheet over the mounted page. No DOM snapshots or WebGL.
let cancel: (() => void) | undefined;
export function reveal(mode?: string) {
  cancel?.();
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  if (reduced.matches || (mode !== "creative" && mode !== "sketch")) return;
  const sheet = document.createElement("canvas");
  const ctx = sheet.getContext("2d");
  if (!ctx) return;
  const scale = Math.min(1, 1400 / innerWidth);
  const w = (sheet.width = innerWidth * scale),
    h = (sheet.height = innerHeight * scale);
  sheet.dataset.reveal = mode;
  sheet.setAttribute("aria-hidden", "true");
  sheet.style.cssText =
    "position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:2147483646";
  const events = new AbortController();
  let frame = 0;
  function finish() {
    cancelAnimationFrame(frame);
    events.abort();
    sheet.remove();
    document.documentElement.classList.remove("studio-arrival");
    cancel = undefined;
  }
  cancel = finish;
  for (const event of [
    "pointerdown",
    "keydown",
    "scroll",
    "resize",
    "pagehide",
  ])
    window.addEventListener(event, finish, {
      signal: events.signal,
      passive: true,
    });
  reduced.addEventListener("change", finish, { signal: events.signal });
  const star = mode === "creative";
  const start = performance.now();
  const paper = ctx.createLinearGradient(0, 0, w, h);
  paper.addColorStop(0, "#33312e");
  paper.addColorStop(1, "#111312");
  const draw = (now: number) => {
    const t = Math.max(0, (now - start) / 950);
    if (t >= 1) return finish();
    ctx.save();
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = paper;
    ctx.fillRect(0, 0, w, h);
    const path = new Path2D();
    if (star) {
      ctx.translate(w * 0.55, h * 0.42);
      const r = 6 + Math.hypot(w, h) * 3 * t ** 3;
      path.moveTo(0, -r);
      for (const sign of [1, -1]) {
        path.quadraticCurveTo(sign * r * 0.08, -sign * r * 0.08, sign * r, 0);
        path.quadraticCurveTo(sign * r * 0.08, sign * r * 0.08, 0, sign * r);
      }
    } else {
      ctx.translate(w, 0);
      const r = 7 + Math.hypot(w, h) * 1.2 * t ** 1.35;
      path.moveTo(0, 0);
      for (let i = 0; i <= 540; i++) {
        const a = (i * Math.PI) / 1080;
        const d =
          r +
          Math.min(r / 42, 1) *
            (15 * Math.sin(i * 0.084 + t * 7) +
              7 * Math.sin(i * 0.26 - t * 15) +
              3 * Math.cos(i * 1.9) +
              2 * Math.sin(i * 7));
        const x = -Math.cos(a) * d,
          y = Math.sin(a) * d;
        path.lineTo(x, y);
        if (i % 5 === 0) {
          ctx.fillStyle = i % 3 ? "#ffbe76" : "#928a7a";
          ctx.fillRect(
            x + 20 * Math.sin(i + t * 17),
            y - 31 * Math.cos(i + t * 8),
            1.6,
            1.6,
          );
        }
      }
      path.lineTo(0, 0);
    }
    ctx.shadowColor = star ? "#c5ed40" : "#ff6900";
    ctx.shadowBlur = 18;
    ctx.strokeStyle = star ? "#e4ff89" : "#341706";
    ctx.lineWidth = star ? 4 : 18;
    ctx.stroke(path);
    ctx.strokeStyle = star ? "#efffc5" : "#ffbd65";
    ctx.lineWidth = 4;
    ctx.stroke(path);
    ctx.shadowBlur = 0;
    ctx.globalCompositeOperation = "destination-out";
    ctx.fill(path);
    ctx.restore();
    frame = requestAnimationFrame(draw);
  };
  if (star) document.documentElement.classList.add("studio-arrival");
  document.body.append(sheet);
  draw(start);
}
