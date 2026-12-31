/**
 * X13 (SPECIFICATION §1, §2.1 step 6, §8) — the `lora` component: adapter weights per base model, and the checks every one passes
 * before a package carrying it is packed, published or installed.
 *
 * The component is one file (`weights/lora/`), an **XO adapter container**:
 *
 * ```
 * 8 bytes   magic "XOLORA" 0x00 0x01
 * 4 bytes   header length N (u32, little-endian), at most 1 MiB
 * N bytes   header (UTF-8 JSON): { "format": "xo-lora/1", "adapters": [AdapterEntry, ...] }
 * ...       the adapter files, back to back, in the order the header lists them
 * ```
 *
 * Each adapter names the base model it was trained on (as a local model host names it, e.g. `llama3.2:3b`), that model's
 * architecture (`llama`, `qwen2`, …), its file format and its SHA-256. A host applies an adapter only to the model it names: weights
 * trained on one base model mean nothing on another.
 *
 * Only two file formats are accepted, both of which hold tensors and nothing that runs: **safetensors** and **GGUF** (a GGUF file
 * must say it is a LoRA adapter). A pickled or zipped PyTorch file (`.bin`, `.pt`) can run code when it is loaded and is refused,
 * with that reason. Every file is checked for structure (its header, every tensor's type, shape and byte range, no holes and no
 * overlaps), that its tensors are LoRA tensors, and (for floating-point tensors) that every value is finite.
 *
 * What these checks cannot see is what the weights were trained to do: a backdoor triggered by a phrase is ordinary numbers. That
 * is what a package's benchmark suite, run with and without the adapter, is for (KNOWN_LIMITATIONS [X13]).
 */
import { createHash } from 'node:crypto';

export const LORA_FORMAT = 'xo-lora/1';
const MAGIC = new Uint8Array([0x58, 0x4f, 0x4c, 0x4f, 0x52, 0x41, 0x00, 0x01]); // "XOLORA" 0x00 0x01
const MAX_HEADER = 1024 * 1024;
export const MAX_ADAPTERS = 8;
/** The most adapter bytes one package carries (the archive itself is capped at 512 MiB decompressed). */
export const MAX_ADAPTER_BYTES = 480 * 1024 * 1024;

export type AdapterFormat = 'safetensors' | 'gguf';

export interface AdapterEntry {
  /** Unique within the container: lower case letters, digits, `.`, `_`, `-`. */
  readonly id: string;
  /** The base model it was trained on, as a local model host names it: `llama3.2:3b`, `mistral:7b-instruct`. */
  readonly baseModel: string;
  /** The base model's architecture (`general.architecture` in GGUF terms): `llama`, `qwen2`, `mistral`, `gemma2`. */
  readonly architecture: string;
  readonly format: AdapterFormat;
  readonly offset: number;
  readonly length: number;
  /** Lower-case hex SHA-256 of the file. */
  readonly sha256: string;
  readonly rank?: number;
  readonly alpha?: number;
  readonly description?: string;
}

export interface AdapterFile extends AdapterEntry {
  readonly bytes: Uint8Array;
  /** What inspecting the file found. */
  readonly tensors: number;
  readonly parameters: number;
}

export type LoraContainer =
  { readonly ok: true; readonly adapters: readonly AdapterFile[] } | { readonly ok: false; readonly problems: readonly string[] };

const ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const BASE_MODEL = /^[a-z0-9][a-z0-9._/-]{0,127}(:[a-z0-9][a-z0-9._-]{0,63})?$/;
const ARCH = /^[a-z0-9_]{1,32}$/;

/** A base model's name as hosts compare it: lower case, with the default tag `latest` made explicit. */
export function normalizeModelName(name: string): string {
  const n = name.trim().toLowerCase();
  const lastSlash = n.lastIndexOf('/');
  return n.slice(lastSlash + 1).includes(':') ? n : `${n}:latest`;
}

const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

/** Builds the container for these adapter files (each inspected first; refuses what `inspectAdapter` refuses). */
export function encodeLoraContainer(
  adapters: readonly {
    readonly id: string;
    readonly baseModel: string;
    readonly architecture: string;
    readonly format: AdapterFormat;
    readonly bytes: Uint8Array;
    readonly rank?: number;
    readonly alpha?: number;
    readonly description?: string;
  }[],
): Uint8Array {
  let offset = 0;
  const entries: AdapterEntry[] = adapters.map((a) => {
    const e: AdapterEntry = {
      id: a.id,
      baseModel: a.baseModel.trim().toLowerCase(),
      architecture: a.architecture,
      format: a.format,
      offset,
      length: a.bytes.byteLength,
      sha256: sha256(a.bytes),
      ...(a.rank !== undefined ? { rank: a.rank } : {}),
      ...(a.alpha !== undefined ? { alpha: a.alpha } : {}),
      ...(a.description !== undefined && a.description.trim() !== '' ? { description: a.description.trim().slice(0, 300) } : {}),
    };
    offset += a.bytes.byteLength;
    return e;
  });
  const header = new TextEncoder().encode(JSON.stringify({ format: LORA_FORMAT, adapters: entries }));
  const out = new Uint8Array(MAGIC.length + 4 + header.byteLength + offset);
  out.set(MAGIC, 0);
  new DataView(out.buffer).setUint32(MAGIC.length, header.byteLength, true);
  out.set(header, MAGIC.length + 4);
  let at = MAGIC.length + 4 + header.byteLength;
  for (const a of adapters) {
    out.set(a.bytes, at);
    at += a.bytes.byteLength;
  }
  const check = decodeLoraContainer(out);
  if (!check.ok) throw new TypeError(`the adapters cannot be packaged: ${check.problems.join('; ')}`);
  return out;
}

/** Reads and checks a container: every entry, every file. Never throws. */
export function decodeLoraContainer(bytes: Uint8Array): LoraContainer {
  const problems: string[] = [];
  if (bytes.byteLength < MAGIC.length + 4 || !MAGIC.every((b, i) => bytes[i] === b))
    return { ok: false, problems: ['it is not an XO adapter container (its first bytes are not "XOLORA")'] };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = view.getUint32(MAGIC.length, true);
  if (n === 0 || n > MAX_HEADER || MAGIC.length + 4 + n > bytes.byteLength)
    return { ok: false, problems: ['its header length is out of range'] };
  let header: { format?: unknown; adapters?: unknown };
  try {
    header = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(MAGIC.length + 4, MAGIC.length + 4 + n)),
    ) as typeof header;
  } catch {
    return { ok: false, problems: ['its header is not UTF-8 JSON'] };
  }
  if (header?.format !== LORA_FORMAT) return { ok: false, problems: [`its header is not ${LORA_FORMAT}`] };
  if (!Array.isArray(header.adapters) || header.adapters.length === 0 || header.adapters.length > MAX_ADAPTERS)
    return { ok: false, problems: [`it holds 1 to ${MAX_ADAPTERS} adapters`] };
  const data = bytes.subarray(MAGIC.length + 4 + n);
  if (data.byteLength > MAX_ADAPTER_BYTES) return { ok: false, problems: [`its adapters are over ${MAX_ADAPTER_BYTES / 1024 / 1024} MiB`] };
  const out: AdapterFile[] = [];
  const ids = new Set<string>();
  let expect = 0;
  for (const [i, raw] of (header.adapters as unknown[]).entries()) {
    const a = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
    const at = `adapter ${i + 1}`;
    const id = typeof a['id'] === 'string' && ID.test(a['id']) ? a['id'] : undefined;
    if (id === undefined) {
      problems.push(`${at}: an id of lower case letters, digits, ".", "_" or "-"`);
      continue;
    }
    if (ids.has(id)) problems.push(`${id}: listed twice`);
    ids.add(id);
    const base = typeof a['baseModel'] === 'string' && BASE_MODEL.test(a['baseModel']) ? a['baseModel'] : undefined;
    if (base === undefined)
      problems.push(`${id}: the base model it was trained on, named as a local model host names it (e.g. llama3.2:3b)`);
    const arch = typeof a['architecture'] === 'string' && ARCH.test(a['architecture']) ? a['architecture'] : undefined;
    if (arch === undefined) problems.push(`${id}: the base model's architecture (e.g. llama, qwen2)`);
    const format = a['format'] === 'safetensors' || a['format'] === 'gguf' ? a['format'] : undefined;
    if (format === undefined) problems.push(`${id}: a format of safetensors or gguf`);
    const offset = a['offset'];
    const length = a['length'];
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || (length as number) <= 0 || offset !== expect) {
      problems.push(`${id}: its bytes do not follow the previous adapter's`);
      continue;
    }
    if ((offset as number) + (length as number) > data.byteLength) {
      problems.push(`${id}: its bytes run past the end of the container`);
      continue;
    }
    expect = (offset as number) + (length as number);
    const file = data.subarray(offset as number, expect);
    if (typeof a['sha256'] !== 'string' || a['sha256'] !== sha256(file)) {
      problems.push(`${id}: its bytes do not match its SHA-256`);
      continue;
    }
    const rank = a['rank'];
    const alpha = a['alpha'];
    if (rank !== undefined && !(Number.isInteger(rank) && (rank as number) >= 1 && (rank as number) <= 4096))
      problems.push(`${id}: a rank from 1 to 4096`);
    if (alpha !== undefined && !(typeof alpha === 'number' && Number.isFinite(alpha) && alpha > 0))
      problems.push(`${id}: a positive alpha`);
    if (base === undefined || arch === undefined || format === undefined) continue;
    const seen = inspectAdapter(file, format, arch);
    if (!seen.ok) {
      problems.push(...seen.problems.map((p) => `${id}: ${p}`));
      continue;
    }
    const description = typeof a['description'] === 'string' ? a['description'].slice(0, 300) : undefined;
    out.push({
      id,
      baseModel: base,
      architecture: arch,
      format,
      offset: offset as number,
      length: length as number,
      sha256: a['sha256'],
      ...(rank !== undefined ? { rank: rank as number } : {}),
      ...(alpha !== undefined ? { alpha: alpha as number } : {}),
      ...(description !== undefined ? { description } : {}),
      bytes: file,
      tensors: seen.tensors,
      parameters: seen.parameters,
    });
  }
  if (problems.length === 0 && expect !== data.byteLength) problems.push('it holds bytes no adapter accounts for');
  return problems.length === 0 ? { ok: true, adapters: out } : { ok: false, problems };
}

export type AdapterInspection =
  | { readonly ok: true; readonly tensors: number; readonly parameters: number; readonly architecture?: string }
  | { readonly ok: false; readonly problems: readonly string[] };

/** The format a file's first bytes say it is, or why it is refused. */
export function sniffAdapterFormat(bytes: Uint8Array): { readonly format: AdapterFormat } | { readonly refused: string } {
  if (bytes.byteLength >= 4 && bytes[0] === 0x47 && bytes[1] === 0x47 && bytes[2] === 0x55 && bytes[3] === 0x46) return { format: 'gguf' };
  if (bytes.byteLength >= 2 && bytes[0] === 0x80 && bytes[1]! >= 2 && bytes[1]! <= 5)
    return { refused: 'it is a pickled PyTorch file, which can run code when it is loaded; convert it to safetensors' };
  if (bytes.byteLength >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04)
    return { refused: 'it is a zipped PyTorch file (.pt), which can run code when it is loaded; convert it to safetensors' };
  if (bytes.byteLength >= 9 && bytes[8] === 0x7b) return { format: 'safetensors' };
  return { refused: 'it is neither a safetensors nor a GGUF file' };
}

/** Checks one adapter file of the stated format (and, for GGUF, that it is a LoRA adapter for `architecture`). */
export function inspectAdapter(bytes: Uint8Array, format: AdapterFormat, architecture?: string): AdapterInspection {
  const sniffed = sniffAdapterFormat(bytes);
  if ('refused' in sniffed) return { ok: false, problems: [sniffed.refused] };
  if (sniffed.format !== format) return { ok: false, problems: [`it is said to be ${format} but is ${sniffed.format}`] };
  return format === 'safetensors' ? inspectSafetensors(bytes) : inspectGguf(bytes, architecture);
}

const DTYPE_SIZE: Readonly<Record<string, number>> = {
  BOOL: 1,
  U8: 1,
  I8: 1,
  F8_E5M2: 1,
  F8_E4M3: 1,
  I16: 2,
  U16: 2,
  F16: 2,
  BF16: 2,
  I32: 4,
  U32: 4,
  F32: 4,
  F64: 8,
  I64: 8,
  U64: 8,
};
const LORA_TENSOR = /lora/i;
const A_SIDE = /lora_?(a|down)\b|lora\.down|lora_a\./i;
const B_SIDE = /lora_?(b|up)\b|lora\.up|lora_b\./i;

/** safetensors: an 8-byte header length, a JSON header naming every tensor's type, shape and byte range, then the bytes. */
export function inspectSafetensors(bytes: Uint8Array): AdapterInspection {
  if (bytes.byteLength < 10) return { ok: false, problems: ['it is too short to be a safetensors file'] };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = view.getBigUint64(0, true);
  if (n < 2n || n > 100n * 1024n * 1024n || n > BigInt(bytes.byteLength - 8))
    return { ok: false, problems: ['its header length is out of range'] };
  let header: Record<string, unknown>;
  try {
    header = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(8, 8 + Number(n)))) as Record<string, unknown>;
  } catch {
    return { ok: false, problems: ['its header is not UTF-8 JSON'] };
  }
  if (typeof header !== 'object' || header === null || Array.isArray(header))
    return { ok: false, problems: ['its header is not an object'] };
  const data = bytes.subarray(8 + Number(n));
  const problems: string[] = [];
  const ranges: { start: number; end: number; name: string }[] = [];
  let parameters = 0;
  let aSide = 0;
  let bSide = 0;
  for (const [name, v] of Object.entries(header)) {
    if (name === '__metadata__') {
      if (typeof v !== 'object' || v === null || Object.values(v).some((x) => typeof x !== 'string'))
        problems.push('its metadata is not a map of strings');
      continue;
    }
    const t = (typeof v === 'object' && v !== null ? v : {}) as { dtype?: unknown; shape?: unknown; data_offsets?: unknown };
    const size = typeof t.dtype === 'string' ? DTYPE_SIZE[t.dtype] : undefined;
    if (size === undefined) {
      problems.push(`tensor ${name}: an unknown type ${String(t.dtype)}`);
      continue;
    }
    if (!Array.isArray(t.shape) || t.shape.length > 8 || !t.shape.every((d) => Number.isSafeInteger(d) && (d as number) >= 0)) {
      problems.push(`tensor ${name}: its shape is not a list of sizes`);
      continue;
    }
    const count = (t.shape as number[]).reduce((p, d) => p * d, 1);
    const off = t.data_offsets;
    if (
      !Array.isArray(off) ||
      off.length !== 2 ||
      !off.every((x) => Number.isSafeInteger(x) && (x as number) >= 0) ||
      (off[1] as number) < (off[0] as number)
    ) {
      problems.push(`tensor ${name}: its byte range is not two offsets`);
      continue;
    }
    const [start, end] = off as [number, number];
    if (end > data.byteLength) {
      problems.push(`tensor ${name}: its bytes run past the end of the file`);
      continue;
    }
    if (end - start !== count * size) {
      problems.push(`tensor ${name}: its byte range does not fit its type and shape`);
      continue;
    }
    if (!LORA_TENSOR.test(name)) problems.push(`tensor ${name}: not a LoRA tensor (the names of an adapter's tensors say lora)`);
    if (A_SIDE.test(name)) aSide++;
    if (B_SIDE.test(name)) bSide++;
    parameters += count;
    ranges.push({ start, end, name });
    if (t.dtype === 'F32' || t.dtype === 'F16' || t.dtype === 'BF16') {
      const bad = firstNonFinite(data.subarray(start, end), t.dtype);
      if (bad !== undefined) problems.push(`tensor ${name}: value ${bad} is not a finite number`);
    }
  }
  if (ranges.length === 0) problems.push('it holds no tensors');
  if (ranges.length > 0 && (aSide === 0 || bSide === 0))
    problems.push('it does not hold both halves of a LoRA pair (A and B, or down and up)');
  ranges.sort((a, b) => a.start - b.start);
  let at = 0;
  for (const r of ranges) {
    if (r.start < at) {
      problems.push(`tensor ${r.name}: its bytes overlap another tensor's`);
      break;
    }
    if (r.start > at) {
      problems.push('it holds bytes no tensor accounts for');
      break;
    }
    at = r.end;
  }
  if (problems.length === 0 && at !== data.byteLength) problems.push('it holds bytes no tensor accounts for');
  return problems.length === 0 ? { ok: true, tensors: ranges.length, parameters } : { ok: false, problems: problems.slice(0, 20) };
}

function firstNonFinite(b: Uint8Array, dtype: 'F32' | 'F16' | 'BF16'): number | undefined {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (dtype === 'F32') {
    for (let i = 0; i + 4 <= b.byteLength; i += 4) if (!Number.isFinite(v.getFloat32(i, true))) return i / 4;
    return undefined;
  }
  // F16: exponent bits 14..10 all ones; BF16: exponent bits 14..7 all ones
  const mask = dtype === 'F16' ? 0x7c00 : 0x7f80;
  for (let i = 0; i + 2 <= b.byteLength; i += 2) if ((v.getUint16(i, true) & mask) === mask) return i / 2;
  return undefined;
}

/**
 * GGUF: a magic, a version, the number of tensors and of metadata entries, the entries, then each tensor's name, shape, type and
 * offset. An adapter says `general.type` = `adapter` and `adapter.type` = `lora`; its `general.architecture` must be the one stated.
 */
export function inspectGguf(bytes: Uint8Array, architecture?: string): AdapterInspection {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 4;
  const need = (k: number) => {
    if (at + k > bytes.byteLength) throw new RangeError('it ends inside its header');
  };
  const u32 = () => {
    need(4);
    const x = view.getUint32(at, true);
    at += 4;
    return x;
  };
  const u64 = () => {
    need(8);
    const x = view.getBigUint64(at, true);
    at += 8;
    if (x > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('a count in its header is out of range');
    return Number(x);
  };
  const str = () => {
    const len = u64();
    if (len > 65536) throw new RangeError('a string in its header is too long');
    need(len);
    const s = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(at, at + len));
    at += len;
    return s;
  };
  const SCALAR: Readonly<Record<number, number>> = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 };
  const value = (type: number, depth: number): unknown => {
    if (type === 8) return str();
    if (type === 9) {
      if (depth > 2) throw new RangeError('its header nests arrays too deeply');
      const inner = u32();
      const count = u64();
      if (count > 1_000_000) throw new RangeError('an array in its header is too long');
      if (inner !== 8 && inner !== 9) {
        const size = SCALAR[inner];
        if (size === undefined) throw new RangeError(`an unknown value type ${inner}`);
        need(size * count);
        at += size * count;
        return undefined;
      }
      for (let i = 0; i < count; i++) value(inner, depth + 1);
      return undefined;
    }
    const size = SCALAR[type];
    if (size === undefined) throw new RangeError(`an unknown value type ${type}`);
    need(size);
    at += size;
    return undefined;
  };
  try {
    if (bytes.byteLength < 24 || bytes[0] !== 0x47 || bytes[1] !== 0x47 || bytes[2] !== 0x55 || bytes[3] !== 0x46)
      return { ok: false, problems: ['it is not a GGUF file'] };
    const version = u32();
    if (version !== 2 && version !== 3) return { ok: false, problems: [`GGUF version ${version} is not one this server reads (2 or 3)`] };
    const tensorCount = u64();
    const kvCount = u64();
    if (tensorCount === 0 || tensorCount > 100_000 || kvCount > 65_536)
      return { ok: false, problems: ['its tensor or metadata count is out of range'] };
    const strings = new Map<string, string>();
    for (let i = 0; i < kvCount; i++) {
      const key = str();
      const type = u32();
      if (type === 8) strings.set(key, str());
      else value(type, 0);
    }
    const problems: string[] = [];
    if (strings.get('general.type') !== 'adapter') problems.push('it does not say it is an adapter (general.type)');
    if (strings.get('adapter.type') !== 'lora') problems.push('it does not say it is a LoRA adapter (adapter.type)');
    const arch = strings.get('general.architecture');
    if (arch === undefined) problems.push('it does not name its architecture (general.architecture)');
    else if (architecture !== undefined && arch !== architecture) problems.push(`it is for the ${arch} architecture, not ${architecture}`);
    let parameters = 0;
    for (let i = 0; i < tensorCount; i++) {
      const name = str();
      const dims = u32();
      if (dims === 0 || dims > 4) throw new RangeError(`tensor ${name} has ${dims} dimensions`);
      let count = 1;
      for (let d = 0; d < dims; d++) count *= u64();
      u32(); // its type
      u64(); // its offset in the data section
      if (!LORA_TENSOR.test(name)) problems.push(`tensor ${name}: not a LoRA tensor`);
      parameters += count;
    }
    return problems.length === 0
      ? { ok: true, tensors: tensorCount, parameters, ...(arch !== undefined ? { architecture: arch } : {}) }
      : { ok: false, problems: problems.slice(0, 20) };
  } catch (e) {
    return { ok: false, problems: [e instanceof RangeError ? e.message : 'its header cannot be read'] };
  }
}

/** The adapter for a base model, or why none fits. */
export function adapterFor(adapters: readonly AdapterFile[], model: string): { readonly adapter: AdapterFile } | { readonly why: string } {
  const want = normalizeModelName(model);
  const hit = adapters.find((a) => normalizeModelName(a.baseModel) === want);
  if (hit !== undefined) return { adapter: hit };
  return {
    why: `its weight adapters are for ${adapters.map((a) => a.baseModel).join(', ')}; this host runs ${model}, and weights trained on one base model are not applied to another`,
  };
}
