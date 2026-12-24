import * as THREE from 'three';
import { loft, type Bucket } from './geometry';

/** A mid-size SUV, 4.6 m long, nose toward +x: lofted body, dark glass, alloy wheels, slim lamps. */
export function suv(b: Bucket, x: number, z: number, ry: number, paint: string) {
  const m = new THREE.Matrix4().makeRotationY(ry).setPosition(x, 0, z);
  const add = (key: string, g: THREE.BufferGeometry) => b.add(key, g, m);
  const box = (key: string, cx: number, cy: number, cz: number, w: number, h: number, d: number) => add(key, new THREE.BoxGeometry(w, h, d).translate(cx, cy, cz));
  // The lower body: bumpers tucked in, a level shoulder, a bonnet that falls away.
  add(
    paint,
    loft(
      [
        { x: -2.3, y0: 0.5, y1: 0.9, w0: 0.7, w1: 0.66 },
        { x: -2.24, y0: 0.4, y1: 1.0, w0: 0.82, w1: 0.76 },
        { x: -2.05, y0: 0.34, y1: 1.05, w0: 0.9, w1: 0.83 },
        { x: -1.4, y0: 0.32, y1: 1.07, w0: 0.94, w1: 0.86 },
        { x: 0.2, y0: 0.31, y1: 1.04, w0: 0.94, w1: 0.86 },
        { x: 1.0, y0: 0.31, y1: 1.02, w0: 0.94, w1: 0.85 },
        { x: 1.7, y0: 0.32, y1: 0.95, w0: 0.92, w1: 0.8 },
        { x: 2.1, y0: 0.35, y1: 0.86, w0: 0.86, w1: 0.72 },
        { x: 2.27, y0: 0.42, y1: 0.76, w0: 0.74, w1: 0.62 },
        { x: 2.31, y0: 0.48, y1: 0.7, w0: 0.62, w1: 0.55 },
      ],
      0.72,
      40,
    ),
  );
  // Glasshouse, and the roof over it.
  const house = (inset: number, top: number) => [
    { x: -2.12 + inset, y0: 0.98, y1: 1.06, w0: 0.8 - inset, w1: 0.76 - inset },
    { x: -1.86 + inset, y0: 0.98, y1: 1.46, w0: 0.82 - inset, w1: 0.64 - inset },
    { x: -1.55, y0: 0.98, y1: top - 0.03, w0: 0.83 - inset, w1: 0.62 - inset },
    { x: -0.6, y0: 0.98, y1: top, w0: 0.84 - inset, w1: 0.62 - inset },
    { x: 0.05, y0: 0.98, y1: top - 0.03, w0: 0.84 - inset, w1: 0.61 - inset },
    { x: 0.5, y0: 0.98, y1: 1.38, w0: 0.83 - inset, w1: 0.66 - inset },
    { x: 1.02 - inset, y0: 0.97, y1: 1.05, w0: 0.8 - inset, w1: 0.74 - inset },
  ];
  add('carGlass', loft(house(0, 1.6), 0.8, 36));
  add(paint, loft([
    { x: -1.98, y0: 1.5, y1: 1.54, w0: 0.6, w1: 0.56 },
    { x: -1.6, y0: 1.55, y1: 1.63, w0: 0.655, w1: 0.6 },
    { x: -0.6, y0: 1.58, y1: 1.67, w0: 0.655, w1: 0.6 },
    { x: 0.05, y0: 1.54, y1: 1.62, w0: 0.645, w1: 0.58 },
    { x: 0.2, y0: 1.52, y1: 1.56, w0: 0.6, w1: 0.55 },
  ], 0.6, 24));
  for (const s of [-1, 1]) {
    // Pillars, roof rails, mirrors, sills, door shuts and handles.
    for (const px of [-0.42, -1.42]) add('black', new THREE.BoxGeometry(0.09, 0.56, 0.02).rotateX(s * -0.38).translate(px, 1.29, s * 0.745));
    box('chrome', -0.7, 1.68, s * 0.56, 1.7, 0.025, 0.03);
    add(paint, new THREE.SphereGeometry(0.11, 14, 10).scale(0.8, 0.7, 1.1).translate(0.62, 1.1, s * 0.98));
    box('black', 0, 0.36, s * 0.92, 2.1, 0.12, 0.08);
    for (const px of [0.62, -0.42, -1.3]) box('black', px, 0.72, s * 0.921, 0.008, 0.55, 0.012);
    for (const px of [-0.24, -1.12]) box('chrome', px, 0.92, s * 0.915, 0.18, 0.022, 0.03);
    for (const px of [1.42, -1.42]) {
      // A dark arch around each wheel, then tyre, rim and ten spokes.
      add('black', new THREE.CylinderGeometry(0.43, 0.43, 0.09, 32).rotateX(Math.PI / 2).translate(px, 0.4, s * 0.895));
      add('tyre', new THREE.TorusGeometry(0.29, 0.085, 12, 32).scale(1, 1, 1.35).translate(px, 0.37, s * 0.87));
      add('black', new THREE.CylinderGeometry(0.25, 0.25, 0.04, 28).rotateX(Math.PI / 2).translate(px, 0.37, s * 0.93));
      add('chrome', new THREE.TorusGeometry(0.245, 0.014, 8, 32).translate(px, 0.37, s * 0.965));
      for (let i = 0; i < 10; i++) add('chrome', new THREE.BoxGeometry(0.032, 0.21, 0.018).translate(0, 0.13, 0).rotateZ((i / 10) * Math.PI * 2).translate(px, 0.37, s * 0.96));
      add('chrome', new THREE.CylinderGeometry(0.045, 0.045, 0.03, 14).rotateX(Math.PI / 2).translate(px, 0.37, s * 0.965));
    }
    add('bulb', new THREE.BoxGeometry(0.05, 0.03, 0.34).rotateY(s * 0.42).translate(2.2, 0.79, s * 0.55));
    add('carGlass', new THREE.BoxGeometry(0.06, 0.11, 0.38).rotateY(s * 0.42).translate(2.17, 0.73, s * 0.55));
    add('tail', new THREE.BoxGeometry(0.04, 0.045, 0.36).rotateY(s * -0.2).translate(-2.25, 0.92, s * 0.52));
  }
  box('tail', -2.29, 0.92, 0, 0.02, 0.018, 0.8);
  box('black', 2.29, 0.55, 0, 0.05, 0.14, 1.0);
  box('black', -2.27, 0.5, 0, 0.06, 0.16, 1.15);
  box('potWhite', -2.31, 0.72, 0, 0.012, 0.11, 0.48);
}
