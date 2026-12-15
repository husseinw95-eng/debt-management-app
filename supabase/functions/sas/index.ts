import CryptoJS from "npm:crypto-js@4.2.0";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const KEY = "abcdefghijuklmno0123456789012345";
const PREFIXES = ["/admin/api/index.php/api/", "/api/index.php/api/", "/user/api/index.php/api/"];
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const enc = (o: unknown) => CryptoJS.AES.encrypt(JSON.stringify(o), KEY).toString();

function origin(u: string) {
  const x = new URL(u.trim());
  if (x.protocol !== "https:") throw new Error("رابط SAS يجب أن يبدأ بـ https://");
  return x.origin;
}

async function sasPost(base: string, route: string, payload: unknown, token?: string) {
  let r: Response;
  try {
    r = await fetch(base + route, {
      signal: AbortSignal.timeout(15000),
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
      body: JSON.stringify({ payload: enc(payload) }),
    });
  } catch (e) {
    const m = String((e as Error)?.name || e);
    throw new Error(m.includes("Timeout") ? "لوحة SAS لم ترد خلال 15 ثانية (قد تكون تحجب الاتصال من خارج العراق)" : "تعذّر الوصول إلى لوحة SAS: " + String((e as Error)?.message || e));
  }
  const text = await r.text();
  let data: any = null;
  try { data = JSON.parse(text); } catch { /* */ }
  return { status: r.status, data, text };
}

async function login(host: string, username: string, password: string) {
  const tried: string[] = [];
  for (const p of PREFIXES) {
    const base = host + p;
    try {
      const r = await sasPost(base, "login", { username, password, language: "ar" });
      if (r.data && r.data.token) return { base, token: r.data.token as string };
      const msg = r.data?.message || r.data?.error || r.text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
      tried.push(`${p} ← ${r.status} ${msg}`);
    } catch (e) {
      const m = String((e as Error).message || e);
      tried.push(`${p} ← ${m}`);
      if (m.includes("15 ثانية")) break;
    }
  }
  throw new Error("فشل الدخول إلى SAS | " + tried.join(" | "));
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const auth = req.headers.get("Authorization") || "";
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: auth } },
    });
    const { data: ok, error: aerr } = await sb.rpc("has_access");
    if (aerr || ok !== true) return json({ error: "الحساب غير مفعّل" }, 403);

    const { url, username, password, action, params = {} } = await req.json();
    if (!url || !username || !password) return json({ error: "احفظ رابط SAS واسم الدخول وكلمة السر أولاً" }, 400);
    const { base, token } = await login(origin(url), username, password);

    if (action === "test") return json({ ok: true });

    if (action === "users") {
      const r = await sasPost(base, "index/user", {
        page: params.page || 1,
        count: Math.min(params.count || 50, 100),
        sortBy: "username",
        direction: "asc",
        search: params.search || "",
        columns: ["id","username","firstname","lastname","expiration","parent_username","name","phone","mobile","enabled","profile_id","balance","status","online_status","remaining_days"],
      }, token);
      if (!r.data) return json({ error: "رد غير متوقع من SAS", detail: r.text.slice(0, 300) }, 502);
      const d = r.data;
      return json({ rows: d.data || [], total: d.total ?? (d.data || []).length, page: d.current_page ?? params.page ?? 1, last: d.last_page ?? 1 });
    }
    return json({ error: "طلب غير معروف" }, 400);
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
