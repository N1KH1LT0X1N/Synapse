import { useMemo } from "react";
import * as THREE from "three";

type Continent = { lat: number; lon: number; rLat: number; rLon: number };

const continents: Continent[] = [
  { lat: 60, lon: -100, rLat: 12, rLon: 35 },
  { lat: 55, lon: -75, rLat: 10, rLon: 15 },
  { lat: 42, lon: -95, rLat: 10, rLon: 22 },
  { lat: 40, lon: -115, rLat: 8, rLon: 10 },
  { lat: 30, lon: -90, rLat: 7, rLon: 15 },
  { lat: 22, lon: -100, rLat: 6, rLon: 8 },
  { lat: 12, lon: -85, rLat: 5, rLon: 6 },
  { lat: 65, lon: -150, rLat: 7, rLon: 15 },
  { lat: 72, lon: -42, rLat: 8, rLon: 15 },
  { lat: 5, lon: -70, rLat: 8, rLon: 10 },
  { lat: -5, lon: -60, rLat: 8, rLon: 12 },
  { lat: -15, lon: -55, rLat: 10, rLon: 10 },
  { lat: -30, lon: -62, rLat: 10, rLon: 10 },
  { lat: -42, lon: -70, rLat: 8, rLon: 4 },
  { lat: 55, lon: 20, rLat: 8, rLon: 22 },
  { lat: 48, lon: 10, rLat: 6, rLon: 15 },
  { lat: 40, lon: 15, rLat: 6, rLon: 18 },
  { lat: 65, lon: 18, rLat: 8, rLon: 15 },
  { lat: 30, lon: 30, rLat: 8, rLon: 18 },
  { lat: 20, lon: 10, rLat: 12, rLon: 22 },
  { lat: 5, lon: 20, rLat: 10, rLon: 15 },
  { lat: -15, lon: 25, rLat: 12, rLon: 12 },
  { lat: -30, lon: 22, rLat: 6, rLon: 10 },
  { lat: 35, lon: 40, rLat: 10, rLon: 12 },
  { lat: 60, lon: 60, rLat: 12, rLon: 25 },
  { lat: 65, lon: 100, rLat: 10, rLon: 35 },
  { lat: 50, lon: 80, rLat: 10, rLon: 20 },
  { lat: 45, lon: 105, rLat: 10, rLon: 25 },
  { lat: 30, lon: 105, rLat: 8, rLon: 18 },
  { lat: 22, lon: 80, rLat: 10, rLon: 12 },
  { lat: 15, lon: 100, rLat: 8, rLon: 8 },
  { lat: 35, lon: 135, rLat: 6, rLon: 8 },
  { lat: -3, lon: 115, rLat: 5, rLon: 15 },
  { lat: -7, lon: 140, rLat: 4, rLon: 8 },
  { lat: -25, lon: 135, rLat: 10, rLon: 18 },
  { lat: -42, lon: 172, rLat: 5, rLon: 5 },
  { lat: -82, lon: 0, rLat: 8, rLon: 180 },
];

function isLand(latDeg: number, lonDeg: number): boolean {
  for (let i = 0; i < continents.length; i++) {
    const c = continents[i];
    const dLat = (latDeg - c.lat) / c.rLat;
    const dLonRaw = ((lonDeg - c.lon + 540) % 360) - 180;
    const dLon = dLonRaw / c.rLon;
    if (dLat * dLat + dLon * dLon <= 1) return true;
  }
  return false;
}

const vertexShader = `
  varying vec3 vNormal;
  void main() {
    vNormal = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const fragmentShader = `
  uniform vec3 glowColor;
  uniform float intensity;
  uniform float power;
  varying vec3 vNormal;
  void main() {
    float fresnel = pow(1.0 - max(dot(vNormal, vec3(0.0, 0.0, 1.0)), 0.0), power);
    gl_FragColor = vec4(glowColor, fresnel * intensity);
  }
`;

export default function GlobeDots() {
  const { landGeom, oceanGeom } = useMemo(() => {
    const landPositions: number[] = [];
    const oceanPositions: number[] = [];
    const radius = 1.2;
    const samples = 14000;

    for (let i = 0; i < samples; i++) {
      const y = 1 - (i / (samples - 1)) * 2;
      const r = Math.sqrt(1 - y * y);
      const theta = Math.PI * (1 + Math.sqrt(5)) * i;
      const x = Math.cos(theta) * r;
      const z = Math.sin(theta) * r;

      const latDeg = (Math.asin(y) * 180) / Math.PI;
      const lonDeg = (Math.atan2(z, x) * 180) / Math.PI;

      const px = x * radius;
      const py = y * radius;
      const pz = z * radius;

      if (isLand(latDeg, lonDeg)) {
        landPositions.push(px, py, pz);
      } else if (Math.random() < 0.18) {
        oceanPositions.push(px, py, pz);
      }
    }

    const lg = new THREE.BufferGeometry();
    lg.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(landPositions, 3)
    );

    const og = new THREE.BufferGeometry();
    og.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(oceanPositions, 3)
    );

    return { landGeom: lg, oceanGeom: og };
  }, []);

  const landMaterial = useMemo(
    () =>
      new THREE.PointsMaterial({
        color: new THREE.Color("#b9a0ff"),
        size: 0.014,
        sizeAttenuation: true,
        transparent: true,
        opacity: 1.0,
        depthWrite: false,
      }),
    []
  );

  const oceanMaterial = useMemo(
    () =>
      new THREE.PointsMaterial({
        color: new THREE.Color("#3b1f8c"),
        size: 0.006,
        sizeAttenuation: true,
        transparent: true,
        opacity: 0.28,
        depthWrite: false,
      }),
    []
  );

  const innerGlow = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: {
          glowColor: { value: new THREE.Color(0.55, 0.28, 1.0) },
          intensity: { value: 0.9 },
          power: { value: 3.0 },
        },
        vertexShader,
        fragmentShader,
        side: THREE.BackSide,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    []
  );

  const outerGlow = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: {
          glowColor: { value: new THREE.Color(0.35, 0.12, 0.95) },
          intensity: { value: 0.4 },
          power: { value: 2.2 },
        },
        vertexShader,
        fragmentShader,
        side: THREE.BackSide,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    []
  );

  return (
    <group>
      <points geometry={landGeom} material={landMaterial} />
      <points geometry={oceanGeom} material={oceanMaterial} />
      <mesh>
        <sphereGeometry args={[1.28, 64, 64]} />
        <primitive object={innerGlow} attach="material" />
      </mesh>
      <mesh>
        <sphereGeometry args={[1.38, 64, 64]} />
        <primitive object={outerGlow} attach="material" />
      </mesh>
    </group>
  );
}
