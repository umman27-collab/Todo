'use strict';

// 항목 하나: { id, title, due, done, created }
// - due가 ''이면 할 일, 'YYYY-MM-DD'이면 그날의 일정이다.
// - created는 처음에는 만든 시각이고, 순서를 바꾸면 달라지는 정렬 값이다. 할 일은 큰 값이 위에 온다.
// - id가 'motto-'로 시작하면 맨 위 칠판의 기억할 말이다. 하나만 적을 수 있던 때의 id는 'motto'다.
const KEY = 'todo.items';
const ACCOUNT_KEY = 'todo.account'; // 지난번에 로그인해 있었는지
// - id가 'info-'로 시작하면 체크하지 않고 알고만 있으면 되는 일정(알아둘 일)이다.
// - id가 'repeat-', 'occ-', 'skip-'으로 시작하면 반복 일정이다. 자세한 것은 '반복 일정' 부분에 있다.
// - id가 'routine-', 'kept-'로 시작하면 루틴이다. 자세한 것은 '루틴' 부분에 있다.
// - id가 'diary-'로 시작하면 due 날짜의 일기 조각이다. 자세한 것은 '일기' 부분에 있다.
const CACHE_KEY = 'todo.cache'; // 로그인했을 때 마지막으로 본 내용. 열자마자 보여 주려고 둔다
const QUEUE_KEY = 'todo.queue';
const NEW_ROUTINE = 'new-routine'; // 새 루틴을 적는 중일 때의 editing 값
const NEW_MOTTO = 'new-motto'; // 새 말을 적는 중일 때의 editing 값
const $ = (selector) => document.querySelector(selector);

let items = [];
let writeRemote = null; // 로그인하면 sync.js가 넣어 주는 저장 함수
let waiting = location.protocol !== 'file:' && localStorageGet(ACCOUNT_KEY) === '1';
let queue = []; // 계정에 연결되기 전에 바꾼 것. 연결되면 보낸다
items = load(waiting ? CACHE_KEY : KEY);
if (waiting) {
  try { queue = JSON.parse(localStorageGet(QUEUE_KEY)) || []; } catch { /* 없던 것으로 본다 */ }
}
let editing = null; // 수정 중인 항목의 id
let dragging = false;
let undo = null;
let toastTimer;
let checkTimer;
let diaryDay = null; // 일기 칸에 지금 불러와 있는 날짜
let diaryDirty = false;
let diaryTimer;
let selected = todayKey();
let month = selected.slice(0, 7);

function localStorageGet(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function load(key = KEY) {
  try {
    return JSON.parse(localStorageGet(key)).filter((i) => i && i.id && i.title).map((i) => ({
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
function commit(changed, removed = [], draw = true) {
  const gone = new Set([...changed, ...removed].map((i) => i.id));
  items = [...items.filter((i) => !gone.has(i.id)), ...changed];
  if (writeRemote) {
    send(changed, removed);
  } else if (waiting) {
    queue.push([changed, removed]);
    saveQueue();
  } else {
    try {
      localStorage.setItem(KEY, JSON.stringify(items));
      warn('');
    } catch {
      warn('이 브라우저에 저장하지 못했어요. 창을 닫으면 바뀐 내용이 사라질 수 있어요.');
    }
  }
  if (draw) render();
}

function send(changed, removed) {
  saveCache();
  return writeRemote(changed, removed).catch((e) => {
    console.error(e);
    warn('연동 저장에 실패했어요. 잠시 뒤 다시 해보세요.');
  });
}

function saveCache() {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(items)); } catch { /* 없어도 느려질 뿐이다 */ }
}

function saveQueue() {
  saveCache();
  try {
    if (queue.length) localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
    else localStorage.removeItem(QUEUE_KEY);
  } catch {
    warn('이 브라우저에 저장하지 못했어요. 창을 닫으면 바뀐 내용이 사라질 수 있어요.');
  }
}

function update(id, patch, draw = true) {
  const item = items.find((i) => i.id === id); // 다른 기기에서 지웠으면 없을 수 있다
  if (item) commit([{ ...item, ...patch }], [], draw);
  else render();
}

// toISOString()은 UTC 기준이라 한국에서는 오전 9시 전에 어제 날짜가 된다.
function toKey(d) {
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
}

function todayKey() {
  return toKey(new Date());
}

function formatDate(key, weekday = 'short') {
  const date = new Date(key + 'T00:00:00');
  const options = { month: 'long', day: 'numeric', weekday };
  if (date.getFullYear() !== new Date().getFullYear()) options.year = 'numeric';
  return date.toLocaleDateString('ko-KR', options);
}

function holidayLabel(key) {
  return HOLIDAYS.has(key) ? `, ${HOLIDAYS.get(key)}` : '';
}

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

const isMotto = (i) => i.id === 'motto' || i.id.startsWith('motto-');
const isDiary = (i) => i.id.startsWith('diary-');
const isRepeat = (i) => /^(repeat|occ|skip)-/.test(i.id);
const isRoutine = (i) => /^(routine|kept)-/.test(i.id);
const isTask = (i) => !isMotto(i) && !isDiary(i) && !isRoutine(i) && !i.due;
const isEvent = (i) => !isMotto(i) && !isDiary(i) && !isRepeat(i) && !isRoutine(i) && Boolean(i.due); // 한 번짜리 일정
// 알아둘 일인지. 반복 일정은 반복 정보에 들어 있다.
const isInfo = (i) => (i.series ? i.series.info : i.id.startsWith('info-'));
const openTasks = () => items.filter((i) => isTask(i) && !i.done).sort((a, b) => b.created - a.created);

function render() {
  const today = todayKey();
  $('#today').textContent = new Date().toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'long' }) + holidayLabel(today);
  readBook();
  renderMottos();
  renderRoutines(today);
  renderAgenda(today);
  renderTasks();
  renderCalendar(today);
  renderDiary();

  const dueCount = lateEvents(today).length + eventsOn(today).filter((i) => !i.done && !isInfo(i)).length;
  $('[data-tab=tasks] span').textContent = openTasks().length || '';
  $('[data-tab=calendar] span').textContent = dueCount || '';
  $('main').setAttribute('aria-busy', String(waiting));
}

// ── 기억할 말 ──

function renderMottos() {
  const mottos = items.filter(isMotto).sort((a, b) => a.created - b.created);
  const rows = mottos.map((i) => {
    if (editing === i.id) return el('li', {}, mottoForm(i));
    const button = el('button', { type: 'button', title: '눌러서 수정' }, i.title);
    button.onclick = () => editMotto(i.id);
    return el('li', {}, button);
  });
  if (editing === NEW_MOTTO) rows.push(el('li', {}, mottoForm(null)));
  $('#mottos').replaceChildren(...rows);
  $('#mottos').dataset.size = rows.length < 2 ? 'big' : rows.length < 5 ? 'medium' : 'small';
  // 적어 둔 말이 있으면 말만 보인다. 새 말은 수정 화면의 '새 말 쓰기'로 넣는다.
  $('#motto-add').hidden = (waiting && !items.length) || rows.length > 0;
}

function editMotto(id) {
  editing = id;
  render();
  $('#mottos textarea').focus();
}

function mottoForm(motto) {
  const text = el('textarea', { rows: 2, maxLength: 200, value: motto?.title || '', placeholder: '항상 기억할 말을 적어주세요', ariaLabel: '기억할 말' });
  const close = () => { editing = null; render(); };
  const form = el('form', {}, text);
  if (motto) {
    form.append(
      el('button', { type: 'button', className: 'plain delete', onclick: () => { editing = null; remove([motto]); } }, '삭제'),
      el('button', { type: 'button', className: 'plain', onclick: () => {
        const title = text.value.trim();
        if (title && title !== motto.title) update(motto.id, { title });
        editMotto(NEW_MOTTO);
      } }, '새 말 쓰기'));
  }
  form.append(el('button', { type: 'button', className: 'plain', onclick: close }, '취소'), el('button', { className: 'primary' }, '저장'));
  form.onsubmit = (e) => {
    e.preventDefault();
    const title = text.value.trim();
    if (!title) return text.focus();
    editing = null;
    if (motto) return update(motto.id, { title });
    const now = Date.now();
    commit([{ id: `motto-${now}-${Math.random().toString(36).slice(2)}`, title, due: '', done: false, created: now }]);
  };
  form.onkeydown = (e) => { if (e.key === 'Escape' && !e.isComposing) close(); };
  return form;
}

$('#motto-add').onclick = () => editMotto(NEW_MOTTO);

// ── 할 일 ──

// 휴대폰에서 할 일만 봐도 놓치지 않게 지난 일정과 오늘 일정을 맨 위에 보인다. 넓은 화면은 캘린더가 옆에 있어 숨긴다.
function renderAgenda(today) {
  const late = lateEvents(today);
  const now = eventsOn(today);
  const parts = [];
  if (late.length) parts.push(el('h3', { className: 'late' }, `지난 일정 ${late.length}`), el('ul', { className: 'late' }, ...late.map((i) => row(i, false, true))));
  if (now.length) parts.push(el('h3', {}, `오늘 일정 ${now.length}`), el('ul', {}, ...now.map((i) => row(i))));
  if (parts.length || items.some((i) => i.id.startsWith('routine-'))) parts.push(el('h3', {}, '할 일'));
  $('#agenda').replaceChildren(...parts);
}

let doneOpen = false; // 완료한 일은 접어 두고, 펼쳤을 때만 보여 준다

function renderTasks() {
  const open = openTasks();
  const done = items.filter((i) => isTask(i) && i.done).sort((a, b) => b.created - a.created);
  const parts = [];
  if (waiting && !items.length) parts.push(el('p', { className: 'empty' }, '불러오는 중이에요…'));
  else if (open.length) parts.push(el('ul', { className: 'open' }, ...open.map((i) => row(i, open.length > 1))));
  else parts.push(el('p', { className: 'empty' }, done.length ? '모두 끝냈어요' : '아직 할 일이 없어요. 위에 첫 번째 할 일을 적어보세요.'));
  if (done.length) {
    const toggle = el('button', { type: 'button', className: 'plain', id: 'done-toggle', ariaLabel: `완료한 일 ${doneOpen ? '접기' : '펼치기'}`, onclick: () => {
      doneOpen = !doneOpen;
      editing = null;
      render();
      $('#done-toggle')?.focus({ preventScroll: true });
    } }, doneOpen ? '접기' : '펼치기');
    toggle.setAttribute('aria-expanded', String(doneOpen));
    parts.push(el('div', { className: 'head' }, el('h3', {}, `완료 ${done.length}`),
      el('div', {}, ...(doneOpen ? [el('button', { type: 'button', className: 'plain', onclick: () => remove(done) }, '모두 삭제')] : []), toggle)));
    if (doneOpen) parts.push(el('ul', { className: 'done' }, ...done.map((i) => row(i))));
  }
  $('#task-list').replaceChildren(...parts);
}

const DONE = '완료했어요';
const ALL_DONE = '할 일을 모두 끝냈어요!';

function checkCircle(check) {
  const circle = el('span', { className: 'check' });
  circle.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path pathLength="1" d="M7 12.6l3.5 3.5 6.7-7.6"/></svg>';
  circle.prepend(check);
  return circle;
}

function row(item, sortable = false, showDate = false) {
  if (editing === item.id) return el('li', {}, editForm(item));

  const check = el('input', { type: 'checkbox', checked: item.done, ariaLabel: `${item.title} 완료` });
  check.onchange = () => {
    const save = (done, draw) => (item.series ? checkOccurrence(item, done, draw) : update(item.id, { done }, draw));
    li.classList.toggle('checked', check.checked);
    save(check.checked, false);
    if (check.checked) {
      const all = isAllDone();
      celebrate(check, all);
      // 글씨만 눌러도 체크되므로, 잘못 눌렀을 때 바로 되돌릴 수 있게 한다.
      toast(all ? ALL_DONE : DONE, () => save(false, true));
    } else if ([DONE, ALL_DONE].includes($('#toast span').textContent)) {
      $('#toast').hidden = true;
    }
    // 저장은 바로 하고, 체크되는 모습이 보인 뒤에 목록을 옮긴다.
    if (moving.has(li)) moving.delete(li);
    else if (li.closest('.open, .done, .late')) moving.add(li);
    clearTimeout(checkTimer);
    checkTimer = setTimeout(moveChecked, 560);
  };

  const body = el('span', { className: 'body' }, el('b', {}, item.title));
  const notes = [showDate && formatDate(item.due), item.series && repeatName(item.series.freq, item.series.due)].filter(Boolean);
  if (notes.length) body.append(el('small', {}, notes.join(', ')));
  const edit = el('button', { type: 'button', className: 'edit', title: '수정', ariaLabel: `${item.title} 수정` });
  edit.onclick = () => {
    const home = li.closest('.page').id;
    editing = item.id;
    render();
    // 오늘 일정은 할 일과 일정 화면에 모두 있으므로 누른 쪽에 커서를 둔다.
    $(`#${home} li form input`)?.focus();
  };

  const info = isInfo(item);
  if (info) body.prepend(el('span', { className: 'sr' }, '알아둘 일: '));
  const circle = checkCircle(check);
  const li = el('li', { className: item.done ? 'checked' : info ? 'info' : '' },
    info ? el('div', { className: 'tap' }, el('span', { className: 'dot' }), body)
      : el('label', { className: 'tap' }, circle, body), edit);
  li.dataset.id = item.id;
  if (sortable) {
    const handle = el('button', { type: 'button', className: 'handle', title: '끌어서 순서 바꾸기', ariaLabel: `${item.title} 순서 바꾸기. 위아래 화살표 키로 옮길 수 있어요` });
    handle.onpointerdown = (e) => startDrag(e, li);
    handle.onkeydown = (e) => {
      const step = { ArrowUp: -1, ArrowDown: 1 }[e.key];
      if (!step) return;
      e.preventDefault();
      const ids = openTasks().map((i) => i.id);
      const from = ids.indexOf(item.id);
      if (from < 0 || !ids[from + step]) return;
      ids.splice(from + step, 0, ...ids.splice(from, 1));
      reorder(ids, item.id);
      document.querySelector(`li[data-id="${CSS.escape(item.id)}"] .handle`).focus();
    };
    li.append(handle);
  }
  return li;
}

// ── 움직임 ──

const calm = matchMedia('(prefers-reduced-motion: reduce)'); // 기기에서 동작 줄이기를 켠 경우
const moving = new Set(); // 체크해서 다른 목록으로 옮겨 갈 줄

function isAllDone() {
  readBook();
  const today = todayKey();
  return !openTasks().length && !lateEvents(today).length && eventsOn(today).every((i) => i.done || isInfo(i));
}

// 체크한 줄을 접은 뒤 새 자리에 나타나게 한다.
function moveChecked() {
  const ids = [...moving].map((li) => li.dataset.id);
  for (const li of moving) {
    if (calm.matches || !li.isConnected || li.style.overflow) continue;
    const h = `${li.offsetHeight}px`;
    li.style.overflow = 'hidden';
    li.animate({ height: [h, '0px'], minHeight: [h, '0px'], opacity: [1, 0], transform: ['none', 'translateX(1.5rem)'] },
      { duration: 240, easing: 'cubic-bezier(.4, 0, .2, 1)', fill: 'forwards' });
  }
  checkTimer = setTimeout(() => {
    moving.clear();
    if (editing || dragging) return;
    render();
    ids.forEach(arrive);
  }, ids.length && !calm.matches ? 240 : 0);
}

function arrive(id) {
  if (calm.matches) return;
  for (const li of document.querySelectorAll(`li[data-id="${CSS.escape(id)}"]`)) {
    li.animate({ opacity: [0, 1], transform: ['translateY(-.5rem) scale(.98)', 'none'] }, { duration: 320, easing: 'cubic-bezier(.2, .9, .3, 1.2)' });
  }
}

// 동그라미에서 빛 고리와 알갱이가 퍼진다. 남은 일이 없으면 색종이를 날린다.
function celebrate(node, all) {
  navigator.vibrate?.(all ? [12, 60, 24] : 12);
  if (calm.matches) return;
  const box = node.getBoundingClientRect();
  const layer = el('div', { className: 'burst', ariaHidden: 'true' }, el('i', { className: 'ring' }));
  layer.style.left = `${box.left + box.width / 2}px`;
  layer.style.top = `${box.top + box.height / 2}px`;
  document.body.append(layer);
  layer.firstChild.animate({ transform: ['scale(.5)', 'scale(2.3)'], opacity: [.9, 0] }, { duration: 520, easing: 'ease-out', fill: 'both' });
  const colors = ['#1f9a6c', '#8fdc9a', '#ffc36b', '#ff9270', '#6fb7e8'];
  const fly = (className, i, frames, options) => {
    const bit = el('i', { className });
    bit.style.background = colors[i % colors.length];
    layer.append(bit);
    bit.animate(frames, { fill: 'both', ...options });
  };
  for (let i = 0; i < 12; i++) {
    const angle = (i / 12) * Math.PI * 2;
    const far = i % 2 ? 30 : 46;
    const spot = (part) => `translate(${Math.cos(angle) * far * part}px, ${Math.sin(angle) * far * part}px)`;
    fly('spark', i, { transform: [`${spot(.3)} scale(.6)`, `${spot(.85)} scale(1.1)`, `${spot(1)} scale(0)`] }, { duration: 680, delay: 60, easing: 'ease-out' });
  }
  if (all) {
    for (let i = 0; i < 48; i++) {
      const x = (Math.random() - .15) * innerWidth;
      const up = Math.random() * Math.min(320, Math.max(70, box.top)); // 화면 위로 나가지 않을 만큼만
      const turn = Math.random() * 900 - 450;
      fly('paper', i, [
        { transform: 'translate(0, 0) scale(.4)', opacity: 1, easing: 'cubic-bezier(.1, .7, .4, 1)' },
        { transform: `translate(${x * .7}px, ${-up}px) rotate(${turn * .5}deg)`, opacity: 1, offset: .35, easing: 'cubic-bezier(.5, 0, .8, .6)' },
        { transform: `translate(${x}px, ${innerHeight * (.35 + Math.random() * .3)}px) rotate(${turn}deg)`, opacity: 0 },
      ], { duration: 1500 + Math.random() * 700, delay: 80 });
    }
  }
  setTimeout(() => layer.remove(), all ? 2400 : 800);
}

function editForm(item) {
  const title = el('input', { type: 'text', value: item.title, maxLength: 200, ariaLabel: '내용 수정' });
  const due = el('input', { type: 'date', max: '9999-12-31', value: item.due });
  const close = () => { editing = null; render(); };
  const { series } = item;
  const kind = kindPicker(isInfo(item));
  const repeat = el('select', { ariaLabel: '반복' });
  const repeatRow = el('div', { className: 'options' }, kind.node, repeat);
  const showRepeat = () => {
    fillRepeat(repeat, due.value || item.due || todayKey());
    repeatRow.hidden = !due.value;
  };
  due.oninput = showRepeat;
  due.required = Boolean(series);
  showRepeat();
  repeat.value = series?.freq || '';
  const deletes = series ? [
    el('button', { type: 'button', className: 'plain delete', onclick: () => { editing = null; skipOccurrence(item); } }, '이 날만 삭제'),
    el('button', { type: 'button', className: 'plain delete', onclick: () => { editing = null; endSeries(item); } }, '앞으로 모두 삭제'),
  ] : [el('button', { type: 'button', className: 'plain delete', onclick: () => { editing = null; remove([item]); } }, '삭제')];
  const form = el('form', {}, title, el('label', { className: 'date' }, item.due ? '날짜 ' : '일정으로 옮기기 ', due), repeatRow,
    ...deletes,
    el('button', { type: 'button', className: 'plain', onclick: close }, '취소'),
    el('button', { className: 'primary' }, '저장'));
  form.onsubmit = (e) => {
    e.preventDefault();
    if (!title.value.trim()) return title.focus();
    editing = null;
    const freq = due.value ? repeat.value : '';
    const info = Boolean(due.value) && kind.isInfo();
    if (series || freq) return saveRepeat(item, title.value.trim(), due.value, freq, info);
    if (info !== isInfo(item)) {
      if (due.value && due.value !== item.due) selectDay(due.value);
      const message = !due.value ? '날짜 없는 할 일로 옮겼어요' : info ? '알아둘 일로 바꿨어요' : '할 일로 바꿨어요';
      return change([newItem(title.value.trim(), due.value, info, item)], items.filter((i) => i.id === item.id), message);
    }
    if (due.value && due.value !== item.due) {
      selectDay(due.value);
      toast(`${formatDate(due.value)} 일정으로 옮겼어요`);
    } else if (!due.value && item.due) {
      toast('날짜 없는 할 일로 옮겼어요');
    }
    update(item.id, { title: title.value.trim(), due: due.value });
  };
  // 한글 조합 중에 누른 Esc는 글자 입력기가 쓰는 것이므로 무시한다.
  form.onkeydown = (e) => { if (e.key === 'Escape' && !e.isComposing) close(); };
  return form;
}

// ── 순서 바꾸기 ──

// ids는 새 순서. 옮긴 항목의 정렬 값만 앞뒤 항목 사이로 바꾸고, 사이에 자리가 없으면 전체를 다시 매긴다.
function reorder(ids, movedId) {
  const list = ids.map((id) => items.find((i) => i.id === id)).filter(Boolean);
  const at = list.findIndex((i) => i.id === movedId);
  if (at < 0) return render();
  const above = list[at - 1]?.created;
  const below = list[at + 1]?.created;
  let created;
  if (above === undefined) created = Math.max(Date.now(), (below ?? 0) + 1);
  else if (below === undefined) created = above - 1000;
  else created = (above + below) / 2;

  if ((above === undefined || created < above) && (below === undefined || created > below)) {
    commit([{ ...list[at], created }]);
  } else {
    const now = Date.now();
    commit(list.map((i, index) => ({ ...i, created: now - index * 1000 })));
  }
}

function startDrag(e, li) {
  if (e.button || dragging) return;
  e.preventDefault();
  const list = li.parentNode;
  const before = [...list.children].indexOf(li);
  const grab = e.clientY - li.getBoundingClientRect().top;
  dragging = true;
  li.classList.add('dragging');

  const move = (ev) => {
    if (ev.pointerId !== e.pointerId) return;
    if (ev.clientY < 70) scroller(li).scrollBy(0, -12);
    else if (ev.clientY > innerHeight - 120) scroller(li).scrollBy(0, 12);
    li.style.transform = '';
    const top = ev.clientY - grab;
    // 잡고 있는 항목을 떼었다 붙이면 터치가 끊기므로, 이웃 항목을 옮긴다.
    for (let next; (next = li.nextElementSibling) && top > li.getBoundingClientRect().top + next.offsetHeight / 2;) li.before(next);
    for (let prev; (prev = li.previousElementSibling) && top < li.getBoundingClientRect().top - prev.offsetHeight / 2;) li.after(prev);
    li.style.transform = `translateY(${top - li.getBoundingClientRect().top}px)`;
  };
  const end = (ev) => {
    if (ev.pointerId !== e.pointerId) return;
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', end);
    removeEventListener('pointercancel', end);
    dragging = false;
    const rows = [...list.children];
    if (ev.type === 'pointerup' && rows.indexOf(li) !== before) reorder(rows.map((r) => r.dataset.id), li.dataset.id);
    else render();
  };
  addEventListener('pointermove', move);
  addEventListener('pointerup', end);
  addEventListener('pointercancel', end);
}

// ── 일정 ──

function selectDay(key) {
  saveDiary();
  selected = key;
  month = key.slice(0, key.lastIndexOf('-'));
}

function moveMonth(step) {
  const [y, m] = month.split('-').map(Number);
  month = toKey(new Date(y, m - 1 + step, 1)).slice(0, -3);
  render();
}

function renderCalendar(today) {
  const [y, m] = month.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const lateAll = lateEvents(today);
  const lateIds = new Set(lateAll.map((i) => i.id));

  const nav = (label, text, onclick) => el('button', { type: 'button', className: 'plain', ariaLabel: label, onclick }, text);
  const head = el('div', { className: 'head' }, el('h2', {}, first.toLocaleDateString('ko-KR', { year: 'numeric', month: 'long' })),
    el('div', {}, nav('이전 달', '‹', () => moveMonth(-1)), nav('오늘로 이동', '오늘', () => { selectDay(todayKey()); render(); }), nav('다음 달', '›', () => moveMonth(1))));

  const diaryDays = new Set(items.filter(isDiary).map((i) => i.due));
  const grid = el('div', { className: 'grid' }, ...[...'일월화수목금토'].map((d) => el('span', { className: 'weekday' }, d)));
  const days = new Date(y, m, 0).getDate();
  for (let d = 1; d <= days; d++) {
    const key = `${month}-${String(d).padStart(2, '0')}`;
    const list = eventsOn(key);
    const left = list.filter((i) => !i.done && !isInfo(i)).length;
    const marks = el('span', { className: 'marks' }, ...list.slice(0, 2).map((i) => el('i', { className: isInfo(i) ? 'info' : i.done ? 'off' : lateIds.has(i.id) ? 'late' : key < today ? 'missed' : '' }, i.title)));
    if (list.length > 2) marks.append(el('em', {}, `+${list.length - 2}`));
    const holiday = HOLIDAYS.get(key);
    if (holiday) marks.prepend(el('em', { className: 'holiday' }, holiday));
    const weekday = (first.getDay() + d - 1) % 7;
    const cell = el('button', {
      type: 'button', className: diaryDays.has(key) ? 'cell has-diary' : 'cell',
      ariaLabel: formatDate(key, 'long') + holidayLabel(key) + (list.length ? `, 일정 ${list.length}개, 남은 일정 ${left}개` : '') + (diaryDays.has(key) ? ', 일기 있음' : ''),
      onclick: () => { selectDay(key); render(); $('.cell[aria-pressed=true]').focus({ preventScroll: true }); },
    }, el('span', { className: holiday || weekday === 0 ? 'num red' : weekday === 6 ? 'num blue' : 'num' }, String(d)), marks);
    cell.dataset.day = key;
    cell.setAttribute('aria-pressed', String(key === selected));
    if (key === today) cell.setAttribute('aria-current', 'date');
    if (d === 1) cell.style.gridColumnStart = first.getDay() + 1;
    grid.append(cell);
  }
  $('#month').replaceChildren(head, grid);

  $('#day').textContent = (selected === today ? '오늘, ' : '') + formatDate(selected, 'long') + holidayLabel(selected);
  fillRepeat($('#event-repeat'), selected);
  const list = eventsOn(selected);
  const late = lateAll.filter((i) => i.due !== selected);
  const parts = [list.length ? el('ul', {}, ...list.map((i) => row(i))) : el('p', { className: 'empty' }, waiting && !items.length ? '불러오는 중이에요…' : '이 날은 일정이 없어요')];
  if (late.length) parts.push(el('h3', { className: 'late' }, `지난 일정 ${late.length}`), el('ul', { className: 'late' }, ...late.map((i) => row(i, false, true))));
  $('#event-list').replaceChildren(...parts);
}

// ── 반복 일정 ──

// firestore.rules가 정한 항목 모양을 그대로 쓰려고 반복 정보는 id에 담는다.
// - repeat-주기-끝날짜-열쇠: 반복 일정 하나. 알아둘 일이면 주기 뒤에 i를 붙인다(예: wi). due가 시작하는 날이고, 끝날짜가 0이면 계속된다.
// - occ-열쇠-날짜: 그날 것을 완료했다는 표시
// - skip-열쇠-날짜: 그날 것만 지웠다는 표시
// 날마다 보이는 일정은 저장하지 않고, 이 셋으로 그때그때 만든다.
let book = { single: new Map(), series: [], marks: new Set() };

const compact = (key) => key.replaceAll('-', '');

function addDays(key, n) {
  const d = new Date(key + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return toKey(d);
}

function readBook() {
  book = { single: new Map(), series: [], marks: new Set() };
  for (const i of items) {
    if (isEvent(i)) {
      if (!book.single.has(i.due)) book.single.set(i.due, []);
      book.single.get(i.due).push(i);
    } else if (i.id.startsWith('repeat-')) {
      const [, code, end, key] = i.id.split('-');
      book.series.push({ ...i, code, freq: code[0], info: code[1] === 'i', end: end === '0' ? '' : `${end.slice(0, 4)}-${end.slice(4, 6)}-${end.slice(6)}`, key });
    } else if (isRepeat(i)) {
      book.marks.add(i.id);
    }
  }
}

function occursOn(s, key) {
  if (key < s.due || (s.end && key > s.end)) return false;
  if (s.freq === 'd') return true;
  const date = new Date(key + 'T00:00:00');
  const start = new Date(s.due + 'T00:00:00');
  if (s.freq === 'k') return date.getDay() > 0 && date.getDay() < 6;
  if (s.freq === 'w') return date.getDay() === start.getDay();
  if (s.freq === 'y' && date.getMonth() !== start.getMonth()) return false;
  // 31일처럼 없는 날이면 그 달의 마지막 날로 한다.
  const last = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  return date.getDate() === Math.min(start.getDate(), last);
}

function occurrence(s, key) {
  const id = `occ-${s.key}-${compact(key)}`;
  return { id, title: s.title, due: key, done: !s.info && book.marks.has(id), created: s.created, series: s };
}

const isSkipped = (s, key) => book.marks.has(`skip-${s.key}-${compact(key)}`);

function eventsOn(key) {
  return [
    ...(book.single.get(key) || []),
    ...book.series.filter((s) => occursOn(s, key) && !isSkipped(s, key)).map((s) => occurrence(s, key)),
  ].sort((a, b) => isInfo(a) - isInfo(b) || a.created - b.created);
}

// 매주, 매월, 매년 하는 일은 못 끝낸 날짜마다 끝낼 때까지 남긴다.
// 매일, 평일마다 하는 일은 쌓이면 끝이 없으므로, 오늘 것이 없을 때 가장 최근 것 하나만 남긴다.
function lateEvents(today) {
  const late = [];
  for (const [key, list] of book.single) if (key < today) late.push(...list.filter((i) => !i.done && !isInfo(i)));
  for (const s of book.series) {
    if (s.info) continue;
    const daily = s.freq === 'd' || s.freq === 'k';
    if (daily && occursOn(s, today)) continue;
    const yesterday = addDays(today, -1);
    const days = pastDays(s, s.end && s.end < yesterday ? s.end : yesterday, daily ? 1 : 120);
    late.push(...days.filter((key) => !isSkipped(s, key)).map((key) => occurrence(s, key)).filter((i) => !i.done));
  }
  return late.sort((a, b) => a.due.localeCompare(b.due) || a.created - b.created);
}

// until까지의 반복 날짜를 최근 것부터 최대 max개 찾는다.
function pastDays(s, until, max) {
  const days = [];
  if (s.freq === 'm' || s.freq === 'y') {
    const start = new Date(s.due + 'T00:00:00');
    const last = new Date(until + 'T00:00:00');
    const step = s.freq === 'm' ? 1 : 12;
    let m = last.getFullYear() * 12 + (s.freq === 'm' ? last.getMonth() : start.getMonth());
    for (let n = 0; n <= max && days.length < max; n++, m -= step) {
      const [y, month] = [Math.floor(m / 12), m % 12];
      const key = toKey(new Date(y, month, Math.min(start.getDate(), new Date(y, month + 1, 0).getDate())));
      if (key < s.due) break;
      if (key <= until) days.push(key);
    }
    return days;
  }
  let key = until;
  for (let n = 0; n < 7 && key >= s.due && !occursOn(s, key); n++) key = addDays(key, -1);
  for (; days.length < max && occursOn(s, key); key = addDays(key, -7)) days.push(key);
  return days;
}

function repeatName(freq, key) {
  const date = new Date(key + 'T00:00:00');
  return {
    d: '매일',
    k: '평일마다',
    w: `매주 ${date.toLocaleDateString('ko-KR', { weekday: 'long' })}`,
    m: `매월 ${date.getDate()}일`,
    y: `매년 ${date.getMonth() + 1}월 ${date.getDate()}일`,
  }[freq];
}

function fillRepeat(select, key) {
  const { value } = select;
  select.replaceChildren(new Option('반복 안 함', ''), ...['d', 'k', 'w', 'm', 'y'].map((f) => new Option(repeatName(f, key), f)));
  select.value = value;
}

// '할 일'과 '알아둘 일' 중에 고르는 단추
let pickers = 0;
function kindPicker(info) {
  const name = `kind-${pickers++}`;
  const [todo, know] = [false, true].map((v) => el('input', { type: 'radio', name, defaultChecked: v === info }));
  const node = el('div', { className: 'kind' }, el('label', {}, todo, el('span', {}, '할 일')), el('label', {}, know, el('span', {}, '알아둘 일')));
  node.setAttribute('role', 'radiogroup');
  node.setAttribute('aria-label', '종류');
  return { node, isInfo: () => know.checked };
}

function newItem(title, due, info = false, from = {}) {
  const now = Date.now();
  return {
    id: `${info ? 'info-' : ''}${now}-${Math.random().toString(36).slice(2)}`, title, due,
    done: !info && Boolean(from.done), created: from.created ?? now,
  };
}

function newSeries(title, due, freq, info, created = Date.now()) {
  const key = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  return { id: `repeat-${freq}${info ? 'i' : ''}-0-${key}`, title, due, done: false, created };
}

const occMark = (key, date, title) => ({ id: `occ-${key}-${compact(date)}`, title, due: date, done: true, created: Date.now() });

function checkOccurrence(item, done, draw) {
  const mark = occMark(item.series.key, item.due, item.title);
  if (done) commit([mark], [], draw);
  else commit([], [mark], draw);
}

// 여러 항목을 함께 바꾸고, 되돌리기를 누르면 모두 원래대로 돌린다.
function change(changed, removed, message) {
  const ids = new Set([...changed, ...removed].map((i) => i.id));
  const before = items.filter((i) => ids.has(i.id));
  const made = changed.filter((c) => !before.some((b) => b.id === c.id));
  commit(changed, removed);
  toast(message, () => commit(before, made));
}

function skipOccurrence(item) {
  const { key } = item.series;
  const mark = occMark(key, item.due, item.title);
  change([{ ...mark, id: `skip-${key}-${compact(item.due)}`, done: false }], items.filter((i) => i.id === mark.id), `${formatDate(item.due)} 것만 삭제했어요`);
}

// date 전날까지만 반복하게 줄인다. 지난 완료 기록은 남는다.
function cutSeries(s, date) {
  const saved = items.find((i) => i.id === s.id);
  const removed = items.filter((i) => i.id === s.id || (i.due >= date && (i.id.startsWith(`occ-${s.key}-`) || i.id.startsWith(`skip-${s.key}-`))));
  const changed = saved && date > s.due ? [{ ...saved, id: `repeat-${s.code}-${compact(addDays(date, -1))}-${s.key}` }] : [];
  return { changed, removed: removed.filter((i) => i.id !== changed[0]?.id) };
}

function endSeries(item) {
  const { changed, removed } = cutSeries(item.series, item.due);
  change(changed, removed, `${formatDate(item.due)}부터 모두 삭제했어요`);
}

function saveRepeat(item, title, due, freq, info) {
  const s = item.series;
  if (s && due === item.due && freq === s.freq) {
    const saved = items.find((i) => i.id === s.id); // 다른 기기에서 지웠으면 없을 수 있다
    if (!saved) return render();
    const id = saved.id.replace(/^repeat-[a-z]+/, `repeat-${freq}${info ? 'i' : ''}`);
    return commit([{ ...saved, id, title }], id === saved.id ? [] : [saved]);
  }
  if (due !== item.due) selectDay(due);
  // 주기나 날짜를 바꾸면 이 날 전까지는 그대로 두고, 이 날부터 새로 시작한다.
  const { changed, removed } = s ? cutSeries(s, item.due) : { changed: [], removed: items.filter((i) => i.id === item.id) };
  // 알아둘 일로 바꾸면 앞부분도 알아둘 일이 되어야 지난 일정에 남지 않는다.
  if (s && info && changed[0]) changed[0].id = changed[0].id.replace(/^repeat-[a-z]+/, `repeat-${s.freq}i`);
  if (freq) {
    const next = newSeries(title, due, freq, info, item.created);
    changed.push(next);
    if (item.done && !info) changed.push(occMark(next.id.split('-')[3], due, title));
    change(changed, removed, `${repeatName(freq, due)} 반복해요`);
  } else {
    changed.push(newItem(title, due, info, item));
    change(changed, removed, `${formatDate(due)}부터 반복하지 않아요`);
  }
}

// ── 루틴 ──

// - routine-열쇠-주기: 루틴 하나. due는 만든 날이다.
//   주기는 d(매일, 없어도 매일), w135(월수금처럼 요일 번호), n3(주 3회)
// - kept-열쇠-날짜(8자리): 그날 지켰다는 표시
// - kept-열쇠-달(6자리): 지난 달들의 표시를 하나로 모은 것. title의 n번째 글자가 1이면 n일에 지켰다.
const ALL_KEPT = '오늘 루틴을 모두 지켰어요!';
const WEEK_FULL = '채웠어요!';

const keptMark = (key, date) => ({ id: `kept-${key}-${compact(date)}`, title: '지킴', due: date, done: true, created: Date.now() });

function readRoutines() {
  const kept = new Map();
  for (const i of items) {
    if (!i.id.startsWith('kept-')) continue;
    const [, key, date] = i.id.split('-');
    if (!kept.has(key)) kept.set(key, new Set());
    if (date.length === 8) kept.get(key).add(date);
    else [...i.title].forEach((c, n) => { if (c === '1') kept.get(key).add(date + String(n + 1).padStart(2, '0')); });
  }
  return items.filter((i) => i.id.startsWith('routine-')).sort((a, b) => a.created - b.created).map((i) => {
    const [, key, code = 'd'] = i.id.split('-');
    const marks = kept.get(key) || new Set();
    return {
      ...i, key, freq: code[0], times: code[0] === 'n' ? Number(code.slice(1)) : 0,
      days: code[0] === 'w' ? [...code.slice(1)].map(Number) : [], has: (date) => marks.has(compact(date)),
    };
  });
}

const weekdayOf = (day) => new Date(day + 'T00:00:00').getDay();
const lastWeek = (today) => [-6, -5, -4, -3, -2, -1, 0].map((n) => addDays(today, n));

// 한 주는 월요일에 시작한다.
function weekOf(day) {
  const monday = addDays(day, -((weekdayOf(day) + 6) % 7));
  return [0, 1, 2, 3, 4, 5, 6].map((n) => addDays(monday, n));
}

const keptInWeek = (routine, day) => weekOf(day).filter(routine.has).length;

// 오늘 목록에 둘 루틴인지. 주 몇 회인 것은 이번 주 횟수를 채울 때까지 날마다 나온다.
function isForToday(routine, today) {
  if (routine.has(today) || routine.freq === 'd') return true;
  return routine.freq === 'w' ? routine.days.includes(weekdayOf(today)) : keptInWeek(routine, today) < routine.times;
}

// 이어진 횟수. 매일과 요일은 해야 하는 날을, 주 몇 회는 횟수를 채운 주를 센다.
// 오늘이나 이번 주를 아직 못 채웠으면 그 앞까지만 센다.
function streak(routine, today) {
  let n = 0;
  if (routine.freq === 'n') {
    const full = (day) => keptInWeek(routine, day) >= routine.times;
    for (let day = full(today) ? today : addDays(today, -7); full(day); day = addDays(day, -7)) n++;
    return n;
  }
  const planned = (day) => routine.freq === 'd' || routine.days.includes(weekdayOf(day));
  for (let day = routine.has(today) ? today : addDays(today, -1); !planned(day) || routine.has(day); day = addDays(day, -1)) if (planned(day)) n++;
  return n;
}

function routineNote(routine, today) {
  const n = streak(routine, today);
  if (routine.freq === 'n') {
    const count = keptInWeek(routine, today);
    return (count >= routine.times ? `이번 주 ${count}회, 목표 달성` : `이번 주 ${count}/${routine.times}회`) + (n > 1 || (n && count < routine.times) ? `, ${n}주 연속` : '');
  }
  if (routine.freq === 'w') return `매주 ${routine.days.map((d) => '일월화수목금토'[d]).join('·')}` + (n ? `, ${n}번 연속` : '');
  if (!n) return lastWeek(today).some(routine.has) ? '오늘부터 다시 시작' : '오늘부터 시작';
  return routine.has(today) ? `${n}일째 이어가는 중` : `어제까지 ${n}일 이어짐`;
}

// 평소에는 오늘 할 루틴만 작은 단추로 모아 보여 주고, 펼치면 주기와 이번 주 기록까지 보여 준다.
let routinesOpen = false;

function renderRoutines(today) {
  const list = readRoutines();
  const button = (text, onclick, props = {}) => el('button', { type: 'button', className: 'plain', onclick, ...props }, text);
  const write = () => { routinesOpen = true; editing = NEW_ROUTINE; render(); $('#new-routine input').focus(); };
  if (!list.length && editing !== NEW_ROUTINE) {
    $('#routines').replaceChildren(button('+ 루틴 만들기', write, { id: 'routine-first' }));
    return;
  }
  const now = list.filter((r) => isForToday(r, today));
  const rest = list.filter((r) => !isForToday(r, today));
  const count = now.length ? ` ${now.filter((r) => r.has(today)).length}/${now.length}` : '';
  const toggle = button(routinesOpen ? '접기' : '펼치기', () => {
    routinesOpen = !routinesOpen;
    editing = null;
    render();
    $('#routines [aria-expanded]')?.focus({ preventScroll: true });
  });
  toggle.setAttribute('aria-expanded', String(routinesOpen));
  const head = el('div', { className: 'head' }, el('h3', {}, `루틴${count}`), el('div', {}, ...(routinesOpen ? [button('+ 추가', write, { ariaLabel: '루틴 추가' })] : []), toggle));
  if (!routinesOpen) {
    $('#routines').replaceChildren(head, now.length ? el('div', { className: 'chips' }, ...now.map((r) => routineChip(r, today))) : el('p', {}, '오늘은 쉬는 날이에요'));
    return;
  }
  const show = (r) => (editing === r.id ? el('li', {}, routineForm(r, today)) : routineRow(r, today));
  const parts = [head];
  if (editing === NEW_ROUTINE) parts.push(el('ul', {}, el('li', {}, newRoutineForm())));
  if (now.length) parts.push(el('ul', {}, ...now.map(show)));
  if (rest.length) parts.push(el('h4', {}, '오늘은 쉬어도 돼요'), el('ul', { className: 'rest' }, ...rest.map(show)));
  $('#routines').replaceChildren(...parts);
}

function routineCheck(routine, today) {
  const check = el('input', { type: 'checkbox', checked: routine.has(today), ariaLabel: `${routine.title} 오늘 지킴` });
  check.onchange = () => {
    const mark = keptMark(routine.key, today);
    check.closest('li, .chip').classList.toggle('kept', check.checked);
    if (check.checked) {
      commit([mark], [], false);
      const list = readRoutines();
      const full = routine.freq === 'n' && keptInWeek(list.find((r) => r.id === routine.id) || routine, today) === routine.times;
      const all = list.filter((r) => isForToday(r, today)).every((r) => r.has(today));
      celebrate(check, full || all);
      if (full || all) toast(full ? `이번 주 ${routine.times}회를 ${WEEK_FULL}` : ALL_KEPT);
    } else {
      commit([], [mark], false);
      const said = $('#toast span').textContent;
      if (said === ALL_KEPT || said.endsWith(WEEK_FULL)) $('#toast').hidden = true;
    }
    clearTimeout(checkTimer);
    checkTimer = setTimeout(moveChecked, 560);
  };
  return checkCircle(check);
}

function routineChip(routine, today) {
  return el('label', { className: routine.has(today) ? 'chip kept' : 'chip' }, routineCheck(routine, today), el('span', {}, routine.title));
}

function routineRow(routine, today) {
  const week = el('span', { className: 'week', ariaHidden: 'true' }, ...weekOf(today).map((day) => {
    const off = routine.freq === 'w' && !routine.days.includes(weekdayOf(day));
    return el('i', { className: `${routine.has(day) ? 'on' : off ? 'off' : ''}${day === today ? ' today' : ''}` }, '일월화수목금토'[weekdayOf(day)]);
  }));
  const edit = el('button', { type: 'button', className: 'edit', title: '수정', ariaLabel: `${routine.title} 수정` });
  edit.onclick = () => { editing = routine.id; render(); $('#routines form input').focus(); };
  const li = el('li', { className: routine.has(today) ? 'kept' : '' },
    el('label', { className: 'tap' }, routineCheck(routine, today), el('span', { className: 'body' }, el('b', {}, routine.title), el('small', {}, routineNote(routine, today)), week)), edit);
  li.dataset.id = routine.id;
  return li;
}

// 매일, 요일, 주 몇 회를 고르는 칸. code()는 id에 넣을 글자이고, 요일을 하나도 안 골랐으면 ''이다.
function schedulePicker(routine = { freq: 'd', days: [], times: 3 }) {
  const name = `schedule-${pickers++}`;
  const kinds = [['d', '매일'], ['w', '요일'], ['n', '주 몇 회']].map(([freq, label]) => ({ freq, label, box: el('input', { type: 'radio', name, checked: freq === routine.freq }) }));
  const days = [1, 2, 3, 4, 5, 6, 0].map((d) => ({ d, box: el('input', { type: 'checkbox', checked: routine.days?.includes(d), ariaLabel: `${'일월화수목금토'[d]}요일` }) }));
  const times = [1, 2, 3, 4, 5, 6].map((n) => ({ n, box: el('input', { type: 'radio', name: `${name}-times`, checked: n === (routine.times || 3), ariaLabel: `주 ${n}회` }) }));
  const kind = el('div', { className: 'kind' }, ...kinds.map(({ label, box }) => el('label', {}, box, el('span', {}, label))));
  const dayRow = el('div', { className: 'days' }, ...days.map(({ d, box }) => el('label', {}, box, el('span', {}, '일월화수목금토'[d]))));
  const timeRow = el('div', { className: 'days' }, ...times.map(({ n, box }) => el('label', {}, box, el('span', {}, `${n}회`))));
  timeRow.style.gridTemplateColumns = 'repeat(6, minmax(0, 1fr))';
  const freq = () => kinds.find(({ box }) => box.checked).freq;
  const show = () => { dayRow.hidden = freq() !== 'w'; timeRow.hidden = freq() !== 'n'; };
  kind.onchange = show;
  show();
  return {
    nodes: [kind, dayRow, timeRow],
    code() {
      if (freq() === 'd') return 'd';
      if (freq() === 'n') return `n${times.find(({ box }) => box.checked).n}`;
      const on = days.filter(({ box }) => box.checked).map(({ d }) => d);
      return on.length === 7 ? 'd' : on.length ? `w${on.join('')}` : '';
    },
  };
}

// 어제 깜빡하고 못 누른 것도 고칠 수 있게 지난 7일을 함께 보여 준다.
function routineForm(routine, today) {
  const title = el('input', { type: 'text', value: routine.title, maxLength: 200, ariaLabel: '루틴 수정' });
  const picker = schedulePicker(routine);
  const days = lastWeek(today).map((day) => ({ day, box: el('input', { type: 'checkbox', checked: routine.has(day), ariaLabel: `${formatDate(day)} 지킴` }) }));
  const week = el('div', { className: 'days past' }, ...days.map(({ day, box }) =>
    el('label', {}, box, el('span', {}, el('small', {}, '일월화수목금토'[weekdayOf(day)]), String(Number(day.slice(8)))))));
  const close = () => { editing = null; render(); };
  const mine = (i) => isRoutine(i) && i.id.split('-')[1] === routine.key;
  const form = el('form', {}, title, ...picker.nodes, el('p', {}, '지난 7일 중 지킨 날을 눌러 고칠 수 있어요'), week,
    el('button', { type: 'button', className: 'plain delete', onclick: () => { editing = null; remove(items.filter(mine), '루틴을 삭제했어요'); } }, '삭제'),
    el('button', { type: 'button', className: 'plain', onclick: close }, '취소'),
    el('button', { className: 'primary' }, '저장'));
  form.onsubmit = (e) => {
    e.preventDefault();
    if (!title.value.trim()) return title.focus();
    const code = picker.code();
    if (!code) return toast('요일을 하나 이상 골라 주세요');
    editing = null;
    const saved = items.filter((i) => mine(i) && i.id.startsWith('routine-'));
    if (!saved.length) return render(); // 다른 기기에서 지웠다
    const id = `routine-${routine.key}-${code}`;
    const marks = (on) => days.filter(({ day, box }) => box.checked === on && routine.has(day) !== on).map(({ day }) => keptMark(routine.key, day));
    commit([{ ...saved[0], id, title: title.value.trim() }, ...marks(true)], [...saved.filter((i) => i.id !== id), ...marks(false)]);
  };
  form.onkeydown = (e) => { if (e.key === 'Escape' && !e.isComposing) close(); };
  return form;
}

function newRoutineForm() {
  const title = el('input', { type: 'text', maxLength: 200, placeholder: '예: 카페인 안 마시기', ariaLabel: '새 루틴', autocomplete: 'off', enterKeyHint: 'done' });
  const picker = schedulePicker();
  const close = () => { editing = null; render(); };
  const form = el('form', { id: 'new-routine' }, title, ...picker.nodes,
    el('button', { type: 'button', className: 'plain', onclick: close }, '닫기'), el('button', { className: 'primary' }, '추가'));
  form.onsubmit = (e) => {
    e.preventDefault();
    const text = title.value.trim();
    if (!text) return title.focus();
    const code = picker.code();
    if (!code) return toast('요일을 하나 이상 골라 주세요');
    const id = `routine-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}-${code}`;
    commit([{ id, title: text, due: todayKey(), done: false, created: Date.now() }]);
    arrive(id);
    $('#new-routine input').focus(); // 이어서 더 적을 수 있게 열어 둔다
  };
  form.onkeydown = (e) => { if (e.key === 'Escape' && !e.isComposing) close(); };
  return form;
}

// 새 루틴 칸을 빈 채로 두고 다른 곳을 누르면 닫는다. 누른 단추가 먼저 동작하도록 조금 기다린다.
document.addEventListener('pointerdown', (e) => {
  if (editing !== NEW_ROUTINE || e.target.closest('#new-routine')) return;
  setTimeout(() => {
    if (editing !== NEW_ROUTINE || $('#new-routine input').value.trim()) return;
    editing = null;
    render();
  }, 300);
});

// 표시가 날마다 하나씩 늘면 몇 년 뒤 여는 속도와 무료 사용량에 부담이 되므로, 지난달보다 오래된 것은 달마다 하나로 모은다.
// 그때 것은 화면에서 고칠 수 없으니, 여러 기기가 동시에 모아도 결과가 같다.
function packRoutines() {
  const now = new Date();
  const limit = compact(toKey(new Date(now.getFullYear(), now.getMonth() - 1, 1)));
  const months = new Map();
  const old = items.filter((i) => /^kept-[^-]+-\d{8}$/.test(i.id) && i.id.slice(-8) < limit);
  for (const i of old) {
    const id = i.id.slice(0, -2);
    if (!months.has(id)) months.set(id, [...(items.find((m) => m.id === id)?.title || '0'.repeat(31))]);
    months.get(id)[i.id.slice(-2) - 1] = '1';
  }
  if (old.length) commit([...months].map(([id, days]) => ({ id, title: days.join(''), due: '', done: true, created: 0 })), old, false);
}

// ── 일기 ──

// 항목 하나에는 200자까지만 저장할 수 있어서(firestore.rules) 일기를 여러 조각으로 나눠 저장한다.
// 조각의 id는 diary-날짜-글번호-순서이고, 한 번에 저장한 조각은 created가 같다.
// 로그인 전에 쓴 일기를 계정으로 옮기면 한 날짜에 글이 둘일 수 있다. 이때는 이어서 보여 주고, 고치면 하나로 합친다.
const PIECE = 200;

function diaryPieces(day) {
  return items.filter((i) => isDiary(i) && i.due === day).map((i) => {
    const [entry, order] = i.id.split('-').slice(-2);
    return { ...i, entry, order: Number(order) };
  }).sort((a, b) => a.entry - b.entry || a.order - b.order);
}

function readDiary(day) {
  const pieces = diaryPieces(day);
  return pieces.filter((p) => p.order === 0).map((first) => pieces
    // 두 기기가 동시에 저장해 섞인 옛 조각은 버린다.
    .filter((p) => p.entry === first.entry && p.created === first.created)
    .map((p) => p.title).join('')).join('\n\n');
}

function saveDiary() {
  clearTimeout(diaryTimer);
  if (!diaryDirty) return;
  diaryDirty = false;
  const text = $('#diary').value;
  const old = diaryPieces(diaryDay);
  const now = Date.now();
  const entry = old[0]?.entry || now;
  const pieces = [];
  for (let start = 0; text.trim() && start < text.length;) {
    let end = Math.min(start + PIECE, text.length);
    // 이모지처럼 두 칸을 쓰는 글자의 가운데를 자르지 않는다.
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end--;
    pieces.push({ id: `diary-${diaryDay}-${entry}-${pieces.length}`, title: text.slice(start, end), due: diaryDay, done: false, created: now });
    start = end;
  }
  const kept = new Set(pieces.map((p) => p.id));
  // 다시 그리면 누르던 버튼이 사라지므로, 저장만 하고 달력의 일기 표시만 바꾼다.
  commit(pieces, old.filter((p) => !kept.has(p.id)), false);
  $(`.cell[data-day="${diaryDay}"]`)?.classList.toggle('has-diary', pieces.length > 0);
  $('#diary-status').textContent = $('#warning').hidden ? '저장했어요' : '';
}

function renderDiary() {
  const box = $('#diary');
  if (diaryDay === selected && (diaryDirty || document.activeElement === box)) return;
  if (diaryDay !== selected) $('#diary-status').textContent = '';
  diaryDay = selected;
  const text = readDiary(selected);
  if (box.value !== text) box.value = text;
  growDiary();
}

function growDiary() {
  const box = $('#diary');
  const view = scroller(box);
  const top = view.scrollTop;
  box.style.height = 'auto';
  box.style.height = `${box.scrollHeight + 2}px`;
  view.scrollTop = top;
}

$('#diary').oninput = () => {
  diaryDirty = true;
  $('#diary-status').textContent = '';
  growDiary();
  clearTimeout(diaryTimer);
  diaryTimer = setTimeout(saveDiary, 800);
};
$('#diary').onblur = saveDiary;
addEventListener('pagehide', saveDiary);

// ── 추가, 삭제, 알림 ──

function add(form, input, due, repeat = null, kind = null) {
  form.onsubmit = (e) => {
    e.preventDefault();
    const title = input.value.trim();
    if (title) {
      const now = Date.now();
      // 맨 위로 끌어 올린 항목이 있어도 새 할 일이 그 위에 오게 한다.
      const created = due() ? now : Math.max(now, (openTasks()[0]?.created ?? 0) + 1);
      const freq = repeat?.value;
      const info = Boolean(kind?.isInfo());
      form.reset();
      if (freq) return change([newSeries(title, due(), freq, info)], [], `${repeatName(freq, due())} 반복해요`);
      const made = newItem(title, due(), info, { created });
      commit([made]);
      arrive(made.id);
    }
    input.focus();
  };
}
add($('#add'), $('#title'), () => '');
const eventKind = kindPicker(false);
$('#event-options').append(eventKind.node, el('select', { id: 'event-repeat', ariaLabel: '반복' }));
add($('#add-event'), $('#event-title'), () => selected, $('#event-repeat'), eventKind);

function toast(message, onUndo = null, label = '되돌리기') {
  undo = onUndo;
  $('#toast span').textContent = message;
  $('#toast button').textContent = label;
  $('#toast button').hidden = !onUndo;
  $('#toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 6000);
}

function remove(list, message = list.length === 1 ? '삭제했어요' : `${list.length}개를 삭제했어요`) {
  commit([], list);
  toast(message, () => commit(list));
}

$('#toast button').onclick = () => {
  $('#toast').hidden = true;
  undo?.();
  undo = null;
};

// ── 화면 넘기기 ──

// 휴대폰에서는 세 화면이 옆으로 이어져 있고, 밀거나 아래 탭을 눌러 넘긴다. 넓은 화면은 한 화면에 모두 보인다.
const pages = $('#pages');
const pageIds = [...pages.children].map((p) => p.id);
let page = 0;

const isWide = () => matchMedia('(min-width: 52rem)').matches;
const scroller = (node) => (isWide() ? document.scrollingElement : node.closest('.page'));

function showPage(index) {
  page = index;
  document.querySelectorAll('[data-tab]').forEach((tab, i) => tab.setAttribute('aria-pressed', String(i === index)));
  const color = getComputedStyle(document.documentElement).getPropertyValue(index === 0 ? '--board' : '--bg').trim();
  $('meta[name=theme-color]').content = color;
}

pages.addEventListener('scroll', () => {
  if (isWide()) return;
  const index = Math.round(pages.scrollLeft / pages.clientWidth);
  if (index !== page) showPage(index);
}, { passive: true });

document.querySelectorAll('[data-tab]').forEach((tab) => {
  tab.onclick = () => {
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    pages.scrollTo({ left: pageIds.indexOf(tab.dataset.tab) * pages.clientWidth, behavior: calm ? 'auto' : 'smooth' });
  };
});

// 휴대폰을 돌리거나 창 크기가 바뀌어도 보던 화면에 머문다.
let pagesWidth = pages.clientWidth;
addEventListener('resize', () => {
  if (pages.clientWidth === pagesWidth) return;
  pagesWidth = pages.clientWidth;
  if (!isWide()) pages.scrollTo({ left: page * pagesWidth, behavior: 'instant' });
  growDiary();
});

// 다른 탭에서 바꾼 내용과, 자정이 지나 바뀐 날짜를 반영한다.
addEventListener('storage', (e) => {
  if (!writeRemote && (e.key === KEY || e.key === null)) { items = load(); editing = null; render(); }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) saveDiary();
  else if (!editing && !dragging) render();
});

// 계정을 바꿀 때 앞 계정의 할 일이 되돌리기로 넘어가지 않게 한다.
function reset() {
  saveDiary();
  diaryDay = null;
  editing = null;
  undo = null;
  $('#toast').hidden = true;
  warn('');
}

function fingerprint(list) {
  return JSON.stringify(list.map((i) => [i.id, i.title, i.due, i.done, i.created]).sort((a, b) => (a[0] < b[0] ? -1 : 1)));
}

// 서버가 받은 것만 이 기기의 로그인 전 보관함에서 지운다.
function forgetLocal(list) {
  const ids = new Set(list.map((i) => i.id));
  const rest = load().filter((i) => !ids.has(i.id));
  if (rest.length) localStorage.setItem(KEY, JSON.stringify(rest));
  else localStorage.removeItem(KEY);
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
    if (!waiting) {
      // 방금 로그인했다. 앞서 로그인해 있던 상태로 열었으면 보이던 내용과 쓰던 글을 그대로 둔다.
      reset();
      waiting = true;
      items = [];
      render();
    }
    writeRemote = write;
    setAccount(email);
    // 넘긴 뒤에는 Firestore가 기기에 보관했다가 보내므로, 다음에 또 보내지 않게 비운다.
    queue.forEach(([changed, removed]) => send(changed, removed));
    if (queue.length) {
      queue = [];
      saveQueue();
    }
    // 로그인 전에 이 기기에 적어 둔 내용을 계정으로 옮긴다.
    // 예전 id 'motto'는 계정에 있는 말을 덮어쓰지 않도록 새 id로 바꿔 저장해 둔 뒤 보낸다.
    const local = load().map((i) => (i.id === 'motto' ? { ...i, id: `motto-${Date.now()}` } : i));
    if (local.length) {
      localStorage.setItem(KEY, JSON.stringify(local));
      write(local, []).then(() => forgetLocal(local)).catch((e) => {
        console.error(e);
        warn('이 기기의 내용을 계정으로 옮기지 못했어요. 이 기기에는 그대로 남아 있어요.');
      });
    }
  },
  receive(list, fromCache) {
    // 서버에 닿지 못하고 기기 보관함도 비어 있을 때 오는 빈 목록으로 보이던 내용을 지우지 않는다.
    if (fromCache && !list.length && items.length) return;
    // 저장 확인처럼 내용이 그대로인 알림에는 다시 그리지 않는다. 그리면 누르던 버튼이 사라진다.
    const changed = waiting || fingerprint(list) !== fingerprint(items);
    items = list;
    waiting = false;
    if (!fromCache) packRoutines();
    saveCache();
    if (changed && !editing && !dragging) render(); // 수정하거나 끄는 중이면 끝난 뒤 반영한다
  },
  fail() {
    waiting = false;
    warn('연동 서버에 연결하지 못했어요. 새로고침해 보세요.');
    render();
  },
  disconnect() {
    // 처음부터 로그인하지 않은 상태면 바꿀 것이 없다. 다시 그리면 그새 쓰던 글이 사라진다.
    if (!writeRemote && !waiting) return setAccount('');
    reset();
    writeRemote = null;
    waiting = false;
    items = load();
    // 로그인이 풀린 채 열려서 보내지 못한 것은 버리지 않고 이 기기에 남긴다.
    const unsent = queue;
    queue = [];
    try {
      localStorage.removeItem(CACHE_KEY);
      localStorage.removeItem(QUEUE_KEY);
    } catch { /* 저장이 막힌 브라우저 */ }
    unsent.forEach(([changed, removed]) => commit(changed, removed, false));
    setAccount('');
    render();
  },
};

$('#account button').onclick = async () => {
  warn('');
  try {
    saveDiary();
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
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data === 'updated') toast('새 버전이 나왔어요', () => { saveDiary(); location.reload(); }, '새로고침');
    });
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('오프라인 기능을 켜지 못했어요', e));
  }
}
