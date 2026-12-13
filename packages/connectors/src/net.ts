import { isIP } from 'node:net';

/** True for loopback, private, link-local, CGNAT, unspecified, multicast and unique-local addresses (v4, v6 and v4-mapped v6). */
export function isPrivateAddress(addr: string): boolean {
  const a = addr.toLowerCase();
  const kind = isIP(a);
  if (kind === 0) return true; // not an IP literal: refuse rather than guess
  if (kind === 6) {
    const mapped = a.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped !== null) return isPrivateAddress(mapped[1] as string);
    const hex = a.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hex !== null) {
      const hi = parseInt(hex[1] as string, 16);
      const lo = parseInt(hex[2] as string, 16);
      return isPrivateAddress(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
    }
    // NAT64 (64:ff9b::/96), 6to4 (2002::/16), Teredo (2001::/32) and the documentation range can embed or alias private IPv4 space: refuse them outright
    if (/^(64:ff9b:|2002:|2001:0{0,3}:|2001:db8)/.test(a)) return true;
    return a === '::' || a === '::1' || a.startsWith('fc') || a.startsWith('fd') || /^fe[89ab]/.test(a) || a.startsWith('ff');
  }
  const p = a.split('.').map(Number) as [number, number, number, number];
  return (
    p[0] === 0 ||
    p[0] === 10 ||
    p[0] === 127 ||
    p[0] >= 224 ||
    (p[0] === 100 && p[1] >= 64 && p[1] <= 127) ||
    (p[0] === 169 && p[1] === 254) ||
    (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
    (p[0] === 192 && p[1] === 168) ||
    (p[0] === 192 && p[1] === 0 && p[2] === 0)
  );
}

/** One resolver answer. */
export interface Resolved {
  readonly address: string;
  readonly family: 4 | 6;
}

export type Resolver = (host: string) => Promise<readonly Resolved[]>;

const systemResolver: Resolver = async (host) => {
  const { lookup } = await import('node:dns/promises');
  return (await lookup(host, { all: true, verbatim: true })).map((r) => ({ address: r.address, family: r.family === 6 ? 6 : 4 }));
};

/**
 * C8: the address check and the connection use the SAME DNS answer, so a name that answers "public" to the check and "private"
 * to the connect (DNS rebinding) cannot reach a private address. Pass the result as the `lookup` option of `net.connect`,
 * `tls.connect`, `http.request` or `https.request`: Node calls it exactly once, at connect time, and connects only to what it
 * returns. Every returned address must be public (a name with one public and one private record is refused), unless
 * `allowPrivate` is set by the operator (local test servers, a private deployment).
 *
 * Node skips `lookup` for an IP literal, so callers must also run {@link assertConnectable} on the host first.
 */
export function pinnedLookup(
  opts: { readonly allowPrivate?: boolean; readonly resolve?: Resolver } = {},
): (
  hostname: string,
  options: { readonly all?: boolean; readonly family?: number } | number | undefined,
  callback: (...args: unknown[]) => void,
) => void {
  const resolve = opts.resolve ?? systemResolver;
  return (hostname, options, callback) => {
    const wantAll = typeof options === 'object' && options !== null && options.all === true;
    resolve(hostname).then(
      (addrs) => {
        if (addrs.length === 0) {
          const e = Object.assign(new Error(`host ${hostname} does not resolve`), { code: 'ENOTFOUND' });
          callback(e);
          return;
        }
        if (opts.allowPrivate !== true && addrs.some((a) => isPrivateAddress(a.address))) {
          const e = Object.assign(new Error(`host ${hostname} resolves to a private or unusable address`), { code: 'EXO_PRIVATE_ADDRESS' });
          callback(e);
          return;
        }
        if (wantAll)
          callback(
            null,
            addrs.map((a) => ({ address: a.address, family: a.family })),
          );
        else callback(null, addrs[0]!.address, addrs[0]!.family);
      },
      (err: unknown) => callback(err instanceof Error ? err : new Error(String(err))),
    );
  };
}

/** Refuses an IP-literal host that is private (Node does not call `lookup` for literals). Host names are checked by {@link pinnedLookup}. */
export function assertConnectable(host: string, allowPrivate: boolean | undefined): void {
  const bare = host.replace(/^\[|\]$/g, '');
  if (allowPrivate === true) return;
  if (bare.toLowerCase() === 'localhost' || (isIP(bare) !== 0 && isPrivateAddress(bare)))
    throw Object.assign(new Error(`host ${host} is a private or unusable address`), { code: 'EXO_PRIVATE_ADDRESS' });
}
