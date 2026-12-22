'use strict';

// 할 일 하나: { id, title, due: 'YYYY-MM-DD' 또는 '', done, created: 만든 시각 }
const KEY = 'todo.items';
const ACCOUNT_KEY = 'todo.account'; // 지난번에 로그인해 있었는지
const $ = (selector) => document.querySelector(selector);

let items = load();
let writeRemote = null; // 로그인하면 sync.js가 넣어 주는 저장 함수
let waiting = location.protocol !== 'file:' && localStorageGet(ACCOUNT_KEY) === '1';
let editing = null;
let undoItems = [];
let toastTimer;

function localStorageGet(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function load() {
  try {
    return JSON.parse(localStorageGet(KEY)).filter((i) => i && i.id && i.title).map((i) => ({
      id: String(i.id),
      title: String(i.title).slice(0, 200),
      due: /^\d{4}-\d{2}-\d{2}$/.test(i.due) ? i.due : '',
      done: Boolean(i.done),
      created: i.created || parseInt(i.id, 10) || 0,
    }));
  } catch {
    return [];
  }
}

function warn(message) {
  $('#warning').textContent = message;
  $('#warning').hidden = !message;
}

// 바뀐 것과 지운 것을 화면에 바로 반영하고 저장한다.
function commit(changed, removed = []) {
  const gone = new Set([...changed, ...removed].map((i) => i.id));
  items = [...items.filter((i) => !gone.has(i.id)), ...changed];
  if (writeRemote) {
    writeRemote(changed, removed).catch((e) => {
      console.error(e);
      warn('연동 저장에 실패했어요. 잠시 뒤 다시 해보세요.');
    });
  } else {
    try {
      localStorage.setItem(KEY, JSON.stringify(items));
      warn('');
    } catch {
      warn('이 브라우저에 저장하지 못했어요. 창을 닫으면 바뀐 내용이 사라질 수 있어요.');
    }
  }
  render();
}

function update(id, patch) {
  const item = items.find((i) => i.id === id); // 다른 기기에서 지웠으면 없을 수 있다
  if (item) commit([{ ...item, ...patch }]);
  else render();
}

// toISOString()은 UTC 기준이라 한국에서는 오전 9시 전에 어제 날짜가 된다.
function todayKey() {
  const d = new Date();
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
}

function formatDate(key) {
  const date = new Date(key + 'T00:00:00');
  const options = { month: 'long', day: 'numeric', weekday: 'short' };
  if (date.getFullYear() !== new Date().getFullYear()) options.year = 'numeric';
  return date.toLocaleDateString('ko-KR', options);
}

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function render() {
  const today = todayKey();
  items.sort((a, b) => b.created - a.created);
  const open = items.filter((i) => !i.done);
  const byDue = (a, b) => a.due.localeCompare(b.due);
  const groups = [
    ['지난 할 일', 'late', open.filter((i) => i.due && i.due < today).sort(byDue)],
    ['오늘', '', open.filter((i) => i.due === today)],
    ['다가오는 일', '', open.filter((i) => i.due > today).sort(byDue)],
    ['날짜 없음', '', open.filter((i) => !i.due)],
    ['완료', 'done', items.filter((i) => i.done)],
  ];

  $('#today').textContent = new Date().toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'long' });
  $('#summary').textContent = waiting ? '' : open.length ? `남은 일 ${open.length}개` : items.length ? '모두 끝냈어요' : '';

  const sections = groups.filter(([, , list]) => list.length).map(([name, className, list]) => {
    const head = el('div', { className: 'head' }, el('h2', {}, name, el('span', {}, String(list.length))));
    if (className === 'done') {
      head.append(el('button', { type: 'button', className: 'plain', onclick: () => remove(list) }, '모두 삭제'));
    }
    return el('section', { className }, head, el('ul', {}, ...list.map((i) => row(i, today))));
  });
  if (waiting) sections.splice(0, Infinity, el('p', { className: 'empty' }, '불러오는 중이에요…'));
  else if (!items.length) sections.push(el('p', { className: 'empty' }, '아직 할 일이 없어요. 위에 첫 번째 할 일을 적어보세요.'));
  $('#add button').disabled = waiting;
  $('#lists').replaceChildren(...sections);
}

function row(item, today) {
  if (editing === item.id) return el('li', {}, editForm(item));

  const check = el('input', { type: 'checkbox', checked: item.done, ariaLabel: `${item.title} 완료` });
  check.onchange = () => update(item.id, { done: check.checked });

  const body = el('button', { type: 'button', className: 'body', title: '눌러서 수정' }, el('b', {}, item.title));
  if (item.due && item.due !== today) body.append(el('small', {}, formatDate(item.due)));
  body.onclick = () => { editing = item.id; render(); $('li form input').focus(); };

  return el('li', {}, el('label', { className: 'check' }, check), body,
    el('button', { type: 'button', className: 'plain', ariaLabel: `${item.title} 삭제`, onclick: () => remove([item]) }, '삭제'));
}

function editForm(item) {
  const title = el('input', { type: 'text', value: item.title, maxLength: 200, ariaLabel: '할 일 수정' });
  const due = el('input', { type: 'date', max: '9999-12-31', value: item.due });
  const close = () => { editing = null; render(); };
  const form = el('form', {}, title, el('label', { className: 'date' }, '날짜 ', due),
    el('button', { type: 'button', className: 'plain', onclick: close }, '취소'),
    el('button', { className: 'primary' }, '저장'));
  form.onsubmit = (e) => {
    e.preventDefault();
    if (!title.value.trim()) return title.focus();
    editing = null;
    update(item.id, { title: title.value.trim(), due: due.value });
  };
  // 한글 조합 중에 누른 Esc는 글자 입력기가 쓰는 것이므로 무시한다.
  form.onkeydown = (e) => { if (e.key === 'Escape' && !e.isComposing) close(); };
  return form;
}

function remove(list) {
  undoItems = list;
  commit([], list);
  $('#toast span').textContent = list.length === 1 ? '할 일을 삭제했어요' : `${list.length}개를 삭제했어요`;
  $('#toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 6000);
}

$('#toast button').onclick = () => {
  $('#toast').hidden = true;
  commit(undoItems);
  undoItems = [];
};

$('#add').onsubmit = (e) => {
  e.preventDefault();
  const title = $('#title').value.trim();
  if (title && !waiting) {
    const created = Date.now();
    const item = { id: `${created}-${Math.random().toString(36).slice(2)}`, title, due: $('#due').value, done: false, created };
    e.target.reset();
    commit([item]);
  }
  $('#title').focus();
};

// 다른 탭에서 바꾼 내용과, 자정이 지나 바뀐 날짜를 반영한다.
addEventListener('storage', (e) => {
  if (!writeRemote && (e.key === KEY || e.key === null)) { items = load(); editing = null; render(); }
});
document.addEventListener('visibilitychange', () => { if (!document.hidden && !editing) render(); });

// 계정을 바꿀 때 앞 계정의 할 일이 되돌리기로 넘어가지 않게 한다.
function reset() {
  editing = null;
  undoItems = [];
  $('#toast').hidden = true;
  warn('');
}

function setAccount(email) {
  try { localStorage.setItem(ACCOUNT_KEY, email ? '1' : '0'); } catch { /* 저장이 막힌 브라우저 */ }
  $('#account').hidden = false;
  $('#account span').textContent = email ? `${email} 연동 중` : '로그인하면 다른 기기에서도 볼 수 있어요';
  $('#account button').textContent = email ? '로그아웃' : '구글로 로그인';
}

// sync.js가 쓰는 연결 창구
window.todoApp = {
  connect(email, write) {
    reset();
    writeRemote = write;
    waiting = true;
    items = [];
    setAccount(email);
    render();
    // 로그인 전에 이 기기에 적어 둔 할 일을 계정으로 옮긴다. 서버가 받은 뒤에만 지운다.
    const local = load();
    if (local.length) {
      write(local, []).then(() => localStorage.removeItem(KEY)).catch((e) => {
        console.error(e);
        warn('이 기기의 할 일을 계정으로 옮기지 못했어요. 이 기기에는 그대로 남아 있어요.');
      });
    }
  },
  receive(list) {
    items = list;
    waiting = false;
    if (!editing) render(); // 수정 중이면 입력하던 글자를 지키고, 끝난 뒤 반영한다
  },
  fail() {
    waiting = false;
    warn('연동 서버에 연결하지 못했어요. 새로고침해 보세요.');
    render();
  },
  disconnect() {
    reset();
    writeRemote = null;
    waiting = false;
    items = load();
    setAccount('');
    render();
  },
};

$('#account button').onclick = async () => {
  warn('');
  try {
    await (writeRemote ? todoApp.signOut() : todoApp.signIn());
  } catch (e) {
    if (e.code === 'auth/popup-closed-by-user' || e.code === 'auth/cancelled-popup-request') return;
    console.error(e);
    warn(e.code === 'auth/popup-blocked' ? '로그인 창이 막혔어요. 브라우저에서 팝업을 허용해 주세요.' : `로그인하지 못했어요. (${e.code || e.message})`);
  }
};

render();

// 연동, 홈 화면 설치, 오프라인 실행은 인터넷 주소로 열었을 때만 된다.
if (location.protocol !== 'file:') {
  import('./sync.js').catch((e) => { console.error(e); todoApp.fail(); });
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('오프라인 기능을 켜지 못했어요', e));
  }
}
