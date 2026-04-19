import { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";

export default function OrbitalRings() {
  const ring1 = useRef<THREE.Group>(null);
  const ring2 = useRef<THREE.Group>(null);

  useFrame(() => {
    if (ring1.current) ring1.current.rotation.z += 0.003;
    if (ring2.current) ring2.current.rotation.z -= 0.002;
  });

  return (
    <>
      <group rotation={[Math.PI / 2 - 0.3, 0, 0]}>
        <group ref={ring1}>
          <mesh>
            <torusGeometry args={[1.65, 0.004, 16, 200]} />
            <meshBasicMaterial color="#a855f7" transparent opacity={0.9} />
          </mesh>
          <mesh scale={[1.002, 1.002, 1.002]}>
            <torusGeometry args={[1.65, 0.008, 16, 200]} />
            <meshBasicMaterial color="#a855f7" transparent opacity={0.3} />
          </mesh>
        </group>
      </group>

      <group rotation={[Math.PI / 2 + 0.6, 0, 0.2]}>
        <group ref={ring2}>
          <mesh>
            <torusGeometry args={[1.9, 0.0025, 16, 200]} />
            <meshBasicMaterial color="#7c3aed" transparent opacity={0.45} />
          </mesh>
        </group>
      </group>
    </>
  );
}
