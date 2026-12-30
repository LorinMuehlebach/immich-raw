# RawNIND spike: example crops

Side-by-side crops from `run.mjs` (WASM run, 2026-12-11). The numbers are in
[docs/spike-results.md](../../../docs/spike-results.md).

- `synthetic-iso3200-lighthouse.png`, `synthetic-iso12800-lighthouse.png`,
  `synthetic-iso51200-lighthouse.png`: the measured test. A clean ISO 100 Nikon Z 6II photo (the
  lighthouse) with shot and read noise added for the ISO in the name. From left: the clean truth,
  AHD without noise reduction, AHD + SCUNet (today's AI Denoise), RawNIND Bayer, RawNIND linear.
- `real-iso5000-venice-dawn.png`: a real Sony A7R crop at ISO 5000 (Play Raw "venice-dawn"), no
  truth. From left: AHD without noise reduction, AHD + SCUNet, RawNIND Bayer, RawNIND linear.

Licences of the two source photos: not recorded by the spike. Check them before these crops go
anywhere public (Play Raw files usually carry the uploader's licence, often CC BY-SA).
