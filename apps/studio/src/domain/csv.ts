/**
 * The header row of a CSV, read in the browser so a person can say which column holds what. Quoted fields (with commas, doubled
 * quotes and line breaks inside) are read as RFC 4180 says; a byte-order mark is dropped. Only the first record is read.
 */
export function csvHeader(text: string): string[] {
  const s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const out: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
      continue;
    }
    if (c === '"' && field === '') quoted = true;
    else if (c === ',') {
      out.push(field.trim());
      field = '';
    } else if (c === '\n' || c === '\r') break;
    else field += c;
  }
  out.push(field.trim());
  return out.length === 1 && out[0] === '' ? [] : out;
}

/** The column whose header best names a role: the same words first, then a header containing one of the hints. */
export function guessColumn(headers: readonly string[], role: string, hints: readonly string[] = []): string | undefined {
  const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, '');
  const exact = headers.find((h) => norm(h) === norm(role));
  if (exact !== undefined) return exact;
  for (const hint of hints) {
    const h = headers.find((x) => norm(x).includes(norm(hint)));
    if (h !== undefined) return h;
  }
  return undefined;
}
