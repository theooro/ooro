"use client";

import { memo, Suspense } from "react";
import { Environment } from "@react-three/drei/core/Environment";
import { Lightformer } from "@react-three/drei/core/Lightformer";
import { ContactShadows } from "@react-three/drei/core/ContactShadows";
import type { Lighting } from "./studio-config";

/** One cached 1K HDRI and one-shot softbox capture; no continuous environment loop. */
export const StudioLighting = memo(function StudioLighting({ lighting, shadowKey, compact }: { lighting: Lighting; shadowKey: string; compact: boolean }) {
  return <>
    <Suspense fallback={null}>
      <Environment key={lighting} files="/studio/env/studio-small-03-1k.hdr" background={false} resolution={256} frames={1} environmentIntensity={lighting === "night" ? .55 : 1.1}>
        <Lightformer form="rect" intensity={3} position={[3, 4, 1]} rotation={[0, -Math.PI / 3, 0]} scale={[2, 5, 1]} />
        <Lightformer form="rect" intensity={2} position={[-3, 2, -2]} rotation={[0, Math.PI / 3, 0]} scale={[1, 4, 1]} />
        <Lightformer form="rect" intensity={2} position={[0, 5, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[3, 4, 1]} />
      </Environment>
    </Suspense>
    <ContactShadows key={shadowKey} position={[0, -.015, 0]} opacity={.55} scale={8} blur={2.4} far={3} resolution={compact ? 256 : 512} frames={1} color="#000000" />
  </>;
});
