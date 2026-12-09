
import {
  DAY_END, WAKE_TIMES, chronological, endOf, parseTime, formatTime, setWake, conflicts,
  extendSchedule, parseTrips, validTrip, routeFor, planTravel, delayTravel, studyTotals, dateKey, tomorrowKey, previousDates
} from './scheduler.js';
import { ensureToday, initialDay, load, makeId, save } from './storage.js';

const $ = selector => document.querySelector(selector);
const view = $('#view');
const dialog = $('#editor');
const form = $('#editor-form');
const paths = {
  calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-13 5h2m4 0h2"/>',
  train: '<rect x="5" y="3" width="14" height="15" rx="4"/><path d="M5 11h14M12 3v8M8 18l-2 3m10-3 2 3M8 15h1m6 0h1"/>',
  history: '<path d="M3 12a9 9 0 1 1 2.5 6.2M3 6v6h6m3-5v5l3 2"/>',
  settings: '<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="8" cy="6" r="2" fill="white"/><circle cx="15" cy="12" r="2" fill="white"/><circle cx="10" cy="18" r="2" fill="white"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  book: '<path d="M12 6v14m0-14C9 4 6 4 3 5v13c3-1 6-1 9 2 3-3 6-3 9-2V5c-3-1-6-1-9 1Z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  bolt: '<path d="M13 2 4 14h7l-1 8 10-12h-7z"/>',
  external: '<path d="M13 5h6v6m0-6-8 8m6 0v6H5V7h6"/>'
};
const icon = name => `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`;
for (const element of document.querySelectorAll('[data-icon]')) element.innerHTML = icon(element.dataset.icon);

const escapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (value = '') => String(value).replace(/[&<>"']/g, character => escapes[character]);
const color = value => /^#[0-9a-f]{6}$/i.test(value) ? value : '#5c43ad';
const minutes = n => n < 60 ? n + '分' : Math.floor(n / 60) + '時間' + (n % 60 ? n % 60 + '分' : '');
const niceDate = key => {
  const [year, month, day] = key.split('-').map(Number);
  return new Intl.DateTimeFormat('ja-JP', { month: 'long', day: 'numeric', weekday: 'short' })
    .format(new Date(year, month - 1, day, 12));
};
const button = (label, action, options = {}) => {
  const { value = '', kind = '', labelText = '', pressed } = options;
  return `<button type="button" class="btn ${kind}" data-action="${action}" data-value="${esc(value)}"${labelText ? ` aria-label="${esc(labelText)}"` : ''}${typeof pressed === 'boolean' ? ` aria-pressed="${pressed}"` : ''}>${label}</button>`;
};
const title = (name, glyph = '', extra = '') =>
  `<div class="section-head"><div class="section-title">${glyph ? icon(glyph) : ''}<h2>${name}</h2></div>${extra}</div>`;
const timeField = (name, value = '', required = true) =>
  `<input name="${name}" type="text" value="${esc(value)}" placeholder="07:30" maxlength="5" pattern="[0-9]{1,2}:[0-9]{2}" ${required ? 'required' : ''}>`;
const selectOption = (value, label, selected = false) =>
  `<option value="${esc(value)}"${selected ? ' selected' : ''}>${esc(label)}</option>`;

let date = new Date();
let todayKey = dateKey(date);
let selectedDay = 'today';
let state = load(date);
let direction = 'outbound';
let mode = 'forward';
let historyKey = previousDates(date)[0];
let presetTime = '';
let travelTime = '';
let travelPreview;
let editorHandler;
let editorOpener;
let toastTimer;

const activeDateKey = () => selectedDay === 'tomorrow' ? tomorrowKey(date) : todayKey;
const dayLabel = () => selectedDay === 'tomorrow' ? '明日' : '今日';
const currentDay = () => state.days[activeDateKey()];
const settings = () => state.settings;
const lastEnd = () => Math.max(currentDay().wake, ...currentDay().items.map(endOf));
const route = () => routeFor(settings(), direction);
const tripList = () => settings().trips[direction];
const currentTab = () => ['today', 'commute', 'history', 'settings'].find(tab => '#' + tab === location.hash) || 'today';

function showToast(message) {
  const element = $('#toast');
  clearTimeout(toastTimer);
  element.hidden = false;
  element.textContent = message;
  toastTimer = setTimeout(() => { element.hidden = true; }, 4200);
}

function persist() {
  const stored = save(state);
  const label = $('#save-state');
  label.classList.toggle('danger', !stored);
  label.textContent = stored ? '端末に保存' : '保存できません';
}

function updateItems(items) {
  currentDay().items = chronological(items);
  travelPreview = null;
  persist();
  render();
}

function refreshDate() {
  const now = new Date();
  if (dateKey(now) === todayKey) return false;
  if (dialog.open) dialog.close();
  date = now;
  todayKey = dateKey(date);
  selectedDay = 'today';
  ensureToday(state, date);
  historyKey = previousDates(date)[0];
  presetTime = '';
  travelTime = '';
  travelPreview = null;
  persist();
  render();
  showToast('日付が変わりました。今日の予定を表示しています。');
  return true;
}

function totalsMarkup(items, includeSubjects = false) {
  const records = studyTotals(items);
  const subjects = settings().subjects;
  const displayed = includeSubjects
    ? [...subjects.map(subject => ({ ...subject, minutes: records.find(total => total.id === subject.id)?.minutes || 0 })),
        ...records.filter(total => !subjects.some(subject => subject.id === total.id))]
    : records.map(total => ({ ...total, ...subjects.find(subject => subject.id === total.id) }));
  if (!displayed.length) return '<p class="empty">勉強の予定はありません。</p>';
  return `<div class="totals">${displayed.map(record =>
    `<span class="total" style="--item-color:${color(record.color)}"><span class="swatch"></span>${esc(record.name || '教科')}${' '}<strong class="num">${minutes(record.minutes)}</strong></span>`).join('')}</div>`;
}

const categoryNames = { routine: '生活', study: '勉強', travel: '移動', other: 'その他' };

function card(item, warnings, readonly) {
  const messages = warnings.get(item.id);
  const subject = settings().subjects.find(record => record.id === item.subjectId);
  const accent = item.category === 'study' ? color(subject?.color || item.subjectColor)
    : item.category === 'travel' ? '#287b72' : item.category === 'routine' ? '#795bb6' : '#68617d';
  const complete = item.done ? '完了済み' : '';
  const detail = item.category === 'study' ? subject?.name || item.subjectName : categoryNames[item.category];
  return `<div class="timeline-row event-row" style="--item-color:${accent}">
    <div class="timeline-label"><time>${formatTime(item.start)}</time><small>${formatTime(endOf(item))}</small></div>
    <article class="timeline-content event${item.done ? ' done' : ''}${messages ? ' warning' : ''}">
      <div class="event-top"><div class="event-info"><h3>${esc(item.title)}</h3>
        <div class="event-meta"><span class="num">${item.duration}分</span><span>${esc(detail)}</span>
        ${item.fixed ? '<span class="badge">固定</span>' : ''}${complete ? '<span class="badge">完了</span>' : ''}</div>
      </div>${readonly ? '' : `<button class="check" type="button" data-action="done" data-value="${esc(item.id)}" aria-label="${esc(item.title)}の完了" aria-pressed="${Boolean(item.done)}"><span aria-hidden="true">✓</span></button>`}</div>
      ${item.memo ? `<p class="event-memo">${esc(item.memo)}</p>` : ''}
      ${messages ? `<p class="warning-text">⚠ ${[...messages].join(' / ')}</p>` : ''}
      ${readonly ? '' : `<div class="event-actions">
        ${button('＋15分', 'extend15', { value: item.id, labelText: item.title + 'を15分延長' })}
        ${button('＋30分', 'extend30', { value: item.id, labelText: item.title + 'を30分延長' })}
        ${button('編集', 'edit-event', { value: item.id, kind: 'btn-text', labelText: item.title + 'を編集' })}
        ${messages && item.leg === 'train' && item.fixed ? button('次の便に繰り下げる', 'delay', { value: item.id, kind: 'btn-danger' }) : ''}
      </div>`}
    </article></div>`;
}

function timeline(day, readonly = false) {
  if (!day) return '<p class="empty">この日の予定は保存されていません。</p>';
  const sorted = chronological(day.items);
  const warnings = conflicts(sorted, day.wake);
  const beforeWake = sorted.filter(item => item.start < day.wake);
  let cursor = day.wake;
  const rows = sorted.filter(item => item.start >= day.wake).map(item => {
    const gap = timelineGap(cursor, item.start);
    cursor = Math.max(cursor, endOf(item));
    return gap + card(item, warnings, readonly);
  });
  return `<div class="timeline">
    <div class="timeline-row timeline-start"><div class="timeline-label"><time>${formatTime(day.wake)}</time></div><div class="timeline-content">起床</div></div>
    ${beforeWake.map(item => card(item, warnings, readonly)).join('')}
    ${rows.join('')}${timelineGap(cursor, DAY_END)}
    <div class="timeline-row timeline-end"><div class="timeline-label"><time>24:00</time></div><div class="timeline-content">一日の終わり</div></div>
  </div>`;
}

function timelineGap(start, end) {
  const gap = end - start;
  if (gap < 10) return '';
  return `<div class="timeline-row gap-row" style="--gap-height:${Math.min(62, 20 + Math.round(gap / 8))}px">
    <div class="timeline-label"></div><div class="timeline-content">空き ${minutes(gap)}</div></div>`;
}

function dayPicker() {
  return `<div class="segmented day-picker" role="group" aria-label="予定の日付">
    ${button('今日', 'select-day', { value: 'today', pressed: selectedDay === 'today' })}
    ${button('明日', 'select-day', { value: 'tomorrow', pressed: selectedDay === 'tomorrow' })}
  </div>`;
}

function todayPage() {
  const day = currentDay();
  return `<div class="page-heading"><div><p class="eyebrow">${niceDate(activeDateKey())}</p><h1>${dayLabel()}の予定</h1></div>${dayPicker()}</div>
    <section class="hero"><div class="hero-art" aria-hidden="true"></div><div class="hero-content">
      <label for="wake">${dayLabel()}の起床時間 <select id="wake">${WAKE_TIMES.map(time => selectOption(time, formatTime(time), time === day.wake)).join('')}</select></label>
      <p>起床から60分の支度・食事を自動で追加</p>
    </div></section>
    <div class="dashboard">
      <section class="panel quick-panel">${title('クイック追加', 'bolt', settings().presets.length
        ? `<input id="preset-time" type="text" value="${esc(presetTime)}" maxlength="5" placeholder="開始時刻（任意）" aria-label="プリセットの開始時刻（任意）">` : '')}
        ${settings().presets.length ? `<div class="preset-grid">${settings().presets.map(preset =>
          button(`<span>${esc(preset.title)}</span><small>${preset.duration}分</small>`, 'preset', { value: preset.id, kind: 'preset' })).join('')}</div>`
        : '<p class="empty">設定からプリセットを追加できます。</p>'}
      </section>
      <section class="panel study-panel">${title('教科別の勉強時間', 'book')}${totalsMarkup(day.items, true)}</section>
      <section class="panel timeline-panel">${title('タイムライン', 'clock', button(icon('plus') + '予定を追加', 'add-event', { kind: 'btn-primary' }))}
        ${timeline(day)}
      </section>
    </div>`;
}

function commutePage() {
  const connection = route();
  const fromTo = esc(connection.from) + ' → ' + esc(connection.to);
  const maps = new URL('https://www.google.com/maps/dir/');
  const station = name => name.endsWith('駅') ? name : name + '駅';
  maps.search = new URLSearchParams({ api: '1', origin: station(connection.from), destination: station(connection.to), travelmode: 'transit' });
  const trips = [...tripList()].sort((a, b) => a.depart - b.depart || a.arrive - b.arrive);
  const actionButtons = button('一括登録', 'bulk') + button(icon('plus') + '便を追加', 'add-trip', { kind: 'btn-primary' });
  const preview = travelPreview
    ? `<div class="preview" aria-live="polite">${travelPreview.items.map(item =>
      `<p><strong class="num">${formatTime(item.start)}–${formatTime(endOf(item))}</strong>　${esc(item.title)}${item.memo ? `<br><span class="muted">${esc(item.memo)}</span>` : ''}</p>`).join('')}
      <div class="button-row">${button(dayLabel() + 'の予定に追加', 'place-travel', { kind: 'btn-primary' })}</div></div>`
    : '';
  return `<div class="page-heading"><div><p class="eyebrow">${fromTo}</p><h1>通学ダイヤ</h1></div>
    <a class="btn btn-plain" href="${esc(maps.href)}" target="_blank" rel="noopener noreferrer">乗換案内を開く${icon('external')}</a></div>
    <div class="segmented" role="group" aria-label="移動方向">
      ${button('行き（通学）', 'direction', { value: 'outbound', pressed: direction === 'outbound' })}
      ${button('帰り（帰宅）', 'direction', { value: 'inbound', pressed: direction === 'inbound' })}
    </div>
    <div class="split"><section class="panel">
      ${title('移動を計算', 'train')}${dayPicker()}
      <div class="segmented" role="group" aria-label="計算モード">
        ${button('順算・出発から', 'mode', { value: 'forward', pressed: mode === 'forward' })}
        ${button('逆算・到着から', 'mode', { value: 'reverse', pressed: mode === 'reverse' })}
      </div>
      <div class="fields">
        <p class="small muted">出発側の徒歩 ${connection.walkBefore}分 ／ 到着側の徒歩 ${connection.walkAfter}分</p>
        <label class="label">${mode === 'forward' ? '出発できる時刻（空欄で最後の予定の後）' : (direction === 'outbound' ? '大学' : '自宅') + 'への到着希望時刻'}
          ${timeField('travel-time', travelTime, mode === 'reverse')}</label>
        <div class="button-row">${button('Myダイヤで計算', 'calculate', { kind: 'btn-primary' })}</div>
        <p class="form-error" id="travel-error" role="alert" hidden></p>
        ${preview}
      </div></section>
      <section class="panel">
        ${title('Myダイヤ', 'clock')}<div class="fields">
          ${trips.some(trip => trip.sample) ? '<p class="notice">※仮のサンプル時刻です。実際の時刻表に合わせて編集してください</p>' : ''}
          <div class="button-row">${actionButtons}</div>
          <div class="list">${trips.length ? trips.map(trip => `<div class="list-row">
            <div><strong class="num">${formatTime(trip.depart)} → ${formatTime(trip.arrive)}</strong>
            ${trip.sample ? '<span class="badge">仮</span>' : ''}
            ${trip.memo ? `<p class="small muted">${esc(trip.memo)}</p>` : ''}</div>
            ${button('編集', 'edit-trip', { value: trip.id, kind: 'btn-plain', labelText: formatTime(trip.depart) + '発の便を編集' })}
          </div>`).join('') : '<p class="empty">登録された便がありません。</p>'}</div>
        </div>
      </section></div>`;
}

function historyPage() {
  const keys = previousDates(date);
  const days = keys.flatMap(key => state.days[key]?.items || []);
  return `<div class="page-heading"><div><h1>履歴</h1></div></div>
    <div class="stack">
      <section class="panel">${title('過去7日間の教科別合計', 'book')}${totalsMarkup(days)}</section>
      <section class="panel">${title('日ごとの予定', 'calendar')}
        <label class="label history-select">日付<select id="history-date">${keys.map(key =>
          selectOption(key, niceDate(key) + (state.days[key] ? '' : '（記録なし）'), key === historyKey)).join('')}</select></label>
        ${timeline(state.days[historyKey], true)}
      </section>
    </div>`;
}

function settingsPage() {
  const set = settings();
  return `<div class="page-heading"><div><h1>設定</h1></div></div>
    <div class="split">
      <div class="stack">
        <section class="panel">${title('通学区間・徒歩', 'train', button('編集', 'route-settings', { kind: 'btn-plain' }))}
          <div class="list">
            <div class="list-row"><span>自宅の最寄り駅</span><strong>${esc(set.homeStation)}</strong></div>
            <div class="list-row"><span>大学の最寄り駅</span><strong>${esc(set.schoolStation)}</strong></div>
            <div class="list-row"><span>自宅 ↔ 最寄り駅</span><strong>${set.homeWalk}分</strong></div>
            <div class="list-row"><span>大学 ↔ 最寄り駅</span><strong>${set.schoolWalk}分</strong></div>
          </div>
        </section>
        <section class="panel">${title(dayLabel() + 'の予定', 'calendar')}
          ${button(dayLabel() + 'の予定をリセット', 'reset', { kind: 'btn-danger' })}</section>
      </div>
      <div class="stack">
        <section class="panel">${title('教科リスト', 'book', button(icon('plus') + '追加', 'add-subject', { kind: 'btn-primary', labelText: '教科を追加' }))}
          <div class="list">${set.subjects.map(subject => `<div class="list-row"><div class="button-row">
            <span class="swatch" style="--item-color:${color(subject.color)}"></span><strong>${esc(subject.name)}</strong></div>
            ${button('編集', 'edit-subject', { value: subject.id, kind: 'btn-plain', labelText: subject.name + 'を編集' })}</div>`).join('') || '<p class="empty">教科が登録されていません。</p>'}</div>
        </section>
        <section class="panel">${title('プリセット', 'bolt', button(icon('plus') + '追加', 'add-preset', { kind: 'btn-primary', labelText: 'プリセットを追加' }))}
          <div class="list">${set.presets.map(preset => `<div class="list-row"><div><strong>${esc(preset.title)}</strong> <span class="small muted">${minutes(preset.duration)}</span></div>
            ${button('編集', 'edit-preset', { value: preset.id, kind: 'btn-plain', labelText: preset.title + 'を編集' })}</div>`).join('') || '<p class="empty">プリセットが登録されていません。</p>'}</div>
        </section>
      </div>
    </div>`;
}

const pages = { today: todayPage, commute: commutePage, history: historyPage, settings: settingsPage };
function render() {
  const tab = currentTab();
  view.innerHTML = pages[tab]();
  for (const link of document.querySelectorAll('[data-tab]')) {
    if (link.dataset.tab === tab) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
}


function showEditor(heading, fields, handler, { deleteAction, submitLabel = '保存' } = {}) {
  editorOpener = document.activeElement;
  editorHandler = handler;
  $('#editor-title').textContent = heading;
  $('#editor-fields').innerHTML = fields;
  $('#editor-actions').innerHTML = (deleteAction ? button('削除', 'delete-record', { kind: 'btn-danger' }) : '') +
    `<button class="btn btn-primary" type="submit">${submitLabel}</button>`;
  $('#form-error').hidden = true;
  const deleteButton = dialog.querySelector('[data-action="delete-record"]');
  if (deleteButton) deleteButton.addEventListener('click', () => { dialog.close(); deleteAction(); });
  dialog.showModal();
  dialog.querySelector('input:not([type="checkbox"]), select, textarea, button[type="submit"]')?.focus();
}

dialog.addEventListener('close', () => {
  if (editorOpener?.isConnected) editorOpener.focus();
});

form.addEventListener('submit', event => {
  event.preventDefault();
  if (refreshDate()) return;
  const result = editorHandler(new FormData(form));
  const error = $('#form-error');
  if (typeof result === 'string') {
    error.textContent = result;
    error.hidden = false;
  } else {
    dialog.close();
    result?.();
  }
});

function eventEditor(existing) {
  const item = existing || { title: '', start: Math.min(lastEnd(), DAY_END - 1), duration: 30, category: 'other', memo: '' };
  const subjects = [...settings().subjects];
  if (item.subjectId && !subjects.some(subject => subject.id === item.subjectId)) {
    subjects.push({ id: item.subjectId, name: item.subjectName + '（登録解除済み）', color: item.subjectColor });
  }
  const categoryOptions = Object.entries(categoryNames).map(([value, label]) => selectOption(value, label, value === item.category));
  const durationChoice = item.category === 'study' && [30, 60, 90].includes(item.duration) ? String(item.duration) : 'custom';
  showEditor(existing ? '予定を編集' : '予定を追加', `
    <div class="field-pair"><label>開始時刻${timeField('start', formatTime(item.start))}</label>
      <label>カテゴリ<select name="category">${categoryOptions.join('')}</select></label></div>
    <label>タイトル<input name="title" value="${esc(item.title)}" maxlength="100" placeholder="勉強枠は教科名で追加できます"></label>
    <label id="subject-field">教科<select name="subject">${subjects.length
      ? subjects.map(subject => selectOption(subject.id, subject.name, subject.id === item.subjectId)).join('')
      : '<option value="">設定で教科を登録してください</option>'}</select></label>
    <label id="duration-choice">勉強時間<select name="duration-choice">${[30, 60, 90, 'custom'].map(value =>
      selectOption(value, value === 'custom' ? '自由入力' : value + '分', String(value) === durationChoice)).join('')}</select></label>
    <label id="duration-field">所要時間（分）<input type="number" name="duration" min="0" max="1440" step="1" value="${item.duration}"></label>
    <label>メモ<textarea name="memo" maxlength="500" rows="2">${esc(item.memo)}</textarea></label>
    <label class="checkbox"><input name="fixed" type="checkbox"${item.fixed ? ' checked' : ''}>時間固定</label>
    ${item.groupId ? '<p class="small muted">移動枠を削除すると、同じ移動の3枠を削除します。</p>' : ''}
  `, data => {
    const category = data.get('category');
    const studying = category === 'study';
    const subject = subjects.find(record => record.id === data.get('subject'));
    const name = data.get('title').trim() || (studying ? subject?.name.replace(/（登録解除済み）$/, '') : '');
    const start = parseTime(data.get('start'));
    const rawDuration = studying && data.get('duration-choice') !== 'custom' ? data.get('duration-choice') : data.get('duration');
    const duration = Number(rawDuration);
    const zeroWalk = item.leg && item.leg !== 'train';
    if (!name) return studying ? '教科を登録して選択してください。' : 'タイトルを入力してください。';
    if (studying && !subject) return '教科を登録して選択してください。';
    if (start === null || (existing?.start !== start && start < currentDay().wake) || (start === DAY_END && !zeroWalk)) return '開始時刻は起床時刻から23:59までで指定してください。';
    if (rawDuration === '' || !Number.isInteger(duration) || duration < (zeroWalk ? 0 : 1) || start + duration > DAY_END) return '所要時間を確認してください。終了は24:00までです。';
    const updated = {
      ...item, id: item.id || makeId(), title: name, start, duration, category,
      fixed: data.has('fixed'), done: Boolean(item.done), memo: data.get('memo').trim(),
      subjectId: studying ? subject.id : undefined,
      subjectName: studying ? subject.name.replace(/（登録解除済み）$/, '') : undefined,
      subjectColor: studying ? subject.color : undefined
    };
    return () => updateItems([...currentDay().items.filter(record => record.id !== updated.id), updated]);
  }, { deleteAction: existing ? () => {
    updateItems(currentDay().items.filter(record => item.groupId ? record.groupId !== item.groupId : record.id !== item.id));
    showToast(item.groupId ? '移動3枠を削除しました。' : '予定を削除しました。');
  } : undefined });
  const sync = () => {
    const study = form.elements.category.value === 'study';
    $('#subject-field').hidden = !study;
    $('#duration-choice').hidden = !study;
    const custom = !study || form.elements['duration-choice'].value === 'custom';
    $('#duration-field').hidden = !custom;
    form.elements.duration.disabled = !custom;
    form.elements.duration.min = item.leg && item.leg !== 'train' ? 0 : 1;
    form.elements.title.required = !study;
    form.elements.duration.required = custom;
  };
  form.elements.category.addEventListener('change', sync);
  form.elements['duration-choice'].addEventListener('change', sync);
  sync();
}

function settingsChanged() {
  travelPreview = null;
  persist();
  render();
}

function recordEditor(type, existing) {
  const subject = type === 'subjects';
  const list = settings()[type];
  const label = subject ? '教科' : 'プリセット';
  const fields = subject
    ? `<label>教科名<input name="name" value="${esc(existing?.name || '')}" required maxlength="50"></label>
       <label>テーマカラー<input name="color" type="color" value="${color(existing?.color)}"></label>`
    : `<label>タイトル<input name="name" value="${esc(existing?.title || '')}" required maxlength="100"></label>
       <label>所要時間（分）<input name="duration" type="number" value="${existing?.duration ?? 30}" min="1" max="1440" step="1" required></label>`;
  showEditor(label + (existing ? 'を編集' : 'を追加'), fields, data => {
    const name = data.get('name').trim();
    if (!name) return label + 'の名前を入力してください。';
    const id = existing?.id || makeId();
    const record = subject ? { id, name, color: data.get('color') } : { id, title: name, duration: Number(data.get('duration')) };
    return () => {
      settings()[type] = existing ? list.map(entry => entry.id === id ? record : entry) : [...list, record];
      if (subject) {
        for (const day of Object.values(state.days)) {
          for (const item of day.items.filter(item => item.subjectId === id)) {
            item.subjectName = record.name;
            item.subjectColor = record.color;
          }
        }
      }
      settingsChanged();
    };
  }, { deleteAction: existing ? () => {
    settings()[type] = list.filter(entry => entry.id !== existing.id);
    settingsChanged();
    showToast(label + 'を削除しました。');
  } : undefined });
}

function tripEditor(existing) {
  showEditor(existing ? '便を編集' : '便を追加', `
    <div class="field-pair"><label>発車時刻${timeField('depart', existing ? formatTime(existing.depart) : '')}</label>
    <label>到着時刻${timeField('arrive', existing ? formatTime(existing.arrive) : '')}</label></div>
    <label>乗換メモ<textarea name="memo" maxlength="500" rows="2" placeholder="池袋乗換・丸ノ内線">${esc(existing?.memo || '')}</textarea></label>
    ${existing?.sample ? '<label class="checkbox"><input type="checkbox" name="verified">実際の時刻表を確認済み</label>' : ''}
  `, data => {
    const record = {
      id: existing?.id || makeId(), depart: parseTime(data.get('depart')), arrive: parseTime(data.get('arrive')),
      memo: data.get('memo').trim(), sample: Boolean(existing?.sample && !data.has('verified'))
    };
    if (!validTrip(record)) return '到着時刻は発車時刻より後で、24:00までにしてください。';
    return () => {
      settings().trips[direction] = existing
        ? tripList().map(trip => trip.id === record.id ? record : trip) : [...tripList(), record];
      settingsChanged();
    };
  }, { deleteAction: existing ? () => {
    settings().trips[direction] = tripList().filter(trip => trip.id !== existing.id);
    settingsChanged();
    showToast('便を削除しました。');
  } : undefined });
}

function bulkEditor() {
  showEditor('Myダイヤを一括登録',
    '<label>1行に1便<textarea name="trips" rows="6" required placeholder="07:40-08:08 池袋乗換"></textarea></label>',
    data => {
      const { trips, errors } = parseTrips(data.get('trips'));
      if (errors.length) return errors.join('、') + '行目を確認してください。形式は「07:40-08:08 池袋乗換」です。';
      if (!trips.length) return '登録する便を入力してください。';
      return () => {
        settings().trips[direction] = [...tripList(), ...trips.map(trip => ({ ...trip, id: makeId() }))];
        settingsChanged();
        showToast(trips.length + '件の便を登録しました。');
      };
    }, { submitLabel: '登録' });
}

function routeEditor() {
  const set = settings();
  showEditor('通学区間・徒歩を編集', `
    <label>自宅の最寄り駅<input name="homeStation" value="${esc(set.homeStation)}" required maxlength="60"></label>
    <label>大学の最寄り駅<input name="schoolStation" value="${esc(set.schoolStation)}" required maxlength="60"></label>
    <div class="field-pair"><label>自宅側の徒歩（分）<input type="number" name="homeWalk" value="${set.homeWalk}" min="0" max="1440" required></label>
    <label>大学側の徒歩（分）<input type="number" name="schoolWalk" value="${set.schoolWalk}" min="0" max="1440" required></label></div>
  `, data => {
    const homeStation = data.get('homeStation').trim();
    const schoolStation = data.get('schoolStation').trim();
    if (!homeStation || !schoolStation) return '両方の駅名を入力してください。';
    return () => {
      Object.assign(set, { homeStation, schoolStation, homeWalk: Number(data.get('homeWalk')), schoolWalk: Number(data.get('schoolWalk')) });
      settingsChanged();
    };
  });
}

function addPreset(id) {
  const preset = settings().presets.find(record => record.id === id);
  const start = presetTime.trim() ? parseTime(presetTime) : lastEnd();
  if (start === null || start < currentDay().wake || start + preset.duration > DAY_END) {
    showToast('起床時刻以降に開始し、24:00までに収まるように時刻を指定してください。');
    return;
  }
  updateItems([...currentDay().items, {
    id: makeId(), start, duration: preset.duration, title: preset.title, category: 'routine', fixed: false, done: false, memo: ''
  }]);
  showToast(preset.title + 'を追加しました。');
}

function calculateTravel() {
  const effectiveTime = travelTime.trim() ? parseTime(travelTime) : mode === 'forward' ? lastEnd() : null;
  travelPreview = effectiveTime !== null && planTravel({
    trips: tripList(), route: route(), direction, mode, time: effectiveTime, groupId: makeId(), earliest: currentDay().wake
  });
  render();
  if (travelPreview) {
    view.querySelector('[data-action="place-travel"]').focus();
    return;
  }
  const error = $('#travel-error');
  error.textContent = effectiveTime === null ? '時刻を「08:00」の形式で入力してください。'
    : '指定時刻に合う便がありません。入力した時刻とMyダイヤを確認してください。';
  error.hidden = false;
}

const actions = {
  close: () => dialog.close(),
  'select-day': value => {
    if (value === selectedDay) return;
    selectedDay = value;
    state.days[activeDateKey()] ??= initialDay();
    presetTime = '';
    travelTime = '';
    travelPreview = null;
    render();
  },
  'add-event': () => eventEditor(),
  'edit-event': id => eventEditor(currentDay().items.find(item => item.id === id)),
  done: id => updateItems(currentDay().items.map(item => item.id === id ? { ...item, done: !item.done } : item)),
  extend15: id => extendEvent(id, 15),
  extend30: id => extendEvent(id, 30),
  preset: addPreset,
  direction: value => {
    direction = value;
    travelPreview = null;
    render();
  },
  mode: value => {
    mode = value;
    travelTime = '';
    travelPreview = null;
    render();
  },
  calculate: calculateTravel,
  'place-travel': () => {
    if (!travelPreview) return;
    updateItems([...currentDay().items, ...travelPreview.items]);
    location.hash = 'today';
    showToast('徒歩・電車・徒歩の3枠を追加しました。');
  },
  delay: id => {
    const train = currentDay().items.find(item => item.id === id);
    const result = delayTravel({
      items: currentDay().items, groupId: train.groupId, trips: settings().trips[train.direction],
      route: routeFor(settings(), train.direction), wake: currentDay().wake
    });
    if (result.error) showToast(result.error);
    else {
      updateItems(result.items);
      showToast(formatTime(result.trip.depart) + '発の便に繰り下げました。');
    }
  },
  'add-trip': () => tripEditor(),
  'edit-trip': id => tripEditor(tripList().find(trip => trip.id === id)),
  bulk: bulkEditor,
  'add-subject': () => recordEditor('subjects'),
  'edit-subject': id => recordEditor('subjects', settings().subjects.find(subject => subject.id === id)),
  'add-preset': () => recordEditor('presets'),
  'edit-preset': id => recordEditor('presets', settings().presets.find(preset => preset.id === id)),
  'route-settings': routeEditor,
  reset: () => showEditor(dayLabel() + 'の予定をリセット',
    '<p>' + dayLabel() + 'の予定を削除し、起床時刻を07:00、予定を「支度・食事（60分）」に戻します。</p>',
    () => () => {
      const fresh = initialDay();
      state.days[activeDateKey()] = fresh;
      updateItems(fresh.items);
      showToast(dayLabel() + 'の予定を初期化しました。');
    }, { submitLabel: 'リセット' })
};

function extendEvent(id, extra) {
  const result = extendSchedule(currentDay().items, id, extra);
  if (result.error) showToast(result.error);
  else {
    updateItems(result.items);
    showToast(extra + '分延長しました。' + (result.moved ? '後続の予定を' + result.moved + '件調整しました。' : ''));
  }
}

document.addEventListener('click', event => {
  const trigger = event.target.closest('[data-action]');
  if (!trigger) return;
  if (refreshDate()) return;
  actions[trigger.dataset.action]?.(trigger.dataset.value);
  if (!trigger.isConnected && !dialog.open && document.activeElement === document.body) {
    const replacement = [...view.querySelectorAll('[data-action]')].find(element =>
      element.dataset.action === trigger.dataset.action && element.dataset.value === trigger.dataset.value);
    replacement?.focus({ preventScroll: true });
  }
});

view.addEventListener('change', event => {
  if (refreshDate()) return;
  if (event.target.id === 'wake') {
    state.days[activeDateKey()] = setWake(currentDay(), Number(event.target.value), makeId());
    updateItems(currentDay().items);
    $('#wake').focus({ preventScroll: true });
  }
  if (event.target.id === 'history-date') {
    historyKey = event.target.value;
    render();
    $('#history-date').focus({ preventScroll: true });
  }
});

view.addEventListener('input', event => {
  if (event.target.id === 'preset-time') presetTime = event.target.value;
  if (event.target.name === 'travel-time') {
    travelTime = event.target.value;
    travelPreview = null;
    view.querySelector('.preview')?.remove();
    $('#travel-error').hidden = true;
  }
});

window.addEventListener('hashchange', () => {
  refreshDate();
  render();
  view.focus({ preventScroll: true });
  window.scrollTo(0, 0);
});
window.addEventListener('pageshow', refreshDate);
window.addEventListener('focus', refreshDate);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshDate(); });
setInterval(refreshDate, 30000);

persist();
render();
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(error => console.warn('オフライン用キャッシュを準備できませんでした。', error));
}

