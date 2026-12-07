import { useEffect, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export interface CustomPropItem {
  id: string;
  name: string;
  url: string;
  position: [number, number, number];
}

interface CustomGlbPropProps {
  item: CustomPropItem;
  selected: boolean;
  selectable: boolean;
  onSelect: (id: string, obj: THREE.Object3D) => void;
}

/**
 * Loads any user-uploaded .glb / .gltf 3D model, auto-normalizes its scale
 * so it sits cleanly on the reflective floor, and lets the user move/rotate/scale it.
 */
export default function CustomGlbProp({
  item,
  selected,
  selectable,
  onSelect,
}: CustomGlbPropProps) {
  const [scene, setScene] = useState<THREE.Group | null>(null);

  useEffect(() => {
    let alive = true;
    const loader = new GLTFLoader();
    loader.load(
      item.url,
      (gltf) => {
        if (!alive) return;
        const root = gltf.scene;
        // Auto-fit to ~1.6m height and rest on Y=0
        const box = new THREE.Box3().setFromObject(root);
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(center);

        const maxDim = Math.max(size.x, size.y, size.z, 0.001);
        const scale = 1.65 / maxDim;
        root.scale.setScalar(scale);
        root.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);

        root.traverse((child) => {
          if ((child as THREE.Mesh).isMesh) {
            child.castShadow = true;
            child.receiveShadow = true;
          }
        });

        const wrapper = new THREE.Group();
        wrapper.add(root);
        setScene(wrapper);
      },
      undefined,
      (err) => {
        console.error('[Animate] Could not load 3D model:', err);
      },
    );

    return () => {
      alive = false;
      setScene(null);
    };
  }, [item.url]);

  if (!scene) return null;

  return (
    <group
      name={item.id}
      position={item.position}
      onClick={(e) => {
        if (!selectable) return;
        e.stopPropagation();
        onSelect(item.id, e.eventObject);
      }}
    >
      <primitive object={scene} />
      {selected && (
        <mesh position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.85, 0.95, 48]} />
          <meshBasicMaterial color={[0.6, 2.3, 3.2]} toneMapped={false} side={THREE.DoubleSide} />
        </mesh>
      )}
    </group>
  );
}
