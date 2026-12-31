# immich-raw

Lightroom-style RAW editing and culling for [Immich](https://immich.app), right in your browser.

![The editor on a Canon RAW of Table Mountain: Auto tone, a little clarity, dehaze and vibrance](docs/images/readme/editor.jpg)

immich-raw adds these two buttons to Immich, among others:

- **Edit RAW** (or the D key) in the photo viewer opens the RAW file in a full photo editor. **Save
  to Immich** puts the result back as a JPEG, stacked with the original. The RAW is never changed,
  and the edit and its history are stored with it, so you can reopen the photo later and carry on.
- **Cull with immich-raw** in the selection bar opens the photos you selected in a cull view. Go
  through a shoot by key, let **Auto cull** stack the bursts and pick the best of each, compare
  shots side by side, and clear out what isn't worth keeping.

No Immich? The editor also runs on its own as **RAW editor**: open a RAW from your device, edit it
and export it, all in the browser ([without Immich](docs/standalone.md)).

It's an unofficial add-on: a small web app you run next to your own Immich. It isn't affiliated with
Immich or Adobe. Tested with Immich 3.4.0 and 4.0.1 in Chromium-based browsers (Chrome, Edge); it also works on
phones and tablets. Both pages link to this manual: **?** at the top right.

## Try it

**In the browser, without installing anything:** https://lorinmuehlebach.github.io/immich-raw/ is
the editor without Immich. Add a RAW from your device; it stays in the browser
([RAW editor without Immich](docs/standalone.md)).

**With Immich:** a throwaway Immich with immich-raw and eight RAW photos, with nothing but Docker:

```sh
docker compose -f oci://ghcr.io/lorinmuehlebach/immich-raw-demo up -d
```

Open http://localhost:8088 and log in as `admin@example.com` / `raw-editor-e2e`. Add
`--profile culler` for Auto cull, with bursts to try it on. On Windows, other ports and removing
it again: [deploy/demo/](deploy/demo/README.md).

## A tour

| | |
|---|---|
| ![Classic Chrome on a foggy sunrise](docs/images/readme/film-look.jpg) | ![The AI sky mask on a lighthouse, the sky darker and bluer](docs/images/readme/sky-mask.jpg) |
| **[Edit like in Lightroom](docs/editing.md):** tone, colour, curves, film looks, lens corrections, Guided Upright, crop. | **[Masks](docs/masks.md):** gradients, brush, polygon, colour ranges, and AI masks for sky, subject, people, landscape and objects. |
| ![A night scene: brighter, the shadows up, the lamps' highlights down](docs/images/readme/night.jpg) | ![AI Upscale: the plain and the AI enlargement of a kitten's fur](docs/images/readme/upscale.jpg) |
| **Recover a night shot** from the RAW's whole range: highlights, shadows, white balance. | **[AI Upscale](docs/upscale.md)** in the browser, with a preview of a detail. |
| ![Auto cull: every shot of every stack with its verdict](docs/images/cull/open-stacks.jpg) | ![The waveform of a sunset](docs/images/workflow/waveform.jpg) |
| **[Cull a shoot](docs/cull.md):** Auto cull stacks the bursts, picks the best and sets the weak shots aside. | **[Workflow](docs/workflow.md):** scopes, before/after, history, snapshots, virtual copies, presets. |

## Culling: sort a shoot

After a shoot you have bursts, re-takes and a few misses. The cull view sorts them in Immich's own
photos: what you decide there becomes Immich stacks, tags, ratings and trash.

1. **Select** the photos in Immich (the first one's check mark, then Ctrl+A or Shift-click) and
   click **Cull with immich-raw** in the selection bar.
2. **✦ Auto cull** (with the optional [culler](docs/culler.md)) stacks bursts and re-takes, picks
   the best shot of each stack and marks photos too dark, too bright or too blurred to keep. Each
   shot gets its verdict: **★** best, **◐** runner-up, **±** bracket, or a red label with why it was
   set aside, for example **≋ not sharp · 45 %**. **≈** marks a close call.
3. **Look through it:** ← → from stack to stack, ↑ ↓ through a stack's shots, **Space** for the
   loupe, **C** to compare, **Z** to zoom in on both shots, **J** for clipping.
4. **Disagree** where you like: **B** makes a shot the best, **O** takes it out of its stack,
   Ctrl+G stacks photos by hand.
5. **Save to Immich** keeps it all. Nothing reaches Immich before that, and **Undo** takes a saved
   Auto cull back.

Picks, rejects, stars and marks for deletion (P, X, 0–5, D) go to Immich straight away, with or
without the culler. The whole guide, with every key and filter: [The cull view](docs/cull.md).

![Compare: the best shot of a burst next to one set aside as not sharp, with what was measured on both](docs/images/cull/compare.jpg)

## Features

Each feature has a guide with screenshots.

- **[Edit from Immich and save back](docs/getting-started.md):** the Edit RAW button, a JPEG of
  your edit stacked with the RAW (in front of it, or behind it) with its date, location, albums,
  tags and rating, and the edit kept for later. JPEGs, HEICs and other photos without a RAW can be
  edited too, with a warning that they won't come out as well. HEICs open at full size with their
  Display P3 colours where the device decodes HEVC (Safari; Chrome and Edge on most hardware).
- **[Without Immich](docs/standalone.md):** the editor as a static site (GitHub Pages, or your
  own): RAWs and photos opened from your device stay in the browser, with their edits, stars and
  picks; Export downloads them.
- **[Lightroom-style editing](docs/editing.md):** white balance (with Auto), tone, Auto tone, profiles
  (including Fujifilm film looks and your own `.cube` LUTs), curves, Color Mixer, Color Grading,
  sharpening and noise reduction, lens corrections (Lensfun and the DNG's own), transform and Guided
  Upright, vignette, grain and AI Lens Blur, crop, and spot removal (heal, clone, AI remove and red
  eye).
- **[Masks](docs/masks.md):** linear and radial gradients, brush, polygon and lasso, colour and
  luminance ranges, depth ranges, and AI masks: subject, sky, background, people and their parts,
  landscape, objects. Edges can be grown, feathered and smoothed.
- **[Workflow](docs/workflow.md):** histogram, waveform and vectorscope, clipping, before/after,
  zoom to 800 % with a navigator, a history kept with the edit, snapshots, virtual copies, presets,
  copy and paste, a filmstrip and keyboard shortcuts.
- **[Lightroom import](docs/lightroom.md):** your Lightroom edits come along. A RAW's XMP sidecar
  in Immich is offered when you first open it: tone, colour, curves, detail, lens corrections,
  transform, effects, the crop and masks (AI masks are found again). Lightroom `.xmp` presets
  import too.
- **[Export](docs/export.md):** JPEG, PNG, TIFF, WebP, AVIF or JPEG XL in sRGB, Display P3,
  Adobe RGB or ProPhoto RGB, 8 or 16 bits, at a size of your choice, with sharpening, a text or
  logo watermark, metadata and file name settings; one photo, a whole album, or the photos selected
  in Immich.
- **[AI Upscale](docs/upscale.md):** 2× or 4× larger in the browser, with a preview of a detail.
- **[AI Denoise](docs/editing.md#ai-denoise)** in the Detail panel: darktable's raw denoiser,
  with a preview of a detail first, then computed once per photo in the browser and kept, part of
  the edit and of every export.
- **[Cull view](docs/cull.md):** look through photos selected in Immich, or a whole album or day
  from the editor's filmstrip (grid, loupe, compare with zoom, histogram and clipping), pick,
  reject, star, keep and mark them by key. **Auto cull**
  stacks bursts, picks the best and marks photos to delete in one step, as a preview to save to
  Immich ([in short](#culling-sort-a-shoot)).
- **[Stacking and best pick](docs/stacking.md)** (optional culler): the same from the editor's
  filmstrip, and for new uploads by itself. Exposure brackets are kept whole, close calls marked.
- **[Geotagging](docs/geotag.md):** positions for photos selected in Immich from GPS tracks (GPX,
  KML, TCX), with the camera's time zone and clock taken into account.
- **[HDR](docs/hdr.md):** merge an exposure bracket into one HDR DNG, aligned and deghosted, stacked
  in front of the bracket; or bring out the range of a single RAW.
- **[JPEG XL DNGs](docs/editing.md#dngs-compressed-with-jpeg-xl)** from recent Samsung and Apple phones
  (DNG 1.7) open like any other DNG, decoded in the browser.
- **[Convert to DNG](docs/dng.md):** replace a RAW with a lossless or a much smaller lossy DNG.
- **[Phones and tablets](docs/mobile.md):** a touch layout. With Immich installed as an app from the
  browser, the editor opens in its window too.
- **[MCP server](services/editor-mcp/README.md)** (optional): lets an AI agent edit and cull photos
  in Immich with an Immich API key. Its edits show up in the editor like your own.

**Your photos stay with you:** decoding, editing, AI masks, AI Denoise and AI Upscale run in your browser, and
only the optional culler looks at photos, on your own server ([Under the hood](docs/under-the-hood.md)).

## Installation

You need:
- Immich 3.4.x or 4.0.x, run with Docker Compose;
- HTTPS or plain HTTP (over HTTPS the browser keeps recently opened RAWs, and AI Upscale can do
  whole photos);
- a browser with WebGL2, and about 2 GB of memory in the tab for the largest RAWs.

**Quick setup:** one container goes in front of Immich, on Immich's port. It serves the editor and
passes everything else to Immich, adding the buttons on the way.

1. In the `docker-compose.yml` you run Immich with, add the immich-raw service:

   ```yaml
     immich-raw:
       container_name: immich_raw
       image: ghcr.io/lorinmuehlebach/immich-raw:latest
       ports:
         - '2283:80'
       depends_on:
         - immich-server
       restart: always
   ```

2. In the same file, take the port away from `immich-server`: remove or comment out its `ports:` lines.
3. Run `docker compose up -d`.

Port 2283 now leads to immich-raw, which passes everything on to Immich. The
[installation guide](docs/installation.md) covers the rest: reverse proxies, your own nginx or Caddy,
the userscript (immich-plugin-loader's), the optional culler, updating, building the images and
uninstalling.

## Development

`npm install`, `npm run build`, then a throwaway Immich in Docker to test against:
[Development](docs/development.md) has the commands, the tests and the project layout. What comes
next: the [roadmap](docs/roadmap.md).

## Licence

immich-raw is licensed under the GNU Affero General Public License v3.0 ([LICENSE](LICENSE)).

It includes third-party components such as LibRaw, Little CMS, libjpeg, Svelte, jSquash and the
Lensfun database. They are listed with their licences in
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md), and the full texts are in [licenses/](licenses/).
The editor links to all of it from the ⓘ button in its header.

This product includes DNG technology under license by Adobe. immich-raw is not affiliated with
Immich, Adobe or LibRaw.

**The photos** in the screenshots and the demo are shared by their authors under free licences:
Greg Zaal and Rico Cilliers ([Poly Haven](https://polyhaven.com), CC0), and wrjfoto, dqpcoxeas,
Yannic (mino) and Benjamin (piratenpanda) on [discuss.pixls.us](https://discuss.pixls.us)
([CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)). Which photo is whose:
[deploy/demo/ → The photos](deploy/demo/README.md#the-photos). Screenshots that show a CC BY-SA
photo are under CC BY-SA 4.0 too.

## How it was made

immich-raw was created using Claude AI tools (Claude Code by Anthropic).
