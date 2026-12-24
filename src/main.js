import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_KEY, ADMIN_EMAIL, BUCKET } from './config.js';
import { Studio, SKIN_TONES, recommendSize, bodyMetrics } from './studio.js';
import { analyzeAbaya, loadFileImage, shrink } from './analyze.js';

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
// Skin swatch colour -> model skin tone for the AI.
const SKIN_KEYS = { [SKIN_TONES.ivory]: 'fair', [SKIN_TONES.sand]: 'wheat', [SKIN_TONES.bronze]: 'tan', [SKIN_TONES.espresso]: 'dark' };

const IG_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="12" r="4.2" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="17.4" cy="6.6" r="1.2" fill="currentColor"/></svg>';

// Display-only heel styles for the mannequin (not products).
const HEELS = [
  { id: 'none', name: 'بدون كعب', heel: null },
  { id: 'black7', name: 'أسود', heel: { color: '#111111', heel_cm: 7 } },
  { id: 'nude7', name: 'نيود', heel: { color: '#d8b59a', heel_cm: 7 } },
  { id: 'black10', name: 'أسود عالي', heel: { color: '#111111', heel_cm: 10 } },
  { id: 'gold10', name: 'ذهبي عالي', heel: { color: '#c9a45c', heel_cm: 10 } },
];

// Ready-made looks: the server prepares these for every abaya right after upload
// (keep in step with supabase/functions/prepare). Customers only ever see prepared ones.
const lookWeight = (w) => w; // the designer's exact model weight
const LOOK = (state, extra) => ({ height: state.height, weight: lookWeight(state.weight), heel: state.heelId, sheila: true, skin: 'fair', ...extra });
// Visitor stats for the admin: one anonymous id per browser, the page and the design seen.
// The server looks up country and region from the connection and never stores the IP.
const visitorId = (() => {
  try {
    let id = localStorage.getItem('rain_vid');
    if (!id) localStorage.setItem('rain_vid', (id = crypto.randomUUID()));
    return id;
  } catch {
    return 'anon-' + Math.random().toString(36).slice(2);
  }
})();
let lastTracked = '';
function trackVisit(path) {
  if (path.startsWith('/admin') || localStorage.getItem('rain_admin') === '1' || path === lastTracked) return;
  lastTracked = path;
  const design = path.startsWith('/try/') ? decodeURIComponent(path.slice(5)) : null;
  const w = Math.min(screen.width, screen.height);
  sb.functions
    .invoke('track', {
      body: {
        sid: visitorId,
        page: path,
        design_id: design,
        tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
        device: w < 600 ? 'mobile' : w < 1000 ? 'tablet' : 'desktop',
        ref: document.referrer ? new URL(document.referrer).hostname : null,
      },
    })
    .catch(() => {});
}

const kickPrepare = (id) => sb.functions.invoke('prepare', { body: { design_id: id } }).catch(() => {});

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const safeColor = (c, fb = '#111111') => (/^#[0-9a-f]{3,8}$/i.test(c || '') ? c : fb);
const safeUrl = (u) => (/^(https:|blob:)/.test(u || '') ? u : '');
// Customers see the AI model photo; the designer's own photos stay in the admin.
const coverOf = (d) => safeUrl(d.cover_url);
const adminThumb = (d) => safeUrl(d.cover_url) || safeUrl((d.photos || [])[0]);

// Shows the admin's description as written: paragraphs, "- " lists and **bold**. Text is escaped first, so nothing else becomes HTML.
function fmtDesc(text) {
  const inline = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\*\*/g, '');
  const out = [];
  let list = null;
  for (const raw of String(text).replace(/\r/g, '').split('\n')) {
    const line = raw.trim();
    const item = line.match(/^[-•*]\s+(.*)$/);
    if (item) {
      (list ||= []).push(`<li>${inline(item[1])}</li>`);
      continue;
    }
    if (list) out.push(`<ul>${list.join('')}</ul>`), (list = null);
    if (line) out.push(`<p>${inline(line)}</p>`);
  }
  if (list) out.push(`<ul>${list.join('')}</ul>`);
  return out.join('');
}

function orderMsg(d) {
  return `مرحباً، مهتمة بـ${d.name || 'هذي العباية'}${d.code ? ` (${d.code})` : ''}${d.price != null ? ` بسعر ${d.price} ر.ع` : ''}. أبي أطلبها 🌸`;
}

// Instagram can't prefill a DM, so the order button copies a ready message (abaya name, code, price) to paste.
document.addEventListener('click', (e) => {
  const a = e.target.closest?.('#order');
  if (!a?.dataset.msg) return;
  navigator.clipboard?.writeText(a.dataset.msg).then(() => toast('نسخنا لك رسالة الطلب، الصقيها في المحادثة'), () => {});
});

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
const isShowable = (d) => d.published && (!(d.photos || []).length || !!d.prep?.complete);

async function renderHome() {
  teardown();
  app.innerHTML = `
    <section class="hero">
      <img class="hero-logo" src="brand/logo-ink.png" alt="RAIN Collection" width="886" height="302">
      <p class="eyebrow">عبايات راين</p>
      <h1>عبايتك، على مقاسك</h1>
      <p class="lead">اختاري العباية، أدخلي طولك ووزنك، وشوفيها على عارضة بمقاسك قبل لا تطلبينها.</p>
      <a href="#collection" class="btn primary" data-scroll>استكشفي المجموعة</a>
      <div class="hero-stats"><div><b>عارضة</b><span>بمقاسك</span></div><div><b>أمام · جنب · خلف</b><span>بجودة عالية</span></div><div><b>طلب</b><span>عبر إنستغرام</span></div></div>
    </section>
    <section id="collection" class="collection">
      <div class="sec-head"><h2>المجموعة</h2><span class="count" id="count"></span></div>
      <div class="grid" id="grid"><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div></div>
    </section>
    <footer class="footer">
      <img class="footer-logo" src="brand/logo-ink.png" alt="RAIN Collection" width="886" height="302">
      <span class="ar-sub">عبايات راين</span>
      <a href="https://www.instagram.com/rain.collection1/" target="_blank" rel="noopener" class="btn ghost">${IG_ICON} rain.collection1</a>
    </footer>`;
  app.querySelector('[data-scroll]').addEventListener('click', (e) => {
    e.preventDefault();
    document.getElementById('collection').scrollIntoView({ behavior: 'smooth' });
  });
  await loadDesigns();
  const draw = () => {
    // Customers only see abayas whose model photos (and 360 video) are all ready.
    const list = designs.filter(isShowable);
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
          ${coverOf(d) ? `<img src="${esc(coverOf(d))}" alt="" loading="lazy">` : silhouette(d)}
          <span class="try-badge">جرّبيها عليكِ</span>
        </div>
        <div class="card-body">${d.code ? `<span class="code">${esc(d.code)}</span>` : ''}<h3>${esc(d.name)}</h3>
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
  const isAdmin = localStorage.getItem('rain_admin') === '1';
  const design = designs.find((d) => d.id === id && (isAdmin || isShowable(d))) || designs.find(isShowable);
  if (!design) {
    app.innerHTML = '<p class="empty">العبايات الجديدة بتنزل قريب. <a href="#/">العودة</a></p>';
    return;
  }
  const prefs = readPrefs();
  const state = {
    height: +query.get('h') || prefs.height || 160,
    weight: +query.get('w') || prefs.weight || 60,
    skin: SKIN_KEYS[prefs.skin2] ? prefs.skin2 : SKIN_TONES.ivory,
    sheila: query.get('sh') !== '0',
    heelId: HEELS.some((x) => x.id === query.get('heel')) ? query.get('heel') : HEELS.some((x) => x.id === prefs.heelId) ? prefs.heelId : 'black7',
    rotate: false,
  };


  const photos = (design.photos || []).map(safeUrl).filter(Boolean);
  // Abayas with photos are shown on one fixed model that the designer sets per abaya (height, weight, shoes):
  // the customer sees the abaya and its details, nothing to set.
  if (photos.length)
    Object.assign(state, { height: design.model_height || 160, weight: design.model_weight || 44, heelId: design.model_heel || 'black7', sheila: true });
  if (photos.length) {
    state.skin = SKIN_TONES.ivory;
    state.sheila = true;
  }
  // Offer only looks the server has already made (heels and views still being prepared stay hidden).
  const readySet = photos.length && Array.isArray(design.prep?.ready) ? new Set(design.prep.ready) : null;
  const isReady = (heel, view, w = state.weight) => !readySet || readySet.has(`${lookWeight(w)}-${heel}-${view}`);
  if (readySet && !isReady(state.heelId, 'front')) state.heelId = HEELS.find((h) => isReady(h.id, 'front'))?.id || state.heelId;
  app.innerHTML = `
    <section class="tryon${photos.length ? ' fixed-look' : ''}">
      <div class="viewer" id="viewer">
        <a href="#/" class="back" aria-label="رجوع">‹</a>
        <div class="viewer-tools">
          ${photos.length ? '' : '<button class="icon-btn" id="rot" title="دوران">⟳</button>'}
          <button class="icon-btn" id="share" title="مشاركة">⇪</button>
          ${photos.length ? '<button class="icon-btn" id="zoomBtn" title="تقريب"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M15.5 15.5 21 21M10.5 7.5v6M7.5 10.5h6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button>' : ''}
        </div>
        ${photos.length ? `<div class="viewbar">${design.spin360 ? '<div class="mode-switch"><button data-show="spin" title="العارضة تلف قدامك">360°</button></div>' : ''}<div class="views" id="views"><button class="active" data-pv="front">أمام</button><button data-pv="side">جنب</button><button data-pv="back">خلف</button><button data-pv="side2">الجنب الثاني</button></div></div>` : ''}
        <div class="ai-view" id="aiView"><div class="zoomer" id="zoomer"><img id="aiImg" alt="" draggable="false" ${coverOf(design) ? `src="${esc(coverOf(design))}"` : ''}><video id="spin" muted playsinline loop preload="auto"></video></div><div class="ai-status" id="aiStatus"></div>
          <p class="spin-note" id="spinNote"></p><p class="swipe-hint">‹ اسحبي لتلفّي العارضة ›</p></div>
        <div class="stage3d" id="stage3d"></div>
      </div>
      <div class="panel">
        <button class="panel-handle" id="sheetHandle" type="button" aria-label="إظهار أو إخفاء التفاصيل"><i></i></button>
        <div class="title-row">
          <div>${design.code ? `<button class="code big" id="codeBtn" title="نسخ الكود">كود: ${esc(design.code)} ⧉</button>` : ''}<h2>${esc(design.name)}</h2></div>
          ${design.price != null ? `<span class="price big">${esc(design.price)} ر.ع</span>` : ''}
        </div>
        ${design.description ? `<div class="desc">${fmtDesc(design.description)}</div>` : ''}
        <div class="spec">
          <span>القَصّة: <b>${esc(LABELS.fit[design.fit] || '')}</b></span>
          <span>الأكمام: <b>${esc(LABELS.sleeve[design.sleeve] || '')}</b></span>
          <span>الطول: <b>${esc(LABELS.length[design.length] || LABELS.length.ankle)}</b></span>
        </div>
        <a class="btn primary wide order-btn" id="order" data-msg="${esc(orderMsg(design))}" href="https://ig.me/m/rain.collection1" target="_blank" rel="noopener">${IG_ICON} اطلبيها عبر إنستغرام</a>
        <p class="order-note">تنسخ لك رسالة جاهزة باسم العباية، بس الصقيها في المحادثة وأرسليها</p>
        <div class="tabs"><button class="tab active" data-tab="body">القياسات</button><button class="tab" data-tab="look">العرض</button></div>

        <div class="tabpane active" data-pane="body">
          <label class="range"><span>الطول <b id="hv"></b></span><input type="range" id="h" min="140" max="190" step="1"></label>
          <label class="range"><span>الوزن <b id="wv"></b></span><input type="range" id="w" min="40" max="130" step="1"></label>
          <div class="size-pill" id="sizePill"></div>
          ${photos.length ? '' : `<div class="field-label">لون بشرة العارضة</div>
          <div class="swatches" id="skins">${Object.values(SKIN_TONES)
            .map((c) => `<button class="sw ${c === state.skin ? 'active' : ''}" data-skin="${c}" style="--c:${c}"></button>`)
            .join('')}</div>`}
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
          ${photos.length ? '' : `<label class="toggle"><input type="checkbox" id="sheila" ${state.sheila ? 'checked' : ''}><span></span>الشيلة</label>`}
        </div>
      </div>
    </section>`;

  const viewer = document.getElementById('viewer');
  const stage = document.getElementById('stage3d');
  let mode = photos.length ? 'ai' : '3d';
  const lastState = { params: null };
  const aiImg = document.getElementById('aiImg');
  const aiStatus = document.getElementById('aiStatus');
  let aiSeq = 0;
  let aiTimer = 0;
  const aiKey = () => [lookWeight(state.weight), state.heelId].join('|');
  let aiShown = '';
  const spin = document.getElementById('spin');
  const spinNote = document.getElementById('spinNote');
  const note = (t) => {
    spinNote.textContent = t;
    spinNote.classList.toggle('on', !!t);
  };
  // Everything the server prepared for this abaya, by direct link: switching views is instant.
  const READY = design.prep?.complete && design.prep?.urls ? { ...design.prep.urls } : null;
  const READY_VIDEO = READY && design.spin360 && safeUrl(design.prep.video || '') ? safeUrl(design.prep.video) : '';
  if (READY) {
    // Download every view now, while the customer looks at the first one.
    for (const u of Object.values(READY)) {
      const im = new Image();
      im.decoding = 'async';
      im.src = safeUrl(u);
    }
    if (READY_VIDEO) {
      spin.preload = 'auto';
      spin.src = READY_VIDEO;
    }
  }
  // Each look (size, height, heels, sheila, skin) has its own model photo and its own 360° video.
  async function requestAi() {
    if (!aiImg || aiShown === aiKey()) return;
    const seq = ++aiSeq;
    const key = aiKey();
    spinReady = false;
    pvSeq++;
    viewer.classList.remove('spinning');
    spin.pause();
    resetZoom();
    note('');
    if (!READY) {
      aiStatus.className = 'ai-status loading';
      aiStatus.innerHTML = '<span class="spinner"></span><b>نجهّز العارضة…</b>';
    }
    try {
      const { data, error } = READY
        ? { data: { url: READY.front }, error: null }
        : await sb.functions.invoke('tryon', { body: { design_id: design.id, ...LOOK(state, { view: 'front' }) } });
      if (seq !== aiSeq) return;
      if (data?.not_ready) {
        // A brand-new abaya still being prepared: nudge the server and check again shortly.
        kickPrepare(design.id);
        aiStatus.className = 'ai-status loading';
        aiStatus.innerHTML = '<span class="spinner"></span><b>العباية الجديدة قيد التجهيز…</b><small>تكون جاهزة خلال دقايق</small>';
        aiShown = '';
        setTimeout(() => seq === aiSeq && requestAi(), 20000);
        return;
      }
      if (error) {
        let code = '';
        try {
          code = (await error.context.json()).error;
        } catch {}
        throw new Error(code || 'failed');
      }
      await new Promise((res, rej) => {
        aiImg.onload = res;
        aiImg.onerror = rej;
        aiImg.classList.remove('mirror');
        aiImg.src = safeUrl(data.url);
      });
      if (seq !== aiSeq) return;
      aiShown = key;
      frontUrl = safeUrl(data.url);
      curView = 'front';
      setPv('front');
      updateAvail();
      if (design.spin360) {
        // The page opens on the 360° video; until it has downloaded, the front photo shows.
        viewer.querySelectorAll('[data-show]').forEach((b) => b.classList.add('loading'));
        loadSpin(data.url, seq, 0);
      }
      aiStatus.className = 'ai-status';
      aiStatus.innerHTML = '';
      if (!READY) preload(seq);
    } catch (e) {
      if (seq !== aiSeq) return;
      aiStatus.className = 'ai-status error';
      aiStatus.innerHTML =
        e.message === 'not_configured'
          ? '<b>العرض على عارضة غير مفعّل بعد</b>'
          : '<b>تعذر تجهيز العارضة الحين</b><small>حاولي مرة ثانية بعد شوي</small>';
    }
  }
  // The designer chooses per abaya whether it has the 360° view; customers can switch to the photo.
  // The sharp 2K photo is the default; the 360° video is one tap away.
  let showPhoto = true;
  let spinReady = false;
  // Photo views: front, side and back of the same look (each made once, then cached).
  let frontUrl = '';
  let pvSeq = 0;
  const updateAvail = () => {
    if (!readySet) return;
    app.querySelectorAll('[data-heel]').forEach((b) => (b.hidden = !isReady(b.dataset.heel, 'front')));
    viewer.querySelectorAll('[data-pv]').forEach((b) => (b.hidden = b.dataset.pv !== 'front' && !isReady(state.heelId, b.dataset.pv)));
    // Turning needs at least two ready poses of this look; until then the 360° controls stay hidden.
    const canTurn = turnable().length > 1;
    viewer.classList.toggle('no-turn', !canTurn);
    viewer.querySelectorAll('[data-show]').forEach((b) => (b.hidden = !canTurn && !spinReady));
    if (!canTurn) stopTurn();
  };
  const setPv = (v) => viewer.querySelectorAll('[data-pv]').forEach((b) => b.classList.toggle('active', b.dataset.pv === v));
  // Turning the model: front, her side, back, then her other side.
  const TURN = ['front', 'side', 'back', 'side2'];
  let curView = 'front';
  async function showView(v, quiet) {
    if (!frontUrl) return;
    curView = v;
    setPv(v);
    const seq = ++pvSeq;
    if (!quiet) resetZoom();
    if (v === 'front') {
      aiImg.classList.remove('mirror');
      aiImg.src = frontUrl;
      aiStatus.className = 'ai-status';
      return;
    }
    if (READY?.[v]) {
      aiImg.src = safeUrl(READY[v]);
      aiStatus.className = 'ai-status';
      aiStatus.innerHTML = '';
      return;
    }
    try {
      const { data, error } = await sb.functions.invoke('tryon', {
        body: { design_id: design.id, ...LOOK(state, { view: v }) },
      });
      if (data?.not_ready) kickPrepare(design.id);
      if (error || !data?.url) throw new Error('failed');
      await new Promise((res, rej) => {
        aiImg.onload = res;
        aiImg.onerror = rej;
        if (seq === pvSeq) {
          aiImg.src = safeUrl(data.url);
        }
        else res();
      });
      if (seq !== pvSeq) return;
      aiStatus.className = 'ai-status';
      aiStatus.innerHTML = '';
    } catch {
      if (seq !== pvSeq) return;
      aiStatus.className = 'ai-status';
      setPv('front');
      curView = 'front';
      aiImg.classList.remove('mirror');
      aiImg.src = frontUrl;
      if (!quiet) toast('هذي الصورة قيد التجهيز، تكون جاهزة خلال دقايق');
    }
  }
  viewer.querySelectorAll('[data-pv]').forEach((b) =>
    b.addEventListener('click', () => {
      touched = true;
      stopTurn();
      if (!showPhoto) {
        showPhoto = true;
        applyShow();
      }
      showView(b.dataset.pv);
    }),
  );
  const turnable = () => TURN.filter((v) => v === 'front' || isReady(state.heelId, v) || !readySet);
  const step = (dir) => {
    if (!document.body.contains(viewer)) return stopTurn();
    const list = turnable();
    if (list.length < 2) return;
    const i = Math.max(0, list.indexOf(curView));
    showView(list[(i + dir + list.length) % list.length], true);
  };
  // 360° button: the model turns by herself, one pose at a time. Any touch stops it.
  let turnTimer = 0;
  let touched = false; // the customer picked a view, swiped or zoomed: stop showing on our own
  function startTurn() {
    viewer.querySelectorAll('[data-show]').forEach((b) => b.classList.add('active'));
    resetZoom();
    step(1);
    turnTimer = setInterval(() => step(1), 1600);
  }
  const stopTurn = () => {
    clearInterval(turnTimer);
    turnTimer = 0;
    viewer.querySelectorAll('[data-show]').forEach((b) => b.classList.remove('active'));
  };
  viewer.querySelectorAll('[data-show]').forEach((b) =>
    b.addEventListener('click', () => {
      touched = true;
      if (spinReady) {
        // The 360° video: tap again to go back to the photos.
        showPhoto = !showPhoto;
        resetZoom();
        hideHint();
        applyShow();
        return;
      }
      if (turnTimer) return stopTurn();
      startTurn();
    }),
  );
  // Fetch the other ready-made photos of this abaya in the background, so every switch is instant.
  const warmed = new Set();
  const warm = (url) => {
    if (!url || warmed.has(url)) return;
    warmed.add(url);
    const im = new Image();
    im.src = safeUrl(url);
  };
  async function preload(seq) {
    const jobs = [];
    for (const view of ['side', 'back', 'side2']) jobs.push({ heel: state.heelId, view });
    for (const j of jobs) {
      if (seq !== aiSeq) return;
      const { data } = await sb.functions.invoke('tryon', { body: { design_id: design.id, ...LOOK(state, j) } }).catch(() => ({}));
      if (data?.url) warm(data.url);
    }
  }
  const applyShow = () => {
    viewer.classList.toggle('spinning', spinReady && !showPhoto);
    if (spinReady && !showPhoto) spin.play().catch(() => {});
    else spin.pause();
    viewer.querySelectorAll('[data-show]').forEach((b) => b.classList.toggle('active', !showPhoto));
    if (!showPhoto) viewer.querySelectorAll('[data-pv]').forEach((b) => b.classList.remove('active'));
    else setPv(curView);
    spinNote.classList.toggle('hide', showPhoto);
  };
  // Fit the whole model in the frame. Some videos come letterboxed (9:16 around the 2:3 photo):
  // size the video so the photo part fits the frame exactly and the bars fall outside it.
  function fitSpin() {
    const box = document.getElementById('zoomer');
    if (!spin.videoWidth || !box) return;
    const bw = box.clientWidth;
    const bh = box.clientHeight;
    const contentAspect = aiImg.naturalWidth ? aiImg.naturalHeight / aiImg.naturalWidth : 1.5;
    const ch = Math.min(spin.videoHeight, spin.videoWidth * contentAspect);
    const sc = Math.min(bw / spin.videoWidth, bh / ch);
    const w = spin.videoWidth * sc;
    const h = spin.videoHeight * sc;
    Object.assign(spin.style, { transform: '', width: `${w}px`, height: `${h}px`, left: `${(bw - w) / 2}px`, top: `${(bh - h) / 2}px`, right: 'auto', bottom: 'auto' });
  }
  window.addEventListener('resize', fitSpin);
  new ResizeObserver(fitSpin).observe(viewer);
  async function loadSpin(src, seq, tries) {
    if (seq !== aiSeq) return;
    try {
      const { data } = READY_VIDEO
        ? { data: { status: 'ready', url: READY_VIDEO } }
        : await sb.functions.invoke('turntable', { body: { design_id: design.id, src } });
      if (seq !== aiSeq) return;
      if (data?.status === 'ready' && safeUrl(data.url)) {
        if (spin.src !== safeUrl(data.url)) spin.src = safeUrl(data.url);
        if (spin.readyState < 2) {
          await new Promise((res) => spin.addEventListener('loadeddata', res, { once: true }));
          if (seq !== aiSeq) return;
        }
        note('');
        fitSpin();
        spin.currentTime = 0;
        spin.playbackRate = spin.duration && spin.duration < 7 ? 0.5 : 1;
        spinReady = true;
        viewer.querySelectorAll('[data-show]').forEach((b) => b.classList.remove('loading'));
        // The page opens on the turning model, unless the customer already picked a view.
        if (!touched) {
          stopTurn();
          showPhoto = false;
        }
        updateAvail();
        applyShow();
        return;
      }
      if (data?.status === 'not_ready') kickPrepare(design.id);
    } catch {}
    if (seq === aiSeq) note('');
  }
  const ensureStudio = () => {
    if (!studio) {
      studio = new Studio(stage);
      studio.setAutoRotate(state.rotate);
    }
    return studio;
  };
  const setMode = (m) => {
    mode = m;
    viewer.dataset.mode = m;
    viewer.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('active', b.dataset.mode === m));
    if (m === 'ai') requestAi();
    if (m === '3d') {
      ensureStudio();
      if (lastState.params) studio.update(lastState.params);
    } else if (studio) {
      studio.dispose();
      studio = null;
    }
  };
  // Drag across the video to turn the model by hand.
  let drag = null;
  spin.addEventListener('pointerdown', (e) => {
    if (!spin.duration) return;
    drag = { x: e.clientX, t: spin.currentTime };
    spin.pause();
    spin.setPointerCapture(e.pointerId);
  });
  spin.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const d = spin.duration;
    const t = drag.t - ((e.clientX - drag.x) / spin.clientWidth) * d;
    spin.currentTime = ((t % d) + d) % d;
  });
  const endDrag = () => {
    if (!drag) return;
    drag = null;
    setTimeout(() => !drag && viewer.classList.contains('spinning') && spin.play().catch(() => {}), 1500);
  };
  spin.addEventListener('pointerup', endDrag);
  spin.addEventListener('pointercancel', endDrag);
  const carousel = document.getElementById('carousel');
  if (carousel) {
    carousel.addEventListener('scroll', () => {
      const i = Math.round(Math.abs(carousel.scrollLeft) / carousel.clientWidth);
      viewer.querySelectorAll('.dots i').forEach((dot, k) => dot.classList.toggle('on', k === i));
    });
  }
  // Zoom: double-tap, pinch, mouse wheel or the magnifier button; drag to look around while zoomed.
  const zoomer = document.getElementById('zoomer');
  const aiViewEl = document.getElementById('aiView');
  const zoomBtn = document.getElementById('zoomBtn');
  // The photo always starts just below the control bar, so no button ever covers the model.
  const viewbarEl = viewer.querySelector('.viewbar');
  const placeBelowBar = () => {
    if (viewbarEl) viewer.style.setProperty('--bar-bottom', `${viewbarEl.offsetTop + viewbarEl.offsetHeight + 8}px`);
  };
  placeBelowBar();
  if (viewbarEl) new ResizeObserver(placeBelowBar).observe(viewbarEl);
  const z = { s: 1, x: 0, y: 0 };
  const pts = new Map();
  let pinch = null;
  let pan = null;
  let lastTap = 0;
  const applyZoom = (animate) => {
    const w = aiViewEl.clientWidth;
    const h = aiViewEl.clientHeight;
    z.s = Math.min(4, Math.max(1, z.s));
    z.x = Math.min(0, Math.max(w - w * z.s, z.x));
    z.y = Math.min(0, Math.max(h - h * z.s, z.y));
    zoomer.style.transition = animate ? 'transform .25s ease' : 'none';
    zoomer.style.transform = `translate(${z.x}px, ${z.y}px) scale(${z.s})`;
    viewer.classList.toggle('zoomed', z.s > 1.01);
    zoomBtn?.classList.toggle('active', z.s > 1.01);
    if (z.s > 1.01) spin.pause();
  };
  const zoomAt = (px, py, s2, animate) => {
    z.x = px - ((px - z.x) * s2) / z.s;
    z.y = py - ((py - z.y) * s2) / z.s;
    z.s = s2;
    applyZoom(animate);
  };
  const resetZoom = () => {
    z.s = 1;
    z.x = z.y = 0;
    applyZoom(true);
    if (viewer.classList.contains('spinning')) spin.play().catch(() => {});
  };
  const local = (e) => {
    const r = aiViewEl.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  zoomBtn?.addEventListener('click', () => (z.s > 1.01 ? resetZoom() : zoomAt(aiViewEl.clientWidth / 2, aiViewEl.clientHeight * 0.4, 2.5, true)));
  aiViewEl.addEventListener('wheel', (e) => {
    e.preventDefault();
    const [px, py] = local(e);
    const s2 = Math.min(4, Math.max(1, z.s * Math.exp(-e.deltaY * 0.002)));
    if (s2 <= 1.01) return resetZoom();
    zoomAt(px, py, s2, false);
  }, { passive: false });
  aiViewEl.addEventListener('pointerdown', (e) => {
    pts.set(e.pointerId, local(e));
    const now = Date.now();
    if (pts.size === 1 && now - lastTap < 300) {
      // double tap
      e.stopPropagation();
      lastTap = 0;
      const [px, py] = local(e);
      return z.s > 1.01 ? resetZoom() : zoomAt(px, py, 2.5, true);
    }
    lastTap = now;
    if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), s: z.s };
      pan = null;
      e.stopPropagation();
    } else if (z.s > 1.01) {
      pan = { p: local(e), x: z.x, y: z.y };
      e.stopPropagation();
      aiViewEl.setPointerCapture(e.pointerId);
    }
  }, true);
  aiViewEl.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, local(e));
    if (pinch && pts.size === 2) {
      e.stopPropagation();
      const [a, b] = [...pts.values()];
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      zoomAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.min(4, Math.max(1, (pinch.s * d) / pinch.d)), false);
    } else if (pan) {
      e.stopPropagation();
      const [px, py] = local(e);
      z.x = pan.x + px - pan.p[0];
      z.y = pan.y + py - pan.p[1];
      applyZoom(false);
    }
  }, true);
  const upZoom = (e) => {
    pts.delete(e.pointerId);
    if (pts.size < 2 && pinch) {
      pinch = null;
      if (z.s <= 1.05) resetZoom();
    }
    if (!pts.size) pan = null;
  };
  aiViewEl.addEventListener('pointerup', upZoom, true);
  // Swipe left or right on the model to turn her.
  let swipe = null;
  aiViewEl.addEventListener('pointerdown', (e) => {
    swipe = z.s <= 1.01 && e.isPrimary && frontUrl ? { x: e.clientX, y: e.clientY } : null;
  });
  // While the finger or mouse moves, she turns one pose for every ~60px.
  aiViewEl.addEventListener('pointermove', (e) => {
    if (!swipe || z.s > 1.01 || pts.size > 1) return;
    const dx = e.clientX - swipe.x;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(e.clientY - swipe.y)) {
      touched = true;
      stopTurn();
      hideHint();
      step(dx < 0 ? 1 : -1);
      swipe = { x: e.clientX, y: e.clientY };
    }
  });
  const endSwipe = () => (swipe = null);
  aiViewEl.addEventListener('pointerup', endSwipe);
  aiViewEl.addEventListener('pointercancel', endSwipe);
  aiViewEl.addEventListener('pointerleave', endSwipe);
  aiViewEl.addEventListener('dragstart', (e) => e.preventDefault());
  // A short hint so customers know they can turn her.
  const hint = document.createElement('div');
  hint.className = 'turn-hint';
  hint.textContent = '‹  اسحبي لتلفّي العارضة  ›';
  aiViewEl.appendChild(hint);
  const hideHint = () => hint.classList.add('gone');
  // Arrows on both sides: a plain tap turns her, on any phone or computer.
  for (const [cls, dir, label] of [['turn-prev', -1, '‹'], ['turn-next', 1, '›']]) {
    const btn = document.createElement('button');
    btn.className = 'turn-arrow ' + cls;
    btn.type = 'button';
    btn.setAttribute('aria-label', dir > 0 ? 'لفّي العارضة' : 'لفّي العارضة للجهة الثانية');
    btn.textContent = label;
    btn.addEventListener('pointerdown', (e) => e.stopPropagation(), true);
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      touched = true;
      stopTurn();
      hideHint();
      resetZoom();
      step(dir);
    });
    aiViewEl.appendChild(btn);
  }
  // Older phones without pointer events still get the swipe.
  if (!window.PointerEvent) {
    let tx = null;
    aiViewEl.addEventListener('touchstart', (e) => (tx = e.touches.length === 1 ? e.touches[0].clientX : null), { passive: true });
    aiViewEl.addEventListener('touchend', (e) => {
      if (tx == null) return;
      const dx = e.changedTouches[0].clientX - tx;
      tx = null;
      if (Math.abs(dx) > 40) step(dx < 0 ? 1 : -1);
    });
  }
  setTimeout(hideHint, 6000);
  aiViewEl.addEventListener('pointercancel', upZoom, true);
  // Phone: the details sheet starts low so the whole model shows; tap or drag the handle to open it.
  const tryon = app.querySelector('.tryon');
  const panelEl = app.querySelector('.panel');
  const handle = document.getElementById('sheetHandle');
  if (photos.length) tryon.classList.add('sheet-down');
  const setSheet = (down) => {
    tryon.classList.toggle('sheet-down', down);
    if (down) panelEl.scrollTop = 0;
  };
  handle.addEventListener('click', () => setSheet(!tryon.classList.contains('sheet-down')));
  let sy = null;
  const sheetStart = (e) => {
    if (e.target.closest('input, button:not(#sheetHandle), a, .tabs')) return;
    if (panelEl.scrollTop > 0 && !e.target.closest('#sheetHandle, .title-row')) return;
    sy = e.touches[0].clientY;
  };
  panelEl.addEventListener('touchstart', sheetStart, { passive: true });
  panelEl.addEventListener('touchend', (e) => {
    if (sy === null) return;
    const dy = e.changedTouches[0].clientY - sy;
    sy = null;
    if (dy > 40) setSheet(true);
    else if (dy < -40) setSheet(false);
  });
  // Opening a tab means the customer wants the details.
  app.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => setSheet(false)));
  const hIn = document.getElementById('h');
  const wIn = document.getElementById('w');
  hIn.value = state.height;
  wIn.value = state.weight;

  const refresh = () => {
    if (readySet && !isReady(state.heelId, 'front')) {
      const h = HEELS.find((x) => isReady(x.id, 'front'));
      if (h) {
        state.heelId = h.id;
        app.querySelectorAll('[data-heel]').forEach((x) => x.classList.toggle('active', x.dataset.heel === h.id));
      }
    }
    updateAvail();
    document.getElementById('hv').textContent = `${state.height} سم`;
    document.getElementById('wv').textContent = `${state.weight} كغ`;
    const rec = recommendSize(state.height, state.weight);
    document.getElementById('sizePill').innerHTML = `المقاس المقترح <b>${rec.size}</b> · طول <b>${rec.inches}</b> إنش`;
    localStorage.setItem('abaya-prefs', JSON.stringify({ height: state.height, weight: state.weight, skin2: state.skin, heelId: state.heelId }));
    lastState.params = {
      height: state.height,
      weight: state.weight,
      skin: state.skin,
      design,
      heel: (HEELS.find((h) => h.id === state.heelId) || HEELS[0]).heel,
      length: design.length || 'ankle',
      fit: design.fit,
      sleeve: design.sleeve,
      sheila: state.sheila,
    };
    if (studio) studio.update(lastState.params);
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
  document.getElementById('sheila')?.addEventListener('change', (e) => {
    state.sheila = e.target.checked;
    schedule();
  });
  app.querySelectorAll('.tab').forEach((t) =>
    t.addEventListener('click', () => {
      app.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === t));
      app.querySelectorAll('.tabpane').forEach((p) => p.classList.toggle('active', p.dataset.pane === t.dataset.tab));
    }),
  );
  document.getElementById('rot')?.addEventListener('click', (e) => {
    state.rotate = !state.rotate;
    if (mode !== '3d') setMode('3d');
    studio.setAutoRotate(state.rotate);
    e.currentTarget.classList.toggle('active', state.rotate);
  });
  const copyCode = async () => {
    if (!design.code) return;
    try {
      await navigator.clipboard.writeText(design.code);
    } catch {}
  };
  document.getElementById('codeBtn')?.addEventListener('click', async () => {
    await copyCode();
    toast(`تم نسخ الكود ${design.code}`);
  });
  document.getElementById('order').addEventListener('click', () => {
    copyCode();
    if (design.code) toast(`أرسلي الكود ${design.code} في الرسائل (نسخناه لك)`);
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
  // Changing the body or the styling means the customer wants to see it on the model.
  app.querySelectorAll('.panel input, .panel [data-skin], .panel [data-heel]').forEach((el) =>
    el.addEventListener(el.tagName === 'INPUT' ? 'input' : 'click', () => {
      if (mode === 'photo') setMode('3d');
      else if (mode === 'ai') {
        clearTimeout(aiTimer);
        aiTimer = setTimeout(requestAi, 900);
      }
    }),
  );
  setMode(mode);
  refresh();
}

// ---------------- Admin ----------------
async function renderAdmin() {
  teardown();
  const { data } = await sb.auth.getSession();
  const session = data.session;
  if (!session || session.user.email !== ADMIN_EMAIL) return renderLogin();
  try { localStorage.setItem('rain_admin', '1'); } catch {}

  await loadDesigns();
  // Resume any preparation that stopped (e.g. the browser closed), and refresh the progress.
  const unfinished = designs.filter((d) => d.published && d.photos?.length && !d.prep?.complete);
  unfinished.forEach((d) => kickPrepare(d.id));
  if (unfinished.length) setTimeout(() => location.hash.startsWith('#/admin') && !document.querySelector('.sheet') && renderAdmin(), 30000);
  app.innerHTML = `
    <section class="admin">
      <div class="admin-head">
        <div><p class="eyebrow">لوحة التحكم</p><h2>RAIN Collection</h2></div>
        <div class="row"><button class="btn primary" id="new">+ تصميم جديد</button><button class="btn ghost" id="logout">خروج</button></div>
      </div>
      <div class="stats" id="stats"><p class="muted">جاري تحميل إحصائيات الزوار…</p></div>
      <h3 class="admin-sub">التصاميم</h3>
      <div class="admin-list">${
        designs
          .map(
            (d) => `<div class="admin-item">
          <div class="thumb" style="--c:${safeColor(d.color)}">${adminThumb(d) ? `<img src="${esc(adminThumb(d))}" alt="">` : silhouette(d)}</div>
          <div class="meta"><b>${d.code ? `<span class="code">${esc(d.code)}</span> ` : ''}${esc(d.name)}</b><span>${d.price != null ? esc(d.price) + ' ر.ع' : 'بدون سعر'} · ${esc(LABELS.fit[d.fit] || '')}</span>${d.published ? '' : '<span class="prep off">النشر موقوف، ما تظهر للعملاء</span>'}${d.published && d.photos?.length ? `<span class="prep ${d.prep?.complete ? 'ok' : ''}">${d.prep?.complete ? 'منشورة في الموقع ✓' : `قيد التجهيز، مخفية عن العملاء لين تجهز${d.prep ? ` · ${d.prep.img}/${d.prep.imgTotal} صور${d.prep.vidTotal ? ` · ${d.prep.vid}/${d.prep.vidTotal} فيديو` : ''}` : '…'}`}</span>` : ''}</div>
          <div class="row"><button class="btn small ${d.published ? '' : 'primary'}" data-pub="${esc(d.id)}">${d.published ? 'إيقاف النشر' : 'نشر'}</button><button class="btn small" data-edit="${esc(d.id)}">تعديل</button><button class="btn small danger" data-del="${esc(d.id)}">حذف</button></div>
        </div>`,
          )
          .join('') || '<p class="empty">لا توجد تصاميم.</p>'
      }</div>
    </section>`;
  loadStats(30);
  document.getElementById('logout').addEventListener('click', async () => {
    await sb.auth.signOut();
    try { localStorage.removeItem('rain_admin'); } catch {}
    location.hash = '#/';
  });
  document.getElementById('new').addEventListener('click', () => openEditor(null));
  // Publish or hide an abaya with one tap. Hiding keeps everything prepared, so publishing again costs nothing.
  app.querySelectorAll('[data-pub]').forEach((b) =>
    b.addEventListener('click', async () => {
      const d = designs.find((x) => x.id === b.dataset.pub);
      if (!d) return;
      b.disabled = true;
      const { error } = await sb.from('designs').update({ published: !d.published }).eq('id', d.id);
      if (error) {
        b.disabled = false;
        return toast('تعذر الحفظ');
      }
      toast(d.published ? 'انخفت عن العملاء' : d.prep?.complete || !d.photos?.length ? 'انشرت في الموقع' : 'بتنزل في الموقع أول ما تجهز');
      renderAdmin();
    }),
  );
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

const regionName = (() => {
  try {
    const dn = new Intl.DisplayNames(['ar'], { type: 'region' });
    return (code, fallback) => (code ? dn.of(code) || fallback : fallback) || 'غير معروف';
  } catch {
    return (code, fallback) => fallback || code || 'غير معروف';
  }
})();
// Arabic names for the Gulf regions the location service returns in Latin letters.
const AR_REGIONS = [
  [/masq|muscat/i, 'مسقط'], [/dhofar|zufar|ẓufar/i, 'ظفار'], [/musandam/i, 'مسندم'], [/buraym|buraimi/i, 'البريمي'],
  [/da(kh|ḩ|h)il/i, 'الداخلية'], [/north.*bat|bat.*north|shamal.*bat|bat.*sham/i, 'شمال الباطنة'],
  [/south.*bat|bat.*south|janub.*bat|bat.*jan/i, 'جنوب الباطنة'], [/north.*shar|shar.*north|shar.*sham/i, 'شمال الشرقية'],
  [/south.*shar|shar.*south|shar.*jan/i, 'جنوب الشرقية'], [/dhahira|ẓāhirah|zahir/i, 'الظاهرة'], [/wust/i, 'الوسطى'],
  [/abu dhabi/i, 'أبوظبي'], [/dubai/i, 'دبي'], [/sharjah/i, 'الشارقة'], [/ajman/i, 'عجمان'], [/ras al/i, 'رأس الخيمة'],
  [/fujairah/i, 'الفجيرة'], [/umm al/i, 'أم القيوين'], [/riyadh/i, 'الرياض'], [/makkah|mecca/i, 'مكة'],
  [/eastern province|ash sharqiyah/i, 'الشرقية'], [/doha/i, 'الدوحة'], [/kuwait|al asimah/i, 'العاصمة'],
];
AR_REGIONS.push(
  [/^sohar/i, 'صحار'], [/^salal/i, 'صلالة'], [/^nizwa/i, 'نزوى'], [/^sur$/i, 'صور'], [/seeb/i, 'السيب'], [/^ibri/i, 'عبري'],
  [/rustaq/i, 'الرستاق'], [/^barka/i, 'بركاء'], [/^bawshar|^bausher/i, 'بوشر'], [/^ibra/i, 'إبراء'], [/^khasab/i, 'خصب'],
);
const plain = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const arRegion = (name) => (name && AR_REGIONS.find(([re]) => re.test(plain(name)))?.[1]) || name;
const flag = (cc) => (cc && /^[A-Z]{2}$/i.test(cc) ? String.fromCodePoint(...[...cc.toUpperCase()].map((c) => 0x1f1a5 + c.charCodeAt(0))) : '🌐');
const num = (n) => Number(n || 0).toLocaleString('ar');

async function loadStats(days) {
  const box = document.getElementById('stats');
  if (!box) return;
  const { data: st, error } = await sb.rpc('visit_stats', { days });
  if (!document.body.contains(box)) return;
  if (error || !st) {
    box.innerHTML = '<p class="muted">تعذر تحميل الإحصائيات.</p>';
    return;
  }
  const bars = (rows, label) => {
    const max = Math.max(1, ...rows.map((r) => r.n));
    return rows.length
      ? rows.map((r) => `<li><span class="lbl">${label(r)}</span><span class="bar"><i style="width:${Math.round((r.n / max) * 100)}%"></i></span><b>${num(r.n)}</b></li>`).join('')
      : '<li class="muted">لا يوجد زوار بعد.</li>';
  };
  // Last 14 days, filling the days with no visits.
  const byDay = Object.fromEntries((st.daily || []).map((r) => [r.d, r.n]));
  const days14 = [...Array(14)].map((_, i) => {
    const d = new Date(Date.now() + 4 * 3600e3 - (13 - i) * 86400e3).toISOString().slice(0, 10);
    return { d, n: byDay[d] || 0 };
  });
  const dmax = Math.max(1, ...days14.map((r) => r.n));
  const dev = st.devices || {};
  const devTotal = Object.values(dev).reduce((a, b) => a + b, 0) || 1;
  const pct = (k) => Math.round(((dev[k] || 0) / devTotal) * 100);
  box.innerHTML = `
    <div class="stats-head"><h3>الزوار</h3>
      <div class="seg">${[7, 30, 90].map((d) => `<button data-days="${d}" class="${d === days ? 'active' : ''}">${num(d)} يوم</button>`).join('')}</div></div>
    <div class="kpis">
      <div><span>اليوم</span><b>${num(st.today)}</b></div>
      <div><span>آخر 7 أيام</span><b>${num(st.week)}</b></div>
      <div><span>آخر ${num(days)} يوم</span><b>${num(st.period)}</b></div>
      <div><span>مشاهدات الصفحات</span><b>${num(st.views)}</b></div>
    </div>
    <div class="spark" title="الزوار يومياً، آخر ١٤ يوم">${days14
      .map((r) => `<i style="height:${Math.max(3, Math.round((r.n / dmax) * 100))}%" title="${r.d}: ${r.n}"></i>`)
      .join('')}</div>
    <div class="stat-grid">
      <div><h4>الدول</h4><ul class="rank">${bars(st.countries || [], (r) => `${flag(r.code)} ${esc(regionName(r.code, r.name))}`)}</ul></div>
      <div><h4>المناطق والمدن</h4><ul class="rank">${bars(st.regions || [], (r) => `${flag(r.code)} ${esc(arRegion(r.region))}${r.city && arRegion(r.city) !== arRegion(r.region) ? ` <small>· ${esc(arRegion(r.city))}</small>` : ''}`)}</ul></div>
      <div><h4>أكثر العبايات مشاهدة</h4><ul class="rank">${bars(st.designs || [], (r) => {
        const d = designs.find((x) => x.id === r.id);
        return d ? `${d.code ? `<span class="code">${esc(d.code)}</span> ` : ''}${esc(d.name)}` : 'تصميم محذوف';
      })}</ul></div>
      <div><h4>الأجهزة</h4><ul class="rank">${bars(
        [['mobile', 'جوال'], ['desktop', 'كمبيوتر'], ['tablet', 'تابلت']].map(([k, l]) => ({ k, l, n: dev[k] || 0 })).filter((r) => r.n),
        (r) => `${r.l} <small>${pct(r.k)}%</small>`,
      )}</ul></div>
    </div>
    <p class="muted small">الزائر يُحسب مرة وحدة مهما فتح صفحات. زياراتك أنت من هذا الجهاز ما تنحسب.</p>`;
  box.querySelectorAll('[data-days]').forEach((b) => b.addEventListener('click', () => loadStats(+b.dataset.days)));
}

function renderLogin() {
  app.innerHTML = `
    <section class="login">
      <form class="glass" id="loginForm">
        <img class="brand-img" src="brand/logo-ink.png" alt="RAIN Collection">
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
  d = d || { name: '', description: '', price: '', color: '#0d0d0f', accent: '#c9a45c', pattern: 'plain', fit: 'flowing', sleeve: 'wide', length: 'ankle', published: true, photos: [], sheer_sleeves: false, spin360: true, model_height: 160, model_weight: 44, model_heel: 'black7' };
  const opts = (map, cur) => Object.entries(map).map(([k, v]) => `<option value="${k}" ${k === cur ? 'selected' : ''}>${v}</option>`).join('');
  const sheet = document.createElement('div');
  sheet.className = 'sheet-wrap';
  sheet.innerHTML = `
    <div class="sheet">
      <div class="sheet-head"><h3>${isNew ? 'تصميم جديد' : 'تعديل التصميم'}</h3><button class="icon-btn" data-close>✕</button></div>
      <div class="editor">
        <div class="preview" id="preview"></div>
        <form id="ed" class="form">
          <label class="upload">
            <input name="photos" type="file" accept="image/*" multiple>
            <div class="upload-box"><b>📷 صور العباية</b><span>ارفع صورة أو أكثر، والبرنامج يطلع اللون والقماش والأكمام بنفسه</span></div>
          </label>
          <div class="photo-strip" id="strip"></div>
          <label class="upload small">
            <input name="back" type="file" accept="image/*">
            <div class="upload-box"><b>صورة ظهر العباية (اختياري)</b><span>عشان يطلع الخلف بتفاصيله الصحيحة لما تلفّ العارضة</span></div>
          </label>
          <div class="photo-strip" id="backStrip">${safeUrl(d.back_photo) ? `<img src="${esc(safeUrl(d.back_photo))}" alt="">` : ''}</div>
          <p class="auto-note" id="autoNote"></p>
          <div class="two">
            <label class="input"><span>اسم التصميم</span><input name="name" required value="${esc(d.name)}"></label>
            <label class="input"><span>الكود</span><input name="code" placeholder="تلقائي" value="${esc(d.code || '')}" maxlength="20"></label>
          </div>
          <div class="two">
            <label class="input"><span>السعر (ر.ع)</span><input name="price" type="number" step="0.5" min="0" inputmode="decimal" value="${esc(d.price ?? '')}"></label>
            <label class="input"><span>الطول</span><select name="length">${opts(LABELS.length, d.length || 'ankle')}</select></label>
          </div>
          <label class="input"><span>الوصف (اختياري)</span><textarea name="description" rows="2">${esc(d.description || '')}</textarea></label>
          <details class="manual">
            <summary>تعديل يدوي (اختياري)</summary>
            <div class="two">
              <label class="input"><span>اللون الأساسي</span><input name="color" type="color" value="${safeColor(d.color)}"></label>
              <label class="input"><span>لون الحواف</span><input name="accent" type="color" value="${safeColor(d.accent, '#c9a45c')}"></label>
            </div>
            <label class="input"><span>النقشة المرسومة</span><select name="pattern">${opts(LABELS.pattern, d.pattern)}</select></label>
            <div class="two">
              <label class="input"><span>القَصّة</span><select name="fit">${opts(LABELS.fit, d.fit)}</select></label>
              <label class="input"><span>الأكمام</span><select name="sleeve">${opts(LABELS.sleeve, d.sleeve)}</select></label>
            </div>
            <label class="toggle"><input type="checkbox" name="sheer_sleeves" ${d.sheer_sleeves ? 'checked' : ''}><span></span>أكمام شفافة</label>
            <label class="toggle"><input type="checkbox" name="clear_fabric"><span></span>استخدم اللون فقط بدون قماش الصورة</label>
          </details>
          <div class="field-label">العارضة (ثابتة لهذي العباية، يشوفها كل العملاء)</div>
          <div class="three">
            <label class="input"><span>الطول (سم)</span><input name="model_height" type="number" min="140" max="190" step="1" inputmode="numeric" value="${esc(d.model_height ?? 160)}"></label>
            <label class="input"><span>الوزن (كغ)</span><input name="model_weight" type="number" min="38" max="130" step="1" inputmode="numeric" value="${esc(d.model_weight ?? 44)}"></label>
            <label class="input"><span>الجوتي</span><select name="model_heel">${HEELS.map((h) => `<option value="${h.id}" ${(d.model_heel || 'black7') === h.id ? 'selected' : ''}>${h.name}${h.heel ? ` ${h.heel.heel_cm} سم` : ''}</option>`).join('')}</select></label>
          </div>
          <label class="toggle"><input type="checkbox" name="spin360" ${d.spin360 ? 'checked' : ''}><span></span>فيديو ٣٦٠° (العارضة تلف، 6 رصيد مرة وحدة)</label>
          <label class="toggle"><input type="checkbox" name="published" ${d.published ? 'checked' : ''}><span></span>منشور للعملاء</label>
          <button class="btn primary wide" type="submit">حفظ</button>
        </form>
      </div>
    </div>`;
  document.body.appendChild(sheet);
  requestAnimationFrame(() => sheet.classList.add('open'));
  const form = sheet.querySelector('#ed');
  const strip = sheet.querySelector('#strip');
  const note = sheet.querySelector('#autoNote');
  const preview = new Studio(sheet.querySelector('#preview'), { compact: true });
  preview.setAutoRotate(true);
  // New uploads waiting to be saved.
  const pending = { photos: null, body: null, sleeve: undefined, back: null };
  form.back.addEventListener('change', async () => {
    const file = form.back.files[0];
    if (!file) return;
    pending.back = await shrink(await loadFileImage(file));
    sheet.querySelector('#backStrip').innerHTML = `<img src="${esc(URL.createObjectURL(pending.back))}" alt="">`;
  });
  const local = { photos: null, body: null, sleeve: undefined };
  const showStrip = (urls) => {
    strip.innerHTML = urls.map((u) => `<img src="${esc(safeUrl(u))}" alt="">`).join('');
  };
  showStrip(d.photos || []);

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
      ...(String(f.get('code') || '').trim() ? { code: String(f.get('code')).trim().toUpperCase() } : {}),
      sheer_sleeves: f.get('sheer_sleeves') === 'on',
      spin360: f.get('spin360') === 'on',
      model_height: Math.min(190, Math.max(140, Number(f.get('model_height')) || 160)),
      model_weight: Math.min(130, Math.max(38, Number(f.get('model_weight')) || 44)),
      model_heel: HEELS.some((h) => h.id === f.get('model_heel')) ? f.get('model_heel') : 'black7',
      published: f.get('published') === 'on',
    };
  };
  const fabricUrls = () => {
    if (form.clear_fabric.checked) return { image_url: null, sleeve_url: null };
    return {
      image_url: local.body || d.image_url || null,
      sleeve_url: local.sleeve !== undefined ? local.sleeve : d.sleeve_url || null,
    };
  };
  const syncPreview = () => {
    const v = read();
    preview.update({ height: 165, weight: 60, design: { ...v, ...fabricUrls() }, heel: HEELS[1].heel, length: v.length, sheila: true, skin: SKIN_TONES.ivory });
  };
  form.addEventListener('input', (e) => {
    if (e.target.name !== 'photos') syncPreview();
  });
  form.photos.addEventListener('change', async () => {
    const files = [...form.photos.files];
    if (!files.length) return;
    note.textContent = 'جارٍ قراءة الصورة…';
    try {
      const imgs = await Promise.all(files.map(loadFileImage));
      pending.photos = await Promise.all(imgs.map((im) => shrink(im)));
      local.photos = pending.photos.map((b) => URL.createObjectURL(b));
      showStrip(local.photos);
      const a = await analyzeAbaya(imgs[0]);
      pending.body = a.bodyCrop;
      pending.sleeve = a.sleeveCrop;
      local.body = URL.createObjectURL(a.bodyCrop);
      local.sleeve = a.sleeveCrop ? URL.createObjectURL(a.sleeveCrop) : null;
      form.color.value = a.color;
      form.accent.value = a.accent;
      form.pattern.value = 'plain';
      form.sheer_sleeves.checked = a.sheer;
      form.clear_fabric.checked = false;
      note.innerHTML = `تم: اللون <i style="background:${safeColor(a.color)}"></i> · قماش الجسم من الصورة${a.sleeveCrop ? ' · قماش أكمام مختلف' : ''}${a.sheer ? ' (شفاف)' : ''}`;
      if (!form.name.value) form.name.value = files[0].name.replace(/\.[^.]+$/, '').slice(0, 40);
      syncPreview();
    } catch (err) {
      console.error(err);
      note.textContent = 'تعذر قراءة الصورة، جرّب صورة ثانية';
    }
  });
  syncPreview();
  const close = () => {
    preview.dispose();
    sheet.classList.remove('open');
    setTimeout(() => sheet.remove(), 300);
  };
  sheet.querySelector('[data-close]').addEventListener('click', close);
  const upload = async (blob) => {
    const path = `${crypto.randomUUID()}.jpg`;
    const up = await sb.storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg', upsert: false });
    if (up.error) throw up.error;
    return sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
  };
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    btn.textContent = 'جارٍ الحفظ…';
    try {
      const v = read();
      if (pending.photos) v.photos = await Promise.all(pending.photos.map(upload));
      if (pending.back) v.back_photo = await upload(pending.back);
      if (form.clear_fabric.checked) {
        v.image_url = null;
        v.sleeve_url = null;
      } else {
        if (pending.body) v.image_url = await upload(pending.body);
        if (pending.sleeve !== undefined) v.sleeve_url = pending.sleeve ? await upload(pending.sleeve) : null;
      }
      if (pending.photos) v.cover_url = null;
      // Anything that changes how the model looks: everything gets prepared again (once) on the server.
      const lookChanged =
        v.spin360 !== !!d.spin360 ||
        v.length !== d.length ||
        v.model_height !== (d.model_height ?? 160) ||
        v.model_weight !== (d.model_weight ?? 44) ||
        v.model_heel !== (d.model_heel || 'black7');
      if (pending.photos || isNew || lookChanged) {
        v.prep = null;
        v.prep_lock = null;
      }
      const res = isNew
        ? await sb.from('designs').insert(v).select('id').single()
        : await sb.from('designs').update(v).eq('id', d.id).select('id').single();
      if (res.error) throw res.error;
      if (v.published && !v.prep) {
        kickPrepare(res.data.id);
        toast('تم الحفظ، والنظام يجهز صور العارضة الحين (أمام وجنب وخلف، حوالي دقيقتين)');
      } else toast('تم الحفظ');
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
  trackVisit(path);
  if (path.startsWith('/try/')) return renderTry(decodeURIComponent(path.slice(5)), query);
  if (path.startsWith('/admin')) return renderAdmin();
  return renderHome();
}
window.addEventListener('hashchange', route);
route();

// Keep bodyMetrics referenced for debugging in the console.
window.__abaya = { bodyMetrics };
