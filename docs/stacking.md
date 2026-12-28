# Stacking and best pick

The optional culler sorts bursts and re-takes. It stacks photos of the same moment taken close
together, puts the best one in front, and tags the others with why they lost: lighting, blur or
closed eyes. Exposure brackets get a stack of their own and are kept whole, and near-ties are
marked as close calls. It works on RAWs, camera JPEGs and RAW + JPEG pairs, sorts new uploads by
itself, and you can run it on a day, an album or a selection, with a preview first and undo
afterwards.

Setting it up: [Installation → the culler](installation.md#optional-the-culler-auto-stack-and-best-pick).
To try it without your own photos, the [demo](../deploy/demo/README.md) has bursts ready. How it
decides, its settings and the command line: [docs/culler.md](culler.md).

## In the editor

The filmstrip groups each stack's photos, best first, with a coloured line under them.
- **Badges:** ★ best (★≈ when it's a close call: the next shot is nearly as good), ◐ runner-up,
  ± a shot of an exposure bracket, and a red badge for rejected shots: ☀ lighting, ≋ sharpness,
  ◉ eyes.
- **Tooltip:** the reason and the measurements, for example "−1.5 EV vs best", "sharpness 54 % of
  best (the bird)" or "bracket −2.0 EV".
- **Stack controls:** the number on a stack opens the stack window (below). ★ on another photo makes
  that one the best. **Collapse stacks** in the filmstrip's header shows only the best photo of each
  stack.
- **Title line:** shows the verdict for the photo you're editing, for example "★ best of 6",
  "★≈ best of 4 · close call", "± exposure bracket (2 of 3)" or "rejected: not sharp". Click it to
  open the stack window.

![Stacks in the filmstrip, with the badges of the shots that lost](images/stacking/filmstrip.jpg)

**Auto-stack…** in the filmstrip runs the culler on the album the editor was opened from, or else
on the day of the photo. **Preview** shows what it would do (a dry run), **Apply** does it, **Undo
last run** takes it back. Its choices set what the run takes into account; the browser
remembers them.
- **Stack shots alike from** (a slider, 0.80–0.98, default 0.92): how alike two shots must look to
  go in one stack. Higher stacks only near-identical shots; lower also the same scene from another
  angle.
- **People's exposure counts most:** the faces, or else the people, before the rest of the photo.
- **Faster: RAW exposure from Immich's preview:** the RAW files aren't downloaded (about 1.5 s less
  per RAW). Less exact: a darker or brighter shot can look normal, RAW brackets aren't found
  ([what changes](culler.md#faster-without-the-raw-files)).
- **Find people without a visible face.**
- **Prefer the most smiles.**
- **Set aside closed eyes** (also half-blinks).
- **Keep exposure brackets together:** a stack of their own, none of them set aside.
- **One stack per moment:** a new pose after a pause gets a stack of its own; a re-take of the same
  pose stays.
- **Aesthetic score (TOPIQ) helps pick the best:** off is faster on a small server (about 1.7 s a
  photo the first time); the best is then picked on exposure, sharpness, eyes and smiles alone.

**Your picks** at the bottom of the panel shows up once you chose another best than the culler (★ on
another photo, or a shot put in front in Immich). It says how often, and suggests settings that would
have agreed with you. **Preview with this** shows what the suggestion would do to these photos, and
**Apply** then uses it for this run only. To keep it for every run, **Copy for culler.toml** and add
the lines to the culler's settings file ([Your picks](culler.md#your-picks)).

![Auto-stack… with a preview](images/stacking/auto-stack-panel.jpg)

## From Immich's selection

Select photos in Immich (in the timeline, an album or a person's page) and click **Cull with
immich-raw** in the selection bar. It opens the [cull view](cull.md): **✦ Auto cull** there
stacks, picks the best and marks photos to delete in one step, with the same checkboxes as
**Auto-stack…** in the editor (under ⚙). A stack is one place in its grid: ← → go from photo to
photo, ↑ ↓ through the stack's shots. Stacks can be taken apart, a shot taken out, and photos
stacked by hand; see [the cull view → Changing the stacks](cull.md#changing-the-stacks). Old links
to the auto-stack page open the cull view.

## The stack window

It shows the shots of one stack, best first, one at a time and large.
- **Opening it:** the number on a stack in the filmstrip, the verdict in the editor's title line, or
  **Compare stack** in Immich's photo viewer. That button shows on photos in a stack the culler made
  with at least two shots. It opens the window as a page of its own; Esc goes back to Immich.
- **Switching shots:** ← / →, Home / End, the thumbnails at the bottom, or a swipe on touch screens.
- **Details:** the verdict and its place in the stack, whether it's a close call, sharpness (and
  what it was measured on: the eyes, the animal or the sharpest areas) and exposure compared with the
  best shot, the faces' or people's own exposure, blown highlights, crushed shadows, the exposure
  error, how open the eyes are (in %), smiles, the people found, the camera settings and the files of
  the shot. The measurement a shot was rejected for is shown in red.
- **Exposure brackets** show each shot's exposure step from the one in front, by the camera settings
  and as measured.
- **Pictures:** each shot shows its edit if it has one, else the camera JPEG, else the RAW. Immich's
  RAW previews are auto-brightened, so for exposure trust the numbers more than the RAW's picture.
- **★ Make preferred** (or P) puts the shot in front, the same as ★ in the filmstrip.
- **Delete others…** keeps the preferred shot and moves every other shot to Immich's trash: its RAW,
  camera JPEG and edits. It asks first.
  - Files in the stack the culler doesn't know are left alone.
  - The culler then sorts the group again. With one shot left, it takes the stack apart, puts a RAW
    + JPEG pair back into its own stack and removes the `Culling/` tags.
  - To get the shots back, restore them from Immich's trash and run **Auto-stack…** again.
  - An exposure bracket has no **Delete others…**: its shots belong together.

![The stack window: a shot that lost for lighting, with its measurements](images/stacking/stack-window.jpg)

![Compare stack in Immich's photo viewer](images/stacking/immich-compare.jpg)

Stacks of JPEGs show in the filmstrip too; **Open in editor** in the stack window opens a shot's
RAW, or its photo when it has no RAW.

## In Immich

The results are ordinary Immich stacks and tags, so they show everywhere in Immich and its apps.
The shots that lost get tags under `Culling/` (for example `Culling/Rejected/Blur`): search for
those to find them. `Culling/Close call` finds the stacks worth a look, and `Culling/Bracket` the
exposure brackets. New uploads are sorted by themselves once an upload batch has been quiet for 5
minutes ([docs/culler.md](culler.md#using-it)).

Saving an edit of a shot in such a stack keeps the best shot in front. The edited JPEG joins the
stack behind it and gets the RAW's tags, `Culling/` ones included, whichever photo Save is set to
put in front ([Getting started](getting-started.md#3-save)).
