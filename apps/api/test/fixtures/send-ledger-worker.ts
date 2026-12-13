// C7 test helper: one process reserving sends from a shared ledger; prints how many it was allowed.
import { FileSendLedger } from '../../src/email/send-ledger.js';

const [dir, key, n, cap] = process.argv.slice(2);
const ledger = new FileSendLedger(dir!, key!);
let ok = 0;
const slots: number[] = [];
for (let i = 0; i < Number(n); i++) {
  const r = await ledger.reserve(Date.now(), { dailyCap: Number(cap), pacingMs: 10 });
  if (r.ok) {
    ok++;
    slots.push(r.slotAt);
  }
}
process.stdout.write(JSON.stringify({ ok, slots }));
