import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Billboard, Line, OrbitControls, Text } from '@react-three/drei';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ThreeEvent } from '@react-three/fiber';
import type { BrainEdge, BrainNode } from '@jarvis/contracts';
import type { Positions } from './useForceLayout.js';
import type { QualitySettings } from './quality.js';
import { useIdleRotation } from './useIdleRotation.js';

export interface GraphCanvasProps {
  nodes: BrainNode[];
  edges: BrainEdge[];
  positions: Positions;
  layoutReady: boolean;
  quality: QualitySettings;
  selectedId: string | null;
  highlightedIds: readonly string[];
  focusId: string | null;
  filterQuery: string;
  onSelect: (id: string | null) => void;
  resetToken: number;
}

interface SceneProps extends GraphCanvasProps {
  autoRotate: boolean;
  autoRotateSpeed: number;
  onControlsStart: () => void;
  onControlsEnd: () => void;
}

function GraphScene(props: SceneProps): React.JSX.Element {
  const {
    nodes,
    edges,
    positions,
    layoutReady,
    quality,
    selectedId,
    highlightedIds,
    focusId,
    filterQuery,
    onSelect,
    resetToken,
    autoRotate,
    autoRotateSpeed,
    onControlsStart,
    onControlsEnd,
  } = props;
  const controls = useRef<{
    reset: () => void;
    target: { set: (x: number, y: number, z: number) => void };
  } | null>(null);
  const { camera } = useThree();
  const highlightSet = useMemo(() => new Set(highlightedIds), [highlightedIds]);
  const retrieving = highlightSet.size > 0;
  const filter = filterQuery.trim().toLowerCase();
  const appearRef = useRef(quality.reducedMotion ? 1 : 0);
  const [appear, setAppear] = useState(appearRef.current);
  const appearBucket = useRef(-1);

  const neighborOfSelected = useMemo(() => {
    const set = new Set<string>();
    if (!selectedId) return set;
    set.add(selectedId);
    for (const e of edges) {
      if (e.source === selectedId && e.target) set.add(e.target);
      if (e.target === selectedId) set.add(e.source);
    }
    return set;
  }, [edges, selectedId]);

  const revealOrder = useMemo(() => {
    const ranked = [...nodes].sort((a, b) => b.degree - a.degree || a.title.localeCompare(b.title));
    const map = new Map<string, number>();
    ranked.forEach((n, i) => map.set(n.id, i));
    return map;
  }, [nodes]);

  useEffect(() => {
    appearRef.current = quality.reducedMotion ? 1 : 0;
    appearBucket.current = -1;
    setAppear(appearRef.current);
  }, [nodes.length, quality.reducedMotion]);

  useFrame((_, delta) => {
    if (quality.reducedMotion) {
      if (appearRef.current !== 1) {
        appearRef.current = 1;
        setAppear(1);
      }
      return;
    }
    if (!layoutReady) return;
    if (appearRef.current >= 1) return;
    appearRef.current = Math.min(1, appearRef.current + delta * 0.55);
    // Bucket updates (~25/s) keep the build-up smooth without a React render per frame.
    const bucket = Math.floor(appearRef.current * 25);
    if (bucket !== appearBucket.current || appearRef.current >= 1) {
      appearBucket.current = bucket;
      setAppear(appearRef.current);
    }
  });

  useEffect(() => {
    controls.current?.reset();
    camera.position.set(0, 8, 28);
    camera.lookAt(0, 0, 0);
  }, [resetToken, camera]);

  useEffect(() => {
    if (!focusId) return;
    const p = positions[focusId];
    if (!p) return;
    camera.position.set(p[0] + 6, p[1] + 4, p[2] + 10);
    controls.current?.target.set(p[0], p[1], p[2]);
  }, [focusId, positions, camera]);

  const labelCandidates = useMemo(() => {
    if (!quality.showLabels) return [] as string[];
    return [...nodes]
      .sort((a, b) => b.degree - a.degree)
      .slice(0, quality.maxVisibleLabels)
      .map((n) => n.id);
  }, [nodes, quality]);

  const t = appear;

  return (
    <>
      <ambientLight intensity={0.55} />
      <directionalLight position={[12, 18, 10]} intensity={0.85} />
      <OrbitControls
        ref={controls as never}
        enableDamping={!quality.reducedMotion}
        dampingFactor={0.08}
        maxDistance={80}
        minDistance={4}
        autoRotate={autoRotate}
        autoRotateSpeed={autoRotateSpeed}
        onStart={onControlsStart}
        onEnd={onControlsEnd}
      />

      {edges.map((e, i) => {
        if (!e.target) return null;
        const a = positions[e.source];
        const b = positions[e.target];
        if (!a || !b) return null;
        const lit = retrieving && highlightSet.has(e.source) && highlightSet.has(e.target);
        const dim = retrieving && !lit;
        const connected =
          !selectedId || neighborOfSelected.has(e.source) || neighborOfSelected.has(e.target);
        const opacity =
          (dim || !connected ? quality.edgeOpacity * 0.2 : lit ? 0.95 : quality.edgeOpacity) * t;
        return (
          <Line
            key={`${e.source}->${e.target}:${String(i)}`}
            points={[a, b]}
            color={lit ? '#7ee7ff' : '#1b6f8c'}
            lineWidth={lit ? 2 : 1}
            transparent
            opacity={opacity}
          />
        );
      })}

      {nodes.map((n) => {
        const p = positions[n.id];
        if (!p) return null;
        const matchesFilter =
          filter === '' ||
          n.title.toLowerCase().includes(filter) ||
          n.path.toLowerCase().includes(filter) ||
          n.tags.some((tag) => tag.toLowerCase().includes(filter));
        if (!matchesFilter) return null;

        const rank = revealOrder.get(n.id) ?? 0;
        const stagger = quality.reducedMotion
          ? 1
          : Math.min(1, Math.max(0, (appear * (nodes.length + 8) - rank) / 8));
        if (stagger <= 0.02) return null;

        const isHi = highlightSet.has(n.id);
        const isSel = selectedId === n.id;
        const dim = retrieving && !isHi;
        const inNeighbor = !selectedId || neighborOfSelected.has(n.id);
        const scale = (isSel ? 1.45 : isHi ? 1.25 : 1) * (0.35 + Math.min(1.2, n.degree * 0.08));
        const color = isHi || isSel ? '#7ee7ff' : n.status === 'orphan' ? '#6a8a9a' : '#35c6e8';
        const opacity = (dim || !inNeighbor ? 0.18 : 1) * stagger;

        return (
          <group key={n.id} position={p}>
            {quality.nodeGeometry === 'sphere' ? (
              <mesh
                scale={scale}
                onClick={(ev: ThreeEvent<MouseEvent>) => {
                  ev.stopPropagation();
                  onSelect(n.id);
                }}
              >
                <sphereGeometry args={[0.35, 16, 16]} />
                <meshStandardMaterial
                  color={color}
                  emissive={isHi || isSel ? '#1b6f8c' : '#060d16'}
                  emissiveIntensity={isHi || isSel ? 0.7 : 0.15}
                  transparent
                  opacity={opacity}
                />
              </mesh>
            ) : (
              <mesh
                scale={scale * 0.55}
                onClick={(ev: ThreeEvent<MouseEvent>) => {
                  ev.stopPropagation();
                  onSelect(n.id);
                }}
              >
                <sphereGeometry args={[0.35, 8, 8]} />
                <meshBasicMaterial color={color} transparent opacity={opacity} />
              </mesh>
            )}
            {labelCandidates.includes(n.id) && (isSel || isHi || !retrieving) && (
              <Billboard position={[0, 0.7, 0]}>
                <Text
                  fontSize={0.35}
                  color="#cfeefb"
                  anchorX="center"
                  anchorY="middle"
                  outlineWidth={0.02}
                  outlineColor="#060d16"
                >
                  {n.title}
                </Text>
              </Billboard>
            )}
          </group>
        );
      })}
    </>
  );
}

function FpsMeter({ onFps }: { onFps: (n: number) => void }): null {
  const frames = useRef(0);
  const last = useRef(performance.now());
  useFrame(() => {
    frames.current += 1;
    const now = performance.now();
    if (now - last.current >= 1000) {
      onFps(frames.current);
      frames.current = 0;
      last.current = now;
    }
  });
  return null;
}

export function GraphCanvas(props: GraphCanvasProps): React.JSX.Element {
  const [fps, setFps] = useState(0);
  const rotation = useIdleRotation(props.quality.reducedMotion);

  return (
    <div className="brain-canvas-wrap" {...rotation.containerHandlers}>
      <Canvas
        dpr={props.quality.dpr}
        camera={{ position: [0, 8, 28], fov: 50, near: 0.1, far: 200 }}
        gl={{ antialias: props.quality.tier !== 'low', powerPreference: 'high-performance' }}
        onCreated={({ gl }) => {
          gl.setClearColor('#060d16');
        }}
      >
        <FpsMeter onFps={setFps} />
        <GraphScene
          {...props}
          autoRotate={rotation.autoRotate}
          autoRotateSpeed={rotation.autoRotateSpeed}
          onControlsStart={rotation.onControlsStart}
          onControlsEnd={rotation.onControlsEnd}
        />
      </Canvas>
      <div className="brain-fps" aria-hidden="true">
        {fps > 0 ? `${String(Math.round(fps))} fps` : ''}
      </div>
    </div>
  );
}
