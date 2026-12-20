import * as T from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

// Metres. The nose points toward +Z, the passenger looks toward +Z.
export function createAutoRickshaw(screen: T.Texture, small: boolean) {
  const group = new T.Group(),
    shell = new T.Group();
  const rubber = new T.MeshStandardMaterial({
    color: 0x17191a,
    roughness: 0.84,
  });
  const steel = new T.MeshStandardMaterial({
    color: 0xa1aaaa,
    metalness: 0.55,
    roughness: 0.35,
  });
  const green = new T.MeshStandardMaterial({
    color: 0x008859,
    roughness: 0.32,
    metalness: 0.15,
  });
  const yellow = new T.MeshStandardMaterial({
    color: 0xffbc13,
    roughness: 0.68,
  });
  const glass = new T.MeshStandardMaterial({
    color: 0x91bed2,
    transparent: true,
    opacity: 0.32,
    depthWrite: false,
  });
  const bulb = new T.MeshBasicMaterial({ color: 0xffefc2 });
  const seat = new T.MeshStandardMaterial({ color: 0x403129, roughness: 0.68 });
  const parts = new Map<T.Group, Map<T.Material, T.BufferGeometry[]>>();
  type Point = [number, number, number];
  const n = small ? 16 : 28;
  function add(g: T.BufferGeometry, m: T.Material, pos: Point, parent = group) {
    if (!parts.has(parent)) parts.set(parent, new Map());
    const byMaterial = parts.get(parent)!;
    if (!byMaterial.has(m)) byMaterial.set(m, []);
    g.translate(...pos);
    const flat = g.index ? g.toNonIndexed() : g;
    flat.deleteAttribute("uv");
    byMaterial.get(m)!.push(flat);
  }
  function panel(
    size: Point,
    pos: Point,
    m: T.Material,
    r = 0.025,
    parent = group,
  ) {
    add(new RoundedBoxGeometry(...size, 1, r), m, pos, parent);
  }
  function tube(
    points: Point[],
    r = 0.014,
    m: T.Material = steel,
    parent = group,
  ) {
    const line = new T.CatmullRomCurve3(points.map((p) => new T.Vector3(...p)));
    add(
      new T.TubeGeometry(
        line,
        Math.max(2, points.length * 2),
        r,
        small ? 5 : 7,
      ),
      m,
      [0, 0, 0],
      parent,
    );
  }
  // Each ring describes width, height, crown depth and the longitudinal seam.
  function skin(
    rows: [number, number, number, number][],
    m: T.Material,
    parent = group,
  ) {
    const vertices: number[] = [],
      idx: number[] = [];
    rows.forEach(([w, y, d, z], j) => {
      for (let i = 0; i <= n; i++) {
        const a = Math.PI * (i / n - 0.5);
        vertices.push(w * Math.sin(a), y, z + d * Math.cos(a));
        const k = j * (n + 1) + i;
        if (i && j) idx.push(k - n - 2, k - n - 1, k, k - n - 2, k, k - 1);
      }
    });
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(vertices, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    m.side = T.DoubleSide;
    add(g, m, [0, 0, 0], parent);
  }
  function nose() {
    skin(
      [
        [0.44, 0.36, 0.24, 0.74],
        [0.56, 0.49, 0.43, 0.74],
        [0.585, 0.73, 0.49, 0.74],
        [0.58, 0.94, 0.465, 0.74],
      ],
      green,
    );
    skin(
      [
        [0.58, 0.94, 0.465, 0.74],
        [0.59, 1, 0.46, 0.74],
      ],
      yellow,
      shell,
    );
    skin(
      [
        [0.59, 1.47, 0.31, 0.74],
        [0.57, 1.55, 0.29, 0.74],
      ],
      yellow,
      shell,
    );
    // The glass occupies a separate opening inside the yellow surround.
    skin(
      [
        [0.55, 1, 0.476, 0.74],
        [0.555, 1.43, 0.34, 0.74],
        [0.53, 1.49, 0.32, 0.74],
      ],
      glass,
      shell,
    );
    for (const [y, d] of [
      [1, 0.48],
      [1.49, 0.32],
      [0.94, 0.472],
      [0.49, 0.435],
    ]) {
      tube(
        Array.from({ length: 11 }, (_, i) => {
          const a = (i / 10 - 0.5) * Math.PI;
          return [0.578 * Math.sin(a), y, 0.74 + d * Math.cos(a)] as Point;
        }),
        0.014,
        rubber,
        shell,
      );
    }
    tube(
      [
        [0.2, 1.01, 1.2],
        [-0.1, 1.2, 1.17],
        [-0.32, 1.29, 1.09],
      ],
      0.009,
      rubber,
      shell,
    );
    for (const side of [-1, 1]) {
      for (const [radius, z, m] of [
        [0.105, 1.133, rubber],
        [0.088, 1.15, steel],
        [0.071, 1.16, bulb],
      ] as const)
        add(
          new T.CylinderGeometry(radius, radius, 0.04, n).rotateX(Math.PI / 2),
          m,
          [side * 0.334, 0.716, z],
        );
      tube(
        [
          [side * 0.56, 1.05, 0.81],
          [side * 0.72, 1.21, 0.79],
          [side * 0.74, 1.32, 0.78],
        ],
        0.012,
        rubber,
        shell,
      );
      panel(
        [0.137, 0.18, 0.05],
        [side * 0.74, 1.34, 0.78],
        rubber,
        0.04,
        shell,
      );
      panel([0.118, 0.16, 0.02], [side * 0.74, 1.34, 0.75], steel, 0.03, shell);
    }
    panel([0.33, 0.075, 0.03], [0, 0.83, 1.226], yellow);
  }
  function wheels() {
    for (const [x, z] of [
      [0, 1.023],
      [-0.557, -0.977],
      [0.557, -0.977],
    ]) {
      add(
        new T.TorusGeometry(0.177, 0.065, small ? 8 : 12, n).rotateY(
          Math.PI / 2,
        ),
        rubber,
        [x, 0.242, z],
      );
      for (const [r, w, m] of [
        [0.133, 0.125, steel],
        [0.094, 0.14, rubber],
        [0.068, 0.15, steel],
      ] as const)
        add(new T.CylinderGeometry(r, r, w, n).rotateZ(Math.PI / 2), m, [
          x,
          0.242,
          z,
        ]);
      add(
        new T.CylinderGeometry(0.283, 0.283, 0.19, n, 1, true, -1.39, 2.78)
          .rotateZ(Math.PI / 2)
          .rotateX(-Math.PI / 2),
        green,
        [x, 0.242, z],
      );
    }
  }
  // Side profiles in longitudinal/vertical coordinates. The wheel opening
  // follows the rear axle and the entry steps down ahead of the bench.
  function coachwork() {
    const skirt = new T.Shape();
    skirt.moveTo(-1.288, 0.32);
    skirt.lineTo(-1.28, 0.79);
    skirt.quadraticCurveTo(-1.24, 0.87, -1.16, 0.87);
    skirt.lineTo(-0.76, 0.87);
    skirt.bezierCurveTo(-0.49, 0.84, -0.68, 0.41, -0.45, 0.39);
    skirt.lineTo(0.71, 0.39);
    skirt.lineTo(0.71, 0.25);
    skirt.lineTo(-0.685, 0.25);
    skirt.bezierCurveTo(-0.7, 0.64, -1.25, 0.64, -1.26, 0.26);
    skirt.closePath();
    const sail = new T.Shape();
    sail.moveTo(-1.27, 0.84);
    sail.lineTo(-1.25, 1.49);
    sail.quadraticCurveTo(-1.23, 1.61, -1.06, 1.61);
    sail.lineTo(0.82, 1.58);
    sail.lineTo(0.76, 1.45);
    sail.lineTo(-0.49, 1.45);
    sail.bezierCurveTo(-0.76, 1.44, -0.67, 1.1, -0.72, 0.84);
    sail.closePath();
    for (const side of [-1, 1]) {
      for (const shape of [skirt, sail]) {
        const backing = shape === sail;
        const part = new T.ExtrudeGeometry(shape, {
          depth: 0.036,
          bevelSegments: 2,
          bevelThickness: 0.008,
          bevelSize: 0.008,
          curveSegments: small ? 6 : 12,
        });
        add(
          part.rotateY(-Math.PI / 2),
          backing ? yellow : green,
          [side * 0.608 + 0.018, 0, 0],
          backing ? shell : group,
        );
      }
      tube(
        [
          [side * 0.633, 0.86, -1.26],
          [side * 0.633, 0.86, -0.77],
          [side * 0.633, 0.82, -0.69],
        ],
        0.014,
        rubber,
      );
      tube(
        [
          [side * 0.62, 1.46, 0.74],
          [side * 0.625, 1.46, -0.49],
          [side * 0.625, 1.38, -0.642],
          [side * 0.625, 0.86, -0.715],
        ],
        0.016,
        rubber,
        shell,
      );
      panel(
        [0.045, 0.58, 0.115],
        [side * 0.58, 1.23, 0.755],
        yellow,
        0.02,
        shell,
      );
      panel([0.08, 0.37, 0.06], [side * 0.29, 1.0, 0.091], steel, 0.012);
      tube(
        [
          [side * 0.29, 1.16, 0.09],
          [side * 0.155, 1.16, 0.064],
          [side * 0.155, 1.01, 0.02],
        ],
        0.018,
      );
    }
    panel([1.08, 0.47, 0.06], [0, 0.604, 0.1], green, 0.02);
    panel([1.08, 0.075, 0.062], [0, 1.183, 0.102], rubber);
    panel([0.51, 0.317, 0.035], [0, 1.054, 0.02], steel, 0.015);
  }
  function cabin() {
    panel([1.02, 0.135, 2.02], [0, 0.26, -0.26], rubber);
    panel([1.06, 0.32, 0.69], [0, 0.512, -0.932], green, 0.07);
    panel([1.15, 0.119, 0.464], [0, 0.668, -0.936], seat, 0.05);
    panel([1.12, 0.53, 0.134], [0, 0.94, -1.17], seat, 0.06);
    panel([1.19, 0.47, 0.08], [0, 0.7, -1.26], green);
    panel([0.61, 0.16, 0.46], [0, 0.58, 0.406], rubber, 0.07);
    panel([0.65, 0.42, 0.105], [0, 0.798, 0.179], rubber, 0.05);
    tube(
      [
        [0, 0.35, 0.83],
        [0, 0.785, 0.8],
        [0, 0.86, 0.67],
      ],
      0.036,
      rubber,
    );
    tube(
      [
        [-0.365, 0.86, 0.61],
        [0, 0.86, 0.67],
        [0.365, 0.86, 0.61],
      ],
      0.022,
    );
    for (const s of [-1, 1]) {
      panel([0.07, 0.26, 0.68], [s * 0.593, 0.6, -0.94], green);
      panel([0.09, 0.094, 1.39], [s * 0.567, 0.356, 0.067], green);
      tube(
        [
          [s * 0.565, 0.35, 0.74],
          [s * 0.59, 1, 0.74],
          [s * 0.577, 1.49, 0.74],
          [s * 0.588, 1.49, 0.1],
          [s * 0.588, 1.49, -0.64],
          [s * 0.588, 1.49, -1.12],
          [s * 0.557, 0.62, -1.23],
        ],
        0.023,
        rubber,
        shell,
      );
      tube(
        [
          [s * 0.55, 0.39, 0.12],
          [s * 0.55, 1.53, 0.12],
        ],
        0.018,
      );
      tube(
        [
          [s * 0.56, 0.74, -1.17],
          [s * 0.56, 0.86, -0.71],
          [s * 0.56, 0.69, -0.605],
        ],
        0.015,
      );
      panel(
        [0.105, 0.195, 0.054],
        [s * 0.47, 0.568, -1.307],
        new T.MeshBasicMaterial({ color: 0xd13821 }),
      );
    }
    // Rounded roof bow rises over the side rails and tapers above the windshield.
    const crown = new RoundedBoxGeometry(1.28, 0.185, 2.34, 3, 0.09);
    const points = crown.getAttribute("position");
    for (let i = 0; i < points.count; i++) {
      const x = points.getX(i),
        z = points.getZ(i);
      points.setXYZ(
        i,
        x * (1 - 0.15 * Math.max(0, z - 0.76)),
        points.getY(i) - 0.045 * x * x,
        z - 0.31 * x * x * Math.max(0, z - 0.42),
      );
    }
    crown.computeVertexNormals();
    add(crown, yellow, [0, 1.606, -0.105], shell);
    panel([1.265, 0.036, 2.205], [0, 1.524, -0.17], rubber, 0.017, shell);
    for (const s of [-1, 1])
      panel(
        [0.098, 0.77, 0.515],
        [s * 0.573, 1.144, -1.01],
        yellow,
        0.046,
        shell,
      );
    for (const y of [1, 1.447])
      panel([1.2, 0.23, 0.072], [0, y, -1.239], yellow, 0.035, shell);
    panel([1.12, 0.238, 0.044], [0, 1.23, -1.234], glass, 0.02, shell);
    for (const y of [0.86, 1.035])
      tube(
        [
          [-0.55, y, 0.11],
          [0.55, y, 0.11],
        ],
        0.016,
      );
    // Two metal rails bridge the internal partition to the display enclosure.
    // The passenger-facing screen plane points toward -Z, where the bench sits.
    for (const x of [-0.17, 0.17]) {
      tube([[x,.86,.11],[x,1.17,.11]],.013,steel);
      tube([[x, 1.15, 0.13], [x, 1.15, 0.045], [x, 1.15, -0.035]], 0.012, steel);
      tube([[x, 0.96, 0.13], [x, 0.96, 0.045], [x, 0.96, -0.035]], 0.012, steel);
      panel([0.035, 0.045, 0.018], [x, 1.15, 0.12], rubber, 0.006);
      panel([0.035, 0.045, 0.018], [x, 0.96, 0.12], rubber, 0.006);
    }
    panel([0.432, 0.257, 0.043], [0, 1.054, -0.016], rubber, 0.018);
    const mark = new T.TextureLoader().load("/ooro-mark.svg");
    mark.colorSpace = T.SRGBColorSpace;
    const markMaterial = new T.MeshBasicMaterial({ map: mark, transparent: true, toneMapped: false });
    // Original mark on the driver-facing enclosure rear.
    const rearLogo = new T.Mesh(new T.PlaneGeometry(0.068, 0.068), markMaterial);
    rearLogo.position.set(0, 1.054, 0.006);
    group.add(rearLogo);
    const display = new T.Mesh(
      new T.PlaneGeometry(0.398, 0.224),
      new T.MeshBasicMaterial({ map: screen, toneMapped: false }),
    );
    display.rotation.y = Math.PI;
    display.position.set(0, 1.054, -0.039);
    group.add(display);
    // The tiny logo sits on the passenger-facing lower bezel and follows the
    // same inward-facing screen normal. It never turns toward the street.
    const passengerLogo = new T.Mesh(new T.PlaneGeometry(0.012, 0.012), markMaterial);
    passengerLogo.rotation.y = Math.PI;
    passengerLogo.position.set(0, 0.934, -0.04);
    group.add(passengerLogo);
  }
  nose();
  wheels();
  cabin();
  coachwork();
  for (const [parent, materials] of parts)
    for (const [m, list] of materials) {
      parent.add(new T.Mesh(mergeGeometries(list), m));
      list.forEach((g) => g.dispose());
    }
  group.add(shell);
  const floor = document.createElement("canvas");
  floor.width = floor.height = 128;
  const ctx = floor.getContext("2d")!,
    gradient = ctx.createRadialGradient(64, 64, 5, 64, 64, 64);
  gradient.addColorStop(0, "#000e");
  gradient.addColorStop(0.65, "#0009");
  gradient.addColorStop(1, "#0000");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  const shadow = new T.Mesh(
    new T.PlaneGeometry(2.5, 4.4),
    new T.MeshBasicMaterial({
      map: new T.CanvasTexture(floor),
      transparent: true,
      depthWrite: false,
    }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.set(0, 0.01, -0.5);
  group.add(shadow);
  return { group, shell };
}
