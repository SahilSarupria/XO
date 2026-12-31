import { PdfError, ErrorCode } from '@xo/errors';
import { decodeStream } from './filters.js';
import { Lexer } from './lexer.js';
import { PageDigester } from './page-digest.js';
import { ObjectParser } from './object-parser.js';
import { decodePdfTextString } from './text-decoder.js';
import { isArray, isDictionary, isName, isPdfString, isReference, isStream, type PdfDictionary, type PdfValue } from './types.js';
import { parseXref, type XrefTable } from './xref.js';
import { rebuildXrefByScanning } from './rebuild-xref.js';
import { createDecryptor, decryptValue, type Decryptor } from './decrypt.js';
import {
  ABORTED_CODE,
  PdfAbortedError,
  PdfResourceLimitError,
  RESOURCE_LIMIT_CODE,
  ResourceMeter,
  resolveLimits,
  throwIfCancelled,
  type Cancellation,
  type PdfLimits,
} from './limits.js';

export interface PdfLoadOptions extends Cancellation {
  readonly limits?: Partial<PdfLimits>;
}

export interface PdfMetadata {
  readonly title: string | undefined;
  readonly author: string | undefined;
  readonly subject: string | undefined;
  readonly creator: string | undefined;
  readonly producer: string | undefined;
  readonly creationDate: string | undefined;
  readonly modificationDate: string | undefined;
}

export interface RawPdfPage {
  readonly pageNumber: number; // 1-based
  readonly objectNumber: number;
  readonly mediaBox: readonly [number, number, number, number];
  readonly rotate: number;
  readonly contentBytes: Uint8Array;
  /** True if this page's /Resources contains an image XObject whose bounding proportions suggest a full-page scan and there is no text-showing content — a strong signal Stage 1's OCR-requirement flag should be set (see document.ts's `requiresOcr` computation, driven from here by pdf-loader.ts). */
  readonly hasFullPageImageXObject: boolean;
  /** This page's (possibly inherited) resolved `/Resources` dictionary — carried through so a font-aware text decoder (`font-encoding.ts`) can look up the `/Font` entry a given text run's `fontName` refers to. Sub-entries (e.g. individual font dictionaries) may still be unresolved references; the consumer resolves them via the same `PdfDocument`. */
  readonly resources: PdfDictionary | undefined;
  /** True if this page's resources hold ANY image XObject (not only a full-page one). Used by the coverage ledger to tell a genuinely blank page from a page whose content is pictorial. */
  readonly hasImageXObject: boolean;
  /** True when the page's content streams decode to nothing but whitespace (or the page has no `/Contents`). Together with `hasImageXObject: false` this is the only condition under which a page may be recorded as `excluded: blank_page`. */
  readonly isContentEmpty: boolean;
  /** X21: a digest of what the page draws (`page-digest.ts`); absent when it could not be made within its bounds. */
  readonly contentDigest?: string;
  /**
   * Set when this one page could not be built (an unsupported stream filter, a malformed
   * content stream, an unresolvable page-tree node). The failure is isolated to the page:
   * the rest of the document still loads, and the coverage ledger records this page as
   * unaccounted instead of the whole document being rejected (WS1-02, CRD-03).
   */
  readonly loadFailure?: { readonly code: string; readonly message: string };
}

const DEFAULT_MEDIA_BOX: readonly [number, number, number, number] = [0, 0, 612, 792]; // US Letter, the PDF spec's fallback default

/**
 * The top-level PDF document model: resolves indirect references, decodes
 * stream filters, and walks the page tree with inherited attribute
 * resolution (Resources/MediaBox/Rotate). This is the one class that
 * needs the `xref` <-> `resolve()` <-> `object-parser.ts` triangle wired
 * together; every other module in this directory only ever sees already-
 * resolved `PdfValue`s or `RawPdfPage`s.
 */
export class PdfDocument {
  private readonly cache = new Map<number, PdfValue>();
  /** Decoded `/Type /ObjStm` bodies, keyed by that stream's own object number, so N compressed objects sharing one container stream only pay the inflate+predictor+parse cost once. */
  private readonly objStmCache = new Map<number, ReadonlyMap<number, PdfValue>>();

  private readonly meter: ResourceMeter;
  private readonly cancellation: Cancellation;
  private readonly limits: PdfLimits;

  private constructor(
    private readonly buf: Uint8Array,
    private readonly xref: XrefTable,
    options: PdfLoadOptions,
  ) {
    this.limits = resolveLimits(options.limits);
    this.meter = new ResourceMeter(this.limits);
    this.cancellation = { signal: options.signal, deadlineMs: options.deadlineMs };
    this.initEncryption();
  }

  private decryptor: Decryptor | undefined;

  private initEncryption(): void {
    const encryptValue = this.xref.trailer.entries.get('Encrypt');
    if (encryptValue === undefined) return;
    const idValue = this.xref.trailer.entries.get('ID');
    const idArr = idValue !== undefined ? this.resolve(idValue) : undefined;
    const first = idArr !== undefined && isArray(idArr) && idArr.items[0] !== undefined ? this.resolve(idArr.items[0]) : undefined;
    const id0 = first !== undefined && isPdfString(first) ? first.bytes : new Uint8Array(0);
    const encObjNum = isReference(encryptValue) ? encryptValue.objectNumber : undefined;
    // The /Encrypt dictionary is read before the decryptor exists, so it is (correctly) never decrypted.
    this.decryptor = createDecryptor(encryptValue, encObjNum, id0, (v) => this.resolve(v));
    // Objects cached while reading /Encrypt were parsed in the clear; drop them so everything else is decrypted on first read.
    this.cache.clear();
  }

  /** Total bytes decoded so far, for observability. */
  get decodedBytes(): number {
    return this.meter.decodedBytes;
  }

  static load(buf: Uint8Array, options: PdfLoadOptions = {}): PdfDocument {
    const limits = resolveLimits(options.limits);
    if (buf.length > limits.maxFileBytes) {
      throw new PdfResourceLimitError('maxFileBytes', `file is ${buf.length} bytes (limit ${limits.maxFileBytes})`);
    }
    throwIfCancelled(options);
    let xref: XrefTable;
    try {
      xref = parseXref(buf);
      // A table that parses but points at the wrong bytes is as useless as none: prove the catalog and page tree
      // are reachable through it, otherwise fall back to the rebuild scan.
      new PdfDocument(buf, xref, options).assertPageTreeReachable();
    } catch (cause) {
      if (cause instanceof PdfResourceLimitError || cause instanceof PdfAbortedError) throw cause;
      if (cause instanceof PdfError && cause.code === ErrorCode.PDF_ENCRYPTED) throw cause;
      xref = rebuildXrefByScanning(buf);
    }
    const doc = new PdfDocument(buf, xref, options);
    if (!xref.trailer.entries.has('Root')) {
      throw new PdfError(ErrorCode.PDF_MALFORMED, 'No /Root found in trailer (even after xref recovery)');
    }
    return doc;
  }

  /** Throws unless /Root and /Root/Pages resolve to dictionaries through this xref. */
  assertPageTreeReachable(): void {
    const root = this.dictGet(this.xref.trailer, 'Root');
    if (root === undefined || !isDictionary(root))
      throw new PdfError(ErrorCode.PDF_MALFORMED, '/Root unreachable through the cross-reference table');
    const pages = this.dictGet(root, 'Pages');
    if (pages === undefined || !isDictionary(pages))
      throw new PdfError(ErrorCode.PDF_MALFORMED, '/Root/Pages unreachable through the cross-reference table');
  }

  getObject(objectNumber: number): PdfValue {
    const cached = this.cache.get(objectNumber);
    if (cached !== undefined) return cached;

    const entry = this.xref.entriesByObjectNumber.get(objectNumber);
    if (!entry || entry.free) {
      throw new PdfError(ErrorCode.PDF_MALFORMED, `Object ${objectNumber} is not present in the cross-reference table`);
    }

    if (entry.compressed) {
      const value = this.getCompressedObject(entry.compressed.streamObjectNumber, entry.compressed.indexInStream, objectNumber);
      this.cache.set(objectNumber, value);
      return value;
    }

    const parser = new ObjectParser(this.buf, entry.byteOffset);
    const indirect = parser.parseIndirectObject((refObjNum) => {
      const lengthValue = this.getObject(refObjNum);
      return typeof lengthValue === 'number' ? lengthValue : undefined;
    });
    const value =
      this.decryptor !== undefined && objectNumber !== this.decryptor.encryptObjectNumber
        ? decryptValue(indirect.value, indirect.objectNumber, indirect.generation, this.decryptor)
        : indirect.value;
    this.cache.set(objectNumber, value);
    return value;
  }

  /**
   * Resolves object `objectNumber` at `indexInStream` within `streamObjectNumber`'s
   * `/Type /ObjStm` compressed object stream (ISO 32000-1 §7.5.7). The stream
   * body is: an `/N`-pair header of `<objNum> <byteOffsetFromFirst>` tokens,
   * then the objects themselves back-to-back starting at `/First` — each one a
   * bare value (no `<n> <g> obj`/`endobj` wrapper; compressed objects always
   * have generation 0 and are never themselves streams, per spec).
   */
  private getCompressedObject(streamObjectNumber: number, indexInStream: number, expectedObjectNumber: number): PdfValue {
    let objects = this.objStmCache.get(streamObjectNumber);
    if (!objects) {
      const streamValue = this.getObject(streamObjectNumber);
      if (!isStream(streamValue)) {
        throw new PdfError(
          ErrorCode.PDF_MALFORMED,
          `Object ${streamObjectNumber} referenced as a compressed-object container is not a stream`,
        );
      }
      const nValue = streamValue.dictionary.entries.get('N');
      const firstValue = streamValue.dictionary.entries.get('First');
      const n = typeof nValue === 'number' ? nValue : 0;
      const first = typeof firstValue === 'number' ? firstValue : 0;
      const data = decodeStream(streamValue, this.meter);

      const header: Array<[number, number]> = [];
      const headerLexer = new Lexer(data, 0);
      // /N is attacker-controlled: a header cannot hold more pairs than the decoded body has bytes.
      for (let i = 0; i < Math.min(n, data.length); i += 1) {
        const objNumTok = headerLexer.next();
        if (objNumTok.kind === 'eof') break;
        const offsetTok = headerLexer.next();
        header.push([Number.parseInt(objNumTok.text, 10), Number.parseInt(offsetTok.text, 10)]);
      }

      const parsed = new Map<number, PdfValue>();
      header.forEach(([objNum, relOffset]) => {
        const valueParser = new ObjectParser(data, first + relOffset);
        parsed.set(objNum, valueParser.parseValue());
      });
      objects = parsed;
      this.objStmCache.set(streamObjectNumber, objects);
    }

    const value = objects.get(expectedObjectNumber);
    if (value === undefined) {
      throw new PdfError(
        ErrorCode.PDF_MALFORMED,
        `Object ${expectedObjectNumber} not found at index ${indexInStream} of compressed-object stream ${streamObjectNumber}`,
      );
    }
    return value;
  }

  /** Follows a `PdfReference` to its target, recursively (guarding against a reference cycle) — every other accessor in this class calls this before inspecting a value's shape. */
  resolve(value: PdfValue, depth = 0): PdfValue {
    if (depth > 64) {
      throw new PdfError(ErrorCode.PDF_MALFORMED, 'Reference chain too deep (possible cycle)');
    }
    if (isReference(value)) {
      return this.resolve(this.getObject(value.objectNumber), depth + 1);
    }
    return value;
  }

  private dictGet(dict: PdfDictionary, key: string): PdfValue | undefined {
    const raw = dict.entries.get(key);
    return raw === undefined ? undefined : this.resolve(raw);
  }

  get info(): PdfMetadata {
    const infoValue = this.dictGet(this.xref.trailer, 'Info');
    const info =
      infoValue !== undefined && isDictionary(infoValue)
        ? infoValue
        : { kind: 'dictionary' as const, entries: new Map<string, PdfValue>() };
    const str = (key: string): string | undefined => {
      const v = this.dictGet(info, key);
      return v !== undefined && isPdfString(v) ? decodePdfTextString(v.bytes) : undefined;
    };
    return {
      title: str('Title'),
      author: str('Author'),
      subject: str('Subject'),
      creator: str('Creator'),
      producer: str('Producer'),
      creationDate: str('CreationDate'),
      modificationDate: str('ModDate'),
    };
  }

  get pages(): readonly RawPdfPage[] {
    const root = this.dictGet(this.xref.trailer, 'Root');
    if (root === undefined || !isDictionary(root)) {
      throw new PdfError(ErrorCode.PDF_MALFORMED, '/Root did not resolve to a dictionary');
    }
    const pagesRoot = this.dictGet(root, 'Pages');
    if (pagesRoot === undefined || !isDictionary(pagesRoot)) {
      throw new PdfError(ErrorCode.PDF_MALFORMED, '/Root/Pages did not resolve to a dictionary');
    }

    const pages: RawPdfPage[] = [];
    let pageNumber = 0;
    const visitedObjectIds = new Set<PdfDictionary>();

    const walk = (
      node: PdfDictionary,
      nodeObjectNumber: number,
      depth: number,
      inheritedMediaBox: readonly [number, number, number, number],
      inheritedRotate: number,
      inheritedResources: PdfDictionary | undefined,
    ): void => {
      if (visitedObjectIds.has(node)) return; // guards against a malformed cyclic page tree
      visitedObjectIds.add(node);
      if (depth > this.limits.maxTreeDepth) {
        // A subtree this deep is hostile or corrupt; it is reported as one unaccounted page, never silently dropped.
        pageNumber += 1;
        pages.push(
          failedPage(
            pageNumber,
            inheritedMediaBox,
            inheritedRotate,
            new PdfResourceLimitError('maxTreeDepth', `page tree deeper than ${this.limits.maxTreeDepth}`),
          ),
        );
        return;
      }

      const mediaBoxValue = this.dictGet(node, 'MediaBox');
      const mediaBox =
        mediaBoxValue !== undefined && isArray(mediaBoxValue) && mediaBoxValue.items.length === 4
          ? (mediaBoxValue.items.map((n) => (typeof n === 'number' ? n : 0)) as [number, number, number, number])
          : inheritedMediaBox;

      const rotateValue = this.dictGet(node, 'Rotate');
      const rotate = typeof rotateValue === 'number' ? rotateValue : inheritedRotate;

      const resourcesValue = this.dictGet(node, 'Resources');
      const resources = resourcesValue !== undefined && isDictionary(resourcesValue) ? resourcesValue : inheritedResources;

      const typeValue = this.dictGet(node, 'Type');
      const isLeafPage = typeValue !== undefined && isName(typeValue) && typeValue.name === 'Page';

      if (isLeafPage) {
        pageNumber += 1;
        if (pageNumber > this.limits.maxPages) {
          pages.push(
            failedPage(pageNumber, mediaBox, rotate, new PdfResourceLimitError('maxPages', `more than ${this.limits.maxPages} pages`)),
          );
          return;
        }
        try {
          throwIfCancelled(this.cancellation);
          pages.push(this.buildPage(pageNumber, nodeObjectNumber, node, mediaBox, rotate, resources));
        } catch (cause) {
          pages.push(failedPage(pageNumber, mediaBox, rotate, cause));
        }
        return;
      }

      const kidsValue = this.dictGet(node, 'Kids');
      if (kidsValue !== undefined && isArray(kidsValue)) {
        for (const kidRef of kidsValue.items) {
          let kid: PdfValue;
          try {
            kid = this.resolve(kidRef);
          } catch (cause) {
            if (pageNumber > this.limits.maxPages) break; // already over the page cap: do not keep appending failures
            // An unresolvable page-tree entry is accounted for as one failed page rather than
            // vanishing: the document becomes `partial`, it is not silently shortened.
            pageNumber += 1;
            pages.push(failedPage(pageNumber, mediaBox, rotate, cause));
            continue;
          }
          if (isDictionary(kid)) walk(kid, this.finalObjectNumber(kidRef), depth + 1, mediaBox, rotate, resources);
        }
      }
    };

    walk(pagesRoot, this.finalObjectNumber(root.entries.get('Pages')), 0, DEFAULT_MEDIA_BOX, 0, undefined);
    return pages;
  }

  /** Object number of the object a (possibly chained) reference finally points at, or -1 for a direct object. O(chain), not O(objects in file). */
  private finalObjectNumber(value: PdfValue | undefined): number {
    let objectNumber = -1;
    let current: PdfValue | undefined = value;
    for (let hops = 0; current !== undefined && isReference(current) && hops < 64; hops += 1) {
      objectNumber = current.objectNumber;
      try {
        current = this.getObject(current.objectNumber);
      } catch {
        return objectNumber;
      }
    }
    return objectNumber;
  }

  private readonly pageDigester = new PageDigester((objectNumber) => this.getObject(objectNumber));

  private buildPage(
    pageNumber: number,
    objectNumber: number,
    node: PdfDictionary,
    mediaBox: readonly [number, number, number, number],
    rotate: number,
    resources: PdfDictionary | undefined,
  ): RawPdfPage {
    const contentsValue = this.dictGet(node, 'Contents');
    const streams: Uint8Array[] = [];
    if (contentsValue !== undefined) {
      if (isStream(contentsValue)) {
        streams.push(decodeStream(contentsValue, this.meter));
      } else if (isArray(contentsValue)) {
        for (const item of contentsValue.items) {
          const resolved = this.resolve(item);
          if (isStream(resolved)) streams.push(decodeStream(resolved, this.meter));
        }
      }
    }
    const contentBytes = concatWithNewlines(streams);
    const contentDigest = this.pageDigester.page({
      contentBytes,
      resources,
      annotations: node.entries.get('Annots'),
      mediaBox,
      rotate,
    });

    return {
      pageNumber,
      objectNumber,
      mediaBox,
      rotate,
      contentBytes,
      hasFullPageImageXObject: hasSuspiciouslyFullPageImage(this, resources, mediaBox),
      resources,
      hasImageXObject: hasAnyImage(this, resources),
      isContentEmpty: isWhitespaceOnly(contentBytes),
      ...(contentDigest !== undefined ? { contentDigest } : {}),
    };
  }
}

function failedPage(pageNumber: number, mediaBox: readonly [number, number, number, number], rotate: number, cause: unknown): RawPdfPage {
  const code =
    cause instanceof PdfResourceLimitError
      ? RESOURCE_LIMIT_CODE
      : cause instanceof PdfAbortedError
        ? ABORTED_CODE
        : cause instanceof PdfError
          ? String(cause.code)
          : 'PDF_PAGE_LOAD_FAILED';
  const message = cause instanceof Error ? cause.message : String(cause);
  return {
    pageNumber,
    objectNumber: -1,
    mediaBox,
    rotate,
    contentBytes: new Uint8Array(0),
    hasFullPageImageXObject: false,
    resources: undefined,
    hasImageXObject: false,
    isContentEmpty: false,
    loadFailure: { code, message },
  };
}

function isWhitespaceOnly(bytes: Uint8Array): boolean {
  for (const b of bytes) {
    // space, \t, \n, \r, \f, NUL are the PDF whitespace characters (ISO 32000-1 §7.2.2)
    if (b !== 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d && b !== 0x0c && b !== 0x00) return false;
  }
  return true;
}

function hasAnyImage(doc: PdfDocument, resources: PdfDictionary | undefined): boolean {
  if (!resources) return false;
  const xObjectsValue = resources.entries.get('XObject');
  if (xObjectsValue === undefined) return false;
  let xObjects: PdfValue;
  try {
    xObjects = doc.resolve(xObjectsValue);
  } catch {
    return true; // unreadable XObject table: assume pictorial content may exist (fail closed)
  }
  if (!isDictionary(xObjects)) return false;
  for (const value of xObjects.entries.values()) {
    let resolved: PdfValue;
    try {
      resolved = doc.resolve(value);
    } catch {
      return true;
    }
    if (!isStream(resolved)) continue;
    const subtype = resolved.dictionary.entries.get('Subtype');
    if (subtype !== undefined && isName(subtype) && subtype.name === 'Image') return true;
  }
  return false;
}

function concatWithNewlines(parts: readonly Uint8Array[]): Uint8Array {
  if (parts.length === 0) return new Uint8Array(0);
  const total = parts.reduce((sum, p) => sum + p.length + 1, -1);
  const out = new Uint8Array(Math.max(total, 0));
  let offset = 0;
  parts.forEach((part, i) => {
    out.set(part, offset);
    offset += part.length;
    if (i < parts.length - 1) {
      out[offset] = 0x0a;
      offset += 1;
    }
  });
  return out;
}

function hasSuspiciouslyFullPageImage(
  doc: PdfDocument,
  resources: PdfDictionary | undefined,
  mediaBox: readonly [number, number, number, number],
): boolean {
  if (!resources) return false;
  const xObjectsValue = resources.entries.get('XObject');
  if (xObjectsValue === undefined) return false;
  const xObjects = doc.resolve(xObjectsValue);
  if (!isDictionary(xObjects)) return false;

  const pageArea = Math.abs((mediaBox[2] - mediaBox[0]) * (mediaBox[3] - mediaBox[1]));
  for (const value of xObjects.entries.values()) {
    const resolved = doc.resolve(value);
    if (!isStream(resolved)) continue;
    const subtype = resolved.dictionary.entries.get('Subtype');
    if (!(subtype !== undefined && isName(subtype) && subtype.name === 'Image')) continue;
    const widthValue = doc.resolve(resolved.dictionary.entries.get('Width') ?? 0);
    const heightValue = doc.resolve(resolved.dictionary.entries.get('Height') ?? 0);
    const width = typeof widthValue === 'number' ? widthValue : 0;
    const height = typeof heightValue === 'number' ? heightValue : 0;
    // A rough heuristic: an embedded image with a pixel count in the same order of magnitude as the page's point-area at typical scan resolutions (~100+ DPI) is almost certainly a full-page scan, not a small figure/logo.
    if (width * height > pageArea * 0.5) return true;
  }
  return false;
}
