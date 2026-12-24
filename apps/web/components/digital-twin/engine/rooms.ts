import * as THREE from 'three';

/**
 * What a passer-by sees through a window: a room with depth, drawn by the
 * window's own shader. A ray from the eye is followed to the wall, floor or
 * ceiling it would meet, so the room shifts behind the glass as the camera moves,
 * for the price of one flat panel.
 */
let seed = 0;
export const resetRooms = () => (seed = 0);

/** A window panel `w` by `h`, its sill `y0` above the floor, looking into a room of its own. */
export function roomPanel(w: number, h: number, y0 = 0) {
  const g = new THREE.PlaneGeometry(w, h);
  const id = (seed++ * 37) % 128;
  const uv = g.attributes.uv!;
  const p = g.attributes.position!;
  // Metres across from the middle of the window, with the room's number in the whole hundreds.
  for (let i = 0; i < uv.count; i++) uv.setXY(i, id * 100 + 50 + p.getX(i), p.getY(i) + h / 2 + y0);
  return g;
}

const FRAGMENT = `
varying vec2 vRoom; varying vec3 vAt; varying vec3 vOut;
float roomHash(float n){ return fract(sin(n * 91.345) * 47453.545); }
float roomBox(vec2 p, vec2 c, vec2 h, float r){ vec2 d = abs(p - c) - h + r; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r; }
vec3 room(){
  float id = floor(vRoom.x / 100.0);
  vec3 p = vec3(vRoom.x - id * 100.0 - 50.0, vRoom.y, 0.0);
  float r1 = roomHash(id + 1.0), r2 = roomHash(id + 17.0), r3 = roomHash(id + 41.0), r4 = roomHash(id + 73.0);
  vec3 ray = normalize(vAt - cameraPosition);
  vec3 n = normalize(vOut);
  vec3 across = normalize(cross(vec3(0.0, 1.0, 0.0), n));
  vec3 d = vec3(dot(ray, across), ray.y, max(0.02, -dot(ray, n)));
  const float W = 2.75; const float H = 3.05; float D = 4.2 + r1 * 1.6;
  float tx = ((d.x > 0.0 ? W : -W) - p.x) / (abs(d.x) < 1e-4 ? 1e-4 : d.x);
  float ty = ((d.y > 0.0 ? H : 0.0) - p.y) / (abs(d.y) < 1e-4 ? 1e-4 : d.y);
  float tz = D / d.z;
  float t = min(tx, min(ty, tz));
  vec3 q = p + d * t;
  vec3 wall = mix(vec3(0.80, 0.70, 0.57), vec3(0.86, 0.80, 0.71), r2);
  vec3 col;
  // Light falls from the ceiling and dies away toward the floor and the corners.
  float fall = 0.38 + 0.62 * exp(-pow(H - q.y, 2.0) * 0.16) ;
  if (t == tz) {
    col = wall;
    if (r3 < 0.34) col = mix(vec3(0.20, 0.115, 0.065), vec3(0.27, 0.16, 0.09), step(0.5, fract(q.x * 3.6)));
    vec2 art = vec2((r4 - 0.5) * 1.6, 1.75);
    float frame = roomBox(q.xy, art, vec2(0.62, 0.45), 0.01);
    if (frame < 0.0) col = frame > -0.035 ? vec3(0.07, 0.05, 0.04) : mix(vec3(0.62, 0.42, 0.26), vec3(0.24, 0.29, 0.27), smoothstep(-0.2, 0.25, sin(q.x * 5.0 + r1 * 9.0) * 0.3 + q.y - 1.75));
    float pool = exp(-pow(fract((q.x + W) / 1.375) - 0.5, 2.0) * 16.0) * exp(-(H - q.y) * 1.1);
    col *= fall * (0.75 + 0.9 * pool);
  } else if (t == tx) {
    col = wall * 0.86 * fall * (1.05 - 0.09 * q.z);
    // A doorway through to the rest of the home.
    if (d.x * (r2 - 0.5) > 0.0 && abs(q.z - D * 0.62) < 0.45 && q.y < 2.2) col = vec3(0.46, 0.33, 0.21) * (0.7 + 0.3 * r3);
  } else if (d.y > 0.0) {
    vec2 g = vec2(mod(q.x + W, 1.833) - 0.9165, mod(q.z, 2.0) - 1.0);
    float lamp = length(g);
    col = vec3(0.80, 0.73, 0.63) * (0.62 + 0.25 * exp(-lamp * 3.0)) + vec3(4.2, 3.2, 2.1) * smoothstep(0.075, 0.05, lamp);
  } else {
    col = mix(vec3(0.33, 0.22, 0.135), vec3(0.42, 0.29, 0.18), roomHash(floor(q.x * 5.0) + id)) * 0.78;
    if (abs(q.x) < 1.35 && abs(q.z - 2.5) < 0.95) col = vec3(0.60, 0.54, 0.45) * 0.8;
    // Daylight or dusk on the boards nearest the glass.
    col *= 0.8 + 0.3 * exp(-q.z);
  }
  // Furniture stands on two planes across the room.
  float s2 = 2.7 / d.z; vec3 f = p + d * s2;
  if (s2 < t) {
    float side = r1 > 0.5 ? 1.0 : -1.0;
    float back = roomBox(f.xy, vec2(side * 0.25, 0.52), vec2(1.12, 0.34), 0.1);
    float seat = roomBox(f.xy, vec2(side * 0.25, 0.28), vec2(1.24, 0.2), 0.08);
    vec3 cloth = mix(vec3(0.60, 0.54, 0.45), vec3(0.32, 0.31, 0.25), step(0.6, r4));
    if (min(back, seat) < 0.0) col = cloth * (0.5 + 0.42 * smoothstep(0.1, 0.85, f.y));
    float pole = roomBox(f.xy, vec2(side * 1.75, 0.75), vec2(0.014, 0.75), 0.0);
    float shade = roomBox(f.xy, vec2(side * 1.75, 1.62), vec2(0.2 - (f.y - 1.62) * 0.22, 0.15), 0.01);
    if (pole < 0.0) col = vec3(0.10, 0.08, 0.06);
    if (shade < 0.0) col = vec3(2.3, 1.65, 0.98);
    col += vec3(0.42, 0.27, 0.14) * exp(-dot(f.xy - vec2(side * 1.75, 1.62), f.xy - vec2(side * 1.75, 1.62)) * 2.2);
  }
  float s1 = 1.55 / d.z; vec3 e = p + d * s1;
  if (s1 < t && r3 > 0.45) {
    float pend = roomBox(e.xy, vec2((r2 - 0.5) * 2.2, 2.22), vec2(0.2, 0.1), 0.09);
    float cord = roomBox(e.xy, vec2((r2 - 0.5) * 2.2, 2.7), vec2(0.007, 0.42), 0.0);
    if (cord < 0.0) col = vec3(0.12, 0.10, 0.08);
    if (pend < 0.0) col = vec3(2.7, 2.0, 1.25);
  }
  // Sheers, gathered at either side or half drawn.
  float s0 = 0.16 / d.z; vec3 c = p + d * s0;
  float drawn = r4 < 0.22 ? 2.6 : mix(0.45, 1.25, r2);
  float open = W - drawn - 0.45;
  float edge = smoothstep(open, open + 0.12, abs(c.x + (r1 - 0.5) * 0.5));
  float pleat = 0.5 + 0.5 * sin(c.x * 34.0 + sin(c.x * 7.0) * 2.0 + r3 * 6.0);
  vec3 sheer = vec3(0.98, 0.86, 0.68) * (0.40 + 0.34 * pleat) * (0.72 + 0.28 * c.y / H);
  col = mix(col, sheer, edge * (0.60 + 0.24 * pleat));
  // The colours above are named as the eye sees them; light adds up in linear.
  col = pow(max(col, 0.0), vec3(2.2)) * vec3(1.75, 1.28, 0.88);
  // Not everybody is at home.
  return col * (roomHash(id + 5.0) < 0.14 ? 0.16 : 0.9 + 0.4 * r3);
}`;

/** The window material; the engine scales its colour with the hour. */
export function roomMaterial() {
  const m = new THREE.MeshBasicMaterial({ color: '#FFFFFF' });
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vRoom; varying vec3 vAt; varying vec3 vOut;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvRoom = uv; vAt = (modelMatrix * vec4(transformed, 1.0)).xyz; vOut = mat3(modelMatrix) * normal;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAGMENT}`)
      .replace('#include <map_fragment>', 'diffuseColor.rgb *= room();');
  };
  m.customProgramCacheKey = () => 'room';
  return m;
}
