'use strict';

// 항목 하나: { id, title, due, done, created }
// - due가 ''이면 할 일, 'YYYY-MM-DD'이면 그날의 일정이다.
// - created는 처음에는 만든 시각이고, 순서를 바꾸면 달라지는 정렬 값이다. 할 일은 큰 값이 위에 온다.
// - id가 'motto-'로 시작하면 맨 위 칠판의 기억할 말이다. 하나만 적을 수 있던 때의 id는 'motto'다.
const KEY = 'todo.items';
const ACCOUNT_KEY = 'todo.account'; // 지난번에 로그인해 있었는지
// - id가 'diary-'로 시작하면 due 날짜의 일기 조각이다. 자세한 것은 '일기' 부분에 있다.
const CACHE_KEY = 'todo.cache'; // 로그인했을 때 마지막으로 본 내용. 열자마자 보여 주려고 둔다
const QUEUE_KEY = 'todo.queue';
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
const isTask = (i) => !isMotto(i) && !isDiary(i) && !i.due;
const isEvent = (i) => !isMotto(i) && !isDiary(i) && Boolean(i.due);
const openTasks = () => items.filter((i) => isTask(i) && !i.done).sort((a, b) => b.created - a.created);

function render() {
  const today = todayKey();
  $('#today').textContent = new Date().toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'long' }) + holidayLabel(today);
  renderMottos();
  renderAgenda(today);
  renderTasks();
  renderCalendar(today);
  renderDiary();

  const dueCount = items.filter((i) => isEvent(i) && !i.done && i.due <= today).length;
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
  const sorted = items.filter(isEvent).sort((a, b) => a.due.localeCompare(b.due) || a.created - b.created);
  const late = sorted.filter((i) => !i.done && i.due < today);
  const now = sorted.filter((i) => i.due === today);
  const parts = [];
  if (late.length) parts.push(el('h3', { className: 'late' }, `지난 일정 ${late.length}`), el('ul', { className: 'late' }, ...late.map((i) => row(i, false, true))));
  if (now.length) parts.push(el('h3', {}, `오늘 일정 ${now.length}`), el('ul', {}, ...now.map((i) => row(i))));
  if (parts.length) parts.push(el('h3', {}, '할 일'));
  $('#agenda').replaceChildren(...parts);
}

function renderTasks() {
  const open = openTasks();
  const done = items.filter((i) => isTask(i) && i.done).sort((a, b) => b.created - a.created);
  const parts = [];
  if (waiting && !items.length) parts.push(el('p', { className: 'empty' }, '불러오는 중이에요…'));
  else if (open.length) parts.push(el('ul', { className: 'open' }, ...open.map((i) => row(i, open.length > 1))));
  else parts.push(el('p', { className: 'empty' }, done.length ? '모두 끝냈어요' : '아직 할 일이 없어요. 위에 첫 번째 할 일을 적어보세요.'));
  if (done.length) {
    parts.push(
      el('div', { className: 'head' }, el('h3', {}, `완료 ${done.length}`),
        el('button', { type: 'button', className: 'plain', onclick: () => remove(done) }, '모두 삭제')),
      el('ul', { className: 'done' }, ...done.map((i) => row(i))));
  }
  $('#task-list').replaceChildren(...parts);
}

function row(item, sortable = false, showDate = false) {
  if (editing === item.id) return el('li', {}, editForm(item));

  const check = el('input', { type: 'checkbox', checked: item.done, ariaLabel: `${item.title} 완료` });
  check.onchange = () => {
    // 저장은 바로 하고, 체크되는 모습이 보인 뒤에 목록을 옮긴다.
    check.classList.add('just');
    li.classList.toggle('checked', check.checked);
    update(item.id, { done: check.checked }, false);
    clearTimeout(checkTimer);
    checkTimer = setTimeout(() => { if (!editing && !dragging) render(); }, 450);
  };

  const body = el('button', { type: 'button', className: 'body', title: '눌러서 수정' }, el('b', {}, item.title));
  if (showDate) body.append(el('small', {}, formatDate(item.due)));
  body.onclick = () => {
    const home = li.closest('.page').id;
    editing = item.id;
    render();
    // 오늘 일정은 할 일과 일정 화면에 모두 있으므로 누른 쪽에 커서를 둔다.
    $(`#${home} li form input`)?.focus();
  };

  const li = el('li', { className: item.done ? 'checked' : '' }, el('label', { className: 'check' }, check), body);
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

function editForm(item) {
  const title = el('input', { type: 'text', value: item.title, maxLength: 200, ariaLabel: '내용 수정' });
  const due = el('input', { type: 'date', max: '9999-12-31', value: item.due });
  const close = () => { editing = null; render(); };
  const form = el('form', {}, title, el('label', { className: 'date' }, item.due ? '날짜 ' : '일정으로 옮기기 ', due),
    el('button', { type: 'button', className: 'plain delete', onclick: () => { editing = null; remove([item]); } }, '삭제'),
    el('button', { type: 'button', className: 'plain', onclick: close }, '취소'),
    el('button', { className: 'primary' }, '저장'));
  form.onsubmit = (e) => {
    e.preventDefault();
    if (!title.value.trim()) return title.focus();
    editing = null;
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
  const events = items.filter(isEvent).sort((a, b) => a.due.localeCompare(b.due) || a.created - b.created);
  const byDay = Map.groupBy ? Map.groupBy(events, (i) => i.due) : events.reduce((map, i) => map.set(i.due, [...(map.get(i.due) || []), i]), new Map());

  const nav = (label, text, onclick) => el('button', { type: 'button', className: 'plain', ariaLabel: label, onclick }, text);
  const head = el('div', { className: 'head' }, el('h2', {}, first.toLocaleDateString('ko-KR', { year: 'numeric', month: 'long' })),
    el('div', {}, nav('이전 달', '‹', () => moveMonth(-1)), nav('오늘로 이동', '오늘', () => { selectDay(todayKey()); render(); }), nav('다음 달', '›', () => moveMonth(1))));

  const diaryDays = new Set(items.filter(isDiary).map((i) => i.due));
  const grid = el('div', { className: 'grid' }, ...[...'일월화수목금토'].map((d) => el('span', { className: 'weekday' }, d)));
  const days = new Date(y, m, 0).getDate();
  for (let d = 1; d <= days; d++) {
    const key = `${month}-${String(d).padStart(2, '0')}`;
    const list = byDay.get(key) || [];
    const left = list.filter((i) => !i.done).length;
    const marks = el('span', { className: 'marks' }, ...list.slice(0, 2).map((i) => el('i', { className: i.done ? 'off' : key < today ? 'late' : '' }, i.title)));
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
  const list = byDay.get(selected) || [];
  const late = events.filter((i) => !i.done && i.due < today && i.due !== selected);
  const parts = [list.length ? el('ul', {}, ...list.map((i) => row(i))) : el('p', { className: 'empty' }, waiting && !items.length ? '불러오는 중이에요…' : '이 날은 일정이 없어요')];
  if (late.length) parts.push(el('h3', { className: 'late' }, `지난 일정 ${late.length}`), el('ul', { className: 'late' }, ...late.map((i) => row(i, false, true))));
  $('#event-list').replaceChildren(...parts);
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

function add(form, input, due) {
  form.onsubmit = (e) => {
    e.preventDefault();
    const title = input.value.trim();
    if (title) {
      const now = Date.now();
      // 맨 위로 끌어 올린 항목이 있어도 새 할 일이 그 위에 오게 한다.
      const created = due() ? now : Math.max(now, (openTasks()[0]?.created ?? 0) + 1);
      form.reset();
      commit([{ id: `${now}-${Math.random().toString(36).slice(2)}`, title, due: due(), done: false, created }]);
    }
    input.focus();
  };
}
add($('#add'), $('#title'), () => '');
add($('#add-event'), $('#event-title'), () => selected);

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
