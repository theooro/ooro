import { CatmullRomCurve3, MathUtils, Vector3 } from "three";

export type HeroPhase = "orbit" | "dolly" | "screen";
export function heroPhase(progress: number): HeroPhase {
  return progress < .45 ? "orbit" : progress < .85 ? "dolly" : "screen";
}
const ease = (t: number) => t * t * (3 - 2 * t);

/** World-space camera motion. The vehicle stays stationary throughout the chapter. */
export function heroCameraPose(progress: number, aspect: number, screenCenter = new Vector3(0, 1.205, -.076), screenSize = new Vector3(.398, .224, 0)) {
  const p = MathUtils.clamp(progress, 0, 1);
  const overviewTarget = new Vector3(0, 1, 0);
  const angle = MathUtils.lerp(2.45, 1.75, ease(Math.min(p / .45, 1)));
  const radius = MathUtils.lerp(6.1, 4.6, ease(Math.min(p / .45, 1)));
  const eye = new Vector3(Math.sin(angle) * radius, MathUtils.lerp(2.5, 1.8, Math.min(p / .45, 1)), Math.cos(angle) * radius);
  if (p <= .45) return { eye, target: overviewTarget, phase: heroPhase(p) };
  // Fit a 16:9 LCD on both a narrow phone and a wide studio viewport.
  const halfFov = Math.tan(MathUtils.degToRad(38 / 2));
  const distance = Math.max(screenSize.y / (2 * halfFov * .68), screenSize.x / (2 * halfFov * Math.max(.3, aspect) * .82));
  const finalEye = screenCenter.clone().add(new Vector3(0, 0, distance));
  const doorway = new Vector3(1.05, screenCenter.y + .12, .67);
  const path = new CatmullRomCurve3([
    new Vector3(Math.sin(1.75) * 4.6, 1.8, Math.cos(1.75) * 4.6),
    new Vector3(2.15, 1.5, .85), doorway, finalEye,
  ], false, "centripetal");
  const t = ease(MathUtils.clamp((p - .45) / .4, 0, 1));
  return { eye: path.getPoint(t), target: overviewTarget.lerp(screenCenter, Math.min(1, t * 1.8)), phase: heroPhase(p) };
}
