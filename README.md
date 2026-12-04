# PDF Çevirmen — Almanca ↔ Türkçe

**Site:** https://alperencsknz.github.io/pdf-cevirmen/

PDF'i düzeni bozmadan çevirir. Logo, imza, resim ve çizgiler olduğu gibi kalır. Kurulum yok, tarayıcıda çalışır.

## Çeviri motorları
- **Cihazda (varsayılan):** NLLB-200 modeli tarayıcıda çalışır. Dosya cihazdan çıkmaz. İlk kullanımda ~900 MB indirir, sonra önbellekten açılır. Sayfa başı 10–60 sn.
- **DeepL:** Hızlı. Kendi anahtarın + küçük bir aracı (aşağıda) gerekir. Metin DeepL'e gider.

## DeepL
DeepL tarayıcıdan direkt çağrılmaya izin vermiyor, araya küçük bir Cloudflare Worker gerekir (ücretsiz):
1. https://www.deepl.com/pro-api → ücretsiz API anahtarı al.
2. https://dash.cloudflare.com → Workers & Pages → Create → "Hello World" Worker.
3. Kodu `proxy/deepl-proxy.js` içeriğiyle değiştir → Deploy.
4. Sitede "DeepL" seç: aracı adresi = Worker adresi (`https://….workers.dev`), anahtar = DeepL anahtarın.

## Geliştirme
`npm install && npm test` — model olmadan PDF çekirdeğini test eder.

## Düzen nasıl korunur
- Yazı boyu, rengi, kalın/italik, hizalama, girinti, satır aralığı aynı kalır; resim ve çizimlere dokunulmaz.
- Metin uzarsa sırayla: harfler yatayda en fazla %20 sıkışır → satır aralığı %10 daralır → en son yazı küçülür.
- Yazı tipi: orijinale ölçüsü eş açık kaynak karşılık (Calibri→Carlito, Cambria→Caladea, Times→Liberation Serif, Arial→Liberation Sans, Courier→Liberation Mono).
- Paragraf içindeki kalın/italik/renkli kelimeler DeepL ile korunur (cihazda motorda paragraf tek stil olur).

## Sınırlar ve lisans
- Taranmış (resim) PDF çevrilmez (OCR yok).
- Yazı tipleri: Liberation, Carlito, Caladea (SIL OFL), lisansları `fonts/` içinde.
- PDF motoru MuPDF.js (AGPL-3.0) → bu proje de AGPL-3.0.
- NLLB-200 modeli CC-BY-NC 4.0: ticari kullanım için uygun değil.
