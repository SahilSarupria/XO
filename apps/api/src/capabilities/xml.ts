/**
 * C13 — an XML answer read as JSON, so an operation's outputs are pointers into it as for any JSON answer (Tally, SOAP-era APIs).
 *
 * Deliberately small and safe: a document type declaration or an entity of its own is refused (no external entities, no entity
 * expansion attacks), only the five predefined entities and numeric references are decoded, depth and size are bounded.
 * An element becomes an object of its children (a child that repeats becomes a list), its attributes as `@name`, and its text as
 * a string when it has no children or attributes, otherwise as `#text`. Namespace prefixes are dropped (`soap:Body` is `Body`).
 */
const MAX_DEPTH = 64;
const MAX_CHARS = 1_048_576;

export class XmlError extends Error {}

const ENTITY: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decode(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-zA-Z]{2,6});/g, (m, e: string) => {
    if (e.startsWith('#x')) return String.fromCodePoint(Number.parseInt(e.slice(2), 16));
    if (e.startsWith('#')) return String.fromCodePoint(Number.parseInt(e.slice(1), 10));
    const v = ENTITY[e];
    if (v === undefined) throw new XmlError(`the entity ${m} is not one XO reads`);
    return v;
  });
}

const local = (name: string): string => name.slice(name.indexOf(':') + 1);

type Node = { [k: string]: unknown };

export function xmlToJson(text: string): unknown {
  if (text.length > MAX_CHARS) throw new XmlError('the XML answer is too large');
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new XmlError('an XML answer with a document type declaration is refused');
  let i = 0;
  const s = text.replace(/^﻿/, '');
  const skip = (): void => {
    for (;;) {
      while (i < s.length && /\s/.test(s[i]!)) i++;
      if (s.startsWith('<?', i)) {
        const e = s.indexOf('?>', i);
        if (e < 0) throw new XmlError('an unclosed processing instruction');
        i = e + 2;
      } else if (s.startsWith('<!--', i)) {
        const e = s.indexOf('-->', i);
        if (e < 0) throw new XmlError('an unclosed comment');
        i = e + 3;
      } else return;
    }
  };
  const element = (depth: number): { name: string; value: unknown } => {
    if (depth > MAX_DEPTH) throw new XmlError('the XML answer nests too deep');
    if (s[i] !== '<') throw new XmlError('an element was expected');
    const m = /^<([A-Za-z_][\w.:-]*)/.exec(s.slice(i, i + 300));
    if (m === null) throw new XmlError('an element name was expected');
    const name = local(m[1]!);
    i += m[0].length;
    const node: Node = {};
    // attributes
    for (;;) {
      while (/\s/.test(s[i] ?? '')) i++;
      if (s.startsWith('/>', i)) {
        i += 2;
        return { name, value: Object.keys(node).length === 0 ? '' : node };
      }
      if (s[i] === '>') {
        i++;
        break;
      }
      const a = /^([A-Za-z_][\w.:-]*)\s*=\s*("([^"]*)"|'([^']*)')/.exec(s.slice(i, i + 5000));
      if (a === null) throw new XmlError(`a malformed attribute in <${name}>`);
      const an = a[1]!;
      if (!an.startsWith('xmlns')) node[`@${local(an)}`] = decode(a[3] ?? a[4] ?? '');
      i += a[0].length;
    }
    let textParts = '';
    let children = 0;
    for (;;) {
      if (i >= s.length) throw new XmlError(`<${name}> is not closed`);
      if (s.startsWith('</', i)) {
        const e = s.indexOf('>', i);
        if (local(s.slice(i + 2, e).trim()) !== name) throw new XmlError(`</${s.slice(i + 2, e).trim()}> does not close <${name}>`);
        i = e + 1;
        break;
      }
      if (s.startsWith('<![CDATA[', i)) {
        const e = s.indexOf(']]>', i);
        if (e < 0) throw new XmlError('an unclosed CDATA section');
        textParts += s.slice(i + 9, e);
        i = e + 3;
        continue;
      }
      if (s.startsWith('<!--', i) || s.startsWith('<?', i)) {
        skip();
        continue;
      }
      if (s[i] === '<') {
        const c = element(depth + 1);
        children++;
        const prev = node[c.name];
        node[c.name] = prev === undefined ? c.value : Array.isArray(prev) ? [...prev, c.value] : [prev, c.value];
        continue;
      }
      const e = s.indexOf('<', i);
      textParts += decode(s.slice(i, e < 0 ? s.length : e));
      i = e < 0 ? s.length : e;
    }
    const t = textParts.trim();
    if (children === 0 && Object.keys(node).length === 0) return { name, value: t };
    if (t !== '') node['#text'] = t;
    return { name, value: node };
  };
  skip();
  const root = element(0);
  skip();
  if (i < s.length) throw new XmlError('text after the root element');
  return { [root.name]: root.value };
}
