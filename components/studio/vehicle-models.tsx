"use client";

import { useMemo } from "react";
import { CatmullRomCurve3, DoubleSide, Shape, Vector3, type Texture } from "three";
import type { Finish, Placement, Placements, VehicleKind } from "./studio-config";
import { containArtwork, artworkProgramKey } from "./artwork-fit";

type Point = [number, number, number];
type ModelProps = { vehicle: VehicleKind; color: string; finish: Finish; zones: Placements; textures: Record<Placement, Texture | null>; onSelect?: (zone: Placement) => void };

function Panel({ name, position, size, color, rotation = [0, 0, 0], metal = .25, roughness = .5 }: {
  name?: string; position: Point; size: Point; color: string; rotation?: Point; metal?: number; roughness?: number;
}) {
  return <mesh name={name ?? (color === "#186346" || color === "#eeeae0" ? "Body_Paint" : undefined)} position={position} rotation={rotation} castShadow receiveShadow><boxGeometry args={size} /><meshPhysicalMaterial color={color} metalness={metal} roughness={roughness} clearcoat={1} clearcoatRoughness={.12} /></mesh>;
}
function Tube({ points, radius = .025, color = "#777980" }: { points: Point[]; radius?: number; color?: string }) {
  const curve = useMemo(() => new CatmullRomCurve3(points.map(p => new Vector3(...p))), [points]);
  return <mesh castShadow><tubeGeometry args={[curve, 24, radius, 6, false]} /><meshStandardMaterial color={color} metalness={.8} roughness={.32} /></mesh>;
}
function Wheel({ position, radius = .29 }: { position: Point; radius?: number }) {
  return <group position={position} rotation={[0, 0, Math.PI / 2]}>
    <mesh castShadow><cylinderGeometry args={[radius, radius, .18, 32]} /><meshStandardMaterial color="#111215" roughness={.92} /></mesh>
    <mesh position={[0, .1, 0]}><cylinderGeometry args={[radius * .6, radius * .6, .025, 24]} /><meshStandardMaterial color="#878a91" metalness={.85} roughness={.28} /></mesh>
    <mesh position={[0, -.1, 0]}><cylinderGeometry args={[radius * .6, radius * .6, .025, 24]} /><meshStandardMaterial color="#878a91" metalness={.85} roughness={.28} /></mesh>
    <mesh><cylinderGeometry args={[radius * .18, radius * .18, .23, 12]} /><meshStandardMaterial color="#282a30" metalness={.8} /></mesh>
    {Array.from({ length: 6 }, (_, i) => <mesh key={i} position={[Math.cos(i * Math.PI / 3) * radius * .4, .12, Math.sin(i * Math.PI / 3) * radius * .4]}><sphereGeometry args={[.025, 6, 6]} /><meshStandardMaterial color="#202126" metalness={.8} /></mesh>)}
  </group>;
}
function Glass({ position, size, rotation = [0, 0, 0], name = "Glass_Windows" }: { position: Point; size: [number, number]; rotation?: Point; name?: string }) {
  return <mesh name={name} position={position} rotation={rotation}><planeGeometry args={size} /><meshPhysicalMaterial color="#ffffff" transmission={.9} roughness={.05} ior={1.5} thickness={.012} transparent side={DoubleSide} depthWrite={false} /></mesh>;
}
function ArtworkPanel({ zone, position, rotation = [0, 0, 0], size, texture, enabled, onSelect }: {
  zone: Placement; position: Point; rotation?: Point; size: [number, number]; texture: Texture | null; enabled: boolean; onSelect?: ModelProps["onSelect"];
}) {

  return <mesh name={zone === "screen" ? "Screen_Passenger_Display" : zone === "rear" ? "Slot_Rear_Panel" : zone === "roof" ? "Slot_Roof_Branding" : position[0] < 0 ? "Slot_Side_Left" : "Slot_Side_Right"} position={position} rotation={rotation} onClick={e => { e.stopPropagation(); onSelect?.(zone); }}>
    <planeGeometry args={size} />
    {zone === "screen" ? <meshBasicMaterial onBeforeCompile={containArtwork} customProgramCacheKey={artworkProgramKey} map={enabled ? texture : null} color={enabled ? "#ffffff" : "#070709"} toneMapped={false} /> : <meshStandardMaterial onBeforeCompile={containArtwork} customProgramCacheKey={artworkProgramKey} map={enabled ? texture : null} color={enabled ? "#ffffff" : "#222328"} transparent opacity={enabled ? 1 : 0} depthWrite={enabled} roughness={.55} metalness={.05} polygonOffset polygonOffsetFactor={-2} />}
  </mesh>;
}
function Screen({ position, zone, texture, onSelect }: { position: Point; zone: Placements["screen"]; texture: Texture | null; onSelect?: ModelProps["onSelect"] }) {
  return <group position={position}>
    <Panel name="Mount_Screen" position={[0, -.1, -.055]} size={[.055, .28, .08]} color="#404249" metal={.8} />
    <Panel name="Mesh_Screen_Interior" position={[0, 0, 0]} size={[.44, .27, .045]} color="#101115" metal={.6} roughness={.25} />
    <ArtworkPanel zone="screen" position={[0, .005, .024]} size={[.398, .224]} texture={texture} enabled={zone.enabled} onSelect={onSelect} />
    <mesh name="Glass_Screen_Cover" position={[0, .005, .025]}><planeGeometry args={[.402, .228]} /><meshPhysicalMaterial color="#ffffff" transparent opacity={.035} roughness={.05} metalness={.05} clearcoat={1} clearcoatRoughness={.12} depthWrite={false} /></mesh>
    <mesh position={[.195, -.118, .025]}><sphereGeometry args={[.003, 8, 8]} /><meshBasicMaterial color="#b5d42d" /></mesh>
  </group>;
}

function Auto({ color, finish, zones, textures, onSelect }: Omit<ModelProps, "vehicle">) {
  const rough = finish === "matte" ? .85 : finish === "metallic" ? .25 : .48;
  const metal = finish === "metallic" ? .8 : .18;
  const bonnet = useMemo(() => {
    const shape = new Shape(); shape.moveTo(-.62, .53); shape.lineTo(.62, .53); shape.lineTo(.48, 1.22); shape.lineTo(-.48, 1.22); shape.closePath(); return shape;
  }, []);
  const canopy = useMemo(() => {
    const shape = new Shape(); shape.moveTo(-.7, 1.74); shape.quadraticCurveTo(-.72, 1.99, 0, 2); shape.quadraticCurveTo(.72, 1.99, .7, 1.74); shape.lineTo(.62, 1.74); shape.quadraticCurveTo(.61, 1.89, 0, 1.9); shape.quadraticCurveTo(-.61, 1.89, -.62, 1.74); shape.closePath(); return shape;
  }, []);
  return <group name="Auto_Rickshaw_Concept">
    <Panel position={[0, .38, .2]} size={[1.3, .12, 2.5]} color="#24262b" metal={.75} />
    <Panel position={[0, .57, .67]} size={[1.35, .32, 1.46]} color={color} metal={metal} roughness={rough} />
    <Panel name="Body_Paint" position={[0, 1.02, 1.43]} size={[1.35, 1.05, .08]} color={color} metal={metal} roughness={rough} />
    <Panel position={[0, .76, .9]} size={[1.16, .17, .49]} color="#28282b" roughness={.95} />
    <Panel position={[0, 1.02, 1.18]} size={[1.16, .5, .14]} color="#242427" roughness={.95} />
    <Panel position={[0, .77, -.4]} size={[.55, .14, .45]} color="#242427" roughness={.95} />
    <Panel position={[0, 1.02, -.22]} size={[.55, .5, .1]} color="#242427" roughness={.95} />
    <Wheel position={[-.66, .31, .95]} /><Wheel position={[.66, .31, .95]} /><Wheel position={[0, .31, -1.02]} />
    <mesh name="Mesh_Auto_Front" position={[0, 0, -1.01]} rotation={[-.16, 0, 0]} castShadow><extrudeGeometry args={[bonnet, { depth: .18, bevelEnabled: true, bevelSize: .055, bevelThickness: .045, bevelSegments: 3, steps: 1 }]} /><meshStandardMaterial color={color} metalness={metal} roughness={rough} /></mesh>
    <Panel position={[0, .51, -1.17]} size={[1.17, .075, .07]} color="#92959b" metal={.9} />
    <Glass name="Glass_Windshield" position={[0, 1.46, -.98]} size={[1.02, .55]} rotation={[-.16, 0, 0]} />
    <Panel position={[0, 1.76, -.96]} size={[1.21, .1, .15]} color="#e2b928" />
    {[-1, 1].map(side => <group key={side}>
      <Tube points={[[side * .6, .52, -1.02], [side * .57, 1.3, -1], [side * .58, 1.76, -.94], [side * .63, 1.85, .5], [side * .64, .65, 1.4]]} color="#36383e" />
      <Tube points={[[side * .66, .59, -.08], [side * .66, .85, .5], [side * .66, .87, 1.43]]} />
      <Panel position={[side * .61, .67, .65]} size={[.05, .3, 1.27]} color={color} metal={metal} roughness={rough} />
      <mesh position={[side * .36, .85, -1.14]} rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[.11, .11, .055, 32]} /><meshStandardMaterial color="#ebe1bf" metalness={.2} roughness={.15} /></mesh>
      <Panel position={[side * .57, .75, 1.48]} size={[.1, .26, .035]} color="#a52921" roughness={.3} />
      <Tube points={[[side * .6, 1.35, -.96], [side * .82, 1.36, -1.1]]} radius={.012} />
      <Panel position={[side * .84, 1.4, -1.12]} size={[.12, .16, .055]} color="#222328" />
      <ArtworkPanel zone="side" position={[side * .681, .63, .69]} rotation={[0, side * Math.PI / 2, 0]} size={[1.12, .25]} texture={textures.side} enabled={zones.side.enabled} onSelect={onSelect} />
    </group>)}
    <mesh name="Canopy_Roof" position={[0, 0, -.96]} castShadow><extrudeGeometry args={[canopy, { depth: 2.4, bevelEnabled: false, curveSegments: 12 }]} /><meshStandardMaterial color="#d3a92b" roughness={.85} /></mesh>
    <Panel position={[0, 1.53, 1.4]} size={[1.36, .51, .06]} color="#26262a" roughness={.95} />
    <Glass position={[0, 1.54, 1.436]} size={[.88, .25]} />
    <ArtworkPanel zone="rear" position={[0, .99, 1.477]} size={[1.15, .56]} texture={textures.rear} enabled={zones.rear.enabled} onSelect={onSelect} />
    <ArtworkPanel zone="roof" position={[0, 2.005, .3]} rotation={[-Math.PI / 2, 0, 0]} size={[.95, 1.8]} texture={textures.roof} enabled={zones.roof.enabled} onSelect={onSelect} />
    <Tube points={[[0, .9, -.58], [0, 1.2, -.71], [-.2, 1.2, -.71], [.2, 1.2, -.71]]} radius={.018} color="#17181c" />
    {/* Internal partition behind the driver; screen face and creative point +Z toward passengers. */}
    <Panel name="Passenger_Screen_Partition" position={[0, 1.23, -.18]} size={[.62, .7, .045]} color="#292a2e" roughness={.8} metal={.42} />
    <Screen position={[0, 1.2, -.1]} zone={zones.screen} texture={textures.screen} onSelect={onSelect} />
  </group>;
}

function Cab({ color, finish, zones, textures, onSelect }: Omit<ModelProps, "vehicle">) {
  const rough = finish === "matte" ? .85 : finish === "metallic" ? .22 : .45;
  const profile = useMemo(() => {
    const shape = new Shape(); shape.moveTo(-2.05, .43); shape.lineTo(-2.1, .8); shape.quadraticCurveTo(-1.9, .98, -1.12, 1.03); shape.lineTo(-.6, .91); shape.lineTo(.8, .91); shape.lineTo(1.22, 1.05); shape.lineTo(2, .91); shape.lineTo(2.07, .43); shape.closePath(); return shape;
  }, []);
  return <group name="City_Cab_Concept">
    <mesh name="Body_Paint" rotation={[0, -Math.PI / 2, 0]} position={[.79, 0, 0]} castShadow receiveShadow><extrudeGeometry args={[profile, { depth: 1.58, bevelEnabled: true, bevelSize: .06, bevelThickness: .04, bevelSegments: 3, steps: 1 }]} /><meshStandardMaterial color={color} metalness={finish === "metallic" ? .8 : .2} roughness={rough} /></mesh>
    {/* Separate cabin shell leaves a clear passenger inspection view from the rear. */}
    <Panel position={[0, .92, .71]} size={[1.38, .12, .5]} color="#25252a" roughness={.9} />
    <Panel position={[0, 1.04, .98]} size={[1.38, .3, .1]} color="#25252a" roughness={.9} />
    <Glass name="Glass_Windshield" position={[0, 1.35, -.97]} size={[1.4, .58]} rotation={[.7, 0, 0]} />
    <Glass position={[0, 1.34, 1.04]} size={[1.39, .54]} rotation={[-.65, 0, 0]} />
    <Panel name="Canopy_Roof" position={[0, 1.64, .13]} size={[1.43, .08, 1.22]} color={color} roughness={rough} metal={.7} />
    {[-1, 1].map(side => <group key={side}>
      <Tube points={[[side * .75, .95, -.99], [side * .68, 1.59, -.45], [side * .69, 1.59, .72], [side * .76, 1.01, 1.16]]} radius={.045} color={color} />
      <Wheel position={[side * .81, .34, -1.25]} radius={.34} /><Wheel position={[side * .81, .34, 1.28]} radius={.34} />
      <Glass position={[side * .827, 1.31, .12]} rotation={[0, side * Math.PI / 2, 0]} size={[1.43, .46]} />
      <Panel position={[side * .837, 1.28, .16]} size={[.025, .61, .065]} color="#24252b" />
      <Panel position={[side * .844, .83, -.13]} size={[.025, .035, .19]} color="#77797f" metal={.9} />
      <Panel position={[side * .844, .83, .66]} size={[.025, .035, .19]} color="#77797f" metal={.9} />
      <Panel position={[side * .73, 1.18, -.84]} size={[.28, .12, .14]} color={color} />
      <Panel position={[side * .58, .85, -2.09]} size={[.37, .12, .045]} color="#f3ead8" roughness={.2} />
      <Panel position={[side * .58, .81, 2.1]} size={[.36, .12, .045]} color="#a52e23" roughness={.2} />
      <ArtworkPanel zone="side" position={[side * .859, .69, .3]} rotation={[0, side * Math.PI / 2, 0]} size={[1.55, .35]} texture={textures.side} enabled={zones.side.enabled} onSelect={onSelect} />
      <Panel position={[side * .38, 1.12, -.2]} size={[.45, .57, .18]} color="#28282c" roughness={.95} />
      <Panel position={[side * .38, 1.41, -.2]} size={[.3, .2, .17]} color="#28282c" roughness={.95} />
    </group>)}
    <Panel position={[0, .63, -2.11]} size={[.84, .13, .035]} color="#18191e" />
    <Panel position={[0, 1.79, .05]} size={[.65, .2, .23]} color="#e2b928" roughness={.3} />
    <ArtworkPanel zone="roof" position={[0, 1.79, .172]} size={[.59, .14]} texture={textures.roof} enabled={zones.roof.enabled} onSelect={onSelect} />
    <ArtworkPanel zone="rear" position={[0, .75, 2.116]} size={[.94, .3]} texture={textures.rear} enabled={zones.rear.enabled} onSelect={onSelect} />
    {/* Screen mounts to the cabin partition and faces rear passengers along +Z. */}
    <Panel name="Passenger_Screen_Partition" position={[-.38, 1.22, -.18]} size={[.86, .72, .05]} color="#24252b" roughness={.82} metal={.38} />
    <Screen position={[-.38, 1.2, -.09]} zone={zones.screen} texture={textures.screen} onSelect={onSelect} />
  </group>;
}

export function VehicleModel(props: ModelProps) {
  return props.vehicle === "auto" ? <Auto {...props} /> : <Cab {...props} />;
}
