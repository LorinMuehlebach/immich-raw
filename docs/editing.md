# Editing

The right-hand panels follow Lightroom's Develop module. Click a panel's name to open or close
it; double-click a slider's name to reset it.

A panel whose settings differ from the photo's starting ones has a dot after its name, and a
**Reset** that puts them back. **Reset all** on Basic resets the whole edit.

## Basic

Profile, white balance (as shot, presets, custom, or the picker: W, then click something neutral
in the photo), exposure, contrast, highlights, shadows, whites, blacks, texture, clarity, dehaze,
vibrance and saturation.

**Auto** next to WB (Ctrl+Shift+U) sets Temp and Tint so the grey things in the photo come out
grey: walls, stone, clouds, a grey shirt. It goes by surfaces with some texture, so a big blue sky,
calm water or a lawn don't turn grey. It stays near the camera's own white balance when the photo
has little grey in it. It is one step in History, and WB shows Custom afterwards.

**Auto tone (Ctrl+U)** sets exposure, contrast, highlights, shadows, whites and blacks for the
photo. Shift+double-click a slider name to set only that slider. The gear next to Auto sets how it
behaves.

**HDR** (under Tone, not in Lightroom) compresses a wide range: the brightest and darkest areas
move towards the midtones, the detail stays. Auto tone takes it into account, and
Shift+double-click on its name picks an amount that fits the photo. It is meant for
[merged brackets](hdr.md) and for RAWs with more range than the screen shows.

The editor with Basic open is on [Getting started](getting-started.md#2-edit-in-the-browser).

## Profiles

Color, Vivid, Portrait, Landscape, Neutral, Monochrome and Linear, plus the Fujifilm film looks
(Provia, Velvia, Astia, Classic Chrome, Reala Ace, Pro Neg. Hi and Std, Classic Neg., Nostalgic
Neg., Eterna, Eterna Bleach Bypass) for photos from any camera.
- Vivid, Portrait, Landscape and the film looks have an Amount slider (0 to 200 %).
- A Fujifilm RAW opens with the film simulation it was shot with. Acros and the other monochrome
  simulations open as Monochrome, with a B&W mix for the red, yellow or green filter.
- While a Fujifilm RAW loads, the picture on screen is the camera's own JPEG, which every RAF carries in
  its first few megabytes: it shows as soon as those have arrived, before the rest of the file has
  downloaded and well before the RAW is decoded. Other RAWs show Immich's preview as before. The
  **Camera** section at the bottom of the right-hand panels lists what the camera wrote about the
  shot (film simulation, dynamic range, white balance, sharpness, highlight and shadow tone, grain,
  Color Chrome and more); it is read only.
- Lightroom's names for these profiles ("Adobe Vivid", "Camera CLASSIC CHROME") are recognised when
  importing presets and sidecars ([Lightroom import](lightroom.md)).

![Classic Chrome, one of the Fujifilm film looks, with its Amount slider](images/editing/profile.jpg)

### Fujifilm film looks

The looks are community look tables by
[abpy](https://github.com/abpy/FujifilmCameraProfiles) (CC BY-NC-SA 4.0), modelled on the
camera-matching profiles for Fujifilm X cameras. They are not part of immich-raw: the editor asks
before downloading them from GitHub (about 15 MB, once) and keeps them in the browser. A Fujifilm
RAW offers the download when it opens; without it, the photo shows with Color.

The looks are DNG profile tables (hue, saturation and value changes plus a tone curve) applied
after the editor's own camera colour, so very saturated colours can differ a little from
Lightroom's camera-matching profiles.

### Creative LUTs

**LUT**, under Profile, puts a 3D LUT (a `.cube` file) on top of any profile, with a **LUT Amount**
slider (0 to 100 %). **Import .cube…** at the end of its list adds files to this browser's LUT
library, and the last one goes on the photo; ✕ removes the chosen LUT from the library.
- The LUT works on the photo in sRGB, after the profile and before Color Grading, the way LUTs
  made for photo editors (and for video in Rec. 709) expect. Colours outside sRGB come into it.
- 3D LUTs from 2 to 128 points with the usual 0 to 1 range work; 1D LUTs and other ranges don't.
- The library stays in the browser. An edit names its LUT by the table inside the file, so in
  another browser the photo shows without it, with a note, until the same file is imported there.
- It is copied, pasted and kept in presets with the profile. A preset or paste that has the profile
  but no LUT takes the photo's LUT off.

## Tone Curve

Parametric and point curves, RGB and per channel.

- **Point Curve** (under the RGB curve) sets Lightroom's curves: **Linear**, **Medium Contrast** or
  **Strong Contrast**. A curve you change shows as Custom.
- **Refine Saturation** (0–100, at the bottom of the panel): a contrast curve on RGB makes colours
  more saturated, as in Lightroom. 100 keeps that; lower takes the extra colour back out and keeps
  the brightness the curve gives. The Red, Green and Blue curves still work per colour.

![An S-curve on the point curve](images/editing/tone-curve.jpg)

## Color Mixer

Hue, saturation and luminance for 8 colour bands. With the targeted adjustment tool (the target
icon), drag up or down on a colour in the photo. With the Monochrome profile it becomes the B&W mix.

![Color Mixer with the targeted adjustment tool](images/editing/color-mixer.jpg)

## Color Grading and Calibration

**Color Grading:** shadow, midtone, highlight and global wheels, blending and balance.
**Calibration:** shadow tint and the red, green and blue primaries.

![Color Grading: teal shadows and warm highlights](images/editing/color-grading.jpg)

## Detail

Sharpening, with Alt-drag previews of its sliders, and luminance and colour noise reduction. Look at
it at 100 % (double-click the photo, or Z).

![Detail at 100 % zoom](images/editing/detail.jpg)

### AI Denoise

**AI Denoise**, the first slider under Noise Reduction, removes noise with an AI model: darktable's
raw denoiser (RawNIND). It works best on high-ISO photos.

- Move **AI Denoise** above 0 and let go. On a photo it isn't computed for yet, a square appears
  on the photo with a loupe in the corner: the detail under the square without AI Denoise on the
  left and with it on the right, enlarged 2x. Drag the square to another detail, and drag across
  the loupe to move the divider. Only that detail is denoised: a few seconds, even without a
  graphics card. **Hide preview** (or Esc) closes it; **Preview a detail** opens it again.
- **Compute** denoises the whole photo: the panel shows the progress and a **Cancel** button. The
  photo shows without it until it is done.
- The slider is the amount: 100 uses the denoised photo, 50 is half way. Changing it is instant,
  in the preview too.
- It works on the photo as decoded, before every other edit. Changing exposure, white balance,
  masks or anything else never makes it out of date, so it never has to be computed again.
- The result is kept in this browser. Opened again, the photo shows with it after the
  full-resolution decode. Another browser, or a photo whose result was pushed out (the browser keeps
  about 1 GB of them), shows **Not computed for the whole photo yet**, with **Preview a detail**
  and **Compute**.
- Exports always include it. If this browser doesn't have it, the export computes it first
  (**AI Denoise** in the progress). Album exports do the same for each photo.
- With AI Denoise on, turn **Luminance** down: the two add up.

How long it takes: about 20 s for a 24 MP photo with a graphics card the browser can use (WebGPU:
open the editor over HTTPS or on `localhost`), 7 to 10 minutes on four CPU threads, longer on plain
HTTP (one thread). The panel says roughly how long before you press **Compute**; the preview
shows whether it is worth it first. The model (31 MB) comes with immich-raw: the browser loads it
from your server once, after asking. The photo never leaves the browser.

## Lens Corrections

- Lens profiles from the [Lensfun](https://lensfun.github.io) database (distortion, chromatic
  aberration, vignetting), or the correction a DNG carries.
- Automatic chromatic aberration removal.
- Manual distortion, defringe and lens vignetting.
- Lens shading of phones and drones: the gain maps a DNG carries for its dark, tinted corners
  (GainMap) are applied with the profile, on top of a Lensfun profile too. The profile's
  **Vignetting** slider scales them like the vignetting (0 turns them off), and **Lens Shading
  from the DNG** turns them off or on. Edits saved before immich-raw applied lens shading keep it
  off, so they look as they did; tick it to add it. Defective pixels a DNG lists (FixBadPixels)
  are not fixed.

![Lens Corrections: the Lensfun profile of the Canon kit zoom removes the dark corners and the distortion](images/editing/lens.jpg)

## Transform

Vertical and horizontal perspective, rotate, aspect, scale, offsets and Constrain Crop.

![Transform: a vertical perspective correction; without Constrain Crop the uncovered edges show white](images/editing/transform.jpg)

**Guided Upright** (Shift+T, or **Draw guides** in the Transform panel): drag along edges that
should be vertical or horizontal, such as the sides of a building, up to four guides. The photo
straightens when you let go:
- one guide turns it like Straighten;
- two along converging edges make them parallel and upright;
- a third and fourth across fix the other direction as well.

Drag a guide's ends to adjust it; click it and press Delete to remove it; Enter or **Done** when
finished. The sliders apply on top, Constrain Crop keeps the crop inside the straightened photo, and
the guides stay on the photo when it is cropped or turned. The correction assumes the lens's focal
length (from the photo, 35 mm-equivalent); with two guides each way it is measured from the guides
instead. If the result looks squashed or stretched, Aspect corrects it.

![Guided Upright: guides along the house's corner and the arch's pillar](images/editing/upright.jpg)

## Effects

Post-crop vignetting (three styles) and grain.

![A post-crop vignette and grain](images/editing/effects.jpg)

**Lens Blur (AI)** blurs what lies in front of or behind the depths you keep sharp, like a lens
with a shallow depth of field:
- **Focus Near** and **Far** choose the depths that stay sharp (0 is the nearest part of the photo,
  100 the farthest); the blur grows with the distance from them.
- **Blur Amount** sets the strongest blur, about 1 % of the photo's diagonal at 100.
- **Bokeh:** round or hexagonal out-of-focus highlights.
- The depth comes from the same AI model as the [Depth Range](masks.md#ai-masks) mask (27 MB,
  downloaded once, after asking). It runs in the browser.
- Sharp things don't smear into a blurred background; a blurred foreground doesn't spread over a
  sharp subject behind it either, so its edges stay crisp.

## Crop and straighten

R opens the crop tool: aspect presets (X swaps the orientation), the angle, and rotating by 90°
(Ctrl+[ and Ctrl+]). Enter or R closes it.

**Enter a ratio…** at the end of the Aspect list keeps the crop to a ratio of your own, such as
65 × 24 for a panorama or 2.39 × 1 for a cinema frame. Type both sides and press Enter (or
**Apply**); Escape closes the fields. The long side can be up to 20 times the short one. X swaps it
like a preset. The ratio you typed last stays in the list, in every photo, in this browser.

![The crop tool with a square crop and a slight angle](images/editing/crop.jpg)

## Spot removal

**Heal** in the header (or Q) removes dust, blemishes, small distractions and red eye. Click a
spot: the editor takes pixels from a place nearby that looks alike and shows it as a dashed circle.

- **Heal** makes those pixels take on the light and colour around the spot, so the edge doesn't
  show. **Clone** copies them as they are, for straight lines and patterns.
- **Remove (AI)** has no source: an AI model paints what is likely behind the spot. Use it for
  things nothing nearby could cover, like a sign, a bin or a person in the background. The first
  one asks before downloading the model from Hugging Face (28 MB, kept in the browser); each spot
  then takes a few seconds, shown by a moving outline and "Removing…" in the panel. The photo is
  not uploaded anywhere. Moving or resizing the spot runs the model again; Feather and Opacity
  don't.
- **Red Eye** has no source either. Choose it, then click the middle of an eye and size the circle
  to cover the eye. The red pupil inside turns dark grey; the iris, the white catchlight and the
  skin stay. **Pupil Size** decides how pale a red still counts as pupil (raise it when red is left
  at the pupil's edge, lower it when the skin around goes grey). **Darken** decides how dark the
  pupil turns. Red eye is judged in the colours as shot, so White Balance doesn't change it.
- Drag the spot or its dashed source to move it. Drag the handle on a selected spot's edge, or
  press [ and ], to change its size.
- **Size**, **Feather** (how much of the edge fades out) and **Opacity** change the selected spot;
  with none selected, they set the next one.
- **New source** (/) takes the pixels from another place (not for Remove (AI) and Red Eye).
  **Remove spot** (Delete) and **Clear all** take spots off.

![Spot removal: a healed spot and the dashed circle its pixels come from](images/editing/heal.jpg)

Dragging the photo when zoomed in pans it and adds no spot; on phones and tablets **Heal** is a
tab ([Phones and tablets](mobile.md)). Spots stay on the photo when you crop, straighten or turn it. Before/after (\) shows the photo
without them. Remove (AI) works on the half-size photo, so a large removed area is a little
softer than the rest at full size. Lightroom's spots and red eye aren't imported yet ([Lightroom import](lightroom.md)).

## JPEGs and other photos that aren't RAWs

JPEG, PNG, WebP, HEIC and other photos without a RAW open in the editor too, but they won't edit as
well. The camera has already set their white balance, contrast and sharpening, and kept only 8 bits
per colour, so big changes to exposure, highlights or shadows show banding and blown-out areas
sooner. The editor says so the first time you open one, and the title shows "JPEG, not a RAW" (or
PNG, HEIC, ...).

What's different from a RAW:

- They start as they are: the profile **None (as shot)**, and no sharpening, noise reduction or lens
  profile. The camera did those already; you can still add them.
- White balance starts at As Shot, which reads as about 6500 K (daylight). Lower values warm the
  photo, higher ones cool it.
- Clipped highlights can't be recovered: the detail isn't in the file.
- Convert to DNG isn't offered: there is no sensor data to keep.
- HEIC photos (iPhones and many Android phones) open at full size with their wide-gamut colours
  (Display P3) kept, and 10-bit HEICs keep their 10 bits, where the device can decode HEVC itself:
  Safari, and Chrome and Edge on most computers and phones from the last years. Firefox can't. Your
  administrator can also allow a downloaded decoder for browsers without one, or turn HEIC
  decoding off ([deploy/README.md](../deploy/README.md#heic-photos-and-hevc-patents)).
- Where the HEIC can't be decoded that way, and for HDR HEICs (PQ or HLG) and TIFF files, the
  editor works on Immich's full-size JPEG of the photo; without full-size previews turned on in
  Immich's settings, that's the 1440 px preview. It warns every time and says why: **This device
  can't decode HEIC.** (with where the original opens), the decoder couldn't be downloaded, an HDR
  photo, or HEIC decoding turned off on the server. Export album and saving drafts of other photos
  say so too, naming the photos that came out smaller.
- Wide-gamut colours in other formats (a Display P3 JPEG, for example) are reduced to sRGB.

Saving works as for a RAW: the edit is stored with the photo, and the JPEG of your edit is stacked
on top of it.

## DNGs compressed with JPEG XL

Recent Samsung and Apple phones, and Adobe's DNG Converter, can store a DNG's raw image as JPEG XL
(DNG 1.7). These open like any other DNG. The editor decodes the JPEG XL in the browser first, which
adds a few seconds to the first open of a large photo.

- Lossless ones keep everything the RAW has: white balance, colour, the black and white levels.
- Lossy ones store colours already, not the sensor's values. They open with white balance As Shot
  at about 6500 K (daylight), like a JPEG; the colours are the ones the phone stored.
- A layout the editor doesn't handle (planar samples, sub-tile blocks) says so instead of opening.

## Next

- [Masks](masks.md): apply most of these to part of the photo.
- [Workflow](workflow.md): before/after, history, presets and copying settings to other photos.
