'use strict';
const CFG = window.CONTACT_CONFIG, app = document.getElementById('app');
const METRICS = [
  { name: '血壓', unit: 'mmHg', keys: ['收縮壓', '舒張壓'] }, { name: '脈搏', unit: '次/分', keys: ['脈搏'] },
  { name: '體溫', unit: '°C', keys: ['體溫'] }, { name: '血氧', unit: '%', keys: ['血氧'] },
  { name: '體重', unit: '公斤', keys: ['體重'] }, { name: '血糖', unit: 'mg/dL', keys: ['血糖'] }
];
const COLORS = ['var(--c1)', 'var(--c2)'];
const S = { me: null, role: 'family', elder: '', tab: 'day', date: '', range: 30, feed: null, req: 0 };
const photoCache = new Map();

/* ---------- 畫面工具：文字一律用 textContent 放入 ---------- */
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k in el && k !== 'list' && !k.startsWith('aria')) el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...kids.flat(Infinity).filter(k => k !== null && k !== undefined && k !== false));
  return el;
}
function svg(tag, attrs, text) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const k in attrs) el.setAttribute(k, attrs[k]);
  if (text !== undefined) el.textContent = text;
  return el;
}
let msgTimer;
function say(text) {
  const m = document.getElementById('msg');
  m.textContent = text; m.hidden = false;
  clearTimeout(msgTimer); msgTimer = setTimeout(() => { m.hidden = true; }, 4000);
}
const money = n => n.toLocaleString('zh-TW') + ' 元';
const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const showDay = d => { const x = new Date(d + 'T00:00:00Z'); return `${x.getUTCMonth() + 1}月${x.getUTCDate()}日（${'日一二三四五六'[x.getUTCDay()]}）`; };
const showMonth = m => `${m.slice(0, 4) - 1911}年${Number(m.slice(5))}月`;
const nowTime = () => new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit' });

/* ---------- 與後端溝通 ---------- */
async function api(action, data) {
  let out;
  try {
    const res = await fetch(CFG.api, { method: 'POST', body: JSON.stringify({ ...data, action, idToken: liff.getIDToken() }) });
    out = await res.json();
  } catch (e) { throw new Error('連線失敗，請檢查網路後再試'); }
  if (out.ok) { sessionStorage.removeItem('relogin'); return out.data; }
  if (out.code === 'LOGIN' && !sessionStorage.getItem('relogin')) {
    sessionStorage.setItem('relogin', '1');
    liff.logout(); location.reload();
    return new Promise(() => {});
  }
  throw new Error(out.message);
}
// 送出期間鎖住按鈕，避免重複送出。
async function busy(btn, label, fn) {
  const old = btn.textContent;
  btn.disabled = true; btn.textContent = label;
  try { await fn(); } catch (e) { say(e.message); } finally { btn.disabled = false; btn.textContent = old; }
}

async function start() {
  if (!CFG.liffId || !CFG.api) return fatal('系統還沒設定完成。');
  try {
    await liff.init({ liffId: CFG.liffId, withLoginOnExternalBrowser: true });
    if (!liff.isLoggedIn()) return;
    S.me = await api('me');
    enter();
  } catch (e) { fatal(e.message); }
}
function fatal(text) {
  app.replaceChildren(h('div', { class: 'card stack' }, h('p', { class: 'err' }, text), h('button', { onclick: () => location.reload() }, '重新載入')));
}
function enter() {
  if (!S.me.staff && !S.me.elders.length) return bindView();
  S.role = S.me.staff ? 'staff' : 'family';
  pickElder(list()[0]?.id);
}
const list = () => S.role === 'staff' ? S.me.staffElders : S.me.elders;

function bindView(cancel) {
  const code = h('input', { id: 'code', autocomplete: 'off', autocapitalize: 'characters', maxLength: 8 }), name = h('input', { id: 'name', maxLength: 20 });
  const agree = h('input', { type: 'checkbox', id: 'agree' });
  app.replaceChildren(h('form', { class: 'card stack', onsubmit: e => {
    e.preventDefault();
    busy(e.submitter || e.target.querySelector('.go'), '綁定中…', async () => {
      S.me = await api('bind', { code: code.value, name: name.value, agree: agree.checked });
      say('綁定完成'); enter();
    });
  } },
  h('h2', {}, '綁定身分'), h('p', {}, '請輸入中心給你的 8 碼綁定碼。'),
  h('label', {}, '綁定碼', code), h('label', {}, '你的稱呼（例如：王小姐、女兒）', name),
  h('label', { class: 'ck' }, agree, '我同意中心為了提供聯絡簿服務，使用我的 LINE 識別碼和稱呼。'),
  h('button', { class: 'go' }, '完成綁定'), cancel && h('button', { type: 'button', onclick: draw }, '返回')));
}

async function pickElder(id) {
  S.elder = id; S.feed = null; draw();
  if (id) await refresh();
}
async function refresh() {
  const n = ++S.req;
  try {
    const f = await api('feed', { elder: S.elder });
    if (n !== S.req) return;
    S.feed = f; S.date = S.date || f.today; draw();
  } catch (e) { if (n === S.req) { if (S.feed) say(e.message); else fatal(e.message); } }
}

/* ---------- 主畫面 ---------- */
function draw() {
  const els = list(), both = S.me.staff && S.me.elders.length > 0, tabs = [['day', '今天'], ['health', '健康數據'], ['bill', '帳單']];
  const top = h('div', { class: 'card stack' },
    both && h('div', { class: 'seg' }, [['staff', '員工填寫'], ['family', '家屬畫面']].map(([r, t]) =>
      h('button', { 'aria-pressed': String(S.role === r), onclick: () => { S.role = r; pickElder(list().some(e => e.id === S.elder) ? S.elder : list()[0]?.id); } }, t))),
    els.length > 1 ? h('label', {}, '長輩', h('select', { id: 'elder', onchange: e => pickElder(e.target.value) }, els.map(e => h('option', { value: e.id, selected: e.id === S.elder }, e.name))))
      : h('h2', { style: 'margin:0' }, els[0]?.name || '目前沒有啟用的個案'),
    h('div', { class: 'seg' }, tabs.map(([k, t]) => h('button', { 'aria-pressed': String(S.tab === k), onclick: () => { S.tab = k; draw(); } }, t))));
  const more = h('button', { onclick: () => bindView(true) }, '輸入另一組綁定碼');
  if (!S.feed) return app.replaceChildren(top, els.length ? h('p', { class: 'card', role: 'status' }, '載入中…') : '', more);
  const view = { day: dayView, health: healthView, bill: billView }[S.tab]();
  app.replaceChildren(top, ...view, more);
  app.querySelectorAll('.chart').forEach(c => c.plot && c.plot());
  loadPhotos();
}

function dayNav() {
  const min = addDays(S.feed.today, -89), go = n => () => { S.date = addDays(S.date, n); draw(); };
  return h('div', { class: 'card day' },
    h('button', { 'aria-label': '前一天', disabled: S.date <= min, onclick: go(-1) }, '◀'),
    h('b', {}, showDay(S.date) + (S.date === S.feed.today ? ' 今天' : '')),
    h('button', { 'aria-label': '後一天', disabled: S.date >= S.feed.today, onclick: go(1) }, '▶'));
}
function photoGrid(photos) {
  return h('div', { class: 'ph' }, photos.map(p => h('figure', {},
    h('button', { 'data-photo': p.id, 'aria-label': '放大照片' + (p.caption ? '：' + p.caption : ''), onclick: () => openPhoto(p.id) }),
    p.caption && h('figcaption', {}, p.caption),
    S.role === 'staff' && removeBtn('removePhoto', p.id, '這張照片'))));
}
function removeBtn(action, id, what) {
  let armed = false;
  return h('button', { style: 'aspect-ratio:auto;background:none', onclick: e => {
    if (!armed) { armed = true; e.target.textContent = '再按一次確認移除'; setTimeout(() => { armed = false; e.target.textContent = '移除'; }, 4000); return; }
    busy(e.target, '移除中…', async () => { await api(action, { id }); say('已移除' + what); await refresh(); });
  } }, '移除');
}
async function loadPhotos() {
  const paint = () => app.querySelectorAll('[data-photo]').forEach(b => {
    const src = photoCache.get(b.dataset.photo);
    if (src && !b.firstChild) b.append(h('img', { src, alt: '' }));
    else if (src === '') b.textContent = '照片讀取失敗';
  });
  paint();
  const need = [...app.querySelectorAll('[data-photo]')].map(b => b.dataset.photo).filter(id => !photoCache.has(id));
  for (let i = 0; i < need.length; i += 4) {
    const ids = need.slice(i, i + 4).filter(id => !photoCache.has(id));
    if (!ids.length) continue;
    ids.forEach(id => photoCache.set(id, null));
    try {
      const got = await api('photos', { ids });
      ids.forEach(id => { const p = got.find(x => x.id === id); photoCache.set(id, p && p.data ? 'data:image/jpeg;base64,' + p.data : ''); });
    } catch (e) { ids.forEach(id => photoCache.delete(id)); say(e.message); return; }
    paint();
  }
}
function openPhoto(id) {
  const src = photoCache.get(id), d = document.getElementById('viewer');
  if (!src) return;
  d.querySelector('img').src = src; d.querySelector('button').onclick = () => d.close(); d.showModal();
}

function dayView() {
  const note = S.feed.notes.find(n => n.date === S.date), photos = S.feed.photos.filter(p => p.date === S.date);
  const isToday = S.date === S.feed.today, title = isToday ? '今天老師的話' : '老師的話';
  if (S.role === 'staff') return [dayNav(), noteForm(note), photoForm(photos)];
  return [dayNav(),
    h('section', { class: 'card' }, h('h2', {}, title), note ? h('p', { class: 'say' }, note.text) : h('p', { class: 's' }, isToday ? '今天的內容還沒送出。' : '這天沒有內容。')),
    h('section', { class: 'card' }, h('h2', {}, '照片'), photos.length ? photoGrid(photos) : h('p', { class: 's' }, '這天沒有照片。'))];
}

/* ---------- 員工填寫 ---------- */
function noteForm(note) {
  const t = h('textarea', { id: 'note', maxLength: 1000, value: note ? note.text : '' });
  const key = S.elder + S.date, send = (ok, msg) => e => busy(e.target, '儲存中…', async () => {
    await api('saveNote', { elder: S.elder, date: S.date, text: t.value, send: ok }); drafts.delete(key); say(msg); await refresh();
  });
  if (drafts.has(key)) t.value = drafts.get(key);
  t.addEventListener('input', () => drafts.set(key, t.value));
  return h('section', { class: 'card stack' }, h('h2', { style: 'margin:0' }, '老師的話'),
    h('p', { class: 's' }, note ? (note.sent ? `已送出，家屬看得到（${note.at.slice(5, 16)} ${note.by}）` : '草稿，家屬看不到') : '還沒填'),
    h('label', {}, '內容', t),
    h('div', { class: 'row' }, h('button', { class: 'go', onclick: send(true, '已送出') }, note?.sent ? '更新內容' : '送出給家屬'), !note?.sent && h('button', { onclick: send(false, '已存草稿') }, '存草稿')));
}
const drafts = new Map();

function photoForm(photos) {
  const file = h('input', { type: 'file', accept: 'image/*', multiple: true, id: 'photo' }), cap = h('input', { id: 'caption', maxLength: 60 });
  const checks = S.me.staffElders.map(e => [e.id, h('input', { type: 'checkbox', checked: e.id === S.elder }), e.name]);
  return h('section', { class: 'card stack' }, h('h2', { style: 'margin:0' }, '照片'), photos.length ? photoGrid(photos) : h('p', { class: 's' }, '這天還沒有照片。'),
    h('label', {}, '選照片（可多選）', file), h('label', {}, '說明（可不填）', cap),
    h('details', {}, h('summary', {}, '給哪些長輩的家屬看'), checks.map(([, c, n]) => h('label', { class: 'ck' }, c, n)), h('p', { class: 's' }, '合照會讓勾選的每一家都看到，請先確認其他長輩的家屬同意。')),
    h('button', { class: 'go', onclick: e => busy(e.target, '上傳中…', async () => {
      const files = [...file.files], elders = checks.filter(c => c[1].checked).map(c => c[0]), date = S.date, caption = cap.value;
      if (!files.length) throw new Error('請先選照片');
      if (!elders.length) throw new Error('請選擇照片要給誰看');
      let done = 0;
      try {
        for (const f of files) { e.target.textContent = `上傳中 ${done + 1}/${files.length}`; await api('addPhoto', { elders, date, caption, data: await shrink(f) }); done++; }
      } catch (err) { if (done) await refresh(); throw new Error(`上傳了 ${done} 張，其餘失敗：${err.message}`); }
      say(`已上傳 ${done} 張，家屬看得到`); await refresh();
    }) }, '上傳照片'));
}
// 縮到長邊 1280 再上傳，也會去掉拍攝地點等資訊。
async function shrink(file) {
  const url = URL.createObjectURL(file), img = new Image();
  try {
    img.src = url;
    try { await img.decode(); } catch (e) { throw new Error('這張照片的格式無法讀取'); }
    const k = Math.min(1, 1280 / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    let data;
    for (const q of [.82, .7, .55]) { data = c.toDataURL('image/jpeg', q).split(',')[1]; if (data.length < 900000) break; }
    return data;
  } finally { URL.revokeObjectURL(url); }
}

function vitalForm() {
  const date = h('input', { type: 'date', id: 'vdate', value: S.feed.today, max: S.feed.today, min: addDays(S.feed.today, -89) }), time = h('input', { type: 'time', id: 'vtime', value: nowTime() });
  const inputs = METRICS.flatMap(m => m.keys.map(k => [k, h('input', { id: 'v-' + k, inputMode: 'decimal', autocomplete: 'off' }), m.unit]));
  return h('form', { class: 'card stack', onsubmit: e => {
    e.preventDefault();
    busy(e.target.querySelector('.go'), '儲存中…', async () => {
      await api('addVital', { elder: S.elder, date: date.value, time: time.value, values: Object.fromEntries(inputs.map(i => [i[0], i[1].value.trim()])) });
      say('已儲存，家屬看得到'); await refresh();
    });
  } }, h('h2', { style: 'margin:0' }, '新增量測'), h('p', { class: 's' }, '只填有量的項目。'),
  h('div', { class: 'g2' }, h('label', {}, '日期', date), h('label', {}, '時間', time), inputs.map(([k, i, u]) => h('label', {}, `${k} ${u}`, i))), h('button', { class: 'go' }, '儲存'));
}

/* ---------- 健康數據圖 ---------- */
function healthView() {
  const from = addDays(S.feed.today, 1 - S.range), vs = S.feed.vitals.filter(v => v.date >= from).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const charts = METRICS.map(m => [m, vs.filter(v => m.keys.every(k => k in v.values))]).filter(x => x[1].length);
  const body = h('section', { class: 'card' }, h('h2', {}, '健康數據圖'),
    h('div', { class: 'seg', style: 'margin-bottom:14px' }, [7, 30, 90].map(n => h('button', { 'aria-pressed': String(S.range === n), onclick: () => { S.range = n; draw(); } }, `近 ${n} 天`))),
    charts.length ? charts.map(([m, rows]) => chart(m, rows, from)) : h('p', { class: 's' }, '這段期間沒有量測紀錄。'),
    charts.length ? h('details', {}, h('summary', {}, '看全部數字'), [...vs].reverse().map(v => h('div', { class: 'li' },
      h('span', {}, `${showDay(v.date)} ${v.time}`, h('br'), h('span', { class: 's' }, METRICS.filter(m => m.keys.every(k => k in v.values)).map(m => `${m.name} ${m.keys.map(k => v.values[k]).join('/')} ${m.unit}`).join('，'))),
      S.role === 'staff' ? h('span', {}, removeBtn('removeVital', v.id, '這筆數據')) : h('span')))) : '',
    h('p', { class: 's' }, '數據僅供參考，身體不適請就醫。'));
  return S.role === 'staff' ? [vitalForm(), body] : [body];
}
function chart(m, rows, from) {
  const tip = h('p', { class: 'tip', 'aria-live': 'polite' }), g = svg('svg', { role: 'img', tabindex: 0, 'aria-label': `${m.name}折線圖，${rows.length} 筆` });
  const box = h('div', { class: 'chart' }, h('h3', {}, `${m.name}（${m.unit}）`), tip, g);
  const t = r => Date.parse(r.date + 'T' + r.time + 'Z'), t0 = Date.parse(from + 'T00:00Z'), t1 = Date.parse(addDays(S.feed.today, 1) + 'T00:00Z');
  const all = rows.flatMap(r => m.keys.map(k => r.values[k])), lo0 = Math.min(...all), hi0 = Math.max(...all);
  const step = [.5, 1, 2, 5, 10, 20, 50, 100].find(s => Math.ceil(hi0 / s + .2) - Math.floor(lo0 / s - .2) <= 4) || 200;
  const lo = Math.floor(lo0 / step - .2) * step, hi = Math.ceil(hi0 / step + .2) * step;
  let cur = rows.length - 1, hair, dots;
  const show = i => {
    cur = i; const r = rows[i];
    tip.replaceChildren(h('span', { class: 's' }, `${Number(r.date.slice(5, 7))}/${Number(r.date.slice(8))} ${r.time}`), ...m.keys.flatMap((k, j) => [h('span', { class: 'key', style: 'background:' + COLORS[j] }), m.keys.length > 1 ? h('span', { class: 's' }, k[0] === '收' ? '收縮 ' : '舒張 ') : '', h('b', {}, String(r.values[k]))]));
    hair.setAttribute('x1', box.x(t(r))); hair.setAttribute('x2', box.x(t(r)));
    dots.forEach((d, j) => { d.setAttribute('cx', box.x(t(r))); d.setAttribute('cy', box.y(r.values[m.keys[j]])); });
  };
  box.plot = () => {
    const W = g.clientWidth || 320, H = 170, L = 38, R = 10, T = 8, B = 24;
    box.x = v => L + (v - t0) / (t1 - t0) * (W - L - R); box.y = v => T + (hi - v) / (hi - lo) * (H - T - B);
    g.replaceChildren(); g.setAttribute('viewBox', `0 0 ${W} ${H}`);
    for (let v = lo; v <= hi + 1e-9; v += step) g.append(svg('line', { x1: L, x2: W - R, y1: box.y(v), y2: box.y(v), stroke: '#dbe5e4' }), svg('text', { x: L - 6, y: box.y(v) + 4, 'text-anchor': 'end' }, step < 1 ? v.toFixed(1) : v));
    const md = d => Number(d.slice(5, 7)) + '/' + Number(d.slice(8)), mid = addDays(from, Math.floor(S.range / 2));
    g.append(svg('text', { x: L, y: H - 5 }, md(from)), svg('text', { x: box.x(Date.parse(mid + 'T00:00Z')), y: H - 5, 'text-anchor': 'middle' }, md(mid)), svg('text', { x: W - R, y: H - 5, 'text-anchor': 'end' }, md(S.feed.today)));
    hair = svg('line', { y1: T, y2: H - B, stroke: '#7b918f' }); g.append(hair);
    m.keys.forEach((k, j) => {
      g.append(svg('path', { d: rows.map((r, i) => (i ? 'L' : 'M') + box.x(t(r)).toFixed(1) + ' ' + box.y(r.values[k]).toFixed(1)).join(''), fill: 'none', stroke: COLORS[j], 'stroke-width': 2, 'stroke-linejoin': 'round' }));
      if (rows.length <= 20) rows.forEach(r => g.append(svg('circle', { cx: box.x(t(r)), cy: box.y(r.values[k]), r: 3, fill: COLORS[j] })));
    });
    dots = m.keys.map((k, j) => { const c = svg('circle', { r: 5.5, fill: COLORS[j], stroke: '#fff', 'stroke-width': 2 }); g.append(c); return c; });
    show(cur);
  };
  const near = e => { const px = e.clientX - g.getBoundingClientRect().left; let b = 0; rows.forEach((r, i) => { if (Math.abs(box.x(t(r)) - px) < Math.abs(box.x(t(rows[b])) - px)) b = i; }); show(b); };
  g.addEventListener('pointerdown', near); g.addEventListener('pointermove', near);
  g.addEventListener('keydown', e => { const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (d) { e.preventDefault(); show(Math.max(0, Math.min(rows.length - 1, cur + d))); } });
  return box;
}

/* ---------- 帳單 ---------- */
function billView() {
  const staff = S.role === 'staff', cards = S.feed.bills.map((b, i) => {
    const body = [b.items.map(x => h('div', { class: 'li' }, h('span', {}, x.name), h('span', {}, money(x.amount)))), b.note && h('p', { class: 'say' }, b.note),
      staff && h('div', { class: 'row' }, h('button', { onclick: e => busy(e.target, '儲存中…', async () => { await api('setPaid', { id: b.id, paid: !b.paid }); await refresh(); }) }, b.paid ? '改為未繳' : '標記已繳'), removeBtn('removeBill', b.id, '這張帳單'))];
    return h('section', { class: 'card stack' }, h('div', {}, h('h2', { style: 'margin:0' }, `${showMonth(b.month)}帳單`), h('p', { class: 'big' }, money(b.total)),
      h('p', { class: b.paid ? 's' : '' }, b.paid ? '已繳費' : '未繳費' + (b.due ? `，請在 ${showDay(b.due)} 前繳` : ''))), i ? h('details', {}, h('summary', {}, '看明細'), body) : h('div', {}, body));
  });
  const pay = S.feed.paymentInfo && S.feed.bills.length ? [h('section', { class: 'card' }, h('h2', {}, '匯款資訊'), h('p', { class: 'say' }, S.feed.paymentInfo))] : [];
  if (!cards.length) cards.push(h('p', { class: 'card s' }, '目前沒有帳單。'));
  return staff ? [billForm(), ...cards] : [...cards.slice(0, 1), ...pay, ...cards.slice(1)];
}
function billForm() {
  const month = h('input', { type: 'month', id: 'bmonth', value: S.feed.today.slice(0, 7) }), due = h('input', { type: 'date', id: 'bdue' }), note = h('input', { id: 'bnote', maxLength: 200 });
  const rows = h('div', { class: 'stack' }), sum = h('b', {}, money(0));
  const vals = () => [...rows.children].map(r => ({ name: r.children[0].value.trim(), amount: r.children[1].value.trim() })).filter(x => x.name || x.amount);
  const add = (n, a) => rows.append(h('div', { class: 'item' }, h('input', { 'aria-label': '項目', placeholder: '項目', maxLength: 30, value: n || '' }), h('input', { 'aria-label': '金額', placeholder: '金額', inputMode: 'numeric', value: a === undefined ? '' : a })));
  const total = () => { sum.textContent = money(vals().reduce((t, v) => t + (Number(v.amount) || 0), 0)); };
  const fill = () => {
    const b = S.feed.bills.find(x => x.month === month.value), like = b || S.feed.bills[0];
    rows.replaceChildren(); (like ? like.items : [{ name: '日照服務自付額' }, { name: '餐費' }, { name: '交通車' }]).forEach(i => add(i.name, b ? i.amount : undefined));
    due.value = b ? b.due : ''; note.value = b ? b.note : ''; total();
  };
  month.addEventListener('change', fill); rows.addEventListener('input', total); fill();
  return h('form', { class: 'card stack', onsubmit: e => {
    e.preventDefault();
    busy(e.target.querySelector('.go'), '送出中…', async () => { await api('saveBill', { elder: S.elder, month: month.value, due: due.value, note: note.value, items: vals() }); say('帳單已送出，家屬看得到'); await refresh(); });
  } }, h('h2', { style: 'margin:0' }, '填寫帳單'), h('div', { class: 'g2' }, h('label', {}, '月份', month), h('label', {}, '繳費期限', due)), rows,
  h('div', { class: 'row' }, h('button', { type: 'button', onclick: () => add() }, '加一個項目'), h('span', {}, '合計 ', sum)), h('label', {}, '備註（可不填）', note),
  h('p', { class: 's' }, '同一個月重送會覆蓋原本的帳單。'), h('button', { class: 'go' }, '送出帳單'));
}

let sizeTimer;
addEventListener('resize', () => { clearTimeout(sizeTimer); sizeTimer = setTimeout(() => app.querySelectorAll('.chart').forEach(c => c.plot && c.plot()), 150); });
start();
