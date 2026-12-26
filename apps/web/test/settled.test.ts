import { describe, expect, it } from 'vitest';

import { hashAtGithub } from '../src/lib/evidence';
import { openedAt, withSettled, type MyTab } from '../src/lib/tab';

const tab = (openTx: string, more: Partial<MyTab> = {}): MyTab => ({ secret: 'ab'.repeat(32), contract: 'C', with: 'G', payer: 'G', amount: '10000000', until: 186_400, openTx, bought: [], spent: '3688000', count: 34, closeTx: 'close', ...more });

describe('tabs that are settled', () => {
  it('stay in the list once, the last one first, and never with their key', () => {
    const list = withSettled(withSettled(withSettled([], tab('one')), tab('two')), tab('one', { count: 35 }));
    expect(list.map((t) => [t.openTx, t.count])).toEqual([['one', 35], ['two', 34]]);
    expect(JSON.stringify(list)).not.toContain('abab');
    expect(list[0]?.at).toBe(openedAt(tab('one')));
    expect(openedAt(tab('one'))).toBe(100_000);
  });
});

describe('the hash that GitHub has written down for a file', () => {
  const file = 'https://github.com/a/b/releases/download/jar-v1_x/jar.wasm';
  const digest = 'c'.repeat(64);
  const says = (body: unknown, ok = true) => (url: string) => {
    expect(url).toBe('https://api.github.com/repos/a/b/releases/tags/jar-v1_x');
    return Promise.resolve(new Response(JSON.stringify(body), { status: ok ? 200 : 403 }));
  };
  it('is the one of the file with this name', async () => {
    expect(await hashAtGithub(says({ assets: [{ name: 'other.wasm', digest: `sha256:${'d'.repeat(64)}` }, { name: 'jar.wasm', digest: `sha256:${digest}` }] }), file)).toBe(digest);
  });
  it('is nothing when the file is not there, or GitHub has been asked too often', async () => {
    expect(await hashAtGithub(says({ assets: [] }), file)).toBeNull();
    expect(await hashAtGithub(says({ message: 'rate limit' }, false), file)).toBeNull();
  });
  it('is asked for only when the address is one of a release at GitHub', async () => {
    expect(await hashAtGithub(() => Promise.reject(new Error('nobody should ask')), 'https://example.com/jar.wasm')).toBeNull();
  });
  it('is not guessed from an answer that looks different', async () => {
    await expect(hashAtGithub(says({ assets: [{ name: 'jar.wasm', digest: 'md5:1' }] }), file)).rejects.toThrow();
  });
});
