# The cull view

Select photos in Immich (in the timeline, an album or a person's page) and click **Cull with
immich-raw** (an image with a check mark) in the selection bar. The page shows the selection to
decide on, photo by photo, and to clear out what isn't worth keeping. It works without the
[culler](culler.md); with it, the AI stacks bursts, picks the best of each and marks photos to
delete, and its verdicts show on every photo.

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
| B | With the culler: make this shot the best of its stack (the culler keeps your choice) |
| S | Collapse stacks: only the shot in front of each stack |

"Decided" means picked, rejected, starred, kept or marked by you.

## AI: stacks, best shots and marks

With the [culler](culler.md) set up for you, the page shows what it decided, on every photo:

- **Stacks:** the shots of a stack have a bar of the same colour on top and their place in it
  ("2/5", best first). **Collapse stacks** (S) shows only each stack's front shot, with how many
  are in it.
- **Verdicts:** ★ best, ◐ runner-up, ± exposure bracket, a red ✕ for a shot set aside, with the
  reason (lighting, sharpness, closed eyes). The loupe lists the measurements ("sharpness 54 % of
  best", "−1.5 EV vs best"), and **★ Make best** (B) puts the shot in front.
- **Filters:** **Close calls** (the best and the next shot nearly tied: worth a look) and **Set
  aside by AI**.
- **✦ Stacks** is auto-stack ([Stacking and best pick](stacking.md#from-immichs-selection)):
  choose what counts, **Preview**, then **Stack and pick the best**. It also marks photos too
  dark, too bright or unsharp. A preview shows on the photos with a dashed outline, so you can
  look through it in the grid and loupe before anything changes in Immich; once applied, the
  page reads the stacks, picks and marks back from Immich.

## Marked for deletion

**Marked for deletion** lists the photos to look at before deleting them: your own marks first,
then the culler's (too dark, too bright, unsharp; [how it decides](culler.md#marks-for-deletion)),
each with what was measured ("brightest 1 %: 0.1 % of white (RAW)").

- A **Preview** in ✦ Stacks shows the culler's marks too, with a dashed outline, without changing
  anything in Immich.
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
