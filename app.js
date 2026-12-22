'use strict';

// 할 일 하나: { id, title, due: 'YYYY-MM-DD' 또는 '', done }
const KEY = 'todo.items';
const $ = (selector) => document.querySelector(selector);

let items = load();
let editing = null;
let undoItems = [];
let toastTimer;

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    return Array.isArray(saved) ? saved.filter((i) => i && typeof i.title === 'string') : [];
  } catch {
    return [];
  }
}

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(items));
    $('#warning').hidden = true;
  } catch {
    $('#warning').hidden = false;
  }
  render();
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
  $('#summary').textContent = open.length ? `남은 일 ${open.length}개` : items.length ? '모두 끝냈어요' : '';

  const sections = groups.filter(([, , list]) => list.length).map(([name, className, list]) => {
    const head = el('div', { className: 'head' }, el('h2', {}, name, el('span', {}, String(list.length))));
    if (className === 'done') {
      head.append(el('button', { type: 'button', className: 'plain', onclick: () => remove(list) }, '모두 삭제'));
    }
    return el('section', { className }, head, el('ul', {}, ...list.map((i) => row(i, today))));
  });
  if (!items.length) sections.push(el('p', { className: 'empty' }, '아직 할 일이 없어요. 위에 첫 번째 할 일을 적어보세요.'));
  $('#lists').replaceChildren(...sections);
}

function row(item, today) {
  if (editing === item.id) return el('li', {}, editForm(item));

  const check = el('input', { type: 'checkbox', checked: item.done, ariaLabel: `${item.title} 완료` });
  check.onchange = () => { item.done = check.checked; save(); };

  const body = el('button', { type: 'button', className: 'body', title: '눌러서 수정' }, el('b', {}, item.title));
  if (item.due && item.due !== today) body.append(el('small', {}, formatDate(item.due)));
  body.onclick = () => { editing = item.id; render(); $('li form input').focus(); };

  return el('li', {}, el('label', { className: 'check' }, check), body,
    el('button', { type: 'button', className: 'plain', ariaLabel: `${item.title} 삭제`, onclick: () => remove([item]) }, '삭제'));
}

function editForm(item) {
  const title = el('input', { type: 'text', value: item.title, maxLength: 200, ariaLabel: '할 일 수정' });
  const due = el('input', { type: 'date', value: item.due });
  const close = () => { editing = null; render(); };
  const form = el('form', {}, title, el('label', { className: 'date' }, '날짜 ', due),
    el('button', { type: 'button', className: 'plain', onclick: close }, '취소'),
    el('button', { className: 'primary' }, '저장'));
  form.onsubmit = (e) => {
    e.preventDefault();
    if (!title.value.trim()) return title.focus();
    item.title = title.value.trim();
    item.due = due.value;
    editing = null;
    save();
  };
  // 한글 조합 중에 누른 Esc는 글자 입력기가 쓰는 것이므로 무시한다.
  form.onkeydown = (e) => { if (e.key === 'Escape' && !e.isComposing) close(); };
  return form;
}

function remove(list) {
  undoItems = items.map((item, index) => ({ item, index })).filter(({ item }) => list.includes(item));
  items = items.filter((i) => !list.includes(i));
  save();
  $('#toast span').textContent = list.length === 1 ? '할 일을 삭제했어요' : `${list.length}개를 삭제했어요`;
  $('#toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 6000);
}

$('#toast button').onclick = () => {
  undoItems.forEach(({ item, index }) => items.splice(index, 0, item));
  undoItems = [];
  $('#toast').hidden = true;
  save();
};

$('#add').onsubmit = (e) => {
  e.preventDefault();
  const title = $('#title').value.trim();
  if (title) {
    items.unshift({ id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, title, due: $('#due').value, done: false });
    e.target.reset();
    save();
  }
  $('#title').focus();
};

// 다른 탭에서 바꾼 내용과, 자정이 지나 바뀐 날짜를 반영한다.
addEventListener('storage', (e) => {
  if (e.key === KEY || e.key === null) { items = load(); editing = null; render(); }
});
document.addEventListener('visibilitychange', () => { if (!document.hidden && !editing) render(); });

render();

// 홈 화면 설치와 오프라인 실행용. 파일을 직접 열었을 때는 지원되지 않는다.
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('오프라인 기능을 켜지 못했어요', e));
}
