// scene.js — сцена, камера, свет, окружение, орбита.
// Свет: тёплый ключ сверху-справа-спереди, холодный заполняющий слева,
// тёплый контровой сзади-снизу, слабый полусферический. Окружение — PMREM от
// процедурной комнаты (environment.js), фон — сфера-градиент.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { makeEnvironment, makeBackground } from './environment.js';

export function createScene(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.2;
  // Тени от ключевого света: собственное затенение даёт объём бороздам,
  // ушкам, сосудам и коронарным артериям, лежащим на эпикарде.
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x130a0e);
  scene.environment = makeEnvironment(renderer);
  scene.environmentIntensity = 0.55;
  scene.add(makeBackground());

  const camera = new THREE.PerspectiveCamera(32, 1, 0.5, 300);
  camera.position.set(0, 3, 40);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.target.set(0, 0, 0);
  controls.minDistance = 8;
  controls.maxDistance = 90;

  // Отношение ключа к заполняющему держится высоким: ровный свет со всех
  // сторон — главная причина, по которой процедурная геометрия выглядит
  // пластилином. Объём теперь дают тень, затенение в бороздах и этот перепад.
  const hemi = new THREE.HemisphereLight(0x8a94a6, 0x3a1c20, 0.30);
  const key = new THREE.DirectionalLight(0xffe9d6, 2.7);
  key.position.set(6, 10, 8);
  const fill = new THREE.DirectionalLight(0x9fb0e6, 0.45);
  fill.position.set(-9, 2, -3);
  const rim = new THREE.DirectionalLight(0xffd2c4, 1.25);
  rim.position.set(-2, -6, -10);
  scene.add(hemi, key, fill, rim);

  // Тень только от ключевого: камера теней — тесная коробка вокруг сердца
  // (оно ~±10 см от начала координат), иначе разрешение карты уходит в пустоту.
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  const sc = key.shadow.camera;
  sc.left = -13; sc.right = 13; sc.top = 13; sc.bottom = -13; sc.near = 1; sc.far = 34;
  sc.updateProjectionMatrix();
  // Смещения в сантиметрах: нормальное больше 0,02 стирает тень коронарной
  // артерии радиусом 1,5 мм, лежащей на эпикарде.
  key.shadow.bias = -0.00035;
  key.shadow.normalBias = 0.012;
  key.shadow.radius = 2.5;

  // Возвращает true, когда размер буфера изменился: по этому признаку
  // пересобираются таргеты пост-обработки.
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width === Math.floor(w * renderer.getPixelRatio()) && canvas.height === Math.floor(h * renderer.getPixelRatio())) return false;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    return true;
  }

  return { renderer, scene, camera, controls, resize };
}
