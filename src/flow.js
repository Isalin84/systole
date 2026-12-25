// flow.js — слой кровотока: частицы на путях (flowpaths.js). Положение
// частицы — функция времени: s = (s₀ + C_k(T)/A_k) mod L_k, где C_k —
// накопленный объём через привод сегмента (клапан или сглаженный поток
// сосуда). Ничего не интегрируется: пауза и скраб воспроизводимы, через
// закрытый клапан частицы не проходят, потому что накопленный объём через
// него не растёт. В вершинном шейдере точка пути деформируется тем же полем,
// что и ткань.
import * as THREE from 'three';
import { buildSegments, pathsTexture, DRIVES, SAMPLES } from './flowpaths.js';
import { DEFORM_UNIFORMS } from './materials.js';
import { DEFORM_GLSL } from './deform.js';

export const FLOW_COLORS = { venous: 0x6f86c8, arterial: 0xe0574d };

// Накопленные объёмы приводов (мл) для удара и момента t в нём.
export function driveVolumes(cycle, t, beat) {
  const c = cycle.cumFlow(t), sv = cycle.lv.sv, base = beat.svBefore;
  const steady = base + sv * cycle.wrap(t) / cycle.rr;
  return {
    mitral: base + c.lvIn, aortic: base + c.lvOut, tricuspid: base + c.rvIn, pulmonary: base + c.rvOut,
    venous: steady,
    systemic: 0.6 * steady + 0.4 * (base + c.lvOut),
    pulmArt: 0.6 * steady + 0.4 * (base + c.rvOut),
    laa: beat.aBefore + c.laA,
  };
}

export function buildFlow({ vessels, total = 6000, seed = 7 }) {
  const segs = buildSegments(vessels);
  const NSEG = segs.length;
  const tex = pathsTexture(segs);
  // Число частиц на сегмент ∝ длина × сечение.
  const weights = segs.map((s) => s.length * s.area), wsum = weights.reduce((a, b) => a + b, 0);
  const counts = weights.map((w) => Math.max(20, Math.round((total * w) / wsum)));
  const n = counts.reduce((a, b) => a + b, 0);
  let rs = seed >>> 0; const rand = () => { rs = (rs + 0x6D2B79F5) >>> 0; let t = rs; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const aSeg = new Float32Array(n), aPhase = new Float32Array(n), aRadial = new Float32Array(n * 2), aSeed = new Float32Array(n), pos = new Float32Array(n * 3);
  let i = 0;
  segs.forEach((s, k) => {
    for (let j = 0; j < counts[k]; j++, i++) {
      aSeg[i] = k; aPhase[i] = rand() * s.length;
      aRadial[i * 2] = Math.sqrt(rand()) * 0.85; aRadial[i * 2 + 1] = rand() * Math.PI * 2;
      aSeed[i] = rand();
    }
  });
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geom.setAttribute('aSeg', new THREE.BufferAttribute(aSeg, 1));
  geom.setAttribute('aPhase', new THREE.BufferAttribute(aPhase, 1));
  geom.setAttribute('aRadial', new THREE.BufferAttribute(aRadial, 2));
  geom.setAttribute('aSeed', new THREE.BufferAttribute(aSeed, 1));
  geom.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 8, 0), 30);

  const uCum = new Float32Array(NSEG), uLen = new Float32Array(NSEG), uArea = new Float32Array(NSEG), uSide = new Float32Array(NSEG), uRegion = new Float32Array(NSEG);
  const uSpeed = new Float32Array(NSEG);   // см/мс вдоль пути, для вытягивания частицы
  segs.forEach((s, k) => { uLen[k] = s.length; uArea[k] = s.area / s.share; uSide[k] = s.side; uRegion[k] = s.region; });

  const material = new THREE.ShaderMaterial({
    uniforms: {
      ...DEFORM_UNIFORMS,
      uPaths: { value: tex }, uTexH: { value: NSEG * 3 },
      uCum: { value: uCum }, uLen: { value: uLen }, uArea: { value: uArea }, uSide: { value: uSide }, uRegion: { value: uRegion },
      uPointScale: { value: 1 }, uVenous: { value: new THREE.Color(FLOW_COLORS.venous) }, uArterial: { value: new THREE.Color(FLOW_COLORS.arterial) },
      uSpeed: { value: uSpeed }, uRes: { value: new THREE.Vector2(1600, 900) }, uStreakMs: { value: 7 },
    },
    defines: { NSEG, SAMPLES: SAMPLES.toFixed(1) },
    vertexShader: /* glsl */`
      #include <common>
      #include <clipping_planes_pars_vertex>
      ${DEFORM_GLSL}
      attribute float aSeg; attribute float aPhase; attribute vec2 aRadial; attribute float aSeed;
      uniform sampler2D uPaths; uniform float uTexH, uPointScale;
      uniform float uCum[NSEG]; uniform float uLen[NSEG]; uniform float uArea[NSEG]; uniform float uSide[NSEG]; uniform float uRegion[NSEG];
      uniform float uSpeed[NSEG]; uniform vec2 uRes; uniform float uStreakMs;
      varying float vSide; varying float vSeed;
      varying vec2 vDir;      // направление движения на экране
      varying float vHalf;    // половина длины штриха в долях спрайта
      varying float vRad;     // радиус ядра в долях спрайта
      vec4 row(float r, float i) { return texture2D(uPaths, vec2((i + 0.5) / SAMPLES, (r + 0.5) / uTexH)); }
      // Точка пути на расстоянии s от начала, с тем же радиальным смещением.
      vec3 at(float s, int k, float r) {
        float u = clamp(s, 0.0, uLen[k]) / uLen[k] * (SAMPLES - 1.0);
        float i0 = floor(u), f = u - i0, i1 = min(i0 + 1.0, SAMPLES - 1.0);
        vec4 P = mix(row(r, i0), row(r, i1), f);
        vec3 N = mix(row(r + 1.0, i0), row(r + 1.0, i1), f).xyz;
        vec3 B = mix(row(r + 2.0, i0), row(r + 2.0, i1), f).xyz;
        return P.xyz + (cos(aRadial.y) * N + sin(aRadial.y) * B) * aRadial.x * P.w;
      }
      void main() {
        int k = int(aSeg + 0.5);
        float r = 3.0 * float(k);
        float s = mod(aPhase + uCum[k] / uArea[k], uLen[k]);
        vec3 q = systoleDeform(at(s, k, r), 0.0, uRegion[k], 0.0);
        vec4 mvPosition = modelViewMatrix * vec4(q, 1.0);
        gl_Position = projectionMatrix * mvPosition;

        // Частица вытягивается на путь, пройденный за uStreakMs: в изгнание
        // через аортальный клапан это заметный штрих, в изоволюмические фазы
        // поток равен нулю и остаётся круглая точка. Длина считается по
        // экрану, через вторую точку пути, иначе перспектива врёт.
        float lenCm = uSpeed[k] * uStreakMs * (0.7 + 0.6 * aSeed);   // разброс, иначе штрихи ложатся гребёнкой
        vec3 q2 = systoleDeform(at(s - lenCm, k, r), 0.0, uRegion[k], 0.0);
        vec4 clip2 = projectionMatrix * modelViewMatrix * vec4(q2, 1.0);
        vec2 d = (clip2.xy / max(clip2.w, 1e-4) - gl_Position.xy / max(gl_Position.w, 1e-4)) * 0.5 * uRes;
        float streak = min(length(d), 26.0);
        vDir = streak > 0.5 ? normalize(d) : vec2(1.0, 0.0);

        float rad = clamp(uPointScale * (0.7 + 0.6 * aSeed) / max(-mvPosition.z, 1.0), 1.6, 12.0);
        float size = rad + streak;
        gl_PointSize = size;
        vHalf = 0.5 * streak / size;
        vRad = 0.5 * rad / size;
        vSide = uSide[k]; vSeed = aSeed;
        #include <clipping_planes_vertex>
      }
    `,
    fragmentShader: /* glsl */`
      #include <common>
      #include <clipping_planes_pars_fragment>
      uniform vec3 uVenous, uArterial;
      varying float vSide; varying float vSeed;
      varying vec2 vDir; varying float vHalf; varying float vRad;
      void main() {
        #include <clipping_planes_fragment>
        // Спрайт — капсула вдоль направления движения: расстояние до отрезка
        // длиной 2·vHalf. Край мягкий, без ступеньки, поэтому на разрезе
        // частицы читаются струёй, а не осыпью точек.
        vec2 pc = gl_PointCoord - 0.5;
        float along = clamp(dot(pc, vDir), -vHalf, vHalf);
        float d = length(pc - vDir * along) / max(vRad, 1e-3);
        float a = exp(-2.2 * d * d) * 0.6;   // полупрозрачно: штрихи складываются в струю, а не в штриховку
        if (a < 0.02) discard;
        vec3 c = mix(uVenous, uArterial, vSide) * (1.1 + 0.5 * vSeed);
        gl_FragColor = vec4(c, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true, depthWrite: true, clipping: true,
  });
  const points = new THREE.Points(geom, material);
  points.name = 'flow';
  points.renderOrder = -1;
  points.frustumCulled = false;

  return {
    points, segs, count: n,
    // Размер буфера рисования — для длины штриха в пикселях.
    setViewport(w, h) { material.uniforms.uRes.value.set(w, h); },
    // Обновить приводы для момента t удара beat.
    update(cycle, t, beat) {
      const dv = driveVolumes(cycle, t, beat);
      segs.forEach((s, k) => { uCum[k] = dv[s.drive]; });
      // Скорость — производная накопленного объёма, взятая симметрично и
      // внутри удара: через границу удара накопленный объём прыгает.
      const h = 2, tc = Math.min(Math.max(t, h), cycle.rr - h);
      const a = driveVolumes(cycle, tc - h, beat), b = driveVolumes(cycle, tc + h, beat);
      segs.forEach((s, k) => {
        uSpeed[k] = Math.min(Math.abs(b[s.drive] - a[s.drive]) / (2 * h) / uArea[k], 0.25);
      });
      material.uniforms.uPointScale.value = 130 * (window.devicePixelRatio ? Math.min(window.devicePixelRatio, 2) : 1);
    },
  };
}
