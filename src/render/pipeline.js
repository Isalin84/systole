// pipeline.js — пост-обработка кадра.
//
// Сцена рисуется в свой таргет (MSAA + текстура глубины), и только потом идут
// проходы. Так сделано намеренно: GTAO читает готовую глубину кадра через
// setGBuffer и не строит свой проход нормалей. Его проход нормалей рисует
// сцену одним подменным материалом, а у нас вся геометрия деформируется в
// вершинном шейдере по униформам материала — подменный материал об этом не
// знает и дал бы затенение по недеформированному сердцу. Нормали GTAO
// восстанавливает из той же глубины, поэтому деформация учитывается точно.
//
// Таргет сцены не входит в пару буферов композитора, поэтому текстура глубины
// никогда не читается в момент, когда она же подключена к текущему кадровому
// буферу (обратная связь в WebGL).
//
// Тон и цветовое пространство применяет OutputPass: при рендере в таргет
// three тональную компрессию не делает (см. getParameters), и картинка до
// последнего прохода остаётся линейной — ореолу нужен именно запас яркости.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { TexturePass } from 'three/addons/postprocessing/TexturePass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';

// Радиус затенения в сантиметрах. Подобрано по карте затенения на экране:
// при радиусе около 1 см горизонты упираются в собственную выпуклую стенку и
// карта остаётся белой. Сердце почти всюду выпуклое, затемняются только
// борозды, стыки с сосудами и щели под коронарными артериями — поэтому радиус
// берётся на всю глубину борозды, а усиление заметно больше единицы.
export const AO = { radius: 5, distanceExponent: 0.5, thickness: 3, scale: 10, samples: 16, blend: 1.0 };
// Шумоподавление: радиус в пикселях, два кольца — борозда не размывается.
export const AO_DENOISE = { lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 8, radiusExponent: 1, rings: 2, samples: 16 };
export const BLOOM = { strength: 0.5, radius: 0.6, threshold: 0.55 };

export function createPipeline(renderer, scene, camera, quality = 'high') {
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());

  const depth = new THREE.DepthTexture(size.x, size.y);
  depth.format = THREE.DepthStencilFormat;
  depth.type = THREE.UnsignedInt248Type;
  // Без MSAA: многосэмпловый таргет вместе с текстурой глубины даёт
  // INVALID_OPERATION (проверено на этой машине), а глубина нужнее — сглаживание
  // делает SMAA в конце цепочки.
  const sceneRT = new THREE.WebGLRenderTarget(size.x, size.y, {
    type: THREE.HalfFloatType, samples: 0, depthTexture: depth,
  });

  const buf = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, depthBuffer: false });
  const composer = new EffectComposer(renderer, buf);
  composer.setPixelRatio(1);           // таргеты уже в пикселях буфера рисования

  const copy = new TexturePass(sceneRT.texture);
  // Пасс создаётся обычным путём (он заводит свой таргет нормалей, на который
  // ссылается собственный setGBuffer и setSize), и только потом ему
  // подкладывается готовая глубина кадра: после этого свой проход нормалей
  // он не рисует (_renderGBuffer = false).
  const gtao = new GTAOPass(scene, camera, size.x, size.y);
  gtao.setGBuffer(depth);
  gtao.blendIntensity = AO.blend;
  gtao.updateGtaoMaterial({
    radius: AO.radius, distanceExponent: AO.distanceExponent, thickness: AO.thickness,
    scale: AO.scale, samples: AO.samples, screenSpaceRadius: false,
  });
  gtao.updatePdMaterial({ ...AO_DENOISE });
  const bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), BLOOM.strength, BLOOM.radius, BLOOM.threshold);
  const output = new OutputPass();
  const smaa = new SMAAPass(size.x, size.y);
  composer.addPass(copy);
  composer.addPass(gtao);
  composer.addPass(bloom);
  composer.addPass(output);   // тон и цветовое пространство
  composer.addPass(smaa);     // сглаживание по готовой картинке

  let q = quality;
  function setQuality(next) {
    q = next;
    gtao.enabled = q === 'high';
    bloom.enabled = q !== 'off';
    smaa.enabled = q !== 'off';
  }
  setQuality(q);

  function setSize(w, h) {
    if (w === sceneRT.width && h === sceneRT.height) return;
    sceneRT.setSize(w, h);    // заодно меняет размер своей текстуры глубины
    composer.setSize(w, h);   // проходы получают setSize от композитора
  }

  function render() {
    if (q === 'off') { renderer.setRenderTarget(null); renderer.render(scene, camera); return; }
    renderer.setRenderTarget(sceneRT);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    composer.render();
  }

  return {
    render, setSize, setQuality, gtao, bloom, smaa, sceneRT,
    get quality() { return q; },
    // Усиление свечения: ореол ловит только то, что ярче порога, поэтому при
    // включённой пост-обработке волна деполяризации уходит за единицу.
    get glowGain() { return q === 'off' ? 1 : 1.35; },
  };
}
