import { Suspense, useEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Environment, Lightformer, OrbitControls, useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import { breathCurve } from './breath';

/*
 * 3D respiratory view.
 *
 * Model: "Lung, Male" (HRA reference organ v1.3, VH_M_respiratory_system) from the
 * NIH 3D / Human Reference Atlas, licensed CC-BY 4.0. It was decimated and meshopt
 * compressed for the web (see public/models/CREDITS.md).
 */
const MODEL_URL = '/models/lungs.glb';
useGLTF.preload(MODEL_URL);

const LEVEL_TINT = {
  green: { tissue: '#c98f94', glow: '#0e7490', glowAmount: 0.0 },
  amber: { tissue: '#cfa07c', glow: '#b45309', glowAmount: 0.16 },
  red: { tissue: '#c9777b', glow: '#b91c1c', glowAmount: 0.3 },
  unknown: { tissue: '#a9aeb7', glow: '#475569', glowAmount: 0 },
};

function Lungs({ level, phaseRef, showLungs, showAirways }) {
  const { scene } = useGLTF(MODEL_URL);
  const root = useRef();
  const tintRef = useRef(LEVEL_TINT.unknown);
  tintRef.current = LEVEL_TINT[level] ?? LEVEL_TINT.unknown;

  const { model, tissueMeshes, airwayMeshes, center, breathers } = useMemo(() => {
    const clone = scene.clone(true);
    clone.updateMatrixWorld(true);
    const tissue = [];
    const airway = [];
    const box = new THREE.Box3().setFromObject(clone);
    const ctr = box.getCenter(new THREE.Vector3());
    // Pivot of lung expansion: slightly below the geometric centre so the base moves most.
    const pivotWorld = new THREE.Vector3(ctr.x, box.min.y + (box.max.y - box.min.y) * 0.45, ctr.z);
    clone.traverse((obj) => {
      if (!obj.isMesh) return;
      const name = obj.material?.name ?? '';
      if (/lung/i.test(name)) {
        obj.material = new THREE.MeshPhysicalMaterial({
          color: '#c98f94', roughness: 0.52, metalness: 0, clearcoat: 0.35, clearcoatRoughness: 0.5,
          sheen: 0.6, sheenColor: new THREE.Color('#f3c9cc'), sheenRoughness: 0.5,
          emissive: new THREE.Color('#000000'), emissiveIntensity: 1,
          transparent: true, opacity: 0.5, depthWrite: false,
        });
        obj.renderOrder = 2;
        tissue.push(obj);
      } else {
        const cartilage = /cartilage/i.test(name);
        obj.material = new THREE.MeshStandardMaterial({
          color: cartilage ? '#ece7dc' : '#e9b9a8', roughness: cartilage ? 0.45 : 0.6, metalness: 0.0,
        });
        airway.push(obj);
      }
      obj.frustumCulled = false;
    });
    // The compressed model keeps its dequantisation transform on the mesh node, so the
    // breathing motion lives on a wrapper group and never touches the mesh's own transform.
    const wrappers = tissue.map((mesh) => {
      const parent = mesh.parent;
      const group = new THREE.Group();
      parent.add(group);
      group.add(mesh);
      parent.updateMatrixWorld(true);
      return { group, pivot: parent.worldToLocal(pivotWorld.clone()) };
    });
    return { model: clone, tissueMeshes: tissue, airwayMeshes: airway, center: ctr, breathers: wrappers };
  }, [scene]);

  useEffect(() => { tissueMeshes.forEach((m) => { m.visible = showLungs; }); }, [tissueMeshes, showLungs]);
  useEffect(() => { airwayMeshes.forEach((m) => { m.visible = showAirways; }); }, [airwayMeshes, showAirways]);

  const target = useMemo(() => ({ color: new THREE.Color(), glow: new THREE.Color() }), []);
  useFrame((state, dt) => {
    const s = breathCurve(phaseRef.current % 1);
    const sx = 1 + 0.045 * s;
    const sy = 1 + 0.05 * s;
    const sz = 1 + 0.06 * s;
    const tint = tintRef.current;
    target.color.set(tint.tissue);
    target.glow.set(tint.glow);
    const alarmPulse = tint.glowAmount ? 0.55 + 0.45 * Math.sin(state.clock.elapsedTime * (tint.glowAmount > 0.2 ? 5 : 3)) : 0;
    const k = 1 - Math.exp(-dt * 5);
    for (const { group, pivot } of breathers) {
      group.scale.set(sx, sy, sz);
      group.position.set(pivot.x * (1 - sx), pivot.y * (1 - sy), pivot.z * (1 - sz));
    }
    for (const mesh of tissueMeshes) {
      mesh.material.color.lerp(target.color, k);
      mesh.material.emissive.lerp(target.glow, k);
      mesh.material.emissiveIntensity += ((tint.glowAmount * alarmPulse) - mesh.material.emissiveIntensity) * k;
    }
  });

  return (
    <group ref={root}>
      <primitive object={model} position={[-center.x, -center.y, -center.z]} />
    </group>
  );
}


/* ---------- Ventilator circuit: airway tube, Y-piece and two corrugated hoses ---------- */
const CARINA = new THREE.Vector3(0, 0.04, -0.012);
const Y_PIECE = new THREE.Vector3(0, 0.104, -0.012);

function circuitCurves() {
  const hose = (sign) => new THREE.CatmullRomCurve3([
    Y_PIECE.clone(),
    new THREE.Vector3(sign * 0.018, 0.122, -0.012),
    new THREE.Vector3(sign * 0.07, 0.136, -0.012),
    new THREE.Vector3(sign * 0.16, 0.13, -0.02),
    new THREE.Vector3(sign * 0.3, 0.16, -0.03),
  ]);
  return {
    airway: new THREE.LineCurve3(CARINA.clone(), Y_PIECE.clone()),
    insp: hose(-1),
    exp: hose(1),
  };
}

function Ribbed({ curve, radius, count, ringColor = '#8fbfd0', coreColor = '#cfe6ee', coreOpacity = 0.22 }) {
  const ref = useRef();
  const geometry = useMemo(() => new THREE.TubeGeometry(curve, 64, radius * 0.9, 12, false), [curve, radius]);
  useEffect(() => {
    const mesh = ref.current;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const z = new THREE.Vector3(0, 0, 1);
    const one = new THREE.Vector3(1, 1, 1);
    for (let i = 0; i < count; i += 1) {
      const t = i / (count - 1);
      const tan = curve.getTangentAt(t).normalize();
      q.setFromUnitVectors(z, tan);
      m.compose(curve.getPointAt(t), q, one);
      mesh.setMatrixAt(i, m);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }, [curve, count]);
  return (
    <group>
      <instancedMesh ref={ref} args={[undefined, undefined, count]} frustumCulled={false}>
        <torusGeometry args={[radius, radius * 0.16, 8, 20]} />
        <meshStandardMaterial color={ringColor} roughness={0.4} metalness={0.1} />
      </instancedMesh>
      <mesh geometry={geometry} renderOrder={1}>
        <meshStandardMaterial color={coreColor} transparent opacity={coreOpacity} roughness={0.2} depthWrite={false} />
      </mesh>
    </group>
  );
}

function Flow({ curve, direction, color, phaseRef, activeWhen }) {
  const refs = useRef([]);
  const mat = useRef();
  const N = 7;
  useFrame((state) => {
    const p = phaseRef.current % 1;
    const active = activeWhen(p);
    const speed = active ? 0.2 : 0.05;
    mat.current.opacity += ((active ? 0.95 : 0.25) - mat.current.opacity) * 0.1;
    refs.current.forEach((mesh, i) => {
      const t = ((state.clock.elapsedTime * speed + i / N) % 1 + 1) % 1;
      mesh.position.copy(curve.getPointAt(direction > 0 ? t : 1 - t));
    });
  });
  return (
    <group>
      {Array.from({ length: N }, (_, i) => (
        <mesh key={i} ref={(el) => { refs.current[i] = el; }} frustumCulled={false}>
          <sphereGeometry args={[0.0032, 10, 10]} />
          {i === 0 ? <meshBasicMaterial ref={mat} color={color} transparent opacity={0.9} /> : <meshBasicMaterial color={color} transparent opacity={0.9} />}
        </mesh>
      ))}
    </group>
  );
}

function Circuit({ phaseRef, level }) {
  const curves = useMemo(circuitCurves, []);
  const tint = level === 'red' ? '#f29a9a' : level === 'amber' ? '#f1cd8a' : '#8fbfd0';
  return (
    <group>
      <Ribbed curve={curves.airway} radius={0.0072} count={14} ringColor="#e8e2d4" coreColor="#ffffff" coreOpacity={0.12} />
      <mesh position={Y_PIECE}>
        <sphereGeometry args={[0.0105, 20, 20]} />
        <meshStandardMaterial color="#cfd9e3" roughness={0.35} metalness={0.2} />
      </mesh>
      <Ribbed curve={curves.insp} radius={0.0085} count={64} ringColor={tint} />
      <Ribbed curve={curves.exp} radius={0.0085} count={64} ringColor={tint} />
      <Flow curve={curves.insp} direction={-1} color="#5eead4" phaseRef={phaseRef} activeWhen={(p) => p < 0.38} />
      <Flow curve={curves.exp} direction={1} color="#fcd34d" phaseRef={phaseRef} activeWhen={(p) => p >= 0.38} />
    </group>
  );
}

const PRESETS = {
  front: [0, 0.04, 0.6], left: [0.6, 0.04, 0], right: [-0.6, 0.04, 0], back: [0, 0.04, -0.6],
};

/** Eases the camera to a named view whenever `preset.n` changes. */
function CameraMover({ preset }) {
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls);
  const goal = useRef(null);
  useEffect(() => {
    if (preset?.name && PRESETS[preset.name]) goal.current = new THREE.Vector3(...PRESETS[preset.name]);
  }, [preset]);
  useFrame((_, dt) => {
    if (!goal.current) return;
    const dist = camera.position.length();
    const wanted = goal.current.clone().normalize().multiplyScalar(THREE.MathUtils.clamp(dist, 0.5, 0.75));
    camera.position.lerp(wanted, 1 - Math.exp(-dt * 5));
    controls?.update();
    if (camera.position.distanceTo(wanted) < 0.004) goal.current = null;
  });
  return null;
}

function Rig({ phaseRef, level, showLungs, showAirways, showCircuit, autoRotate, preset }) {
  return (
    <>
      <CameraMover preset={preset} />
      <color attach="background" args={['#0b1322']} />
      <fog attach="fog" args={['#0b1322', 1.3, 2.8]} />
      <ambientLight intensity={0.35} />
      <directionalLight position={[0.6, 0.9, 1.2]} intensity={2.1} color="#fff6ee" />
      <directionalLight position={[-1.2, 0.2, -0.6]} intensity={1.1} color="#7cc4ff" />
      <Environment resolution={256} frames={1}>
        <Lightformer form="rect" intensity={2.2} position={[0, 2.5, 2]} scale={[5, 2, 1]} color="#ffffff" />
        <Lightformer form="rect" intensity={1.0} position={[-3, 0.5, 1]} scale={[2, 3, 1]} color="#8ab8ff" />
        <Lightformer form="rect" intensity={0.8} position={[3, -0.5, -1]} scale={[2, 3, 1]} color="#ffd9c4" />
      </Environment>
      <group position={[0, -0.004, 0]}>
        <Lungs level={level} phaseRef={phaseRef} showLungs={showLungs} showAirways={showAirways} />
        {showCircuit && <Circuit phaseRef={phaseRef} level={level} />}
      </group>
      <OrbitControls
        makeDefault enablePan={false} enableDamping dampingFactor={0.08}
        minDistance={0.3} maxDistance={1.0}
        minPolarAngle={Math.PI * 0.28} maxPolarAngle={Math.PI * 0.72}
        autoRotate={autoRotate} autoRotateSpeed={0.9} target={[0, 0, 0]}
      />
    </>
  );
}

export default function LungsScene({ phaseRef, level, showLungs, showAirways, showCircuit = true, autoRotate, controlsKey, preset }) {
  return (
    <Canvas
      key={controlsKey}
      dpr={[1, 2]}
      camera={{ position: [0, 0.04, 0.6], fov: 32, near: 0.05, far: 4 }}
      gl={{ antialias: true, powerPreference: 'high-performance', toneMapping: THREE.ACESFilmicToneMapping }}
      aria-label="Interactive 3D model of the lungs and bronchial tree"
    >
      <Suspense fallback={null}>
        <Rig phaseRef={phaseRef} level={level} showLungs={showLungs} showAirways={showAirways} showCircuit={showCircuit} autoRotate={autoRotate} preset={preset} />
      </Suspense>
    </Canvas>
  );
}
