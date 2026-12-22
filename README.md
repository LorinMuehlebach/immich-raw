# immich-raw

Lightroom-style RAW editing for [Immich](https://immich.app), right in your browser.

immich-raw adds two things to Immich:

- **Edit RAW** in Immich's photo viewer opens the RAW file in a full photo editor. When you save,
  the edited photo goes back into Immich as a JPEG, stacked on top of the original. The RAW file
  itself is never changed, and the edit settings are stored with it, so you can reopen the photo
  later and carry on where you left off.
- **Cull with immich-raw** in Immich's selection bar opens the photos you selected in a cull view:
  go through a shoot by key, let **Auto cull** stack the bursts and pick the best of each, compare
  shots side by side, and clear out what isn't worth keeping ([Culling](#culling-sort-a-shoot)).

Both pages link to this manual: **?** at the top right.

It's an unofficial add-on: a small web app you run next to your own Immich. It isn't affiliated with
Immich or Adobe. Tested with Immich 3.4.0 in Chromium-based browsers (Chrome, Edge); it also works on
phones and tablets.

![The editor](docs/images/getting-started/editor.jpg)

## Culling: sort a shoot

After a shoot you have bursts, re-takes and a few misses. The cull view is where you sort them, in
Immich's own photos: what you decide there are Immich stacks, tags, ratings and its trash. The
pictures below are of the [demo](#try-it) with its bursts. The full guide, with every key:
[The cull view](docs/cull.md).

### 1. Select the photos and open the cull view

Select photos in Immich, in the timeline, an album or a person's page (click the first one's check
mark, then Ctrl+A for all, or Shift-click for a range). Click **Cull with immich-raw** (an image
with a check mark) in the selection bar. The cull view opens with every selected photo; a stack
selected in Immich comes whole.

![Photos selected in Immich, the Cull with immich-raw button outlined](docs/images/cull/immich-select.jpg)

A RAW, its camera JPEG and the editor's JPEGs of it are one item in the cull view: whatever you
decide goes on all of its files.

### 2. Auto cull

With the optional [culler](docs/culler.md) running next to Immich, click **✦ Auto cull**. In one
step it:

- **stacks bursts and re-takes:** shots taken close together that look alike (it compares the
  images, not just the times); exposure brackets get a stack of their own and stay whole;
- **picks the best of each stack:** it sets aside the shots that are clearly darker or brighter
  than the best, less sharp, or with closed eyes (not eyes shut while laughing), then picks among
  the rest by smiles, sharpness, exposure, open eyes and (when its model is installed) how good the
  photo looks;
- **marks photos to delete:** too dark, too bright or unsharp to save, single photos too.

Each photo then carries its verdict: **★** best, **◐** runner-up, **±** bracket, and a red label
with why a shot was set aside, for example **≋ not sharp · 39 %** (39 % of the best's fine detail)
or **☀ lighting · +1.7 EV**. **≈** next to the star marks a *close call*: the next shot was nearly
as good, worth a look of your own.

![The cull view after Auto cull: the preview bar, three stacks shown as piles, the first stack open in its column](docs/images/cull/preview.jpg)

**Nothing goes to Immich yet.** Auto cull is a preview: the bar above the photos asks **Save these
stacks to Immich?** You look through it, fix what you disagree with (steps 3 to 6), then **Save to
Immich** stacks, tags and marks the photos exactly as shown. **Discard** goes back to the photos as
they are in Immich.

**⚙** next to Auto cull sets what it takes into account, among them how alike two shots must be to
go in one stack (0.92; higher stacks only near-identical shots) and whether to set aside photos its
aesthetic model scores as uninteresting.

![Auto cull's options under ⚙](docs/images/cull/options.jpg)

### 3. Go through the photos and stacks

A stack takes one place in the grid: a pile in its own colour, showing its best shot and its place
("▣ 2/5"). **← →** go from photo to photo, a whole stack at a time. On a stack, the column on the
left lists its shots, best first, and **↑ ↓** go through them. **Space** opens the photo large (the
loupe), with the brightness histogram and the verdict with what was measured on the right; Space
again goes back to the grid.

![The loupe on the third shot of a stack: the stack's shots on the left, the histogram and the verdict on the right](docs/images/cull/loupe.jpg)

**J** shows what's clipped on the photo: red blown, blue black.

![J on the shot set aside for its lighting: the grass and the roof are blown](docs/images/cull/clipping.jpg)

### 4. Compare and check the details

**C** shows two shots side by side, at the same size. In a stack the best stays on the left (◧,
orange in the column) and ↑ ↓ change the shot on the right (◨, blue); **R** compares against the
shot on the right instead. Under both photos is everything Auto cull weighed: the verdict, the
close call or the best's lead, sharpness and what it was measured on, exposure against the best,
blown highlights, crushed shadows, eyes and smiles. The measurement a shot lost on is in red.

![Compare: the best on the left, a shot set aside as not sharp on the right, with the analysis of both](docs/images/cull/compare.jpg)

**Z**, or a click on the photo, zooms in 3× at that point, on both photos, using Immich's full-size
image. The zoom stays on, at the same spot, while you go through the shots with ↑ ↓.

Every face Auto cull looked at gets a close-up, with how open its eyes are, **closed** in red or
**laughing**. A click on a close-up, or **F**, zooms in on that face's eyes; F again goes to the
next face. Go through the burst with ↑ ↓ and the zoom stays on the same person.

![Zoomed in on both shots: the one on the right is clearly softer](docs/images/cull/zoom.jpg)

### 5. Disagree with it

- **★ Make best** (B) puts the shot on show in front of its stack. The culler keeps your choice on
  later runs.
- **Take out** (O) takes a shot out of its stack; **Unstack** (Ctrl+Shift+G) takes the whole stack
  apart. Auto cull leaves those photos alone from then on.
- **Stack by hand:** Ctrl-click (⌘-click) or Shift-click photos, then **▣ Stack** or Ctrl+G.
- **P** or **U** on a shot set aside takes the verdict back, for good.

![Two single photos chosen with Ctrl-click: ▣ Stack makes them one stack](docs/images/cull/chosen.jpg)

**S** (**Open stacks**) shows every shot of every stack in the grid, each with its place and
verdict, to see all of Auto cull's decisions at once.

![Open stacks: every shot in the grid with its verdict](docs/images/cull/open-stacks.jpg)

### 6. Decide, then clear out

Your own decisions work with or without Auto cull, and go to Immich straight away:

| Key | |
|---|---|
| P / X / U | Pick (Immich favourite), reject, neither |
| 0–5 | Stars |
| K | Keep: never marked for deletion |
| D | Mark for deletion, or take a mark off |
| Delete | Move to Immich's trash (asks first) |
| Tab | The next photo nothing was decided about |

Ctrl-click or Shift-click several photos first and the keys act on all of them.

The filters along the top narrow the photos down: **Unreviewed**, **Picked**, **Rejected**,
**Marked for deletion**, **Kept**, and with the culler **Close calls** (the stacks worth a look) and
**Set aside by AI**.

![Set aside by AI: only the shots Auto cull set aside, each with why](docs/images/cull/set-aside.jpg)

**Marked for deletion** lists your marks first, then the culler's, each with what was measured.
**Move all … shown to trash…** trashes the list after asking (K on a photo first keeps it out), and
**Undo trash** brings them back; they also stay in Immich's trash (30 days by default).

### 7. Save, or take it back

**Save to Immich** keeps the preview: the stacks become Immich stacks with the best in front, and
the verdicts become tags under `Culling/` (`Best`, `Runner-up`, `Rejected/Blur`, `Close call`…), so
they show and can be searched everywhere in Immich. **Undo** takes back the
last saved Auto cull, then the one before it. **Remove AI stacks** takes every stack Auto cull made
on these photos apart again.

**Without the culler** the cull view still does steps 1, 3, 4 and 6 and stacking by hand; Auto cull,
its verdicts and its analysis need the culler
([installation](docs/installation.md#optional-the-culler-auto-stack-and-best-pick); the demo has it
with `--profile culler`). The culler runs on your own server, next to Immich, and looks at Immich's
previews and your RAW files there: [how it decides](docs/culler.md#how-it-decides).

## Features

Each feature has a guide with screenshots.

- **[Edit from Immich and save back](docs/getting-started.md):** the Edit RAW button, a JPEG of
  your edit stacked with the RAW (in front of it, or behind it) with its date, location, albums,
  tags and rating, and the edit kept for later. JPEGs and other photos without a RAW can be edited
  too, with a warning that they won't come out as well.
- **[Lightroom-style editing](docs/editing.md):** white balance (with Auto), tone, Auto tone, profiles
  (including Fujifilm film looks), curves, Color Mixer, Color Grading, sharpening and noise
  reduction, lens corrections (Lensfun), transform and Guided Upright, vignette and grain, crop.
- **[Masks](docs/masks.md):** linear and radial gradients, brush, polygon and lasso, colour and
  luminance ranges, and AI masks: subject, sky, background, people and their parts, landscape,
  objects. Edges can be grown, feathered and smoothed.
- **[Workflow](docs/workflow.md):** histogram, waveform and vectorscope, clipping, before/after,
  zoom to 800 % with a navigator, history, snapshots, virtual copies, presets, copy and paste, a filmstrip, keyboard
  shortcuts, and [Lightroom import](docs/lightroom.md) of XMP sidecars and presets.
- **[Export](docs/export.md):** JPEG, PNG, TIFF, WebP, AVIF or JPEG XL in sRGB, Display P3,
  Adobe RGB or ProPhoto RGB, 8 or 16 bits, at a size of your choice, with sharpening, a text or
  logo watermark, metadata and file name settings; one photo, a whole album, or the photos selected
  in Immich.
- **[AI Upscale and Denoise](docs/upscale.md):** 2× or 4× larger, or noise removed at the same
  size, in the browser, with a preview of a detail.
- **[Stacking and best pick](docs/stacking.md)** (optional culler): bursts and re-takes stacked
  with the best shot in front, the others tagged with why they lost, exposure brackets kept whole
  and close calls marked; from the editor or from Immich's selection.
- **[Cull view](docs/cull.md):** look through photos selected in Immich (grid, loupe, compare
  with zoom, histogram and clipping), pick, reject, star, keep and mark them by key. **Auto cull**
  stacks bursts, picks the best and marks photos to delete in one step, as a preview to save to
  Immich; a stack is one place (↑ ↓ through its shots), and stacks can be taken apart or made by
  hand. Then review and trash what's marked ([walkthrough](#culling-sort-a-shoot)).
- **[Geotagging](docs/geotag.md):** positions for photos selected in Immich from GPS tracks (GPX,
  KML, TCX), with the camera's time zone and clock taken into account.
- **[HDR](docs/hdr.md):** merge an exposure bracket into one HDR DNG, aligned and deghosted, stacked
  in front of the bracket; or bring out the range of a single RAW.
- **[Convert to DNG](docs/dng.md):** replace a RAW with a lossless or a much smaller lossy DNG.
- **[Phones and tablets](docs/mobile.md):** a touch layout.

Your photos stay with you: decoding, editing, AI masks and AI Upscale run in your browser, and only
the optional culler looks at photos on your own server ([Under the hood](docs/under-the-hood.md)).

## Lightroom import

Your Lightroom edits come along. When you open a RAW you haven't edited yet and Immich has its
Lightroom XMP sidecar, the editor offers to apply the settings, including:
- white balance, tone, the profile, curves, Color Mixer and B&W, and Color Grading;
- Calibration, Detail, Lens Corrections, Transform, Effects and the crop;
- masks, with AI masks found again in the photo.

Lightroom `.xmp` presets can be imported too.

The sidecar has to reach Immich together with the RAW:
- **Bring it along:** the Immich CLI, immich-go and external libraries.
- **Leave it behind:** Immich's web upload, its phone app and the Lightroom plugins for Immich.

[Lightroom import](docs/lightroom.md) explains what comes across, and gives the steps for each way of
getting your photos and sidecars into Immich.

## Try it

A throwaway Immich with immich-raw and five sample RAWs, with nothing but Docker. Start it straight
from the registry (macOS, Linux):

```sh
docker compose -f oci://ghcr.io/lorinmuehlebach/immich-raw-demo up -d
```

Or download its compose file first. Use this on Windows with Docker Desktop, where the `oci://`
command currently fails, and with older Docker Compose versions:

```sh
curl -fsSLO https://raw.githubusercontent.com/LorinMuehlebach/immich-raw/main/deploy/demo/compose.yml
docker compose -f compose.yml up -d
```

In PowerShell, write `curl.exe` instead of `curl`.

Open http://localhost:8088 (or `http://<this computer's address>:8088` on a phone) and log in as
`admin@example.com` / `raw-editor-e2e`. Add `--profile culler` for auto-stacking, with bursts to try
it on. Settings, limits and removing it: [deploy/demo/](deploy/demo/README.md).

## Installation

You need:
- Immich 3.4.x, run with Docker Compose;
- HTTPS or plain HTTP (over HTTPS the browser keeps recently opened RAWs, and AI Upscale can do
  whole photos);
- a browser with WebGL2, and about 2 GB of memory in the tab for the largest RAWs.

**Quick setup:** one container goes in front of Immich, on Immich's port. It serves the editor and
passes everything else to Immich, adding the Edit RAW button on the way.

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
the userscript (immich-plugin-loader's), the optional culler, updating, building the images and uninstalling.

## Development

`npm install`, `npm run build`, then a throwaway Immich in Docker to test against:
[Development](docs/development.md) has the commands, the tests and the project layout.

## Licence

immich-raw is licensed under the GNU Affero General Public License v3.0 ([LICENSE](LICENSE)).

It includes third-party components such as LibRaw, Little CMS, libjpeg, Svelte, jSquash and the
Lensfun database. They are listed with their licences in
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md), and the full texts are in [licenses/](licenses/).
The editor links to all of it from the ⓘ button in its header.

This product includes DNG technology under license by Adobe. immich-raw is not affiliated with
Immich, Adobe or LibRaw. The sample photos in the screenshots are from
[raw.pixls.us](https://raw.pixls.us) (CC0).

## How it was made

immich-raw was created using Claude AI tools (Claude Code by Anthropic).
