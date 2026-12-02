"""Model olmadan hızlı test: python test_core.py"""
import os, tempfile, pymupdf
from core import translate_pdf

d = tempfile.mkdtemp()
src, out = os.path.join(d, "in.pdf"), os.path.join(d, "out.pdf")
doc = pymupdf.open(); p = doc.new_page()
pix = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, 20, 20), 0)
p.insert_image(pymupdf.Rect(450, 40, 530, 120), pixmap=pix)                        # logo
p.insert_text((50, 70), "Sehr geehrte Damen und Herren", fontsize=12)
p.insert_text((55, 300), "Artikel", fontsize=10); p.insert_text((305, 300), "Preis", fontsize=10)
p.draw_bezier((60, 500), (90, 460), (120, 540), (160, 490))                        # imza
doc.save(src)

translate_pdf(src, out, lambda ts, s, t: [f"[{x}]ğış" for x in ts], "de", "tr")
page = pymupdf.open(out)[0]
text = page.get_text()
assert "[Sehr geehrte Damen und Herren]ğış" in " ".join(text.split()), text
assert "[Artikel]" in text and "[Preis]" in text, "tablo hücreleri ayrı çevrilmeli"
assert len(page.get_images()) == 1, "logo silindi"
assert len(page.get_drawings()) == 1, "imza silindi"
print("OK")
