"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useThree } from "@react-three/fiber";
import { Box3, DoubleSide, LoadingManager, Mesh, MeshBasicMaterial, MeshStandardMaterial, MeshPhysicalMaterial, Vector3, type Group, type Material, type Object3D, type Texture } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import type { Finish, Placement, Placements, VehicleKind } from "./studio-config";
import { slotNames, canonicalSlots } from "./vehicle-contract";
import { containArtwork, artworkProgramKey } from "./artwork-fit";

const surfaces = slotNames;
function release(root: Object3D) {
  const textures = new Set<Texture>(), materials = new Set<Material>();
  root.traverse(node => {
    if (!(node instanceof Mesh)) return;
    node.geometry.dispose();
    (Array.isArray(node.material) ? node.material : [node.material]).forEach(material => {
      materials.add(material);
      Object.values(material).forEach(value => { if (value && typeof value === "object" && "isTexture" in value) textures.add(value as Texture); });
    });
  });
  materials.forEach(material => material.dispose()); textures.forEach(texture => texture.dispose());
}

/** Artist exports are rendered at authored scale. Network-referencing GLBs are rejected. */
export function ProductionVehicle({ url, vehicle, color, finish, zones, textures, onError, onSelect, onLoaded }: {
  url: string; vehicle: VehicleKind; color: string; finish: Finish; zones: Placements;
  textures: Record<Placement, Texture | null>; onError: (message: string) => void; onSelect: (zone: Placement) => void; onLoaded: () => void;
}) {
  const [model, setModel] = useState<Group | null>(null);
  const originals = useRef(new Map<Mesh, Material | Material[]>());
  const invalidate = useThree(s => s.invalidate);
  const compact = useThree(s => s.size.width < 700);
  const placementBindings = useMemo(() => ({
    screen: { enabled: zones.screen.enabled, texture: textures.screen },
    rear: { enabled: zones.rear.enabled, texture: textures.rear },
    roof: { enabled: zones.roof.enabled, texture: textures.roof },
    side: { enabled: zones.side.enabled, texture: textures.side },
  }), [zones.screen.enabled, zones.rear.enabled, zones.roof.enabled, zones.side.enabled, textures.screen, textures.rear, textures.roof, textures.side]);
  useEffect(() => {
    let disposed = false, loaded: Group | null = null;
    const ownedOriginals = originals.current;
    const manager = new LoadingManager();
    manager.setURLModifier(resource => {
      if (resource === url || resource.startsWith("data:") || resource.startsWith("blob:")) return resource;
      throw new Error("Use a self-contained GLB with embedded textures. External file references are blocked.");
    });
    const draco = new DRACOLoader().setDecoderPath("/studio/draco/").setDecoderConfig({ type: "wasm" }).setWorkerLimit(2);
    const loader = new GLTFLoader(manager).setDRACOLoader(draco);
    void loader.loadAsync(url).then(gltf => {
      if (disposed) { release(gltf.scene); return; }
      const bounds = new Box3().setFromObject(gltf.scene), size = bounds.getSize(new Vector3());
      if (size.x < .7 || size.x > 3 || size.y < 1 || size.y > 3.5 || size.z < 1.5 || size.z > 6) {
        release(gltf.scene); throw new Error("Export in metres, +Y up, front toward −Z, with the vehicle centred at ground level. Model dimensions are outside the vehicle contract.");
      }
      const required = surfaces[vehicle];
      const artistSlots = !!gltf.scene.getObjectByName("Mesh_Screen_Display");
      const canonical = !!gltf.scene.getObjectByName("Screen_Passenger_Display");
      const requiredNames = artistSlots
        ? ["Mesh_Body_Paint", "Mesh_Canopy_Roof", "Mesh_Windshield_Glass", "Glass_Windows", "Mesh_Trim_Chrome_Rubber", "Mesh_Screen_Display", "Mesh_Rear_Panel", "Mesh_Roof_Topper", "Mesh_Side_Panels"]
        : canonical ? [...canonicalSlots, "Body_Paint", "Canopy_Roof", "Glass_Windshield", "Glass_Windows"] : Object.entries(required).flatMap(([zone, names]) => {
          const found = names.filter(name => gltf.scene.getObjectByName(name));
          if (zone === "side" && found.some(name => name.endsWith("_L") || name === "Slot_Side_Left") && found.some(name => name.endsWith("_R") || name === "Slot_Side_Right")) {
            return [found.find(name => name.endsWith("_L") || name === "Slot_Side_Left")!, found.find(name => name.endsWith("_R") || name === "Slot_Side_Right")!];
          }
          return [found[0] ?? names[0]];
        });
      const missing = requiredNames.filter(name => !gltf.scene.getObjectByName(name));
      if (missing.length) { release(gltf.scene); throw new Error(`Model is missing placement meshes: ${missing.join(", ")}.`); }
      let triangles = 0;
      gltf.scene.traverse(node => { if (node instanceof Mesh) triangles += (node.geometry.index?.count ?? node.geometry.getAttribute("position")?.count ?? 0) / 3; });
      if (triangles > 600000) { release(gltf.scene); throw new Error("Optimize this vehicle below 600,000 triangles before web preview."); }
      const invalidUv = Object.values(required).flat().filter(name => {
        const node = gltf.scene.getObjectByName(name);
        return node && (!(node instanceof Mesh) || !node.geometry.getAttribute("uv"));
      });
      if (invalidUv.length) { release(gltf.scene); throw new Error(`Placement meshes need UV maps: ${invalidUv.join(", ")}.`); }
      loaded = gltf.scene; loaded.name = "Production_Vehicle";
      loaded.traverse(node => { if (node instanceof Mesh) { node.castShadow = node.receiveShadow = true; ownedOriginals.set(node, node.material); } });
      setModel(loaded); invalidate();
    }).catch(error => { if (!disposed) onError(error instanceof Error ? error.message : "Could not load the vehicle GLB."); });
    return () => {
      disposed = true; draco.dispose();
      if (loaded) {
        loaded.traverse(node => { if (node instanceof Mesh) node.material = ownedOriginals.get(node) ?? node.material; });
        release(loaded);
      }
      ownedOriginals.clear();
    };
  }, [url, vehicle, invalidate, onError, onLoaded]);
  useEffect(() => {
    if (!model) return;
    const temporary: Material[] = [];
    const restore: (() => void)[] = [];
    model.traverse(node => {
      if (!(node instanceof Mesh)) return;
      const original = originals.current.get(node);
      if (!original) return;
      // The bundled canopy uses a pale baked texture that clips under the studio lights.
      if (url === "/models/auto.glb" && node.name === "Mesh_Canopy_Roof") {
        const canopy = new MeshStandardMaterial({ color: "#e7950c", roughness: .76, side: DoubleSide });
        temporary.push(canopy);
        node.material = canopy;
        restore.push(() => { node.material = original; });
        return;
      }
      const paint = ["Body_Paint", "Mesh_Body_Paint"].includes(node.name) || (Array.isArray(original) ? original : [original]).some(material => ["Body_Paint", "Paint_Body"].includes(material.name));
      if (!paint) return;
      const replacements = (Array.isArray(original) ? original : [original]).map(material => {
        const replacement = new MeshPhysicalMaterial();
        if (material instanceof MeshStandardMaterial) MeshStandardMaterial.prototype.copy.call(replacement, material);
        replacement.defines = { STANDARD: "", PHYSICAL: "" };
        replacement.clearcoat = 1; replacement.clearcoatRoughness = .12;
        if (vehicle === "auto") { replacement.roughnessMap = null; replacement.metalnessMap = null; replacement.normalScale.multiplyScalar(.35); replacement.clearcoat = .45; replacement.clearcoatRoughness = .32; }
        replacement.color.set(color); replacement.metalness = finish === "metallic" ? .8 : .18;
        replacement.roughness = finish === "matte" ? .85 : finish === "metallic" ? .25 : .48;
        temporary.push(replacement); return replacement;
      });
      node.material = Array.isArray(original) ? replacements : replacements[0];
      restore.push(() => { node.material = original; });
    });
    invalidate();
    return () => { restore.forEach(fn => fn()); temporary.forEach(material => material.dispose()); };
  }, [model, vehicle, color, finish, invalidate, url]);

  useEffect(() => {
    if (!model) return;
    const temporary: Material[] = [];
    const restore: (() => void)[] = [];
    model.traverse(node => {
      if (!(node instanceof Mesh) || !["Glass_Windshield", "Mesh_Windshield_Glass", "Glass_Windows"].includes(node.name)) return;
      const original = originals.current.get(node);
      if (!original) return;
      const glass = new MeshPhysicalMaterial({
        color: "#b5c0c2", transmission: compact ? 0 : .1, roughness: .16, ior: 1.5,
        thickness: .012, clearcoat: .2, transparent: true, opacity: vehicle === "auto" ? .29 : compact ? .16 : .1, depthWrite: false,
      });
      temporary.push(glass); node.material = glass; node.castShadow = false;
      restore.push(() => { node.material = original; node.castShadow = true; });
    });
    invalidate();
    return () => { restore.forEach(fn => fn()); temporary.forEach(material => material.dispose()); };
  }, [model, compact, invalidate, vehicle]);

  useEffect(() => {
    if (!model) return;
    const temporary: Material[] = [];
    const restore: (() => void)[] = [];
    const flips = new Map<Texture, boolean>();
    for (const key of Object.keys(surfaces[vehicle]) as Placement[]) {
      const matches = surfaces[vehicle][key].map(name => model.getObjectByName(name)).filter((node): node is Mesh => node instanceof Mesh);
      const nodes = key === "side" ? matches.slice(0, 2) : matches.slice(0, 1);
      for (const node of nodes) {
        const original = originals.current.get(node);
        if (!original) continue;
        const binding = placementBindings[key];
        const texture = binding.enabled ? binding.texture : null;
        // glTF UV origin differs from Three's CanvasTexture/VideoTexture default.
        if (texture) { if (!flips.has(texture)) flips.set(texture, texture.flipY); texture.flipY = false; texture.needsUpdate = true; }
        const replacement = key === "screen"
          ? new MeshBasicMaterial({ map: texture, toneMapped: false })
          : new MeshStandardMaterial({ map: texture, transparent: true, opacity: texture ? 1 : 0, roughness: .5 });
        replacement.onBeforeCompile = containArtwork; replacement.customProgramCacheKey = artworkProgramKey;
        temporary.push(replacement); node.material = replacement;
        restore.push(() => { node.material = original; });
      }
    }
    invalidate();
    return () => { restore.forEach(fn => fn()); temporary.forEach(material => material.dispose()); flips.forEach((flip, texture) => { texture.flipY = flip; texture.needsUpdate = true; }); };
  }, [model, vehicle, placementBindings, invalidate]);
  useEffect(() => { if (model) onLoaded(); }, [model, onLoaded]);
  if (!model) return null;
  return <primitive object={model} dispose={null} onClick={(event: { stopPropagation: () => void; object: Object3D }) => {
    const key = (Object.keys(surfaces[vehicle]) as Placement[]).find(zone => surfaces[vehicle][zone].includes(event.object.name));
    if (key) { event.stopPropagation(); onSelect(key); }
  }} />;
}
