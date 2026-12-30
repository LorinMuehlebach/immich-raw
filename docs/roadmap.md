# Roadmap

What comes next, in the planned order, with what stands in the way. Small fixes for limits users
already hit come first, then finishing culling, then the next big editor features.

Every feature that changes how a saved edit renders follows the edit version rules in
[CLAUDE.md](../CLAUDE.md): a new recipe field that is absent in old edits means "off", so old edits
look the same without a version bump.

| # | Feature | Size | State |
|---|---|---|---|
| 1 | [Lightroom Depth Range import](#1-lightroom-depth-range-import) | S | done |
| 2 | [Filmstrip and stack window for every photo](#2-filmstrip-and-stack-window-for-every-photo) | S | done |
| 3 | [Cull a whole day or album](#3-cull-a-whole-day-or-album) | M | done from the filmstrip; from Immich's pages planned |
| 4 | [Auto cull: documents, screenshots, no subject](#4-auto-cull-documents-screenshots-no-subject) | L | planned |
| 5 | [Spot removal, healing and red eye](#5-spot-removal-healing-and-red-eye) | L | done; Lightroom import planned |
| 6 | [Panorama merge](#6-panorama-merge) | XL | later |
| 7 | [Export: Content Credentials and wide-gamut AVIF and JPEG XL](#7-export-content-credentials-and-wide-gamut-avif-and-jpeg-xl) | M | later |

## 1. Lightroom Depth Range import

Done: Lightroom's Depth Range masks import with their range and Smoothness
([Lightroom import](lightroom.md)).

## 2. Filmstrip and stack window for every photo

Done: the filmstrip lists every photo, a RAW and its camera JPEG as one item, and the stack window
opens any shot in the editor ([Workflow → Filmstrip](workflow.md#filmstrip)).

## 3. Cull a whole day or album

Done from the editor: **Cull…** in the filmstrip opens every photo of the album or person, or of
the day, in the cull view without selecting them (up to 5000; [cull.md](cull.md)).

Still planned: the same from Immich's own pages, a button on an album page and on a day in the
timeline next to **Cull with immich-raw**, opening `/immich-raw/cull?album=…` or `?day=…`.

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

Done: Heal, Clone, Remove (AI) and Red Eye ([Editing → Spot removal](editing.md#spot-removal)), in
the recipe's optional `spots` list, so old edits look the same.

Still planned: **Lightroom import** of spot removal and red eye from the XMP. Lightroom's spots
are circles and brush strokes with a source; the editor's are circles, so brush strokes need a
chain of circles or a new spot shape.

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
  Blur ([Masks](masks.md)), [AI Denoise](editing.md#ai-denoise).
- The [cull view](cull.md) with marks for deletion, review and trash, and Auto cull: stacks, best
  pick and marks in one step.
- [Spot removal](editing.md#spot-removal), Lightroom Depth Range import, the filmstrip for every
  photo, and **Cull…** from the filmstrip (items 1, 2, 3 and 5 above).
