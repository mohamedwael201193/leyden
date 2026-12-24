const HEX32 = /^[0-9a-f]{64}$/i;

function fromHex(hex: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** The secret is the receipt: only the shop's node could know a value with this SHA-256. */
export async function checkReceipt(secret: string, hash: string): Promise<boolean> {
  if (!HEX32.test(secret) || !HEX32.test(hash)) return false;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", fromHex(secret)));
  const wanted = fromHex(hash);
  return digest.every((b, i) => b === wanted[i]);
}
