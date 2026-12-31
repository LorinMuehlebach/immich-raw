# Workflow

Tools around the edit: seeing it, going back, reusing it and moving between photos.

## Histogram and scopes, clipping, before/after and zoom

- **Histogram** at the top right, with the camera settings. The triangles in its corners show
  whether shadows (left) or highlights (right) clip, as in Lightroom: grey when nothing clips, the
  colour of the channels that clip, white when all three do. J or a click on a triangle shows the
  clipping in the photo; the triangles then look pressed. Alt-dragging a tone slider shows what it
  clips.
- **Scopes:** the buttons under the histogram switch it to
  - a **waveform**: the brightness of the photo from left to right, black at the bottom;
  - an **RGB parade**: the same for red, green and blue side by side;
  - a **vectorscope**: hue and saturation, with the 75 % colour targets and the skin tone line.

  The choice is kept in the browser.
- **Before/after:** `\` or **Before** in the header.
- **Zoom:** double-click the photo or Z for 100 %; Ctrl + mouse wheel, or pinch on a trackpad, for
  free zoom up to 800 %. While zoomed in, the **navigator** at the top left shows the whole
  photo with the part on screen outlined. Click it to go to that spot, or drag the outline to pan.

![Before/after](images/workflow/before-after.jpg)

![Zoomed in to 100 %: the navigator at the top left outlines the part on screen](images/workflow/navigator.jpg)

![Clipping warnings (J): blown highlights in red](images/workflow/clipping.jpg)

![The waveform of a sunset: the bright horizon and the dark sea below it](images/workflow/waveform.jpg)

![The vectorscope of the same photo](images/workflow/vectorscope.jpg)

## History, snapshots and undo

- **History** lists every change with its name; click a step to go back to it. Ctrl+Z and
  Ctrl+Shift+Z (or the arrows in the header) undo and redo.
- **The history is kept with the edit.** Save stores it on the RAW in Immich (each virtual copy has
  its own), so the next time you open the photo it goes on from there. Click **Open**, the first
  step, to go back to the photo before its first edit. Hover a step to see when it was made.
  - Up to 500 steps, fewer when they hold many brush strokes (it is kept under 128 kB). Past that
    the oldest go, after the first: **Open** always stays.
  - An edit saved without its history (by an older version of the editor) starts with its saved
    state as **Open (saved edit)**. So does an edit changed elsewhere since: its saved state is added
    at the end.
- **Snapshots** save the current settings under a name (+), stored on the RAW in Immich.
- History and Snapshots start closed; the number after the title says how many entries each
  holds. The sections of the left panel open or stay closed as you last left them (in this
  browser).

![History and snapshots in the left panel](images/workflow/history-snapshots.jpg)

## Drafts

Unsaved changes are kept as a draft while the editor is open, one per photo and per virtual copy,
so going to another photo (in the filmstrip, with the keys) or another copy never asks.
- **When:** a moment after you stop editing, and whenever you leave the photo.
- **Opening a photo with a draft** opens the draft: the title line says "unsaved changes", and the
  filmstrip marks the photo with a blue dot. One undo step goes back to the saved edit; within one
  visit to the editor, each photo keeps its whole undo history, and Save keeps it with the edit.
- **Save** stores it in Immich as usual, and the draft goes. **Discard** in the title line goes back
  to the saved edit (or the photo's defaults).
- **Save N drafts**, in the filmstrip's header, saves the drafts of the photos in the filmstrip,
  one photo after another, like a Save of each (a full-resolution render with the Immich copy's
  preset). The editor waits meanwhile; Cancel stops after the photo being saved.
- **Going back to Immich** with drafts asks whether to save them: **Save** saves them as Save N
  drafts does and then goes back (if one fails, the editor stays open and says why), **Discard**
  goes back without them, **Cancel** stays.
- **Only while the editor is open:** drafts live in the page. Closing or reloading it drops them;
  the browser asks first. If a photo was saved in another tab after its draft was made, a banner
  asks whether to keep the draft or use the saved edit.

## Virtual copies

Several edits of one RAW, like Lightroom's virtual copies: a colour and a black-and-white version,
say, or two crops.
- **New virtual copy** (Ctrl+'), in the menu next to the file name, starts a copy from the current
  settings and opens it. Unsaved changes go with it; the edit it was made from keeps its saved
  state.
- Each copy saves its own JPEG into the RAW's stack, called `<name>.copy-2.edit.jpg`. The
  original's JPEG stays in front; **Show in front in Immich** puts the open edit's JPEG there
  instead.
- The menu switches between the original and the copies (each keeps its unsaved changes as a
  [draft](#drafts)),
  renames the open copy or deletes it, with its JPEG going to Immich's trash. Each copy has its
  own history and snapshots.
- Immich's Edit RAW button on a copy's JPEG opens that copy. An album export includes each copy
  whose JPEG is in the album, named `<name>-copy-2`.

![The virtual copies menu next to the file name](images/workflow/virtual-copies.jpg)

## Presets

**+** saves the current settings (or a part of them) as a preset. At the bottom of the panel,
**Import…** reads Lightroom `.xmp` presets ([Lightroom import](lightroom.md#presets)) and
**Export all** downloads every preset as JSON. Hover over a preset to preview it on the
photo, click to apply it. Presets are kept in the browser.

After a preset is applied, an **Amount** slider for it shows at the top of the panel, as in
Lightroom: below 100 % its sliders move only part of the way from where they were (hues of Color
Grading the short way round), while its other settings, such as the profile, curve points and
masks, apply whole. The history step keeps the Amount ("Preset: Film (60 %)"). The slider goes
once anything else is changed.

![A Lightroom preset, imported](images/workflow/presets.jpg)

## Copy and paste

At the bottom of the left panel, always in view: **Copy…** (Ctrl+Shift+C) picks which settings to
copy; **Paste** (Ctrl+Shift+V) applies them to another photo; **Previous** (Ctrl+Alt+V) applies
the settings of the photo you edited before.

![Copy settings: choose what to copy](images/workflow/copy-settings.jpg)

## Filmstrip

Below the photo: the photos of the album or person you opened the photo from. Opened from the
timeline, all your photos except archived ones, as in Immich's timeline: 150 on either side of the
open one at first, and 150 more each time you come near either end, by scrolling the strip or going
to a photo near it. Albums and people show their archived photos too, as Immich does. A RAW and its camera JPEG
are one thumbnail, the RAW; the editor's own JPEGs aren't listed (the RAW's thumbnail shows the
edit). ← and → go to the previous and next photo, ↑ and ↓ to the previous and next stack (past the
rest of the open photo's stack) or single photo. With the culler it also shows stacks
([Stacking](stacking.md)). **Cull…** in its header opens all the photos of the album or person
(not only the ones the strip has room for), or from the timeline the photos taken within 12 hours
of the open one (without archived ones), in the [cull view](cull.md).

Each thumbnail shows the photo as edited: its draft's picture, else its saved JPEG, else the photo.
Along its bottom: ✕ rejected, ♥ picked, its stars, ● a draft or ✎ a saved edit. Drag the strip's
top edge to make the thumbnails bigger.

**Stars, pick and reject** go on the open photo with the keys, also while it is still opening:
- 0 to 5: its stars in Immich (0 takes them off).
- P: pick, which is Immich's favourite; a reject goes.
- X: reject, with the tag `Culling/Rejected` (under the culler's tag root, if it has another one).
  It also takes the favourite off, and sets Immich's reject flag on a photo without stars. In the
  crop tool X still turns the crop.
- U: neither picked nor rejected; it also takes the culler's reject tags off, and the culler leaves
  the photo a runner-up from then on ([Culler → Your changes win](culler.md#your-changes-win)).

They go on the whole shot: the RAW, its camera JPEG and its edits, so Immich shows them whichever
file is in front of the stack.

**Several photos at once:** Ctrl-click (⌘-click on a Mac) adds a photo to the selection (the open
photo comes along), Shift-click selects everything from the last photo clicked; on a phone, a long
press starts selecting and taps add or remove photos. A click alone, or Esc, selects none again.
- 0-5, P, X and U then go on every selected photo.
- **Sync settings…** puts settings of the open photo on the other selected photos, with the same
  choice of groups as Copy Settings. Each gets a [draft](#drafts) with just those settings; they go
  on top of whatever the photo has when it opens or is saved (its saved edit, or its own starting
  settings, such as a Fujifilm RAW's film look). **Save N drafts** then saves the selected photos'
  drafts to Immich.

**Compare (C)** shows another photo next to the one you edit: the next shot of the open photo's
stack, else the next photo of the filmstrip. ← and → show another one (within the stack), Enter
opens it in the editor, C or Esc closes. Zoom and pan the photo you edit; the other one follows,
with Immich's full-size image once you zoom in far enough, if Immich makes full-size images (an
option in its image settings), else its preview. The photo you edit stays editable. Not on
narrow screens.

**Filters** in the filmstrip's header: at least so many stars, only picks (♥), no rejects (✕), and
edited, not edited or with a draft. The photos they leave out are skipped by ← → ↑ ↓; the open photo
always stays. The filmstrip remembers them.

The next photo opens in the same page, without loading the editor again, and the address bar
follows: the browser's Back and Forward go through the photos you opened. Unsaved changes stay
as a [draft](#drafts).

It shows at once, as it looked in the editor last time (or as its saved JPEG, or Immich's
preview), until it can be edited: the filmstrip gets that picture ready for the photos on either
side and for the rest of the open photo's stack. ← and → (and Esc) work while a photo is still
opening, so you can flip through a stack without waiting for each photo.

Over HTTPS the editor gets the photos around the open one ready while you edit: the next and
previous photo, then the two after those. It downloads them as soon as the open photo shows, and
decodes them once the open photo is decoded at full resolution. Then ← and → open them from the
browser's cache (800 MB, shared with the photos opened before; photos that don't fit are left
out). It doesn't do this with Data Saver on, on a mobile network, or on a device with less than
4 GB of memory.

![The filmstrip of an album](images/workflow/filmstrip.jpg)

## Lightroom import

When you open a RAW you haven't edited yet and Immich has a Lightroom XMP sidecar for it, the
editor offers to apply its settings, masks included.
- [Lightroom import](lightroom.md) lists what comes across.
- It also explains how to get the sidecars into Immich with your RAWs.

## Keyboard shortcuts

**?**, or the keyboard button at the top right, lists every shortcut, by what it does (on smaller
screens: **Keyboard shortcuts** in the ⋮ menu). Esc or ? closes the list.

Going to the editor and back to Immich uses Lightroom's keys:
- **D** (Lightroom's Develop) in Immich's photo viewer opens the photo in the editor, like the
  **Edit RAW** button. In Immich's timeline, D still moves by a day.
- **G** (Lightroom's Library grid) opens the Immich page you came from without the photo: the
  timeline, the album, the person or the search, scrolled to the photo.
- **E** (Lightroom's Loupe) opens the photo itself in Immich, like the **Back to Immich** button.
- **G** and **E** work from any tool, zoom or Compare, and while a photo is still opening. Esc goes
  back too, but first closes what is open (a mask being drawn, a tool, the 1:1 zoom, Compare, a
  selection).
- With drafts, they ask first whether to save them.

![The keyboard shortcuts](images/workflow/shortcuts.jpg)
