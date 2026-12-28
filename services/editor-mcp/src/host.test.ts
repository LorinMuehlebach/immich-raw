import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fileFor } from './host.ts';

describe('fileFor', () => {
  const root = resolve('/srv/dist');
  it('serves files under the editor path', () => {
    expect(fileFor(root, '/immich-raw/')).toBe(resolve(root, 'index.html'));
    expect(fileFor(root, '/immich-raw/libraw/index.js')).toBe(resolve(root, 'libraw/index.js'));
  });

  it('never leaves the folder', () => {
    expect(fileFor(root, '/immich-raw/../secret')).toBeNull();
    expect(fileFor(root, '/immich-raw/%2e%2e/secret')).toBeNull();
    expect(fileFor(root, '/immich-raw/..%2f..%2fetc/passwd')).toBeNull();
    expect(fileFor(root, '/other/index.html')).toBeNull();
  });
});
