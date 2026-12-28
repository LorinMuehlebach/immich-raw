# Feature requests

Ideas that are wanted but not built yet, with what stands in the way.

## Export

- **Content Credentials (C2PA).** Signing an export needs a C2PA manifest (JUMBF in JPEG APP11
  segments), a hash of the file and a signature with an X.509 certificate. A self-signed certificate
  shows as an unknown signer, so this needs a certificate the user brings, or signing on a server.
- **More bits and spaces for AVIF and JPEG XL.** jSquash's JPEG XL encoder takes 8-bit sRGB only.
  Its AVIF encoder takes 10 and 12 bits, but Adobe RGB and ProPhoto have no colour code there and
  would need an ICC profile added to the file's item properties.

## Culling

The [cull view](cull.md) and the [marks for deletion](culler.md#marks-for-deletion) (too dark, too
bright, unsharp) are built. Still wanted:

- **Documents, screenshots, no subject.** Screenshots from metadata (no camera, PNG, screen-sized);
  CLIP zero-shot against junk labels (document, receipt, whiteboard, screen, QR code, floor,
  pocket, finger) and keep labels, with text embeddings computed once and kept as constants; "no
  subject" only when there is almost no detail, nothing detected and CLIP agrees. Per category: off,
  mark, or archive / album "Documents" instead of the trash. Risk: CLIP confusing menus and posters
  with documents.
- **A labelled set.** About 200 real photos labelled keep or delete, next to synthetic cases, to
  check the marks' thresholds against (aim: 95 % precision).
