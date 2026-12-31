# RAW editor without Immich

The editor also runs on its own: open a RAW from your computer, phone or tablet, edit it and export
it. You don't need Immich or a server, and the photos aren't uploaded anywhere. Without Immich it
calls itself **RAW editor**.

**Open it:** https://lorinmuehlebach.github.io/immich-raw/ (no installation). Where immich-raw runs
next to your Immich, the same editor is at `/immich-raw/?local`, and the login page links to it:
**Edit photos from this device**.

## Add photos

The first page lists the photos in this browser. **Add photos…** at the top right, or drop files
anywhere on the page, adds them:
- RAWs from most cameras (ARW, CR2, CR3, NEF, RAF, ORF, RW2, DNG, …), phones' DNGs too (also those
  compressed with JPEG XL), and JPEG, PNG, WebP, AVIF and HEIC;
- one photo opens in the editor straight away; several stay in the list;
- the same file added again isn't stored twice: it opens the one already there.

Each photo shows its camera, ISO, focal length, aperture and shutter speed, and **edited** once it
has a saved edit (with the edit's look). **+1 copy** counts its virtual copies; ♥, ✕ and stars are
its pick, reject and rating. Click a photo to edit it. **✕** on a photo (shown when you point at it)
removes it from the browser, with its edits. The file on your device stays as it is.

![The list of photos in the browser](images/standalone/list.jpg)

## Edit

The editor is the same as with Immich: every panel, masks, AI masks, healing, AI Denoise, AI
Upscale, presets, snapshots, history, virtual copies and the filmstrip. See
[Editing](editing.md), [Masks](masks.md) and [Workflow](workflow.md).

What is different:
- **Save** (Ctrl+S) keeps the edit in this browser. It makes no JPEG: **Export** downloads the photo.
- **←** at the top left, **E** and **G** go back to the list. Unsaved changes of other photos (made
  before you moved on in the filmstrip) are offered to save first, as with Immich.
- The filmstrip shows every photo in the browser, in the order they were taken. Stars (0–5), pick
  (P) and reject (X) work, and its filters too.
- Not there, as they need Immich: **Cull…**, **Auto-stack…**, **Merge to HDR…**, **Convert to
  DNG…**, **Export album…**, AI Upscale's **Save to Immich**, and a Lightroom sidecar found next to
  the RAW. To use Lightroom settings, import the `.xmp` as a preset (**Import…** under Presets).

## Take your edits with you

The photos and edits live only in this browser, on this device. To keep an edit outside it, use the
Export panel:
- **Low**, **Medium** and **High** download the edited photo ([Export](export.md)).
- **XMP sidecar** downloads the settings as a Lightroom sidecar, named like the photo
  (`DSC01234.xmp`). Put it next to the RAW: Lightroom, Camera Raw and darktable read its global
  settings and the crop, not masks or spot removal.
- **Edit as JSON** downloads the whole edit as the editor stores it, masks and spot removal
  included (`DSC01234.edit.json`).

Clearing the site's data in the browser (or a private window closing) removes the photos and their
edits. The list's last line shows how much of the browser's storage they use. RAWs are large, and
browsers allow a site a share of the free disk space; the editor asks the browser to keep them.

## Host it yourself

The standalone editor is a static site: no server code, nothing to configure.

```sh
npm ci
npm run build:standalone
```

This writes `apps/editor/dist-standalone/`. Serve it under `/immich-raw/`, or set another path when
building: `IMMICH_RAW_BASE=/ npm run build:standalone` for a site at the root of its own domain. It
needs HTTPS for the AI features and the fastest rendering (WebGPU), like the editor next to Immich.

The project's site is built by [.github/workflows/pages.yml](../.github/workflows/pages.yml) on every
merge into `main`, for the path Pages serves it at: `/immich-raw/`, or the root of a custom domain
set in Settings › Pages. A fork can publish its own: Settings › Pages › Source **GitHub Actions**,
then run the workflow.
