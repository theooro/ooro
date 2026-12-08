"use client";

import { useEffect, useRef, useState } from "react";
import { useThree } from "@react-three/fiber";
import { Box3, LoadingManager, Mesh, MeshBasicMaterial, MeshStandardMaterial, MeshPhysicalMaterial, Vector3, type Group, type Material, type Object3D, type Texture } from "three";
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
      const canonical = !!gltf.scene.getObjectByName("Screen_Passenger_Display");
      const requiredNames = canonical ? [...canonicalSlots, "Body_Paint", "Canopy_Roof", "Glass_Windshield", "Glass_Windows"] : Object.values(required).flat().filter(name => name.startsWith("Mesh_") && name !== "Mesh_Screen_Interior_R");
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
    const flips = new Map<Texture, boolean>();
    model.traverse(node => {
      if (!(node instanceof Mesh)) return;
      const original = originals.current.get(node)!;
      const paint = node.name === "Body_Paint" || (Array.isArray(original) ? original : [original]).some(material => ["Body_Paint", "Paint_Body"].includes(material.name));
      const key = (Object.keys(surfaces[vehicle]) as Placement[]).find(zone => surfaces[vehicle][zone].includes(node.name));
      if (key && zones[key].enabled) {
        const texture = textures[key];
        // glTF UV origin differs from Three's CanvasTexture/VideoTexture default.
        if (texture) { if (!flips.has(texture)) flips.set(texture, texture.flipY); texture.flipY = false; texture.needsUpdate = true; }
        const replacement = key === "screen" ? new MeshBasicMaterial({ map: texture, toneMapped: false }) : new MeshStandardMaterial({ map: texture, transparent: true, roughness: .5 });
        replacement.onBeforeCompile = containArtwork; replacement.customProgramCacheKey = artworkProgramKey;
        temporary.push(replacement); node.material = replacement;
      } else if (["Glass_Windshield", "Glass_Windows"].includes(node.name)) {
        const glass = new MeshPhysicalMaterial({ color: "#ffffff", transmission: .9, roughness: .05, ior: 1.5, thickness: .012, metalness: 0, transparent: true, depthWrite: false });
        temporary.push(glass); node.material = glass; node.castShadow = false;
      } else if (paint) {
        const replacements = (Array.isArray(original) ? original : [original]).map(material => {
          const replacement = new MeshPhysicalMaterial();
          if (material instanceof MeshStandardMaterial) MeshStandardMaterial.prototype.copy.call(replacement, material);
          replacement.defines = { STANDARD: "", PHYSICAL: "" };
          replacement.clearcoat = 1; replacement.clearcoatRoughness = .12;
          if (vehicle === "auto") { replacement.roughnessMap = null; replacement.metalnessMap = null; replacement.normalScale.multiplyScalar(.35); }
          replacement.color.set(color); replacement.metalness = finish === "metallic" ? .8 : .18;
          replacement.roughness = finish === "matte" ? .85 : finish === "metallic" ? .25 : .48;
          temporary.push(replacement); return replacement;
        });
        // A single-material glTF primitive has no geometry groups. Converting its
        // material to an array would make Three skip the entire painted surface.
        node.material = Array.isArray(original) ? replacements : replacements[0];
      }
      restore.push(() => { node.material = original; });
    });
    invalidate();
    return () => { restore.forEach(fn => fn()); temporary.forEach(material => material.dispose()); flips.forEach((flip, texture) => { texture.flipY = flip; texture.needsUpdate = true; }); };
  }, [model, vehicle, color, finish, zones, textures, invalidate]);
  useEffect(() => { if (model) onLoaded(); }, [model, onLoaded]);
  if (!model) return null;
  return <primitive object={model} dispose={null} onClick={(event: { stopPropagation: () => void; object: Object3D }) => {
    const key = (Object.keys(surfaces[vehicle]) as Placement[]).find(zone => surfaces[vehicle][zone].includes(event.object.name));
    if (key) { event.stopPropagation(); onSelect(key); }
  }} />;
}
