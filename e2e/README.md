# Test Immich

A throwaway Immich v3.4.0 (with Postgres and Valkey, no machine learning) behind nginx, set up like a
real deployment. The same stack on Immich 4.0.1 is a variant ([Immich 4.0](#immich-40)):

- `/immich-raw/` serves the built editor (`apps/editor/dist`) with the same cross-origin isolation
  headers as production.
- Every other path goes to Immich, with the "Edit RAW" button script added to its pages.

Photos and the database live in Docker volumes, not in this folder. Don't put real photos in here.

The try-it demo ([deploy/demo/](../deploy/demo/README.md)) is the same instance on Immich 4.0
([Immich 4.0](#immich-40)) made from the published images, with its own eight photos ([deploy/demo/fetch-photos.mjs](../deploy/demo/fetch-photos.mjs))
and the culler's bursts already uploaded. It has the same address
and login, so the scripts here run against it too.

## Start and seed

From the repository root:

```sh
npm run build                                         # builds the editor into apps/editor/dist
docker compose -f e2e/docker-compose.immich.yml up -d
node e2e/seed.mjs <samples-dir>                       # admin account + uploads every RAW in the folder
```

Sample RAWs: `node scripts/fetch-samples.mjs <samples-dir>` downloads five CC0 files from
raw.pixls.us (~320 MB). Keep that folder outside the repository and outside synced folders.

Open http://127.0.0.1:8088 and log in as `admin@example.com` / `raw-editor-e2e`. Open a RAW and click
the iris icon at the left of the viewer toolbar.

After rebuilding the editor (`npm run build`), just reload the page. nginx serves the folder directly.

## The culler

```sh
node e2e/culler-up.mjs          # gives it an API key of the test admin and starts it (first build ~1 GB)
node e2e/cull.mjs <out-dir>     # end-to-end test on RAW (DNG) and JPEG bursts, cleans up after itself
```

- **What `cull.mjs` does.** It makes the test bursts from the seeded photos' previews:
  - shots 1.5 stops darker and 1.7 stops brighter, a blurred shot and a shifted one;
  - written as DNG files (`raw-burst.mjs`, using `packages/dng`), RAW + JPEG pairs and JPEGs;
  - all on 2015-06-01.

  Then it checks the stacks, tags, the filmstrip, the user's own choice and undo. Then the
  auto-stack page from Immich's selection bar: the button, the preview, stacking and undo. Last comes
  the stack window: switching shots, Make preferred, Delete others, and the Compare stack button in
  Immich's viewer. Run one at a time: two runs delete each other's test photos.
- **Your own bursts.** `node e2e/seed.mjs <folder>` uploads your own RAW bursts. Then open one in
  the editor and use **Auto-stack…** in the filmstrip.
- **Command line:**
  `docker compose -f e2e/docker-compose.immich.yml exec culler python -m culler run --day YYYY-MM-DD`
  prints what it would do. The commands are in [docs/culler.md](../docs/culler.md#using-it).
- **Only the documented permissions:** `CULLER_PERMISSIONS=asset.read,asset.view,…` (the list in
  [docs/culler.md](../docs/culler.md#settings)) gives the culler's key just those instead of all.
- **Stopping it:** `docker compose -f e2e/docker-compose.immich.yml --profile culler stop culler`.

## Variants

- Immich's optional Content-Security-Policy:
  `IMMICH_HELMET_FILE=true docker compose -f e2e/docker-compose.immich.yml up -d`
  (Immich 4.0 has it on by default: see [Immich 4.0](#immich-40)).
- Serve another folder at `/immich-raw/`:
  `RAW_EDITOR_DIR=/some/dir docker compose -f e2e/docker-compose.immich.yml up -d`
- The published image in front of Immich (the README's quick setup), built from this checkout, on
  http://127.0.0.1:8089 (`E2E_GATEWAY_PORT` picks another port):
  `docker compose -f e2e/docker-compose.immich.yml --profile gateway up -d --build gateway`.
  The test scripts run against it with `IMMICH_URL=http://127.0.0.1:8089`, e.g.
  `IMMICH_URL=http://127.0.0.1:8089 node e2e/smoke.mjs <out-dir>`. It needs no bind mounts, so it
  also works when Docker runs elsewhere (a dev container on the host's Docker). The culler behind
  it: `E2E_FRONT=gateway IMMICH_URL=http://127.0.0.1:8089 node e2e/culler-up.mjs`.
- Plain HTTP without a secure context, like `http://192.168.x.x:2283` at home: `INSECURE=1` makes
  `smoke.mjs` and `probe-dng.mjs` open the pages as `http://immich.test:<port>`, which the browser maps to
  127.0.0.1 (127.0.0.1 itself always counts as secure). Works with `IMMICH_URL` for the gateway, too:
  `INSECURE=1 node e2e/smoke.mjs <out-dir>`.
- Reachable from other devices on the network, e.g. a phone at `http://<pc-ip>:8088`:
  `E2E_BIND=0.0.0.0 docker compose -f e2e/docker-compose.immich.yml up -d proxy` (also works for the
  gateway). That's plain HTTP, so the editor downloads the RAW on every open. Anyone on the network
  can log in with the test password; run the same command without `E2E_BIND` to close it again.
- HTTPS with a real certificate (deploy/https): a DuckDNS name set to this PC's LAN address, and
  `e2e/https.env` with `HTTPS_HOST=<name>.duckdns.org` and `DUCKDNS_TOKEN=<token>` (gitignored).
  `docker compose -f e2e/docker-compose.immich.yml --profile https up -d --build https` serves the
  proxy on `https://<name>.duckdns.org:8443` (`E2E_HTTPS_PORT`; `HTTPS_UPSTREAM=gateway:80` for
  the gateway). `docker compose -f e2e/docker-compose.immich.yml logs https` shows the certificate
  being issued. It listens on the network, so anyone there can log in with the test password; stop
  it with `docker compose -f e2e/docker-compose.immich.yml stop https`.
- Decoder build: `node e2e/probe-decoder-compare.mjs <samples-dir>` decodes the samples with
  `packages/libraw/lib` and the npm libraw-wasm 1.6.0 it replaced, and checks the output is the same.
- Filmstrip: `node e2e/filmstrip.mjs <out-dir> [file name part]` (default `DSCF`, a series with
  neighbours) checks that → shows the next photo's look within a second without loading the page
  again, and that ← works while a photo is still opening; drafts (no question when switching,
  their mark, undo after a switch, Discard, gone after a reload that asks first); stars, pick,
  reject and clear in Immich,
  and the reject filter; selecting three photos, stars on all of them and Sync settings; Compare.
  It puts back the stars, flags and drafts it set. `SAVE=1` also saves two drafts with Save N
  drafts (then removes their JPEGs and settings again); `NO_PREFETCH=1` uses less memory.
- Opening speed: `node e2e/probe-open-speed.mjs <out-dir> [sony,canon,fuji]` reports the median
  time until the photo shows, plus the editor's own `immich-raw:*` step timings. Nothing is saved.
  Each RAW is opened three ways:
  - `download`: in a fresh browser profile;
  - `cached`: again, so the original and its decoded image come from the browser's cache;
  - `next`: the filmstrip's next photo, with →, after the editor got it ready in the background,
    switched inside the page. Only RAWs with a neighbour have this; `canon-lr` and the `DSCF…`
    series do.
  To compare two editor builds, serve the second one at another address (for example a second
  nginx container on the e2e network with `-p 127.0.0.1:8087:80` and that build mounted at
  `/usr/share/nginx/immich-raw`), then pass both:
  `IMMICH_URLS=http://127.0.0.1:8088,http://127.0.0.1:8087`. The runs alternate between them.
- AI masks: `node e2e/probe-ai-masks.mjs <out-dir> <asset-id>` makes a Sky, Subject, Landscape,
  Object and People mask on one photo (`leica-q2.DNG` has sky, water and a ferry), then exports it.
  It needs internet: the models (about 316 MB) download on first use and stay in the browser
  profile it keeps in `<out-dir>/profile`.
- Profiles: `node e2e/probe-profiles.mjs <out-dir> <asset-id>[,<asset-id>...]` renders seeded RAWs
  with the profiles, in memory only (nothing is saved):
  - `WRITE_BASELINE=<file>` with one build, then `BASELINE=<file>` with another, checks that Color,
    Neutral, Linear and Monochrome render the same pixels in both;
  - `FUJI=<asset-id> RAF=<path to that RAF>` compares the Provia film look with the camera's own
    JPEG inside the RAF over an exposure sweep (lightness percentiles, colourfulness, ΔE), which is
    how `FUJI_BASELINE_EV` was set; it downloads the film looks (about 15 MB) from GitHub;
  - `SHEETS=1` writes a contact sheet of every profile per photo.

  To compare builds side by side, run the editor's dev server from each checkout on its own port
  and point `IMMICH_URL` at it, e.g. `IMMICH_URL=http://localhost:5174`.
- Scopes: `node e2e/probe-scopes.mjs <out-dir> [file name part]` switches between the histogram,
  waveform, RGB parade and vectorscope on one seeded RAW (`nikon-z7` by default), checks that each
  counts every pixel, that the waveform rises with Exposure and that the choice survives a reload,
  and writes a picture of each. Nothing is saved.
- Polygon masks: `node e2e/probe-polygon.mjs <out-dir> [file name part]` draws polygons and a lasso
  on one seeded RAW (`nikon-z7` by default):
  - closing on the first corner, with Enter and with a double-click (which must not zoom);
  - Backspace, Shift+K, corner editing (drag, add on an edge, Alt+click to remove);
  - the mask changing only the inside, and undo.

  Nothing is saved.
- Guided Upright: `node e2e/probe-upright.mjs <out-dir> [file name part]` draws guides on one seeded
  RAW (`nikon-z7` by default) and checks that they end up vertical, through moving, adding and
  deleting guides, guides that ask too much, undo and Constrain Crop. Nothing is saved.
- Virtual copies: `node e2e/probe-copies.mjs <out-dir> [file name part]` (`canon` by default) makes
  copies of one seeded RAW (Ctrl+' and the menu), saves one, and checks its key, its JPEG's name and
  place in the stack, switching (menu, reload, unsaved changes), renaming, Escape and deleting. It
  saves to Immich, then removes its copies and their JPEGs again (and a stack made only for them);
  the original edit is not saved. Run it on `fuji` too, whose saved edit must stay in front.
- Without Immich: `node e2e/probe-standalone.mjs [out-dir]` adds three of the sample RAWs (from
  `samples/`) to the standalone editor (`?local`), edits, saves and reloads one, downloads its XMP
  and JSON, checks the photo list, the filmstrip, stars and reject, saving a draft on the way out
  and an export, and that no request reaches Immich's API. `--site <url>` runs it on a built site
  (`npm run build:standalone`, served as GitHub Pages would) instead of the dev server.
- JPEG XL DNGs: `node e2e/probe-jxl-dng.mjs [out-dir]` opens the DNG 1.7 fixtures of
  `packages/dng/src/fixtures/jxl` (a lossless mosaic with interleaved rows and columns, lossless
  linear RGB in strips, lossy linear RGB) in the standalone editor, without Immich, through the
  JPEG XL worker and LibRaw: their sizes, and the lossy one's grey stays grey and its red red.
- Tone Curve: `node e2e/probe-tone-curve.mjs [screenshot.png]` sets Point Curve › Strong Contrast and
  Refine Saturation in the standalone editor on a synthetic DNG of strong colours, without Immich:
  Lightroom's points, less colour at Refine Saturation 0 with the same brightness, no setting at
  100 (renders as before), both in the XMP sidecar, Custom after a change by hand.
- Crop ratio: `node e2e/probe-crop-ratio.mjs [screenshot.png]` types a crop ratio (Crop › Aspect ›
  Enter a ratio…) in the standalone editor on a synthetic DNG, without Immich: the box keeps it, X
  turns it, a ratio past 20:1 is refused, Escape closes the fields, and it is saved and remembered.
- Timeline filmstrip: `node e2e/probe-timeline.mjs <out-dir>` uploads 400 small JPEGs an hour
  apart (in 1990), opens the middle one from the timeline and checks that the strip starts with 150
  photos either side, past the photo's day, loads more when scrolled to either end (keeping its
  place) and when a photo near the end opens. It deletes the JPEGs again.
- History across visits: `node e2e/probe-history.mjs <out-dir> [file name part]` (`nikon-z7` by
  default, a RAW with no edit and no stack) edits and saves over three visits and checks that the
  history is stored, opens again where it was saved, grows with each visit, goes back to Open and
  takes an edit saved without it as a step. It saves to Immich, then removes the edit, its history,
  its JPEG and the stack again.
- Photos that aren't RAWs: `node e2e/probe-non-raw.mjs <out-dir>` uploads a JPEG, a PNG and a TIFF
  it makes itself and checks:
  - the warning (the first time in the browser; for the TIFF, which the browser can't read and so
    opens from Immich's JPEG, every time) and the "not a RAW" tag;
  - that at the starting settings the render matches the original (bright saturated colours too);
  - that Convert to DNG isn't offered;
  - Save (the edit stored on the JPEG, its render in front of the stack) and reopening the edit.

  It deletes everything it uploaded.
- AI Upscale: `node e2e/probe-upscale.mjs <out-dir> [file name part]` checks one seeded RAW
  (`nikon-z7` by default):
  - the preview patch;
  - the size and time check;
  - a 2× download of a centre crop;
  - Cancel;
  - Save to Immich (in the RAW's stack, front photo unchanged, tagged as made from the RAW).

  It removes the copy it uploaded afterwards. Options:
  - `INSECURE=1` checks the plain-HTTP path (one CPU thread: whole photos refused, a small crop
    allowed);
  - `STYLE=natural` checks the slower model;
  - `CROP` sets the side of the crop (0 to 1).

  Against the dev server, start Vite on 127.0.0.1 so that `immich.test` reaches it:
  `__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS=immich.test npx vite --port 5180 --host 127.0.0.1`
  (in `apps/editor`), then use `IMMICH_URL=http://127.0.0.1:5180`.

## Immich 4.0

[docker-compose.immich4.yml](docker-compose.immich4.yml) swaps in Immich 4.0.1's images (server,
Postgres 19, Valkey). Run it as its own project, so its volumes stay apart from the 3.4 stack's, with
Immich's security headers on (4.0's default, and what real installs run), and the gateway in front:

```sh
export COMPOSE_FILE=e2e/docker-compose.immich.yml:e2e/docker-compose.immich4.yml   # ; on Windows
export COMPOSE_PROJECT_NAME=immich-raw-e2e-v4 IMMICH_HELMET_FILE=true E2E_GATEWAY_PORT=8094
export E2E_FRONT=gateway IMMICH_URL=http://127.0.0.1:8094
docker compose --profile gateway up -d --build immich-server database redis gateway
node e2e/seed.mjs <samples-dir>
node e2e/culler-up.mjs                # optional; smoke.mjs counts its 502s as console errors
node e2e/smoke.mjs <out-dir>
docker compose down -v                # delete everything
```

`culler-up.mjs` and `cull.mjs` follow `COMPOSE_FILE` and `COMPOSE_PROJECT_NAME`. The proxy (port 8088)
works on 4.0 too, without `E2E_FRONT`.

**Upgrading a 3.4 stack.** Postgres 19 can't open the 3.4 stack's database. To check an upgrade on
the same data, copy the 3.4 project's volumes (`<project>_library`, `<project>_postgres`) into a new
project's and start it with only the server image changed (Immich 4.0 accepts the Postgres 14 image):
an override with just the `immich-server` part of `docker-compose.immich4.yml`.

## Browsers

`smoke.mjs`, `export.mjs`, `cull.mjs`, `probe-copies.mjs`, `probe-history.mjs`, `probe-sidecar.mjs`
and `probe-non-raw.mjs` launch the browser with [browser.mjs](browser.mjs), which renders on the GPU:

- **Windows:** Microsoft Edge (`BROWSER_CHANNEL` picks another) on Direct3D 11.
- **Linux:** Playwright's Chromium (or `BROWSER_CHANNEL`), headless on EGL, without `DISPLAY` and
  `WAYLAND_DISPLAY`. With them, Chromium falls back to software rendering and the first slider
  times out.
- `HEADED=1` shows the window.

## Screenshots

`node e2e/screenshots.mjs [section ...]` takes the pictures of the guides in `docs/`, into
`docs/images/<section>/`. The sections are getting-started, editing, upright, heal, masks, polygon, workflow,
scopes, copies, export, upscale, dng, stacking, cull, mobile and readme (the README's pictures,
each on another photo); without any, it takes them all.

- **Where:** the try-it demo with `--profile culler`. The screenshots are of its photos, so it
  needs them (the test Immich here gets them with `node deploy/demo/fetch-photos.mjs <dir>` and
  `node e2e/seed.mjs <dir>`), and the bursts and the culler. Built from a checkout:
  `DEMO_PORT=8091 docker compose -f deploy/demo/compose.yml -f deploy/demo/compose.build.yml -p immich-raw-demo-test --profile culler up -d --build`,
  then `IMMICH_URL=http://127.0.0.1:8091 node e2e/screenshots.mjs`. Without the bursts the
  stacking and cull sections are skipped.
- **GPU:** the browser uses the GPU through Direct3D on Windows and Vulkan on Linux. Rendered in
  software instead, the editor is too slow for the script's timeouts.
- **Downloads:** the AI mask and upscale models and the Fujifilm looks download once, into the
  browser profile in `e2e/out/screenshots-profile`.
- **What it changes:** it resets `venice-dawn` and saves an edit of it, makes the albums
  "immich-raw samples" and "immich-raw bursts" if missing, and stacks the bursts, then takes the
  stacks apart again. It also turns off Immich's check for new versions, whose notice would cover
  the pages.
- **When a section fails:** the page it stopped on is saved as
  `e2e/out/screenshots-failed-<section>.png`. Rendering large RAWs needs a lot of memory; on a
  busy computer a section can fail and simply needs to run again.

## Stop and reset

```sh
docker compose -f e2e/docker-compose.immich.yml stop      # pause, keeps the data
docker compose -f e2e/docker-compose.immich.yml down -v   # delete the instance and all its data
```
