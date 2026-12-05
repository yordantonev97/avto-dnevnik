/**
 * Превръща всяка хвърлена стойност в четим текст.
 * Bluefy понякога отхвърля с низ или обект без `message` — тогава
 * `(e as Error).message` дава „undefined“ и не знаем какво е станало.
 */
export function errorText(e: unknown): string {
  if (e === undefined || e === null) return 'неизвестна грешка (празна)';
  if (typeof e === 'string') return e || 'неизвестна грешка (празен текст)';
  if (typeof e === 'object') {
    const o = e as { name?: unknown; message?: unknown; code?: unknown };
    const parts = [o.name, o.message, o.code].filter((p) => p !== undefined && p !== null && p !== '').map(String);
    if (parts.length) return parts.join(': ');
    try {
      const json = JSON.stringify(e);
      if (json && json !== '{}') return json;
    } catch {
      /* кръгов обект */
    }
    return Object.prototype.toString.call(e);
  }
  return String(e);
}

/** Потребителят е затворил прозореца за избор на устройство. */
export function isUserCancel(e: unknown): boolean {
  const t = errorText(e).toLowerCase();
  return t.includes('cancel') || t.includes('отказ');
}
