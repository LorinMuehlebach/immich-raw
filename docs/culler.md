# The culler

The culler is an optional service that sorts bursts and re-takes. It stacks photos of the same moment taken
close together and puts the best one in front. The others get a tag that says why they lost. Exposure
brackets get a stack of their own and are kept whole. It works on RAW files, camera JPEGs and RAW + JPEG
pairs. The results are ordinary Immich stacks and tags, so they show up everywhere in Immich. The editor's
filmstrip adds badges and controls on top.

Setup: [Installation → the culler](installation.md#optional-the-culler-auto-stack-and-best-pick). Using it: [Stacking and best pick](stacking.md).
Code: [services/culler/](../services/culler/).

## How it decides

1. **Which photos.**
   - **Auto-stack… in the editor:** the album the editor was opened from, or else the day of the
     photo being edited.
   - **Auto cull in the cull view** (Immich's selection bar): the selected photos, with the rest of any stack
     they're in (Immich shows a stack as one photo).
   - **Automatic run:** every new upload, plus the photos taken around it, so a burst uploaded in two
     parts is seen whole.
   - Trashed, hidden and locked photos are left out.
2. **Captures.** One capture is one press of the shutter:
   - A RAW and a camera JPEG with the same file name, the same camera and at most 2 s apart count as
     one capture.
   - The editor's edits of a RAW (`….edit.jpg`) belong to that RAW's capture.
   - A stack of one RAW and one JPEG (your own, or one Immich's mobile app made) is a capture too.
   - Stacks you made of several shots are left alone.
3. **Exposure brackets.** Shots whose exposure steps on purpose (for example 0, −2, +2 EV, for HDR)
   get a stack of their own. They are found before the groups, so the lighting check never sees them.
   A set counts when all of these hold:
   - the shots are at most 2 s apart (plus the previous shot's exposure time), by the same camera;
   - their camera settings (shutter speed, aperture, ISO) differ by at least 0.3 stops from each
     other, and span at least 1 stop;
   - their measured brightness follows the settings, by at least half of each step. In an automatic
     mode the camera changes its settings to keep the brightness the same, so a normal burst doesn't
     count;
   - there are at least 3 of them.

   The shot nearest the middle exposure goes in front, and every shot gets `Culling/Bracket`. None of
   them is rejected or flagged.
4. **Groups.** Captures go in the same group when all of these hold:
   - they were taken close together: at most 90 s between neighbours, by the same camera;
   - they look alike: CLIP image similarity of at least 0.92 to one of the group's last three
     shots, and at least 0.82 to its most typical shot (this keeps a slow pan from chaining into one
     endless group);
   - the group is no longer than 10 minutes and has no more than 60 shots.

   Photos that Immich itself marked as duplicates always join. CLIP is the same ViT-B/32 model Immich
   uses for smart search, with brightness evened out first, so a darker or blurred shot of the same
   scene still matches (0.92–0.99 in tests; different scenes stayed below 0.6).

   **One stack per moment.** A group is then split where a new burst shows something else, such as a
   new pose:
   - Shots at most 1.5 s apart are one burst, and a burst is never split. A jump sequence stays whole.
   - A burst after a longer pause joins the earlier moment it looks most like, when some pair of
     their shots is at least 0.94 alike. A re-take of the same pose stays in its stack.
   - Otherwise the burst starts a stack of its own, with its own best.

   0.94 is a starting value: `calibrate` shows where a new moment would start on your own photos.
5. **Ranking.** Checks run in this order, and each one only looks at the shots that survived the ones
   before it. No check ever rejects every shot.

   | Check | A shot is rejected when | Tag |
   |---|---|---|
   | Lighting | its exposure score is more than 0.75 worse than the best shot's, or it is more than 1 stop brighter or darker than the best and worse at all | `Culling/Rejected/Lighting` |
   | Sharpness | its subject has less than 70 % of the sharpest shot's fine detail | `Culling/Rejected/Blur` |
   | Eyes | more faces have closed eyes than in the best shot, or its least open eyes are clearly less open (a half-blink); eyes shut while laughing don't count | `Culling/Rejected/Eyes closed` |

   - **Exposure score:**
     - How far the typical brightness is from the target. The target is the same one the editor's
       Auto tone aims for; brightness within ±0.5 stops of it costs nothing.
     - Blown highlights, crushed shadows, and a very flat image (haze, flare).
     - **People first.** When the photos show people, their exposure counts most:
       - the faces make up 80 % of the score, the rest of the photo 20 %;
       - faces have their own target, because well exposed skin is brighter than a scene's average
         and differs between people: within ±1 stop of it costs nothing;
       - the faces' own blown highlights and crushed shadows count too. A face burnt out by the
         flash loses, even if the rest of the photo is fine;
       - without a usable face (seen from the side or from behind, too small), the people the
         object detector found count 60 %.
     - **Every shot of a group is judged alike.** Faces only when every shot has a usable face,
       else people when every shot shows some, else the whole photo with its centre weighted. A
       shot doesn't win just because a whole figure is brighter than a face. Sharpness works the
       same way: the eyes when every shot has a face, else the animal when every shot shows one,
       else the sharpest areas.
   - **Exposure of RAW files is measured on the RAW file itself.** Immich renders RAW previews with
     LibRaw's automatic brightness. In a test, that made a shot 1.5 stops darker look exactly like
     the normal one in its preview. So the culler downloads the RAW and decodes it without that
     correction. To go faster, `raw_source = "preview"` (or **Faster: RAW exposure from Immich's
     preview** in Auto cull's ⚙) skips the download: see [Faster without the RAW files](#faster-without-the-raw-files).
   - **Sharpness:**
     - Fine detail on a contrast-normalised image, so a darker shot isn't "softer".
     - The flattest areas' noise is subtracted, so grain doesn't count as detail.
     - Measured on the eyes of the largest face.
     - Without a face, on the largest animal: the sharpest quarter of its box, so plain fur or
       feathers don't count. A bird burst where the focus hit the branch behind no longer wins.
       The animals are COCO's ten (bird, cat, dog, horse, sheep, cow, elephant, bear, zebra,
       giraffe), found by the same object detector as people.
     - Without either, on the sharpest 5 % of the photo, so a blurred background doesn't matter.
   - **Eyes:**
     - Faces are found with YuNet, on a copy of the preview at most 1280 px on the long side
       (about 3× faster on a small server; a 40 px face stays at least 20 px, which YuNet still
       finds). Faces smaller than 40 px, much smaller than the main face, or turned away are
       ignored. Eyes and smiles are measured on the full preview.
     - MediaPipe's face landmarks give how far each eye is open. An eye counts as closed when it is
       less than 0.155 open (height/width, both eyes averaged), or both blink scores are at least 0.5.
       These values were checked on real stage photos.
     - **How open, 0–100 %:** the same opening, 0 % at 0.10 and 100 % from 0.24. Closed eyes
       measured 0.08–0.13, open ones 0.19–0.32. On a face turned more than 30°, only the eye nearer
       the camera counts: the far one, seen from the side, looks more open than it is.
     - **Half-blinks:** a shot is also rejected when its least open eyes are more than 30 points
       less open than in the best shot. A broad smile narrows the eyes a little (on real portraits
       to about 90 %), so a squinting smile stays.
     - **Laughing, not blinking:** people often shut their eyes when they laugh. A face with closed
       eyes that smiles at least 0.5 counts as laughing when no other shot of the moment has a face
       with open eyes smiling nearly as broadly (within 0.15). Its eyes then don't reject the shot,
       for closed eyes or half-blinks; they still count in the mix below, so a shot of the same
       moment with open eyes wins a tie. The shot shows "laughing (not a blink)".
       - One photo alone can't tell the two apart: on 44 photos from Wikimedia Commons, faces
         laughing with their eyes shut had blink scores (0.29–0.81) as high as real blinks. The
         moment can: during a blink the shot before or after has the same smile with open eyes.
       - So a blink in the middle of a smile is still caught, as is one person blinking in a group
         that smiles. Shots the other checks reject count too: a soft shot with the smile and open
         eyes still shows the smile wasn't a laugh.
       - Off with `laughs = false` under `[eyes]`.
   - **Smiles:** among the survivors, the shot with the most smiling faces is the best. The others
     stay runner-ups, not rejected: a serious face is no flaw.
     - The smile is MediaPipe's score for both mouth corners, averaged. A face counts as smiling
       from 0.4; on real portraits neutral faces measured 0.00–0.17, smiles 0.48–0.87.
   - **Best:** the survivor with the most smiles, then the best mix of sharpness (45 %), exposure
     (35 %) and how open the eyes are (20 %, the faces' average); if that is a tie, the earliest
     shot.
   - **Aesthetics:** the survivors, and only they, are also scored by TOPIQ's aesthetic model
     (`topiq_iaa_res50` from [pyiqa](https://github.com/chaofengc/IQA-PyTorch), trained on the AVA
     photo ratings). It gives the rating from 1 to 10 it expects people to give the photo. That
     score decides 30 % of the mix above: a shot gets the full 30 % at the stack's top score and
     none at 0.5 below it. It never rejects a shot and never brings back one rejected for lighting,
     blur or eyes. A clearly sharper shot still wins over a slightly nicer one.
     - It runs on the same Immich preview as the other measurements, at 384 px on the short side:
       about 0.5 s a shot on a desktop CPU, 1.7 s on a small server's two threads. Scores are
       cached, so a re-run only scores new shots.
     - The model rates photos as AVA's raters did, not as you do: use it to break ties, not as
       your taste. The stack window shows each survivor's score.
     - **Off** (`enabled = false` under `[aesthetic]`, or **Aesthetic score (TOPIQ) helps pick the
       best** in Auto cull's ⚙): faster, and the best is picked on the mix above without it. Auto
       select needs it. With `enabled = false` in `culler.toml` the model isn't even loaded; the
       checkbox only skips the scoring for that run.
   - **Auto select** (off by default; **Auto select** in Auto cull's options, or `select` under
     `[aesthetic]`): sets aside what is most likely not worth a look. A stack whose best shot scores
     below the bar (`min_score`, 4.5 of 10 by default) is set aside whole: its best and runner-ups
     get `Culling/Rejected/Uninteresting` (shots rejected by a check keep their own reason), the best
     stays in front. A single photo below the bar gets the same tag; single photos are only scored
     for this, and not when marked for deletion. Like the other rejects it also sets Immich's reject
     flag. Never set aside: a favourite, a photo with stars or one you keep, a stack whose best you
     chose, a bracket, or a photo whose reject you took off (it stays off on later runs).
   - **Close call:** when the best and the next shot have as many smiles and their mix is less than
     0.03 apart (on a 0–1 scale), the best also gets `Culling/Close call`. These are the stacks
     worth a look.
   - **Your choice comes first:** a shot you put in front yourself is always the best. So is the only
     favourite in a group. Neither is ever a close call.
   - The other survivors are runner-ups (`Culling/Runner-up`). The best gets `Culling/Best`.

## Marks for deletion

The checks above compare the shots of a burst with each other. Marks judge every photo on its own,
also single photos and every shot of a burst where all of them are bad. A mark is only a tag,
`Culling/Delete?/…`: nothing is trashed. Check them in the [cull view](cull.md#marked-for-deletion)
(or search Immich for the tag) and trash them yourself.

| Mark | When | Tag |
|---|---|---|
| Too dark | Even the brightest 1 % of the photo is near black: for a RAW file, lost in the sensor's noise (measured on the RAW: about 10 stops under, while 8 stops under can still be pushed back); for a JPEG, below about 16 of 255 | `Delete?/Too dark` |
| Too bright | At least 90 % of the photo is clipped, or 70 % with even its darkest 1 % near white | `Delete?/Too bright` |
| Unsharp | Even the sharpest 5 % of the photo has almost no fine detail, while there is coarse structure: a blurred scene. A plain one (a clear sky, a wall) isn't marked | `Delete?/Unsharp` |

- A photo gets one mark at most, in this order.
- Night scenes with lights, fireworks and silhouettes keep a bright part and aren't marked too dark.
- **Never marked:** favourites, photos with stars, and photos you tagged `Culling/Keep`.
- **Your choice wins:** take a mark off and the culler never marks that photo again.
- **Undo** of a run takes its marks off too.
- The values come from `services/culler/scripts/calibrate_marks.py`: the sample RAWs made darker,
  brighter and blurred in steps. They are starting values, set so that only clear cases are marked;
  one-directional camera shake isn't caught. Turn the marks or any of them off in `[marks]`.
- **Cost:** marking single photos means measuring every photo, not only bursts. For RAW files the
  RAW is downloaded (about 1.5 s a photo). `singles = false` keeps the marks to bursts.

## What it changes in Immich

- **One stack per group**, best in front (for a bracket: the middle exposure):
  - for a RAW + JPEG pair, the camera JPEG goes in front;
  - for an edited RAW, its edit does.
- **Tags** on every file of each capture, under `Culling/` (the root can be changed): `Best`,
  `Runner-up`, `Rejected/Lighting`, `Rejected/Blur`, `Rejected/Eyes closed` or `Bracket`. The best of
  a close call also gets `Close call`, so search for that tag to find the stacks worth a look.
  Marked photos get `Delete?/Too dark`, `Delete?/Too bright` or `Delete?/Unsharp` as well, single
  photos too ([Marks for deletion](#marks-for-deletion)); `Culling/Keep` is yours and stays.
  - `Culling/Rejected` itself, without a reason after it, is yours: the editor's X sets it (see
    [Workflow → Filmstrip](workflow.md#filmstrip)), and the culler never removes it.
  - When a photo's tag changes (say Runner-up becomes Best), Immich (3.4 and 4.0) sometimes loses the new
    tag a moment later. It writes tags to the photo's sidecar file in a background job and reads them back.
  - So after applying or undoing, the culler waits a few seconds, reads the tags again and sets any
    that went missing.
- **Reject flag** (rating −1) on rejected shots. It is never set on favourites or on photos you gave
  stars.
  - Immich (3.4 and 4.0) empties a −1 again a moment later, whether or not stars are on in your
    account settings. Its metadata reader in
    `server/src/services/metadata.service.ts` only accepts ratings 1–5: `validateRange(exifTags.Rating,
    1, 5)`.
  - The culler sets the flag once and doesn't retry. Until Immich fixes this, the tags are the
    reliable marker.
- **Details** for the filmstrip in the photo's metadata (`raw-editor.cull`): its group, rank, role,
  reason, whether the group is a close call (and by how much), and the measurements, among them
  where each face is and how open its eyes are (for the cull view's close-ups).

A run that finds nothing new changes nothing.

## Your changes win

| You do this in Immich or the editor | The culler then |
|---|---|
| Put another shot in front of a stack (Immich), or ★ **Make best** (filmstrip) | Keeps your choice and moves the `Best` tag to it; it also notes what it would have picked (see [Your picks](#your-picks)). When the stack is later split into moments, your pick stays in front of its own |
| Give a rejected photo stars, or remove its reject flag | Never sets the flag on it again |
| Reject a shot yourself (X in the editor, or the tag `Culling/Rejected`) | Never removes that tag, and never makes that shot the best |
| Take one of its reject tags off (U or P in the editor, or in Immich) | Leaves that shot a runner-up from then on |
| Take a photo out of a stack | Leaves that photo alone from then on |
| Delete a whole stack | Doesn't stack that group again (only **Also restack shots taken out of a stack** under Auto cull's ⚙, or a run with `--force`, does) |
| Save an edit of a shot that isn't in front | The edit joins the stack without taking the front |
| Take a shot out of a stack (O or Unstack in the cull view) | Leaves that shot alone from then on (until **Also restack shots taken out of a stack**) |
| Add a single photo to a stack (Ctrl+G in the cull view) | Keeps it in that stack, also when it doesn't look alike or was taken much later |

**Undo** works per run, newest run first.
- It puts back the stacks, tags, reject flags and details the run changed.
- It doesn't touch anything you changed since then; it tells you what it skipped.
- An older run can't be undone while a newer run that changed the same photos is still applied.

## Your picks

When the shot you put in front (or the only favourite) isn't the one the culler would pick, the run
notes the culler's own pick and how your shot compared. **Auto-stack…** in the editor, `python -m
culler picks` and `GET /api/v1/picks` sum this up:
- how often you chose another best, of how many stacks;
- why the culler had passed over your shot: set aside for lighting, sharpness or eyes, or a runner-up
  that lost on the mix;
- settings that would have agreed with you:
  - `blur.min_ratio` just below your softest pick;
  - `lighting.tolerance` or `max_ev_gap`;
  - `eyes.max_open_gap` for half-blinks;
  - the `[ranking]` weights that would have picked most of your runner-ups, nearest to today's.

Nothing changes by itself. A suggestion needs at least 3 of your picks behind it. It comes with the run
options to preview it (**Preview with this** in the editor, `--options` on the command line) and the
`culler.toml` lines to keep it. A suggestion only looks at your picks, and it changes other stacks too,
so look at a preview of a day or an album first.

## Using it

**In the editor, from Immich's selection, and the stack window:** see
[Stacking and best pick](stacking.md), with pictures.

**Automatically.** New uploads are sorted once an upload batch has been quiet for 5 minutes and Immich
has made the previews.
- On its first start the culler only looks at photos uploaded from then on. Sort older photos from
  the editor or the command line.
- To get only suggestions instead of changes, set `CULLER_AUTO_APPLY=false`. The runs then appear as
  dry runs.

An Immich workflow can wake the culler right after each upload instead of waiting for its next check
(every 2 minutes). Set `CULLER_WEBHOOK_SECRET` on the culler, then create this workflow in Immich. You can
paste it into a new workflow's JSON editor, or send it to `POST /api/workflows`:

```json
{
  "name": "Wake the culler",
  "trigger": "AssetMetadataExtraction",
  "enabled": true,
  "steps": [
    {
      "method": "immich-plugin-core#webhook",
      "config": {
        "url": "http://immich-culler:8080/immich-raw/culler/api/v1/hooks/immich",
        "method": "POST",
        "headerName": "X-Culler-Secret",
        "headerValue": "the same secret"
      }
    }
  ]
}
```

**Command line** (inside the container: `docker compose exec immich-culler python -m culler …`):

```sh
python -m culler run --day 2024-05-01            # dry run: prints the stacks and why each shot lost
python -m culler run --day 2024-05-01 --apply    # changes Immich (also --album <id>, --from/--to, --ids)
python -m culler run --day 2024-05-01 --options '{"blur": {"min_ratio": 0.6}}'   # try other thresholds
python -m culler run --day 2024-05-01 --time --fresh   # how long each step took, measuring everything again
python -m culler calibrate --day 2024-05-01      # similarity and gap of neighbouring shots
python -m culler runs                            # recent runs
python -m culler undo <run id>
python -m culler picks                           # how often you chose another best, and suggestions
```

`--time` lists how long each step of the run took, and inside measuring and scoring each part of a
photo's work (download, each model, the RAW decode), with its count and mean. `--fresh` measures and
scores every photo again instead of taking them from the cache, so the parts show up. With
`CULLER_TIMING=true` every run is timed: the table goes to the log and to the run's report
(`timing`). Downloads run ahead on other threads, so the parts can add up to more than their step;
`wait for downloads` is how long the work stood still for one.

**Stopping a run.** The editor's **Stop** asks the culler to stop (`POST
/api/v1/runs/<id>/stop`). A waiting run ends at once, a running one at its next photo; it ends as
`stopped`, and what it measured so far stays cached. A run that is writing to Immich can't be
stopped. An Auto cull from the cull view is *watched*: the culler stops it when its page has not
asked about it for 30 seconds (the page was closed). Runs from the command line, the watcher and
the MCP server are never stopped that way.

`calibrate` helps tune the grouping. It lists each pair of neighbouring shots with their similarity and
time gap. It marks the pairs that would be grouped, and where a new moment would start.

## Settings

| Environment variable | Default | |
|---|---|---|
| `IMMICH_URL` | `http://immich-server:2283` | Immich as seen from the container |
| `IMMICH_API_KEY` or `IMMICH_API_KEY_FILE` | | The key of the user whose library it sorts |
| `CULLER_WATCH` | `true` | Sort new uploads automatically |
| `CULLER_AUTO_APPLY` | `true` | `false`: only suggest (dry runs) |
| `CULLER_WATCH_INTERVAL`, `CULLER_WATCH_QUIET` | `120`, `300` | Seconds between checks; quiet time after the last upload |
| `CULLER_WEBHOOK_SECRET` or `…_FILE` | | Turns on the webhook route |
| `CULLER_TAG_ROOT` | `Culling` | Root of the tags |
| `CULLER_THREADS` | `2` | Threads for the image model |
| `CULLER_TIMING` | `false` | Log how long each step of every run took (also `timing = true` in `culler.toml`) |

The API key needs these permissions:
- `asset.read`, `asset.view`, `asset.download`, `asset.update`
- `album.read`, `user.read`
- `stack.create`, `stack.read`, `stack.update`, `stack.delete`
- `tag.create`, `tag.read`, `tag.asset`

They were checked against Immich 3.4 and 4.0. Each container sorts the library of one user.

Thresholds go in `/data/culler.toml`. The sections and every default are in
[config.py](../services/culler/src/culler/config.py). For example:

```toml
[grouping]
max_gap_s = 120          # longer bursts with pauses
link_similarity = 0.88   # group a little more loosely
moment_gap_s = 1.5       # a pause longer than this starts a new burst
moment_similarity = 0.94 # a burst less alike than this to every earlier moment gets its own stack; 0 = off

[brackets]
enabled = true
min_frames = 3
min_spread_ev = 1.0      # the set's exposures span at least this many stops

[blur]
min_ratio = 0.6          # reject only clearly soft shots

[ranking]
order = ["lighting", "blur", "eyes"]
respect_favorites = true
sharpness_weight = 0.45  # the mix among the shots that pass every check (sums to 1)
exposure_weight = 0.35
eyes_weight = 0.2
close_margin = 0.03      # nearer than this is a close call

[aesthetic]
enabled = true           # TOPIQ's aesthetic score among the shots that pass every check
weight = 0.3             # its share of the mix above
span = 0.5               # this many points (of 10) below the stack's top score gets none of it
select = false           # auto select: set aside stacks (by their best) and single photos scoring below
min_score = 4.5          # ... this

[eyes]
enabled = true
max_open_gap = 0.3       # reject eyes this much less open than in the best shot (0.3 = 30 points)
laughs = true            # eyes shut while laughing are no blink (see "Laughing, not blinking")
laugh_smile = 0.5        # ... from this smile
laugh_margin = 0.15      # ... unless another shot has a face with open eyes smiling within this of it

[lighting]
people_first = true      # faces, or else people, count most for exposure
face_weight = 0.8
raw_source = "file"      # RAW exposure from the RAW file ("file") or Immich's preview ("preview", faster)

[people]
enabled = true           # people without a usable face (MediaPipe object detector)

[subjects]
enabled = true           # sharpness on the largest animal when every shot shows one
labels = ["bird", "cat", "dog", "horse"]   # default: COCO's ten animals

[smiles]
enabled = true
min_score = 0.4          # a face counts as smiling from this score

[marks]
enabled = true           # marks for deletion (see "Marks for deletion")
singles = true           # also judge photos without a burst (measures every photo)
dark_raw_high = -10.25   # too dark: the brightest 1 % of a RAW below this (log2 of white)
unsharp_fine = 0.004     # unsharp: less fine detail than this
```

## Resources

- **Speed:** about 0.3 s per photo on a desktop CPU (CLIP about 70 ms, the people and animal detector
  about 30 ms). With the marks for deletion every photo is measured, otherwise only photos that
  have a neighbour within 90 s.
- **Models:** CLIP, YuNet (faces), MediaPipe's face landmarker (eyes, smiles), its object
  detector EfficientDet-Lite0 (people and animals, 7 MB) and TOPIQ's aesthetic model (185 MB). TOPIQ
  is not downloaded at runtime: the Docker build fetches pyiqa's weights (checked against their
  hash) and exports them to ONNX with PyTorch in a build stage
  ([export_topiq.py](../services/culler/scripts/export_topiq.py)); the image only carries the
  `.onnx`. Its attention layers are stored as int8 (18 % faster, scores within 0.005 of the full
  model); its ResNet stays float32, as int8 there changes which shot wins. Without
  `topiq_iaa.onnx` in the models folder (for example `culler fetch-models` outside Docker), the best
  shot is picked without it. After updating to this version, every photo is measured again once,
  RAW files included (about 1.5 s more each on a desktop): faces are now found on a smaller copy
  of the preview, which finds some faces near the limits differently, and a burst's shots must be
  compared with faces found the same way.
- **Downloads:** for RAW files the original is downloaded as well, unless `raw_source = "preview"` (then only for the bursts asked for with **☀ Exact exposure**).

- **Cache:** measurements are cached in `/data`, so re-runs are quick.
- **Memory and size:** about 1.1 GB of RAM while working; TOPIQ adds about 0.4 GB to the image
  (1.5 GB in all, including the models).

### Faster without the RAW files

Downloading and decoding a RAW takes about 1.5 s, most of the time spent on a RAW.
`lighting.raw_source = "preview"` in `culler.toml`, or **Faster: RAW exposure from Immich's
preview** in Auto cull's ⚙ (and Auto-stack…), measures the exposure of RAW files on Immich's
preview instead. What gets worse:

- **Exposure in bursts:** Immich brightens RAW previews automatically, which evens out the
  differences. A shot 1.5 stops under can look normal and isn't set aside for lighting.
- **Exposure brackets:** RAW brackets aren't found, because their steps are hidden.
- **Too dark:** RAW files get the JPEG rule (below about 16 of 255 on the brightened preview), so it
  hardly ever fires.
- **Unchanged:** sharpness, eyes, smiles, faces, people, animals, CLIP and TOPIQ. They already use
  the preview. Camera JPEGs are not affected either way.

**Exact exposure for some bursts.** In the cull view, choose photos (for example a stack) and click
**☀ Exact exposure**: Auto cull runs again, and the bursts of the chosen photos are measured from
their RAW files ([The cull view](cull.md#ai-auto-cull)). A run's `lighting.raw_ids` does the same
through the API.

- **A whole burst:** every shot linked in time with a chosen photo is measured from its RAW file,
  so a stack never compares a RAW with a brightened preview.
- **Kept:** a burst measured from the RAW files stays so in later runs with `raw_source = "preview"`,
  without downloading again. New shots in that burst are measured from the RAW file too.
  **Remove Auto cull data** forgets it.
- **Switching back** to `raw_source = "file"` measures from the RAW files the shots that were
  measured on the preview.

## Known limits

- **Reject flag:** see the Immich note above.
- **Small faces:** faces under 40 px, as in group photos taken from afar, get no eyes verdict and no
  smile. The people detector still finds those people for exposure.
- **Smiles count, not how broad:** a shot with three slight smiles beats one with two big ones.
- **Laughing or blinking** is decided by the other shots of the moment, not by who is who: a face
  laughing with its eyes shut counts as a blink when someone else in another shot smiles as
  broadly with open eyes. That keeps the old verdict (rejected), never a new mistake.
- **Starting values:** the thresholds were tuned on test bursts. Check a dry run or `calibrate` on
  your own photos. This goes most of all for `moment_similarity`, set without real portrait or sport
  sessions to check it on.
- **Animals:** only COCO's ten. The detector looks at a 320 px copy of the photo, so a small bird far
  away isn't found, and the photo's sharpest areas count instead. An animal's box also holds some
  background: a sharp branch inside it still counts. Exposure isn't judged on animals.
- **Brackets:** they need the camera's exposure settings in Immich (shutter speed, aperture, ISO).
  RAW brackets need `lighting.raw_source = "file"` (the default), so **Faster: RAW exposure from
  Immich's preview** off: Immich's auto-brightened RAW previews hide the steps.
- **Compare stack and Auto-stack buttons:** they need the culler on the same address as Immich
  (the loader, the immich-raw container or the proxy setup). They don't show when the editor is
  on another address than Immich.
- **One library per container:** run one container per user.
