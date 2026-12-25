#!/usr/bin/env node
/**
 * X14 — the starter XOs, for the people who check and sign them. Reads `apps/api/starter-xos/`, the folders the server ships.
 *
 * Usage:
 *   node --import tsx scripts/starter-xos.ts list
 *   node --import tsx scripts/starter-xos.ts check
 *   node --import tsx scripts/starter-xos.ts build   <collection/name> --out <file.xo>
 *   node --import tsx scripts/starter-xos.ts sign    <collection/name> --did <signerDid> --role <creator|reviewer> --key <private.pem> --pub <public.pem>
 *
 * `check` runs every benchmark case through its decision and says which give a different answer from the one expected: run it
 * after correcting a starter's knowledge or decisions. `sign` signs the starter as it is built now and adds the signature to the
 * folder's `signatures.json`; any later change to its files changes the package and the signature no longer verifies, so sign
 * last. Register the same public key in the workspace (Settings → Trust and signing) so the workspace can verify it. The private
 * key is read from the file you name and is never written anywhere.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { evaluateTree } from '@xo/capability-layer';
import { PackageSigner, PackageVerifier } from '@xo/package-sdk';
import { STARTERS_DIR, readStarter, starterArchive, starterBundle, starterById, starterCatalogue } from '../src/library/starters.js';

function flagsOf(args: readonly string[]): Record<string, string> {
  const flags: Record<string, string> = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (!a.startsWith('--')) throw new Error(`unexpected argument "${a}"`);
    const v = args[i + 1];
    if (v === undefined) throw new Error(`flag ${a} needs a value`);
    flags[a.slice(2)] = v;
    i++;
  }
  return flags;
}

function need(id: string | undefined) {
  if (id === undefined) throw new Error('name a starter as <collection/name> (see "list")');
  const s = starterById(id);
  if (s === undefined) throw new Error(`no starter "${id}"`);
  return s;
}

async function main(): Promise<void> {
  const [command, id, ...rest] = process.argv.slice(2);
  if (command === 'list') {
    const cat = starterCatalogue();
    for (const c of cat.collections)
      for (const s of c.starters)
        console.log(
          `${s.id}  ${s.version}  ${s.review.signedOff ? 'signed off' : s.review.status}  ${starterBundle(s).manifest.merkleRoot}`,
        );
    for (const p of cat.problems) console.log(`${p.id}  cannot be read: ${p.why}`);
    return;
  }
  if (command === 'check') {
    const cat = starterCatalogue();
    let wrong = cat.problems.length;
    for (const p of cat.problems) console.log(`${p.id}: cannot be read: ${p.why}`);
    for (const c of cat.collections)
      for (const s of c.starters)
        for (const k of s.benchmark) {
          const r = evaluateTree(s.decision, k.input);
          const got = r.ok ? String(r.output['outcome']) : r.error === 'missing_facts' ? 'not decided' : `error: ${JSON.stringify(r)}`;
          if (got !== k.expected) {
            wrong++;
            console.log(`${s.id} ${k.id}: expected "${k.expected}", got "${got}"`);
          }
        }
    console.log(wrong === 0 ? 'every case gives the expected answer' : `${wrong} problem(s)`);
    process.exitCode = wrong === 0 ? 0 : 1;
    return;
  }
  if (command === 'build') {
    const s = need(id);
    const out = flagsOf(rest)['out'];
    if (out === undefined) throw new Error('--out <file.xo> is required');
    writeFileSync(out, await starterArchive(s));
    console.log(`${out}: ${s.name}@${s.version} (${starterBundle(s).manifest.merkleRoot})`);
    return;
  }
  if (command === 'sign') {
    const s = need(id);
    const f = flagsOf(rest);
    const role = f['role'];
    if (f['did'] === undefined || !f['did'].startsWith('did:')) throw new Error('--did <signerDid> is required');
    if (role !== 'creator' && role !== 'reviewer') throw new Error('--role must be creator or reviewer');
    if (f['key'] === undefined || f['pub'] === undefined) throw new Error('--key <private.pem> and --pub <public.pem> are required');
    const dir = join(STARTERS_DIR, s.collection, s.name);
    // sign the starter as built WITHOUT its existing signatures: signatures cover the manifest, not each other
    const fresh = readStarter(s.collection, dir, s.name);
    const manifest = starterBundle({ ...fresh, signatures: [] }).manifest;
    const entry = new PackageSigner().sign(manifest, f['did'], role, readFileSync(f['key'], 'utf8'), readFileSync(f['pub'], 'utf8'));
    if (!new PackageVerifier().verifyOne(manifest, entry)) throw new Error('the signature does not verify with that public key');
    const file = join(dir, 'signatures.json');
    const existing = existsSync(file)
      ? (JSON.parse(readFileSync(file, 'utf8')) as { signatures: { signerDid: string; role: string; signature: string }[] }).signatures
      : [];
    const kept = existing.filter((e) => !(e.signerDid === entry.signerDid && e.role === entry.role));
    writeFileSync(
      file,
      `${JSON.stringify({ signatures: [...kept, { signerDid: entry.signerDid, role: entry.role, signature: entry.signature }] }, null, 2)}\n`,
    );
    console.log(`${s.id}: signed as ${role} by ${entry.signerDid}; restart the server to offer the signed starter`);
    return;
  }
  throw new Error('commands: list, check, build <collection/name> --out <file>, sign <collection/name> --did --role --key --pub');
}

main().catch((e: unknown) => {
  console.error((e as Error).message);
  process.exitCode = 1;
});
