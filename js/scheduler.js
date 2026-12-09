export const DAY_END = 1440;
export const WAKE_TIMES = Array.from({ length: 15 }, (_, index) => 210 + index * 30);
export const endOf = item => item.start + item.duration;
export const chronological = items => [...items].sort((a, b) => a.start - b.start);
export const overlaps = (a, b) => a.duration > 0 && b.duration > 0 && a.start < endOf(b) && b.start < endOf(a);

export function parseTime(value) {
  const match = /^(\d{1,2}):([0-5]\d)$/.exec(String(value).trim());
  if (!match) return null;
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  return minutes <= DAY_END ? minutes : null;
}

export function formatTime(minutes) {
  return [Math.floor(minutes / 60), minutes % 60].map(value => String(value).padStart(2, '0')).join(':');
}

export function setWake(day, wake, id) {
  if (!WAKE_TIMES.includes(wake)) return day;
  const existing = day.items.find(item => item.automatic === 'wake');
  const prep = {
    id, title: '支度・食事', category: 'routine', memo: '', fixed: false, done: false,
    ...existing, automatic: 'wake', start: wake, duration: 60
  };
  return { ...day, wake, items: chronological([...day.items.filter(item => item.automatic !== 'wake'), prep]) };
}

export function conflicts(items, wake = 0) {
  const warnings = new Map();
  const add = (item, reason) => {
    const reasons = warnings.get(item.id) || new Set();
    reasons.add(reason);
    warnings.set(item.id, reasons);
  };
  const sorted = chronological(items);
  for (const [index, item] of sorted.entries()) {
    if (item.start < wake) add(item, '起床時刻より前の予定です');
    for (const other of sorted.slice(index + 1)) {
      if (other.start >= endOf(item)) break;
      if (!overlaps(item, other)) continue;
      if (item.fixed || other.fixed) {
        add(item, '固定予定と時間が重なっています');
        add(other, '固定予定と時間が重なっています');
      } else {
        add(item, '予定の時間が重なっています');
        add(other, '予定の時間が重なっています');
      }
    }
    if (item.leg !== 'train') continue;
    const departureWalk = items.find(other => other.groupId === item.groupId && other.leg === 'before');
    const arrivalWalk = items.find(other => other.groupId === item.groupId && other.leg === 'after');
    if (departureWalk && endOf(departureWalk) > item.start) add(item, '徒歩が発車時刻に間に合いません');
    if (departureWalk && departureWalk.start < wake) add(item, '出発側の徒歩が起床時刻より前です');
    if (arrivalWalk && arrivalWalk.start < endOf(item)) add(item, '到着側の徒歩が電車の到着より前です');
  }
  return warnings;
}

export function extendSchedule(items, id, extra) {
  const target = items.find(item => item.id === id);
  if (!target || ![15, 30].includes(extra)) return { error: '延長する予定が見つかりません。' };
  if (endOf(target) + extra > DAY_END) return { error: '24:00を超えるため延長できません。' };

  const sorted = chronological(items);
  const targetIndex = sorted.findIndex(item => item.id === id);
  const next = sorted.slice(0, targetIndex);
  const extended = { ...target, duration: target.duration + extra };
  next.push(extended);
  let cursor = endOf(extended);
  let moved = 0;
  for (let index = targetIndex + 1; index < sorted.length; index += 1) {
    const item = sorted[index];
    if (item.start >= cursor) {
      next.push(item, ...sorted.slice(index + 1));
      break;
    }
    const start = item.fixed ? item.start : cursor;
    if (start + item.duration > DAY_END) return { error: '後続の予定が24:00を超えるため、延長を取り消しました。' };
    if (start !== item.start) moved += 1;
    next.push({ ...item, start });
    cursor = Math.max(cursor, start + item.duration);
  }
  return { items: chronological(next), warnings: conflicts(next), moved };
}

export function validTrip(trip) {
  return Number.isInteger(trip.depart) && Number.isInteger(trip.arrive) &&
    trip.depart >= 0 && trip.depart < trip.arrive && trip.arrive <= DAY_END;
}

export function parseTrips(text) {
  const trips = [];
  const errors = [];
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    const match = /^(\d{1,2}:\d{2})\s*[-－–—〜～]\s*(\d{1,2}:\d{2})(?:\s+(.*))?$/.exec(line.trim());
    const trip = match && { depart: parseTime(match[1]), arrive: parseTime(match[2]), memo: match[3] || '' };
    if (trip && validTrip(trip)) trips.push(trip);
    else errors.push(index + 1);
  }
  return { trips, errors };
}

export function routeFor(settings, direction) {
  const outbound = direction === 'outbound';
  return {
    from: outbound ? settings.homeStation : settings.schoolStation,
    to: outbound ? settings.schoolStation : settings.homeStation,
    origin: outbound ? '家' : '大学',
    destination: outbound ? '大学' : '家',
    walkBefore: outbound ? settings.homeWalk : settings.schoolWalk,
    walkAfter: outbound ? settings.schoolWalk : settings.homeWalk
  };
}

export function buildTravel(trip, route, direction, groupId) {
  const make = (leg, title, start, duration, fixed, memo = '') => ({
    id: groupId + '-' + leg, groupId, leg, direction,
    category: 'travel', title, start, duration, fixed, memo, done: false
  });
  return [
    make('before', route.origin + ' → ' + route.from + '（徒歩）', trip.depart - route.walkBefore, route.walkBefore, false),
    make('train', '電車：' + route.from + ' → ' + route.to, trip.depart, trip.arrive - trip.depart, true, trip.memo),
    make('after', route.to + ' → ' + route.destination + '（徒歩）', trip.arrive, route.walkAfter, false)
  ];
}

export function planTravel({ trips, route, direction, mode, time, groupId, earliest = 0 }) {
  const reverse = mode === 'reverse';
  const ready = reverse ? earliest : Math.max(earliest, time);
  const deadline = reverse ? time : DAY_END;
  const candidates = trips.filter(trip => validTrip(trip) &&
    trip.depart - route.walkBefore >= ready && trip.arrive + route.walkAfter <= deadline);
  candidates.sort((a, b) => reverse ? b.depart - a.depart || a.arrive - b.arrive : a.depart - b.depart || a.arrive - b.arrive);
  const trip = candidates[0];
  return trip ? { trip, items: buildTravel(trip, route, direction, groupId) } : null;
}

export function delayTravel({ items, groupId, trips, route, wake }) {
  const group = items.filter(item => item.groupId === groupId);
  const train = group.find(item => item.leg === 'train');
  if (!train || group.length !== 3) return { error: '移動3枠が揃っていません。通学ダイヤから追加し直してください。' };
  const others = items.filter(item => item.groupId !== groupId);
  const candidates = trips.filter(trip => validTrip(trip) && trip.depart > train.start &&
    trip.depart - route.walkBefore >= wake && trip.arrive + route.walkAfter <= DAY_END);
  candidates.sort((a, b) => a.depart - b.depart || a.arrive - b.arrive);

  for (const trip of candidates) {
    const replacement = buildTravel(trip, route, train.direction, groupId);
    if (replacement.some(leg => others.some(item => overlaps(leg, item)))) continue;
    return { items: chronological([...others, ...replacement]), trip };
  }
  return { error: 'この後に、徒歩を含めて乗れる便がありません。' };
}

export function studyTotals(items) {
  const totals = new Map();
  for (const item of items) {
    if (item.category !== 'study') continue;
    const key = item.subjectId;
    const total = totals.get(key) || { id: key, name: item.subjectName, color: item.subjectColor, minutes: 0 };
    total.minutes += item.duration;
    totals.set(key, total);
  }
  return [...totals.values()].sort((a, b) => b.minutes - a.minutes);
}

export function dateKey(date = new Date()) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}

export function tomorrowKey(date) {
  return dateKey(new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1, 12));
}

export function previousDates(date, count = 7) {
  return Array.from({ length: count }, (_, index) =>
    dateKey(new Date(date.getFullYear(), date.getMonth(), date.getDate() - index - 1, 12)));
}

export function cleanHistory(days, today) {
  const keep = new Set([dateKey(today), tomorrowKey(today), ...previousDates(today)]);
  return Object.fromEntries(Object.entries(days).filter(([key]) => keep.has(key)));
}
