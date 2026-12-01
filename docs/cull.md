# The cull view

Select photos in Immich (in the timeline, an album or a person's page) and click **Cull with
immich-raw** (an image with a check mark) in the selection bar. The page shows the selection to
decide on, photo by photo, and to clear out what isn't worth keeping. It works without the
[culler](culler.md); with it, **✦ Auto cull** stacks the bursts, picks the best of each, sets the
weak shots aside and marks photos to delete, in one step, and its verdicts show on every photo.
Auto cull is a preview: nothing goes to Immich until you save it.

A stack selected in Immich comes whole: Immich's timeline shows a stack as its front photo, and the
cull view loads its other shots too.

- **One item per shot:** a RAW, its camera JPEG and the editor's JPEGs of it are one item (the
  same name, the same camera, at most 2 s apart, or in one Immich stack). Everything you do goes on
  all of its files.
- **A stack is one place:** ← → go from photo to photo, and a stack counts as one, shown by its
  best shot (or the one you last looked at) on a pile with its colour and place ("▣ 2/5"). On a
  stack, its shots are listed in a column on the left, best first, and ↑ ↓ go through them. While any stack is on show, the
  column stays open (empty on a photo in no stack), so the photos keep their size.
  **Open stacks** (S) shows every shot in the grid instead.
- **Grid, loupe, compare:** Space opens the photo you're on large, and Space or Esc goes back. C
  shows two side by side, at the same size: in a stack, its best stays on the left and ↑ ↓ change
  the shot on the right; elsewhere, the photo and the next one. **R** (or **◧ Compare against**
  in the stack column) compares against the shot on the right instead: it goes to the left, and
  the one there to the right. Compare opens on the best again each time. The stack column marks the
  two shots compared: ◧ left (orange) and right ◨ (blue). Z, or a click on the photo, zooms in (3×) at that point, on
  Immich's full-size image (on both photos when comparing). The zoom stays on, at the same spot,
  when you go to another shot, to compare details; Z or Esc zooms out.
- **Histogram and clipping:** the loupe shows the brightness histogram of Immich's preview. J
  shows the clipped parts on the photo: red blown, blue black.

## Keys

| Key | |
|---|---|
| ← → , Home, End | The photo (or stack) before or after; Shift+← → chooses them too |
| ↑ ↓ | Through the shots of a stack |
| Page Up / Down | A row up or down in the grid |
| Ctrl-click, Shift-click | Choose photos: the keys below then act on all of them |
| Tab | The next photo nothing was decided about |
| P / X / U / 0–5 | Pick, reject, neither, stars: as in the editor's [filmstrip](workflow.md#filmstrip) |
| K | Keep: tags it `Culling/Keep`, takes its marks for deletion off; the culler never marks it again |
| D | Mark for deletion (`Culling/Delete?`), or take a mark off (also the culler's, which then never comes back) |
| Delete | Move to Immich's trash (asks first) |
| B | With the culler: make this shot the best of its stack (the culler keeps your choice) |
| Ctrl+G | Stack the chosen photos |
| Ctrl+Shift+G | Take the stack apart |
| O | Take this shot out of its stack |
| R | Compare: compare the stack's other shots against this one |
| S | Open stacks: every shot in the grid |

"Decided" means picked, rejected, starred, kept or marked by you.

## AI: Auto cull

With the [culler](culler.md) set up for you, **✦ Auto cull** does it all in one step on the
selected photos (with the rest of their stacks): it stacks bursts and re-takes, picks the best of
each stack, sets the weak shots aside and marks the photos too dark, too bright or unsharp. **⚙**
next to it sets what counts (the same choices as **Auto-stack…** in the editor), among them **Stack
shots alike from**: how alike two shots must look to go in one stack (0.92 by default; higher stacks
only near-identical shots, lower also the same scene from another angle), and **Auto select: set
aside uninteresting photos**: the aesthetic model scores each stack's best shot and every single
photo, and below **Below score** (4.5 of 10 by default) sets the stack, or the photo, aside as
"∅ uninteresting" ([how](culler.md#how-it-decides)). Favourites, photos with stars and kept photos never
are; P or U takes a verdict back, for good.

- **A preview first:** Auto cull shows its stacks, verdicts and marks without changing anything in
  Immich. The bar above the photos asks **Save these stacks to Immich?**: **Save to Immich** stacks,
  tags and marks the photos exactly as shown; **Discard** goes back to the photos as they are in
  Immich. Going back to Immich with a preview not saved asks first.
- **While it runs:** each photo gets ✓ (and its aesthetic score) as soon as it is measured, with
  🗑? if it will likely be marked for deletion. Once every shot of a burst is measured and scored,
  its shots move together into their stack with their verdicts (best, runner-up, rejected and why),
  so the grid fills in burst by burst. The finished preview replaces it all.
- **Changing the preview:** Ctrl+G, Ctrl+Shift+G and O change the preview's stacks (the culler runs
  it again with your changes) and are saved with it. ★ Make best works once the preview is saved.
- **Remove AI stacks** takes every stack the culler made on these photos apart in Immich, with
  its verdicts (best, runner-up, set aside); marks for deletion and your own stars, picks and rejects
  stay. It asks first. Unlike Unstack, it is not for good: a later Auto cull may stack the photos
  again.
- **Remove Auto cull data** does the same and also forgets what the culler measured of these photos
  (exposure, sharpness, faces, eyes, aesthetic scores), so the next Auto cull measures every photo
  again from scratch: to try new settings or a new version on the same photos, or to time it. It
  asks first. Undo brings the stacks back, not the measurements.
- **Undo** takes back the last saved Auto cull or change of the stacks, then the one before it.

Then, on every photo:

- **Verdicts:** ★ best, ◐ runner-up, ± exposure bracket, and a red label on a shot set aside
  with why, on the photo in the grid too: "≋ not sharp · 39 %", "☀ lighting · +1.7 EV", "eyes
  closed (1 of 3)". **★ Make best** (B) in the stack column puts the shot in front.
- **The analysis:** compare lists everything the culler weighed under both photos: the verdict
  and place, a close call or the best's lead, sharpness (and what it was measured on), exposure
  against the best, the faces' or people's exposure, the exposure error, blown highlights,
  crushed shadows, eyes, smiles, people, and a mark for deletion with what was measured. The
  measurement a shot lost on is in red.
- **Filters:** **Close calls** (the best and the next shot nearly tied: worth a look) and **Set
  aside by AI**.

![The cull view after Auto cull: a stack open in its column, its second shot on show](images/stacking/cull-view.jpg)

## Changing the stacks

- **Take out** (O) takes the shot on show out of its stack; **Unstack** (Ctrl+Shift+G) takes the
  whole stack apart. Auto cull then leaves those photos alone, until **Also restack shots taken
  out of a stack** under ⚙ is checked for a run.
- **Stack by hand:** choose photos with Ctrl-click (⌘-click) or Shift-click, or Shift+← →, then
  **▣ Stack** or Ctrl+G. Chosen stacks come along whole; with one of the culler's stacks among
  them, the others join it and it ranks them.
- With the culler, it remembers these changes for later runs ([Your changes win](culler.md#your-changes-win)),
  and Undo takes them back. Without it, they are Immich stacks (the shot on show in front), and
  Unstack or Take out work on Immich's stacks too.

## Marked for deletion

**Marked for deletion** lists the photos to look at before deleting them: your own marks first,
then the culler's (too dark, too bright, unsharp; [how it decides](culler.md#marks-for-deletion)),
each with what was measured ("brightest 1 %: 0.1 % of white (RAW)").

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
