export interface ScoreEntry {
  id: string;
  name: string;
  score: number;
  date: number;
}

const KEY = 'alphapop.scores.v1';
const NAME_KEY = 'alphapop.name';
const MUTE_KEY = 'alphapop.muted';
const MAX = 10;

export function loadScores(): ScoreEntry[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw) as unknown;
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((e): e is ScoreEntry =>
        typeof e === 'object' && e !== null &&
        typeof (e as ScoreEntry).name === 'string' &&
        typeof (e as ScoreEntry).score === 'number')
      .slice(0, MAX);
  } catch {
    return [];
  }
}

function persist(entries: ScoreEntry[]) {
  try { localStorage.setItem(KEY, JSON.stringify(entries.slice(0, MAX))); } catch { /* private mode */ }
}

export function addScore(name: string, score: number): { entries: ScoreEntry[]; id: string } {
  const entry: ScoreEntry = {
    id: `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`,
    name: name.trim() || 'Kid',
    score,
    date: Date.now(),
  };
  const entries = [...loadScores(), entry].sort((a, b) => b.score - a.score).slice(0, MAX);
  persist(entries);
  return { entries, id: entry.id };
}

export function renameScore(id: string, name: string): ScoreEntry[] {
  const entries = loadScores().map((e) => (e.id === id ? { ...e, name: name.trim() || 'Kid' } : e));
  persist(entries);
  return entries;
}

export function loadName(): string {
  try { return localStorage.getItem(NAME_KEY) ?? ''; } catch { return ''; }
}

export function saveName(name: string) {
  try { localStorage.setItem(NAME_KEY, name); } catch { /* ignore */ }
}

export function loadMuted(): boolean {
  try { return localStorage.getItem(MUTE_KEY) === '1'; } catch { return false; }
}

export function saveMuted(muted: boolean) {
  try { localStorage.setItem(MUTE_KEY, muted ? '1' : '0'); } catch { /* ignore */ }
}
