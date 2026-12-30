# Roadmap

What comes next, in the planned order, with what stands in the way. Everything already built is
described in the [README](../README.md#features) and the guides in this folder.

Every feature that changes how a saved edit renders follows the edit version rules in
[CLAUDE.md](../CLAUDE.md): a new recipe field that is absent in old edits means "off", so old edits
look the same without a version bump.

| # | Feature | Size |
|---|---|---|
| 1 | [Cull a whole day or album from Immich's pages](#1-cull-a-whole-day-or-album-from-immichs-pages) | S |
| 2 | [Auto cull: documents, screenshots, no subject](#2-auto-cull-documents-screenshots-no-subject) | L |
| 3 | [Lightroom import of spot removal and red eye](#3-lightroom-import-of-spot-removal-and-red-eye) | M |
| 4 | [Panorama merge](#4-panorama-merge) | XL |
| 5 | [Export: Content Credentials and wide-gamut AVIF and JPEG XL](#5-export-content-credentials-and-wide-gamut-avif-and-jpeg-xl) | M |

## 1. Cull a whole day or album from Immich's pages

**Cull…** in the editor's filmstrip already opens a whole album, person or day in the cull view
([The cull view](cull.md)). The same from Immich's own pages: a button on an album page and on a
day in the timeline, next to **Cull with immich-raw**, opening `/immich-raw/cull?album=…` or
`?day=…`.

## 2. Auto cull: documents, screenshots, no subject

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

## 3. Lightroom import of spot removal and red eye

[Spot removal](editing.md#spot-removal) is in the editor, but Lightroom's spots don't come along
from the XMP yet. Lightroom's spots are circles and brush strokes with a source; the editor's are
circles, so brush strokes need a chain of circles or a new spot shape.

## 4. Panorama merge

Next to [HDR](hdr.md): select the shots in Immich, get one DNG stacked in front of them.

- Find matching points between neighbouring shots, project onto a cylinder or a sphere, find seams
  that don't cut through moving things, blend across them.
- Merge before demosaicing where possible, as HDR does, so the result is still a RAW to edit.
- Size: a 10-shot panorama of 24 MP shots is far larger than one photo; it needs to run in tiles
  to stay within a browser's memory.
- Later because it's the largest item here and fewer photos need it.

## 5. Export: Content Credentials and wide-gamut AVIF and JPEG XL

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
- **Lightroom AI masks:** check the AI mask codes against a real sidecar written with AI masks
  (the importer uses codes recorded by a third-party plugin).
- **Speed:** opening and exporting could be faster still; the ideas, with what they would save, are
  in [Development → Opening a photo](development.md#opening-a-photo) and
  [Export](development.md#export).
