// Google 로그인, 드라이브(appDataFolder) 저장, 캘린더 연동
window.GSync = (() => {
  const SCOPES = 'https://www.googleapis.com/auth/drive.appdata https://www.googleapis.com/auth/calendar.app.created';
  const FILE = 'todo-data.json';
  const DRIVE = 'https://www.googleapis.com/drive/v3';
  const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
  const CAL = 'https://www.googleapis.com/calendar/v3';
  let tokenClient = null, token = null, tokenExp = 0, pending = null;

  try { const s = JSON.parse(localStorage.getItem('gtoken') || 'null'); if (s) { token = s.t; tokenExp = s.e; } } catch (e) {}

  const clientId = () => (window.TODO_CONFIG && TODO_CONFIG.GOOGLE_CLIENT_ID) || localStorage.getItem('clientId') || '';
  const gisReady = () => !!(window.google && google.accounts && google.accounts.oauth2);

  function init() {
    if (tokenClient) return true;
    if (!gisReady() || !clientId()) return false;
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: clientId(),
      scope: SCOPES,
      callback: r => {
        if (r.error) { pending && pending.rej(new Error(r.error)); }
        else {
          token = r.access_token; tokenExp = Date.now() + (r.expires_in || 3600) * 1000;
          localStorage.setItem('gtoken', JSON.stringify({ t: token, e: tokenExp }));
          localStorage.setItem('gsigned', '1');
          pending && pending.res();
        }
        pending = null;
      },
      error_callback: e => { pending && pending.rej(new Error(e && e.type || '로그인 창이 닫혔어요')); pending = null; }
    });
    return true;
  }

  const hasToken = () => !!token && Date.now() < tokenExp - 60000;
  const isSignedIn = () => localStorage.getItem('gsigned') === '1';

  function signIn(prompt) {
    return new Promise((res, rej) => {
      if (!clientId()) return rej(new Error('설정에서 Google 클라이언트 ID를 먼저 넣어 주세요'));
      if (!init()) return rej(new Error('Google 로그인 스크립트를 불러오지 못했어요. 인터넷 연결을 확인하세요'));
      pending = { res, rej };
      tokenClient.requestAccessToken({ prompt: prompt == null ? '' : prompt });
    });
  }

  function signOut() {
    if (token && gisReady()) { try { google.accounts.oauth2.revoke(token, () => {}); } catch (e) {} }
    token = null; tokenExp = 0;
    localStorage.removeItem('gtoken'); localStorage.removeItem('gsigned');
  }

  async function api(url, opt = {}) {
    const r = await fetch(url, { ...opt, headers: { Authorization: 'Bearer ' + token, ...(opt.headers || {}) } });
    if (r.status === 401) {
      token = null; localStorage.removeItem('gtoken');
      const err = new Error('Google 연결이 만료됐어요'); err.auth = true; throw err;
    }
    return r;
  }

  // ---------- Drive ----------
  async function findFile() {
    const q = encodeURIComponent(`name='${FILE}'`);
    const r = await api(`${DRIVE}/files?spaces=appDataFolder&q=${q}&fields=files(id,modifiedTime)&orderBy=modifiedTime desc`);
    if (!r.ok) throw new Error('드라이브 파일 조회 실패 (' + r.status + ')');
    const j = await r.json();
    return j.files && j.files[0] ? j.files[0].id : null;
  }

  async function download(id) {
    const r = await api(`${DRIVE}/files/${id}?alt=media`);
    if (!r.ok) throw new Error('드라이브에서 읽기 실패 (' + r.status + ')');
    return r.json();
  }

  async function upload(id, data) {
    const body = JSON.stringify(data);
    let r;
    if (id) {
      r = await api(`${UPLOAD}/files/${id}?uploadType=media`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body });
    } else {
      const b = 'todo' + Date.now();
      const meta = JSON.stringify({ name: FILE, parents: ['appDataFolder'] });
      const multipart = `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${b}\r\nContent-Type: application/json\r\n\r\n${body}\r\n--${b}--`;
      r = await api(`${UPLOAD}/files?uploadType=multipart&fields=id`, { method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + b }, body: multipart });
    }
    if (!r.ok) throw new Error('드라이브에 저장 실패 (' + r.status + ')');
    return id || (await r.json()).id;
  }

  // ---------- Calendar ----------
  const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Seoul';
  function nextDay(ymd) {
    const [y, m, d] = ymd.split('-').map(Number);
    const dt = new Date(y, m - 1, d + 1);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  }

  async function ensureCalendar(calendarId) {
    if (calendarId) {
      const r = await api(`${CAL}/calendars/${encodeURIComponent(calendarId)}`);
      if (r.ok) return calendarId;
    }
    const r = await api(`${CAL}/calendars`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ summary: '할 일', description: '할 일 앱에서 자동으로 관리하는 캘린더', timeZone: tz() })
    });
    if (!r.ok) throw new Error('캘린더 만들기 실패 (' + r.status + ')');
    return (await r.json()).id;
  }

  function eventBody(t) {
    const ev = { summary: t.title || '(제목 없음)', description: (t.notes ? t.notes + '\n\n' : '') + '할 일 앱에서 만든 일정' };
    const rem = (t.reminders || []).slice(0, 5);
    if (t.time) {
      const s = new Date(`${t.due}T${t.time}:00`);
      const e = new Date(s.getTime() + 30 * 60000);
      ev.start = { dateTime: s.toISOString(), timeZone: tz() };
      ev.end = { dateTime: e.toISOString(), timeZone: tz() };
      ev.reminders = { useDefault: false, overrides: rem.map(m => ({ method: 'popup', minutes: m })) };
    } else {
      ev.start = { date: t.due }; ev.end = { date: nextDay(t.due) };
      // 종일 일정은 '1일 전 9시'만 캘린더 알림으로 보낼 수 있어요 (전날 09:00 = 시작 15시간 전)
      ev.reminders = { useDefault: false, overrides: rem.includes(1440) ? [{ method: 'popup', minutes: 900 }] : [] };
    }
    return ev;
  }

  async function calInsert(cid, t) {
    const r = await api(`${CAL}/calendars/${encodeURIComponent(cid)}/events`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(eventBody(t)) });
    if (!r.ok) throw new Error('캘린더 일정 추가 실패 (' + r.status + ')');
    return (await r.json()).id;
  }

  async function calPatch(cid, eid, t) {
    const r = await api(`${CAL}/calendars/${encodeURIComponent(cid)}/events/${eid}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(eventBody(t)) });
    if (r.status === 404 || r.status === 410) return false;
    if (!r.ok) throw new Error('캘린더 일정 수정 실패 (' + r.status + ')');
    return true;
  }

  async function calDelete(cid, eid) {
    const r = await api(`${CAL}/calendars/${encodeURIComponent(cid)}/events/${eid}`, { method: 'DELETE' });
    if (!r.ok && r.status !== 404 && r.status !== 410) throw new Error('캘린더 일정 삭제 실패 (' + r.status + ')');
  }

  return { clientId, init, hasToken, isSignedIn, signIn, signOut, findFile, download, upload, ensureCalendar, calInsert, calPatch, calDelete };
})();
