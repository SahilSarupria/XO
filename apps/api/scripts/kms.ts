/**
 * S11 — moving the instance key into the KMS, and rewrapping it after the KMS key is rotated.
 *
 *   XO_KMS=vault-transit XO_KMS_URL=… XO_KMS_TOKEN=… XO_KMS_KEY=xo-instance \
 *     node --import tsx scripts/kms.ts wrap        # reads XO_CREDENTIALS_KEY, prints XO_CREDENTIALS_KEY_WRAPPED
 *     node --import tsx scripts/kms.ts rewrap      # reads XO_CREDENTIALS_KEY_WRAPPED, prints it under the newest key version
 *     node --import tsx scripts/kms.ts check       # unwraps XO_CREDENTIALS_KEY_WRAPPED and prints the key's fingerprint only
 *
 * Nothing is written to disk. `wrap` is run once, where XO_CREDENTIALS_KEY is set; after it, remove XO_CREDENTIALS_KEY from the
 * instance's environment and set XO_KMS… and XO_CREDENTIALS_KEY_WRAPPED instead. The key itself is never printed.
 */
import { createHash } from 'node:crypto';
import { kmsConfig, rewrapInstanceKey, unwrapInstanceKey, wrapInstanceKey } from '../src/secrets/kms.js';

const cmd = process.argv[2];
const cfg = kmsConfig(process.env);
if (cfg === undefined) {
  process.stderr.write('set XO_KMS=vault-transit, XO_KMS_URL, XO_KMS_TOKEN and XO_KMS_KEY\n');
  process.exit(2);
}
const wrapped = (process.env['XO_CREDENTIALS_KEY_WRAPPED'] ?? '').trim();
const fingerprint = (k: Buffer) => createHash('sha256').update(k).digest('hex').slice(0, 16);
if (cmd === 'wrap') {
  const raw = Buffer.from((process.env['XO_CREDENTIALS_KEY'] ?? '').trim(), 'base64');
  if (raw.length !== 32) {
    process.stderr.write('XO_CREDENTIALS_KEY is the instance key, 32 bytes in base64\n');
    process.exit(2);
  }
  process.stdout.write(`XO_CREDENTIALS_KEY_WRAPPED=${await wrapInstanceKey(cfg, raw)}\n`);
} else if (cmd === 'rewrap') {
  process.stdout.write(`XO_CREDENTIALS_KEY_WRAPPED=${await rewrapInstanceKey(cfg, wrapped)}\n`);
} else if (cmd === 'check') {
  process.stdout.write(`the KMS unwraps the instance key; fingerprint ${fingerprint(await unwrapInstanceKey(cfg, wrapped))}\n`);
} else {
  process.stderr.write('usage: kms.ts wrap | rewrap | check\n');
  process.exit(2);
}
