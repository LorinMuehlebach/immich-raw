import { describe, expect, it } from 'vitest';
import { capabilities, keyFromHeaders } from './auth.ts';

describe('keyFromHeaders', () => {
  it('takes x-api-key first, then a Bearer token', () => {
    expect(keyFromHeaders({ 'x-api-key': ' abc ' })).toEqual({ key: 'abc', header: 'x-api-key' });
    expect(keyFromHeaders({ authorization: 'Bearer xyz' })).toEqual({ key: 'xyz', header: 'x-api-key' });
    expect(keyFromHeaders({ 'x-api-key': 'abc', authorization: 'Bearer xyz' })?.key).toBe('abc');
  });

  it('refuses requests without a key', () => {
    expect(keyFromHeaders({})).toBeNull();
    expect(keyFromHeaders({ authorization: 'Basic dXNlcjpwdw==' })).toBeNull();
  });
});

describe('capabilities', () => {
  it('allows everything for "all" or unknown permissions', () => {
    for (const p of [null, ['all']]) {
      const c = capabilities(p);
      expect([c.read, c.save, c.flag, c.trash, c.cull]).toEqual([true, true, true, true, true]);
    }
  });

  it('a read-only key can preview but not save, flag or trash', () => {
    const c = capabilities(['user.read', 'asset.read', 'asset.view', 'asset.download']);
    expect([c.read, c.save, c.flag, c.trash, c.cull]).toEqual([true, false, false, false, false]);
    expect(c.missing.save).toContain('asset.upload');
    expect(c.missing.trash).toEqual(['asset.delete']);
  });

  it('saving needs reading too', () => {
    expect(capabilities(['asset.upload', 'asset.update', 'stack.create', 'stack.update']).save).toBe(false);
  });
});
