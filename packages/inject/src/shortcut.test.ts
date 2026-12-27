import { describe, expect, it, vi } from 'vitest';
import { createEditShortcut } from './shortcut.ts';

const A = '/photos/11111111-1111-4111-8111-111111111111';
const B = '/photos/22222222-2222-4222-8222-222222222222';

const press = (over: Partial<KeyboardEvent> = {}) =>
  ({ key: 'd', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, repeat: false, isComposing: false, defaultPrevented: false,
    preventDefault: vi.fn(), stopImmediatePropagation: vi.fn(), ...over }) as unknown as KeyboardEvent;

function setup(path = A, href: () => Promise<string | null> = async () => '/immich-raw/?asset=a') {
  const state = { path, taken: false };
  const open = vi.fn();
  const onKey = createEditShortcut({ path: () => state.path, taken: () => state.taken, href, open });
  return { state, open, onKey };
}

describe('D opens the editor', () => {
  it('in the viewer, also with Caps Lock', async () => {
    for (const key of ['d', 'D']) {
      const { open, onKey } = setup();
      const e = press({ key });
      await onKey(e);
      expect(open).toHaveBeenCalledExactlyOnceWith('/immich-raw/?asset=a');
      expect(e.preventDefault).toHaveBeenCalled();
    }
  });

  it('leaves D to Immich in the grid, trash and shared links', async () => {
    for (const path of ['/photos', '/albums/11111111-1111-4111-8111-111111111111', `/trash${A}`, `/share/key${A}`]) {
      const { open, onKey } = setup(path);
      const e = press();
      await onKey(e);
      expect(open).not.toHaveBeenCalled();
      expect(e.stopImmediatePropagation).not.toHaveBeenCalled();
    }
  });

  it('not for Shift+D (download), other combinations, other keys or a held key', async () => {
    const { open, onKey } = setup();
    for (const over of [{ shiftKey: true, key: 'D' }, { ctrlKey: true }, { metaKey: true }, { altKey: true }, { key: 'e' }, { repeat: true }]) {
      const e = press(over);
      await onKey(e);
      expect(e.preventDefault).not.toHaveBeenCalled();
    }
    expect(open).not.toHaveBeenCalled();
  });

  it('not while typing or with a dialog open', async () => {
    const { state, open, onKey } = setup();
    state.taken = true;
    await onKey(press());
    expect(open).not.toHaveBeenCalled();
  });

  it('not for a video', async () => {
    const { open, onKey } = setup(A, async () => null);
    await onKey(press());
    expect(open).not.toHaveBeenCalled();
  });

  it('opens once when pressed twice, and not after moving to another photo', async () => {
    let answer!: (url: string) => void;
    const { state, open, onKey } = setup(A, () => new Promise((r) => (answer = r)));
    const first = onKey(press());
    await onKey(press());
    answer('/x');
    await first;
    expect(open).toHaveBeenCalledTimes(1);

    const late = onKey(press());
    state.path = B;
    answer('/x');
    await late;
    expect(open).toHaveBeenCalledTimes(1);
  });
});
