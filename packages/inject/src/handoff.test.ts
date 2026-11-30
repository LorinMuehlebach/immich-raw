import { describe, expect, it } from 'vitest';
import { HANDOFF_PREFIX, parseHandoff } from './handoff.ts';

const A = '1801b1cb-a19e-4e11-95f0-1324647e05c2';
const B = '5F545228-F581-46FA-AA2D-B117D3CD4047';

describe('handoff', () => {
  it('keeps the prefix older handoffs were written with', () => {
    expect(HANDOFF_PREFIX).toBe('immich-raw.export.');
  });

  it('reads a handoff, keeping valid unique ids', () => {
    const h = parseHandoff({ ids: [A, B, A.toUpperCase(), 'nope', 3], context: 'album:x', expected: 4, returnPath: '/albums/x', createdAt: 5 });
    expect(h).toEqual({ ids: [A, B.toLowerCase()], context: 'album:x', expected: 4, returnPath: '/albums/x', createdAt: 5 });
  });

  it('falls back for missing or unsafe fields', () => {
    expect(parseHandoff(null)).toBeNull();
    expect(parseHandoff({ ids: 'x' })).toBeNull();
    expect(parseHandoff({ ids: [A], returnPath: '//evil.example' })).toEqual({ ids: [A], context: 'timeline', expected: 1, returnPath: '/', createdAt: 0 });
  });
});
