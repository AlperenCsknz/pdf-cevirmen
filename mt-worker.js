// Tarayıcıda offline çeviri: NLLB-200 (transformers.js). Ana sayfayı dondurmamak için Worker'da.
import { pipeline, env } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2";

const MODEL = "Xenova/nllb-200-distilled-600M";
const CODES = { de: "deu_Latn", tr: "tur_Latn" };
let translator;
// çoklu iş parçacığı sadece crossOriginIsolated ise mümkün (coi-serviceworker sağlar)
env.backends.onnx.wasm.numThreads = self.crossOriginIsolated ? Math.min(navigator.hardwareConcurrency || 4, 8) : 1;

async function load() {
  const files = {};
  // shortcut: her cihazda wasm + q8; WebGPU daha hızlı olabilir ama model boyutu 2 katı
  translator = await pipeline("translation", MODEL, {
    device: "wasm",
    dtype: "q8",
    progress_callback: (e) => {
      if (e.status !== "progress" || !e.total) return;
      files[e.file] = e;
      const all = Object.values(files);
      const loaded = all.reduce((a, f) => a + f.loaded, 0), total = all.reduce((a, f) => a + f.total, 0);
      self.postMessage({ type: "load", loaded, total });
    },
  });
}

self.onmessage = async ({ data: { id, texts, src, tgt } }) => {
  try {
    if (!translator) {
      await load();
      self.postMessage({ type: "ready", threads: env.backends.onnx.wasm.numThreads });
    }
    const out = [];
    for (let i = 0; i < texts.length; i += 8) {
      const res = await translator(texts.slice(i, i + 8), { src_lang: CODES[src], tgt_lang: CODES[tgt], max_new_tokens: 400 });
      out.push(...res.map((r) => r.translation_text));
      self.postMessage({ type: "step", done: out.length, total: texts.length });
    }
    self.postMessage({ type: "done", id, texts: out });
  } catch (e) {
    self.postMessage({ type: "error", id, message: String(e?.message || e) });
  }
};
