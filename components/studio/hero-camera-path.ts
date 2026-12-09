import { CatmullRomCurve3, MathUtils, Vector3 } from "three";

export type HeroPhase = "orbit" | "dolly" | "screen";
export function heroPhase(progress: number): HeroPhase {
  return progress < .45 ? "orbit" : progress < .85 ? "dolly" : "screen";
}
const ease = (t: number) => t * t * (3 - 2 * t);
const finiteClamp = (value: number, fallback: number, min: number, max: number) =>
  MathUtils.clamp(Number.isFinite(value) ? value : fallback, min, max);

/** World-space camera motion. The vehicle stays stationary throughout the chapter. */
export function heroCameraPose(progress: number, aspect: number, screenCenter = new Vector3(0, 1.205, -.076), screenSize = new Vector3(.398, .224, 0)) {
  const p = finiteClamp(progress, 0, 0, 1);
  const safeAspect = finiteClamp(aspect, 1, .35, 3.5);
  // Ignore corrupt GLB bounds rather than letting a stray vertex send the camera
  // through the vehicle or far outside the stage.
  const safeCenter = new Vector3(
    finiteClamp(screenCenter.x, 0, -.65, .65),
    finiteClamp(screenCenter.y, 1.205, .72, 1.8),
    finiteClamp(screenCenter.z, -.076, -.45, .75),
  );
  const safeScreenSize = new Vector3(
    finiteClamp(screenSize.x, .398, .12, .82),
    finiteClamp(screenSize.y, .224, .08, .48),
    0,
  );
  const overviewTarget = new Vector3(0, 1, 0);
  const angle = MathUtils.lerp(2.45, 1.75, ease(Math.min(p / .45, 1)));
  const radius = MathUtils.lerp(6.1, 4.6, ease(Math.min(p / .45, 1)));
  const eye = new Vector3(Math.sin(angle) * radius, MathUtils.lerp(2.5, 1.8, Math.min(p / .45, 1)), Math.cos(angle) * radius);
  if (p <= .45) return { eye, target: overviewTarget, phase: heroPhase(p) };
  // Fit a 16:9 LCD on both a narrow phone and a wide studio viewport.
  const halfFov = Math.tan(MathUtils.degToRad(38 / 2));
  const distance = finiteClamp(
    Math.max(safeScreenSize.y / (2 * halfFov * .68), safeScreenSize.x / (2 * halfFov * safeAspect * .82)),
    .95,
    .48,
    1.65,
  );
  const finalEye = safeCenter.clone().add(new Vector3(0, 0, distance));
  const doorway = new Vector3(1.05, safeCenter.y + .12, .67);
  const path = new CatmullRomCurve3([
    new Vector3(Math.sin(1.75) * 4.6, 1.8, Math.cos(1.75) * 4.6),
    new Vector3(2.15, 1.5, .85), doorway, finalEye,
  ], false, "centripetal");
  const t = ease(MathUtils.clamp((p - .45) / .4, 0, 1));
  return { eye: path.getPoint(t), target: overviewTarget.lerp(safeCenter, Math.min(1, t * 1.8)), phase: heroPhase(p) };
}
