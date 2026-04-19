"use client";

import dynamic from "next/dynamic";
import { Canvas } from "@react-three/fiber";
import { EffectComposer, Bloom } from "@react-three/postprocessing";
import { FloatingCard, FlagBadge } from "./FloatingCard";

const EarthGlobe = dynamic(
  () => import("./EarthGlobe").then((m) => m.EarthGlobe),
  { ssr: false }
);

export function GlobeSection() {
  return (
    <section className="relative w-full overflow-hidden">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-1/2 -z-10 h-[60%] -translate-y-1/2"
        style={{
          background:
            "radial-gradient(50% 40% at 50% 50%, rgba(74,168,255,0.18) 0%, rgba(0,0,0,0) 70%)",
        }}
      />

      <div className="relative mx-auto h-[620px] w-full max-w-6xl sm:h-[720px]">
        <Canvas
          camera={{ position: [0, 0, 5.2], fov: 45 }}
          dpr={[1, 2]}
          gl={{ antialias: true, alpha: true }}
          className="!absolute inset-0"
        >
          <ambientLight intensity={0.25} />
          <pointLight position={[-4, 4, 3]} intensity={1.2} color="#6aa7ff" />
          <pointLight position={[4, -2, 2]} intensity={0.4} color="#ffffff" />
          <EarthGlobe />
          <EffectComposer>
            <Bloom
              intensity={0.9}
              luminanceThreshold={0.25}
              luminanceSmoothing={0.9}
              mipmapBlur
            />
          </EffectComposer>
        </Canvas>

        <div className="pointer-events-none absolute left-[46%] top-[46%] -translate-x-1/2">
          <FloatingCard icon={<FlagBadge code="US" />} delay={0}>
            1 AI Model = $0.001/call
          </FloatingCard>
        </div>

        <div className="pointer-events-none absolute left-[22%] top-[58%]">
          <FloatingCard accent delay={0.4}>
            Synapse
          </FloatingCard>
        </div>

        <div className="pointer-events-none absolute left-[52%] top-[62%]">
          <FloatingCard icon={<FlagBadge code="DE" />} delay={0.7}>
            1 Model = 3177 $SYN tokens
          </FloatingCard>
        </div>

        <div className="pointer-events-none absolute left-[38%] top-[76%]">
          <FloatingCard icon={<FlagBadge code="RU" />} delay={1.1}>
            3177 $SYN = $1000
          </FloatingCard>
        </div>
      </div>
    </section>
  );
}
