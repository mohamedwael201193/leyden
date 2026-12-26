// Checks every claim in docs/evidence.json against the public networks. It never asks our provider, signs nothing and
// spends nothing. The site does the same in your browser, with the same code: https://leyden-pay.vercel.app/app/proof
//   pnpm verify
import { readFileSync } from "node:fs";
import { checkEvidence } from "../../web/src/lib/evidence.ts";

const evidence: unknown = JSON.parse(readFileSync(new URL("../../../docs/evidence.json", import.meta.url), "utf8"));
const WORD = { ok: "ok   ", wrong: "WRONG", skip: "skip " } as const;
const count = { ok: 0, wrong: 0, skip: 0 };
const missing: string[] = [];

for await (const part of checkEvidence(evidence, (url) => fetch(url, { signal: AbortSignal.timeout(20_000) }))) {
  console.log(`\n${part.title}`);
  for (const line of part.lines) {
    count[line.state]++;
    if (line.state === "skip") missing.push(line.text);
    console.log(`  ${WORD[line.state]} ${line.text}`);
  }
}
console.log(`\n${String(count.ok)} checks passed, ${String(count.wrong)} failed, ${String(count.skip)} not checked`);
for (const text of missing) console.log(`  not checked: ${text}`);
process.exitCode = count.wrong > 0 ? 1 : 0;
