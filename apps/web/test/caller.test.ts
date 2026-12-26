import { describe, expect, it } from 'vitest';

import { callerFrom, hostOf } from '../src/lib/caller';

describe('a page that asks for a payment', () => {
  it('is known by its origin and by nothing else', () => {
    expect(callerFrom('https://shop.example')).toBe('https://shop.example');
    expect(callerFrom('http://localhost:8080')).toBe('http://localhost:8080');
    expect(hostOf('https://shop.example:8443')).toBe('shop.example:8443');
    for (const bad of [null, '', '*', 'null', 'shop.example', 'http://shop.example', 'https://shop.example/', 'https://shop.example/pay', 'https://me@shop.example', 'javascript:alert(1)', 'data:text/html,hi', 'file://']) expect(callerFrom(bad), String(bad)).toBeNull();
  });
});
