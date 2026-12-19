import * as T from "three";
import { createAutoRickshaw } from "./vehicle";

export function mountViewer(
  canvas: HTMLCanvasElement,
  ad: HTMLCanvasElement,
  ready: (show: boolean) => void,
) {
  const context = canvas.getContext("webgl2", {
    alpha: true,
    antialias: true,
    // The showroom is deliberately on-demand. Preserve the last completed
    // frame between interactions instead of clearing to black while idle.
    preserveDrawingBuffer: true,
    failIfMajorPerformanceCaveat: true,
  });
  if (!context) throw Error("Use static view");
  const renderer = new T.WebGLRenderer({
    canvas,
    context,
    alpha: true,
    antialias: true,
    preserveDrawingBuffer: true,
  });
  renderer.setClearColor(0x000000, 0);
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(32, 1.6, 0.01, 40);
  const texture = new T.CanvasTexture(ad);
  texture.colorSpace = T.SRGBColorSpace;
  const small = innerWidth < 760;
  const { group, shell } = createAutoRickshaw(texture, small);
  const key = new T.DirectionalLight(0xfff4dc, 2.3),
    edge = new T.DirectionalLight(0xd6f0ff, 1.9);
  key.position.set(3, 5, 4);
  edge.position.set(-3, 2, -4);
  scene.add(group, key, edge, new T.HemisphereLight(0xfffdf7, 0x86817b, 1.65));
  const eye = new T.Vector3(4.1, 1.87, -2.2),
    target = new T.Vector3(0, 0.84, 0);
  camera.position.copy(eye);
  let frame = 0,
    visible = true,
    start = 0,
    view = 0,
    angle = 0.69,
    drag: number | undefined,
    ratio = small ? 1.15 : 1.5;
  const from = eye.clone(),
    aim = target.clone(),
    oldAim = aim.clone();
  let fov = 30,
    oldFov = 30;
  function render(now: number) {
    frame = 0;
    if (!visible || document.hidden || renderer.getContext().isContextLost())
      return;
    const u = Math.min(1, (now - start) / 470),
      k = u * u * (3 - 2 * u);
    camera.position.lerpVectors(from, eye, k);
    aim.lerpVectors(oldAim, target, k);
    camera.fov = T.MathUtils.lerp(oldFov, fov, k);
    camera.lookAt(aim);
    camera.updateProjectionMatrix();
    const begin = performance.now();
    renderer.render(scene, camera);
    if (
      u < 1 &&
      now - start > 100 &&
      performance.now() - begin > 24 &&
      ratio > 1
    ) {
      ratio = 1;
      renderer.setPixelRatio(1);
    }
    canvas.dataset.stats =
      renderer.info.render.triangles + " / " + renderer.info.render.calls;
    ready(true);
    if (u < 1) wake();
  }
  function wake() {
    if (!frame && visible && !document.hidden)
      frame = requestAnimationFrame(render);
  }
  function move(index: number, immediate = false) {
    view = index;
    const [x, y, z, h, f] = [
      // Nose points +Z, so this angle shows the enclosure back/edge rather
      // than advertising toward people outside the passenger entrance.
      [3.8 * Math.cos(angle), 1.58, 3.8 * Math.sin(angle), 0.84, 35],
      // Rear-bench eye point, looking forward at the internal partition.
      [0, 1.16, -0.88, 1.13, 38],
      // Passenger-side close view of the actual mounted 16:9 display.
      [0.12, 1.075, -0.47, 1.07, 34],
      // Inspect the mounting arrangement without removing the roof.
      [0.82, 1.24, -0.58, 1.06, 38],
    ][index];
    from.copy(camera.position);
    oldAim.copy(aim);
    oldFov = camera.fov;
    shell.visible = true;
    eye.set(x, y, z);
    target.set(0, h, 0);
    fov = f;
    start = performance.now() - (immediate ? 500 : 0);
    wake();
  }
  function resize() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setPixelRatio(Math.min(devicePixelRatio, ratio));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    wake();
  }
  const events = new AbortController(),
    options = { signal: events.signal };
  canvas.addEventListener(
    "pointerdown",
    (e) => {
      if (!view && e.isPrimary) {
        drag = e.clientX;
        canvas.setPointerCapture(e.pointerId);
      }
    },
    options,
  );
  canvas.addEventListener(
    "pointermove",
    (e) => {
      if (drag === undefined || !canvas.hasPointerCapture(e.pointerId)) return;
      angle = T.MathUtils.clamp(angle + (e.clientX - drag) * 0.009, -1.15, 1.2);
      drag = e.clientX;
      move(0, true);
    },
    options,
  );
  canvas.addEventListener(
    "lostpointercapture",
    () => {
      drag = undefined;
    },
    options,
  );
  canvas.addEventListener(
    "webglcontextlost",
    (e) => {
      e.preventDefault();
      ready(false);
    },
    options,
  );
  canvas.addEventListener("webglcontextrestored", wake, options);
  document.addEventListener("visibilitychange", wake, options);
  const size = new ResizeObserver(resize),
    io = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (visible) wake();
    });
  size.observe(canvas);
  io.observe(canvas);
  resize();
  return {
    setView(index: number, instant = false) {
      angle = 0.69;
      move(index, instant);
    },
    refresh() {
      texture.needsUpdate = true;
      wake();
    },
    dispose() {
      events.abort();
      io.disconnect();
      size.disconnect();
      cancelAnimationFrame(frame);
      scene.traverse((o) => {
        if (o instanceof T.Mesh) {
          o.geometry.dispose();
          o.material.map?.dispose();
          o.material.dispose();
        }
      });
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
