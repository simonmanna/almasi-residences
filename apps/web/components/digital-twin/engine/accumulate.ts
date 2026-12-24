import * as THREE from 'three';
import { FullScreenQuad, Pass } from 'three/examples/jsm/postprocessing/Pass.js';

/**
 * Averages successive frames of a scene that holds still. The engine moves the
 * light and the camera a little between them, so the average has the soft
 * shadows, shaded corners and clean edges one frame cannot.
 *
 * It never writes to the canvas: the passes after it decide when to show it.
 */
export class AccumulatePass extends Pass {
  private a: THREE.WebGLRenderTarget;
  private b: THREE.WebGLRenderTarget;
  private quad: FullScreenQuad;
  private material: THREE.ShaderMaterial;
  /** Frames averaged so far. */
  count = 0;

  constructor(w: number, h: number) {
    super();
    const opts = { type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false } as const;
    this.a = new THREE.WebGLRenderTarget(w, h, opts);
    this.b = new THREE.WebGLRenderTarget(w, h, opts);
    this.material = new THREE.ShaderMaterial({
      uniforms: { mean: { value: null }, frame: { value: null }, share: { value: 1 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      // One stray highlight must not outshine sixty honest samples.
      fragmentShader:
        'uniform sampler2D mean; uniform sampler2D frame; uniform float share; varying vec2 vUv; void main(){ vec3 f = texture2D(frame, vUv).rgb; f = clamp(f, 0.0, 14.0); vec3 m = share >= 1.0 ? vec3(0.0) : texture2D(mean, vUv).rgb; gl_FragColor = vec4(mix(m, f, share), 1.0); }',
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.quad = new FullScreenQuad(this.material);
  }

  reset() {
    this.count = 0;
  }

  override setSize(w: number, h: number) {
    this.a.setSize(w, h);
    this.b.setSize(w, h);
    this.reset();
  }

  override render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget) {
    this.count++;
    const u = this.material.uniforms;
    u.mean!.value = this.a.texture;
    u.frame!.value = readBuffer.texture;
    u.share!.value = 1 / this.count;
    renderer.setRenderTarget(this.b);
    this.quad.render(renderer);
    [this.a, this.b] = [this.b, this.a];
    u.frame!.value = this.a.texture;
    u.share!.value = 1;
    renderer.setRenderTarget(writeBuffer);
    this.quad.render(renderer);
  }

  override dispose() {
    this.a.dispose();
    this.b.dispose();
    this.material.dispose();
    this.quad.dispose();
  }
}
