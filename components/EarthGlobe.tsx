"use client";

import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";

function hash(n: number) {
  const s = Math.sin(n) * 43758.5453;
  return s - Math.floor(s);
}

function noise3(x: number, y: number, z: number) {
  const n =
    Math.sin(x * 1.7 + y * 2.3 + z * 0.9) * 0.5 +
    Math.sin(x * 3.1 - y * 1.2 + z * 2.7) * 0.25 +
    Math.sin(x * 5.3 + y * 4.4 - z * 3.8) * 0.15 +
    hash(Math.floor(x * 12.9 + y * 78.2 + z * 37.7)) * 0.1;
  return n;
}

function buildLandPoints(radius: number, count: number) {
  const positions: number[] = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i++) {
    const y = 1 - (i / (count - 1)) * 2;
    const r = Math.sqrt(1 - y * y);
    const theta = golden * i;
    const x = Math.cos(theta) * r;
    const z = Math.sin(theta) * r;

    const n = noise3(x * 1.8, y * 1.8, z * 1.8);
    const latFade = 1 - Math.pow(Math.abs(y), 3);
    const threshold = 0.15 - latFade * 0.35;
    if (n > threshold) {
      positions.push(x * radius, y * radius, z * radius);
    }
  }
  return new Float32Array(positions);
}

export function EarthGlobe() {
  const groupRef = useRef<THREE.Group>(null);
  const radius = 2;

  const pointsGeo = useMemo(() => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute(
      "position",
      new THREE.BufferAttribute(buildLandPoints(radius * 1.01, 9000), 3)
    );
    return geo;
  }, []);

  useFrame(() => {
    if (groupRef.current) {
      groupRef.current.rotation.y += 0.0025;
    }
  });

  return (
    <group ref={groupRef}>
      <mesh>
        <sphereGeometry args={[radius, 64, 64]} />
        <meshStandardMaterial
          color="#05050f"
          roughness={1}
          metalness={0}
          emissive="#060814"
          emissiveIntensity={0.4}
        />
      </mesh>

      <points geometry={pointsGeo}>
        <pointsMaterial
          size={0.025}
          sizeAttenuation
          color="#8ec5ff"
          transparent
          opacity={0.95}
          depthWrite={false}
        />
      </points>

      <mesh rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[radius * 1.02, 0.012, 16, 160]} />
        <meshBasicMaterial color="#4aa8ff" toneMapped={false} />
      </mesh>

      <mesh>
        <sphereGeometry args={[radius * 1.03, 64, 64]} />
        <meshBasicMaterial
          color="#3b82f6"
          transparent
          opacity={0.06}
          side={THREE.BackSide}
          toneMapped={false}
        />
      </mesh>

      <mesh>
        <sphereGeometry args={[radius * 1.12, 48, 48]} />
        <meshBasicMaterial
          color="#4aa8ff"
          transparent
          opacity={0.03}
          side={THREE.BackSide}
          toneMapped={false}
        />
      </mesh>
    </group>
  );
}
