// Decodes one HEIC file (see heif.ts): with the device's HEVC decoder, or with libheif, which is
// downloaded here, checked against its SHA-256 and only then run. The page starts a worker per
// file and ends it afterwards, which hands the decoder's memory back.
import { sha256 as sha256Js } from '@noble/hashes/sha2.js';
import { decodeHeicOnDevice } from './heif-device.ts';
import { UnsupportedHeifError, decodeHeic, type HeifReply, type HeifWork, type LibHeif } from './heif.ts';

const post = (msg: HeifReply, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(msg, transfer);

async function loadLibHeif(url: string, sha256: string): Promise<LibHeif> {
  const res = await fetch(url, { mode: 'cors', credentials: 'omit' }).catch((e: Error) => {
    throw new UnsupportedHeifError(`libheif could not be downloaded from ${url}: ${e.message}`, 'download');
  });
  if (!res.ok) throw new UnsupportedHeifError(`libheif could not be downloaded (${res.status} from ${url}).`, 'download');
  const code = await res.arrayBuffer();
  // crypto.subtle exists only on HTTPS and localhost; the editor works on plain HTTP too.
  const hash = globalThis.crypto?.subtle ? new Uint8Array(await crypto.subtle.digest('SHA-256', code)) : sha256Js(new Uint8Array(code));
  const digest = [...hash].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (digest !== sha256) throw new UnsupportedHeifError(`The libheif downloaded from ${url} isn’t the expected file; it was not run.`, 'download');
  const blobUrl = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
  try {
    const mod = (await import(/* @vite-ignore */ blobUrl)) as { default: () => LibHeif };
    return mod.default();
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

self.onmessage = async (e: MessageEvent<HeifWork>) => {
  const work = e.data;
  try {
    const image = work.decoder === 'device' ? await decodeHeicOnDevice(work.bytes) : await decodeHeic(await loadLibHeif(work.url!, work.sha256!), work.bytes);
    post({ ok: true, image }, [image.data.buffer]);
  } catch (err) {
    post({ ok: false, message: err instanceof Error ? err.message : String(err), reason: err instanceof UnsupportedHeifError ? err.reason : null });
  }
};
