// PDF çeviri çekirdeği (MuPDF.js). Tarayıcı ve Node'da aynı çalışır.
// Metin çevrilir; resim ve çizim (logo, imza) dokunulmaz. Düzen korunur:
// ortalı satır ortalı, tek satır tek satır, satır aralığı, girinti ve iki yana yaslama aynı kalır.

const HAS_LETTER = /\p{L}/u;
const SERIF = /serif|times|roman|georgia|garamond|cambria|book|minion|palat|tinos/i;

function charRect(q) {
  return [Math.min(q[0], q[4]), Math.min(q[1], q[3]), Math.max(q[2], q[6]), Math.max(q[5], q[7])];
}
const union = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
const cx = (r) => (r[0] + r[2]) / 2;

// Sayfadaki çevrilecek metin birimleri (paragraf, başlık veya tablo hücresi).
export function extractUnits(page) {
  const blocks = [];
  let block, line;
  page.toStructuredText("").walk({
    beginTextBlock() { block = { lines: [], rotated: false }; blocks.push(block); },
    beginLine(bbox, wmode, dir) {
      line = { segs: [] };
      if (wmode || Math.abs(dir[1]) > 0.01) block.rotated = true; // mühür, damga
      block.lines.push(line);
    },
    onChar(c, origin, font, size, quad, color) {
      const r = charRect(quad);
      let seg = line.segs.at(-1);
      // aynı satırda büyük boşluk = yeni hücre
      if (!seg || (c.trim() && seg.lastX !== null && r[0] - seg.lastX > size * 2)) {
        seg = { text: "", rect: r, lastX: null, size, color, chars: 0, bold: 0, serif: 0, base: origin[1] };
        line.segs.push(seg);
      }
      seg.text += c;
      seg.rect = union(seg.rect, r);
      if (c.trim()) {
        seg.lastX = r[2];
        seg.chars++;
        const name = font.getName();
        if (font.isBold() || /bold|black|heavy|semibold/i.test(name)) seg.bold++;
        if (SERIF.test(name) && !/sans/i.test(name)) seg.serif++;
      }
    },
  });

  const units = [];
  for (const b of blocks) {
    if (b.rotated) continue;
    const segs = b.lines.flatMap((l) => l.segs).filter((s) => s.chars);
    const right = Math.max(...segs.map((s) => s.rect[2]));
    const fullBold = (s) => s.bold === s.chars;
    let cur = [];
    for (const seg of segs) {
      const u = cur.at(-1), last = u?.at(-1);
      const below = last && seg.rect[1] >= last.rect[3] - 2;
      const sameParagraph = below
        && seg.rect[1] - last.rect[3] < last.size * 0.8        // paragraf arası boşluk yok
        && last.rect[2] > right - last.size * 2                 // önceki satır sona kadar dolu
        && fullBold(seg) === fullBold(last)                     // başlık ile metin ayrı
        && Math.abs(seg.size - last.size) < 0.5;
      if (sameParagraph) u.push(seg); else cur.push([seg]);
    }
    for (const u of cur) units.push(...makeUnit(u));
  }
  // tek satır: metin alanında sol ve sağ boşluk eşitse ortalı
  const area = units.length ? units.map((u) => u.rect).reduce(union) : null;
  for (const u of units) {
    const l = u.rect[0] - area[0], r = area[2] - u.rect[2];
    if (u.n === 1 && l > 20 && Math.abs(l - r) < 4) u.align = "center";
    // paragraf: alt satıra kayabilir. Tek satırlık uzun düz metin de paragraf sayılır.
    u.para = u.n > 1 || (u.align === "left" && !u.bold && u.rect[2] - u.rect[0] > (area[2] - area[0]) * 0.5);
  }
  for (const u of units) { // tek satırlık paragrafa sayfadaki benzer paragrafın satır aralığı
    if (u.n === 1 && u.para) u.leading = units.find((o) => o.n > 1 && Math.abs(o.size - u.size) < 0.5)?.leading ?? 1.15;
  }
  return units;
}

function makeUnit(segs) {
  let text = "";
  for (const s of segs) {
    const t = s.text.trim();
    if (text.endsWith("-") && /^\p{Ll}/u.test(t)) text = text.slice(0, -1) + t; // tireleme
    else text = text ? text + " " + t : t;
  }
  if (!HAS_LETTER.test(text)) return []; // sadece sayı / sembol
  const rects = segs.map((s) => s.rect), rect = rects.reduce(union), f = segs[0];
  const sum = (k) => segs.reduce((a, s) => a + s[k], 0);
  const n = segs.length;
  const centered = n > 1 && rects.every((r) => Math.abs(cx(r) - cx(rect)) < 2) && rects.some((r) => Math.abs(r[0] - rect[0]) > 3);
  return [{
    text, rects, rect, n, base: f.base, // ilk satırın taban çizgisi
    size: f.size, color: f.color,
    bold: sum("bold") * 2 > sum("chars"),
    serif: sum("serif") * 2 > sum("chars"),
    align: centered ? "center" : "left",
    indent: n > 1 ? rects[0][0] - rect[0] : 0,
    // satır aralığı: satır üstleri arası mesafe / yazı boyu
    leading: n > 1 ? Math.max(1.1, (segs[n - 1].base - f.base) / (n - 1) / f.size) : 1.15,
    // iki yana yaslı: son satır hariç satırlar sağ kenara kadar dolu
    justify: n > 2 && rects.slice(0, -1).every((r) => r[2] > rect[2] - f.size),
  }];
}

const FONT_FILES = { R: "sans", RB: "sansBold", S: "serif", SB: "serifBold" };
export function loadFonts(mupdf, doc, bytes) {
  const out = {};
  for (const [key, name] of Object.entries(FONT_FILES)) {
    const font = new mupdf.Font(name, bytes[name]);
    out[key] = { font, ref: doc.addFont(font) };
  }
  return out;
}
const fontKey = (u) => (u.serif ? "S" : "R") + (u.bold ? "B" : "");

const widthOf = (font, s, size) =>
  [...s].reduce((a, ch) => a + font.advanceGlyph(font.encodeCharacter(ch.codePointAt(0))), 0) * size;

// Kelime kaydırma. width(i): i. satırın genişliği (ilk satır girintili olabilir).
function wrap(font, text, size, width) {
  const lines = [];
  let cur = "";
  for (const word of text.split(/\s+/)) {
    const next = cur ? cur + " " + word : word;
    if (cur && widthOf(font, next, size) > width(lines.length)) { lines.push(cur); cur = word; } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines;
}

// k ölçeği ve lf satır aralığı çarpanıyla metin kutuya sığıyor mu?
function fits(font, text, u, box, k, lf) {
  const W = box[2] - box[0], s = u.size * k;
  const lines = wrap(font, text, s, (i) => W - (i ? 0 : u.indent));
  const h = (lines.length - 1) * s * u.leading * lf + s * 1.1;
  return h <= box[3] - box[1] && lines.every((l, i) => widthOf(font, l, s) <= W - (i ? 0 : u.indent) + 0.5);
}
const LF = [1, 0.9, 0.8]; // önce satır aralığı daralır, yetmezse yazı küçülür

// Sığan en büyük ölçek (1 = orijinal boy). Tek satırlık birim hep tek satır kalır.
function fitScale(font, text, u, box) {
  if (!u.para) return Math.min(1, (box[2] - box[0]) / widthOf(font, text, u.size));
  for (let k = 1; k > 0.3; k *= 0.95) if (LF.some((lf) => fits(font, text, u, box, k, lf))) return k;
  return 0.3;
}

const hex = (font, s) =>
  [...s].map((ch) => font.encodeCharacter(ch.codePointAt(0)).toString(16).padStart(4, "0")).join("");
const num = (n) => (+n.toFixed(3)).toString();

export function writePage(mupdf, doc, page, units, texts, fonts) {
  // metin alanı: sayfadaki tüm metnin sınırları
  const area = units.map((u) => u.rect).reduce(union);
  const overlapsX = (a, b) => a[0] < b[2] && a[2] > b[0];
  const overlapsY = (a, b) => a[1] < b[3] && a[3] > b[1];

  // 1) her birimin yazılabileceği kutu ve sığma ölçeği
  const boxes = units.map((u) => {
    const others = units.filter((o) => o !== u);
    if (!u.para) {
      const right = others.filter((o) => o.rect[0] >= u.rect[2] - 1 && overlapsY(o.rect, u.rect))
        .reduce((m, o) => Math.min(m, o.rect[0] - 6), area[2]);
      const left = others.filter((o) => o.rect[2] <= u.rect[0] + 1 && overlapsY(o.rect, u.rect))
        .reduce((m, o) => Math.max(m, o.rect[2] + 6), area[0]);
      if (u.align === "center") { // ortadan iki yana eşit büyür
        const half = Math.min(cx(u.rect) - left, right - cx(u.rect));
        return [cx(u.rect) - half, u.rect[1], cx(u.rect) + half, u.rect[3]];
      }
      return [u.rect[0], u.rect[1], Math.max(u.rect[2], right), u.rect[3]];
    }
    // paragraf: alttaki boşluğa kadar uzayabilir
    const bottom = others.filter((o) => o.rect[1] >= u.rect[3] - 1 && overlapsX(o.rect, u.rect))
      .reduce((m, o) => Math.min(m, o.rect[1] - u.size * 0.3), area[3]);
    let [x0, x1] = [u.rect[0], u.rect[2]];
    if (u.n === 1) { // tek satırlık paragraf: metin alanı genişliğinde, alt satırlar sol kenardan
      x1 = others.filter((o) => o.rect[0] >= u.rect[2] - 1 && overlapsY(o.rect, u.rect))
        .reduce((m, o) => Math.min(m, o.rect[0] - 6), area[2]);
      x0 = area[0];
      u.indent = u.rect[0] - area[0];
    }
    return [x0, u.rect[1], Math.max(x1, u.rect[2]), Math.max(u.rect[3], bottom)];
  });
  const own = units.map((u, i) => fitScale(fonts[fontKey(u)].font, texts[i], u, boxes[i]));

  // 2) aynı boydaki paragraflar aynı oranda küçülsün (tek satırlar ve aşırı uzun birimler kendi başına)
  const group = {};
  units.forEach((u, i) => {
    const g = Math.round(u.size * 2);
    if (u.para && own[i] >= 0.75) group[g] = Math.min(group[g] ?? 1, own[i]);
  });
  const scale = units.map((u, i) => (u.para ? Math.min(own[i], group[Math.round(u.size * 2)] ?? 1) : own[i]));

  // 3) eski metni sil (resim ve çizimler kalır), yenisini yaz
  for (const u of units) for (const r of u.rects) page.createAnnotation("Redact").setRect(r);
  page.applyRedactions(false, mupdf.PDFPage.REDACT_IMAGE_NONE, mupdf.PDFPage.REDACT_LINE_ART_NONE,
                       mupdf.PDFPage.REDACT_TEXT_REMOVE);

  const inv = mupdf.Matrix.invert(page.getTransform()); // ekran (y aşağı) -> PDF koordinatı
  let ops = `q ${inv.map(num).join(" ")} cm BT\n`;
  units.forEach((u, i) => {
    const key = fontKey(u), font = fonts[key].font, s = u.size * scale[i], box = boxes[i];
    const W = box[2] - box[0];
    const lines = !u.para ? [texts[i]] : wrap(font, texts[i], s, (j) => W - (j ? 0 : u.indent));
    const lf = u.para ? LF.find((f) => fits(font, texts[i], u, box, scale[i], f)) ?? LF.at(-1) : 1;
    const [r, g, b] = (u.color.length === 3 ? u.color : [0, 0, 0]).map(num);
    ops += `/FTr${key} ${num(s)} Tf ${r} ${g} ${b} rg\n`;
    lines.forEach((ln, j) => {
      const y = u.base + j * s * u.leading * lf;
      const w = widthOf(font, ln, s);
      let x = box[0] + (j ? 0 : u.indent);
      if (u.align === "center") x = cx(u.rect) - w / 2;
      const words = ln.split(" ");
      if (u.justify && j < lines.length - 1 && words.length > 1) {
        // iki yana yasla: boşluklar eşit genişler
        const free = (W - (j ? 0 : u.indent) - w) / (words.length - 1);
        const space = widthOf(font, " ", s) + free;
        for (const word of words) {
          ops += `1 0 0 -1 ${num(x)} ${num(y)} Tm <${hex(font, word)}> Tj\n`;
          x += widthOf(font, word, s) + space;
        }
      } else {
        ops += `1 0 0 -1 ${num(x)} ${num(y)} Tm <${hex(font, ln)}> Tj\n`;
      }
    });
  });
  ops += "ET Q\n";

  const pageObj = page.getObject();
  let res = pageObj.get("Resources");
  if (res.isNull()) { // shortcut: miras kalan Resources kopyalanmaz; redaction sonrası nadir
    res = doc.newDictionary();
    pageObj.put("Resources", res);
  }
  let fontDict = res.get("Font");
  if (fontDict.isNull()) { fontDict = doc.newDictionary(); res.put("Font", fontDict); }
  for (const k of Object.keys(FONT_FILES)) fontDict.put("FTr" + k, fonts[k].ref);

  // eski içerik q/Q içine alınır ki grafik durumu yazımızı bozmasın
  const old = pageObj.get("Contents");
  const arr = doc.newArray();
  arr.push(doc.addStream("q\n", {}));
  if (old.isArray()) old.forEach((v) => arr.push(v)); else if (!old.isNull()) arr.push(old);
  arr.push(doc.addStream("Q\n" + ops, {}));
  pageObj.put("Contents", arr);
}

// Tüm belge. translate: async (texts[], src, tgt) => texts[]
// fontBytes: { sans, sansBold, serif, serifBold } (TTF baytları)
export async function translatePdf(mupdf, bytes, fontBytes, translate, src, tgt, progress = () => {}) {
  const doc = mupdf.Document.openDocument(bytes, "application/pdf").asPDF();
  if (!doc) throw new Error("Geçerli bir PDF değil.");
  const fonts = loadFonts(mupdf, doc, fontBytes);
  const n = doc.countPages();
  let found = false;
  for (let i = 0; i < n; i++) {
    progress(i, n);
    const page = doc.loadPage(i);
    const units = extractUnits(page);
    if (!units.length) continue;
    found = true;
    writePage(mupdf, doc, page, units, await translate(units.map((u) => u.text), src, tgt), fonts);
  }
  progress(n, n);
  if (!found) throw new Error("PDF'te seçilebilir metin yok (taranmış belge olabilir).");
  return doc.saveToBuffer("garbage=3,compress").asUint8Array();
}
