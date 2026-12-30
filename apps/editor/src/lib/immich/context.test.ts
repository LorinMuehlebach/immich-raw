import type { AssetResponseDto } from '@immich/sdk';
import { describe, expect, it } from 'vitest';
import { arrangeFilmstrip, captureTime, filmstripFilter, isEditorRender, parseContext, shotSettings } from './context.ts';

const ALBUM = '11111111-2222-4333-8444-555555555555';

const asset = (id: string, name: string, local: string, extra: Partial<AssetResponseDto> = {}) =>
  ({ id, originalFileName: name, localDateTime: local, fileCreatedAt: local, isTrashed: false, ...extra }) as AssetResponseDto;

describe('parseContext', () => {
  it('reads album and person contexts and falls back to the timeline', () => {
    expect(parseContext(`album:${ALBUM}`)).toEqual({ kind: 'album', id: ALBUM });
    expect(parseContext(`person:${ALBUM.toUpperCase()}`)).toEqual({ kind: 'person', id: ALBUM });
    expect(parseContext('timeline')).toEqual({ kind: 'timeline' });
    expect(parseContext('album:not-a-uuid')).toEqual({ kind: 'timeline' });
    expect(parseContext(null)).toEqual({ kind: 'timeline' });
  });
});

describe('filmstripFilter', () => {
  const current = asset('c', 'a.NEF', '2024-06-01T12:00:00.000Z');

  it('limits to the album and to photos, excludes trash, any file type', () => {
    const f = filmstripFilter({ kind: 'album', id: ALBUM }, current);
    expect(f.albumIds).toEqual({ any: [ALBUM] });
    expect(f.trashedAt).toEqual({ eq: null });
    expect(f.type).toEqual({ eq: 'IMAGE' });
    expect(f.or).toBeUndefined();
    expect(f.takenAt).toBeUndefined();
  });

  it('uses a ±12 h window for the timeline', () => {
    const f = filmstripFilter({ kind: 'timeline' }, current);
    expect(f.takenAt).toEqual({ gte: '2024-06-01T00:00:00.000Z', lte: '2024-06-02T00:00:00.000Z' });
  });

  it('leaves archived photos out of the timeline, as Immich does, but not out of albums or people', () => {
    expect(filmstripFilter({ kind: 'timeline' }, current).visibility).toEqual({ notIn: ['locked', 'hidden', 'archive'] });
    expect(filmstripFilter({ kind: 'album', id: ALBUM }, current).visibility).toEqual({ notIn: ['locked', 'hidden'] });
    expect(filmstripFilter({ kind: 'person', id: ALBUM }, current).visibility).toEqual({ notIn: ['locked', 'hidden'] });
  });
});

describe('arrangeFilmstrip', () => {
  it('keeps every photo, sorted by capture time, without trash or duplicates', () => {
    const cur = asset('2', 'b.CR3', '2024-01-01T10:00:00Z');
    const out = arrangeFilmstrip(
      [
        asset('3', 'c.ARW', '2024-01-01T11:00:00Z'),
        cur,
        asset('1', 'a.DNG', '2024-01-01T09:00:00Z'),
        asset('1', 'a.DNG', '2024-01-01T09:00:00Z'),
        asset('4', 'd.jpg', '2024-01-01T09:30:00Z'),
        asset('5', 'e.NEF', '2024-01-01T09:45:00Z', { isTrashed: true }),
        asset('6', 'IMG_0001.HEIC', '2024-01-01T10:30:00Z'),
      ],
      cur,
    );
    expect(out.map((a) => a.id)).toEqual(['1', '4', '2', '6', '3']);
  });

  it('shows a RAW and its camera JPEG as the RAW, and leaves out the editor\'s JPEGs', () => {
    const cur = asset('r', 'DSCF0001.RAF', '2024-01-01T10:00:00Z');
    const out = arrangeFilmstrip(
      [
        cur,
        asset('j', 'DSCF0001.JPG', '2024-01-01T10:00:01Z'),
        asset('e', 'DSCF0001.edit.jpg', '2024-01-02T08:00:00Z'),
        asset('e2', 'DSCF0001.edit-2.jpg', '2024-01-02T08:00:00Z'),
        // Same name, much later: another photo (a counter that wrapped round).
        asset('k', 'DSCF0001.JPG', '2024-01-01T15:00:00Z'),
      ],
      cur,
    );
    expect(out.map((a) => a.id)).toEqual(['r', 'k']);
  });

  it('keeps a pair apart when the cameras differ', () => {
    const cur = asset('r', 'IMG_0001.CR3', '2024-01-01T10:00:00Z', { exifInfo: { make: 'Canon', model: 'EOS R6' } });
    const phone = asset('p', 'IMG_0001.JPG', '2024-01-01T10:00:01Z', { exifInfo: { make: 'Apple', model: 'iPhone 15' } });
    expect(arrangeFilmstrip([cur, phone], cur).map((a) => a.id)).toEqual(['r', 'p']);
  });

  it('shows the JPEG of a pair when that is the open photo', () => {
    const cur = asset('j', 'DSCF0001.JPG', '2024-01-01T10:00:01Z');
    expect(arrangeFilmstrip([asset('r', 'DSCF0001.RAF', '2024-01-01T10:00:00Z'), cur], cur).map((a) => a.id)).toEqual(['j']);
  });

  it('lists an editor JPEG that is open', () => {
    const cur = asset('e', 'DSCF0001.edit.jpg', '2024-01-02T08:00:00Z');
    expect(arrangeFilmstrip([cur], cur).map((a) => a.id)).toEqual(['e']);
  });

  it('knows the editor\'s file names', () => {
    expect(isEditorRender('a.edit.jpg')).toBe(true);
    expect(isEditorRender('A.EDIT-3.JPG')).toBe(true);
    expect(isEditorRender('edit.jpg')).toBe(false);
    expect(isEditorRender('a.jpg')).toBe(false);
  });

  it('always includes the current asset', () => {
    const cur = asset('x', 'x.RAF', '2024-01-01T10:00:00Z');
    expect(arrangeFilmstrip([], cur).map((a) => a.id)).toEqual(['x']);
  });

  it('keeps a window around the current asset when there are too many', () => {
    const many = Array.from({ length: 50 }, (_, i) => asset(String(i), `${i}.NEF`, new Date(Date.UTC(2024, 0, 1, 0, i)).toISOString()));
    const out = arrangeFilmstrip(many, many[45]!, 10);
    expect(out).toHaveLength(10);
    expect(out.map((a) => a.id)).toContain('45');
    expect(out[out.length - 1]!.id).toBe('49');
  });

  it('falls back to the file date when there is no local date', () => {
    expect(captureTime({ fileCreatedAt: '2024-01-01T00:00:00Z' } as AssetResponseDto)).toBe(Date.UTC(2024, 0, 1));
  });
});

describe('shotSettings', () => {
  it('lists the camera settings that are known', () => {
    expect(shotSettings({ iso: 400, focalLength: 49.6, fNumber: 2.8, exposureTime: '1/250' })).toEqual(['ISO 400', '50 mm', 'ƒ/2.8', '1/250 s']);
    expect(shotSettings({ iso: 100 })).toEqual(['ISO 100']);
    expect(shotSettings(null)).toEqual([]);
  });
});
