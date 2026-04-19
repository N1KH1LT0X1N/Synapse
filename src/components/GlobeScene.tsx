import { useRef } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import * as THREE from "three";
import StarField from "./StarField";
import GlobeDots from "./GlobeDots";
import OrbitalRings from "./OrbitalRings";
import ArcLine from "./ArcLine";

function SpinningGlobe() {
  const globeRef = useRef<THREE.Group>(null);

  useFrame(() => {
    if (globeRef.current) globeRef.current.rotation.y += 0.0018;
  });

  return (
    <group ref={globeRef} rotation={[0.2, 0, 0]}>
      <GlobeDots />
      <ArcLine start={[40, -74]} end={[51, 0]} duration={3.0} delay={0} />
      <ArcLine start={[35, 139]} end={[37, -122]} duration={3.2} delay={1.5} />
      <ArcLine start={[-33, 151]} end={[1, 103]} duration={2.8} delay={2.5} />
    </group>
  );
}

export default function GlobeScene() {
  return (
    <Canvas
      camera={{ position: [0, 0, 2.8], fov: 45 }}
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}
      gl={{ antialias: true, alpha: true }}
      frameloop="always"
      onCreated={({ gl }) => gl.setClearColor(0x000000, 0)}
    >
      <ambientLight intensity={0.1} />
      <pointLight position={[-3, 3, 3]} intensity={0.8} color="#6d28d9" />
      <pointLight position={[3, -2, 2]} intensity={0.4} color="#4c1d95" />

      <StarField />

      <group position={[0.4, -0.3, 0]}>
        <SpinningGlobe />
        <OrbitalRings />
      </group>
    </Canvas>
  );
}
