(() => {
'use strict';
const $ = s => document.querySelector(s);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const now = () => Date.now();
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => ymd(new Date());
const parseYmd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parseYmd(s); d.setDate(d.getDate() + n); return ymd(d); };
const DOW = '일월화수목금토';
const COLORS = ['#1f7f86', '#3a7bd5', '#7a5cc7', '#d23f3f', '#e08a1e', '#c9a400', '#3f9b5a', '#8797a8'];
const PR_LABEL = ['없음', '낮음', '중간', '높음'];
const REPEAT = [['none', '반복 안 함'], ['daily', '매일'], ['weekdays', '평일마다'], ['weekly', '매주'], ['monthly', '매월'], ['yearly', '매년']];
const KEY = 'todo-state-v1', LKEY = 'todo-local-v1';

// ---------------- 상태 ----------------
function seed() {
  const t = 1; // 고정 id + 낮은 시간값: 여러 기기에서 처음 열어도 동기화 시 중복되지 않음
  return {
    folders: {
      'f-work': { id: 'f-work', name: '업무', order: 1, updatedAt: t },
      'f-life': { id: 'f-life', name: '개인', order: 2, updatedAt: t }
    },
    lists: {
      inbox: { id: 'inbox', name: '받은함', color: '#8797a8', folderId: null, order: 0, updatedAt: t },
      'l-mkt': { id: 'l-mkt', name: '마케팅', color: '#1f7f86', folderId: 'f-work', order: 1, updatedAt: t },
      'l-pr': { id: 'l-pr', name: 'PR', color: '#3a7bd5', folderId: 'f-work', order: 2, updatedAt: t },
      'l-gov': { id: 'l-gov', name: '정부지원사업', color: '#7a5cc7', folderId: 'f-work', order: 3, updatedAt: t },
      'l-life': { id: 'l-life', name: '개인', color: '#3f9b5a', folderId: 'f-life', order: 4, updatedAt: t }
    },
    tasks: {},
    config: { calendarSync: false, calendarId: null, updatedAt: 0 }
  };
}
function load() { try { const s = JSON.parse(localStorage.getItem(KEY)); if (s && s.tasks) return s; } catch (e) {} return seed(); }
let S = load();
let LP = (() => { try { return JSON.parse(localStorage.getItem(LKEY)) || {}; } catch (e) { return {}; } })();
LP = { view: 'today', showDone: false, sort: 'due', lastSync: 0, notified: {}, closed: {}, calMonth: null, ...LP };

const persist = () => localStorage.setItem(KEY, JSON.stringify(S));
const saveLP = () => localStorage.setItem(LKEY, JSON.stringify(LP));
const touch = o => { o.updatedAt = Math.max(now(), (o.updatedAt || 0) + 1); return o; };
function save() { persist(); scheduleSync(); }

let curId = null, query = '';

// ---------------- 할 일 판정 ----------------
const alive = o => o && !o.deleted;
const listOf = t => alive(S.lists[t.listId]) ? S.lists[t.listId] : S.lists.inbox;
const allTasks = () => Object.values(S.tasks).filter(t => alive(t));
const dueDate = t => new Date(`${t.due}T${t.time || '23:59'}:00`);
function isLate(t) {
  if (t.done || !t.due) return false;
  const td = today();
  return t.due < td || (t.due === td && t.time && dueDate(t) < new Date());
}
function nextDate(s, r) {
  const d = parseYmd(s);
  if (r === 'daily') d.setDate(d.getDate() + 1);
  else if (r === 'weekdays') { do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0 || d.getDay() === 6); }
  else if (r === 'weekly') d.setDate(d.getDate() + 7);
  else if (r === 'monthly') { const day = d.getDate(); d.setDate(1); d.setMonth(d.getMonth() + 1); d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())); }
  else if (r === 'yearly') d.setFullYear(d.getFullYear() + 1);
  return ymd(d);
}
function fmtDue(t) {
  const td = today(); let s;
  if (t.due === td) s = '오늘';
  else if (t.due === addDays(td, 1)) s = '내일';
  else if (t.due === addDays(td, -1)) s = '어제';
  else { const d = parseYmd(t.due); s = `${d.getMonth() + 1}/${d.getDate()}(${DOW[d.getDay()]})`; if (d.getFullYear() !== new Date().getFullYear()) s = d.getFullYear() + '/' + s; }
  return t.time ? s + ' ' + t.time : s;
}

function tasksFor(view) {
  const td = today(), tm = addDays(td, 1), wk = addDays(td, 7);
  const ts = allTasks().filter(t => alive(S.lists[t.listId]) || t.listId === 'inbox');
  if (view === 'today') return ts.filter(t => t.due && (t.due <= td) && (!t.done || t.due === td || sameDay(t.doneAt, td)));
  if (view === 'tomorrow') return ts.filter(t => t.due === tm);
  if (view === 'week') return ts.filter(t => t.due && t.due <= wk && (!t.done || t.due >= td));
  if (view === 'inbox') return ts.filter(t => t.listId === 'inbox');
  if (view === 'all') return ts;
  if (view === 'late') return ts.filter(isLate);
  if (view === 'done') return ts.filter(t => t.done);
  if (view.startsWith('list:')) return ts.filter(t => t.listId === view.slice(5));
  if (view.startsWith('tag:')) return ts.filter(t => (t.tags || []).includes(view.slice(4)));
  return ts;
}
const sameDay = (ms, d) => ms && ymd(new Date(ms)) === d;

function counts() {
  const td = today(), tm = addDays(td, 1), wk = addDays(td, 7);
  const open = allTasks().filter(t => !t.done && (alive(S.lists[t.listId]) || t.listId === 'inbox'));
  const c = { today: 0, tomorrow: 0, week: 0, inbox: 0, all: open.length, late: 0, list: {}, tag: {} };
  for (const t of open) {
    if (t.due && t.due <= td) c.today++;
    if (t.due === tm) c.tomorrow++;
    if (t.due && t.due <= wk) c.week++;
    if (isLate(t)) c.late++;
    c.list[t.listId] = (c.list[t.listId] || 0) + 1;
    for (const g of t.tags || []) c.tag[g] = (c.tag[g] || 0) + 1;
  }
  c.inbox = c.list.inbox || 0;
  return c;
}

const sorters = {
  due: (a, b) => (a.due || '9999').localeCompare(b.due || '9999') || (a.time || '99').localeCompare(b.time || '99') || (b.priority || 0) - (a.priority || 0) || a.createdAt - b.createdAt,
  priority: (a, b) => (b.priority || 0) - (a.priority || 0) || sorters.due(a, b),
  title: (a, b) => a.title.localeCompare(b.title, 'ko')
};
const SORT_NAME = { due: '날짜순', priority: '우선순위순', title: '이름순' };

// ---------------- 빠른 입력 해석 ----------------
function parseQuick(raw) {
  let s = ' ' + raw + ' ', due = null, time = null, pr = 0; const tags = [];
  s = s.replace(/#([^\s#]+)/g, (_, x) => { tags.push(x); return ' '; });
  s = s.replace(/\s!(높음|높|중간|중|낮음|낮|3|2|1)(?=\s)/, (_, x) => { pr = { 높음: 3, 높: 3, 3: 3, 중간: 2, 중: 2, 2: 2, 낮음: 1, 낮: 1, 1: 1 }[x]; return ' '; });
  const td = today();
  for (const [re, n] of [[/\s오늘(?=\s)/, 0], [/\s내일(?=\s)/, 1], [/\s모레(?=\s)/, 2], [/\s다음\s?주(?=\s)/, 7]]) {
    if (re.test(s)) { due = addDays(td, n); s = s.replace(re, ' '); break; }
  }
  if (!due) {
    const m = s.match(/\s(\d{1,2})월\s?(\d{1,2})일(?=\s)/) || s.match(/\s(\d{1,2})\/(\d{1,2})(?=\s)/);
    if (m && +m[1] >= 1 && +m[1] <= 12) {
      const y = new Date().getFullYear(); let d = `${y}-${pad(+m[1])}-${pad(+m[2])}`;
      if (d < td) d = `${y + 1}-${pad(+m[1])}-${pad(+m[2])}`;
      due = d; s = s.replace(m[0], ' ');
    }
  }
  if (!due) {
    const m = s.match(/\s([일월화수목금토])요일(?=\s)/);
    if (m) { const diff = (DOW.indexOf(m[1]) - new Date().getDay() + 7) % 7 || 7; due = addDays(td, diff); s = s.replace(m[0], ' '); }
  }
  let m = s.match(/\s(오전|오후)?\s?(\d{1,2})시(?:\s?(\d{1,2})분|\s?(반))?(?=\s)/);
  if (m && +m[2] <= 24) {
    let h = +m[2]; const mi = m[4] ? 30 : (m[3] ? Math.min(59, +m[3]) : 0);
    if (m[1] === '오후' && h < 12) h += 12;
    if (m[1] === '오전' && h === 12) h = 0;
    if (!m[1] && h >= 1 && h <= 7) h += 12; // '3시'는 오후 3시로 봐요
    time = `${pad(h % 24)}:${pad(mi)}`; s = s.replace(m[0], ' ');
  } else {
    m = s.match(/\s(\d{1,2}):(\d{2})(?=\s)/);
    if (m && +m[1] < 24 && +m[2] < 60) { time = `${pad(+m[1])}:${m[2]}`; s = s.replace(m[0], ' '); }
  }
  if (time && !due) { due = td; if (new Date(`${td}T${time}:00`) < new Date()) due = addDays(td, 1); }
  return { title: s.replace(/\s+/g, ' ').trim(), due, time, pr, tags };
}

function newTask(p) {
  const t = touch({
    id: uid(), title: p.title || '(제목 없음)', notes: '', listId: p.listId || 'inbox', priority: p.pr || 0,
    tags: p.tags || [], due: p.due || null, time: p.time || null, reminders: p.due ? [0] : [], repeat: 'none',
    subtasks: [], done: false, doneAt: null, createdAt: now(), calEventId: null, calHash: null
  });
  S.tasks[t.id] = t; save(); return t;
}

function addFromInput(text, forceDate) {
  const p = parseQuick(text); if (!p.title) return;
  const v = LP.view;
  if (forceDate && !p.due) p.due = forceDate;
  if (v.startsWith('list:')) p.listId = v.slice(5);
  if (v.startsWith('tag:') && !p.tags.includes(v.slice(4))) p.tags.push(v.slice(4));
  if (v === 'today' && !p.due) p.due = today();
  if (v === 'tomorrow' && !p.due) p.due = addDays(today(), 1);
  const t = newTask(p);
  render();
  return t;
}

function toggleDone(id) {
  const t = S.tasks[id]; if (!t) return;
  if (!t.done && t.repeat && t.repeat !== 'none' && t.due) {
    const c = JSON.parse(JSON.stringify(t));
    Object.assign(c, { id: uid(), done: true, doneAt: now(), repeat: 'none', calEventId: null, calHash: null, createdAt: now() });
    S.tasks[c.id] = touch(c);
    t.due = nextDate(t.due, t.repeat); t.subtasks.forEach(x => x.done = false); touch(t);
    save(); render(); toast(`완료했어요. 다음 일정은 ${fmtDue(t)}`);
    return;
  }
  t.done = !t.done; t.doneAt = t.done ? now() : null; touch(t); save(); render();
  if (t.done) toast('완료했어요', () => { t.done = false; t.doneAt = null; touch(t); save(); render(); });
}

function deleteTask(id) {
  const t = S.tasks[id]; if (!t) return;
  t.deleted = true; touch(t); save();
  if (curId === id) closeDetail(); else render();
  toast('삭제했어요', () => { t.deleted = false; touch(t); save(); render(); });
}

// ---------------- 렌더링: 사이드바 ----------------
let syncState = { cls: '', text: '로컬 저장' };
function setSync(cls, text) {
  syncState = { cls, text };
  const el = $('#syncLbl'); if (el) { el.className = 'sync ' + cls; el.lastElementChild.textContent = text; }
}

function viewName(v) {
  const base = { today: '오늘', tomorrow: '내일', week: '다음 7일', inbox: '받은함', all: '전체', late: '기한 지남', done: '완료됨', cal: '캘린더' };
  if (base[v]) return base[v];
  if (v.startsWith('list:')) { const l = S.lists[v.slice(5)]; return l ? l.name : '목록'; }
  if (v.startsWith('tag:')) return '#' + v.slice(4);
  return '할 일';
}

function renderSide() {
  const c = counts();
  const nav = (v, ic, label, n, red) => `<button class="nav ${LP.view === v && !query ? 'on' : ''}" data-view="${esc(v)}"><span class="ic">${ic}</span><span>${esc(label)}</span>${n ? `<span class="n ${red ? 'red' : ''}">${n}</span>` : ''}</button>`;
  const listNav = l => `<button class="nav ${LP.view === 'list:' + l.id ? 'on' : ''}" data-view="list:${esc(l.id)}"><span class="ic"><span class="swatch" style="background:${esc(l.color)}"></span></span><span>${esc(l.name)}</span>${c.list[l.id] ? `<span class="n">${c.list[l.id]}</span>` : ''}<span class="more" data-act="editList" data-id="${esc(l.id)}" title="목록 편집">⋯</span></button>`;
  let h = `<div class="brand"><b>할 일</b><span class="sync ${syncState.cls}" id="syncLbl" data-act="syncNow" title="지금 동기화"><span class="dot"></span><span>${esc(syncState.text)}</span></span></div>`;
  h += nav('today', '☀', '오늘', c.today) + nav('tomorrow', '☾', '내일', c.tomorrow) + nav('week', '⌗', '다음 7일', c.week) + nav('inbox', '✉', '받은함', c.inbox) + nav('all', '≡', '전체', c.all);
  if (c.late) h += nav('late', '!', '기한 지남', c.late, true);
  h += nav('cal', '▦', '캘린더') + nav('done', '✓', '완료됨');
  h += `<div class="sec"><span>목록</span><span><button data-act="addFolder" title="폴더 추가" aria-label="폴더 추가">⊞</button><button data-act="addList" title="목록 추가" aria-label="목록 추가">+</button></span></div>`;
  const lists = Object.values(S.lists).filter(l => alive(l) && l.id !== 'inbox').sort((a, b) => (a.order || 0) - (b.order || 0) || a.name.localeCompare(b.name, 'ko'));
  const folders = Object.values(S.folders).filter(alive).sort((a, b) => (a.order || 0) - (b.order || 0) || a.name.localeCompare(b.name, 'ko'));
  for (const f of folders) {
    const closed = LP.closed[f.id];
    h += `<div class="folder ${closed ? 'closed' : ''}"><button class="nav" data-act="toggleFolder" data-id="${esc(f.id)}"><span class="ic">${closed ? '▸' : '▾'}</span><span>${esc(f.name)}</span><span class="more" data-act="editFolder" data-id="${esc(f.id)}" title="폴더 편집">⋯</span></button><div class="kids">${lists.filter(l => l.folderId === f.id).map(listNav).join('')}</div></div>`;
  }
  h += lists.filter(l => !l.folderId || !alive(S.folders[l.folderId])).map(listNav).join('');
  const tags = Object.keys(c.tag).sort((a, b) => a.localeCompare(b, 'ko'));
  if (tags.length) { h += `<div class="sec"><span>태그</span></div>` + tags.map(g => nav('tag:' + g, '#', g, c.tag[g])).join(''); }
  h += `<div class="side-foot"><button class="nav" data-act="settings"><span class="ic">⚙</span><span>설정 및 동기화</span></button></div>`;
  $('#side').innerHTML = h;
}

// ---------------- 렌더링: 목록 ----------------
function row(t, showList) {
  const late = isLate(t), td = today();
  const parts = [];
  if (t.due) parts.push(`<span class="${late ? 'late' : (t.due === td && !t.done ? 'today' : '')}">${esc(fmtDue(t))}${late ? ' 지남' : ''}</span>`);
  if (t.repeat && t.repeat !== 'none') parts.push('<span title="반복">↻</span>');
  if (t.due && (t.reminders || []).length && !t.done) parts.push('<span title="알림">⏰</span>');
  if (t.subtasks && t.subtasks.length) parts.push(`<span>☑ ${t.subtasks.filter(s => s.done).length}/${t.subtasks.length}</span>`);
  if (showList) { const l = listOf(t); parts.push(`<span><span class="swatch" style="display:inline-block;background:${esc(l.color)};margin-right:4px"></span>${esc(l.name)}</span>`); }
  for (const g of t.tags || []) parts.push(`<span class="tag">#${esc(g)}</span>`);
  if (t.notes) parts.push('<span title="메모">✎</span>');
  return `<div class="task ${late ? 'late' : ''} ${t.done ? 'isdone' : ''} ${curId === t.id ? 'sel' : ''}" data-id="${esc(t.id)}"><button class="chk ${t.priority ? 'p' + t.priority : ''} ${t.done ? 'done' : ''}" data-act="toggle" aria-label="${t.done ? '완료 취소' : '완료'}"></button><div class="tbody"><div class="ttl">${esc(t.title)}</div>${parts.length ? `<div class="meta">${parts.join('')}</div>` : ''}</div></div>`;
}

function groupKey(t) {
  if (LP.sort === 'priority') return 'p' + (t.priority || 0);
  if (LP.sort === 'title') return 'all';
  const td = today();
  if (isLate(t)) return 'late';
  if (!t.due) return 'none';
  if (t.due === td) return 'today';
  if (t.due === addDays(td, 1)) return 'tomorrow';
  if (t.due <= addDays(td, 7)) return 'week';
  return 'later';
}
const GROUPS = {
  late: '기한 지남', today: '오늘', tomorrow: '내일', week: '다음 7일', later: '이후', none: '날짜 없음',
  p3: '우선순위 높음', p2: '우선순위 중간', p1: '우선순위 낮음', p0: '우선순위 없음', all: ''
};
const GROUP_ORDER = ['late', 'today', 'tomorrow', 'week', 'later', 'none', 'p3', 'p2', 'p1', 'p0', 'all'];

function renderMain() {
  const v = LP.view;
  $('#viewTitle').textContent = query ? `“${query}” 검색 결과` : viewName(v);
  const isCal = v === 'cal' && !query;
  $('#list').hidden = isCal; $('#cal').hidden = !isCal;
  $('#addWrap').hidden = (v === 'done' || v === 'late') && !isCal;
  $('#doneBtn').classList.toggle('on', LP.showDone);
  $('#sortBtn').title = '정렬: ' + SORT_NAME[LP.sort];
  if (isCal) { renderCal(); return; }

  let ts;
  if (query) {
    const q = query.toLowerCase();
    ts = allTasks().filter(t => (t.title + ' ' + (t.notes || '') + ' ' + (t.tags || []).join(' ') + ' ' + (t.subtasks || []).map(s => s.title).join(' ')).toLowerCase().includes(q));
  } else ts = tasksFor(v);
  const showList = !v.startsWith('list:') || !!query;
  const open = ts.filter(t => !t.done).sort(sorters[LP.sort]);
  const done = ts.filter(t => t.done).sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0));
  const showDone = v === 'done' || LP.showDone || !!query;

  let h = '';
  if (v !== 'done') {
    const g = {};
    for (const t of open) (g[groupKey(t)] = g[groupKey(t)] || []).push(t);
    for (const k of GROUP_ORDER) if (g[k]) {
      if (GROUPS[k]) h += `<div class="group ${k === 'late' ? 'red' : ''}">${GROUPS[k]}<span>${g[k].length}</span></div>`;
      h += g[k].map(t => row(t, showList)).join('');
    }
  }
  if (showDone && done.length) {
    h += `<div class="group">완료됨<span>${done.length}</span></div>` + done.slice(0, 300).map(t => row(t, showList)).join('');
  }
  if (!h) {
    const msg = {
      today: ['오늘 할 일이 없어요', '위 입력창에 적고 Enter를 누르면 오늘 할 일로 들어가요.'],
      late: ['밀린 할 일이 없어요', '기한이 지난 할 일은 여기에 빨간색으로 모여요.'],
      done: ['아직 완료한 할 일이 없어요', '체크박스를 누르면 여기에 기록돼요.']
    }[v] || (query ? ['검색 결과가 없어요', '다른 단어로 찾아보세요.'] : ['할 일이 없어요', '위 입력창에 할 일을 적고 Enter를 누르세요.']);
    h = `<div class="empty"><b>${msg[0]}</b>${msg[1]}</div>`;
  }
  $('#list').innerHTML = h;
}

// ---------------- 렌더링: 캘린더 ----------------
function renderCal() {
  const base = LP.calMonth ? parseYmd(LP.calMonth) : new Date();
  const first = new Date(base.getFullYear(), base.getMonth(), 1);
  const dim = new Date(base.getFullYear(), base.getMonth() + 1, 0).getDate();
  const weeks = Math.ceil((first.getDay() + dim) / 7);
  const start = new Date(first); start.setDate(1 - first.getDay());
  const td = today();
  const byDay = {};
  for (const t of allTasks()) if (t.due && (!t.done || LP.showDone)) (byDay[t.due] = byDay[t.due] || []).push(t);
  let h = `<div class="calbar"><button data-cal="-1" aria-label="이전 달">‹</button><b>${first.getFullYear()}년 ${first.getMonth() + 1}월</b><button data-cal="1" aria-label="다음 달">›</button><button data-cal="0">오늘</button></div><div class="grid">`;
  h += [...DOW].map(d => `<div class="dow">${d}</div>`).join('');
  for (let i = 0; i < weeks * 7; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i);
    const key = ymd(d), list = (byDay[key] || []).sort(sorters.due);
    const chips = list.slice(0, 4).map(t => `<div class="chip ${t.priority ? 'p' + t.priority : ''} ${isLate(t) ? 'late' : ''} ${t.done ? 'isdone' : ''}" data-id="${esc(t.id)}">${t.time ? esc(t.time) + ' ' : ''}${esc(t.title)}</div>`).join('');
    h += `<div class="day ${d.getMonth() !== first.getMonth() ? 'out' : ''} ${key === td ? 'now' : ''}" data-date="${key}"><span class="d">${d.getDate()}</span>${chips}${list.length > 4 ? `<div class="small">+${list.length - 4}개</div>` : ''}</div>`;
  }
  $('#cal').innerHTML = h + '</div>';
}

// ---------------- 상세 패널 ----------------
function openDetail(id) {
  curId = id; $('#detail').classList.add('show'); renderDetail(); renderMain();
}
function closeDetail() { curId = null; $('#detail').classList.remove('show'); render(); }

function renderDetail() {
  const t = S.tasks[curId];
  if (!t || t.deleted) { curId = null; $('#detail').classList.remove('show'); return; }
  const remOpts = t.time ? [[0, '정시'], [5, '5분 전'], [30, '30분 전'], [60, '1시간 전'], [1440, '1일 전']] : [[0, '당일 9시'], [1440, '1일 전 9시']];
  const lists = Object.values(S.lists).filter(l => alive(l) && l.id !== 'inbox');
  const folders = Object.values(S.folders).filter(alive);
  let listOpts = `<option value="inbox">받은함</option>`;
  for (const f of folders) {
    const ls = lists.filter(l => l.folderId === f.id);
    if (ls.length) listOpts += `<optgroup label="${esc(f.name)}">${ls.map(l => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join('')}</optgroup>`;
  }
  listOpts += lists.filter(l => !l.folderId || !alive(S.folders[l.folderId])).map(l => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join('');
  const late = isLate(t);
  $('#detail').innerHTML = `
  <div class="dhead">
    <button class="tool" data-d="close" aria-label="닫기">←</button>
    <button class="chk ${t.priority ? 'p' + t.priority : ''} ${t.done ? 'done' : ''}" data-d="toggle" aria-label="완료"></button>
    <span class="sp"></span>
    ${late ? '<span class="small" style="color:var(--red);font-weight:600">기한 지남</span>' : ''}
  </div>
  <div class="dbody">
    <input class="dtitle" data-f="title" value="${esc(t.title)}" aria-label="제목">
    <div class="row"><label>날짜</label><div class="pair"><input type="date" data-f="due" value="${esc(t.due || '')}" aria-label="날짜"><input type="time" data-f="time" value="${esc(t.time || '')}" ${t.due ? '' : 'disabled'} aria-label="시간"></div></div>
    ${t.due ? `<div class="row"><label></label><div class="chips"><button class="opt" data-d="date" data-v="0">오늘</button><button class="opt" data-d="date" data-v="1">내일</button><button class="opt" data-d="date" data-v="7">다음 주</button><button class="opt" data-d="clearDate">날짜 지우기</button></div></div>`
            : `<div class="row"><label></label><div class="chips"><button class="opt" data-d="date" data-v="0">오늘</button><button class="opt" data-d="date" data-v="1">내일</button><button class="opt" data-d="date" data-v="7">다음 주</button></div></div>`}
    <div class="row"><label>알림</label><div class="chips">${t.due ? remOpts.map(([m, l]) => `<button class="opt ${(t.reminders || []).includes(m) ? 'on' : ''}" data-rem="${m}">${l}</button>`).join('') : '<span class="small">날짜를 정하면 알림을 설정할 수 있어요</span>'}</div></div>
    <div class="row"><label>반복</label><select data-f="repeat" ${t.due ? '' : 'disabled'}>${REPEAT.map(([v, l]) => `<option value="${v}" ${t.repeat === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    <div class="row"><label>우선순위</label><div class="chips">${[3, 2, 1, 0].map(p => `<button class="opt ${(t.priority || 0) === p ? 'on' : ''}" data-pr="${p}">${PR_LABEL[p]}</button>`).join('')}</div></div>
    <div class="row"><label>목록</label><select data-f="listId">${listOpts}</select></div>
    <div class="row"><label>태그</label><input data-f="tags" value="${esc((t.tags || []).join(', '))}" placeholder="쉼표로 구분 (예: 보도자료, 급함)"></div>
    <div><div class="small" style="margin-bottom:6px">하위 작업</div>
      <div class="subs">${(t.subtasks || []).map((s, i) => `<div class="sub ${s.done ? 'done' : ''}"><button class="chk ${s.done ? 'done' : ''}" data-st="${i}" aria-label="하위 작업 완료"></button><input type="text" data-sub="${i}" value="${esc(s.title)}"><button class="x" data-sd="${i}" aria-label="하위 작업 삭제">×</button></div>`).join('')}</div>
      <input class="sub-add" data-d="subadd" placeholder="하위 작업 추가 후 Enter" style="margin-top:6px">
    </div>
    <textarea class="notes" data-f="notes" placeholder="메모">${esc(t.notes || '')}</textarea>
    <button class="danger" data-d="delete">이 할 일 삭제</button>
    <div class="small">만든 날 ${new Date(t.createdAt).toLocaleString('ko-KR')}${t.doneAt ? ' / 완료 ' + new Date(t.doneAt).toLocaleString('ko-KR') : ''}</div>
  </div>`;
  const sel = $('#detail select[data-f=listId]'); if (sel) sel.value = alive(S.lists[t.listId]) ? t.listId : 'inbox';
}

function updCur(fn, full) {
  const t = S.tasks[curId]; if (!t) return;
  fn(t); touch(t); save();
  if (full) render(); else { renderMain(); renderSide(); }
}

// ---------------- 모달 ----------------
function openModal(html) { $('#modalCard').innerHTML = html; $('#modal').classList.add('show'); const f = $('#modalCard input:not([type=checkbox]):not([type=file])'); if (f) setTimeout(() => f.focus(), 30); }
function closeModal() { $('#modal').classList.remove('show'); }

function listModal(id) {
  const l = id ? S.lists[id] : { name: '', color: COLORS[Math.floor(Math.random() * COLORS.length)], folderId: LP.view.startsWith('list:') ? (S.lists[LP.view.slice(5)] || {}).folderId : null };
  let color = l.color;
  const folders = Object.values(S.folders).filter(alive);
  openModal(`<h2>${id ? '목록 편집' : '새 목록'}</h2>
    <div class="row"><label>이름</label><input id="mName" value="${esc(l.name)}" placeholder="예: 연말 라운드테이블"></div>
    <div class="row"><label>색상</label><div class="colors">${COLORS.map(c => `<button data-color="${c}" class="${c === color ? 'on' : ''}" style="background:${c}" aria-label="색상 ${c}"></button>`).join('')}</div></div>
    <div class="row"><label>폴더</label><select id="mFolder"><option value="">폴더 없음</option>${folders.map(f => `<option value="${esc(f.id)}" ${l.folderId === f.id ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}</select></div>
    <div class="btns">${id ? '<button class="btn del" id="mDel">목록 삭제</button>' : ''}<button class="btn" id="mCancel">취소</button><button class="btn pri" id="mOk">${id ? '저장' : '만들기'}</button></div>`);
  $('#modalCard').onclick = e => {
    const c = e.target.closest('[data-color]');
    if (c) { color = c.dataset.color; $('#modalCard').querySelectorAll('[data-color]').forEach(b => b.classList.toggle('on', b === c)); }
    if (e.target.id === 'mCancel') closeModal();
    if (e.target.id === 'mOk') {
      const name = $('#mName').value.trim(); if (!name) { $('#mName').focus(); return; }
      const folderId = $('#mFolder').value || null;
      if (id) { Object.assign(S.lists[id], { name, color, folderId }); touch(S.lists[id]); }
      else { const nid = uid(); S.lists[nid] = touch({ id: nid, name, color, folderId, order: Object.keys(S.lists).length + 1 }); LP.view = 'list:' + nid; saveLP(); }
      save(); closeModal(); render();
    }
    if (e.target.id === 'mDel') {
      const n = allTasks().filter(t => t.listId === id).length;
      if (!confirm(n ? `'${l.name}' 목록과 안에 있는 할 일 ${n}개가 삭제돼요. 삭제할까요?` : `'${l.name}' 목록을 삭제할까요?`)) return;
      S.lists[id].deleted = true; touch(S.lists[id]);
      for (const t of allTasks()) if (t.listId === id) { t.deleted = true; touch(t); }
      if (LP.view === 'list:' + id) { LP.view = 'today'; saveLP(); }
      save(); closeModal(); closeDetail();
    }
  };
  $('#mName').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) $('#mOk').click(); };
}

function folderModal(id) {
  const f = id ? S.folders[id] : { name: '' };
  openModal(`<h2>${id ? '폴더 편집' : '새 폴더'}</h2>
    <p>폴더로 여러 목록을 묶을 수 있어요.</p>
    <div class="row"><label>이름</label><input id="mName" value="${esc(f.name)}" placeholder="예: 업무"></div>
    <div class="btns">${id ? '<button class="btn del" id="mDel">폴더 삭제</button>' : ''}<button class="btn" id="mCancel">취소</button><button class="btn pri" id="mOk">${id ? '저장' : '만들기'}</button></div>`);
  $('#modalCard').onclick = e => {
    if (e.target.id === 'mCancel') closeModal();
    if (e.target.id === 'mOk') {
      const name = $('#mName').value.trim(); if (!name) return;
      if (id) { S.folders[id].name = name; touch(S.folders[id]); }
      else { const nid = uid(); S.folders[nid] = touch({ id: nid, name, order: Object.keys(S.folders).length + 1 }); }
      save(); closeModal(); render();
    }
    if (e.target.id === 'mDel') {
      if (!confirm(`'${f.name}' 폴더를 삭제할까요? 안에 있는 목록과 할 일은 그대로 남아요.`)) return;
      S.folders[id].deleted = true; touch(S.folders[id]);
      for (const l of Object.values(S.lists)) if (l.folderId === id) { l.folderId = null; touch(l); }
      save(); closeModal(); render();
    }
  };
  $('#mName').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) $('#mOk').click(); };
}

function dayModal(date) {
  const d = parseYmd(date);
  openModal(`<h2>${d.getMonth() + 1}월 ${d.getDate()}일 (${DOW[d.getDay()]})</h2>
    <div class="add" style="margin:0"><input id="mName" placeholder="이 날짜에 할 일 추가 (예: 2시 기자 미팅)"></div>
    <div class="btns"><button class="btn" id="mCancel">닫기</button><button class="btn pri" id="mOk">추가</button></div>`);
  const go = () => { const v = $('#mName').value.trim(); if (!v) return; const p = parseQuick(v); if (!p.due) p.due = date; newTask(p); render(); $('#mName').value = ''; toast('추가했어요'); };
  $('#modalCard').onclick = e => { if (e.target.id === 'mCancel') closeModal(); if (e.target.id === 'mOk') go(); };
  $('#mName').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) go(); };
}

function settingsModal() {
  const signed = GSync.isSignedIn();
  const needCid = !(window.TODO_CONFIG && TODO_CONFIG.GOOGLE_CLIENT_ID);
  const perm = 'Notification' in window ? Notification.permission : 'unsupported';
  const permText = { granted: '허용됨', denied: '차단됨 (브라우저 설정에서 허용해 주세요)', default: '아직 허용 안 함', unsupported: '이 브라우저는 알림을 지원하지 않아요' }[perm];
  openModal(`<h2>설정 및 동기화</h2>
    <p>Google 드라이브에 할 일을 저장해서 회사 맥, 집 맥, 안드로이드폰에서 같은 내용을 봐요. 데이터는 드라이브의 숨겨진 앱 전용 공간에 저장돼요.</p>
    ${needCid ? `<div class="row"><label>클라이언트 ID</label><input id="sCid" value="${esc(localStorage.getItem('clientId') || '')}" placeholder="xxxx.apps.googleusercontent.com"></div>` : ''}
    <p><b>Google 연결:</b> ${signed ? '연결됨' : '연결 안 됨'}${LP.lastSync ? ` / 마지막 동기화 ${new Date(LP.lastSync).toLocaleString('ko-KR')}` : ''}</p>
    <div class="btns" style="justify-content:flex-start;margin:0">${signed ? '<button class="btn pri" id="sSync">지금 동기화</button><button class="btn" id="sOut">연결 해제</button>' : '<button class="btn pri" id="sIn">Google 계정 연결</button>'}</div>
    <label style="display:flex;gap:10px;align-items:flex-start;margin-top:8px"><input type="checkbox" id="sCal" ${S.config.calendarSync ? 'checked' : ''} style="margin-top:4px"><span>구글 캘린더에 할 일 넣고 알림 받기<br><span class="small">'할 일' 캘린더가 새로 생기고, 날짜가 있는 할 일이 일정으로 들어가요. 앱을 닫아 두어도 휴대폰 구글 캘린더 알림이 와요. 한 기기에서 켜면 모든 기기에 적용돼요.</span></span></label>
    <p style="margin-top:6px"><b>앱 알림:</b> ${permText}</p>
    ${perm === 'default' ? '<div class="btns" style="justify-content:flex-start;margin:0"><button class="btn" id="sPerm">알림 허용하기</button></div>' : ''}
    <p class="small">앱 알림은 앱이 열려 있거나 백그라운드에 있을 때 와요. 앱을 완전히 닫아도 알림을 받으려면 위의 구글 캘린더 연동을 켜 주세요.</p>
    <p style="margin-top:6px"><b>백업</b></p>
    <div class="btns" style="justify-content:flex-start;margin:0"><button class="btn" id="sExp">파일로 내보내기</button><label class="btn" style="cursor:pointer">파일에서 가져오기<input type="file" id="sImp" accept="application/json" hidden></label></div>
    <div class="btns"><button class="btn pri" id="mCancel">닫기</button></div>`);
  $('#modalCard').onclick = async e => {
    const id = e.target.id;
    if (id === 'mCancel') closeModal();
    if (id === 'sIn' || id === 'sSync') {
      if (needCid) { const v = $('#sCid').value.trim(); if (v) localStorage.setItem('clientId', v); }
      closeModal(); await doSync(true);
    }
    if (id === 'sOut') { if (!confirm('이 기기에서 Google 연결을 해제할까요? 할 일은 이 기기에 그대로 남아요.')) return; GSync.signOut(); setSync('', '로컬 저장'); closeModal(); }
    if (id === 'sPerm') { await Notification.requestPermission(); settingsModal(); }
    if (id === 'sExp') {
      const blob = new Blob([JSON.stringify(S, null, 2)], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `todo-backup-${today()}.json`; a.click();
    }
  };
  $('#sCal').onchange = e => { S.config.calendarSync = e.target.checked; touch(S.config); save(); toast(e.target.checked ? '다음 동기화부터 구글 캘린더에 넣을게요' : '다음 동기화 때 캘린더 일정을 정리할게요'); };
  $('#sImp').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try { const data = JSON.parse(await f.text()); if (!data.tasks) throw 0; S = merge(S, data); save(); render(); toast('가져왔어요'); closeModal(); }
    catch (err) { alert('할 일 백업 파일이 아니에요. 이 앱에서 내보낸 .json 파일을 선택하세요.'); }
  };
}

// ---------------- 토스트 ----------------
let toastTimer;
function toast(msg, undo) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button id="undoBtn">되돌리기</button>' : ''}`;
  el.classList.add('show');
  if (undo) $('#undoBtn').onclick = () => { undo(); el.classList.remove('show'); };
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 4000);
}

// ---------------- 알림 ----------------
function reminderAt(t, m) { const base = new Date(`${t.due}T${t.time || '09:00'}:00`).getTime(); return base - m * 60000; }
async function notify(t, m) {
  const when = t.time ? (m === 0 ? '지금' : ({ 5: '5분 후', 30: '30분 후', 60: '1시간 후', 1440: '내일' }[m] || '')) : (m === 0 ? '오늘' : '내일');
  const body = `${when} 마감${t.time ? ' (' + t.time + ')' : ''} / ${listOf(t).name}`;
  try {
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
    if (reg) await reg.showNotification(t.title, { body, tag: t.id + m, data: { id: t.id }, icon: 'icon-192.png', badge: 'icon-192.png' });
    else new Notification(t.title, { body, tag: t.id + m });
  } catch (e) { console.warn('알림 실패', e); }
}
function checkReminders() {
  const n = now();
  for (const k in LP.notified) if (n - LP.notified[k] > 3 * 864e5) delete LP.notified[k];
  if (!('Notification' in window) || Notification.permission !== 'granted') { saveLP(); return; }
  for (const t of allTasks()) {
    if (t.done || !t.due) continue;
    for (const m of t.reminders || []) {
      const at = reminderAt(t, m);
      if (n >= at && n - at < 6 * 3600e3) {
        const key = `${t.id}|${t.due}|${t.time || ''}|${m}`;
        if (!LP.notified[key]) { LP.notified[key] = n; notify(t, m); }
      }
    }
  }
  saveLP();
}

// ---------------- 동기화 ----------------
function merge(a, b) {
  const out = { folders: {}, lists: {}, tasks: {}, config: {} };
  for (const col of ['folders', 'lists', 'tasks']) {
    const A = a[col] || {}, B = b[col] || {};
    for (const k of new Set([...Object.keys(A), ...Object.keys(B)])) {
      out[col][k] = (B[k] && (!A[k] || (B[k].updatedAt || 0) > (A[k].updatedAt || 0))) ? B[k] : A[k];
    }
  }
  const ca = a.config || {}, cb = b.config || {};
  out.config = (cb.updatedAt || 0) > (ca.updatedAt || 0) ? cb : ca;
  return JSON.parse(JSON.stringify(out));
}
function purge() {
  const limit = now() - 30 * 864e5;
  for (const col of ['folders', 'lists', 'tasks']) for (const k in S[col]) {
    const o = S[col][k]; if (o.deleted && o.updatedAt < limit && !o.calEventId) delete S[col][k];
  }
}
const calHash = t => JSON.stringify([t.title, t.notes, t.due, t.time, t.reminders]);
async function syncCalendar() {
  const on = !!S.config.calendarSync;
  const tasks = Object.values(S.tasks);
  const todo = tasks.filter(t => {
    const want = on && !t.deleted && !t.done && !!t.due;
    return (want && (!t.calEventId || t.calHash !== calHash(t))) || (!want && t.calEventId);
  });
  if (!todo.length) return;
  let cid = S.config.calendarId;
  if (on || cid) {
    cid = await GSync.ensureCalendar(cid);
    if (cid !== S.config.calendarId) { S.config.calendarId = cid; touch(S.config); }
  }
  let ops = 0;
  for (const t of todo) {
    if (ops++ >= 40) break; // 한 번에 너무 많이 보내지 않도록 나눠서 처리
    const want = on && !t.deleted && !t.done && !!t.due;
    if (want) {
      let ok = false;
      if (t.calEventId) ok = await GSync.calPatch(cid, t.calEventId, t);
      if (!ok) t.calEventId = await GSync.calInsert(cid, t);
      t.calHash = calHash(t); touch(t);
    } else {
      await GSync.calDelete(cid, t.calEventId);
      t.calEventId = null; t.calHash = null; touch(t);
    }
  }
}

let syncing = false, syncTimer = null, needReauth = false;
function scheduleSync(ms = 4000) { clearTimeout(syncTimer); if (GSync.isSignedIn()) syncTimer = setTimeout(() => doSync(false), ms); }
function relTime(ms) { const d = Math.round((now() - ms) / 60000); return d < 1 ? '방금 동기화' : d < 60 ? `${d}분 전 동기화` : `${Math.round(d / 60)}시간 전 동기화`; }

async function doSync(interactive) {
  if (syncing) return;
  if (!GSync.isSignedIn() && !interactive) return;
  if (!navigator.onLine) { setSync('err', '오프라인'); return; }
  try {
    if (!GSync.hasToken()) {
      if (!interactive) { needReauth = true; setSync('err', '눌러서 다시 연결'); return; }
      await GSync.signIn(GSync.isSignedIn() ? '' : 'consent');
    }
    syncing = true; setSync('busy', '동기화 중');
    const id = await GSync.findFile();
    if (id) { const remote = await GSync.download(id); if (remote && remote.tasks) S = merge(S, remote); }
    await syncCalendar();
    purge();
    await GSync.upload(id, S);
    persist(); LP.lastSync = now(); saveLP(); needReauth = false;
    setSync('ok', relTime(LP.lastSync));
    render();
  } catch (e) {
    console.error(e);
    if (e.auth) { needReauth = true; setSync('err', '눌러서 다시 연결'); }
    else { setSync('err', '동기화 실패'); if (interactive) toast(e.message || '동기화하지 못했어요'); }
  } finally { syncing = false; }
}

// ---------------- 전체 렌더 ----------------
function render() { renderSide(); renderMain(); if (curId) renderDetail(); }
function setView(v) { LP.view = v; query = ''; $('#searchInput').value = ''; saveLP(); closeDrawer(); if (curId && window.innerWidth <= 900) { curId = null; $('#detail').classList.remove('show'); } render(); }
const closeDrawer = () => { $('#side').classList.remove('show'); $('#scrim').classList.remove('show'); };

// ---------------- 이벤트 ----------------
$('#side').addEventListener('click', e => {
  const a = e.target.closest('[data-act]');
  if (a) {
    e.stopPropagation();
    const id = a.dataset.id, act = a.dataset.act;
    if (act === 'toggleFolder') { LP.closed[id] = !LP.closed[id]; saveLP(); renderSide(); }
    else if (act === 'editFolder') folderModal(id);
    else if (act === 'editList') listModal(id);
    else if (act === 'addList') listModal(null);
    else if (act === 'addFolder') folderModal(null);
    else if (act === 'settings') { closeDrawer(); settingsModal(); }
    else if (act === 'syncNow') doSync(true);
    return;
  }
  const v = e.target.closest('[data-view]'); if (v) setView(v.dataset.view);
});
$('#menuBtn').onclick = () => { $('#side').classList.add('show'); $('#scrim').classList.add('show'); };
$('#scrim').onclick = closeDrawer;
$('#searchBtn').onclick = () => { const b = $('#searchBox'); b.classList.toggle('show'); $('#searchBtn').classList.toggle('on'); if (b.classList.contains('show')) $('#searchInput').focus(); else { query = ''; $('#searchInput').value = ''; render(); } };
$('#searchInput').oninput = e => { query = e.target.value.trim(); renderMain(); renderSide(); };
$('#sortBtn').onclick = () => { const order = ['due', 'priority', 'title']; LP.sort = order[(order.indexOf(LP.sort) + 1) % 3]; saveLP(); renderMain(); toast('정렬: ' + SORT_NAME[LP.sort]); };
$('#doneBtn').onclick = () => { LP.showDone = !LP.showDone; saveLP(); renderMain(); toast(LP.showDone ? '완료한 할 일도 보여요' : '완료한 할 일을 숨겼어요'); };
const doAdd = () => { const i = $('#addInput'); const v = i.value.trim(); if (!v) return; const t = addFromInput(v); i.value = ''; if (t && t.due && !tasksFor(LP.view).includes(t)) toast(`'${viewName(LP.view)}' 밖의 날짜라 다른 보기에 있어요: ${fmtDue(t)}`); };
$('#addBtn').onclick = doAdd;
$('#addInput').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) doAdd(); });

$('#list').addEventListener('click', e => {
  const row = e.target.closest('.task'); if (!row) return;
  if (e.target.closest('[data-act=toggle]')) toggleDone(row.dataset.id);
  else openDetail(row.dataset.id);
});
$('#cal').addEventListener('click', e => {
  const b = e.target.closest('[data-cal]');
  if (b) {
    const n = +b.dataset.cal; const base = LP.calMonth ? parseYmd(LP.calMonth) : new Date();
    LP.calMonth = n === 0 ? null : ymd(new Date(base.getFullYear(), base.getMonth() + n, 1)); saveLP(); renderCal(); return;
  }
  const chip = e.target.closest('.chip'); if (chip) { openDetail(chip.dataset.id); return; }
  const day = e.target.closest('.day'); if (day) dayModal(day.dataset.date);
});

const D = $('#detail');
D.addEventListener('input', e => {
  const f = e.target.dataset.f;
  if (f === 'title') updCur(t => t.title = e.target.value);
  else if (f === 'notes') updCur(t => t.notes = e.target.value);
  else if (e.target.dataset.sub != null) updCur(t => t.subtasks[+e.target.dataset.sub].title = e.target.value);
});
D.addEventListener('change', e => {
  const f = e.target.dataset.f, v = e.target.value;
  if (f === 'due') updCur(t => { const had = !!t.due; t.due = v || null; if (!t.due) { t.time = null; t.reminders = []; t.repeat = 'none'; } else if (!had && !(t.reminders || []).length) t.reminders = [0]; }, true);
  else if (f === 'time') updCur(t => { t.time = v || null; t.reminders = (t.reminders || []).filter(m => t.time ? true : (m === 0 || m === 1440)); if (!t.reminders.length) t.reminders = [0]; }, true);
  else if (f === 'repeat') updCur(t => t.repeat = v, true);
  else if (f === 'listId') updCur(t => t.listId = v, true);
  else if (f === 'tags') updCur(t => t.tags = [...new Set(v.split(/[,，]/).map(s => s.trim().replace(/^#/, '')).filter(Boolean))], true);
});
D.addEventListener('click', e => {
  const el = e.target.closest('[data-d],[data-rem],[data-pr],[data-st],[data-sd]'); if (!el) return;
  const d = el.dataset.d;
  if (d === 'close') closeDetail();
  else if (d === 'toggle') toggleDone(curId);
  else if (d === 'delete') deleteTask(curId);
  else if (d === 'date') updCur(t => { const had = !!t.due; t.due = addDays(today(), +el.dataset.v); if (!had && !(t.reminders || []).length) t.reminders = [0]; }, true);
  else if (d === 'clearDate') updCur(t => { t.due = null; t.time = null; t.reminders = []; t.repeat = 'none'; }, true);
  else if (el.dataset.rem != null) updCur(t => { const m = +el.dataset.rem; const r = new Set(t.reminders || []); r.has(m) ? r.delete(m) : r.add(m); t.reminders = [...r].sort((a, b) => a - b).slice(0, 5); }, true);
  else if (el.dataset.pr != null) updCur(t => t.priority = +el.dataset.pr, true);
  else if (el.dataset.st != null) updCur(t => { const s = t.subtasks[+el.dataset.st]; s.done = !s.done; }, true);
  else if (el.dataset.sd != null) updCur(t => t.subtasks.splice(+el.dataset.sd, 1), true);
});
D.addEventListener('keydown', e => {
  if (e.target.dataset.d === 'subadd' && e.key === 'Enter' && !e.isComposing) {
    const v = e.target.value.trim(); if (!v) return;
    updCur(t => (t.subtasks = t.subtasks || []).push({ id: uid(), title: v, done: false }), true);
    const inp = D.querySelector('[data-d=subadd]'); if (inp) inp.focus();
  }
  if (e.target.dataset.f === 'title' && e.key === 'Enter' && !e.isComposing) e.target.blur();
});
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal') closeModal(); });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { if ($('#modal').classList.contains('show')) closeModal(); else if (curId) closeDetail(); else closeDrawer(); }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); $('#searchBtn').click(); }
});
// 토큰이 만료됐을 때: 화면을 누르는 순간 조용히 다시 연결 (브라우저 팝업 차단을 피하려고 클릭 시점에 실행)
document.addEventListener('click', () => {
  if (needReauth && GSync.isSignedIn() && !GSync.hasToken() && !syncing) { needReauth = false; doSync(true); }
}, true);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { checkReminders(); render(); scheduleSync(500); } });
window.addEventListener('online', () => scheduleSync(500));
window.addEventListener('storage', e => { if (e.key === KEY) { S = load(); render(); } });

// ---------------- 시작 ----------------
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(err => console.warn('서비스 워커 등록 실패', err));
  navigator.serviceWorker.addEventListener('message', e => { if (e.data && e.data.open && S.tasks[e.data.open]) openDetail(e.data.open); });
}
const qid = new URLSearchParams(location.search).get('task');
render();
if (qid && S.tasks[qid]) openDetail(qid);
if (GSync.isSignedIn()) {
  if (GSync.hasToken()) doSync(false); else { needReauth = true; setSync('err', '눌러서 다시 연결'); }
}
setInterval(checkReminders, 30000); checkReminders();
setInterval(() => { if (GSync.hasToken()) doSync(false); else if (LP.lastSync && syncState.cls === 'ok') setSync('ok', relTime(LP.lastSync)); }, 120000);
setInterval(() => { if (!curId) renderMain(); }, 60000); // 시간이 지나 기한이 넘은 할 일을 빨간색으로 바꿈
})();
