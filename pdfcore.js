// PDF çeviri çekirdeği (MuPDF.js). Tarayıcı ve Node'da aynı çalışır.
// Sadece dil değişir: yazı boyu, rengi, kalın/italik, yazı tipi ailesi, hizalama, girinti,
// satır aralığı aynı kalır. Resim ve çizimler (logo, imza) dokunulmaz.
// Metin uzarsa sırayla: harfler yatayda sıkışır (en fazla %20) → satır aralığı daralır → yazı küçülür.

const HAS_LETTER = /\p{L}/u;

// ---- yazı tipi eşleme: orijinal aileye ölçüsü aynı açık kaynak karşılık
const FAMILIES = {
  calibri: "Carlito", cambria: "Caladea", serif: "LiberationSerif", sans: "LiberationSans", mono: "LiberationMono",
};
function familyOf(font) {
  const n = font.getName().replace(/^[A-Z]{6}\+/, "");
  if (/calibri|carlito/i.test(n)) return "calibri";
  if (/cambria|caladea/i.test(n)) return "cambria";
  if (/courier|mono|consol/i.test(n) || font.isMono()) return "mono";
  if (/sans|arial|helvet|verdana|tahoma|segoe|roboto|dejavu ?sans/i.test(n)) return "sans";
  if (/serif|times|roman|georgia|garamond|book|minion|palat|tinos/i.test(n) || font.isSerif()) return "serif";
  return "sans";
}
export const fontFile = (st) =>
  FAMILIES[st.fam] + "-" + { "00": "Regular", "10": "Bold", "01": "Italic", "11": "BoldItalic" }[`${+st.b}${+st.i}`];

function charRect(q) {
  return [Math.min(q[0], q[4]), Math.min(q[1], q[3]), Math.max(q[2], q[6]), Math.max(q[5], q[7])];
}
const union = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
const cx = (r) => (r[0] + r[2]) / 2;
const styleKey = (st) => `${st.fam}|${+st.b}|${+st.i}|${st.size.toFixed(1)}|${st.color.map((c) => c.toFixed(2))}`;

// ---- 1) sayfadan çevrilecek birimleri çıkar (paragraf, başlık, tablo hücresi)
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
        seg = { runs: [], rect: r, lastX: null, size, base: origin[1], chars: 0, bold: 0 };
        line.segs.push(seg);
      }
      const name = font.getName();
      const st = {
        fam: familyOf(font), size,
        b: font.isBold() || /bold|black|heavy|semibold/i.test(name),
        i: font.isItalic() || /italic|oblique/i.test(name),
        color: color?.length === 3 ? [...color] : [0, 0, 0],
      };
      const k = styleKey(st), run = seg.runs.at(-1);
      if (run && (run.key === k || !c.trim())) run.text += c; // boşluk önceki stile katılır
      else seg.runs.push({ text: c, st, key: k });
      seg.rect = union(seg.rect, r);
      if (c.trim()) { seg.lastX = r[2]; seg.chars++; if (st.b) seg.bold++; }
    },
  });

  const units = [];
  for (const b of blocks) {
    if (b.rotated) continue;
    const segs = b.lines.flatMap((l) => l.segs).filter((s) => s.chars);
    const right = Math.max(...segs.map((s) => s.rect[2]));
    const fullBold = (s) => s.bold === s.chars;
    const groups = [];
    for (const seg of segs) {
      const g = groups.at(-1), last = g?.at(-1);
      const sameParagraph = last
        && seg.rect[1] >= last.rect[3] - 2                     // altında (yanında değil)
        && seg.rect[1] - last.rect[3] < last.size * 0.8        // arada paragraf boşluğu yok
        && last.rect[2] > right - last.size * 2                 // önceki satır sona kadar dolu
        && fullBold(seg) === fullBold(last)                     // başlık ile metin ayrı
        && Math.abs(seg.size - last.size) < 0.5
        // birbirine göre ortalı satırlar (başlık) ayrı kalır: satır düzeni korunur
        && !(Math.abs(cx(seg.rect) - cx(last.rect)) < 2 && Math.abs(seg.rect[0] - last.rect[0]) > 3);
      if (sameParagraph) g.push(seg); else groups.push([seg]);
    }
    for (const g of groups) { const u = makeUnit(g); if (u) units.push(u); }
  }
  if (!units.length) return units;

  // hizalama ve paragraf türü (metin alanına göre)
  const area = units.map((u) => u.rect).reduce(union);
  for (const u of units) {
    const l = u.rect[0] - area[0], r = area[2] - u.rect[2];
    if (u.n === 1 && l > 20 && Math.abs(l - r) < 4) u.align = "center";
    else if (u.n === 1 && l > 20 && r < 3) u.align = "right";
    // paragraf: alt satıra kayabilir. Tek satırlık uzun düz metin de paragraf sayılır.
    u.para = u.n > 1 || (u.align === "left" && !u.main.b && u.rect[2] - u.rect[0] > (area[2] - area[0]) * 0.5);
  }
  for (const u of units) { // tek satırlık paragrafa sayfadaki benzer paragrafın satır aralığı
    if (u.n === 1 && u.para) u.leading = units.find((o) => o.n > 1 && Math.abs(o.size - u.size) < 0.5)?.leading ?? 1.15;
  }
  return units;
}

function makeUnit(segs) {
  // satırları birleştir: tireleme düzelt, satır sonları boşluk olur
  const runs = [];
  for (const s of segs) {
    s.runs.forEach((run, j) => {
      let text = j === 0 ? run.text.trimStart() : run.text;
      const prev = runs.at(-1);
      if (j === 0 && prev) {
        if (/\p{L}-\s*$/u.test(prev.text) && /^\p{Ll}/u.test(text)) prev.text = prev.text.replace(/-\s*$/, "");
        else if (!/\s$/.test(prev.text)) prev.text += " ";
      }
      if (prev && prev.key === run.key) prev.text += text; else runs.push({ ...run, text });
    });
  }
  const text = runs.map((r) => r.text).join("").replace(/\s+/g, " ").trim();
  if (!HAS_LETTER.test(text)) return null; // sadece sayı / sembol

  // baskın stil: en çok harf hangisindeyse
  const count = {};
  for (const r of runs) count[r.key] = (count[r.key] ?? 0) + r.text.replace(/\s/g, "").length;
  const main = runs.reduce((a, r) => (count[r.key] > count[a.key] ? r : a)).st;
  const styles = [...new Map(runs.map((r) => [r.key, r.st])).values()];

  const rects = segs.map((s) => s.rect), rect = rects.reduce(union), n = segs.length, f = segs[0];
  const varies = rects.some((r) => Math.abs(r[0] - rect[0]) > 3);
  const centered = n > 1 && varies && rects.every((r) => Math.abs(cx(r) - cx(rect)) < 2);
  const rightAl = n > 1 && varies && !centered && rects.every((r) => Math.abs(r[2] - rect[2]) < 2);
  return {
    text, runs, styles, main, rects, rect, n,
    size: main.size, base: f.base,
    align: centered ? "center" : rightAl ? "right" : "left",
    indent: n > 1 ? rects[0][0] - rect[0] : 0,
    // satır aralığı: taban çizgileri arası / yazı boyu
    leading: n > 1 ? Math.max(1.0, (segs[n - 1].base - f.base) / (n - 1) / main.size) : 1.15,
    // iki yana yaslı: son satır hariç satırlar sağ kenara kadar dolu
    justify: n > 2 && rects.slice(0, -1).every((r) => r[2] > rect[2] - main.size),
  };
}

// ---- 2) çeviri metni: stili farklı kısımlar etiketlenir (DeepL etiketleri korur)
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const unesc = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

export function toMarkup(u) {
  const mainKey = styleKey(u.main);
  return u.runs.map((r) => {
    if (r.key === mainKey || !r.text.trim()) return esc(r.text);
    const idx = u.styles.findIndex((s) => styleKey(s) === r.key);
    const [, lead, body, trail] = r.text.match(/^(\s*)([\s\S]*?)(\s*)$/); // boşluklar etiket dışında
    return `${lead}<t i="${idx}">${esc(body)}</t>${trail}`;
  }).join("").replace(/\s+/g, " ").trim();
}

// Çeviriyi stilli parçalara ayır: [{ text, st }]
function parseMarkup(s, u) {
  const out = [];
  let st = u.main;
  for (const part of s.split(/(<t i="\d+">|<\/t>)/)) {
    const m = part.match(/^<t i="(\d+)">$/);
    if (m) st = u.styles[+m[1]] ?? u.main;
    else if (part === "</t>") st = u.main;
    else if (part) out.push({ text: unesc(part), st });
  }
  return out;
}

// ---- 3) yerleşim ve yazım
const widthOf = (font, s, size) =>
  [...s].reduce((a, ch) => a + font.advanceGlyph(font.encodeCharacter(ch.codePointAt(0))), 0) * size;

// Kelimelere böl. Kelime = parça listesi (bir kelimenin içinde stil değişebilir: "MADDE 1-").
function toWords(pieces) {
  const words = [[]];
  for (const p of pieces) {
    p.text.split(/(\s+)/).forEach((t, j) => {
      if (j % 2) { if (words.at(-1).length) words.push([]); } else if (t) words.at(-1).push({ text: t, st: p.st });
    });
  }
  return words.filter((w) => w.length);
}

function layout(u, words, box, k, tz, getFont) {
  const W = box[2] - box[0];
  const wordW = (w) => w.reduce((a, p) => a + widthOf(getFont(p.st), p.text, p.st.size * k), 0) * tz;
  const spaceW = widthOf(getFont(u.main), " ", u.size * k) * tz;
  const lines = [[]];
  let x = 0;
  for (const w of words) {
    const ww = wordW(w), avail = W - (lines.length === 1 ? u.indent : 0);
    if (u.para && lines.at(-1).length && x + spaceW + ww > avail) { lines.push([]); x = 0; }
    x += (lines.at(-1).length ? spaceW : 0) + ww;
    lines.at(-1).push({ w, ww });
  }
  const widths = lines.map((l) => l.reduce((a, o) => a + o.ww, 0) + spaceW * (l.length - 1));
  return { lines, widths, spaceW };
}

const TZ = [1, 0.95, 0.9, 0.85, 0.8]; // yatay harf ölçeği
const LF = [1, 0.9];                  // satır aralığı çarpanı

// Önce harf sıkıştır, sonra satır aralığı, en son yazı boyu.
function fit(u, words, box, getFont) {
  const W = box[2] - box[0], H = box[3] - box[1];
  for (let k = 1; k > 0.3; k *= 0.95) {
    for (const lf of u.para ? LF : [1]) {
      for (const tz of TZ) {
        const L = layout(u, words, box, k, tz, getFont);
        const okW = L.widths.every((w, i) => w <= W - (i ? 0 : u.indent) + 0.5);
        const okH = (L.lines.length - 1) * u.size * k * u.leading * lf + u.size * k * 1.1 <= H;
        if (okW && (u.para ? okH : L.lines.length === 1)) return { k, lf, tz, ...L };
      }
    }
  }
  return { k: 0.3, lf: LF.at(-1), tz: TZ.at(-1), ...layout(u, words, box, 0.3, TZ.at(-1), getFont) };
}

function boxesFor(units) {
  const area = units.map((u) => u.rect).reduce(union);
  const overlapsX = (a, b) => a[0] < b[2] && a[2] > b[0];
  const overlapsY = (a, b) => a[1] < b[3] && a[3] > b[1];
  return units.map((u) => {
    const others = units.filter((o) => o !== u);
    const right = others.filter((o) => o.rect[0] >= u.rect[2] - 1 && overlapsY(o.rect, u.rect))
      .reduce((m, o) => Math.min(m, o.rect[0] - 6), area[2]);
    const left = others.filter((o) => o.rect[2] <= u.rect[0] + 1 && overlapsY(o.rect, u.rect))
      .reduce((m, o) => Math.max(m, o.rect[2] + 6), area[0]);
    if (!u.para) {
      if (u.align === "center") { // ortadan iki yana eşit büyür
        const half = Math.min(cx(u.rect) - left, right - cx(u.rect));
        return [cx(u.rect) - half, u.rect[1], cx(u.rect) + half, u.rect[3]];
      }
      if (u.align === "right") return [Math.min(left, u.rect[0]), u.rect[1], u.rect[2], u.rect[3]];
      return [u.rect[0], u.rect[1], Math.max(u.rect[2], right), u.rect[3]];
    }
    // paragraf: alttaki boşluğa kadar uzayabilir
    const bottom = others.filter((o) => o.rect[1] >= u.rect[3] - 1 && overlapsX(o.rect, u.rect))
      .reduce((m, o) => Math.min(m, o.rect[1] - u.size * 0.3), area[3]);
    let [x0, x1] = [u.rect[0], u.rect[2]];
    if (u.n === 1) { // tek satırlık paragraf: metin alanı genişliğinde, alt satırlar sol kenardan
      x0 = area[0];
      x1 = right;
      u.indent = u.rect[0] - area[0];
    }
    return [x0, u.rect[1], Math.max(x1, u.rect[2]), Math.max(u.rect[3], bottom)];
  });
}

const hex = (font, s) =>
  [...s].map((ch) => font.encodeCharacter(ch.codePointAt(0)).toString(16).padStart(4, "0")).join("");
const num = (n) => (+n.toFixed(3)).toString();

// fonts: Map(dosyaAdı -> { font, ref })
export function writePage(mupdf, doc, page, units, texts, fonts) {
  const getFont = (st) => fonts.get(fontFile(st)).font;
  const boxes = boxesFor(units);
  const plans = units.map((u, i) => fit(u, toWords(parseMarkup(texts[i], u)), boxes[i], getFont));

  // eski metni sil (resim ve çizimler kalır)
  for (const u of units) for (const r of u.rects) page.createAnnotation("Redact").setRect(r);
  page.applyRedactions(false, mupdf.PDFPage.REDACT_IMAGE_NONE, mupdf.PDFPage.REDACT_LINE_ART_NONE,
                       mupdf.PDFPage.REDACT_TEXT_REMOVE);

  const used = new Set();
  const inv = mupdf.Matrix.invert(page.getTransform()); // ekran (y aşağı) -> PDF koordinatı
  let ops = `q ${inv.map(num).join(" ")} cm BT\n`;
  units.forEach((u, i) => {
    const { k, lf, tz, lines, widths, spaceW } = plans[i], box = boxes[i];
    ops += `${num(tz * 100)} Tz\n`;
    lines.forEach((line, j) => {
      const y = u.base + j * u.size * k * u.leading * lf;
      const avail = box[2] - box[0] - (j ? 0 : u.indent);
      let x = box[0] + (j ? 0 : u.indent), gap = spaceW;
      if (u.align === "center") x = cx(u.rect) - widths[j] / 2;
      else if (u.align === "right") x = box[2] - widths[j];
      else if (u.justify && j < lines.length - 1 && line.length > 1) gap += (avail - widths[j]) / (line.length - 1);
      for (const { w, ww } of line) {
        let px = x;
        for (const p of w) {
          const file = fontFile(p.st), font = fonts.get(file).font, name = "FTr" + file.replace(/[^A-Za-z]/g, "");
          used.add(file);
          const [r, g, b] = p.st.color.map(num);
          ops += `/${name} ${num(p.st.size * k)} Tf ${r} ${g} ${b} rg 1 0 0 -1 ${num(px)} ${num(y)} Tm <${hex(font, p.text)}> Tj\n`;
          px += widthOf(font, p.text, p.st.size * k) * tz;
        }
        x += ww + gap;
      }
    });
  });
  ops += "100 Tz ET Q\n";

  const pageObj = page.getObject();
  let res = pageObj.get("Resources");
  if (res.isNull()) { // shortcut: miras kalan Resources kopyalanmaz; redaction sonrası nadir
    res = doc.newDictionary();
    pageObj.put("Resources", res);
  }
  let fontDict = res.get("Font");
  if (fontDict.isNull()) { fontDict = doc.newDictionary(); res.put("Font", fontDict); }
  for (const file of used) fontDict.put("FTr" + file.replace(/[^A-Za-z]/g, ""), fonts.get(file).ref);

  // eski içerik q/Q içine alınır ki grafik durumu yazımızı bozmasın
  const old = pageObj.get("Contents");
  const arr = doc.newArray();
  arr.push(doc.addStream("q\n", {}));
  if (old.isArray()) old.forEach((v) => arr.push(v)); else if (!old.isNull()) arr.push(old);
  arr.push(doc.addStream("Q\n" + ops, {}));
  pageObj.put("Contents", arr);
}

// ---- 4) tüm belge
// translate: async (texts[], src, tgt) => texts[]. translate.markup === true ise etiketli metin gider.
// loadFontBytes: async (dosyaAdı, ör. "LiberationSerif-Bold") => Uint8Array
export async function translatePdf(mupdf, bytes, loadFontBytes, translate, src, tgt, progress = () => {}) {
  const doc = mupdf.Document.openDocument(bytes, "application/pdf").asPDF();
  if (!doc) throw new Error("Geçerli bir PDF değil.");
  const fonts = new Map();
  const n = doc.countPages();
  let found = false;
  for (let i = 0; i < n; i++) {
    progress(i, n);
    const page = doc.loadPage(i);
    const units = extractUnits(page);
    if (!units.length) continue;
    found = true;
    for (const file of new Set(units.flatMap((u) => u.styles.map(fontFile)))) { // sadece gereken yazı tipleri
      if (fonts.has(file)) continue;
      const font = new mupdf.Font(file, await loadFontBytes(file));
      fonts.set(file, { font, ref: doc.addFont(font) });
    }
    const texts = await translate(units.map((u) => (translate.markup ? toMarkup(u) : u.text)), src, tgt);
    writePage(mupdf, doc, page, units, texts, fonts);
  }
  progress(n, n);
  if (!found) throw new Error("PDF'te seçilebilir metin yok (taranmış belge olabilir).");
  return doc.saveToBuffer("garbage=3,compress").asUint8Array();
}
