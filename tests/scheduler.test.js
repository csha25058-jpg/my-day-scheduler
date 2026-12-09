import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTravel, cleanHistory, conflicts, dateKey, delayTravel, extendSchedule, parseTime,
  parseTrips, planTravel, previousDates, routeFor, setWake, studyTotals
} from '../js/scheduler.js';

const event = (id, start, duration, fixed = false) => ({ id, start, duration, fixed });
const trips = [
  { depart: 540, arrive: 569, memo: '快速' },
  { depart: 460, arrive: 488, memo: '池袋乗換' },
  { depart: 480, arrive: 510, memo: '丸ノ内線' },
  { depart: 510, arrive: 539, memo: '池袋乗換' }
];
const settings = { homeStation: '中板橋', schoolStation: '御茶ノ水', homeWalk: 10, schoolWalk: 12 };
const route = routeFor(settings, 'outbound');
const coordinates = items => items.map(({ start, duration }) => [start, duration]);

test('延長すると連続した可動予定を後ろへずらし、空き時間より後は維持する', () => {
  const items = [event('a', 420, 60), event('b', 480, 20), event('c', 500, 15), event('d', 580, 15), event('e', 620, 20)];
  const result = extendSchedule(items, 'a', 30);
  assert.deepEqual(coordinates(result.items), [[420, 90], [510, 20], [530, 15], [580, 15], [620, 20]]);
  assert.equal(result.moved, 2);
  assert.equal(result.warnings.size, 0);
  assert.equal(items[1].start, 480);
});

test('固定予定との衝突では固定予定を動かさず、両方に警告を付ける', () => {
  const result = extendSchedule([event('a', 420, 60), event('lecture', 480, 60, true), event('b', 525, 20)], 'a', 30);
  assert.equal(result.items.find(item => item.id === 'lecture').start, 480);
  assert.equal(result.items.find(item => item.id === 'b').start, 540);
  assert.ok(result.warnings.get('a').has('固定予定と時間が重なっています'));
  assert.ok(result.warnings.get('lecture').has('固定予定と時間が重なっています'));
  assert.equal(result.warnings.has('b'), false);
});

test('順算は徒歩後に乗れる最速便を選び、固定電車を含む連続3枠を生成する', () => {
  const plan = planTravel({ trips, route, direction: 'outbound', mode: 'forward', time: 451, groupId: 'out' });
  assert.equal(plan.trip.depart, 480);
  assert.deepEqual(coordinates(plan.items), [[470, 10], [480, 30], [510, 12]]);
  assert.deepEqual(plan.items.map(item => item.fixed), [false, true, false]);
  assert.deepEqual(plan.items.map(item => item.groupId), ['out', 'out', 'out']);
  assert.equal(plan.items[1].memo, '丸ノ内線');
  const exact = planTravel({ trips, route, direction: 'outbound', mode: 'forward', time: 450, groupId: 'exact' });
  assert.equal(exact.trip.depart, 460);
});

test('逆算は到着側の徒歩を引いて間に合う最遅便を選び、連続3枠を生成する', () => {
  const plan = planTravel({ trips, route, direction: 'outbound', mode: 'reverse', time: 551, groupId: 'reverse' });
  assert.equal(plan.trip.depart, 510);
  assert.deepEqual(coordinates(plan.items), [[500, 10], [510, 29], [539, 12]]);
  assert.equal(plan.items[2].title, '御茶ノ水 → 大学（徒歩）');
  assert.equal(planTravel({ trips, route, direction: 'outbound', mode: 'reverse', time: 499, groupId: 'late' }), null);
});

test('固定電車に衝突したら、同一グループの3枠を次に乗れる便に再配置する', () => {
  const original = [event('prep', 420, 30), ...buildTravel(trips[1], route, 'outbound', 'trip')];
  const extended = extendSchedule(original, 'prep', 30);
  assert.ok(extended.warnings.has('trip-train'));
  const moved = delayTravel({ items: extended.items, groupId: 'trip', trips, route, wake: 420 });
  assert.equal(moved.trip.depart, 510);
  assert.deepEqual(coordinates(moved.items.filter(item => item.groupId === 'trip')), [[500, 10], [510, 29], [539, 12]]);
  assert.deepEqual(moved.items.filter(item => item.groupId === 'trip').map(item => item.id), ['trip-before', 'trip-train', 'trip-after']);
  assert.equal(conflicts(moved.items, 420).size, 0);
  assert.match(delayTravel({ items: moved.items, groupId: 'trip', trips: [trips[2]], route, wake: 420 }).error, /ありません/);
});

test('翌日の予定を保持し、日付が変わったら当日の予定として引き継ぐ', () => {
  const now = new Date(2026, 0, 3, 1);
  const dates = previousDates(now, 9);
  const records = Object.fromEntries([ ...dates, dateKey(now), '2026-01-05'].map(key => [key, { items: [] }]));
  const tomorrow = { wake: 480, items: [event('class', 600, 90)] };
  records['2026-01-04'] = tomorrow;
  const cleaned = cleanHistory(records, now);
  assert.equal(Object.keys(cleaned).length, 9);
  assert.deepEqual(Object.keys(cleaned).sort(), [dateKey(now), '2026-01-04', ...dates.slice(0, 7)].sort());
  assert.ok('2025-12-27' in cleaned);
  const nextDay = cleanHistory(cleaned, new Date(2026, 0, 4, 1));
  assert.deepEqual(nextDay['2026-01-04'], tomorrow);
  assert.ok('2026-01-03' in nextDay);
  assert.ok(!('2025-12-27' in nextDay));
  assert.equal(Object.keys(records).length, 12);
});

test('日付境界は24:00ちょうどまでで、玉突きが超える場合は延長全体を取り消す', () => {
  assert.equal(parseTime('24:00'), 1440);
  assert.equal(parseTime('24:01'), null);
  const items = [event('a', 1395, 15), event('b', 1410, 20)];
  assert.match(extendSchedule(items, 'a', 15).error, /24:00/);
  assert.equal(items[0].duration, 15);
  assert.equal(items[1].start, 1410);
});

test('帰宅では駅と両側の徒歩時間を逆にし、徒歩0分でも余計な重複を検出しない', () => {
  const inbound = routeFor({ ...settings, homeWalk: 0 }, 'inbound');
  const items = buildTravel({ depart: 1380, arrive: 1440 }, inbound, 'inbound', 'home');
  assert.equal(items[0].title, '大学 → 御茶ノ水（徒歩）');
  assert.equal(items[2].title, '中板橋 → 家（徒歩）');
  assert.deepEqual(coordinates(items), [[1368, 12], [1380, 60], [1440, 0]]);
  assert.equal(conflicts(items).size, 0);
  assert.equal(conflicts([...items, event('overlapping-time', 1430, 10)]).has('home-after'), false);
});

test('一括登録は入力行と日内の時刻を検証する', () => {
  assert.deepEqual(parseTrips('07:40-08:08 池袋乗換\n\n08:00-07:59\n23:30－24:00'), {
    trips: [{ depart: 460, arrive: 488, memo: '池袋乗換' }, { depart: 1410, arrive: 1440, memo: '' }],
    errors: [3]
  });
});

test('起床時間の変更で支度枠が重複せず、勉強時間は教科ごとに集計する', () => {
  const study = { id: 'study', start: 900, duration: 45, category: 'study', subjectId: 'eng', subjectName: '英語' };
  const morning = setWake({ items: [study] }, 420, 'wake');
  const updated = setWake(morning, 480, 'new-id');
  assert.deepEqual(updated.items.map(item => [item.id, item.start, item.duration]), [['wake', 480, 60], ['study', 900, 45]]);
  assert.equal(studyTotals([...updated.items, { ...study, duration: 30, done: true }])[0].minutes, 75);
});
