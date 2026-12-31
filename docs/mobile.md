# Phones and tablets

The editor has a touch layout for phones and tablets:
- the panels are in tabs: **Edit**, **Crop**, **Heal**, **Masks** and **Presets** (presets,
  snapshots, history, export, AI Upscale and RAW file, with copy and paste at the bottom);
- below the photo when the device is upright, beside it when sideways;
- pinch to zoom and pan, double-tap a slider to reset it; crop, mask and spot handles are
  finger-sized;
- in **Heal**, tap the photo to add a spot; a pan or a pinch adds none. A small spot can be
  grabbed a little outside its circle, and its size handle sits just outside it;
- the panel folds away to give the photo the whole screen.

![On a phone: the photo above, the Edit tab below](images/mobile/phone.jpg)

![On a phone: the Masks tab](images/mobile/phone-masks.jpg)

![On a tablet, sideways: the panels beside the photo](images/mobile/tablet.jpg)

A phone's browser may not give one tab enough memory for the largest RAWs (45–60 megapixels need
about 2 GB). On plain HTTP the editor downloads the RAW again on every open, and AI Upscale handles
crops only ([Installation → Requirements](installation.md#requirements)).

## In Immich's app

Immich can be installed as an app from the browser: **Add to Home Screen** on a phone or tablet,
or the install button in the address bar of Chrome and Edge. The browser offers it over HTTPS only
([Installation → Requirements](installation.md#requirements)). The editor then opens in the app's window too, with no
browser bar around it:
- **Edit RAW** opens the editor in the app, and its **Back to Immich** button (or Esc) goes back;
- **Export** and **Cull** in the selection bar open their pages in the app as well, not in a
  new browser tab (in a browser tab they still open a new one);
- the app's title bar turns dark while the editor is open.

Immich's own phone app (from the app stores) is something else: it has no Edit RAW button.
