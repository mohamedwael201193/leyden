import { Account, Keypair, Networks } from "@stellar/stellar-sdk";
import { expect, test } from "vitest";
import { Jar, LedgerError } from "../src/index.ts";
import type { Quote } from "../src/index.ts";
import { writeInvoice } from "../../../apps/provider/test/invoice.ts";

const contract = "CC72MEWFYJXWQIO6KEWVJXTQTYXHLL3BK4HCUQBLD5SQHOY2JHBHLSOV";
const token = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const payer = Keypair.random().publicKey();
const NOW = 1_798_000_000;

/** A jar whose network answers every try with the next of these errors. */
function jarThatSays(...errors: string[]): { jar: Jar; tries: () => number } {
  const jar = new Jar({ rpcUrl: "https://nowhere.example", networkPassphrase: Networks.TESTNET, contract, token });
  let tries = 0;
  Object.assign(jar.server, {
    getLatestLedger: () => Promise.resolve({ sequence: 1, closeTime: String(NOW) }),
    getAccount: (id: string) => Promise.resolve(new Account(id, "1")),
    simulateTransaction: () => Promise.resolve({ error: errors[Math.min(tries++, errors.length - 1)], events: [], latestLedger: 1 }),
  });
  return { jar, tries: () => tries };
}
/** A bill that the shop made so many seconds ago. */
const bill = (age = 5): string => writeInvoice({ createdAt: NOW - age });
const contractError = (n: number): string => `HostError: Error(Contract, #${n})`;
const quote = { contract, token, provider: Keypair.random().publicKey(), hash: "ab".repeat(32), stroops: "15000000", expiresAt: NOW + 60, acceptSeconds: 120, refundSeconds: 172_800 } as Quote;
const code = (e: unknown): string => (e instanceof LedgerError ? e.code : String(e));

test("without a price on the ledger nothing is built, unless the person has been told", async () => {
  const careful = jarThatSays(contractError(27));
  expect(await careful.jar.buildLock(payer, quote, bill()).catch(code)).toBe("no_price");
  expect(careful.tries()).toBe(1);
  // Told, it tries again without the limit. Here the ledger then has another reason to refuse.
  const told = jarThatSays(contractError(27), contractError(20));
  expect(await told.jar.buildLock(payer, quote, bill(), undefined, { withoutPrice: true }).catch(code)).not.toBe("no_price");
  expect(told.tries()).toBe(2);
  // An oracle that never comes to an end is no price either.
  expect(await jarThatSays("HostError: Error(Budget, ExceededLimit)").jar.buildLock(payer, quote, bill()).catch(code)).toBe("no_price");
  // Any other refusal is final, told or not.
  const dear = jarThatSays(contractError(26));
  expect(await dear.jar.buildLock(payer, quote, bill(), undefined, { withoutPrice: true }).catch(code)).toBe("too_expensive");
  expect(dear.tries()).toBe(1);
});

test("a bill that is older than ten minutes is not paid before somebody says that nobody has", async () => {
  const fresh = jarThatSays(contractError(20));
  expect(await fresh.jar.buildLock(payer, quote, bill(600)).catch(code)).toBe("changed");
  const old = jarThatSays(contractError(20));
  expect(await old.jar.buildLock(payer, quote, bill(601)).catch(code)).toBe("old_bill");
  // The ledger was not even asked.
  expect(old.tries()).toBe(0);
  expect(await old.jar.buildLock(payer, quote, bill(601), undefined, { nobodyHasPaid: true }).catch(code)).toBe("changed");
});

test("an account that cannot take dollars is known before a secret is shown", async () => {
  expect(await jarThatSays(contractError(13)).jar.takesDollars(payer)).toBe(false);
});
