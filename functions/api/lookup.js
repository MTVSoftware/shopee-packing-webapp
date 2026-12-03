// Cloudflare Pages Function: POST /api/lookup
// Proxy tới Apps Script để tránh CORS của Google + (tuỳ chọn) giấu token ở server.
// Cấu hình token ở server: Cloudflare Pages > Settings > Environment variables > PACKING_TOKEN
// Nếu không đặt PACKING_TOKEN, proxy dùng token client gửi lên (vẫn chạy, chỉ không giấu được token).
const APPS_SCRIPT_URL = "https://script.google.com/macros/s/AKfycbxD1j2xF6Fcoe1qsdTb_t4DMpJfRHVMzTJO-9mLZPjtEx2Dq4601y1CW9f1Rh3jzgUD/exec";

export async function onRequestPost({ request, env }) {
  try {
    const body = await request.json();
    const tracking = String(body.tracking_number || "").trim().toUpperCase();
    if (!tracking) return json({ success: false, found: false, error: "missing tracking_number" }, 400);

    const payload = {
      action: "lookup_by_tracking",
      version: "v1",
      token: env.PACKING_TOKEN || body.token || "",
      tracking_number: tracking,
    };

    const r = await fetch(APPS_SCRIPT_URL, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload),
    });
    const data = await r.json();
    return json(data, 200);
  } catch (e) {
    return json({ success: false, found: false, error: String(e) }, 502);
  }
}
function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
}
