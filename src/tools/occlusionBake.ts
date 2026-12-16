import { BAKE, bakedMeshes, bakeSelfOcclusion, encodeSelfOcclusion, vertexHash } from '../render/selfOcclusion';
import { carTemplate, loadCarModels, modelFiles, occlusionFile } from '../vehicles/carModels';

/**
 * lab/occlusion-bake.html: every model's body's view of the sphere (render/selfOcclusion), worked out on the models as
 * the game loads them and written beside their files (the dev server's /__occlusion: vite.config.ts).
 */

const log = document.getElementById('log')!;
const go = document.getElementById('go') as HTMLButtonElement;
const say = (s: string) => {
  log.textContent += `${s}\n`;
};

go.onclick = async () => {
  go.disabled = true;
  log.textContent = '';
  await loadCarModels();
  for (const [style, file] of modelFiles()) {
    const t = carTemplate(style);
    if (!t) {
      say(`${file}: 沒載入，略過`);
      continue;
    }
    t.cabin?.updateMatrixWorld(true);
    const meshes = bakedMeshes([t.body, t.cabin]);
    const started = performance.now();
    const line = log.textContent!;
    const sh = await bakeSelfOcclusion(t.body, meshes, async (done) => {
      log.textContent = `${line}${file}: ${Math.round(done * 100)}%\n`;
      await new Promise((r) => setTimeout(r, 0));
    });
    log.textContent = line;
    const data = encodeSelfOcclusion(vertexHash(meshes), sh);
    const out = occlusionFile(file);
    const res = await fetch(`/__occlusion?file=${encodeURIComponent(out)}`, { method: 'POST', body: data });
    const verts = sh.reduce((s, a) => s + a.length / 9, 0);
    say(`${out}: ${meshes.length} 個網格、${verts} 個頂點、每點 ${BAKE.rays} 條射線，${((performance.now() - started) / 1000).toFixed(1)} 秒，${(data.byteLength / 1024).toFixed(0)} KB ${res.ok ? '已寫入' : `寫入失敗 ${res.status}`}`);
  }
  say('完成');
  go.disabled = false;
};
