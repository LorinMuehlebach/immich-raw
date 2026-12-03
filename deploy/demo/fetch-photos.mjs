// Downloads the demo's photos: freely licensed RAW files from Poly Haven (CC0) and from the Play Raw
// threads on discuss.pixls.us (CC BY-SA 4.0). They are the photos in the try-it demo and in the
// manuals' screenshots. Each file is checked against its SHA-1.
// Usage: node deploy/demo/fetch-photos.mjs <target-dir>
// The credits (deploy/demo/README.md, README.md) must list every photo here.
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const POLY_HAVEN = 'https://dl.polyhaven.org/file/ph-assets/HDRIs/extra/Backplates';
const PLAY_RAW = 'https://pixls-discuss.s3.dualstack.us-east-1.amazonaws.com/original/3X';

export const PHOTOS = [
  // CC0, Greg Zaal and Rico Cilliers, polyhaven.com
  { file: 'venice-dawn.ARW', sha1: '5b113cf1acf6576cf8ca023645df10587a52fd67', url: `${POLY_HAVEN}/venice_dawn_1/raw/DSC07122.ARW` },
  { file: 'night-piazza.ARW', sha1: 'fa3d084e0ec18aa8026ac76db69da50f6bc67cc9', url: `${POLY_HAVEN}/vignaioli_night/raw/DSC07544.ARW` },
  { file: 'signal-hill.DNG', sha1: '035e2e1b89e5547173cffc8dda34aa329b76fcb7', url: `${POLY_HAVEN}/signal_hill_sunrise/raw/IMG_1019.dng` },
  { file: 'sky-on-fire.DNG', sha1: 'faf1fb97b15a48a81db32089747a3a82cc9b6266', url: `${POLY_HAVEN}/the_sky_is_on_fire/raw/IMG_0824.dng` },
  // CC BY-SA 4.0, discuss.pixls.us Play Raw
  { file: 'lighthouse.NEF', sha1: '635a33f6f792b7abc0760d04dcbeb58de6fb94af', url: `${PLAY_RAW}/6/3/635a33f6f792b7abc0760d04dcbeb58de6fb94af.NEF` },
  { file: 'kitten.CR2', sha1: '89ec3928747713948f41329450bf89e133e4295f', url: `${PLAY_RAW}/8/9/89ec3928747713948f41329450bf89e133e4295f.CR2` },
  { file: 'cat.ARW', sha1: '9256a7e7ffba310e6a182c5f249e51f8daf8de5a', url: `${PLAY_RAW}/9/2/9256a7e7ffba310e6a182c5f249e51f8daf8de5a.ARW` },
  { file: 'fog-sunrise.RAF', sha1: '4e6d84db91085c66c0d837b054827729a9328f89', url: `${PLAY_RAW}/4/e/4e6d84db91085c66c0d837b054827729a9328f89.RAF` },
];

const sha1 = async (path) => {
  const h = createHash('sha1');
  for await (const chunk of createReadStream(path)) h.update(chunk);
  return h.digest('hex');
};

const target = process.argv[2];
if (!target) {
  console.error('Usage: node deploy/demo/fetch-photos.mjs <target-dir>');
  process.exit(1);
}
mkdirSync(target, { recursive: true });

let failed = 0;
for (const { file, sha1: want, url } of PHOTOS) {
  const dest = join(target, file);
  if (existsSync(dest) && (await sha1(dest)) === want) {
    console.log(`skip ${file} (exists)`);
    continue;
  }
  const res = await fetch(url);
  if (!res.ok) {
    console.error(`FAIL ${file}: HTTP ${res.status} ${url}`);
    failed++;
    continue;
  }
  const part = `${dest}.part`;
  await pipeline(Readable.fromWeb(res.body), createWriteStream(part));
  const got = await sha1(part);
  if (got !== want) {
    console.error(`FAIL ${file}: SHA-1 ${got}, expected ${want}`);
    failed++;
    continue;
  }
  renameSync(part, dest);
  console.log(`ok   ${file} ${(statSync(dest).size / 1e6).toFixed(1)} MB`);
}
if (failed) process.exit(1);
