import { translatePdf } from "./pdfcore.js?v=6"; // ?v: güncellemede önbelleği atla

const $ = (id) => document.getElementById(id);
const NAMES = { de: "Almanca", tr: "Türkçe" };
const MAX_MB = 100;
let src = "de", tgt = "tr", file = null, busy = false, resultUrl = null;

// ---- ayarlar (sadece bu tarayıcıda saklanır)
const store = {
  get: (k) => { try { return localStorage.getItem(k) || ""; } catch { return ""; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
};
$("proxy").value = store.get("deeplProxy");
$("key").value = store.get("deeplKey");
if (store.get("engine") === "deepl") $("eng-deepl").checked = true;

// ---- dil
function showLangs() { $("src-lang").textContent = NAMES[src]; $("tgt-lang").textContent = NAMES[tgt]; }
$("swap").onclick = () => { [src, tgt] = [tgt, src]; showLangs(); };
showLangs();

// ---- motor
function showEngine() {
  const deepl = $("eng-deepl").checked;
  $("deepl-fields").hidden = !deepl;
  store.set("engine", deepl ? "deepl" : "local");
}
document.querySelectorAll("input[name=engine]").forEach((r) => (r.onchange = showEngine));
showEngine();
$("proxy").onchange = () => store.set("deeplProxy", $("proxy").value.trim());
$("key").onchange = () => store.set("deeplKey", $("key").value.trim());

// ---- dosya
function setFile(f) {
  if (busy || !f) return;
  if (f.type !== "application/pdf" && !/\.pdf$/i.test(f.name)) return say("Sadece PDF dosyası seçin.", true);
  if (f.size > MAX_MB * 1e6) return say(`Dosya çok büyük (en fazla ${MAX_MB} MB).`, true);
  file = f;
  $("file-name").textContent = f.name;
  $("file-hint").textContent = `${f.size < 1e6 ? Math.ceil(f.size / 1e3) + " KB" : (f.size / 1e6).toFixed(1) + " MB"} · değiştirmek için tıklayın`;
  $("drop").classList.add("has-file");
  $("go").disabled = false;
  $("result").hidden = true;
  say("");
}
$("file").onchange = (e) => setFile(e.target.files[0]);
const drop = $("drop");
drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("over"); };
drop.ondragleave = () => drop.classList.remove("over");
drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove("over"); setFile(e.dataTransfer.files[0]); };

// ---- durum
function say(text, error = false) { $("status").textContent = text; $("status").classList.toggle("error", error); }
function bar(p) { $("bar").hidden = p === null; if (p !== null) $("bar-fill").style.transform = `scaleX(${p})`; }

// ---- çeviri motorları
const SENT = /(?<=[.!?:;])\s+/;
let worker, reqId = 0, pageInfo = "";
const pending = new Map();

function localTranslate(texts, s, t) {
  if (!worker) {
    worker = new Worker(new URL("./mt-worker.js?v=6", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }) => {
      if (data.type === "load") {
        bar(data.loaded / data.total);
        say(data.loaded >= data.total ? "Model belleğe yükleniyor (1-2 dk)…"
          : `Model indiriliyor (sadece ilk sefer): ${(data.loaded / 1e6).toFixed(0)} / ${(data.total / 1e6).toFixed(0)} MB`);
        return;
      }
      if (data.type === "ready") return say(`Model hazır (${data.threads} çekirdek). Çeviri başlıyor…`);
      if (data.type === "step") return say(`${pageInfo} · cümle ${data.done} / ${data.total}`);
      const p = pending.get(data.id);
      pending.delete(data.id);
      data.type === "done" ? p.resolve(data.texts) : p.reject(new Error(data.message));
    };
    // worker çökerse (ör. bellek yetmedi) bekleyenler sonsuza kadar asılı kalmasın
    worker.onerror = (e) => {
      e.preventDefault?.();
      for (const p of pending.values()) p.reject(new Error("Çeviri motoru durdu: " + (e.message || "bellek yetmemiş olabilir")));
      pending.clear();
      worker = null;
    };
  }
  // uzun paragraflar cümlelere bölünür; model kısa girdide daha iyi
  const parts = texts.map((x) => x.split(SENT));
  return new Promise((resolve, reject) => {
    const id = ++reqId;
    pending.set(id, { reject, resolve: (flat) => {
      let k = 0;
      resolve(parts.map((p) => p.map(() => flat[k++]).join(" ")));
    } });
    worker.postMessage({ id, texts: parts.flat(), src: s, tgt: t });
  });
}

async function deeplTranslate(texts, s, t) {
  const proxy = $("proxy").value.trim().replace(/\/+$/, "").replace(/\/v2\/translate$/, ""), key = $("key").value.trim();
  if (!proxy || !key) throw new Error("DeepL için aracı adresi ve API anahtarı gerekli.");
  const out = [];
  for (let i = 0; i < texts.length; i += 50) {
    const r = await fetch(proxy + "/v2/translate", {
      method: "POST",
      headers: { Authorization: "DeepL-Auth-Key " + key, "Content-Type": "application/json" },
      body: JSON.stringify({ text: texts.slice(i, i + 50), source_lang: s.toUpperCase(), target_lang: t.toUpperCase(),
        tag_handling: "xml", preserve_formatting: true }),
    }).catch(() => {
      throw new Error("Aracıya ulaşılamadı. Worker adresini tarayıcıda açın: \"Not allowed\" görünmeli. \"Hello World\" görünüyorsa proxy kodunu yapıştırıp Deploy edin.");
    });
    if (r.status === 403) throw new Error("DeepL anahtarı geçersiz.");
    if (r.status === 405 || r.status === 404) throw new Error("Aracı adresi yanlış: Cloudflare Worker adresini (…workers.dev) girin, sonuna /v2/translate eklemeyin.");
    if (r.status === 456) throw new Error("DeepL kotası doldu. Cihazda çeviriyi kullanın.");
    if (!r.ok) throw new Error(`DeepL hatası (${r.status}).`);
    out.push(...(await r.json()).translations.map((x) => x.text));
  }
  return out;
}
deeplTranslate.markup = true; // kalın/italik/renk etiketleri DeepL'de korunur

// ---- dil kontrolü: belge zaten hedef dildeyse model saçmalar
function guessLang(text) {
  const count = (re) => (text.match(re) || []).length;
  const tr = count(/[ğışĞİŞ]/g) + count(/\b(ve|bir|için|ile|olarak|bu|da|de)\b/gi);
  const de = count(/[ßäÄ]/g) + count(/\b(und|der|die|das|ist|mit|für|nicht|Sie|wir|zu)\b/g);
  return tr >= 3 && tr > de * 2 ? "tr" : de >= 3 && de > tr * 2 ? "de" : null;
}
const checked = (engine) => {
  let first = true;
  const wrapped = async (texts, s, t) => {
    if (first) {
      first = false;
      if (guessLang(texts.join(" ")) === t) {
        [src, tgt] = [tgt, src];
        showLangs();
        throw new Error(`Belge zaten ${NAMES[t]} görünüyor. Yön ${NAMES[src]} → ${NAMES[tgt]} yapıldı, tekrar Çevir'e basın.`);
      }
    }
    return engine(texts, s, t);
  };
  return Object.assign(wrapped, { markup: engine.markup });
};

// ---- çevir
let mupdfP;
const fontCache = {};
$("go").onclick = async () => {
  if (!file || busy) return;
  busy = true;
  $("go").disabled = true;
  $("go").textContent = "Çevriliyor…";
  $("result").hidden = true;
  bar(0);
  say("Hazırlanıyor…");
  try {
    mupdfP ??= import("https://cdn.jsdelivr.net/npm/mupdf@1.28.6/dist/mupdf.js");
    const [mupdf] = await Promise.all([mupdfP]);
    const loadFont = (name) => (fontCache[name] ??= fetch(`fonts/${name}.ttf`).then((r) => {
      if (!r.ok) throw new Error("Yazı tipi yüklenemedi: " + name);
      return r.arrayBuffer();
    }).then((b) => new Uint8Array(b)));
    const engine = checked($("eng-deepl").checked ? deeplTranslate : localTranslate);
    const out = await translatePdf(mupdf, new Uint8Array(await file.arrayBuffer()), loadFont, engine, src, tgt,
      (i, n) => { pageInfo = `Sayfa ${Math.min(i + 1, n)} / ${n}`; bar(i / n); say(pageInfo); });
    if (resultUrl) URL.revokeObjectURL(resultUrl);
    resultUrl = URL.createObjectURL(new Blob([out], { type: "application/pdf" }));
    const name = file.name.replace(/\.pdf$/i, "") + `_${tgt.toUpperCase()}.pdf`;
    $("download").href = resultUrl;
    $("download").download = name;
    $("result-name").textContent = name;
    $("result").hidden = false;
    say("");
  } catch (e) {
    say("Hata: " + (e?.message || e), true);
  } finally {
    bar(null);
    busy = false;
    $("go").disabled = false;
    $("go").textContent = "Çevir";
  }
};
