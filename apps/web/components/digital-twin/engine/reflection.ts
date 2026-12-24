import * as THREE from 'three';

/**
 * The wet street's mirror: the scene drawn once more from under the road, which
 * the road's own shader then lays over its puddles. Costs a second drawing of
 * the scene, so the engine asks for it only when it can afford one.
 */
export class StreetMirror {
  readonly target = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType, samples: 0 });
  readonly uniforms = {
    mirror: { value: this.target.texture },
    mirrorMatrix: { value: new THREE.Matrix4() },
    mirrorAmount: { value: 0 },
    /** Shifts from sample to sample while a still builds up, which blurs the reflection the way rough asphalt does. */
    mirrorSeed: { value: 0 },
  };
  private camera = new THREE.PerspectiveCamera();
  private plane = new THREE.Plane();
  private clip = new THREE.Vector4();
  private q = new THREE.Vector4();

  constructor(private level: number) {}

  setSize(w: number, h: number) {
    this.target.setSize(Math.max(2, Math.round(w)), Math.max(2, Math.round(h)));
  }

  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, from: THREE.PerspectiveCamera, hide: THREE.Object3D[]) {
    if (from.position.y <= this.level + 0.05) return;
    const c = this.camera;
    const flip = (v: THREE.Vector3) => v.set(v.x, 2 * this.level - v.y, v.z);
    const look = from.getWorldDirection(new THREE.Vector3()).add(from.position);
    c.position.copy(flip(from.position.clone()));
    c.up.set(0, 1, 0).applyQuaternion(from.quaternion).reflect(new THREE.Vector3(0, 1, 0));
    c.lookAt(flip(look));
    c.far = from.far;
    c.updateMatrixWorld();
    c.projectionMatrix.copy(from.projectionMatrix);
    this.uniforms.mirrorMatrix.value
      .set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(c.projectionMatrix)
      .multiply(c.matrixWorldInverse);
    // An oblique near plane on the road, so nothing below it is drawn (Lengyel).
    this.plane.setFromNormalAndCoplanarPoint(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, this.level, 0)).applyMatrix4(c.matrixWorldInverse);
    this.clip.set(this.plane.normal.x, this.plane.normal.y, this.plane.normal.z, this.plane.constant);
    const e = c.projectionMatrix.elements;
    this.q.set((Math.sign(this.clip.x) + e[8]!) / e[0]!, (Math.sign(this.clip.y) + e[9]!) / e[5]!, -1, (1 + e[10]!) / e[14]!);
    this.clip.multiplyScalar(2 / this.clip.dot(this.q));
    e[2] = this.clip.x;
    e[6] = this.clip.y;
    e[10] = this.clip.z + 1;
    e[14] = this.clip.w;
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
    const shown = hide.map((o) => o.visible);
    for (const o of hide) o.visible = false;
    const was = renderer.getRenderTarget();
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(scene, c);
    renderer.setRenderTarget(was);
    hide.forEach((o, i) => (o.visible = shown[i]!));
  }

  dispose() {
    this.target.dispose();
  }
}

/** Gives a road material the mirror, strongest in its puddles and at a glancing angle. */
export function wetRoad(m: THREE.MeshStandardMaterial, mirror: StreetMirror) {
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, mirror.uniforms);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nuniform mat4 mirrorMatrix; varying vec4 vMirror; varying vec3 vRoad;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvRoad = (modelMatrix * vec4(transformed, 1.0)).xyz; vMirror = mirrorMatrix * vec4(vRoad, 1.0);');
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform sampler2D mirror; uniform float mirrorAmount; uniform float mirrorSeed; varying vec4 vMirror; varying vec3 vRoad;
float roadHash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }`,
      )
      .replace(
        '#include <opaque_fragment>',
        `if (mirrorAmount > 0.0) {
  float wet = 1.0 - smoothstep(0.12, 0.62, roughnessFactor);
  float glance = pow(1.0 - clamp(dot(normalize(vViewPosition), normalize(vNormal)), 0.0, 1.0), 3.0);
  vec2 at = vMirror.xy / vMirror.w;
  vec3 seen = vec3(0.0);
  for (int i = 0; i < 6; i++) {
    float a = roadHash(gl_FragCoord.xy + float(i) * 7.1 + mirrorSeed * 13.7);
    float b = roadHash(gl_FragCoord.yx + float(i) * 3.3 + mirrorSeed * 5.9);
    // Rough asphalt smears a reflection along the line of sight far more than across it.
    vec2 blur = vec2(a - 0.5, (b - 0.5) * 5.0) * mix(0.022, 0.003, wet);
    seen += min(texture2D(mirror, clamp(at + blur + normal.xz * 0.012 * (1.0 - wet), 0.001, 0.999)).rgb, vec3(6.0));
  }
  outgoingLight = mix(outgoingLight, seen / 6.0, mirrorAmount * (0.05 + 0.8 * glance) * mix(0.35, 1.0, wet));
}
#include <opaque_fragment>`,
      );
  };
  m.customProgramCacheKey = () => 'wet-road';
}
