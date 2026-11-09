import { describe, expect, it } from 'vitest';
import { exportRequestKey } from '../client/reports';

describe('export request keys on HTTP deployments', () => {
  it('works with the HTTP crypto interface even when randomUUID is unavailable', () => {
    const source = { getRandomValues: globalThis.crypto.getRandomValues.bind(globalThis.crypto) };
    expect(source).not.toHaveProperty('randomUUID');
    const first = exportRequestKey(source);
    const second = exportRequestKey(source);
    expect(first).toMatch(/^[a-f0-9]{32}$/);
    expect(second).toMatch(/^[a-f0-9]{32}$/);
    expect(first).not.toBe(second);
  });
  it('reports unsupported browser crypto so the export UI can display an error', () => {
    expect(() => exportRequestKey({} as Pick<Crypto, 'getRandomValues'>)).toThrow('Your browser could not create an export request');
  });
});
