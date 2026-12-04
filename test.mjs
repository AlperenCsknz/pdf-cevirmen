// Model olmadan test: node test.mjs <girdi.pdf>
import * as mupdf from "mupdf";
import fs from "fs";
import assert from "assert";
import { translatePdf } from "./pdfcore.js";

const src = fs.readFileSync(process.argv[2]);
const F = (n) => fs.readFileSync(`fonts/Liberation${n}.ttf`);
const fonts = { sans: F("Sans-Regular"), sansBold: F("Sans-Bold"), serif: F("Serif-Regular"), serifBold: F("Serif-Bold") };
const fake = async (ts) => ts.map((t) => `[${t}]ğış`);
const out = await translatePdf(mupdf, src, fonts, fake, "de", "tr");
fs.writeFileSync("/tmp/out.pdf", out);

const page = mupdf.Document.openDocument(out, "application/pdf").loadPage(0);
const text = page.toStructuredText("").asText().split(/\s+/).join(" ");
assert(text.includes("[Sehr geehrte Damen und Herren,"), text);
assert(text.includes("[Artikel]ğış") && text.includes("[Preis]ğış"), "tablo hücreleri ayrı olmalı: " + text);
assert(!/Sehr geehrte[^\[]*\]ğış.*Sehr geehrte/.test(text), "eski metin silinmeli");
let images = 0, paths = 0;
page.run(new mupdf.Device({ fillImage() { images++; }, strokePath() { paths++; }, fillPath() { paths++; } }), mupdf.Matrix.identity);
assert.equal(images, 1, "logo silindi");
assert(paths >= 7, "imza/tablo çizgisi silindi: " + paths);
console.log("OK", text);
