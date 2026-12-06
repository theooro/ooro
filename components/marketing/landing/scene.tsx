"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { RotateCcw, MoveHorizontal } from "lucide-react";

/** Palette sampled from the untouched /public/ooro-mark.svg. */
const LIME = "#b5d42d";
const OLIVE = "#161a0b";

export default function OrbitScene({ paused }: { paused: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const rotation = useRef(0);
  const pause = useRef(paused);
  const [ready, setReady] = useState(false);
  useEffect(() => { pause.current = paused; }, [paused]);

  useEffect(() => {
    const node = host.current;
    if (!node) return;
    let disposed = false;
    let cleanup = () => {};
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    if (motion.matches || (memory !== undefined && memory <= 2)) return;
    void import("three").then((THREE) => {
      if (disposed) return;
      let renderer: InstanceType<typeof THREE.WebGLRenderer>;
      try { renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: "low-power" }); }
      catch { return; }
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.setClearColor(0x08090c, 0);
      node.appendChild(renderer.domElement);
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(36, 1, .1, 100);
      camera.position.set(0, .2, 10);
      const uniforms = {
        uEnvironment: { value: null as InstanceType<typeof THREE.Texture> | null },
        uTime: { value: 0 }, uMouse: { value: new THREE.Vector2() }, uScroll: { value: 0 }, uVelocity: { value: 0 },
        uPrimary: { value: new THREE.Color(LIME) }, uSecondary: { value: new THREE.Color(OLIVE) },
      };
      const glass = new THREE.ShaderMaterial({
        uniforms, transparent: true, side: THREE.DoubleSide,
        vertexShader: `uniform float uTime; uniform float uVelocity; uniform vec2 uMouse; uniform float uScroll; varying vec3 vNormal; varying vec3 vPosition;
          void main() { vec3 p = position; p += normal * sin(p.y * 3. + uTime * .65 + uMouse.x) * (.035 + uScroll * .035 + uVelocity * .07);
          vNormal = normalize(normalMatrix * normal); vPosition = (modelViewMatrix * vec4(p,1.)).xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.); }`,
        fragmentShader: `uniform sampler2D uEnvironment; uniform vec3 uPrimary; uniform vec3 uSecondary; uniform float uTime; varying vec3 vNormal; varying vec3 vPosition;
          void main() { vec3 n = normalize(vNormal); vec3 eye = normalize(-vPosition);
          float fresnel = pow(1. - abs(dot(n,eye)), 2.2);
          float bands = pow(.5 + .5 * sin(n.y * 12. + n.x * 5. + uTime * .22), 9.);
          float light = pow(max(0., dot(n,normalize(vec3(-1.,2.,3.)))), 14.);
          vec3 c = mix(uSecondary, uPrimary, fresnel * .8 + bands * .25);
          vec3 refracted = refract(-eye, n, .67);
          vec3 environment = texture2D(uEnvironment, clamp(refracted.xy * .35 + .5, .01, .99)).rgb;
          c = mix(c, environment * uPrimary, .12 + fresnel * .12);
          c += vec3(.88,.92,.77) * (light * .75 + fresnel * .38);
          gl_FragColor = vec4(c, .26 + fresnel * .68 + bands * .22); }`,
      });
      const orbit = new THREE.Mesh(new THREE.TorusKnotGeometry(2.06, .30, 180, 28, 2, 3), glass);
      orbit.rotation.set(.4, .3, -.35);
      orbit.scale.set(1, .94, .56);
      scene.add(orbit);
      scene.add(new THREE.HemisphereLight(0xffffff, 0x161a0b, 3));
      const key = new THREE.DirectionalLight(0xffffff, 5);
      key.position.set(-2, 4, 5); scene.add(key);
      const rim = new THREE.PointLight(LIME, 32); rim.position.set(3, -1, 3); scene.add(rim);
      const device = new THREE.Group();
      const metal = new THREE.MeshStandardMaterial({ color: 0x22252a, metalness: .82, roughness: .27 });
      const bezel = new THREE.Mesh(new THREE.BoxGeometry(3.75, 2.27, .15, 1, 1, 1), metal);
      device.add(bezel);
      const textures: InstanceType<typeof THREE.Texture>[] = [];
      const loader = new THREE.TextureLoader();
      const image = loader.load("/field/ooro-bengaluru-auto-01.webp", (texture) => {
        const aspect = texture.image.width / texture.image.height;
        const screenAspect = 3.56 / 2.02;
        if (aspect > screenAspect) { texture.repeat.x = screenAspect / aspect; texture.offset.x = (1 - texture.repeat.x) / 2; }
        else { texture.repeat.y = aspect / screenAspect; texture.offset.y = (1 - texture.repeat.y) / 2; }
      });
      image.colorSpace = THREE.SRGBColorSpace; textures.push(image); uniforms.uEnvironment.value = image;
      const screenMaterial = new THREE.MeshBasicMaterial({ map: image });
      const screen = new THREE.Mesh(new THREE.PlaneGeometry(3.56, 2.02), screenMaterial);
      screen.position.z = .081; device.add(screen);
      const brandPlate = new THREE.Mesh(new THREE.PlaneGeometry(.64, .64), new THREE.MeshBasicMaterial({ color: 0x08090c }));
      brandPlate.position.set(-1.39, .68, .085); device.add(brandPlate);
      // TextureLoader renders the exact SVG; no path edits or recoloring.
      const logo = loader.load("/ooro-mark.svg"); logo.colorSpace = THREE.SRGBColorSpace; textures.push(logo);
      const logoFace = new THREE.Mesh(new THREE.PlaneGeometry(.58, .58), new THREE.MeshBasicMaterial({ map: logo, transparent: true }));
      logoFace.position.set(-1.39, .68, .09); device.add(logoFace);
      const neck = new THREE.Mesh(new THREE.CylinderGeometry(.08, .11, .7, 20), metal);
      neck.position.set(0, -1.4, -.08); device.add(neck);
      const bracket = new THREE.Mesh(new THREE.BoxGeometry(1.1, .11, .55), metal);
      bracket.position.set(0, -1.77, -.08); device.add(bracket);
      device.rotation.set(-.03, -.24, .03); device.position.y = .03;
      scene.add(device);
      const resize = new ResizeObserver(() => {
        const { width, height } = node.getBoundingClientRect();
        renderer.setSize(width, height); camera.aspect = width / Math.max(height, 1); camera.updateProjectionMatrix();
      }); resize.observe(node);
      let visible = true; let frame = 0; let last = 0;
      const render = (time: number) => {
        if (disposed) return;
        if (visible && !document.hidden && (time - last > 15 || !last)) {
          const reduced = motion.matches || pause.current;
          if (!reduced) uniforms.uTime.value += Math.min((time - (last || time)) / 1000, .06);
          uniforms.uVelocity.value *= .94;
          uniforms.uScroll.value = Math.min(window.scrollY / window.innerHeight, 1);
          device.rotation.y += (rotation.current + uniforms.uMouse.value.x * .12 - .24 - device.rotation.y) * .06;
          if (!reduced) {
            orbit.rotation.z = -.35 + uniforms.uTime.value * .035;
            orbit.rotation.x = .4 + uniforms.uScroll.value * .7;
          }
          renderer.render(scene, camera); last = time;
        }
        if (visible && !document.hidden) frame = requestAnimationFrame(render);
      };
      const resume = () => { cancelAnimationFrame(frame); if (visible && !document.hidden) frame = requestAnimationFrame(render); };
      const intersection = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; resume(); });
      intersection.observe(node); document.addEventListener("visibilitychange", resume);
      let previousX = 0;
      const move = (event: PointerEvent) => {
        uniforms.uVelocity.value = Math.min(Math.abs(event.clientX - previousX) / 30, 1); previousX = event.clientX;
        const rect = node.getBoundingClientRect();
        uniforms.uMouse.value.set((event.clientX - rect.left) / rect.width * 2 - 1, (event.clientY - rect.top) / rect.height * 2 - 1);
      };
      node.addEventListener("pointermove", move);
      const lost = (event: Event) => { event.preventDefault(); cancelAnimationFrame(frame); setReady(false); };
      renderer.domElement.addEventListener("webglcontextlost", lost);
      setReady(true); frame = requestAnimationFrame(render);
      cleanup = () => {
        cancelAnimationFrame(frame); intersection.disconnect(); resize.disconnect();
        document.removeEventListener("visibilitychange", resume); node.removeEventListener("pointermove", move);
        renderer.domElement.removeEventListener("webglcontextlost", lost);
        scene.traverse((object) => { if (object instanceof THREE.Mesh) { object.geometry.dispose(); const materials = Array.isArray(object.material) ? object.material : [object.material]; materials.forEach((material) => material.dispose()); } });
        textures.forEach((texture) => texture.dispose()); renderer.dispose(); renderer.domElement.remove();
      };
    }).catch(() => setReady(false));
    return () => { disposed = true; cleanup(); };
  }, []);

  return <div className="orbit-stage">
    <div className={`orbit-fallback ${ready ? "is-rendered" : ""}`} aria-hidden="true">
      <div className="orbit-fallback-ring" /><div className="orbit-fallback-screen"><Image src="/field/ooro-bengaluru-auto-01.webp" alt="" fill sizes="450px" /><Image src="/ooro-mark.svg" alt="" width={60} height={60} className="orbit-fallback-logo" /></div>
    </div>
    <div ref={host} className="orbit-webgl" aria-hidden="true" onPointerDown={(event) => {
      event.currentTarget.setPointerCapture(event.pointerId); event.currentTarget.dataset.start = String(event.clientX); event.currentTarget.dataset.rotation = String(rotation.current);
    }} onPointerMove={(event) => {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) rotation.current = Number(event.currentTarget.dataset.rotation) + (event.clientX - Number(event.currentTarget.dataset.start)) * .007;
    }} onPointerUp={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }} />
    <div className="orbit-spec orbit-spec-top"><span className="orbit-dot" /> IN-CABIN / INTELLIGENCE</div>
    <div className="orbit-spec orbit-spec-bottom"><span>18″ HD DISPLAY</span><span>PASSENGER FACING</span></div>
    {ready && <div className="orbit-scene-controls"><button aria-label="Rotate display left" onClick={() => { rotation.current -= .4; }}>←</button><span><MoveHorizontal size={12} /> DRAG TO EXPLORE</span><button aria-label="Rotate display right" onClick={() => { rotation.current += .4; }}>→</button><button aria-label="Reset display rotation" onClick={() => { rotation.current = 0; }}><RotateCcw size={14} /></button></div>}
  </div>;
}
