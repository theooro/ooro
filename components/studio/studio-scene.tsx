"use client";

import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { Box3, RGBAFormat, SRGBColorSpace, Spherical, UnsignedByteType, Vector3, WebGLRenderTarget, type Mesh, type Object3D } from "three";
import gsap from "gsap";
import { VehicleModel } from "./vehicle-models";
import { ProductionVehicle } from "./production-vehicle";
import { StudioLighting } from "./studio-lighting";
import { heroCameraPose } from "./hero-camera-path";
import { surfaceAspect } from "./artwork-fit";
import { slotNames } from "./vehicle-contract";
import { useArtworkTexture } from "./use-artwork-texture";
import type { Finish, Lighting, Placement, Placements, VehicleKind, View } from "./studio-config";
import { studioCaptureDimensions, studioExportEdges, type StudioExportResolution } from "./studio-export";

export type CaptureRequest = { transparent: boolean; resolution: StudioExportResolution };
export type CaptureResult = { blob: Blob; width: number; height: number; requestedEdge: number; limited: boolean; fallbackUsed: boolean };
export type Capture = (request: CaptureRequest) => Promise<CaptureResult>;
function withCaptureDeadline<T>(promise: Promise<T>, message: string, deadlineMs = 15_000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => reject(new Error(message)), deadlineMs);
    promise.then(
      value => { window.clearTimeout(timeout); resolve(value); },
      error => { window.clearTimeout(timeout); reject(error); },
    );
  });
}
export interface SceneProps {
  vehicle: VehicleKind; color: string; finish: Finish; zones: Placements; lighting: Lighting;
  view: View; active: boolean; playing: boolean; reduced: boolean;
  onSelect: (placement: Placement) => void; onError: (message: string) => void;
  onCapture: (capture: Capture | null) => void; onReady: () => void;
  onUnavailable?: () => void;
  onPins?: (pins: { zone: Placement; x: number; y: number; visible: boolean }[]) => void;
  interactive?: boolean; scrollProgress?: number;
  modelUrl?: string;
  onModelState?: (state: "ready" | "fallback" | "failed") => void;
}
const cameras: Record<VehicleKind, Record<View, { eye: [number, number, number]; target: [number, number, number] }>> = {
  auto: {
    overview: { eye: [3.1, 1.64, -2.65], target: [0, .85, 0] },
    screen: { eye: [0, 1.22, .99], target: [0, 1.2, .351] },
    rear: { eye: [2.5, 1.5, 4.6], target: [0, 1.1, 1] },
    roof: { eye: [2.4, 4.5, 3], target: [0, 1.5, .3] },
    // Outside side view stays on the driver-facing/back side of the mounted
    // screen. The passenger-facing ad plane points toward +Z inside the cabin.
    side: { eye: [4.6, 1.8, -.3], target: [0, 1, 0] },
  },
  cab: {
    overview: { eye: [3.8, 2.1, -4.6], target: [0, .85, 0] },
    screen: { eye: [-.38, 1.28, 1.18], target: [-.38, 1.2, .56] },
    rear: { eye: [2.7, 1.9, 5.3], target: [0, .85, 1.6] },
    roof: { eye: [2.6, 4.4, 3.6], target: [0, 1.5, 0] },
    side: { eye: [5.5, 2.1, -.8], target: [0, .8, 0] },
  },
};
const pinPositions: Record<VehicleKind, Record<Placement, [number, number, number]>> = {
  auto: { screen: [0, 1.2, .35], rear: [0, .55, 1], roof: [0, 1.69, .32], side: [.65, .52, .42] },
  cab: { screen: [-.38, 1.22, .56], rear: [0, .9, 2.16], roof: [0, 1.95, .05], side: [.9, .75, .3] },
};

function World(props: SceneProps) {
  const { onCapture, onReady, interactive } = props;
  const scrollScene = props.scrollProgress !== undefined;
  const { camera, gl, scene, invalidate, setDpr, size } = useThree();
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const controls = useRef<OrbitControls | null>(null);
  const floor = useRef<Mesh>(null);
  const [readyModel, setReadyModel] = useState<string>();
  const [failedModel, setFailedModel] = useState<string>();
  const { modelUrl, onError } = props;
  const modelReady = useCallback(() => setReadyModel(modelUrl), [modelUrl]);
  const modelError = useCallback((message: string) => { setFailedModel(modelUrl); onError(message); }, [modelUrl, onError]);
  const { onModelState } = props;
  useEffect(() => { onModelState?.(modelUrl && failedModel === modelUrl ? "failed" : modelUrl && readyModel === modelUrl ? "ready" : "fallback"); }, [modelUrl, readyModel, failedModel, onModelState]);
  const vehicleRoot = () => readyModel === props.modelUrl && readyModel && failedModel !== readyModel ? scene.getObjectByName("Production_Vehicle") : scene.getObjectByName("Vehicle_Root");
  const aspectFor = (zone: Placement) => {
    const fallback = props.vehicle === "auto" ? { screen: 16 / 9, rear: 1.15 / .56, roof: .95 / 1.8, side: 1.12 / .25 } : { screen: 16 / 9, rear: .94 / .3, roof: .59 / .14, side: 1.55 / .35 };
    const node = slotNames[props.vehicle][zone].map(name => vehicleRoot()?.getObjectByName(name)).find(Boolean);
    return surfaceAspect(node, fallback[zone]);
  };
  const screen = useArtworkTexture(props.zones.screen, props.active, props.playing, props.onError, aspectFor("screen"));
  const rear = useArtworkTexture(props.zones.rear, props.active, props.playing, props.onError, aspectFor("rear"));
  const roof = useArtworkTexture(props.zones.roof, props.active, props.playing, props.onError, aspectFor("roof"));
  const side = useArtworkTexture(props.zones.side, props.active, props.playing, props.onError, aspectFor("side"));
  const textures = useMemo(() => ({ screen, rear, roof, side }), [screen, rear, roof, side]);
  const latest = useRef(props); latest.current = props;
  const refreshPins = useCallback(() => {
    invalidate();
    const p = latest.current;
    const viewport = sizeRef.current;
    camera.updateMatrixWorld();
    p.onPins?.(Object.entries(pinPositions[p.vehicle]).map(([zone, point]) => {
      const projected = new Vector3(...point).project(camera);
      return { zone: zone as Placement, x: (projected.x + 1) / 2 * viewport.width, y: (1 - projected.y) / 2 * viewport.height, visible: projected.z > -1 && projected.z < 1 && Math.abs(projected.x) < .95 && Math.abs(projected.y) < .9 };
    }));
  }, [camera, invalidate]);
  useEffect(() => {
    const orbit = new OrbitControls(camera, gl.domElement); controls.current = orbit;
    orbit.enableZoom = false; orbit.enablePan = false; orbit.enableDamping = false;
    orbit.minDistance = .3; orbit.maxDistance = 12;
    orbit.minPolarAngle = scrollScene ? 0 : .12; orbit.maxPolarAngle = scrollScene ? Math.PI : Math.PI / 2 - .025;
    orbit.addEventListener("change", refreshPins);
    // OrbitControls sets touch-action:none by default. Keep vertical browser gestures.
    gl.domElement.style.touchAction = "pan-y";
    gl.domElement.tabIndex = interactive === false ? -1 : 0;
    gl.domElement.setAttribute("aria-label", "3D vehicle preview. Arrow keys orbit the vehicle; plus and minus zoom. Placement buttons provide preset views.");
    const keyboard = (event: KeyboardEvent) => {
      if (!orbit.enabled || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "+", "-", "="].includes(event.key)) return;
      event.preventDefault();
      gsap.killTweensOf(camera.position); gsap.killTweensOf(orbit.target);
      const offset = camera.position.clone().sub(orbit.target);
      const spherical = new Spherical().setFromVector3(offset);
      if (event.key === "ArrowLeft") spherical.theta -= .15;
      if (event.key === "ArrowRight") spherical.theta += .15;
      if (event.key === "ArrowUp") spherical.phi = Math.max(.12, spherical.phi - .1);
      if (event.key === "ArrowDown") spherical.phi = Math.min(Math.PI / 2 - .025, spherical.phi + .1);
      if (event.key === "+" || event.key === "=") spherical.radius = Math.max(.4, spherical.radius * .9);
      if (event.key === "-") spherical.radius = Math.min(12, spherical.radius * 1.1);
      camera.position.copy(orbit.target).add(offset.setFromSpherical(spherical)); orbit.update();
    };
    const cancelTransition = () => { gsap.killTweensOf(camera.position); gsap.killTweensOf(orbit.target); };
    orbit.addEventListener("start", cancelTransition);
    gl.domElement.addEventListener("keydown", keyboard);
    const lost = (event: Event) => { event.preventDefault(); latest.current.onError("The graphics context was lost. Your configuration is preserved; use the static preview or reopen 3D."); latest.current.onUnavailable?.(); };
    gl.domElement.addEventListener("webglcontextlost", lost);
    refreshPins();
    return () => { orbit.removeEventListener("change", refreshPins); orbit.removeEventListener("start", cancelTransition); orbit.dispose(); controls.current = null; gl.domElement.removeEventListener("webglcontextlost", lost); gl.domElement.removeEventListener("keydown", keyboard); };
  }, [camera, gl, interactive, refreshPins, scrollScene]);
  useEffect(() => {
    setDpr(Math.min(window.devicePixelRatio || 1, size.width < 700 ? 1.2 : 1.5));
    refreshPins();
  }, [size.width, size.height, setDpr, refreshPins]);
  useEffect(() => {
    if (!controls.current) return;
    controls.current.enabled = props.active && props.interactive !== false;
    if (scrollScene) return;
    const destination = cameras[props.vehicle][props.view];
    const orbit = controls.current;
    const eye = new Vector3(...destination.eye);
    const target = new Vector3(...destination.target);
    const aspect = size.width / Math.max(size.height, 1);
    if (aspect < 1.34) eye.sub(target).multiplyScalar(1.34 / Math.max(aspect, .8)).add(target);
    const timeline = gsap.timeline({ defaults: { duration: props.reduced || !props.active ? 0 : .85, ease: "power2.inOut", onUpdate: () => { orbit.update(); invalidate(); } } });
    timeline.to(camera.position, { x: eye.x, y: eye.y, z: eye.z }, 0);
    timeline.to(orbit.target, { x: destination.target[0], y: destination.target[1], z: destination.target[2] }, 0);
    return () => { timeline.kill(); };
  }, [props.vehicle, props.view, props.reduced, props.active, props.interactive, camera, invalidate, scrollScene, size.width, size.height]);
  const screenMeasurement = useRef<{ object: Object3D; center: Vector3; size: Vector3 } | null>(null);
  useEffect(() => {
    if (scrollScene && props.active && !props.reduced) invalidate();
  }, [props.scrollProgress, props.active, props.reduced, scrollScene, invalidate]);
  useFrame((_, delta) => {
    const state = latest.current;
    if (state.scrollProgress === undefined || !controls.current || state.reduced || !state.active) return;
    const root = state.modelUrl && readyModel === state.modelUrl && failedModel !== state.modelUrl ? scene.getObjectByName("Production_Vehicle") : scene.getObjectByName("Vehicle_Root");
    const screenObject = root?.getObjectByName("Mesh_Screen_Display") ?? root?.getObjectByName("Screen_Passenger_Display") ?? root?.getObjectByName("Placement_screen");
    if (screenObject && screenMeasurement.current?.object !== screenObject) {
      screenObject.updateWorldMatrix(true, false);
      const bounds = new Box3().setFromObject(screenObject);
      screenMeasurement.current = { object: screenObject, center: bounds.getCenter(new Vector3()), size: bounds.getSize(new Vector3()) };
    }
    const measurement = screenMeasurement.current;
    const viewport = sizeRef.current;
    const pose = heroCameraPose(state.scrollProgress, viewport.width / Math.max(1, viewport.height), measurement?.center, measurement?.size);
    // Requested damping applies to the camera AND its look target, in either scroll direction.
    const orbit = controls.current;
    // 0.08 at 60 Hz, corrected for refresh rate so slower GPUs do not crawl.
    const damping = 1 - Math.pow(1 - .08, Math.min(delta, .1) * 60);
    camera.position.lerp(pose.eye, damping); orbit.target.lerp(pose.target, damping);
    const unsettled = camera.position.distanceToSquared(pose.eye) > 1e-7 || orbit.target.distanceToSquared(pose.target) > 1e-7;
    if (!unsettled) { camera.position.copy(pose.eye); orbit.target.copy(pose.target); }
    orbit.update();
    const settled = String(!unsettled);
    if (gl.domElement.dataset.cameraSettled !== settled) gl.domElement.dataset.cameraSettled = settled;
    if (unsettled) invalidate();
  });
  useEffect(() => {
    onCapture(async request => {
      const ratio = gl.getPixelRatio();
      const { width, height } = sizeRef.current;
      const previousAlpha = gl.getClearAlpha();
      const previousFloor = floor.current?.visible ?? true;
      const previousBackground = scene.background;
      const previousTarget = gl.getRenderTarget();
      const requestedEdge = studioExportEdges[request.resolution];
      const captureAt = async (edge: number): Promise<CaptureResult> => {
        let target: WebGLRenderTarget | undefined;
        let readback: Promise<unknown> | undefined;
        let readbackFinished = true;
        try {
          if (floor.current) floor.current.visible = !request.transparent;
          if (request.transparent) scene.background = null;
          gl.setClearAlpha(request.transparent ? 0 : 1);
          const context = gl.getContext();
          const dimensions = studioCaptureDimensions(
            width,
            height,
            edge,
            context.getParameter(context.MAX_TEXTURE_SIZE) as number,
            context.getParameter(context.MAX_RENDERBUFFER_SIZE) as number,
          );
          gl.setPixelRatio(dimensions.longestEdge / Math.max(width, height));
          gl.setSize(width, height, false);
          const captureWidth = gl.domElement.width;
          const captureHeight = gl.domElement.height;
          const captureEdge = Math.max(captureWidth, captureHeight);
          const capturePixels = captureWidth * captureHeight;
          // Larger, explicitly selected exports get a bounded budget proportional
          // to their pixel count. This is an operation limit, not an unbounded test wait.
          const deadlineMs = Math.min(45_000, Math.max(15_000, Math.ceil(15_000 * Math.sqrt(capturePixels / 1_000_000))));
          target = new WebGLRenderTarget(captureWidth, captureHeight, { format: RGBAFormat, type: UnsignedByteType });
          target.texture.colorSpace = SRGBColorSpace;
          gl.setRenderTarget(target);
          gl.render(scene, camera);
          const pixels = new Uint8Array(capturePixels * 4);
          readbackFinished = false;
          readback = gl.readRenderTargetPixelsAsync(target, 0, 0, captureWidth, captureHeight, pixels);
          readback.then(() => { readbackFinished = true; }, () => { readbackFinished = true; });
          await withCaptureDeadline(readback, "Snapshot rendering exceeded its resource budget.", deadlineMs);
          if (gl.getContext().isContextLost()) throw new Error("The graphics context was lost during snapshot capture.");
          const canvas = document.createElement("canvas");
          canvas.width = captureWidth;
          canvas.height = captureHeight;
          const canvasContext = canvas.getContext("2d");
          if (!canvasContext) throw new Error("Snapshot image conversion is unavailable.");
          const image = canvasContext.createImageData(captureWidth, captureHeight);
          const rowBytes = captureWidth * 4;
          for (let row = 0; row < captureHeight; row += 1) {
            const source = (captureHeight - row - 1) * rowBytes;
            image.data.set(pixels.subarray(source, source + rowBytes), row * rowBytes);
          }
          canvasContext.putImageData(image, 0, 0);
          const encoded = new Promise<Blob>((resolve, reject) => {
            canvas.toBlob(blob => {
              if (blob) resolve(blob); else reject(new Error("PNG encoder returned no image data."));
            }, "image/png");
          });
          const blob = await withCaptureDeadline(encoded, "PNG encoding exceeded its resource budget.", deadlineMs);
          return {
            blob,
            width: captureWidth,
            height: captureHeight,
            requestedEdge,
            limited: dimensions.limited || captureEdge < edge,
            fallbackUsed: false,
          };
        } finally {
          gl.setRenderTarget(previousTarget);
          if (target && readback && !readbackFinished) {
            // Keep the framebuffer alive until the GPU's asynchronous readback settles.
            const pendingTarget = target;
            void readback.then(() => pendingTarget.dispose(), () => pendingTarget.dispose());
            target = undefined;
          }
          target?.dispose();
          if (floor.current) floor.current.visible = previousFloor;
          scene.background = previousBackground;
          gl.setClearAlpha(previousAlpha); gl.setPixelRatio(ratio); gl.setSize(width, height, false); invalidate();
        }
      };
      try {
        return await captureAt(requestedEdge);
      } catch (primaryError) {
        if (requestedEdge <= studioExportEdges.standard) throw primaryError;
        try {
          const fallback = await captureAt(studioExportEdges.standard);
          return { ...fallback, limited: true, fallbackUsed: true };
        } catch {
          throw new Error("PNG export could not be completed at the selected or standard resolution. Your selections are preserved; try Standard or download the brief.");
        }
      }
    });
    return () => onCapture(null);
  }, [gl, scene, camera, invalidate, onCapture]);
  useEffect(() => { onReady(); }, [onReady]);
  return <>
    <color attach="background" args={[props.lighting === "night" ? "#070709" : "#b8bdc0"]} />
    <hemisphereLight args={["#ffffff", props.lighting === "night" ? "#1c1c22" : "#777d76", props.lighting === "night" ? .8 : 2.2]} />
    <directionalLight position={[3, 6, 4]} intensity={props.lighting === "night" ? (props.vehicle === "auto" ? 1.7 : 3) : 4} color="#fff4e8" castShadow={size.width >= 700} shadow-mapSize={[768, 768]} shadow-camera-left={-5} shadow-camera-right={5} shadow-camera-top={5} shadow-camera-bottom={-5} shadow-normalBias={.04} />
    <directionalLight position={[-4, 3, -3]} intensity={props.lighting === "night" ? (props.vehicle === "auto" ? 1.8 : 4) : 2} color="#ffffff" />
    <directionalLight position={[0, 2, 5]} intensity={1.2} color="#ffffff" />
    {props.active && <StudioLighting lighting={props.lighting} shadowKey={`${props.vehicle}:${readyModel ?? "fallback"}`} compact={size.width < 700} />}
    <group name="Vehicle_Root" visible={!modelUrl || failedModel === modelUrl}><VehicleModel {...props} textures={textures} /></group>
    {modelUrl && failedModel !== modelUrl && <ProductionVehicle key={modelUrl} url={modelUrl} {...props} textures={textures} onError={modelError} onLoaded={modelReady} />}
    <mesh ref={floor} position={[0, -.025, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow><planeGeometry args={[200, 200]} />{props.lighting === "night" ? <meshBasicMaterial color="#070709" /> : <meshStandardMaterial color="#a1a7a9" roughness={.9} metalness={.05} />}</mesh>
  </>;
}

export default function StudioScene(props: SceneProps) {
  return <Canvas shadows dpr={[1, 1.5]} frameloop={props.active ? "demand" : "never"} camera={{ position: [4.2, 2.5, -5.1], fov: 38, near: .05, far: 250 }} gl={{ alpha: true, antialias: true, powerPreference: "low-power" }} style={{ touchAction: "pan-y" }}>
    <World {...props} />
  </Canvas>;
}
