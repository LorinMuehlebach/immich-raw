# The cull view

Select photos in Immich (in the timeline, an album or a person's page) and click **Cull with
immich-raw** (an image with a check mark) in the selection bar. The page shows the selection to
decide on, photo by photo, and to clear out what isn't worth keeping. It works without the
[culler](culler.md); with it, it also finds photos to delete.

- **One item per shot:** a RAW, its camera JPEG and the editor's JPEGs of it are one item (the
  same name, the same camera, at most 2 s apart, or in one Immich stack). Everything you do goes on
  all of its files. Other shots of a stack are items of their own.
- **Grid, loupe, compare:** Space opens the photo you're on large, and Space or Esc goes back. C
  shows it next to the following one. Z, or a click on the photo, zooms in (3×) at that point, on
  Immich's full-size image (on both photos when comparing).
- **Histogram and clipping:** the loupe shows the brightness histogram of Immich's preview. J
  shows the clipped parts on the photo: red blown, blue black.

## Keys

| Key | |
|---|---|
| ← → ↑ ↓, Home, End | Move (↑ ↓ by a row in the grid) |
| Tab | The next photo nothing was decided about |
| P / X / U / 0–5 | Pick, reject, neither, stars: as in the editor's [filmstrip](workflow.md#filmstrip) |
| K | Keep: tags it `Culling/Keep`, takes its marks for deletion off; the culler never marks it again |
| D | Mark for deletion (`Culling/Delete?`), or take a mark off (also the culler's, which then never comes back) |
| Delete | Move to Immich's trash (asks first) |

"Decided" means picked, rejected, starred, kept or marked by you.

## Marked for deletion

**Marked for deletion** lists the photos to look at before deleting them: your own marks first,
then the culler's (too dark, too bright, unsharp; [how it decides](culler.md#marks-for-deletion)),
each with what was measured ("brightest 1 %: 0.1 % of white (RAW)").

- **Find photos to delete** asks the culler about the selection without changing anything in
  Immich (a dry run). Its suggestions show with a dashed outline until you act on them.
- **Move all … shown to trash…** trashes the whole list after asking. K on a photo first keeps it
  out.
- **Undo trash** brings back the last trashed photos. They also stay in Immich's trash (30 days by
  default).
- Without the culler, only marks already on the photos show, and yours.

## Limits

- The selection is what you selected in Immich; the page doesn't add the rest of a day or album.
- Zooming in uses Immich's full-size image, which Immich only makes for RAW files when its
  "full-size image" setting is on; otherwise the preview is enlarged.
- Documents, screenshots and photos without a subject aren't found yet
  ([feature requests](feature-requests.md#culling)).
