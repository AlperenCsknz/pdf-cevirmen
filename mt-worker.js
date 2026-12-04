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

// emniyet: aynı ifade art arda 3+ kez geçerse teke indir ("Komisyon Komisyon Komisyon")
export const dedupe = (s) => s.replace(/(.{3,80}?)(?:[\s\-–.,;]*\1){2,}/gu, "$1");

self.onmessage = async ({ data: { id, texts, src, tgt } }) => {
  try {
    if (!translator) {
      await load();
      self.postMessage({ type: "ready", threads: env.backends.onnx.wasm.numThreads });
    }
    // benzer uzunluktakiler birlikte: çıktı sınırı girdi boyuna göre, model tekrara giremez
    const order = texts.map((_, i) => i).sort((a, b) => texts[a].length - texts[b].length);
    const out = new Array(texts.length);
    for (let i = 0; i < order.length; i += 8) {
      const idx = order.slice(i, i + 8);
      const longest = texts[idx.at(-1)].length;
      const res = await translator(idx.map((k) => texts[k]), {
        src_lang: CODES[src], tgt_lang: CODES[tgt],
        max_new_tokens: Math.min(400, Math.ceil(longest / 2) + 10),
        no_repeat_ngram_size: 4, repetition_penalty: 1.2,
      });
      res.forEach((r, j) => (out[idx[j]] = dedupe(r.translation_text)));
      self.postMessage({ type: "step", done: Math.min(i + 8, texts.length), total: texts.length });
    }
    self.postMessage({ type: "done", id, texts: out });
  } catch (e) {
    self.postMessage({ type: "error", id, message: String(e?.message || e) });
  }
};
