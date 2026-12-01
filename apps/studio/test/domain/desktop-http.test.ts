import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { describeProblem } from '../../src/domain/review';
import { XoClient } from '../../src/platform/client';

const studio = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

// The desktop app sends every request through the Tauri HTTP plugin. Its JavaScript half (npm) and Rust half (cargo) must be the
// same release: 2.9.0 changed how `fetch` hands the request to Rust (raw body + a `client-config` header instead of a JSON
// argument), so a 2.9 JS package talking to a 2.8 crate fails every request before it leaves the app — which Studio can only
// report as "Cannot reach XO". npm and cargo resolve independently, so both are pinned exactly and checked here.
describe('desktop HTTP plugin', () => {
  it('pins the JS package and the Rust crate to the same exact version', () => {
    const pkg = JSON.parse(readFileSync(join(studio, 'package.json'), 'utf8')) as { dependencies: Record<string, string> };
    const js = pkg.dependencies['@tauri-apps/plugin-http'];
    expect(js).toMatch(/^\d+\.\d+\.\d+$/);

    const cargoToml = readFileSync(join(studio, 'src-tauri', 'Cargo.toml'), 'utf8');
    expect(cargoToml).toMatch(new RegExp(`^tauri-plugin-http = "=${js!.replace(/\./g, '\\.')}"`, 'm'));

    const lock = readFileSync(join(studio, 'src-tauri', 'Cargo.lock'), 'utf8');
    const locked = /name = "tauri-plugin-http"\nversion = "([^"]+)"/.exec(lock)?.[1];
    expect(locked).toBe(js);
  });
});

describe('a request that gets no response', () => {
  it('keeps the transport error so the card says why', async () => {
    const client = new XoClient({
      apiKey: 'k',
      baseUrl: 'http://127.0.0.1:4000',
      fetch: () => Promise.reject(new Error('url not allowed on the configured scope')),
    });
    const warn = console.warn;
    console.warn = () => undefined;
    const r = await client.listWorkspaces();
    console.warn = warn;
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.problem.kind).toBe('network');
    expect(r.problem.reason).toBe('url not allowed on the configured scope');
    const view = describeProblem(r.problem);
    expect(view.title).toBe('Cannot reach XO');
    expect(view.body).toContain('url not allowed on the configured scope');
  });

  it('reads as before when the transport gives no detail', () => {
    expect(describeProblem({ kind: 'network', message: 'Could not reach the XO service.' }).body).toBe(
      'Studio could not connect to the XO service.',
    );
  });
});
