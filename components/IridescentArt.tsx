"use client";

import { useRef, useState, useMemo } from "react";
import { Canvas, useFrame, type ThreeElements } from "@react-three/fiber";
import { Float } from "@react-three/drei";
import * as THREE from "three";

type Variant =
  | "integrations"
  | "development"
  | "security"
  | "ring"
  | "tube"
  | "cube";

function iridescentMaterial() {
  const mat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color("#cfd4ff"),
    metalness: 1,
    roughness: 0.32,
    iridescence: 1,
    iridescenceIOR: 1.45,
    clearcoat: 1,
    clearcoatRoughness: 0.25,
    sheen: 0.6,
    sheenColor: new THREE.Color("#ff4fd8"),
    envMapIntensity: 1,
  });
  mat.iridescenceThicknessRange = [200, 780];
  return mat;
}

function TubeShape() {
  const geometry = useMemo(
    () => new THREE.CylinderGeometry(1.05, 1.05, 0.9, 64, 1, true),
    []
  );
  return (
    <mesh geometry={geometry} rotation={[Math.PI / 2.3, 0, 0.4]}>
      <primitive object={iridescentMaterial()} attach="material" />
    </mesh>
  );
}

function CubeShape() {
  const geometry = useMemo(() => new THREE.BoxGeometry(1.7, 1.7, 1.7), []);
  return (
    <mesh geometry={geometry} rotation={[0.5, 0.7, 0.15]}>
      <primitive object={iridescentMaterial()} attach="material" />
    </mesh>
  );
}

function RingShape() {
  return <RoundedSquareRing size={1.35} />;
}

function RoundedSquareRing(props: ThreeElements["mesh"] & { size?: number }) {
  const { size = 1, ...rest } = props;
  const geometry = useMemo(() => {
    const shape = new THREE.Shape();
    const s = size;
    const r = s * 0.28;
    shape.moveTo(-s + r, -s);
    shape.lineTo(s - r, -s);
    shape.quadraticCurveTo(s, -s, s, -s + r);
    shape.lineTo(s, s - r);
    shape.quadraticCurveTo(s, s, s - r, s);
    shape.lineTo(-s + r, s);
    shape.quadraticCurveTo(-s, s, -s, s - r);
    shape.lineTo(-s, -s + r);
    shape.quadraticCurveTo(-s, -s, -s + r, -s);

    const hole = new THREE.Path();
    const hs = s * 0.55;
    const hr = hs * 0.35;
    hole.moveTo(-hs + hr, -hs);
    hole.lineTo(hs - hr, -hs);
    hole.quadraticCurveTo(hs, -hs, hs, -hs + hr);
    hole.lineTo(hs, hs - hr);
    hole.quadraticCurveTo(hs, hs, hs - hr, hs);
    hole.lineTo(-hs + hr, hs);
    hole.quadraticCurveTo(-hs, hs, -hs, hs - hr);
    hole.lineTo(-hs, -hs + hr);
    hole.quadraticCurveTo(-hs, -hs, -hs + hr, -hs);
    shape.holes.push(hole);

    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: s * 0.45,
      bevelEnabled: true,
      bevelThickness: s * 0.08,
      bevelSize: s * 0.08,
      bevelSegments: 8,
      curveSegments: 24,
    });
    geo.center();
    return geo;
  }, [size]);

  return (
    <mesh geometry={geometry} castShadow receiveShadow {...rest}>
      <primitive object={iridescentMaterial()} attach="material" />
    </mesh>
  );
}

function IntegrationsShape() {
  return (
    <group>
      <RoundedSquareRing
        size={1}
        position={[-0.55, 0.4, 0]}
        rotation={[0.2, -0.3, 0.6]}
      />
      <RoundedSquareRing
        size={1}
        position={[0.15, -0.05, 0.1]}
        rotation={[-0.1, 0.4, -0.2]}
      />
      <RoundedSquareRing
        size={1}
        position={[0.75, -0.5, -0.1]}
        rotation={[0.3, -0.2, 0.8]}
      />
    </group>
  );
}

function DevelopmentShape() {
  return (
    <group>
      <RoundedSquareRing
        size={1.2}
        position={[-0.35, 0.1, 0]}
        rotation={[0.15, 0.5, 0.9]}
      />
      <RoundedSquareRing
        size={1.2}
        position={[0.35, -0.1, 0.2]}
        rotation={[-0.2, -0.4, -0.3]}
      />
    </group>
  );
}

function SecurityShape() {
  const geometry = useMemo(() => {
    return new THREE.OctahedronGeometry(1.3, 0);
  }, []);
  return (
    <group>
      <mesh geometry={geometry} scale={[1, 1.1, 1]}>
        <primitive object={iridescentMaterial()} attach="material" />
      </mesh>
      <mesh
        geometry={geometry}
        scale={[0.55, 0.6, 0.55]}
        rotation={[0.5, 0.5, 0.5]}
      >
        <primitive object={iridescentMaterial()} attach="material" />
      </mesh>
    </group>
  );
}

function Spinner({
  children,
  hover,
}: {
  children: React.ReactNode;
  hover: boolean;
}) {
  const ref = useRef<THREE.Group>(null);
  const vel = useRef({ y: 0.004, x: 0.001 });

  useFrame((_, delta) => {
    if (!ref.current) return;
    const targetY = hover ? 0.06 : 0.004;
    const targetX = hover ? 0.03 : 0.001;
    vel.current.y += (targetY - vel.current.y) * Math.min(1, delta * 3);
    vel.current.x += (targetX - vel.current.x) * Math.min(1, delta * 3);
    ref.current.rotation.y += vel.current.y;
    ref.current.rotation.x += vel.current.x;
  });

  return <group ref={ref}>{children}</group>;
}

function BackdropGrid() {
  const lines: number[] = [];
  for (let i = -3; i <= 3; i++) lines.push(i);
  return (
    <group position={[0, 0, -2]}>
      {lines.map((i) => (
        <mesh key={`v${i}`} position={[i * 0.9, 0, 0]}>
          <planeGeometry args={[0.002, 6]} />
          <meshBasicMaterial color="#1a1a22" transparent opacity={0.7} />
        </mesh>
      ))}
      {lines.map((i) => (
        <mesh key={`h${i}`} position={[0, i * 0.9, 0]}>
          <planeGeometry args={[6, 0.002]} />
          <meshBasicMaterial color="#1a1a22" transparent opacity={0.7} />
        </mesh>
      ))}
    </group>
  );
}

function Scene({ variant, hover }: { variant: Variant; hover: boolean }) {
  return (
    <>
      <color attach="background" args={["#000000"]} />
      <ambientLight intensity={0.45} />
      <pointLight
        position={[3, 3, 4]}
        intensity={12}
        color="#ff5db1"
        distance={14}
        decay={2}
      />
      <pointLight
        position={[-3, -2, 3]}
        intensity={14}
        color="#4aa8ff"
        distance={14}
        decay={2}
      />
      <pointLight
        position={[0, 3, -2]}
        intensity={10}
        color="#b45cff"
        distance={14}
        decay={2}
      />
      <pointLight
        position={[2, -3, 2]}
        intensity={8}
        color="#ffb347"
        distance={14}
        decay={2}
      />
      <directionalLight position={[0, 0, 6]} intensity={0.4} color="#ffffff" />
      <BackdropGrid />
      <Float speed={1.6} rotationIntensity={0.3} floatIntensity={0.7}>
        <Spinner hover={hover}>
          {variant === "integrations" ? (
            <IntegrationsShape />
          ) : variant === "development" ? (
            <DevelopmentShape />
          ) : variant === "security" ? (
            <SecurityShape />
          ) : variant === "tube" ? (
            <TubeShape />
          ) : variant === "cube" ? (
            <CubeShape />
          ) : (
            <RingShape />
          )}
        </Spinner>
      </Float>
    </>
  );
}

export function IridescentArt({ variant }: { variant: Variant }) {
  const [hover, setHover] = useState(false);
  return (
    <div
      className="relative h-full w-full cursor-grab active:cursor-grabbing"
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
    >
      <Canvas
        camera={{ position: [0, 0, 4.5], fov: 45 }}
        dpr={[1, 1.5]}
        gl={{
          antialias: true,
          alpha: false,
          powerPreference: "high-performance",
        }}
        frameloop="always"
      >
        <Scene variant={variant} hover={hover} />
      </Canvas>
    </div>
  );
}
