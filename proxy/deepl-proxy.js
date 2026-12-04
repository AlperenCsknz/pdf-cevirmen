// Cloudflare Worker: tarayıcıdan DeepL'e istek iletir (DeepL CORS'a izin vermiyor).
// Anahtar saklanmaz; kullanıcının tarayıcısından gelir, sadece DeepL'e geçer.
const ALLOWED_ORIGIN = "https://alperencsknz.github.io";

export default {
  async fetch(req) {
    const cors = {
      "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
      "Access-Control-Allow-Headers": "Authorization, Content-Type",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
    };
    if (req.method === "OPTIONS") return new Response(null, { headers: cors });
    if (req.method !== "POST" || new URL(req.url).pathname !== "/v2/translate"
        || req.headers.get("Origin") !== ALLOWED_ORIGIN) {
      return new Response("Not allowed", { status: 403, headers: cors });
    }
    const auth = req.headers.get("Authorization") || "";
    const host = auth.endsWith(":fx") ? "api-free.deepl.com" : "api.deepl.com"; // ücretsiz anahtar ":fx" ile biter
    const r = await fetch(`https://${host}/v2/translate`, {
      method: "POST",
      headers: { Authorization: auth, "Content-Type": "application/json" },
      body: await req.text(),
    });
    return new Response(r.body, { status: r.status, headers: { ...cors, "Content-Type": "application/json" } });
  },
};
