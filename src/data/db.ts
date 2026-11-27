import { openDB, type IDBPDatabase } from 'idb';
import type { SessionSummary } from './stats';

// Локално хранилище в телефона. Внимание: Safari/Bluefy може да изтрие
// данните след 7 дни без използване — затова обобщенията се качват и в
// облака (Firebase, следващ етап).

export interface ReadingChunk {
  sessionId: string;
  seq: number;
  /** [време, индекс на сигнала, стойност] */
  rows: [number, number, number][];
  signals: string[];
}

interface Schema {
  sessions: { key: string; value: SessionSummary; indexes: { byStart: number } };
  chunks: { key: [string, number]; value: ReadingChunk };
  settings: { key: string; value: unknown };
}

let dbp: Promise<IDBPDatabase<Schema>> | null = null;

export function db(): Promise<IDBPDatabase<Schema>> {
  if (!dbp) {
    dbp = openDB<Schema>('avto-dnevnik-obd', 1, {
      upgrade(d) {
        const s = d.createObjectStore('sessions', { keyPath: 'id' });
        s.createIndex('byStart', 'startedAt');
        d.createObjectStore('chunks', { keyPath: ['sessionId', 'seq'] });
        d.createObjectStore('settings');
      },
    });
  }
  return dbp;
}

export async function saveSession(s: SessionSummary): Promise<void> {
  await (await db()).put('sessions', s);
}

export async function listSessions(): Promise<SessionSummary[]> {
  return (await db()).getAllFromIndex('sessions', 'byStart');
}

export async function saveChunk(c: ReadingChunk): Promise<void> {
  await (await db()).put('chunks', c);
}

export async function sessionChunks(sessionId: string): Promise<ReadingChunk[]> {
  const range = IDBKeyRange.bound([sessionId, 0], [sessionId, Number.MAX_SAFE_INTEGER]);
  return (await db()).getAll('chunks', range);
}

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const v = await (await db()).get('settings', key);
  return (v as T) ?? fallback;
}

export async function setSetting<T>(key: string, value: T): Promise<void> {
  await (await db()).put('settings', value, key);
}

/** Суровите данни на сесия като CSV (за архив и за качване като файл). */
export async function sessionCsv(sessionId: string): Promise<string> {
  const chunks = await sessionChunks(sessionId);
  const lines = ['time_iso,signal,value'];
  for (const c of chunks) for (const [t, i, v] of c.rows) lines.push(`${new Date(t).toISOString()},${c.signals[i]},${v}`);
  return lines.join('\n');
}
