// PDF çeviri çekirdeği (MuPDF.js). Tarayıcı ve Node'da aynı çalışır.
// Metin çevrilir; resim ve çizim (logo, imza) dokunulmaz.

const HAS_LETTER = /\p{L}/u;
const LEADING = 1.15;

function charRect(q) {
  return [Math.min(q[0], q[4]), Math.min(q[1], q[3]), Math.max(q[2], q[6]), Math.max(q[5], q[7])];
}
const union = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];

// Sayfadaki çevrilecek metin birimleri (paragraf veya tablo hücresi).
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
      const seg = line.segs.at(-1);
      // aynı satırda büyük boşluk = yeni hücre
      if (!seg || (c.trim() && seg.lastX !== null && r[0] - seg.lastX > size)) {
        line.segs.push({ text: c, rect: r, lastX: c.trim() ? r[2] : null, size, color,
                         bold: font.isBold() || /bold|black|heavy/i.test(font.getName()) });
      } else {
        seg.text += c;
        seg.rect = union(seg.rect, r);
        if (c.trim()) seg.lastX = r[2];
      }
    },
  });

  const units = [];
  for (const b of blocks) {
    if (b.rotated) continue;
    let cur = [];
    for (const seg of b.lines.flatMap((l) => l.segs)) {
      const last = cur.at(-1)?.segs.at(-1);
      // önceki parçanın altındaysa aynı paragraf, yanındaysa yeni birim
      if (last && seg.rect[1] >= last.rect[3] - 2) cur.at(-1).segs.push(seg);
      else cur.push({ segs: [seg] });
    }
    for (const u of cur) {
      let text = "";
      for (const s of u.segs) {
        const t = s.text.trim();
        if (!t) continue;
        if (text.endsWith("-") && /^\p{Ll}/u.test(t)) text = text.slice(0, -1) + t; // tireleme
        else text = text ? text + " " + t : t;
      }
      if (!HAS_LETTER.test(text)) continue; // sadece sayı / sembol
      const f = u.segs[0];
      units.push({ text, rects: u.segs.map((s) => s.rect), rect: u.segs.map((s) => s.rect).reduce(union),
                   size: f.size, color: f.color, bold: f.bold });
    }
  }
  return units;
}

export function loadFonts(mupdf, doc, regular, bold) {
  const mk = (name, buf) => { const font = new mupdf.Font(name, buf); return { font, ref: doc.addFont(font) }; };
  return { R: mk("TrSans", regular), B: mk("TrSansBold", bold) };
}

function wrap(font, text, size, width) {
  const w = (s) => [...s].reduce((a, ch) => a + font.advanceGlyph(font.encodeCharacter(ch.codePointAt(0))), 0) * size;
  const lines = [];
  let cur = "";
  for (const word of text.split(/\s+/)) {
    const next = cur ? cur + " " + word : word;
    if (cur && w(next) > width) { lines.push(cur); cur = word; } else cur = next;
  }
  if (cur) lines.push(cur);
  return { lines, maxW: Math.max(0, ...lines.map(w)) };
}

// Metni kutuya sığdır: sığmazsa yazıyı küçült.
export function fit(font, text, size, rect) {
  const width = Math.max(rect[2] - rect[0], 20), height = rect[3] - rect[1] + 2;
  for (let s = size; ; s *= 0.92) {
    const { lines, maxW } = wrap(font, text, s, width);
    if ((maxW <= width + 0.5 && lines.length * s * LEADING <= height + s * 0.3) || s < 4) return { size: s, lines };
  }
}

const hex = (font, line) =>
  [...line].map((ch) => font.encodeCharacter(ch.codePointAt(0)).toString(16).padStart(4, "0")).join("");
const num = (n) => (+n.toFixed(3)).toString();

export function writePage(mupdf, doc, page, units, texts, fonts) {
  for (const u of units) for (const r of u.rects) page.createAnnotation("Redact").setRect(r);
  // sadece metin silinir; resim ve çizimler kalır
  page.applyRedactions(false, mupdf.PDFPage.REDACT_IMAGE_NONE, mupdf.PDFPage.REDACT_LINE_ART_NONE,
                       mupdf.PDFPage.REDACT_TEXT_REMOVE);

  const inv = mupdf.Matrix.invert(page.getTransform()); // ekran (y aşağı) -> PDF koordinatı
  let ops = `q ${inv.map(num).join(" ")} cm BT\n`;
  const pageRight = page.getBounds()[2] - 20;
  units.forEach((u, i) => {
    const key = u.bold ? "B" : "R";
    let rect = u.rect;
    if (u.rects.length === 1) {
      // tek satır: sağdaki komşuya kadar (en çok %60) genişleyebilir
      const right = units.filter((o) => o !== u && o.rect[0] >= u.rect[2] && o.rect[1] < u.rect[3] && o.rect[3] > u.rect[1])
                         .reduce((m, o) => Math.min(m, o.rect[0] - 6), pageRight);
      rect = [u.rect[0], u.rect[1], Math.max(u.rect[2], Math.min(right, u.rect[0] + (u.rect[2] - u.rect[0]) * 1.6)), u.rect[3]];
    }
    const { size, lines } = fit(fonts[key].font, texts[i], u.size, rect);
    const [r, g, b] = (u.color.length === 3 ? u.color : [0, 0, 0]).map(num);
    ops += `/FTr${key} ${num(size)} Tf ${r} ${g} ${b} rg\n`;
    lines.forEach((ln, j) => {
      const y = rect[1] + size * 0.9 + j * size * LEADING;
      ops += `1 0 0 -1 ${num(rect[0])} ${num(y)} Tm <${hex(fonts[key].font, ln)}> Tj\n`;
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
  fontDict.put("FTrR", fonts.R.ref);
  fontDict.put("FTrB", fonts.B.ref);

  // eski içerik q/Q içine alınır ki grafik durumu yazımızı bozmasın
  const old = pageObj.get("Contents");
  const arr = doc.newArray();
  arr.push(doc.addStream("q\n", {}));
  if (old.isArray()) old.forEach((v) => arr.push(v)); else if (!old.isNull()) arr.push(old);
  arr.push(doc.addStream("Q\n" + ops, {}));
  pageObj.put("Contents", arr);
}

// Tüm belge. translate: async (texts[], src, tgt) => texts[]
export async function translatePdf(mupdf, bytes, fontBytes, translate, src, tgt, progress = () => {}) {
  const doc = mupdf.Document.openDocument(bytes, "application/pdf").asPDF();
  if (!doc) throw new Error("Geçerli bir PDF değil.");
  const fonts = loadFonts(mupdf, doc, fontBytes.regular, fontBytes.bold);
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
