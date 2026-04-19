import { useRef, useMemo } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";

type Vec2 = [number, number];

interface Props {
  start: Vec2;
  end: Vec2;
  duration: number;
  delay: number;
}

function latLonToVec3(
  latDeg: number,
  lonDeg: number,
  r: number
): THREE.Vector3 {
  const lat = (latDeg * Math.PI) / 180;
  const lon = (lonDeg * Math.PI) / 180;
  return new THREE.Vector3(
    r * Math.cos(lat) * Math.cos(lon),
    r * Math.sin(lat),
    r * Math.cos(lat) * Math.sin(lon)
  );
}

export default function ArcLine({ start, end, duration, delay }: Props) {
  const tailLength = 40;
  const totalSamples = 200;

  const curvePoints = useMemo(() => {
    const s = latLonToVec3(start[0], start[1], 1.22);
    const e = latLonToVec3(end[0], end[1], 1.22);
    const mid = new THREE.Vector3()
      .addVectors(s, e)
      .multiplyScalar(0.5)
      .normalize()
      .multiplyScalar(1.65);
    const curve = new THREE.CatmullRomCurve3([s, mid, e], false, "chordal");
    return curve.getPoints(totalSamples);
  }, [start, end]);

  const positions = useMemo(() => new Float32Array(tailLength * 3), []);
  const colors = useMemo(() => new Float32Array(tailLength * 3), []);

  const geometry = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    g.setDrawRange(0, 0);
    return g;
  }, [positions, colors]);

  const material = useMemo(
    () =>
      new THREE.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        linewidth: 2,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    []
  );

  const lineObject = useMemo(
    () => new THREE.Line(geometry, material),
    [geometry, material]
  );

  const headRef = useRef<THREE.Mesh>(null);
  const glowRef = useRef<THREE.Mesh>(null);
  const elapsedRef = useRef(-delay);

  useFrame((_, dt) => {
    elapsedRef.current += dt;

    if (elapsedRef.current < 0) {
      geometry.setDrawRange(0, 0);
      if (headRef.current) headRef.current.visible = false;
      if (glowRef.current) glowRef.current.visible = false;
      return;
    }

    if (elapsedRef.current >= duration) {
      elapsedRef.current -= duration;
    }

    const t = Math.min(elapsedRef.current / duration, 1);
    const headIdx = Math.floor(t * (totalSamples - 1));
    const startIdx = Math.max(0, headIdx - tailLength + 1);
    const count = headIdx - startIdx + 1;

    const posAttr = geometry.attributes.position as THREE.BufferAttribute;
    const colAttr = geometry.attributes.color as THREE.BufferAttribute;

    for (let i = 0; i < count; i++) {
      const p = curvePoints[startIdx + i];
      posAttr.setXYZ(i, p.x, p.y, p.z);
      const alpha = count > 1 ? i / (count - 1) : 1;
      const cr = 0.63 + (1 - 0.63) * alpha;
      const cg = 0.39 + (1 - 0.39) * alpha;
      colAttr.setXYZ(i, cr, cg, 1);
    }
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    geometry.setDrawRange(0, count);

    const head = curvePoints[headIdx];
    if (headRef.current) {
      headRef.current.position.copy(head);
      headRef.current.visible = true;
    }
    if (glowRef.current) {
      glowRef.current.position.copy(head);
      glowRef.current.visible = true;
    }
  });

  return (
    <>
      <primitive object={lineObject} />
      <mesh ref={headRef} visible={false}>
        <sphereGeometry args={[0.015, 12, 12]} />
        <meshBasicMaterial color="#ffffff" />
      </mesh>
      <mesh ref={glowRef} visible={false}>
        <sphereGeometry args={[0.035, 12, 12]} />
        <meshBasicMaterial color="#c084fc" transparent opacity={0.5} />
      </mesh>
    </>
  );
}
