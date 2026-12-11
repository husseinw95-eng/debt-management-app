// لوحة المطوّر: عرض الوكلاء وتفعيلهم
(() => {
'use strict';
const C = window.APP_CONFIG;
const sb = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY);
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fdt = t => new Date(t).toLocaleDateString('ar-IQ-u-nu-latn', { day: 'numeric', month: 'long', year: 'numeric' });
let A = [], q = '', f = 'all', armed = null;

function toast(t) { $('#tstT').textContent = t; $('#tst').hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => $('#tst').hidden = true, 4000); }
function st(a) {
  const now = Date.now(), pu = a.paid_until ? new Date(a.paid_until).getTime() : 0, tr = new Date(a.trial_ends).getTime();
  if (a.is_admin) return { k: 'admin', t: 'مطوّر', c: 'p-act' };
  if (a.suspended) return { k: 'off', t: 'موقوف', c: 'p-exp' };
  if (pu > now) return { k: 'paid', t: 'مفعّل حتى ' + fdt(a.paid_until), c: 'p-act' };
  if (tr > now) return { k: 'trial', t: 'تجريبي حتى ' + fdt(a.trial_ends), c: 'p-soon' };
  return { k: 'off', t: pu ? 'انتهى التفعيل ' + fdt(a.paid_until) : 'انتهت التجربة ' + fdt(a.trial_ends), c: 'p-exp' };
}

async function load() {
  const { data, error } = await sb.rpc('admin_agents');
  if (error) { if (/not_admin/.test(error.message)) { toast('هذا الحساب ليس حساب مطوّر'); await sb.auth.signOut(); show('auth'); } else toast('خطأ: ' + error.message); return; }
  A = data; render();
}
function render() {
  const s = A.map(st);
  $('#sAll').textContent = A.filter(a => !a.is_admin).length;
  $('#sTr').textContent = s.filter(x => x.k === 'trial').length;
  $('#sPd').textContent = s.filter(x => x.k === 'paid').length;
  $('#sEx').textContent = s.filter(x => x.k === 'off').length;
  document.querySelectorAll('[data-f]').forEach(b => b.setAttribute('aria-pressed', b.dataset.f === f));
  const rows = A.map(a => ({ a, s: st(a) })).filter(r => (!q || r.a.email.toLowerCase().includes(q)) && (f === 'all' || r.s.k === f));
  $('#list').innerHTML = rows.length ? rows.map(({ a, s }) => `<div class="ag"><div class="h"><div><b dir="ltr">${esc(a.email)}</b><small>سجّل ${esc(fdt(a.created_at))} · ${a.subs} مشترك</small></div><span class="pill ${s.c}">${esc(s.t)}</span></div>
   ${a.is_admin ? '' : `<div class="b"><button class="p" data-ext="1" data-id="${a.id}">+ شهر</button><button class="p" data-ext="3" data-id="${a.id}">+ 3 أشهر</button><button class="p" data-ext="6" data-id="${a.id}">+ 6 أشهر</button><button class="p" data-ext="12" data-id="${a.id}">+ سنة</button>
   ${a.paid_until ? `<button data-clr="${a.id}">إلغاء التفعيل</button>` : ''}<button class="s" data-sus="${a.id}" data-v="${a.suspended ? 0 : 1}">${a.suspended ? 'إعادة تشغيل' : 'إيقاف'}</button></div>`}</div>`).join('')
    : '<div class="empty">لا يوجد وكلاء مطابقون.</div>';
}
function show(id) { $('#auth').hidden = id !== 'auth'; $('#app').hidden = id !== 'app'; }

$('#auF').addEventListener('submit', async e => {
  e.preventDefault(); $('#auErr').textContent = '';
  const { error } = await sb.auth.signInWithPassword({ email: $('#auE').value.trim(), password: $('#auP').value });
  if (error) { $('#auErr').textContent = 'الإيميل أو كلمة السر غير صحيحة.'; return; }
  show('app'); load();
});
$('#q').addEventListener('input', e => { q = e.target.value.trim().toLowerCase(); render(); });
document.addEventListener('click', async e => {
  const t = e.target.closest('button'); if (!t) return;
  if (t.id === 'out') { await sb.auth.signOut(); show('auth'); return; }
  if (t.dataset.f) { f = t.dataset.f; render(); return; }
  const key = t.dataset.ext ? 'e' + t.dataset.ext + t.dataset.id : t.dataset.clr ? 'c' + t.dataset.clr : t.dataset.sus ? 's' + t.dataset.sus : null;
  if (!key) return;
  // كل إجراء يحتاج ضغطتين للتأكيد
  if (armed !== key) { armed = key; t.dataset.label = t.textContent; t.textContent = 'تأكيد؟'; setTimeout(() => { if (armed === key) { armed = null; t.textContent = t.dataset.label; } }, 3000); return; }
  armed = null; t.disabled = true;
  let r;
  if (t.dataset.ext) r = await sb.rpc('admin_extend', { agent: t.dataset.id, months: +t.dataset.ext });
  else if (t.dataset.clr) r = await sb.rpc('admin_clear', { agent: t.dataset.clr });
  else r = await sb.rpc('admin_suspend', { agent: t.dataset.sus, value: t.dataset.v === '1' });
  if (r.error) toast('خطأ: ' + r.error.message); else toast(t.dataset.ext ? 'تم التفعيل حتى ' + fdt(r.data) : 'تم');
  load();
});

sb.auth.getSession().then(({ data: { session } }) => { if (session) { show('app'); load(); } else show('auth'); });
})();
