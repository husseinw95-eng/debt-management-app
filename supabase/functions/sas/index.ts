// Supabase Edge Function: sas
// وسيط بين التطبيق ولوحة SAS Radius v4
// التطبيق يرسل: رابط اللوحة + اسم الدخول + كلمة السر + الطلب، والدالة تتصل بـ SAS وترجع النتيجة.
// لا تُخزَّن كلمة السر في أي مكان.
import CryptoJS from "npm:crypto-js@4.2.0";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const KEY = "abcdefghijuklmno0123456789012345"; // مفتاح تشفير طلبات SAS4 (من توثيق SAS4 للمطورين)
const PREFIXES = ["/admin/api/index.php/api/", "/api/index.php/api/"];

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const enc = (o: unknown) => CryptoJS.AES.encrypt(JSON.stringify(o), KEY).toString();

// يُسمح بـ https، وبـ http فقط للوحات اللي تشتغل على عنوان IP عام
function origin(u: string) {
  const x = new URL(u.trim());
  if (x.protocol !== "https:" && x.protocol !== "http:") throw new Error("رابط SAS يجب أن يبدأ بـ https:// أو http://");
  const h = x.hostname;
  if (/^(localhost|0\.|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(h) || h.endsWith(".local") || h.includes(":"))
    throw new Error("هذا عنوان شبكة داخلية، وما يوصله السيرفر. استخدم العنوان العام للوحة.");
  return x.origin;
}

async function grab(u: string, init?: RequestInit) {
  try {
    const r = await fetch(u, { ...init, redirect: "follow", signal: AbortSignal.timeout(12000) });
    return { status: r.status, type: r.headers.get("content-type") || "", text: (await r.text()).slice(0, 3_000_000) };
  } catch (e) { return { status: 0, type: "", text: String((e as Error).message || e) }; }
}
async function probe(only?: string) {
  const out: Record<string, unknown> = {};
  const sites = ["https://admin.earthlink.iq/", "https://admin.ftth.iq/"].filter(x => !only || x.includes(only));
  for (const site of sites) {
    const home = await grab(site);
    const scripts = [...home.text.matchAll(/<script[^>]+src=["']([^"']+)["']/gi)].map(m => new URL(m[1], site).href).slice(0, 10);
    const bases = new Set<string>(), paths = new Set<string>(), ctx: string[] = [];
    for (const sc of scripts) {
      const js = (await grab(sc)).text;
      for (const m of js.matchAll(/https?:\/\/[a-z0-9.-]+\.[a-z]{2,}(?::\d+)?[a-zA-Z0-9/_.-]*/g)) if (bases.size < 40 && !/w3\.org|github|google|mozilla|reactjs|angular|fb\.me|jquery/.test(m[0])) bases.add(m[0]);
      for (const m of js.matchAll(/["'`](\/?[a-zA-Z0-9_.-]*\/[a-zA-Z0-9_./{}$-]{2,90})["'`]/g)) if (paths.size < 150 && /(api|login|auth|token|activ|pin|subscri|customer|user|refill|renew|recharge|account|package|card|wallet|balance)/i.test(m[1]) && !/\.(png|svg|jpg|css|woff)/.test(m[1])) paths.add(m[1]);
      for (const m of js.matchAll(/activat|pincode|pin_code|"pin"|refill|recharge|renew/gi)) { if (ctx.length >= 25) break; const i = m.index ?? 0; ctx.push(js.slice(Math.max(0, i - 160), i + 160).replace(/\s+/g, " ")); }
    }
    out[site] = { status: home.status, title: (home.text.match(/<title>([^<]*)/i) || [])[1] || "", head: home.text.slice(0, 600), scripts, bases: [...bases], paths: [...paths], ctx };
  }
  return out;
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
  try { data = JSON.parse(text); } catch { /* not json */ }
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
    // فحص مؤقت (قراءة فقط) لمعرفة نوع لوحتي الوطني وإيرثلنك — بدون أي بيانات دخول
    const pu = new URL(req.url);
    if (req.method === "GET" && pu.searchParams.get("probe")) return json(await probe(pu.searchParams.get("site") || undefined));

    // 1) التأكد أن الطالب وكيل مسجّل وحسابه فعّال
    const auth = req.headers.get("Authorization") || "";
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: auth } },
    });
    const { data: ok, error: aerr } = await sb.rpc("has_access");
    if (aerr || ok !== true) return json({ error: "الحساب غير مفعّل" }, 403);

    // 2) تنفيذ الطلب على SAS
    const { url, username, password, action, params = {} } = await req.json();
    if (!url || !username || !password) return json({ error: "احفظ رابط SAS واسم الدخول وكلمة السر أولاً" }, 400);
    const host = origin(url);
    const { base, token } = await login(host, username, password);

    if (action === "test") return json({ ok: true });

    if (action === "users") {
      const r = await sasPost(base, "index/user", {
        page: params.page || 1,
        count: Math.min(params.count || 50, 100),
        sortBy: "username",
        direction: "asc",
        search: params.search || "",
        columns: ["id", "username", "firstname", "lastname", "expiration", "parent_username", "name", "phone", "mobile", "enabled", "profile_id", "balance", "status", "online_status", "remaining_days"],
      }, token);
      if (!r.data) return json({ error: "رد غير متوقع من SAS", detail: r.text.slice(0, 300) }, 502);
      const d = r.data;
      return json({
        rows: d.data || [],
        total: d.total ?? (d.data || []).length,
        page: d.current_page ?? params.page ?? 1,
        last: d.last_page ?? 1,
      });
    }

    if (action === "activate") {
      // 1) إيجاد المشترك في SAS باسم المستخدم
      const uname = String(params.username || "").trim();
      if (!uname) return json({ error: "المشترك ليس له اسم مستخدم" }, 400);
      const find = await sasPost(base, "index/user", { page: 1, count: 10, sortBy: "username", direction: "asc", search: uname, columns: ["id", "username", "expiration", "profile_id"] }, token);
      const u = (find.data?.data || []).find((x: any) => String(x.username).toLowerCase() === uname.toLowerCase());
      if (!u) return json({ error: "لم يُعثر على " + uname + " في SAS" }, 404);
      // 2) التفعيل لدورة واحدة من رصيد الوكيل
      const r = await sasPost(base, "user/activate", {
        method: "credit",
        pin: "",
        user_id: u.id,
        money_collected: params.collected ? 1 : 0,
        comments: "من تطبيق الديون",
        user_price: Number(params.price) || 0,
        issue_invoice: 0,
        transaction_id: crypto.randomUUID(),
        activation_units: 1,
      }, token);
      // نحكم على النجاح بتغيّر تاريخ الانتهاء فعلاً في SAS، حتى لا يُكرَّر التفعيل بالخطأ
      const again = await sasPost(base, "index/user", { page: 1, count: 10, sortBy: "username", direction: "asc", search: uname, columns: ["id", "username", "expiration"] }, token);
      const u2 = (again.data?.data || []).find((x: any) => String(x.username).toLowerCase() === uname.toLowerCase());
      const before = String(u.expiration || ""), after = String(u2?.expiration || "");
      if (!after || after === before) {
        const why = r.data?.message || r.data?.error || ("HTTP " + r.status + " " + r.text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 150));
        return json({ error: "لم يتم التفعيل في SAS: " + why }, 502);
      }
      return json({ ok: true, expiration: after, before, message: r.data?.message || "" });
    }

    return json({ error: "طلب غير معروف" }, 400);
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
