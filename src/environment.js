// environment.js — окружение без текстур: PMREM от процедурной «комнаты»
// (тёмные стены, тёплая широкая панель сверху-справа, холодная узкая слева,
// багровый пол) и фоновая сфера с градиентом по направлению взгляда.
import * as THREE from 'three';

export function makeEnvironment(renderer) {
  const pm = new THREE.PMREMGenerator(renderer);
  const room = new THREE.Scene();

  // Софтбокс: яркость падает к краям панели. Плоская заливка даёт в бликах
  // прямоугольник с резкой границей — это и читается как пластик; мягкий край
  // даёт блик с растушёвкой, как от студийного рассеивателя.
  const PANEL = {
    side: THREE.DoubleSide,
    vertexShader: /* glsl */`
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
    `,
    fragmentShader: /* glsl */`
      uniform vec3 uColor; uniform float uSoft;
      varying vec2 vUv;
      void main() {
        vec2 d = abs(vUv - 0.5) * 2.0;
        float f = (1.0 - smoothstep(uSoft, 1.0, d.x)) * (1.0 - smoothstep(uSoft, 1.0, d.y));
        gl_FragColor = vec4(uColor * f, 1.0);   // линейный цвет: PMREM пишет в линейный таргет
      }
    `,
  };
  const panel = (w, h, color, gain, pos, soft = 0.25) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.ShaderMaterial({
      ...PANEL,
      uniforms: { uColor: { value: new THREE.Color(color).multiplyScalar(gain) }, uSoft: { value: soft } },
    }));
    m.position.set(...pos);
    m.lookAt(0, 0, 0);
    room.add(m);
  };

  // Стены комнаты: тёмные, с уходом в багровый книзу — он подмешивается в
  // отражения снизу и держит сердце в своей палитре.
  const walls = new THREE.Mesh(new THREE.BoxGeometry(30, 30, 30), new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: /* glsl */`
      varying vec3 vP;
      void main() { vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
    `,
    fragmentShader: /* glsl */`
      uniform vec3 uTop, uBottom;
      varying vec3 vP;
      void main() { gl_FragColor = vec4(mix(uBottom, uTop, smoothstep(-15.0, 12.0, vP.y)), 1.0); }
    `,
    uniforms: { uTop: { value: new THREE.Color(0x070610) }, uBottom: { value: new THREE.Color(0x1e0a10) } },
  }));
  room.add(walls);

  // Ключ намеренно компактный и яркий: широкая панель размазывает блик, и
  // эпикард перестаёт выглядеть влажным. Размер панели здесь — это размер
  // отражения на ткани.
  panel(5.5, 3.5, 0xffd9b8, 5.0, [6, 8, 6], 0.3);
  panel(1.8, 9, 0x8f9fdd, 2.0, [-11, 2, -3], 0.1); // заполняющий: узкая холодная полоса слева
  panel(6, 2.5, 0xffc0a6, 1.6, [-3, -6, -10]);     // контровой снизу-сзади
  panel(3.0, 2.0, 0xdce6ff, 1.2, [-7, 9, -4], 0.3); // холодный подсвет сверху-слева-сзади

  const env = pm.fromScene(room, 0.04).texture;
  pm.dispose();
  room.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
  return env;
}

export function makeBackground() {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: false,
    uniforms: { uTop: { value: new THREE.Color(0x0d0b12) }, uBottom: { value: new THREE.Color(0x2a0e15) } },
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
    `,
    fragmentShader: /* glsl */`
      uniform vec3 uTop, uBottom;
      varying vec3 vDir;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      void main() {
        float k = smoothstep(-0.7, 0.6, vDir.y);
        vec3 c = mix(uBottom, uTop, k);
        // Виньетка: к краям чуть темнее.
        float edge = smoothstep(0.2, 1.0, abs(vDir.x));
        c *= 1.0 - 0.35 * edge;
        // Дизеринг против бандинга.
        c += (hash(gl_FragCoord.xy) - 0.5) / 255.0;
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(200, 32, 16), mat);
  mesh.renderOrder = -1;
  mesh.frustumCulled = false;
  return mesh;
}
