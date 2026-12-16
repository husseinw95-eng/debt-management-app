// تطبيق ديون مشتركي الإنترنت — واجهة الوكيل
(() => {
'use strict';
const C = window.APP_CONFIG;
const sb = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
});

// ---------- أدوات ----------
const $ = s => document.querySelector(s);
const $$ = s => document.querySelectorAll(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pad = n => String(n).padStart(2, '0');
const iso = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const today = () => iso(new Date());
const pd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addM = (s, m) => { const d = pd(s), day = d.getDate(); d.setDate(1); d.setMonth(d.getMonth() + m); const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(); d.setDate(Math.min(day, last)); return iso(d); };
const daysLeft = s => Math.round((pd(s) - pd(today())) / 864e5);
const fdate = s => pd(s).toLocaleDateString('ar-IQ-u-nu-latn', { day: 'numeric', month: 'long', year: 'numeric' });
const fdt = t => new Date(t).toLocaleDateString('ar-IQ-u-nu-latn', { day: 'numeric', month: 'long', year: 'numeric' });
const fmt = n => Math.abs(n).toLocaleString('en-US', { maximumFractionDigits: 0 }) + ' د.ع';
const num = s => Number(String(s).replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[٫]/g, '.').replace(/[,،\s]/g, ''));
const K = s => { const v = num(s); return isNaN(v) ? NaN : Math.round(v * 1000); };   // 20 → 20,000
const k = n => n ? String(+(n / 1000).toFixed(3)) : '';                                // 20,000 → 20
const hue = s => { let h = 0; for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) % 360; return h; };
const httpsOnly = u => /^https?:\/\/[^\s]+$/i.test(String(u || '').trim()) ? String(u).trim() : '';
function waNum(ph) { let d = String(ph || '').replace(/\D/g, ''); if (!d) return ''; if (d.startsWith('00')) d = d.slice(2); else if (d.startsWith('0')) d = '964' + d.slice(1); return d; }

// ---------- الحالة ----------
let ME = null, PROFILE = null, CFG = null, PK = [], SUBS = [], TX = [], EXP = null;
let filter = 'all', q = '', openId = null, editId = null, mMode = 'pay', aMonths = 1, undo = null, authTab = 'in', lastLoad = 0;
const CKEY = 'isp-cred-v1';
let cred = {}; try { cred = JSON.parse(localStorage.getItem(CKEY) || '{}') || {}; } catch (e) {}
const CO = { earth: 'إيرثلنك', sas: 'SAS Radius', watani: 'الوطني' };
const DEF_URL = { earth: 'https://admin.earthlink.iq', watani: 'https://admin.ftth.iq/auth/login', sas: '' };
const urlOf = co => co === 'sas' ? CFG.sas_url : co === 'earth' ? CFG.earth_url : ((cred[ME.id + ':' + co] || {}).url || DEF_URL[co]);

// ---------- الشاشات ----------
function screen(id) { for (const s of ['auth', 'reset', 'locked', 'app']) $('#' + s).hidden = s !== id; if (id !== 'app') hideAll(); }
function hideAll() { $$('.sheet').forEach(s => s.hidden = true); }
// ---------- زر الرجوع: كل نافذة = خطوة بالتاريخ ----------
let stack = [], skipPop = 0;
const TRANSIENT = ['#ss', '#as', '#ms'];
function show(id) {
  hideAll(); $(id).hidden = false;
  const top = stack[stack.length - 1];
  if (top === id) return;
  const i = stack.indexOf(id);
  if (i >= 0) { const n = stack.length - 1 - i; stack.length = i + 1; skipPop++; history.go(-n); return; }
  if (top && TRANSIENT.includes(top)) { stack[stack.length - 1] = id; history.replaceState({ lv: stack.length }, ''); return; }
  stack.push(id); history.pushState({ lv: stack.length }, '');
}
function popTo(lv) {
  stack.length = Math.min(stack.length, lv); hideAll();
  const top = stack[stack.length - 1];
  if (!top) { openId = null; return; }
  $(top).hidden = false;
  if (top === '#ps') renderSub();
}
window.addEventListener('popstate', e => {
  if (skipPop > 0) { skipPop--; return; }
  popTo((e.state && e.state.lv) || 0);
});

function access(p) {
  if (!p) return { ok: false };
  if (p.suspended) return { ok: false, why: 'suspended' };
  if (p.is_admin) return { ok: true, kind: 'admin' };
  const now = Date.now(), tr = new Date(p.trial_ends).getTime(), pu = p.paid_until ? new Date(p.paid_until).getTime() : 0;
  if (pu > now) return { ok: true, kind: 'paid', until: p.paid_until, days: Math.ceil((pu - now) / 864e5) };
  if (tr > now) return { ok: true, kind: 'trial', until: p.trial_ends, days: Math.ceil((tr - now) / 864e5) };
  return { ok: false, why: pu ? 'paid_over' : 'trial_over' };
}

const CACHE = () => 'isp-cache-' + (ME && ME.id);
let cacheT;
function saveCache() {
  if (!ME || !CFG) return;
  clearTimeout(cacheT);
  cacheT = setTimeout(() => { try { localStorage.setItem(CACHE(), JSON.stringify({ p: PROFILE, cfg: CFG, pk: PK, subs: SUBS, tx: TX })); } catch (e) {} }, 800);
}
async function boot() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) { screen('auth'); return; }
  ME = session.user;
  // عرض آخر بيانات محفوظة فوراً، ثم التحديث من السيرفر
  try {
    const c = JSON.parse(localStorage.getItem(CACHE()) || 'null');
    if (c && c.p && access(c.p).ok) { PROFILE = c.p; CFG = c.cfg; PK = c.pk || []; SUBS = c.subs || []; TX = c.tx || []; renderPlan(); render(); }
  } catch (e) {}
  await loadProfile();
}
// إذا ما في جلسة محفوظة أصلاً، نعرض شاشة الدخول فوراً بدون انتظار
try { if (!Object.keys(localStorage).some(k => /^sb-.*-auth-token$/.test(k))) screen('auth'); } catch (e) {}

async function loadProfile() {
  const { data, error } = await sb.from('profiles').select('*').eq('id', ME.id).maybeSingle();
  if (error) { toast('تعذّر الاتصال بالسيرفر: ' + error.message); screen('auth'); return; }
  if (!data) { toast('لم يُعثر على ملف الحساب'); screen('auth'); return; }
  PROFILE = data;
  const a = access(PROFILE);
  if (!a.ok) { showLocked(a.why); return; }
  screen('app');
  renderPlan();
  await loadData();
}

function showLocked(why) {
  $('#lkT').textContent = why === 'suspended' ? 'الحساب موقوف' : why === 'paid_over' ? 'انتهى التفعيل' : 'انتهت الفترة المجانية';
  $('#lkP').textContent = why === 'suspended' ? 'تم إيقاف هذا الحساب. تواصل مع المطوّر.' : 'لتكمل استخدام التطبيق، اطلب تفعيل حسابك من المطوّر.';
  $('#lkE').textContent = ME.email;
  $('#lkW').href = 'https://wa.me/' + encodeURIComponent(C.DEV_WHATSAPP) + '?text=' + encodeURIComponent('مرحباً، أريد تفعيل حسابي في تطبيق ديون مشتركي الإنترنت: ' + ME.email);
  screen('locked');
}

function renderPlan() {
  const a = access(PROFILE), el = $('#plan');
  el.className = 'plan';
  if (a.kind === 'admin') el.textContent = 'حساب المطوّر';
  else if (a.kind === 'trial') { el.textContent = 'تجريبي · باقي ' + a.days + (a.days === 1 ? ' يوم' : ' أيام'); if (a.days <= 2) el.classList.add('warn'); }
  else if (a.kind === 'paid') { el.textContent = 'مفعّل حتى ' + fdt(a.until); if (a.days <= 5) el.classList.add('warn'); }
  $('#cAcc').textContent = ME.email;
  $('#cPlan').textContent = el.textContent;
}

async function loadData() {
  const [s, p, u, t] = await Promise.all([
    sb.from('agent_settings').select('*').maybeSingle(),
    sb.from('packages').select('*').order('sort').order('name'),
    sb.from('subscribers').select('*').order('created_at'),
    fetchAll('transactions')
  ]);
  const err = s.error || p.error || u.error || t.error;
  if (err) return fail(err);
  CFG = s.data || { company: 'earth', earth_url: 'https://admin.earthlink.iq', sas_url: '', soon_days: 3 };
  PK = p.data; SUBS = u.data; TX = t.data;
  lastLoad = Date.now();
  render();
  fromHash();
  if (Date.now() - lastSync > 5 * 60000) syncSas();
  loadExp();
}
// الحركات قد تتجاوز حد الصفحة (1000)، نجلبها على دفعات
async function fetchAll(table) {
  const out = []; let from = 0; const step = 1000;
  for (;;) {
    const { data, error } = await sb.from(table).select('*').order('date').range(from, from + step - 1);
    if (error) return { data: null, error };
    out.push(...data); if (data.length < step) break; from += step;
  }
  return { data: out, error: null };
}

// أي خطأ صلاحيات يعني غالباً انتهاء الاشتراك → نعيد فحص الحساب
async function fail(error) {
  const m = String(error && (error.message || error.code) || error);
  if (/row-level security|permission|42501|PGRST301|JWT/i.test(m)) { await loadProfile(); return false; }
  toast('تعذّر الحفظ: ' + m); return false;
}

// ---------- الحسابات ----------
const sub = id => SUBS.find(x => x.id === id);
const pkg = id => PK.find(x => x.id === id);
const debt = id => TX.reduce((s, t) => t.subscriber_id !== id ? s : s + (t.kind === 'pay' ? -t.amount : +t.amount), 0);
function stat(x) {
  if (!x.expires) return { k: 'none', t: 'غير مفعّل' };
  const d = daysLeft(x.expires), soon = CFG ? CFG.soon_days : 3;
  if (d < 0) return { k: 'exp', t: d === -1 ? 'منتهي منذ يوم' : 'منتهي منذ ' + (-d) + ' يوم' };
  if (d <= soon) return { k: 'soon', t: d === 0 ? 'ينتهي اليوم' : d === 1 ? 'ينتهي غداً' : 'باقي ' + d + ' أيام' };
  return { k: 'act', t: 'باقي ' + d + ' يوم' };
}

// ---------- العرض ----------
let curCo = 'sas';
function renderCo() {
  $$('[data-login]').forEach(b => { const c = cred[ME.id + ':' + b.dataset.login] || {}, ic = icoOf(b.dataset.login); b.classList.toggle('on', !!(c.u && c.p)); b.classList.toggle('img', !!ic); b.style.backgroundImage = ic ? 'url(' + ic + ')' : ''; });
}
function renderTop() {
  renderCo();
  let tot = 0, a = 0, so = 0, ex = 0, nd = 0;
  for (const x of SUBS) { const d = debt(x.id); if (d > 0) { tot += d; nd++; } const s = stat(x).k; if (s === 'act') a++; else if (s === 'soon') so++; else if (s === 'exp') ex++; }
  $('#tot').textContent = fmt(tot); $('#nA').textContent = a; $('#nS').textContent = so; $('#nE').textContent = ex;
  $('#nD').textContent = nd; $('#nAll').textContent = SUBS.length;
}
// حالة مختصرة للقائمة
function shortSt(x) {
  if (!x.expires) return 'غير مفعّل';
  const d = daysLeft(x.expires);
  if (d < 0) return 'منتهي'; if (d === 0) return 'اليوم'; if (d === 1) return 'غداً'; if (d === 2) return 'يومين';
  return d + (d <= 10 ? ' أيام' : ' يوم');
}
function renderList() {
  $$('.flt [data-f]').forEach(b => b.setAttribute('aria-pressed', b.dataset.f === filter));
  const ql = q.toLowerCase(), rank = { exp: 0, soon: 1, act: 2, none: 3 };
  const rows = SUBS.map(x => ({ x, s: stat(x), d: debt(x.id), p: pkg(x.package_id) }))
    .filter(r => (!q || r.x.name.includes(q) || (r.x.username || '').toLowerCase().includes(ql) || (r.x.phone || '').includes(q))
      && (filter === 'all' || (filter === 'debt' ? r.d > 0 : r.s.k === filter)))
    .sort((a, b) => rank[a.s.k] - rank[b.s.k] || (a.x.expires || '9').localeCompare(b.x.expires || '9'));
  const shown = rows.slice(0, 300);
  $('#list').innerHTML = shown.length ? shown.map(r => `<button class="row" data-sid="${esc(r.x.id)}"><span class="av s-${r.s.k}">${esc([...r.x.name.trim()][0] || '؟')}</span><span class="who"><b>${esc(r.x.name)}</b>${r.d > 0 ? `<small class="dl">عليه ${esc(fmt(r.d))}</small>` : ''}</span><span class="pl s-${r.s.k}">${esc(shortSt(r.x))}</span></button>`).join('')
    + (rows.length > 300 ? `<div class="empty">يُعرض أول 300 من ${rows.length}. استخدم البحث للوصول للباقي.</div>` : '')
    : `<div class="empty">${SUBS.length ? 'لا يوجد مشتركون مطابقون.' : 'لا يوجد مشتركون بعد. اضغط زر + لإضافة مشترك.'}</div>`;
}
const DEF_TPL = 'مرحباً {الاسم}،\nاشتراك الإنترنت {الحالة} بتاريخ {التاريخ}.\nالمتبقي بذمتك {الدين}.\nشكراً لك.';
const TPLK = () => 'isp-watpl-' + (ME && ME.id);
function waTpl() { let t = CFG && CFG.wa_tpl; if (!t) { try { t = localStorage.getItem(TPLK()); } catch (e) {} } return t || DEF_TPL; }
function msgFor(x) {
  const d = debt(x.id), s = stat(x), p = pkg(x.package_id);
  return waTpl().split('\n')
    .filter(l => !(l.includes('{الدين}') && d <= 0) && !(l.includes('{التاريخ}') && !x.expires) && !(l.includes('{الباقة}') && !p))
    .map(l => l.replace(/\{الاسم\}/g, x.name).replace(/\{الحالة\}/g, s.k === 'exp' ? 'انتهى' : 'ينتهي')
      .replace(/\{التاريخ\}/g, x.expires ? fdate(x.expires) : '').replace(/\{الدين\}/g, fmt(Math.max(d, 0)))
      .replace(/\{الباقة\}/g, p ? p.name : '').replace(/\{الأيام\}/g, x.expires ? String(Math.abs(daysLeft(x.expires))) : ''))
    .join('\n').trim();
}
const kName = { act: 'تفعيل', pay: 'تسديد', debt: 'دين' };
function renderSub() {
  const x = sub(openId); if (!x) { closeAll(); return; }
  const s = stat(x), d = debt(x.id), p = pkg(x.package_id), wa = waNum(x.phone);
  const tx = TX.filter(t => t.subscriber_id === x.id).sort((a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at));
  const tel = (x.phone || '').replace(/[^\d+]/g, '');
  $('#psB').innerHTML = `<div class="sph"><button class="x" data-close aria-label="إغلاق">×</button>
   <h2>${esc(x.name)}</h2>
   <div class="sub">${p ? esc(p.name) + ' · ' : ''}${esc(s.t)}${x.expires ? ' · ' + esc(fdate(x.expires)) : ''}</div>
   ${d > 0 ? `<div class="dbig">عليه ${esc(fmt(d))}</div>` : d < 0 ? `<div class="dbig sm">له رصيد ${esc(fmt(d))}</div>` : '<div class="dbig sm">لا يوجد دين</div>'}
   <div class="meta">${x.username ? `<button id="cpU" dir="ltr">${esc(x.username)} ⧉</button>` : ''}${x.phone ? `<span dir="ltr">${esc(x.phone)}</span>` : ''}</div>
  </div>
  <div class="acts"><button class="btn bb" data-do="act">تفعيل</button><button class="btn bgf" data-do="pay">تسديد</button><button class="btn brf" data-do="debt">دين</button></div>
  <div class="acts2">
   ${wa ? `<a class="btn bo" href="https://wa.me/${wa}?text=${encodeURIComponent(msgFor(x))}" target="_blank" rel="noopener">تذكير واتساب</a>` : `<button class="btn bo" id="cpM">نسخ رسالة تذكير</button>`}
   ${tel ? `<a class="btn bo" href="tel:${esc(tel)}">اتصال</a>` : `<button class="btn bo" data-edit>إضافة رقم</button>`}
  </div>
  ${x.note ? `<p class="hint" style="text-align:center">${esc(x.note)}</p>` : ''}
  <div class="hist"><h3>آخر الحركات</h3>${tx.length ? tx.map(t => `<div class="tx"><div><span class="k-${t.kind}">${kName[t.kind]}</span>${t.note ? ' — ' + esc(t.note) : ''}<small>${esc(fdate(t.date))}</small></div><b class="k-${t.kind}">${t.kind === 'pay' ? '−' : '+'} ${esc(fmt(t.amount))}</b><button class="del" data-del="${esc(t.id)}" aria-label="حذف الحركة">×</button></div>`).join('') : '<p class="nod">لا توجد حركات بعد.</p>'}</div>
  <div class="foot"><button class="ed" data-edit>تعديل البيانات</button><button class="dp" id="dp">حذف المشترك</button></div>`;
}
function render() { if (!CFG) return; renderTop(); renderList(); if (openId && !$('#ps').hidden) renderSub(); saveCache(); }

// ---------- التنقل ----------
function openSub(id) { openId = id; show('#ps'); renderSub(); }
function closeAll() { hideAll(); openId = null; if (stack.length) { const n = stack.length; stack = []; skipPop++; history.go(-n); } }
function back() { if (openId && sub(openId)) openSub(openId); else closeAll(); }
function fromHash() { const m = location.hash.match(/^#s-([0-9a-f-]{36})$/); if (m && sub(m[1])) openSub(m[1]); }
const pkOpts = sel => PK.map(p => `<option value="${esc(p.id)}"${p.id === sel ? ' selected' : ''}>${esc(p.name)}${p.price ? ' — ' + esc(fmt(p.price)) : ''}</option>`).join('') || '<option value="">أضف نوع اشتراك من الإعدادات</option>';
function busy(form, on) { form.querySelectorAll('[type=submit]').forEach(b => b.disabled = on); }

// ---------- الدخول ----------
function setTab(t) {
  authTab = t; $$('[data-tab]').forEach(b => b.setAttribute('aria-pressed', b.dataset.tab === t));
  $('#auB').textContent = t === 'in' ? 'دخول' : 'إنشاء الحساب';
  $('#auP').autocomplete = t === 'in' ? 'current-password' : 'new-password';
  $('#auTrial').hidden = t === 'in'; $('#auErr').textContent = ''; $('#auOk').textContent = '';
}
const authMsg = m => /invalid login/i.test(m) ? 'الإيميل أو كلمة السر غير صحيحة.' : /already registered|already been registered/i.test(m) ? 'هذا الإيميل مسجّل مسبقاً، سجّل الدخول.' : /email not confirmed/i.test(m) ? 'افتح رسالة التأكيد في بريدك أولاً.' : /password/i.test(m) ? 'كلمة السر يجب أن تكون 6 أحرف على الأقل.' : m;
$('#auF').addEventListener('submit', async e => {
  e.preventDefault(); const f = e.target, email = $('#auE').value.trim(), password = $('#auP').value;
  $('#auErr').textContent = ''; $('#auOk').textContent = ''; busy(f, true);
  try {
    if (authTab === 'in') {
      const { data, error } = await sb.auth.signInWithPassword({ email, password });
      if (error) { $('#auErr').textContent = authMsg(error.message); return; }
      ME = data.user; await loadProfile();
    } else {
      const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } });
      if (error) { $('#auErr').textContent = authMsg(error.message); return; }
      if (data.session) { ME = data.user; await loadProfile(); }
      else $('#auOk').textContent = 'تم إنشاء الحساب. افتح الرسالة اللي وصلت لبريدك لتأكيده، ثم سجّل الدخول.';
    }
  } finally { busy(f, false); }
});
$('#auForgot').addEventListener('click', async () => {
  const email = $('#auE').value.trim();
  if (!email) { $('#auErr').textContent = 'اكتب إيميلك أولاً ثم اضغط «نسيت كلمة السر».'; return; }
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
  if (error) $('#auErr').textContent = authMsg(error.message); else $('#auOk').textContent = 'أرسلنا رابط تغيير كلمة السر إلى بريدك.';
});
$('#rsF').addEventListener('submit', async e => {
  e.preventDefault(); busy(e.target, true);
  const { error } = await sb.auth.updateUser({ password: $('#rsP').value });
  busy(e.target, false);
  if (error) { $('#rsErr').textContent = authMsg(error.message); return; }
  toast('تم تغيير كلمة السر'); boot();
});
async function logout() { try { localStorage.removeItem(CACHE()); } catch (e) {} await sb.auth.signOut(); ME = PROFILE = CFG = null; PK = SUBS = TX = []; closeAll(); screen('auth'); }
sb.auth.onAuthStateChange((ev) => { if (ev === 'PASSWORD_RECOVERY') screen('reset'); });

// ---------- مشترك: إضافة / تعديل ----------
function openSubForm(id) {
  editId = id || null; const x = id ? sub(id) : null;
  $('#sT').textContent = x ? 'تعديل ' + x.name : 'مشترك جديد'; $('#sE').textContent = '';
  $('#sN').value = x ? x.name : ''; $('#sP').value = x ? x.phone : ''; $('#sU').value = x ? x.username : '';
  $('#sK').innerHTML = pkOpts(x ? x.package_id : (PK[0] || {}).id); $('#sX').value = x && x.expires ? x.expires : ''; $('#sO').value = x ? x.note : '';
  show('#ss'); setTimeout(() => $('#sN').focus(), 60);
}
$('#sF').addEventListener('submit', async e => {
  e.preventDefault(); const name = $('#sN').value.trim(); if (!name) { $('#sE').textContent = 'اكتب اسم المشترك.'; return; }
  const v = { name, phone: $('#sP').value.trim(), username: $('#sU').value.trim(), package_id: $('#sK').value || null, expires: $('#sX').value || null, note: $('#sO').value.trim() };
  busy(e.target, true);
  const r = editId ? await sb.from('subscribers').update(v).eq('id', editId).select().single() : await sb.from('subscribers').insert(v).select().single();
  busy(e.target, false);
  if (r.error) return fail(r.error);
  touchedAt[r.data.id] = Date.now(); if (editId) Object.assign(sub(editId), r.data); else SUBS.push(r.data);
  render(); openSub(r.data.id); toast('تم حفظ المشترك');
});

// ---------- تفعيل ----------
function aCalc() {
  const x = sub(openId), amt = K($('#aA').value) || 0, part = K($('#aP').value) || 0;
  const start = $('#aS').value || today(), end = addM(start, aMonths), d = debt(x.id);
  const viaSas = !$('#aSasW').hidden && $('#aSas').checked;
  $('#abD').textContent = 'يُضاف ' + fmt(amt); $('#abP').textContent = 'استلم ' + fmt(amt);
  $('#aC').innerHTML = `${viaSas ? 'المدة شهر واحد، والانتهاء يحدّده SAS' : 'ينتهي: <b>' + esc(fdate(end)) + '</b>'}${d > 0 ? ` · دينه الحالي <b style="color:var(--r)">${esc(fmt(d))}</b>` : ''}${!$('#aPart').hidden && part > 0 ? `<br>يُضاف دين: <b style="color:var(--r)">${esc(fmt(amt - part))}</b>` : ''}`;
}
function aPrice() { const p = pkg($('#aK').value); $('#aA').value = p && p.price ? k(p.price * aMonths) : ''; $('#aP').value = ''; aCalc(); }
function openAct() {
  const x = sub(openId); aMonths = 1; $('#aT').textContent = 'تفعيل اشتراك — ' + x.name; $('#aE').textContent = '';
  $('#aK').innerHTML = pkOpts(x.package_id); $$('#aM [data-m]').forEach(b => b.setAttribute('aria-pressed', b.dataset.m === '1'));
  $('#aS').value = x.expires && daysLeft(x.expires) >= 0 ? x.expires : today();
  const c = cred[ME.id + ':sas'] || {}, canSas = !!(x.username && c.u && c.p && httpsOnly(CFG.sas_url));
  $('#aSasW').hidden = !canSas; $('#aSas').checked = canSas; sasMode();
  $('#aPart').hidden = true; aPrice(); show('#as');
}
$('#aK').addEventListener('change', aPrice);
function sasMode() { aCalc(); }
$('#aSas').addEventListener('change', sasMode);
$('#aP').addEventListener('input', aCalc);
$('#aF').addEventListener('submit', async e => {
  e.preventDefault(); const ab = (e.submitter && e.submitter.dataset.ab) || 'debt', x = sub(openId), amt = K($('#aA').value), paid = ab === 'paid' ? amt : ab === 'part' ? K($('#aP').value) : 0;
  if (ab === 'part' && !(paid > 0)) { $('#aE').textContent = 'اكتب المبلغ المدفوع بالألف، مثلاً 15.'; return; }
  if (!(amt > 0)) { $('#aE').textContent = 'هذه الباقة بلا سعر. حدّد سعرها من الإعدادات.'; return; }
  if (isNaN(paid) || paid < 0) { $('#aE').textContent = 'المبلغ المدفوع غير صحيح.'; return; }
  const p = pkg($('#aK').value), dt = today(), start = $('#aS').value || dt;
  let end = addM(start, aMonths);
  const viaSas = !$('#aSasW').hidden && $('#aSas').checked;
  if (viaSas) {
    busy(e.target, true); $('#aE').textContent = ''; $('#aC').innerHTML = 'جارٍ التفعيل في SAS…';
    touchedAt[x.id] = Date.now();
    const rs = await sasCall('activate', { username: x.username, price: amt, collected: true }, true);
    if (!rs) { busy(e.target, false); aCalc(); $('#aE').textContent = lastSasErr || 'تعذّر التفعيل في SAS'; return; }
    end = sasExp(rs) || end;
  }
  const rows = [{ subscriber_id: x.id, kind: 'act', amount: amt, months: aMonths, date: dt, note: (p ? p.name + ' · ' : '') + $('#aM [aria-pressed=true]').textContent + ' · حتى ' + fdate(end) }];
  if (paid > 0) rows.push({ subscriber_id: x.id, kind: 'pay', amount: paid, date: dt, note: 'مع التفعيل' });
  busy(e.target, true);
  const r1 = await sb.from('transactions').insert(rows).select();
  if (r1.error) { busy(e.target, false); return fail(r1.error); }
  TX.push(...r1.data);
  const r2 = await sb.from('subscribers').update({ expires: end, package_id: p ? p.id : x.package_id }).eq('id', x.id).select().single();
  busy(e.target, false);
  if (r2.error) { render(); return fail(r2.error); }
  touchedAt[x.id] = Date.now(); Object.assign(x, r2.data); render(); openSub(x.id); toast('تم التفعيل حتى ' + fdate(end));
});

// ---------- تسديد / دين ----------
function mCalc() { const x = sub(openId), a = K($('#mA').value) || 0, d = debt(x.id), nd = mMode === 'pay' ? d - a : d + a; $('#mC').innerHTML = `الدين الحالي ${esc(fmt(d))} ← بعد الحفظ <b>${nd < 0 ? 'له ' + esc(fmt(nd)) : esc(fmt(nd))}</b>`; }
function openMoney(mode) {
  mMode = mode; const x = sub(openId), d = debt(x.id);
  $('#mT').textContent = (mode === 'pay' ? 'تسديد — ' : 'إضافة دين — ') + x.name; $('#mE').textContent = '';
  $('#mA').value = mode === 'pay' && d > 0 ? k(d) : ''; $('#mD').value = today(); $('#mO').value = ''; $('#mO').placeholder = mode === 'pay' ? 'نقداً، تحويل…' : 'راوتر، كيبل، تمديد…';
  $('#mB').className = 'btn ' + (mode === 'pay' ? 'bg' : 'br'); $('#mB').textContent = mode === 'pay' ? 'حفظ التسديد' : 'حفظ الدين';
  mCalc(); show('#ms'); setTimeout(() => $('#mA').focus(), 60);
}
$('#mA').addEventListener('input', mCalc);
$('#mF').addEventListener('submit', async e => {
  e.preventDefault(); const a = K($('#mA').value); if (!(a > 0)) { $('#mE').textContent = 'اكتب مبلغاً أكبر من صفر.'; return; }
  busy(e.target, true);
  const r = await sb.from('transactions').insert({ subscriber_id: openId, kind: mMode, amount: a, date: $('#mD').value || today(), note: $('#mO').value.trim() }).select().single();
  busy(e.target, false);
  if (r.error) return fail(r.error);
  TX.push(r.data); render(); openSub(openId); toast(mMode === 'pay' ? 'تم حفظ التسديد' : 'تمت إضافة الدين');
});

// ---------- الإعدادات ----------
let cPk = [];
function drawPk() { $('#cK').innerHTML = cPk.map((p, i) => `<div class="pkr"><input data-pn="${i}" value="${esc(p.name)}" placeholder="Economy" aria-label="نوع الاشتراك"><div class="kin" dir="ltr"><input data-pp="${i}" value="${esc(p.price === '' ? '' : k(p.price))}" inputmode="decimal" aria-label="السعر بالألف" placeholder="35"><span>,000</span></div><button type="button" class="del" data-pdel="${i}" aria-label="حذف">×</button></div>`).join(''); }
function openCfg() { cPk = PK.map(p => ({ ...p })); drawPk(); $('#cD').value = CFG.soon_days; $('#cW').value = waTpl(); cwPrev(); $('#cE').textContent = ''; renderPlan(); show('#cs'); }
$('#cK').addEventListener('input', e => { const t = e.target; if (t.dataset.pn) cPk[t.dataset.pn].name = t.value; if (t.dataset.pp) cPk[t.dataset.pp].price = K(t.value) || 0; });
$('#cF').addEventListener('submit', async e => {
  e.preventDefault(); busy(e.target, true);
  const keep = cPk.filter(p => String(p.name).trim()).map((p, i) => ({ ...p, name: String(p.name).trim(), price: Number(p.price) || 0, sort: i + 1 }));
  const removed = PK.filter(p => !keep.some(x => x.id === p.id));
  const errs = [];
  for (const p of removed) { const r = await sb.from('packages').delete().eq('id', p.id); if (r.error) errs.push(r.error); }
  for (const p of keep) {
    const r = p.id ? await sb.from('packages').update({ name: p.name, price: p.price, sort: p.sort }).eq('id', p.id) : await sb.from('packages').insert({ name: p.name, price: p.price, sort: p.sort });
    if (r.error) errs.push(r.error);
  }
  const soon = Math.max(0, Math.min(30, parseInt($('#cD').value, 10) || 0));
  const tpl = $('#cW').value.trim() === DEF_TPL ? '' : $('#cW').value.trim();
  let r = await sb.from('agent_settings').update({ soon_days: soon, wa_tpl: tpl, updated_at: new Date().toISOString() }).eq('owner', ME.id);
  if (r.error && /wa_tpl/.test(r.error.message || '')) r = await sb.from('agent_settings').update({ soon_days: soon, updated_at: new Date().toISOString() }).eq('owner', ME.id);
  try { if (tpl) localStorage.setItem(TPLK(), tpl); else localStorage.removeItem(TPLK()); } catch (er) {}
  if (r.error) errs.push(r.error);
  busy(e.target, false);
  await loadData();
  if (errs.length) return fail(errs[0]);
  back(); toast('تم حفظ الإعدادات');
});
async function setCompany(co) {
  if (CFG.company === co) return; CFG.company = co; renderCo();
  const r = await sb.from('agent_settings').update({ company: co }).eq('owner', ME.id); if (r.error) fail(r.error);
}
function openLogin(co, edit) {
  curCo = co || curCo; const c = cred[ME.id + ':' + curCo] || {}, url = urlOf(curCo);
  $('#lT').textContent = CO[curCo];
  const logged = !!(c.u && c.p) && !edit;
  $('#lIn').hidden = !logged; $('#lF').hidden = logged;
  $('#lWho').textContent = c.u || ''; $('#lUrl').textContent = (c.name ? c.name + ' · ' : '') + (url || '');
  $('#lSync').hidden = curCo !== 'sas'; $('#lGo').hidden = curCo === 'sas' || !httpsOnly(url); $('#lGo').href = httpsOnly(url) || '#';
  $('#lNote').textContent = curCo === 'sas' ? (lastSync ? 'آخر مزامنة: ' + new Date(lastSync).toLocaleTimeString('ar-IQ-u-nu-latn', { hour: 'numeric', minute: '2-digit' }) : 'المشتركون يتزامنون تلقائياً كل ما تفتح التطبيق.') : 'الربط المباشر بـ' + CO[curCo] + ' غير متوفر حالياً؛ معلوماتك محفوظة هنا للنسخ، وافتح اللوحة من زر «فتح لوحة الشركة».';
  $('#lU').value = url || ''; $('#lU').placeholder = DEF_URL[curCo] || 'https://portal.example.com';
  pickName = c.name || ''; $('#lPick').hidden = curCo !== 'sas'; $('#lCo').textContent = c.name || (url ? 'مخصص' : 'اختار شركتك');
  $('#lN').value = c.u || ''; $('#lP').value = c.p || '';
  $('#lP').type = 'password'; $('#lS').textContent = 'إظهار'; $('#lE').textContent = ''; icoState(); show('#ls');
}
function saveCred() { try { localStorage.setItem(CKEY, JSON.stringify(cred)); return true; } catch (e) { return false; } }
$('#lF').addEventListener('submit', async e => {
  e.preventDefault(); const co = curCo, url = $('#lU').value.trim();
  if (url && !httpsOnly(url)) { $('#lE').textContent = 'الرابط يجب أن يبدأ بـ https:// أو http://'; return; }
  cred[ME.id + ':' + co] = { u: $('#lN').value.trim(), p: $('#lP').value, name: co === 'sas' ? pickName : '' }; if (co === 'watani') cred[ME.id + ':' + co].url = url || DEF_URL.watani;
  const ok = saveCred();
  const col = co === 'sas' ? 'sas_url' : 'earth_url';
  if (co !== 'watani' && CFG[col] !== url) { CFG[col] = url; const r = await sb.from('agent_settings').update({ [col]: url }).eq('owner', ME.id); if (r.error) fail(r.error); }
  closeAll(); renderCo(); toast(ok ? 'تم حفظ معلومات الدخول على هذا الجهاز' : 'تعذّر الحفظ على هذا الجهاز');
  if (co === 'sas' && url && cred[ME.id + ':sas'].p) syncSas(true);
});


// ---------- SAS Radius ----------
let X = { rows: [], page: 0, last: 1, search: '', busy: false };
let lastSasErr = '';
async function sasCall(action, params, quiet) {
  const c = cred[ME.id + ':sas'] || {};
  const { data, error } = await sb.functions.invoke('sas', { body: { url: CFG.sas_url, username: c.u, password: c.p, action, params: params || {} } });
  if (error) {
    let m = error.message;
    try { const j = await error.context.json(); if (j && j.error) m = j.error; } catch (e) {}
    if (/Failed to send/i.test(m)) m = 'انقطع الاتصال بدالة SAS قبل الرد (' + (error.name || '') + '). افتح Logs الدالة على Supabase.';
    lastSasErr = m; if (!quiet) toast(m); return null;
  }
  if (data && data.error) { lastSasErr = data.error; if (!quiet) toast(data.error); return null; }
  return data;
}
const sasName = r => ((r.firstname || '') + ' ' + (r.lastname || '')).trim() || r.name || r.username;
const sasProfile = r => (r.profile_details && r.profile_details.name) || r.profile_name || r.profile || '';
const sasExp = r => { const e = String(r.expiration || '').slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(e) ? e : null; };
const inBook = r => SUBS.some(s => s.username && r.username && s.username.toLowerCase() === String(r.username).toLowerCase());
function openSas() { X = { rows: [], page: 0, last: 1, search: '', busy: false }; $('#xq').value = ''; $('#xList').innerHTML = ''; show('#xs'); loadSas(1); }
async function loadSas(page) {
  if (X.busy) return; X.busy = true;
  $('#xsInfo').textContent = 'جارٍ الاتصال بـ SAS…'; $('#xMore').hidden = true;
  const r = await sasCall('users', { page, count: 50, search: X.search });
  X.busy = false;
  if (!r) { $('#xsInfo').textContent = 'تعذّر الجلب'; return; }
  X.rows = page === 1 ? r.rows : X.rows.concat(r.rows); X.page = r.page; X.last = r.last;
  $('#xsInfo').textContent = `${r.total} مشترك في SAS · معروض ${X.rows.length}`;
  $('#xMore').hidden = X.page >= X.last;
  renderSas();
}
function renderSas() {
  $('#xList').innerHTML = X.rows.length ? X.rows.map((r, i) => {
    const e = sasExp(r), st = e ? stat({ expires: e }) : { k: 'none', t: 'بدون تاريخ' }, have = inBook(r), p = sasProfile(r);
    return `<div class="row" style="cursor:default"><span class="av" style="background:hsl(${hue(sasName(r))} 55% 45%)">${esc([...sasName(r)][0] || '؟')}</span><span class="who"><b>${esc(sasName(r))}</b><small><span dir="ltr">${esc(r.username)}</span>${p ? ' · ' + esc(p) : ''}${e ? ' · ينتهي ' + esc(fdate(e)) : ''}</small></span><span class="end"><span class="pill p-${st.k}">${esc(st.t)}</span>${have ? '<span class="nod">بالدفتر ✓</span>' : `<button class="wb" style="color:var(--top);border-color:var(--line);min-height:30px;font-size:12.5px" data-imp="${i}">+ للدفتر</button>`}</span></div>`;
  }).join('') : '<div class="empty">لا يوجد مشتركون.</div>';
}
async function importSas(list) {
  list = list.filter(r => r.username && !inBook(r));
  if (!list.length) { toast('كلهم موجودين بالدفتر'); return; }
  const rows = list.map(r => { const p = sasProfile(r).toLowerCase(), pk = PK.find(x => x.name.toLowerCase() === p);
    return { name: sasName(r), username: String(r.username), phone: String(r.phone || r.mobile || ''), expires: sasExp(r), package_id: pk ? pk.id : null, note: 'من SAS' }; });
  const res = await sb.from('subscribers').insert(rows).select();
  if (res.error) return fail(res.error);
  SUBS.push(...res.data); render(); renderSas(); toast('تمت إضافة ' + res.data.length + ' مشترك للدفتر');
}
let xqT; $('#xq').addEventListener('input', e => { clearTimeout(xqT); xqT = setTimeout(() => { X.search = e.target.value.trim(); loadSas(1); }, 600); });


let syncing = false, lastSync = 0;
const touchedAt = {}; // آخر تعديل محلي لكل مشترك، حتى لا تكتب المزامنة فوقه
function setSync(t, hideAfter) { const el = $('#sync'); el.textContent = t; el.hidden = !t; clearTimeout(setSync.t); if (hideAfter) setSync.t = setTimeout(() => el.hidden = true, hideAfter); }
function sasRow(r) { const p = sasProfile(r).toLowerCase(), pk = PK.find(x => x.name.toLowerCase() === p);
  return { name: sasName(r), username: String(r.username), phone: String(r.phone || r.mobile || ''), expires: sasExp(r), package_id: pk ? pk.id : null, note: 'من SAS' }; }
async function syncSas(manual) {
  const c = cred[ME.id + ':sas'] || {};
  if (!c.u || !c.p || !httpsOnly(CFG.sas_url) || syncing) return;
  syncing = true; const t0 = Date.now(); setSync('جارٍ مزامنة مشتركين SAS…');
  try {
    let all = [], page = 1, last = 1;
    do {
      const r = await sasCall('users', { page, count: 100 }, true);
      if (!r) { setSync('تعذّرت مزامنة SAS: ' + lastSasErr, manual ? 0 : 8000); if (manual) toast(lastSasErr); return; }
      all = all.concat(r.rows); last = r.last || 1; page++;
    } while (page <= last && page <= 60);
    const byU = new Map();
    for (const s of SUBS) { const k = (s.username || '').toLowerCase(); if (k && !byU.has(k)) byU.set(k, s); }
    const ins = [], upd = [], seen = new Set();
    for (const r of all) {
      if (!r.username) continue;
      const key = String(r.username).toLowerCase();
      if (seen.has(key)) continue; seen.add(key);
      const ex = byU.get(String(r.username).toLowerCase()), e = sasExp(r);
      if (!ex) ins.push(sasRow(r));
      else if (e && ex.expires !== e && !((touchedAt[ex.id] || 0) > t0)) upd.push([ex.id, { expires: e }]);
    }
    for (let i = 0; i < ins.length; i += 200) {
      const res = await sb.from('subscribers').insert(ins.slice(i, i + 200)).select();
      if (res.error) { fail(res.error); break; }
      SUBS.push(...res.data);
    }
    for (let i = 0; i < upd.length; i += 10) {
      await Promise.all(upd.slice(i, i + 10).map(async ([id, v]) => {
        const res = await sb.from('subscribers').update(v).eq('id', id).select().single();
        if (!res.error) Object.assign(sub(id), res.data);
      }));
    }
    lastSync = Date.now(); render();
    setSync(`SAS: ${all.length} مشترك · ${ins.length} جديد · ${upd.length} تاريخ محدّث`, 6000);
    if (manual) toast('تمت المزامنة ✓');
  } finally { syncing = false; }
}

// ---------- حذف مع تراجع ----------
async function delTx(id) {
  const old = TX.find(x => x.id === id); if (!old) return;
  const r = await sb.from('transactions').delete().eq('id', id); if (r.error) return fail(r.error);
  TX = TX.filter(x => x.id !== id); render();
  toast('حُذفت الحركة', async () => { const r2 = await sb.from('transactions').insert(old).select().single(); if (r2.error) return fail(r2.error); TX.push(r2.data); render(); });
}
async function delSub(id) {
  const x = sub(id), txs = TX.filter(t => t.subscriber_id === id);
  const r = await sb.from('subscribers').delete().eq('id', id); if (r.error) return fail(r.error);
  SUBS = SUBS.filter(s => s.id !== id); TX = TX.filter(t => t.subscriber_id !== id); closeAll(); render();
  toast('حُذف ' + x.name, async () => {
    const r1 = await sb.from('subscribers').insert(x).select().single(); if (r1.error) return fail(r1.error); SUBS.push(r1.data);
    if (txs.length) { const r2 = await sb.from('transactions').insert(txs).select(); if (r2.error) return fail(r2.error); TX.push(...r2.data); }
    render();
  });
}


// ---------- القائمة الجانبية ----------
const DEV_WA = () => 'https://wa.me/' + encodeURIComponent(C.DEV_WHATSAPP || '9647816114427') + '?text=' + encodeURIComponent('مرحباً، أريد التواصل بخصوص تطبيق ديون مشتركي الإنترنت. حسابي: ' + (ME ? ME.email : ''));
function openDrawer() {
  const h = new Date().getHours(); $('#dGreet').textContent = h < 12 ? 'صباح الخير' : 'مساء الخير';
  $('#dMe').textContent = ME.email; $('#dN').textContent = SUBS.length;
  let tot = 0; for (const x of SUBS) { const d = debt(x.id); if (d > 0) tot += d; } $('#dT').textContent = fmt(tot);
  renderPlan(); const a = access(PROFILE), pl = $('#dPlan');
  pl.hidden = a.kind === 'admin'; $('#dPlanT').textContent = $('#plan').textContent; pl.href = DEV_WA();
  pl.classList.toggle('warn', a.days <= 2);
  $('#nDev').href = DEV_WA();
  const on = co => { const c = cred[ME.id + ':' + co] || {}; return c.u && c.p ? 'متصل باسم ' + c.u : 'غير مربوط'; };
  $('#nSasS').textContent = on('sas'); $('#nEarthS').textContent = on('earth'); $('#nWatS').textContent = on('watani');
  show('#drw');
}
function openAcc() { renderPlan(); $('#accE').textContent = ME.email; $('#accP').textContent = $('#plan').textContent || '—'; $('#pwN').value = ''; $('#pwE').textContent = ''; show('#acc'); }
$('#pwF').addEventListener('submit', async e => {
  e.preventDefault(); busy(e.target, true);
  const r = await sb.auth.updateUser({ password: $('#pwN').value }); busy(e.target, false);
  if (r.error) { $('#pwE').textContent = authMsg(r.error.message); return; }
  closeAll(); toast('تم تغيير كلمة السر');
});

// ---------- الأشهر ----------
const ym = d => d.slice(0, 7);
const curYM = () => today().slice(0, 7);
const shiftYM = (m, n) => { const [y, mo] = m.split('-').map(Number); const d = new Date(y, mo - 1 + n, 1); return d.getFullYear() + '-' + pad(d.getMonth() + 1); };
const fYM = m => pd(m + '-01').toLocaleDateString('ar-IQ-u-nu-latn', { month: 'long', year: 'numeric' });

// ---------- المصروفات ----------
let expErr = '';
async function loadExp() {
  let r; try { r = await sb.from('expenses').select('*').order('date'); } catch (e) { r = { error: e }; }
  if (r.error) { EXP = null; expErr = /expenses|relation|schema cache|PGRST205|42P01/i.test(r.error.message) ? 'جدول المصروفات غير موجود بعد. شغّل ملف expenses.sql بـ Supabase.' : r.error.message; return; }
  EXP = r.data; expErr = '';
}
let eMonth = curYM();
function openExp() { eMonth = curYM(); $('#eA').value = ''; $('#eD').value = today(); $('#eN').value = ''; $('#eE').textContent = expErr; drawExp(); show('#exs'); }
function drawExp() {
  $('#eM').textContent = fYM(eMonth); $('#eNext').disabled = eMonth >= curYM();
  const rows = (EXP || []).filter(x => ym(x.date) === eMonth).sort((a, b) => b.date.localeCompare(a.date));
  const tot = rows.reduce((s, x) => s + x.amount, 0);
  $('#eList').innerHTML = `<div class="calc">مجموع مصروفات الشهر: <b style="color:var(--r)">${esc(fmt(tot))}</b></div>` + (rows.length ? rows.map(x => `<div class="tx"><div>${esc(x.note || 'مصروف')}<small>${esc(fdate(x.date))}</small></div><b class="k-debt">${esc(fmt(x.amount))}</b><button class="del" data-edel="${esc(x.id)}" aria-label="حذف المصروف">×</button></div>`).join('') : '<p class="nod">لا توجد مصروفات بهذا الشهر.</p>');
}
$('#eF').addEventListener('submit', async e => {
  e.preventDefault(); const a = K($('#eA').value);
  if (!(a > 0)) { $('#eE').textContent = 'اكتب المبلغ بالألف، مثلاً 50.'; return; }
  busy(e.target, true);
  const r = await sb.from('expenses').insert({ amount: a, date: $('#eD').value || today(), note: $('#eN').value.trim() }).select().single();
  busy(e.target, false);
  if (r.error) { if (!EXP) { $('#eE').textContent = expErr || r.error.message; return; } return fail(r.error); }
  (EXP = EXP || []).push(r.data); eMonth = ym(r.data.date); $('#eA').value = ''; $('#eN').value = ''; $('#eE').textContent = ''; drawExp(); toast('أُضيف المصروف');
});
async function delExp(id) {
  const x = (EXP || []).find(e => e.id === id); if (!x) return;
  const r = await sb.from('expenses').delete().eq('id', id); if (r.error) return fail(r.error);
  EXP = EXP.filter(e => e.id !== id); drawExp();
  toast('حُذف المصروف', async () => { const { id: _, ...rest } = x; const r2 = await sb.from('expenses').insert(rest).select().single(); if (!r2.error) { EXP.push(r2.data); drawExp(); } });
}

// ---------- سجل العمليات والأرباح ----------
let rMonth = curYM();
function openRep() { rMonth = curYM(); drawRep(); show('#rep'); }
function drawRep() {
  $('#rM').textContent = fYM(rMonth); $('#rNext').disabled = rMonth >= curYM();
  const tx = TX.filter(t => ym(t.date) === rMonth);
  let nAct = 0, sAct = 0, sPay = 0, sDebt = 0;
  for (const t of tx) { if (t.kind === 'act') { nAct++; sAct += t.amount; } else if (t.kind === 'pay') sPay += t.amount; else sDebt += t.amount; }
  const sExp = (EXP || []).filter(x => ym(x.date) === rMonth).reduce((s, x) => s + x.amount, 0);
  const net = sPay - sExp;
  $('#rSum').innerHTML = `
   <div class="rc c-b"><small>تفعيلات (${nAct})</small><b>${esc(fmt(sAct))}</b></div>
   <div class="rc c-r"><small>ديون إضافية</small><b>${esc(fmt(sDebt))}</b></div>
   <div class="rc c-g"><small>المستلم</small><b>${esc(fmt(sPay))}</b></div>
   <div class="rc c-a"><small>المصروفات</small><b>${EXP ? esc(fmt(sExp)) : '—'}</b></div>
   <div class="rc rnet ${net < 0 ? 'neg' : ''}"><small>صافي الشهر (المستلم − المصروفات)</small><b>${net < 0 ? '−' : ''}${esc(fmt(net))}</b></div>`;
  const rows = tx.slice().sort((a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at));
  $('#rList').innerHTML = rows.length ? rows.slice(0, 300).map(t => { const x = sub(t.subscriber_id); return `<button class="tx txb" data-sid="${esc(t.subscriber_id)}"><div><span class="k-${t.kind}">${kName[t.kind]}</span> · ${esc(x ? x.name : 'مشترك محذوف')}<small>${esc(fdate(t.date))}${t.note ? ' · ' + esc(t.note) : ''}</small></div><b class="k-${t.kind}">${t.kind === 'pay' ? '−' : '+'} ${esc(fmt(t.amount))}</b><span></span></button>`; }).join('') + (rows.length > 300 ? `<p class="nod">يُعرض أول 300 من ${rows.length}.</p>` : '') : '<p class="nod">لا توجد عمليات بهذا الشهر.</p>';
}

// ---------- التصدير ----------
function csv(name, head, rows) {
  const q = v => { const t = String(v ?? ''); return /[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
  const body = '\ufeff' + [head, ...rows].map(r => r.map(q).join(',')).join('\r\n');
  const file = new File([body], name, { type: 'text/csv;charset=utf-8' });
  if (navigator.canShare && navigator.canShare({ files: [file] }) && /Android|iPhone|iPad/i.test(navigator.userAgent)) { navigator.share({ files: [file], title: name }).catch(() => {}); return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  toast('تم تنزيل ' + name);
}
const stamp = () => today();
function expSubs() {
  csv('المشتركين-' + stamp() + '.csv', ['الاسم', 'اسم المستخدم', 'الهاتف', 'الباقة', 'تاريخ الانتهاء', 'الحالة', 'الدين (د.ع)', 'ملاحظة'],
    SUBS.map(x => { const p = pkg(x.package_id); return [x.name, x.username, x.phone, p ? p.name : '', x.expires || '', stat(x).t, debt(x.id), x.note]; }));
}
function expTx() {
  csv('العمليات-' + stamp() + '.csv', ['التاريخ', 'المشترك', 'النوع', 'المبلغ (د.ع)', 'ملاحظة'],
    TX.slice().sort((a, b) => b.date.localeCompare(a.date)).map(t => { const x = sub(t.subscriber_id); return [t.date, x ? x.name : '', kName[t.kind], t.amount, t.note]; }));
}
function expExp() {
  if (!EXP) { toast(expErr || 'المصروفات غير متاحة'); return; }
  csv('المصروفات-' + stamp() + '.csv', ['التاريخ', 'المبلغ (د.ع)', 'ملاحظة'], EXP.slice().sort((a, b) => b.date.localeCompare(a.date)).map(x => [x.date, x.amount, x.note]));
}


// ---------- قائمة شركات SAS ----------
const SAS_LIST = [
  ['SAS RAM', 'ak.ram-r.com'], ['إيرثلنك', 'admin.earthlink.iq'], ['أول تيليكوم', 'sas.otto-isp.com'],
  ['الجزيرة وايرلس', 'sas.jt.iq'], ['الجزيرة', 'ftth.jt.iq'], ['دش نتورك', 'reseller.dishtele.com'],
  ['فايبر لنك', 'fiber.iq'], ['كيكا نت', 'reseller.giganet.iq'], ['هالة سات', 'admin.halasat-ftth.iq'],
  ['هرينز', 'sas.hrins.net'], ['IQ', '185.220.115.90'], ['المدار جديد', 'manager.almadarisp.iq'],
  ['الشمس', 'reseller.shams-tele.com'], ['سكاي لاين', 'admin.skylineiq.com'],
  ['سوبر سيل 1', 'itpc.scn-wifi.com'], ['سوبر سيل 2', 'itpc2.scn-wifi.com'], ['سوبر سيل 3', 'itpc3.scn-wifi.com'], ['سوبر سيل', '82.129.22.22'],
  ['تجريبي (SAS demo)', 'demo4.sasradius.com'], ['سوبر نت', 'reseller-supernet.net'], ['TecnOLink', 'tecn0link.net'],
  ['سوبر راديوس', '45.11.228.146'], ['تلينور', 'sas.telenor-iq.site'], ['Uniquefi', 'admin.uniquefi.net'],
  ['Spicy WiFi', 'admin.spicywifi.com'], ['أوروك باند', 'reseller.uruktele.com'], ['AMS', '194.147.58.210'],
  ['عراق سيل', 'sas.iraqcell.iq'], ['نور البداية', 'sas.nbtel.iq'], ['نور البداية سيرفر 1', 's1.nbtel.iq'],
  ['نور البداية سيرفر 2', 's2.nbtel.iq'], ['نور البداية سيرفر 3', 's3.nbtel.iq'], ['نور البداية سيرفر 6', 'srs878.nbtel.iq'],
  ['أوبتمم', '212.23.217.20'], ['أوربت جديد', 'sas4.orbit-isp.com'], ['أوربت نتورك', 'sas.orbit-isp.com'],
  ['كويك نت 1', 'sas-serv1.quicknet-iq.com'], ['كويك نت 2', 'sas-serv2.quicknet-iq.com'], ['كويك نت', '188.72.41.250'],
  ['كويك نت 3', '188.72.46.242'], ['أوتو الحياة', '176.241.84.234']
];
const isIP = h => /^\d+\.\d+\.\d+\.\d+$/.test(h);
const sasUrl = h => (isIP(h) ? 'http://' : 'https://') + h;
const PCOL = ['#0a5cff', '#1fa75b', '#e5484d', '#8e44ad', '#f39c12', '#16a085', '#d35400', '#2c3e50'];
function openPick() { $('#spq').value = ''; drawPick(); show('#sp'); }
function drawPick() {
  const q = $('#spq').value.trim().toLowerCase();
  const rows = SAS_LIST.filter(([n, h]) => !q || n.toLowerCase().includes(q) || h.includes(q));
  $('#spList').innerHTML = rows.map(([n, h]) => `<button class="spr" data-pick="${esc(h)}" data-pn="${esc(n)}"><span class="spa" style="background:${PCOL[hue(n) % PCOL.length]}">${esc([...n][0])}</span><span class="spt"><b>${esc(n)}</b><small dir="ltr">${esc(h)}</small></span><span class="spp">+</span></button>`).join('')
    + `<button class="spr" data-pick=""><span class="spa" style="background:#5b6270">✎</span><span class="spt"><b>مخصص</b><small>اكتب رابط لوحتك بنفسك</small></span><span class="spp">+</span></button>`;
}
$('#spq').addEventListener('input', drawPick);
document.addEventListener('click', e => {
  const t = e.target.closest('[data-pick]'); if (!t) return;
  const h = t.dataset.pick; $('#lU').value = h ? sasUrl(h) : ''; $('#lCo').textContent = h ? t.dataset.pn : 'مخصص';
  pickName = h ? t.dataset.pn : '';
  history.back(); setTimeout(() => (h ? $('#lN') : $('#lU')).focus(), 250);
});
let pickName = '';

// ---------- معاينة رسالة واتساب ----------
function cwPrev() {
  const x = SUBS.find(s => debt(s.id) > 0 && s.expires) || SUBS[0] || { id: '-', name: 'أحمد علي', expires: today(), package_id: PK[0] && PK[0].id };
  const keep = CFG.wa_tpl; CFG.wa_tpl = $('#cW').value.trim() || DEF_TPL;
  const m = msgFor(x); CFG.wa_tpl = keep; $('#cWp').textContent = m;
}
$('#cW').addEventListener('input', cwPrev);
document.addEventListener('click', e => {
  const t = e.target.closest('button'); if (!t) return;
  if (t.dataset.var) { const ta = $('#cW'), i = ta.selectionStart ?? ta.value.length; ta.value = ta.value.slice(0, i) + t.dataset.var + ta.value.slice(ta.selectionEnd ?? i); ta.focus(); cwPrev(); }
  if (t.id === 'cWr') { $('#cW').value = DEF_TPL; cwPrev(); }
});

// ---------- صورة دائرة الشركة ----------
const ICOK = co => 'isp-ico-' + (ME && ME.id) + '-' + co;
function icoOf(co) { try { return localStorage.getItem(ICOK(co)) || ''; } catch (e) { return ''; } }
$('#lIco').addEventListener('change', e => {
  const f = e.target.files[0]; if (!f) return;
  const img = new Image(); img.onload = () => {
    const c = document.createElement('canvas'); c.width = c.height = 96; const g = c.getContext('2d');
    const sc = Math.max(96 / img.width, 96 / img.height), w = img.width * sc, h = img.height * sc;
    g.fillStyle = '#fff'; g.fillRect(0, 0, 96, 96); g.drawImage(img, (96 - w) / 2, (96 - h) / 2, w, h);
    try { localStorage.setItem(ICOK(curCo), c.toDataURL('image/png')); } catch (er) { toast('تعذّر حفظ الصورة'); }
    URL.revokeObjectURL(img.src); renderCo(); icoState(); toast('تم تغيير صورة الدائرة');
  };
  img.src = URL.createObjectURL(f); e.target.value = '';
});
function icoState() { $('#lIcoD').hidden = !icoOf(curCo); }

// ---------- الاستيراد من إكسل ----------
let IMP = null;
const IFIELDS = [
  ['name', 'الاسم', true, /^(الاسم|اسم المشترك|اسم الزبون|الاسم الكامل|full ?name|name|customer|subscriber|الزبون|المشترك)$|اسم.*(المشترك|الزبون|كامل)|full.?name|customer.?name/i],
  ['username', 'اسم المستخدم', false, /user.?name|login|اسم المستخدم|اليوزر|يوزر|الحساب|account|^user$|^id$/i],
  ['phone', 'الهاتف', false, /phone|mobile|tel|هاتف|موبايل|جوال|رقم/i],
  ['expires', 'تاريخ الانتهاء', false, /expir|end|انتهاء|ينتهي|نهاية|valid/i],
  ['pkg', 'الباقة', false, /profile|package|plan|service|bundle|باقة|الباقه|الخدمة|نوع الاشتراك|اشتراك/i],
  ['debt', 'الدين', false, /debt|balance|due|دين|الدين|المتبقي|ذمة|رصيد/i]
];
function loadXLSX() {
  if (window.XLSX) return Promise.resolve();
  return new Promise((ok, no) => { const sc = document.createElement('script'); sc.src = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js'; sc.onload = ok; sc.onerror = () => no(new Error('تعذّر تحميل قارئ الإكسل، تأكد من الإنترنت.')); document.head.appendChild(sc); });
}
function openImp() { IMP = null; $('#iF').value = ''; $('#iBody').hidden = true; $('#iE').textContent = ''; show('#imp'); loadXLSX().catch(() => {}); }
function toISO(v) {
  if (v == null || v === '') return '';
  if (v instanceof Date && !isNaN(v)) return iso(v);
  if (typeof v === 'number' && v > 20000 && v < 80000) { const d = new Date(Math.round((v - 25569) * 864e5)); return iso(new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); }
  const t = String(v).trim().replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
  let m = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/); if (m) return m[1] + '-' + pad(+m[2]) + '-' + pad(+m[3]);
  m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/); if (m) return m[3] + '-' + pad(+m[2]) + '-' + pad(+m[1]);
  const d = new Date(t); return isNaN(d) ? '' : iso(d);
}
function toAmt(v) { const n = typeof v === 'number' ? v : num(String(v || '').replace(/[^\d.,٠-٩٫-]/g, '')); if (!(n > 0)) return 0; return Math.round(n < 1000 ? n * 1000 : n); }
$('#iF').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f) return; $('#iE').textContent = '';
  try {
    await loadXLSX();
    const wb = XLSX.read(await f.arrayBuffer(), { type: 'array', cellDates: true });
    const ws = wb.Sheets[wb.SheetNames[0]];
    const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' }).filter(r => r.some(c => String(c).trim() !== ''));
    if (aoa.length < 2) throw new Error('الملف فارغ أو ما بيه غير سطر العناوين.');
    const head = aoa[0].map(h => String(h).trim()), rows = aoa.slice(1);
    const map = {}, used = new Set();
    for (const [k, , , re] of IFIELDS) { const i = head.findIndex((h, j) => !used.has(j) && re.test(h)); map[k] = i; if (i >= 0) used.add(i); }
    IMP = { head, rows, map, name: f.name };
    $('#iFile').innerHTML = `الملف: <b>${esc(f.name)}</b> · ${rows.length} سطر`;
    $('#iMap').innerHTML = IFIELDS.map(([k, label, req]) => `<label>${esc(label)}${req ? ' *' : ''}<select data-im="${k}"><option value="-1">— بدون —</option>${head.map((h, i) => `<option value="${i}"${map[k] === i ? ' selected' : ''}>${esc(h || 'عمود ' + (i + 1))}</option>`).join('')}</select></label>`).join('');
    $('#iBody').hidden = false; impSum();
  } catch (er) { $('#iE').textContent = er.message; $('#iBody').hidden = true; }
});
$('#iMap').addEventListener('change', e => { const k = e.target.dataset.im; if (k) { IMP.map[k] = +e.target.value; impSum(); } });
$('#iUpd').addEventListener('change', () => impSum());
function impPlan() {
  const m = IMP.map, g = (r, k) => m[k] >= 0 ? r[m[k]] : '';
  const byU = new Map(), byN = new Map();
  for (const x of SUBS) { if (x.username) byU.set(x.username.toLowerCase(), x); byN.set(x.name.trim(), x); }
  const seen = new Set(), add = [], upd = [];
  let skip = 0;
  for (const r of IMP.rows) {
    const name = String(g(r, 'name') || '').trim(), user = String(g(r, 'username') || '').trim();
    if (!name && !user) { skip++; continue; }
    const key = user ? 'u:' + user.toLowerCase() : 'n:' + name; if (seen.has(key)) { skip++; continue; } seen.add(key);
    const exp = toISO(g(r, 'expires')), pn = String(g(r, 'pkg') || '').trim().toLowerCase();
    const p = pn ? PK.find(x => x.name.toLowerCase() === pn) || PK.find(x => pn.includes(x.name.toLowerCase())) : null;
    const ex = user ? byU.get(user.toLowerCase()) : byN.get(name);
    if (ex) { if ($('#iUpd').checked && exp && exp !== ex.expires) upd.push({ x: ex, exp }); continue; }
    add.push({ v: { name: name || user, username: user, phone: String(g(r, 'phone') || '').trim(), expires: exp || null, package_id: p ? p.id : null, note: 'مستورد من ' + IMP.name }, debt: toAmt(g(r, 'debt')) });
  }
  return { add, upd, skip };
}
function impSum() {
  if (IMP.map.name < 0 && IMP.map.username < 0) { $('#iSum').innerHTML = 'اختار عمود الاسم أو اسم المستخدم.'; return; }
  const { add, upd, skip } = impPlan(), nd = add.filter(a => a.debt > 0).length;
  $('#iSum').innerHTML = `جديد: <b>${add.length}</b>${nd ? ` (منهم ${nd} عليهم دين)` : ''} · تحديث تاريخ: <b>${upd.length}</b>${skip ? ` · متجاهل: ${skip}` : ''}${IMP.map.debt >= 0 ? '<br><small>مبالغ الدين الأقل من 1000 تُحسب بالألف (20 = 20,000).</small>' : ''}`;
  $('#iGo').textContent = add.length || upd.length ? 'استيراد' : 'ماكو شي جديد';
}
async function runImp(btn) {
  if (!IMP || (IMP.map.name < 0 && IMP.map.username < 0)) { $('#iE').textContent = 'اختار عمود الاسم.'; return; }
  const { add, upd } = impPlan(); if (!add.length && !upd.length) { closeAll(); return; }
  btn.disabled = true; $('#iE').textContent = '';
  let nAdd = 0, nUpd = 0;
  try {
    for (let i = 0; i < add.length; i += 200) {
      const part = add.slice(i, i + 200); btn.textContent = `جارٍ الاستيراد… ${i}/${add.length}`;
      const r = await sb.from('subscribers').insert(part.map(a => a.v)).select();
      if (r.error) throw r.error;
      SUBS.push(...r.data); nAdd += r.data.length;
      const dts = r.data.map((x, j) => part[j].debt > 0 ? { subscriber_id: x.id, kind: 'debt', amount: part[j].debt, date: today(), note: 'دين سابق (استيراد)' } : null).filter(Boolean);
      if (dts.length) { const r2 = await sb.from('transactions').insert(dts).select(); if (r2.error) throw r2.error; TX.push(...r2.data); }
    }
    for (const u of upd) { btn.textContent = `تحديث التواريخ… ${nUpd}/${upd.length}`; const r = await sb.from('subscribers').update({ expires: u.exp }).eq('id', u.x.id); if (r.error) throw r.error; u.x.expires = u.exp; nUpd++; }
    render(); closeAll(); toast(`تم: ${nAdd} مشترك جديد${nUpd ? ' · ' + nUpd + ' تاريخ محدّث' : ''}`);
  } catch (er) { render(); $('#iE').textContent = 'توقف الاستيراد بعد ' + nAdd + ' مشترك: ' + (er.message || er); }
  btn.disabled = false; btn.textContent = 'استيراد';
}

// ---------- تذكير جماعي ----------
let gGroup = 'exp';
const SENTK = () => 'isp-sent-' + (ME && ME.id) + '-' + today();
let sent = {};
function openGw() { try { sent = JSON.parse(sessionStorage.getItem(SENTK()) || '{}'); } catch (e) { sent = {}; } drawGw(); show('#gw'); }
function drawGw() {
  $$('#gw [data-g]').forEach(b => b.setAttribute('aria-pressed', b.dataset.g === gGroup));
  const all = SUBS.filter(x => gGroup === 'debt' ? debt(x.id) > 0 : stat(x).k === gGroup);
  const withP = all.filter(x => waNum(x.phone)), noP = all.length - withP.length;
  const done = withP.filter(x => sent[x.id]).length;
  $('#gwInfo').textContent = withP.length ? `أُرسل ${done} من ${withP.length}. اضغط «إرسال» لكل مشترك، ينفتح واتساب برسالة جاهزة، ارسلها وارجع للتطبيق.` + (noP ? ` (${noP} بدون رقم هاتف)` : '') : (all.length ? `كل المشتركين بهذه المجموعة (${all.length}) بدون رقم هاتف.` : 'لا يوجد مشتركون بهذه المجموعة.');
  $('#gwList').innerHTML = withP.map(x => { const d = debt(x.id); return `<div class="gwr${sent[x.id] ? ' done' : ''}"><div><b>${esc(x.name)}</b><small>${esc(shortSt(x))}${d > 0 ? ' · عليه ' + esc(fmt(d)) : ''}</small></div><a class="btn ${sent[x.id] ? 'bo' : 'bg'}" data-gws="${esc(x.id)}" href="https://wa.me/${waNum(x.phone)}?text=${encodeURIComponent(msgFor(x))}" target="_blank" rel="noopener">${sent[x.id] ? 'أُرسل ✓' : 'إرسال'}</a></div>`; }).join('');
}

document.addEventListener('click', e => {
  const a = e.target.closest('[data-gws]');
  if (a) { sent[a.dataset.gws] = 1; try { sessionStorage.setItem(SENTK(), JSON.stringify(sent)); } catch (er) {} setTimeout(drawGw, 300); return; }
  const t = e.target.closest('button'); if (!t) return;
  if (t.dataset.g) { gGroup = t.dataset.g; drawGw(); return; }
  if (t.dataset.edel) { delExp(t.dataset.edel); return; }
  switch (t.id) {
    case 'nAcc': openAcc(); return;
    case 'nSas': openLogin('sas'); return;
    case 'nEarth': openLogin('earth'); return;
    case 'nWat': openLogin('watani'); return;
    case 'nCfg': openCfg(); return;
    case 'nRep': openRep(); return;
    case 'nExp': openExp(); return;
    case 'nXls': show('#xls'); return;
    case 'nGw': openGw(); return;
    case 'nImp': openImp(); return;
    case 'lPick': openPick(); return;
    case 'lIcoD': try { localStorage.removeItem(ICOK(curCo)); } catch (er) {} renderCo(); icoState(); toast('رجعت الدائرة للحرف'); return;
    case 'iGo': runImp(t); return;
    case 'nOut': logout(); return;
    case 'xSubs': expSubs(); return;
    case 'xTx': expTx(); return;
    case 'xExp': expExp(); return;
    case 'rPrev': rMonth = shiftYM(rMonth, -1); drawRep(); return;
    case 'rNext': rMonth = shiftYM(rMonth, 1); drawRep(); return;
    case 'ePrev': eMonth = shiftYM(eMonth, -1); drawExp(); return;
    case 'eNext': eMonth = shiftYM(eMonth, 1); drawExp(); return;
  }
});

// ---------- رسائل ----------
function toast(t, u) { undo = u || null; $('#tstT').textContent = t; $('#tstU').hidden = !u; $('#tst').hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { $('#tst').hidden = true; undo = null; }, 5000); }
const copy = (t, ok) => navigator.clipboard.writeText(t).then(() => toast(ok), () => toast('تعذّر النسخ'));

// ---------- النقرات ----------
document.addEventListener('click', e => {
  const t = e.target.closest('button'); if (!t) return;
  if (t.dataset.tab) { setTab(t.dataset.tab); return; }
  if (t.matches('[data-close]')) { if (stack.length > 1) history.back(); else closeAll(); return; }
  if (t.dataset.login) { openLogin(t.dataset.login); return; }
  if (t.dataset.f) { filter = filter === t.dataset.f && t.dataset.f !== 'all' ? 'all' : t.dataset.f; renderList(); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  if (t.dataset.sid) { openSub(t.dataset.sid); return; }
  if (t.dataset.do) { ({ act: openAct, pay: () => openMoney('pay'), debt: () => openMoney('debt') })[t.dataset.do](); return; }
  if (t.dataset.m) { aMonths = +t.dataset.m; $$('#aM [data-m]').forEach(b => b.setAttribute('aria-pressed', b === t)); aPrice(); return; }
  if (t.dataset.del) { delTx(t.dataset.del); return; }
  if (t.dataset.imp) { importSas([X.rows[+t.dataset.imp]]); return; }
  if (t.dataset.pdel) { cPk.splice(+t.dataset.pdel, 1); drawPk(); return; }
  if (t.hasAttribute('data-edit')) { openSubForm(openId); return; }
  const c = CFG && cred[ME.id + ':' + curCo] || {};
  switch (t.id) {
    case 'aPartB': $('#aPart').hidden = !$('#aPart').hidden; if (!$('#aPart').hidden) $('#aP').focus(); aCalc(); return;
    case 'addS': openId = null; openSubForm(null); return;
    case 'menuB': openDrawer(); return;
    case 'cKA': cPk.push({ id: '', name: '', price: '' }); drawPk(); $('#cK').lastElementChild.querySelector('input').focus(); return;
    case 'cpU': copy(sub(openId).username, 'نُسخ اسم المستخدم'); return;
    case 'cpM': copy(msgFor(sub(openId)), 'نُسخت رسالة التذكير'); return;
    case 'edL': openLogin(curCo); return;
    case 'lEdit': openLogin(curCo, true); return;
    case 'lSync': closeAll(); syncSas(true); return;
    case 'lOut': delete cred[ME.id + ':' + curCo]; saveCred(); closeAll(); renderCo(); toast('تم تسجيل الخروج من ' + CO[curCo]); return;
    case 'xOpen': openSas(); return;
    case 'xMore': loadSas(X.page + 1); return;
    case 'xAll': importSas(X.rows); return;
    case 'cpLU': copy(c.u || '', 'نُسخ اسم الدخول'); return;
    case 'cpLP': copy(c.p || '', 'نُسخت كلمة السر'); return;
    case 'lS': { const p = $('#lP'); p.type = p.type === 'password' ? 'text' : 'password'; t.textContent = p.type === 'password' ? 'إظهار' : 'إخفاء'; return; }
    case 'lD': delete cred[ME.id + ':' + curCo]; saveCred(); closeAll(); renderCo(); toast('مُسحت معلومات الدخول'); return;
    case 'cOut': case 'lkO': logout(); return;
    case 'lkR': loadProfile(); return;
    case 'tstU': { const u = undo; undo = null; $('#tst').hidden = true; if (u) u(); return; }
    case 'dp': if (!t.classList.contains('armed')) { t.classList.add('armed'); t.textContent = 'اضغط مرة ثانية للتأكيد'; return; } delSub(openId); return;
  }
});
$$('.sheet').forEach(s => s.addEventListener('click', e => { if (e.target === s) closeAll(); }));
document.addEventListener('keydown', e => { if (e.key === 'Escape' && stack.length) history.back(); });
$('#q').addEventListener('input', e => { q = e.target.value.trim(); renderList(); });
// عند الرجوع للتطبيق بعد دقيقة: نحدّث البيانات ونعيد فحص الاشتراك
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && ME && Date.now() - lastLoad > 60000 && $('#ss').hidden && $('#as').hidden && $('#ms').hidden && $('#cs').hidden && $('#xs').hidden && $('#ls').hidden) loadProfile(); });

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
boot().catch(err => { toast('تعذّر الاتصال: ' + err.message); screen('auth'); });
})();
