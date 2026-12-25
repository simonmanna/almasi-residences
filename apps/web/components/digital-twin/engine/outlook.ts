import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

/** Metres to the city, taken as one distance: enough for the view to shift behind the glass as a visitor walks. */
const AWAY = 70;

/**
 * The view from a home's windows, drawn once in every direction and then shown
 * as a backdrop. The hills, the gardens and the street are the costliest things
 * in the scene and a visitor indoors sees them only through a window, from far off.
 */
export class Outlook {
  readonly mesh: THREE.Mesh<THREE.BoxGeometry, THREE.ShaderMaterial>;
  private cube: THREE.WebGLCubeRenderTarget;
  private face: THREE.WebGLRenderTarget | null = null;
  private camera = new THREE.PerspectiveCamera(90, 1, 0.1, 9000);
  private copy = new FullScreenQuad(
    new THREE.ShaderMaterial({
      uniforms: { face: { value: null } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: 'uniform sampler2D face; varying vec2 vUv; void main(){ gl_FragColor = vec4(min(texture2D(face, vUv).rgb, vec3(48.0)), 1.0); }',
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  /** The whole view is in hand. */
  ready = false;
  private next = 0;

  constructor(private size: number) {
    this.cube = new THREE.WebGLCubeRenderTarget(size, {
      format: THREE.RGBFormat,
      type: THREE.UnsignedInt101111Type,
      generateMipmaps: false,
      minFilter: THREE.LinearFilter,
      depthBuffer: false,
    });
    this.mesh = new THREE.Mesh(
      new THREE.BoxGeometry(2, 2, 2),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        toneMapped: true,
        uniforms: { view: { value: this.cube.texture }, centre: { value: new THREE.Vector3() } },
        // Behind everything, whatever its size.
        vertexShader:
          'varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0); gl_Position = p.xyww; }',
        fragmentShader: `
          uniform samplerCube view; uniform vec3 centre; varying vec3 vDir;
          void main(){
            vec3 d = normalize(vDir);
            vec3 o = cameraPosition - centre;
            float b = dot(o, d);
            vec3 p = o + d * (sqrt(max(0.0, b * b - dot(o, o) + ${(AWAY * AWAY).toFixed(1)})) - b);
            gl_FragColor = vec4(textureCube(view, p).rgb, 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
      }),
    );
    this.mesh.frustumCulled = false;
    // After the rooms, so it costs only what shows through the windows.
    this.mesh.renderOrder = 2;
    this.mesh.visible = false;
    this.mesh.raycast = () => {};
  }

  /** The view is out of date: another home, another hour. */
  stale() {
    this.ready = false;
    this.next = 0;
  }

  /** Draws one of the six directions from `centre`. Returns true once all are in. */
  capture(renderer: THREE.WebGLRenderer, scene: THREE.Scene, centre: THREE.Vector3): boolean {
    const i = this.next;
    // Smoothed at the edges, which a cube cannot be: each face is drawn flat and copied over.
    this.face ??= new THREE.WebGLRenderTarget(this.size, this.size, { type: THREE.HalfFloatType, samples: 4 });
    const was = renderer.getRenderTarget();
    const cam = this.camera;
    cam.position.copy(centre);
    // The six directions, turned as a cube texture stores them.
    const [d, up] = (
      [
        [[1, 0, 0], [0, -1, 0]],
        [[-1, 0, 0], [0, -1, 0]],
        [[0, 1, 0], [0, 0, 1]],
        [[0, -1, 0], [0, 0, -1]],
        [[0, 0, 1], [0, -1, 0]],
        [[0, 0, -1], [0, -1, 0]],
      ] as const
    )[i]!;
    cam.up.set(up[0], up[1], up[2]);
    cam.lookAt(centre.x + d[0], centre.y + d[1], centre.z + d[2]);
    cam.updateMatrixWorld();
    this.mesh.visible = false;
    renderer.setRenderTarget(this.face);
    renderer.clear();
    renderer.render(scene, cam);
    (this.copy.material as THREE.ShaderMaterial).uniforms.face!.value = this.face.texture;
    renderer.setRenderTarget(this.cube, i);
    this.copy.render(renderer);
    renderer.setRenderTarget(was);
    this.next = i + 1;
    if (this.next < 6) return false;
    this.next = 0;
    this.ready = true;
    this.mesh.material.uniforms.centre!.value.copy(centre);
    this.face.dispose();
    this.face = null;
    return true;
  }

  dispose() {
    this.cube.dispose();
    this.face?.dispose();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    (this.copy.material as THREE.Material).dispose();
    this.copy.dispose();
  }
}
