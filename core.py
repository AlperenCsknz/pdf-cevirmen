"""PDF çeviri çekirdeği: metni çevir, resim/çizim (logo, imza) dokunma."""
import os
import re
import pymupdf

NLLB = {"de": "deu_Latn", "tr": "tur_Latn"}
HAS_LETTER = re.compile(r"[^\W\d_]")
SENT_SPLIT = re.compile(r"(?<=[.!?:;])\s+")


class Translator:
    """NLLB-200 (CTranslate2 int8) ile offline çeviri."""

    def __init__(self, model_dir):
        import ctranslate2
        import sentencepiece
        self.model = ctranslate2.Translator(model_dir, device="cpu", compute_type="int8")
        self.sp = sentencepiece.SentencePieceProcessor(
            model_file=os.path.join(model_dir, "sentencepiece.bpe.model"))

    def __call__(self, texts, src, tgt):
        # her blok cümlelere bölünür, sonra tek batch çevrilir
        parts = [SENT_SPLIT.split(t) for t in texts]
        flat = [s for p in parts for s in p]
        toks = [[NLLB[src]] + self.sp.encode(s, out_type=str)[:500] + ["</s>"] for s in flat]
        res = self.model.translate_batch(toks, target_prefix=[[NLLB[tgt]]] * len(toks),
                                         beam_size=2, max_batch_size=16)
        out = iter(self.sp.decode(r.hypotheses[0][1:]) for r in res)
        return [" ".join(next(out) for _ in p) for p in parts]


def block_text(block):
    """Satırları birleştir; satır sonu tirelemesini düzelt."""
    text = ""
    for line in block["lines"]:
        s = "".join(sp["text"] for sp in line["spans"]).strip()
        if not s:
            continue
        if text.endswith("-") and s[:1].islower():
            text = text[:-1] + s
        else:
            text = (text + " " + s).strip()
    return text


def split_cells(block):
    """Tablo hücrelerini ayır: yan yana duran metin ayrı birim olur."""
    segs = []  # büyük boşlukla bölünmüş satır parçaları
    for line in block["lines"]:
        cur = [line["spans"][0]]
        for sp in line["spans"][1:]:
            if sp["bbox"][0] - cur[-1]["bbox"][2] > sp["size"]:
                segs.append(cur)
                cur = []
            cur.append(sp)
        segs.append(cur)
    units = []
    for seg in segs:
        r = pymupdf.Rect(seg[0]["bbox"]) | seg[-1]["bbox"]
        last = units[-1] if units else None
        # önceki parçanın altındaysa aynı paragraf, yanındaysa yeni hücre
        if last and r.y0 >= last["lines"][-1]["y1"] - 2:
            last["bbox"] |= r
            last["lines"].append({"spans": seg, "y1": r.y1})
        else:
            units.append({"bbox": r, "lines": [{"spans": seg, "y1": r.y1}]})
    return units


def find_font():
    for reg, bold in ((r"C:\Windows\Fonts\arial.ttf", "arialbd.ttf"),
                      ("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "DejaVuSans-Bold.ttf")):
        if os.path.exists(reg):
            return reg, os.path.join(os.path.dirname(reg), bold)
    return None, None  # MuPDF yedek fontu kullanır


def translate_pdf(src_path, out_path, translate, src, tgt, progress=lambda i, n: None):
    doc = pymupdf.open(src_path)
    font, bold_font = find_font()
    archive = pymupdf.Archive(os.path.dirname(font)) if font else None
    face = ""
    if font:
        face = f"@font-face {{font-family: F; src: url({os.path.basename(font)});}}"
        if os.path.exists(bold_font):
            face += (f" @font-face {{font-family: F; font-weight: bold;"
                     f" src: url({os.path.basename(bold_font)});}}")
    found_text = False

    for i, page in enumerate(doc):
        progress(i, len(doc))
        items = []
        for b in page.get_text("dict", flags=pymupdf.TEXTFLAGS_TEXT)["blocks"]:
            if b["type"] != 0:
                continue
            # döndürülmüş metin (mühür, damga) atlanır
            if any(l["dir"] != (1.0, 0.0) for l in b["lines"]):
                continue
            for unit in split_cells(b):
                text = block_text(unit)
                if HAS_LETTER.search(text):  # sadece sayı / sembol atlanır
                    items.append((unit, text, unit["lines"][0]["spans"][0]))
        if not items:
            continue
        found_text = True

        translated = translate([t for _, t, _ in items], src, tgt)

        for b, _, _ in items:
            for line in b["lines"]:
                for sp in line["spans"]:
                    page.add_redact_annot(sp["bbox"], fill=False)
        # sadece metin silinir; resim ve vektör çizim (logo, imza) kalır
        page.apply_redactions(images=pymupdf.PDF_REDACT_IMAGE_NONE,
                              graphics=pymupdf.PDF_REDACT_LINE_ART_NONE)

        for (b, _, sp), tr in zip(items, translated):
            bold = "bold" if sp["flags"] & 16 else "normal"
            css = (f"{face} * {{font-family: F, sans-serif; font-size: {sp['size']:.1f}px;"
                   f" color: #{sp['color']:06x}; font-weight: {bold}; line-height: 1.1;"
                   f" margin: 0; padding: 0;}}")
            rect = pymupdf.Rect(b["bbox"])
            rect.x1 = max(rect.x1, rect.x0 + 20)
            rect.y1 += 2  # yuvarlama payı
            html = "<p>" + tr.replace("&", "&amp;").replace("<", "&lt;") + "</p>"
            page.insert_htmlbox(rect, html, css=css, archive=archive)  # sığmazsa küçültür

    progress(len(doc), len(doc))
    if not found_text:
        raise ValueError("PDF'te seçilebilir metin yok (taranmış belge olabilir).")
    doc.save(out_path, garbage=3, deflate=True)
