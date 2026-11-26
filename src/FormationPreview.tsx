import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { Sheet } from "./model";
import { compilePanels, panels } from "./geometry";
export default function FormationPreview({
  sheet,
  finalSheet,
  viewDirection,
}: {
  sheet: Sheet;
  finalSheet: Sheet;
  viewDirection?: [number, number, number];
}) {
  const host = useRef<HTMLDivElement>(null),
    latest = useRef(sheet),
    [error, setError] = useState("");
  latest.current = sheet;
  useEffect(() => {
    const el = host.current!;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
      setError("");
    } catch {
      setError("三维预览不可用，请检查图形加速设置。");
      return;
    }
    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#edf2f8");
    const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 100000),
      controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    el.appendChild(renderer.domElement);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x65728a, 2));
    const light = new THREE.DirectionalLight(0xffffff, 2.5);
    light.position.set(150, 300, 250);
    scene.add(light);
    const topology = compilePanels(finalSheet),
      geometry = new THREE.BufferGeometry(),
      positions = new Float32Array(
        topology.pieces.reduce((n, p) => n + p.flat().length, 0) * 3,
      ),
      indices: number[] = [];
    let offset = 0;
    for (const poly of topology.pieces) {
      const vectors = poly.map((r) => r.map((p) => new THREE.Vector2(...p)));
      for (const t of THREE.ShapeUtils.triangulateShape(
        vectors[0],
        vectors.slice(1),
      ))
        indices.push(offset + t[0], offset + t[2], offset + t[1]);
      offset += poly.flat().length;
    }
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setIndex(indices);
    const material = new THREE.MeshStandardMaterial({
      color: "#e8dcbf",
      roughness: 0.8,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geometry, material);
    scene.add(mesh);
    const edgeGeometry = new THREE.BufferGeometry(),
      edgeMaterial = new THREE.LineBasicMaterial({ color: "#596579" }),
      edges = new THREE.LineSegments(edgeGeometry, edgeMaterial);
    scene.add(edges);
    const update = (s: Sheet) => {
      const byId = new Map(s.creases.map((c) => [c.id, c]));
      const pose = panels(s, 1, {
        ...topology,
        graph: topology.graph.map((es) =>
          es.map((e) => ({ ...e, c: byId.get(e.c.id)! })),
        ),
      });
      let i = 0;
      const linePoints: THREE.Vector3[] = [];
      for (const p of pose.panels) {
        for (const v of p.polygon.flat()) {
          const q = new THREE.Vector3(v[0], 0, v[1]).applyMatrix4(p.matrix);
          positions[i++] = q.x;
          positions[i++] = q.y;
          positions[i++] = q.z;
        }
        for (const ring of p.polygon)
          ring.forEach((v, j) => {
            const w = ring[(j + 1) % ring.length];
            linePoints.push(
              new THREE.Vector3(v[0], 0, v[1]).applyMatrix4(p.matrix),
              new THREE.Vector3(w[0], 0, w[1]).applyMatrix4(p.matrix),
            );
          });
      }
      geometry.attributes.position.needsUpdate = true;
      geometry.computeVertexNormals();
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();
      edgeGeometry.setFromPoints(linePoints);
      edgeGeometry.computeBoundingSphere();
      return geometry.boundingBox!;
    };
    const box = update(finalSheet).clone(),
      center = box.getCenter(new THREE.Vector3()),
      size = box.getSize(new THREE.Vector3()),
      span = Math.max(size.x, size.y, size.z, 10);
    camera.position
      .copy(center)
      .add(
        new THREE.Vector3(
          ...(viewDirection || ([1.3, 1, 1.5] as [number, number, number])),
        )
          .normalize()
          .multiplyScalar(span * 3),
      );
    camera.near = Math.max(0.05, span / 1000);
    camera.far = span * 200;
    controls.target.copy(center);
    const grid = new THREE.GridHelper(span * 4, 20, 0xb8c5d6, 0xdce4ee);
    grid.position.set(center.x, box.min.y - 0.5, center.z);
    scene.add(grid);
    const resize = () => {
      const r = el.getBoundingClientRect();
      renderer.setSize(r.width, r.height);
      camera.aspect = r.width / Math.max(r.height, 1);
      camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    resize();
    let frame = 0,
      last: Sheet | undefined;
    const animate = () => {
      if (last !== latest.current) {
        update(latest.current);
        last = latest.current;
      }
      controls.update();
      renderer.render(scene, camera);
      frame = requestAnimationFrame(animate);
    };
    animate();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      controls.dispose();
      geometry.dispose();
      material.dispose();
      edgeGeometry.dispose();
      edgeMaterial.dispose();
      grid.geometry.dispose();
      (grid.material as THREE.Material).dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    };
  }, [finalSheet, viewDirection]);
  return (
    <div className="formation-canvas" ref={host} aria-label="AI 成品三维预览">
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
