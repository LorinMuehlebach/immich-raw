# Roadmap

What comes next, in the planned order, with what stands in the way. Small fixes for limits users
already hit come first, then finishing culling, then the next big editor features.

Every feature that changes how a saved edit renders follows the edit version rules in
[CLAUDE.md](../CLAUDE.md): a new recipe field that is absent in old edits means "off", so old edits
look the same without a version bump.

| # | Feature | Size | State |
|---|---|---|---|
| 1 | [Lightroom Depth Range import](#1-lightroom-depth-range-import) | S | planned |
| 2 | [Filmstrip and stack window for every photo](#2-filmstrip-and-stack-window-for-every-photo) | S | planned |
| 3 | [Cull a whole day or album](#3-cull-a-whole-day-or-album) | M | planned |
| 4 | [Auto cull: documents, screenshots, no subject](#4-auto-cull-documents-screenshots-no-subject) | L | planned |
| 5 | [Spot removal, healing and red eye](#5-spot-removal-healing-and-red-eye) | L | planned |
| 6 | [Panorama merge](#6-panorama-merge) | XL | later |
| 7 | [Export: Content Credentials and wide-gamut AVIF and JPEG XL](#7-export-content-credentials-and-wide-gamut-avif-and-jpeg-xl) | M | later |

## 1. Lightroom Depth Range import

The editor has Depth Range masks, but [Lightroom import](lightroom.md) still leaves Lightroom's
out.

- Read Lightroom's depth range (a range mask of `Type` 3, skipped now in
  `packages/xmp/src/masks.ts`) and map its range and feather onto the editor's Range and
  Smoothness.
- Lightroom's depth comes from the iPhone's depth map, the editor's from its AI model, so the range
  may need widening a little. Check it on a photo with both.
- Done when: an XMP with a Depth Range mask imports with no "not supported" note, with a test and
  the line removed from [lightroom.md](lightroom.md).

## 2. Filmstrip and stack window for every photo

The filmstrip lists RAWs only, and the stack window opens only RAWs in the editor
([editing.md](editing.md), [culler.md](culler.md#known-limits)), though JPEGs and other photos can
be edited now.

- List every photo of a day in the filmstrip, a RAW and its camera JPEG as one item (as in the cull
  view), and open any of them from the stack window.
- Done when: a day of JPEGs from a phone can be edited one after the other from the filmstrip, and
  both limits are gone from the manuals.

## 3. Cull a whole day or album

The cull view only opens Immich's selection ([cull.md](cull.md#limits)). Selecting a big shoot by
hand is slow.

- Open it from an album page and a day in Immich's timeline (a button next to **Cull with
  immich-raw**), and from the editor's filmstrip, by address: `/immich-raw/cull?album=…`,
  `?day=…`.
- Load the photos page by page, as for a large selection now.
- Done when: an album of 2000 photos opens in the cull view without selecting them.

## 4. Auto cull: documents, screenshots, no subject

The last step of the culling plan. Auto cull marks photos that are too dark, too bright or
unsharp; a receipt, a screenshot or a pocket shot isn't found yet.

The ground rules stay: the culler only *marks* (tags `Culling/Delete?/…`), trashing happens after
a review, `Culling/Keep` and favourites and photos with stars are never marked, and marks aim at
95 % precision: unclear photos are left alone.

- **Step 0, a labelled set:** about 200 real photos labelled keep, document, screenshot, receipt,
  no subject, to set the thresholds and count false marks before anything is on by default.
- **Screenshots** from metadata: no camera, PNG, a screen's size.
- **Documents:** CLIP, which the culler already runs, compares each photo with junk labels
  (document, receipt, whiteboard, screen, QR code, floor, pocket, finger) and keep labels. The text
  embeddings are computed once and kept as constants.
- **No subject** only when there is almost no detail, nothing is detected and CLIP agrees.
- A setting per category under **⚙**: off, mark for deletion, or archive / put in an album
  "Documents" instead.
- Risk: menus, posters and signs taken as documents. Keep labels for them, and check the set.
- Done when: the labelled set reaches 95 % precision per category, and the cull view's filters
  and the review show the new reasons.

## 5. Spot removal, healing and red eye

The biggest editing feature Lightroom has that the editor doesn't, and Lightroom import skips it.

- **Heal and clone:** spots as circles or brush strokes, each with a source the editor picks and
  the user can move. Heal matches the source's colour and brightness to the spot's edge; clone
  copies it as it is. Rendered on the GPU in the pipeline, before masks.
- **Remove (AI):** an inpainting model in the ONNX worker the AI masks already use, downloaded
  once after asking, like Denoise. MI-GAN (about 30 MB) for speed, LaMa if it looks clearly better;
  check licences first. The result is cached per spot, so the photo doesn't run the model again on
  every change.
- **Red eye:** find the pupil in a circle, take out the red.
- **Recipe:** a new optional `spots` list; absent means none, so old edits look the same without a
  version bump. Spots follow crop, rotation and transform like masks.
- **Lightroom import** of spot removal and red eye from the XMP.
- Risk: a removal that runs the model must render the same on export as in the preview: render it
  at full size once, then scale for the preview.

## 6. Panorama merge

Next to [HDR](hdr.md): select the shots in Immich, get one DNG stacked in front of them.

- Find matching points between neighbouring shots, project onto a cylinder or a sphere, find seams
  that don't cut through moving things, blend across them.
- Merge before demosaicing where possible, as HDR does, so the result is still a RAW to edit.
- Size: a 10-shot panorama of 24 MP shots is far larger than one photo; it needs to run in tiles
  to stay within a browser's memory.
- Later because it's the largest item here and fewer photos need it.

## 7. Export: Content Credentials and wide-gamut AVIF and JPEG XL

- **Content Credentials (C2PA).** Signing an export needs a C2PA manifest (JUMBF in JPEG APP11
  segments), a hash of the file and a signature with an X.509 certificate. A self-signed
  certificate shows as an unknown signer, so this needs a certificate the user brings, or signing
  on a server.
- **More bits and spaces for AVIF and JPEG XL.** jSquash's JPEG XL encoder takes 8-bit sRGB only.
  Its AVIF encoder takes 10 and 12 bits, but Adobe RGB and ProPhoto have no colour code there and
  would need an ICC profile added to the file's item properties.

## Smaller items

Taken along when working nearby:

- **Lens Blur:** a blurred foreground doesn't spread over a sharp subject behind it, so its edges
  stay crisp.
- **HDR:** alignment finds shifts only; a hand-held bracket that turned doubles towards the
  corners.
- **Culler:** faces under 40 px get no eyes verdict and no smile.

## Done

Built from earlier plans, with their guides:

- Installed app, your own `.cube` LUTs, preset Amount, Copy image and Share
  ([Export](export.md)), DNG lens shading, [geotagging](geotag.md), Depth Range masks and Lens
  Blur ([Masks](masks.md)), [AI Denoise](upscale.md).
- The [cull view](cull.md) with marks for deletion, review and trash, and Auto cull: stacks, best
  pick and marks in one step.
