/**
 * X21: a digest of what one PDF page draws — its content, everything its resources reach (fonts, images, forms, patterns), its
 * annotations, its size and rotation — so the text read from a page by OCR or a second reader can be kept by the page itself and
 * reused when another version of the document leaves that page unchanged (`../extraction/router.ts`).
 *
 * Objects are digested by what they hold, never by their object numbers, so a document saved again with its objects renumbered
 * still matches. A shared object (a font used on every page) is digested once per document. A reference back to an object being
 * digested (a cycle) is written as a marker. The work is bounded: past `MAX_OBJECTS` objects, or `MAX_DEPTH` levels, the page has
 * no digest, and its text is then kept by the whole document as before.
 */
import { createHash, type Hash } from 'node:crypto';
import { isArray, isDictionary, isName, isPdfString, isReference, isStream, type PdfValue } from './types.js';

const MAX_OBJECTS = 20_000;
const MAX_DEPTH = 48;
/** Keys that point back up the page tree or to the document's structure; they do not change what a page draws. */
const SKIPPED_KEYS = new Set(['Parent', 'P', 'StructParent', 'StructParents', 'Metadata', 'PieceInfo', 'LastModified', 'Dest', 'A']);

class TooBig extends Error {}

export class PageDigester {
  private readonly done = new Map<number, string>();
  private readonly onStack = new Set<number>();
  private visited = 0;

  constructor(private readonly getObject: (objectNumber: number) => PdfValue) {}

  /** The page's digest, or undefined when it could not be made within the bounds (or an object could not be read). */
  page(input: {
    readonly contentBytes: Uint8Array;
    readonly resources: PdfValue | undefined;
    readonly annotations: PdfValue | undefined;
    readonly mediaBox: readonly number[];
    readonly rotate: number;
  }): string | undefined {
    try {
      const h = createHash('sha256');
      h.update('xo.pdf-page/1\u0000');
      h.update(`${input.mediaBox.join(',')}\u0000${input.rotate}\u0000`);
      h.update(createHash('sha256').update(input.contentBytes).digest('hex'));
      h.update('\u0000R');
      if (input.resources !== undefined) this.value(h, input.resources, 0);
      h.update('\u0000A');
      if (input.annotations !== undefined) this.value(h, input.annotations, 0);
      return h.digest('hex');
    } catch {
      return undefined;
    }
  }

  private value(h: Hash, v: PdfValue, depth: number): void {
    if (depth > MAX_DEPTH) throw new TooBig();
    if (v === null) return void h.update('n;');
    if (typeof v === 'number') return void h.update(`#${v};`);
    if (typeof v === 'boolean') return void h.update(v ? 't;' : 'f;');
    if (isName(v)) return void h.update(`/${v.name.length}:${v.name};`);
    if (isPdfString(v)) return void h.update(`(${v.bytes.length}:`).update(v.bytes).update(');');
    if (isReference(v)) return void h.update(`@${this.object(v.objectNumber, depth + 1)};`);
    if (isArray(v)) {
      h.update(`[${v.items.length}:`);
      for (const item of v.items) this.value(h, item, depth + 1);
      return void h.update('];');
    }
    if (isDictionary(v)) return this.dictionary(h, v.entries, depth);
    if (isStream(v)) {
      h.update('S');
      this.dictionary(h, v.dictionary.entries, depth);
      return void h.update(`${v.rawBytes.length}:`).update(v.rawBytes).update(';');
    }
    throw new TooBig();
  }

  private dictionary(h: Hash, entries: ReadonlyMap<string, PdfValue>, depth: number): void {
    const keys = [...entries.keys()].filter((k) => !SKIPPED_KEYS.has(k)).sort();
    h.update(`<${keys.length}:`);
    for (const k of keys) {
      h.update(`${k.length}:${k}=`);
      this.value(h, entries.get(k)!, depth + 1);
    }
    h.update('>;');
  }

  private object(objectNumber: number, depth: number): string {
    const known = this.done.get(objectNumber);
    if (known !== undefined) return known;
    if (this.onStack.has(objectNumber)) return 'cycle';
    if (++this.visited > MAX_OBJECTS) throw new TooBig();
    this.onStack.add(objectNumber);
    try {
      const h = createHash('sha256');
      this.value(h, this.getObject(objectNumber), depth);
      const digest = h.digest('hex');
      this.done.set(objectNumber, digest);
      return digest;
    } finally {
      this.onStack.delete(objectNumber);
    }
  }
}
