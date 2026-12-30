import { describe, expect, it } from 'vitest';
import { serverVersionWarning, SUPPORTED_MAJORS } from './api.ts';

const version = (major: number, minor = 0, patch = 0) => ({ major, minor, patch });

describe('serverVersionWarning', () => {
  it('accepts Immich 3.x and 4.x', () => {
    expect(SUPPORTED_MAJORS).toEqual([3, 4]);
    expect(serverVersionWarning(version(3, 3, 6))).toBeNull();
    expect(serverVersionWarning(version(3, 4, 0))).toBeNull();
    expect(serverVersionWarning(version(4, 0, 1))).toBeNull();
    expect(serverVersionWarning(version(4, 7, 2))).toBeNull();
  });

  it('warns on other majors and names the tested ones', () => {
    expect(serverVersionWarning(version(5, 0, 0))).toBe(
      'This editor is tested with Immich 3.x and 4.x; the server runs 5.0.0. Saving may not work.',
    );
    expect(serverVersionWarning(version(2, 1, 0))).toContain('the server runs 2.1.0');
  });
});
