/**
 * The one rule for names (ADR-0025): 3–50 characters, any script, not
 * unique. "deleted" is reserved, because that is what a deleted account shows.
 */
export function normalizeUsername(raw: unknown): { name: string } | { error: string } {
  const lengthError = { error: 'Names are 3–50 characters.' };
  if (typeof raw !== 'string') return lengthError;
  const name = raw.trim().replace(/\s+/g, ' ');
  const length = [...name].length;
  if (/\p{Cc}/u.test(name) || length < 3 || length > 50) return lengthError;
  if (name.toLowerCase() === 'deleted') return { error: 'That name is reserved.' };
  return { name };
}

/**
 * The name to start with after Apple or Google: the first one that fits, else
 * empty. Empty means the app asks (`needsName`); we never invent one.
 */
export function providedName(...candidates: (string | undefined | null)[]): string {
  for (const candidate of candidates) {
    const result = normalizeUsername(candidate);
    if ('name' in result) return result.name;
  }
  return '';
}
