import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

/**
 * The picture while a visitor walks: the scene drawn once, then one step to the
 * screen that caps the glare, sharpens and tones. The full chain of passes would
 * cost more than the room itself.
 */
export class LiveView {
  private target: THREE.WebGLRenderTarget;
  private quad: FullScreenQuad;
  private material: THREE.ShaderMaterial;

  constructor() {
    this.target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 2 });
    this.material = new THREE.ShaderMaterial({
      uniforms: { frame: { value: this.target.texture }, texel: { value: new THREE.Vector2() }, ceiling: { value: 7 }, crisp: { value: 0.35 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `
        uniform sampler2D frame; uniform vec2 texel; uniform float ceiling; uniform float crisp; varying vec2 vUv;
        vec3 at(vec2 o){ return min(texture2D(frame, vUv + o * texel).rgb, vec3(ceiling)); }
        void main(){
          vec3 c = at(vec2(0.0));
          vec3 n = at(vec2(0.0, 1.0)), s = at(vec2(0.0, -1.0)), e = at(vec2(1.0, 0.0)), w = at(vec2(-1.0, 0.0));
          vec3 lo = min(c, min(min(n, s), min(e, w))), hi = max(c, max(max(n, s), max(e, w)));
          // Sharper, but never past its neighbours: no halos round a lamp.
          vec3 k = clamp(c + (c * 4.0 - n - s - e - w) * crisp, lo, hi);
          gl_FragColor = vec4(k, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      depthTest: false,
      depthWrite: false,
    });
    this.quad = new FullScreenQuad(this.material);
  }

  setSize(w: number, h: number) {
    this.target.setSize(Math.round(w), Math.round(h));
    this.material.uniforms.texel!.value.set(1 / this.target.width, 1 / this.target.height);
  }

  /** What the rooms' shaders are compiled against. */
  get surface() {
    return this.target;
  }

  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, ceiling: number) {
    this.material.uniforms.ceiling!.value = ceiling;
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    this.quad.render(renderer);
  }

  dispose() {
    this.target.dispose();
    this.material.dispose();
    this.quad.dispose();
  }
}
