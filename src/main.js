import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_KEY, ADMIN_EMAIL, BUCKET } from './config.js';
import { Studio, SKIN_TONES, recommendSize, bodyMetrics } from './studio.js';

const sb = createClient(SUPABASE_URL, SUPABASE_KEY);
const app = document.getElementById('app');
let studio = null;
let designs = [];

const LABELS = {
  pattern: { plain: 'سادة', border: 'تطريز حواف', stripes: 'خطوط مائلة', geometric: 'هندسي', dots: 'لؤلؤ منثور' },
  fit: { flowing: 'منسدلة', fitted: 'مقصوصة', butterfly: 'فراشة' },
  sleeve: { straight: 'مستقيم', wide: 'واسع', bell: 'جرس', butterfly: 'فراشة' },
  length: { floor: 'للأرض', ankle: 'للكاحل', midi: 'ميدي' },
};
// Display-only heel styles for the mannequin (not products).
const HEELS = [
  { id: 'none', name: 'بدون كعب', heel: null },
  { id: 'black7', name: 'أسود', heel: { color: '#111111', heel_cm: 7 } },
  { id: 'nude7', name: 'نيود', heel: { color: '#d8b59a', heel_cm: 7 } },
  { id: 'black10', name: 'أسود عالي', heel: { color: '#111111', heel_cm: 10 } },
  { id: 'gold10', name: 'ذهبي عالي', heel: { color: '#c9a45c', heel_cm: 10 } },
];

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const safeColor = (c, fb = '#111111') => (/^#[0-9a-f]{3,8}$/i.test(c || '') ? c : fb);
const safeUrl = (u) => (/^https:\/\//.test(u || '') ? u : '');

function toast(msg) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = msg;
  document.body.appendChild(t);
  requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => {
    t.classList.remove('show');
    setTimeout(() => t.remove(), 400);
  }, 2400);
}

function silhouette(d) {
  const c = safeColor(d.color);
  const a = safeColor(d.accent, '#c9a45c');
  const id = 'g' + Math.random().toString(36).slice(2, 8);
  if (d.kind === 'heels') {
    return `<svg viewBox="0 0 200 200" class="sil"><defs><linearGradient id="${id}" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="${c}"/><stop offset="1" stop-color="${c}" stop-opacity=".7"/></linearGradient></defs>
      <path d="M30 140 Q60 70 95 95 L150 140 Q170 150 165 158 L60 158 L48 190 L42 190 L44 150 Z" fill="url(#${id})" stroke="${a}" stroke-width="2"/>
      <path d="M44 150 L42 190" stroke="${c}" stroke-width="6" stroke-linecap="round"/></svg>`;
  }
  const flare = d.fit === 'fitted' ? 42 : d.fit === 'butterfly' ? 70 : 56;
  const trim = d.pattern === 'border' || d.pattern === 'geometric' || d.pattern === 'dots';
  return `<svg viewBox="0 0 200 260" class="sil">
    <defs><linearGradient id="${id}" x1="0" x2="1"><stop offset="0" stop-color="${c}" stop-opacity=".85"/><stop offset=".5" stop-color="${c}"/><stop offset="1" stop-color="${c}" stop-opacity=".8"/></linearGradient></defs>
    <ellipse cx="100" cy="34" rx="20" ry="24" fill="${c}"/>
    <path d="M100 56 C80 56 62 62 56 72 L${100 - flare - 18} 120 L${100 - flare - 10} 132 L62 104 L${100 - flare} 246 L${100 + flare} 246 L138 104 L${100 + flare + 10} 132 L${100 + flare + 18} 120 L144 72 C138 62 120 56 100 56 Z" fill="url(#${id})"/>
    ${trim ? `<path d="M100 60 L100 246" stroke="${a}" stroke-width="3" stroke-dasharray="6 5"/><path d="M${100 - flare} 238 L${100 + flare} 238" stroke="${a}" stroke-width="5"/>` : ''}
    ${d.pattern === 'stripes' ? `<path d="M70 230 L110 120 M90 240 L130 130 M110 244 L140 170" stroke="${a}" stroke-opacity=".4" stroke-width="3"/>` : ''}
  </svg>`;
}

async function loadDesigns() {
  const { data, error } = await sb.from('designs').select('*').order('created_at', { ascending: false });
  if (error) {
    toast('تعذر تحميل التصاميم');
    return [];
  }
  designs = data.filter((d) => d.kind === 'abaya');
  return designs;
}

function teardown() {
  if (studio) {
    studio.dispose();
    studio = null;
  }
}

// ---------------- Home / gallery ----------------
async function renderHome() {
  teardown();
  app.innerHTML = `
    <section class="hero">
      <div class="hero-glow"></div>
      <p class="eyebrow">مجموعة شتاء ٢٠٢٦</p>
      <h1>عباءتك،<br><span class="gold">على مقاسك تماماً</span></h1>
      <p class="lead">اختاري التصميم، أدخلي طولك ووزنك، وشاهدي العباية على مجسم ثلاثي الأبعاد قبل أن تطلبيها.</p>
      <a href="#collection" class="btn primary" data-scroll>استكشفي المجموعة</a>
      <div class="hero-stats"><div><b>3D</b><span>معاينة حية</span></div><div><b>360°</b><span>دوران كامل</span></div><div><b>حسب</b><span>قياساتك</span></div></div>
    </section>
    <section id="collection" class="collection">
      <div class="sec-head"><h2>المجموعة</h2><span class="count" id="count"></span></div>
      <div class="grid" id="grid"><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div></div>
    </section>`;
  app.querySelector('[data-scroll]').addEventListener('click', (e) => {
    e.preventDefault();
    document.getElementById('collection').scrollIntoView({ behavior: 'smooth' });
  });
  await loadDesigns();
  const draw = () => {
    const list = designs.filter((d) => d.published);
    const count = document.getElementById('count');
    if (count) count.textContent = `${list.length} تصميم`;
    const grid = document.getElementById('grid');
    if (!grid) return;
    grid.innerHTML = list.length
      ? list
          .map(
            (d, i) => `
      <a class="card" href="#/try/${encodeURIComponent(d.id)}" style="--i:${i}">
        <div class="card-media" style="--c:${safeColor(d.color)};--a:${safeColor(d.accent, '#c9a45c')}">
          ${safeUrl(d.image_url) ? `<img src="${esc(safeUrl(d.image_url))}" alt="" loading="lazy">` : silhouette(d)}
          <span class="try-badge">جرّبيها 3D</span>
        </div>
        <div class="card-body"><h3>${esc(d.name)}</h3>
          <p>${esc(`${LABELS.fit[d.fit] || ''} · ${LABELS.pattern[d.pattern] || ''}`)}</p>
          ${d.price != null ? `<span class="price">${esc(d.price)} ر.ع</span>` : ''}</div>
      </a>`,
          )
          .join('')
      : '<p class="empty">لا توجد تصاميم بعد.</p>';
  };
  draw();
}

// ---------------- Try-on ----------------
function readPrefs() {
  try {
    return JSON.parse(localStorage.getItem('abaya-prefs') || '{}');
  } catch {
    return {};
  }
}

async function renderTry(id, query) {
  teardown();
  if (!designs.length) await loadDesigns();
  const design = designs.find((d) => d.id === id) || designs[0];
  if (!design) {
    app.innerHTML = '<p class="empty">التصميم غير موجود. <a href="#/">العودة</a></p>';
    return;
  }
  const prefs = readPrefs();
  const state = {
    height: +query.get('h') || prefs.height || 160,
    weight: +query.get('w') || prefs.weight || 60,
    skin: prefs.skin || SKIN_TONES.sand,
    sheila: query.get('sh') !== '0',
    heelId: HEELS.some((x) => x.id === query.get('heel')) ? query.get('heel') : HEELS.some((x) => x.id === prefs.heelId) ? prefs.heelId : 'black7',
    rotate: false,
  };


  app.innerHTML = `
    <section class="tryon">
      <div class="viewer" id="viewer">
        <a href="#/" class="back" aria-label="رجوع">‹</a>
        <div class="viewer-tools">
          <button class="icon-btn" id="rot" title="دوران">⟳</button>
          <button class="icon-btn" id="share" title="مشاركة">⇪</button>
        </div>
        <div class="size-pill" id="sizePill"></div>
        <p class="hint">اسحبي للتدوير · قرّبي بإصبعين</p>
      </div>
      <div class="panel">
        <div class="panel-handle"></div>
        <div class="title-row">
          <div><p class="eyebrow">${esc(LABELS.pattern[design.pattern] || '')}</p><h2>${esc(design.name)}</h2></div>
          ${design.price != null ? `<span class="price big">${esc(design.price)} ر.ع</span>` : ''}
        </div>
        ${design.description ? `<p class="desc">${esc(design.description)}</p>` : ''}
        <div class="spec">
          <span>القَصّة: <b>${esc(LABELS.fit[design.fit] || '')}</b></span>
          <span>الأكمام: <b>${esc(LABELS.sleeve[design.sleeve] || '')}</b></span>
          <span>الطول: <b>${esc(LABELS.length[design.length] || LABELS.length.ankle)}</b></span>
        </div>
        <div class="tabs"><button class="tab active" data-tab="body">القياسات</button><button class="tab" data-tab="look">العرض</button></div>

        <div class="tabpane active" data-pane="body">
          <label class="range"><span>الطول <b id="hv"></b></span><input type="range" id="h" min="140" max="190" step="1"></label>
          <label class="range"><span>الوزن <b id="wv"></b></span><input type="range" id="w" min="40" max="130" step="1"></label>
          <div class="field-label">لون البشرة</div>
          <div class="swatches" id="skins">${Object.values(SKIN_TONES)
            .map((c) => `<button class="sw ${c === state.skin ? 'active' : ''}" data-skin="${c}" style="--c:${c}"></button>`)
            .join('')}</div>
        </div>

        <div class="tabpane" data-pane="look">
          <div class="field-label">الكعب في العرض</div>
          <div class="heels">
            ${HEELS.map(
              (h) => `<button class="heel-card ${h.id === state.heelId ? 'active' : ''}" data-heel="${h.id}">
                <div class="heel-img ${h.heel ? '' : 'none'}">${h.heel ? silhouette({ kind: 'heels', color: h.heel.color, accent: '#c9a45c' }) : '—'}</div>
                <span>${h.name}</span>${h.heel ? `<small>${h.heel.heel_cm} سم</small>` : ''}</button>`,
            ).join('')}
          </div>
          <label class="toggle"><input type="checkbox" id="sheila" ${state.sheila ? 'checked' : ''}><span></span>الشيلة</label>
        </div>
      </div>
    </section>`;

  const viewer = document.getElementById('viewer');
  studio = new Studio(viewer);
  const hIn = document.getElementById('h');
  const wIn = document.getElementById('w');
  hIn.value = state.height;
  wIn.value = state.weight;

  const refresh = () => {
    document.getElementById('hv').textContent = `${state.height} سم`;
    document.getElementById('wv').textContent = `${state.weight} كغ`;
    const rec = recommendSize(state.height, state.weight);
    document.getElementById('sizePill').innerHTML = `المقاس المقترح <b>${rec.size}</b> · طول <b>${rec.inches}</b> إنش`;
    localStorage.setItem('abaya-prefs', JSON.stringify({ height: state.height, weight: state.weight, skin: state.skin, heelId: state.heelId }));
    studio.update({
      height: state.height,
      weight: state.weight,
      skin: state.skin,
      design,
      heel: (HEELS.find((h) => h.id === state.heelId) || HEELS[0]).heel,
      length: design.length || 'ankle',
      fit: design.fit,
      sleeve: design.sleeve,
      sheila: state.sheila,
    });
  };
  let pending = 0;
  const schedule = () => {
    cancelAnimationFrame(pending);
    pending = requestAnimationFrame(refresh);
  };

  hIn.addEventListener('input', () => {
    state.height = +hIn.value;
    schedule();
  });
  wIn.addEventListener('input', () => {
    state.weight = +wIn.value;
    schedule();
  });
  app.querySelectorAll('[data-skin]').forEach((b) =>
    b.addEventListener('click', () => {
      state.skin = b.dataset.skin;
      app.querySelectorAll('[data-skin]').forEach((x) => x.classList.toggle('active', x === b));
      schedule();
    }),
  );
  app.querySelectorAll('[data-heel]').forEach((b) =>
    b.addEventListener('click', () => {
      state.heelId = b.dataset.heel;
      app.querySelectorAll('[data-heel]').forEach((x) => x.classList.toggle('active', x === b));
      schedule();
    }),
  );
  document.getElementById('sheila').addEventListener('change', (e) => {
    state.sheila = e.target.checked;
    schedule();
  });
  app.querySelectorAll('.tab').forEach((t) =>
    t.addEventListener('click', () => {
      app.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === t));
      app.querySelectorAll('.tabpane').forEach((p) => p.classList.toggle('active', p.dataset.pane === t.dataset.tab));
    }),
  );
  document.getElementById('rot').addEventListener('click', (e) => {
    state.rotate = !state.rotate;
    studio.setAutoRotate(state.rotate);
    e.currentTarget.classList.toggle('active', state.rotate);
  });
  document.getElementById('share').addEventListener('click', async () => {
    const q = new URLSearchParams({ h: state.height, w: state.weight, sh: state.sheila ? 1 : 0, heel: state.heelId });
    const url = `${location.origin}${location.pathname}#/try/${design.id}?${q}`;
    try {
      if (navigator.share) await navigator.share({ title: design.name, url });
      else {
        await navigator.clipboard.writeText(url);
        toast('تم نسخ الرابط');
      }
    } catch {
      /* user cancelled */
    }
  });
  refresh();
}

// ---------------- Admin ----------------
async function renderAdmin() {
  teardown();
  const { data } = await sb.auth.getSession();
  const session = data.session;
  if (!session || session.user.email !== ADMIN_EMAIL) return renderLogin();

  await loadDesigns();
  app.innerHTML = `
    <section class="admin">
      <div class="admin-head">
        <div><p class="eyebrow">لوحة التحكم</p><h2>التصاميم</h2></div>
        <div class="row"><button class="btn primary" id="new">+ تصميم جديد</button><button class="btn ghost" id="logout">خروج</button></div>
      </div>
      <div class="admin-list">${
        designs
          .map(
            (d) => `<div class="admin-item">
          <div class="thumb" style="--c:${safeColor(d.color)}">${safeUrl(d.image_url) ? `<img src="${esc(safeUrl(d.image_url))}" alt="">` : silhouette(d)}</div>
          <div class="meta"><b>${esc(d.name)}</b><span>${d.price != null ? esc(d.price) + ' ر.ع' : 'بدون سعر'} · ${esc(LABELS.fit[d.fit] || '')} ${d.published ? '' : '· <em>مخفي</em>'}</span></div>
          <div class="row"><button class="btn small" data-edit="${esc(d.id)}">تعديل</button><button class="btn small danger" data-del="${esc(d.id)}">حذف</button></div>
        </div>`,
          )
          .join('') || '<p class="empty">لا توجد تصاميم.</p>'
      }</div>
    </section>`;
  document.getElementById('logout').addEventListener('click', async () => {
    await sb.auth.signOut();
    location.hash = '#/';
  });
  document.getElementById('new').addEventListener('click', () => openEditor(null));
  app.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => openEditor(designs.find((d) => d.id === b.dataset.edit))));
  app.querySelectorAll('[data-del]').forEach((b) =>
    b.addEventListener('click', async () => {
      const d = designs.find((x) => x.id === b.dataset.del);
      if (!d || b.dataset.armed !== '1') {
        b.dataset.armed = '1';
        b.textContent = 'تأكيد الحذف؟';
        return;
      }
      const { error } = await sb.from('designs').delete().eq('id', d.id);
      if (error) return toast('تعذر الحذف');
      toast('تم الحذف');
      renderAdmin();
    }),
  );
}

function renderLogin() {
  app.innerHTML = `
    <section class="login">
      <form class="glass" id="loginForm">
        <div class="logo-mark">ع</div>
        <h2>دخول المصمم</h2>
        <label class="input"><span>اسم المستخدم</span><input name="user" autocomplete="username" value="admin" required></label>
        <label class="input"><span>كلمة المرور</span><input name="pass" type="password" autocomplete="current-password" required></label>
        <p class="err" id="err"></p>
        <button class="btn primary wide" type="submit">دخول</button>
      </form>
    </section>`;
  document.getElementById('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const user = String(f.get('user')).trim().toLowerCase();
    const err = document.getElementById('err');
    err.textContent = '';
    if (user !== 'admin') {
      err.textContent = 'اسم المستخدم أو كلمة المرور غير صحيحة';
      return;
    }
    const btn = e.target.querySelector('button');
    btn.disabled = true;
    const { error } = await sb.auth.signInWithPassword({ email: ADMIN_EMAIL, password: String(f.get('pass')) });
    btn.disabled = false;
    if (error) {
      err.textContent = 'اسم المستخدم أو كلمة المرور غير صحيحة';
      return;
    }
    renderAdmin();
  });
}

function openEditor(d) {
  const isNew = !d;
  d = d || { name: '', description: '', price: '', color: '#0d0d0f', accent: '#c9a45c', pattern: 'border', fit: 'flowing', sleeve: 'wide', length: 'ankle', published: true };
  const opts = (map, cur) => Object.entries(map).map(([k, v]) => `<option value="${k}" ${k === cur ? 'selected' : ''}>${v}</option>`).join('');
  const sheet = document.createElement('div');
  sheet.className = 'sheet-wrap';
  sheet.innerHTML = `
    <div class="sheet">
      <div class="sheet-head"><h3>${isNew ? 'تصميم جديد' : 'تعديل التصميم'}</h3><button class="icon-btn" data-close>✕</button></div>
      <div class="editor">
        <div class="preview" id="preview"></div>
        <form id="ed" class="form">
          <label class="input"><span>الاسم</span><input name="name" required value="${esc(d.name)}"></label>
          <label class="input"><span>الوصف</span><textarea name="description" rows="2">${esc(d.description || '')}</textarea></label>
          <div class="two">
            <label class="input"><span>السعر (ر.ع)</span><input name="price" type="number" step="0.5" min="0" inputmode="decimal" value="${esc(d.price ?? '')}"></label>
            <label class="input"><span>الطول</span><select name="length">${opts(LABELS.length, d.length || 'ankle')}</select></label>
          </div>
          <div class="two">
            <label class="input"><span>اللون الأساسي</span><input name="color" type="color" value="${safeColor(d.color)}"></label>
            <label class="input"><span>لون التطريز</span><input name="accent" type="color" value="${safeColor(d.accent, '#c9a45c')}"></label>
          </div>
          <label class="input"><span>النقشة</span><select name="pattern">${opts(LABELS.pattern, d.pattern)}</select></label>
          <div class="two">
            <label class="input"><span>القَصّة</span><select name="fit">${opts(LABELS.fit, d.fit)}</select></label>
            <label class="input"><span>الأكمام</span><select name="sleeve">${opts(LABELS.sleeve, d.sleeve)}</select></label>
          </div>
          <label class="input"><span>صورة القماش / التصميم (اختياري)</span><input name="image" type="file" accept="image/*"></label>
          ${d.image_url ? `<label class="toggle"><input type="checkbox" name="clear_image"><span></span>إزالة الصورة الحالية</label>` : ''}
          <label class="toggle"><input type="checkbox" name="published" ${d.published ? 'checked' : ''}><span></span>منشور للعملاء</label>
          <button class="btn primary wide" type="submit">حفظ</button>
        </form>
      </div>
    </div>`;
  document.body.appendChild(sheet);
  requestAnimationFrame(() => sheet.classList.add('open'));
  const form = sheet.querySelector('#ed');
  const preview = new Studio(sheet.querySelector('#preview'), { compact: true });
  preview.setAutoRotate(true);
  let localImage = null;
  const read = () => {
    const f = new FormData(form);
    return {
      kind: 'abaya',
      name: String(f.get('name')).trim(),
      description: String(f.get('description') || '').trim() || null,
      price: f.get('price') === '' ? null : Number(f.get('price')),
      color: f.get('color'),
      accent: f.get('accent'),
      pattern: f.get('pattern'),
      fit: f.get('fit'),
      sleeve: f.get('sleeve'),
      length: f.get('length'),
      published: f.get('published') === 'on',
    };
  };
  const syncPreview = () => {
    const v = read();
    const clear = form.clear_image && form.clear_image.checked;
    const image_url = localImage || (clear ? null : d.image_url);
    preview.update({ height: 165, weight: 60, design: { ...v, image_url }, heel: HEELS[1].heel, length: v.length, sheila: true, skin: SKIN_TONES.sand });
  };
  form.addEventListener('input', syncPreview);
  form.image.addEventListener('change', () => {
    const file = form.image.files[0];
    localImage = file ? URL.createObjectURL(file) : null;
    syncPreview();
  });
  syncPreview();
  const close = () => {
    preview.dispose();
    sheet.classList.remove('open');
    setTimeout(() => sheet.remove(), 300);
  };
  sheet.querySelector('[data-close]').addEventListener('click', close);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    btn.textContent = 'جارٍ الحفظ…';
    try {
      const v = read();
      const file = form.image.files[0];
      if (file) {
        const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '');
        const path = `${crypto.randomUUID()}.${ext}`;
        const up = await sb.storage.from(BUCKET).upload(path, file, { contentType: file.type, upsert: false });
        if (up.error) throw up.error;
        v.image_url = sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
      } else if (form.clear_image && form.clear_image.checked) {
        v.image_url = null;
      }
      const res = isNew ? await sb.from('designs').insert(v) : await sb.from('designs').update(v).eq('id', d.id);
      if (res.error) throw res.error;
      toast('تم الحفظ');
      close();
      renderAdmin();
    } catch (err) {
      console.error(err);
      toast('تعذر الحفظ: ' + (err.message || ''));
      btn.disabled = false;
      btn.textContent = 'حفظ';
    }
  });
}

// ---------------- Router ----------------
function route() {
  document.querySelectorAll('.sheet-wrap').forEach((s) => s.remove());
  const [path, qs] = (location.hash.slice(1) || '/').split('?');
  const query = new URLSearchParams(qs || '');
  document.body.dataset.page = path.split('/')[1] || 'home';
  window.scrollTo(0, 0);
  if (path.startsWith('/try/')) return renderTry(decodeURIComponent(path.slice(5)), query);
  if (path.startsWith('/admin')) return renderAdmin();
  return renderHome();
}
window.addEventListener('hashchange', route);
route();

// Keep bodyMetrics referenced for debugging in the console.
window.__abaya = { bodyMetrics };
