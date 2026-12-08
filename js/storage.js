import { cleanHistory, dateKey, setWake } from './scheduler.js';

const STORAGE_KEY = 'hibi-planner:v1';
export const makeId = () => globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);

function sampleTrips(times, prefix) {
  return times.map(([depart, arrive], index) => ({
    id: prefix + index, depart, arrive, memo: '池袋乗換・丸ノ内線', sample: true
  }));
}

export function initialSettings() {
  return {
    homeStation: '中板橋', schoolStation: '御茶ノ水', homeWalk: 10, schoolWalk: 10,
    presets: [
      { id: 'prep', title: '支度・食事', duration: 60 },
      { id: 'break', title: '休憩・仮眠', duration: 30 },
      { id: 'lunch', title: '昼食', duration: 45 },
      { id: 'work', title: '課題・レポート', duration: 60 }
    ],
    subjects: [
      { id: 'english', name: '英語', color: '#6b55bb' },
      { id: 'major', name: '専門科目', color: '#087a6c' },
      { id: 'general', name: '一般教養', color: '#ac5929' }
    ],
    trips: {
      outbound: sampleTrips([[460,488],[480,510],[510,539],[540,570],[570,599]], 'out'),
      inbound: sampleTrips([[900,930],[960,989],[1020,1049],[1080,1108],[1140,1171]], 'in')
    }
  };
}

export const initialDay = () => setWake({ items: [] }, 420, makeId());

export function save(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function load(today = new Date()) {
  let stored;
  try {
    stored = JSON.parse(localStorage.getItem(STORAGE_KEY));
  } catch {
    stored = null;
  }
  const state = { settings: stored?.settings ?? initialSettings(), days: stored?.days ?? {} };
  return ensureToday(state, today);
}

export function ensureToday(state, today = new Date()) {
  state.days = cleanHistory(state.days, today);
  const key = dateKey(today);
  state.days[key] ??= initialDay();
  return state;
}
