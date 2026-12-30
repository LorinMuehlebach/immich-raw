// AI Denoise's model, shipped with the editor: darktable's raw denoiser (RawNIND UtNet2, "linear";
// Benoit Brummer, UCLouvain; GPL-3.0), from darktable-ai's release, pinned and checked. Unpacked
// into apps/editor/public/models/rawnind/ (git-ignored), which the dev server serves and the build
// copies into the image; the editor loads it from there (packages/ai/src/models.ts).
//
// Usage: node scripts/fetch-rawnind.mjs [--optional]
//   --optional: a failed download only warns (npm run dev; the build needs the model).
// Nothing is downloaded when the model is already there and checks out.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

const RELEASE = 'release-5.6.0';
const URL = `https://github.com/darktable-org/darktable-ai/releases/download/${RELEASE}/rawdenoise-nind.dtmodel`;
const ARCHIVE_SHA256 = 'd71b5f1e727c85a359e6f74dca9e2016c9d8fc3e2f7ac3e9b347d80ceca969af';
const MODEL_SHA256 = 'df957efadcc152c007d5d3b0917bdff9e41c0d4a0efe56584ef30b36393cd181';
const WANTED = ['rawdenoise-nind/model_linear.onnx', 'rawdenoise-nind/config.json'];

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'editor', 'public', 'models', 'rawnind');
const optional = process.argv.includes('--optional');
const sha256 = (b) => createHash('sha256').update(b).digest('hex');

const NOTICE = `AI Denoise model: RawNIND UtNet2, linear variant (model_linear.onnx, config.json)

By Benoit Brummer (UCLouvain), trained on the Raw Natural Image Noise Dataset (RawNIND).
Paper: https://arxiv.org/abs/2501.08924
Training code and weights: https://github.com/trougnouf/rawnind_jddc
These files, unchanged: rawdenoise-nind.dtmodel from https://github.com/darktable-org/darktable-ai
(${RELEASE}), ${URL}

Licence: GPL-3.0 (https://www.gnu.org/licenses/gpl-3.0.txt; the text is in immich-raw's
licenses/GPL-3.0.txt). Training data: CC BY 4.0 / CC0, per image (Wikimedia Commons).
`;

/** The named entries of a zip archive (stored or deflated). */
function unzip(zip, names) {
  // End of central directory: the last "PK\x05\x06".
  let eocd = zip.length - 22;
  while (eocd >= 0 && zip.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error('not a zip archive');
  const count = zip.readUInt16LE(eocd + 10);
  let p = zip.readUInt32LE(eocd + 16);
  const found = new Map();
  for (let i = 0; i < count; i++) {
    if (zip.readUInt32LE(p) !== 0x02014b50) throw new Error('bad zip directory');
    const method = zip.readUInt16LE(p + 10);
    const csize = zip.readUInt32LE(p + 20);
    const size = zip.readUInt32LE(p + 24);
    const nameLen = zip.readUInt16LE(p + 28);
    const extraLen = zip.readUInt16LE(p + 30);
    const commentLen = zip.readUInt16LE(p + 32);
    const local = zip.readUInt32LE(p + 42);
    const name = zip.toString('utf8', p + 46, p + 46 + nameLen);
    if (names.includes(name)) {
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const data = zip.subarray(start, start + csize);
      found.set(name, method === 0 ? data : inflateRawSync(data));
      if (found.get(name).length !== size) throw new Error(`${name}: wrong size`);
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  for (const n of names) if (!found.has(n)) throw new Error(`${n} not in the archive`);
  return found;
}

const model = join(out, 'model_linear.onnx');
if (existsSync(model) && sha256(readFileSync(model)) === MODEL_SHA256 && existsSync(join(out, 'config.json'))) {
  writeFileSync(join(out, 'NOTICE.txt'), NOTICE);
  console.log(`AI Denoise model: already in ${out}`);
  process.exit(0);
}
try {
  console.log(`AI Denoise model: downloading ${URL}`);
  const res = await fetch(URL);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const zip = Buffer.from(await res.arrayBuffer());
  if (sha256(zip) !== ARCHIVE_SHA256) throw new Error('the archive is not the expected one (SHA-256 differs)');
  const files = unzip(zip, WANTED);
  if (sha256(files.get(WANTED[0])) !== MODEL_SHA256) throw new Error('model_linear.onnx is not the expected one (SHA-256 differs)');
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'config.json'), files.get(WANTED[1]));
  writeFileSync(join(out, 'NOTICE.txt'), NOTICE);
  writeFileSync(model, files.get(WANTED[0]));
  console.log(`AI Denoise model: unpacked into ${out}`);
} catch (e) {
  const msg = `AI Denoise model: ${e instanceof Error ? e.message : e}`;
  if (!optional) {
    console.error(msg);
    process.exit(1);
  }
  console.warn(`${msg}. AI Denoise won't work in this dev server until \`node scripts/fetch-rawnind.mjs\` succeeds.`);
}
