import { Mesh, Vector3, type MeshBasicMaterial, type Object3D } from "three";

/** Transparent letterboxing without copying every video frame through a CPU canvas. */
export const containArtwork: MeshBasicMaterial["onBeforeCompile"] = shader => {
  shader.fragmentShader = shader.fragmentShader.replace("#include <map_fragment>", `#include <map_fragment>
    #ifdef USE_MAP
      float artworkMask = step(0.0, vMapUv.x) * step(vMapUv.x, 1.0) * step(0.0, vMapUv.y) * step(vMapUv.y, 1.0);
      diffuseColor.rgb *= artworkMask;
      diffuseColor.a *= artworkMask;
    #endif`);
};
export const artworkProgramKey = () => "ooro-contained-artwork-v1";

/** Derive physical aspect from UV tangents, rather than assuming every panel is 16:9. */
export function surfaceAspect(node: Object3D | undefined, fallback: number): number {
  if (!(node instanceof Mesh)) return fallback;
  const authored = Number(node.userData.artworkAspect);
  if (Number.isFinite(authored) && authored > .05 && authored < 20) return authored;
  const positions = node.geometry.getAttribute("position"), uv = node.geometry.getAttribute("uv"), index = node.geometry.index;
  if (!positions || !uv) return fallback;
  node.updateWorldMatrix(true, false);
  for (let triangle = 0; triangle < Math.min(index?.count ?? positions.count, 36); triangle += 3) {
    const ids = [0, 1, 2].map(i => index ? index.getX(triangle + i) : triangle + i);
    const points = ids.map(i => new Vector3().fromBufferAttribute(positions, i).applyMatrix4(node.matrixWorld));
    const a = points[1].sub(points[0]), b = points[2].sub(points[0]);
    const du1 = uv.getX(ids[1]) - uv.getX(ids[0]), dv1 = uv.getY(ids[1]) - uv.getY(ids[0]);
    const du2 = uv.getX(ids[2]) - uv.getX(ids[0]), dv2 = uv.getY(ids[2]) - uv.getY(ids[0]);
    const determinant = du1 * dv2 - du2 * dv1;
    if (Math.abs(determinant) < 1e-8) continue;
    const tangentU = a.clone().multiplyScalar(dv2).sub(b.clone().multiplyScalar(dv1)).divideScalar(determinant);
    const tangentV = b.multiplyScalar(du1).sub(a.multiplyScalar(du2)).divideScalar(determinant);
    const aspect = tangentU.length() / tangentV.length();
    if (Number.isFinite(aspect) && aspect > .05 && aspect < 20) return aspect;
  }
  return fallback;
}
