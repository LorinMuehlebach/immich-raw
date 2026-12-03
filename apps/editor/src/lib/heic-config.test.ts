import { heicSettings, LIBHEIF_CDN_URL, setHeicSettings } from '@immich-raw/decoder';
import { beforeEach, describe, expect, it } from 'vitest';
import { applyHeicConfig } from './heic-config.ts';

describe('applyHeicConfig', () => {
  beforeEach(() => setHeicSettings({ mode: 'device', libheifUrl: LIBHEIF_CDN_URL }));

  it('takes the mode and the libheif address', () => {
    applyHeicConfig({ heicDecoder: ' LibHeif ', libheifUrl: 'https://mirror.example/libheif.mjs' });
    expect(heicSettings()).toEqual({ mode: 'libheif', libheifUrl: 'https://mirror.example/libheif.mjs' });
  });

  it('keeps the defaults for empty or unknown values (an unset variable is "")', () => {
    applyHeicConfig({ heicDecoder: '', libheifUrl: '' });
    expect(heicSettings()).toEqual({ mode: 'device', libheifUrl: LIBHEIF_CDN_URL });
    applyHeicConfig({ heicDecoder: 'always' });
    expect(heicSettings().mode).toBe('device');
    applyHeicConfig(null);
    applyHeicConfig('off');
    expect(heicSettings().mode).toBe('device');
  });

  it('turns it off', () => {
    applyHeicConfig({ heicDecoder: 'off' });
    expect(heicSettings().mode).toBe('off');
  });
});
