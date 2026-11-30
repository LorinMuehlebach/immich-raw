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

- **A cull view and "mark for deletion".** Today the culler only judges a shot against the others
  in its burst (photos with a neighbour within 90 s), so a lone black frame, a pocket shot or a
  receipt is never looked at, and the filmstrip lists RAWs only. Plan:
  - **Ground rules:** the culler only *marks* (tags `Culling/Delete?/…`); trashing happens after
    a review, into Immich's trash, a whole capture at a time. Keeping a marked photo tags it
    `Culling/Keep` and it is never marked again; favourites and photos with stars never are.
    Marks aim at 95 % precision: unclear photos are sorted, not marked.
  - **Step 0, a labelled set:** synthetic cases (the sample RAWs darkened, brightened, blurred in
    steps) and about 200 real photos labelled keep or delete, to set the thresholds and count
    false marks before anything is on by default.
  - **Severely under- or overexposed, really unsharp:** absolute checks on every photo, singles
    and every shot of a burst: too dark when even the brightest part is near black (RAW: below
    what can be pushed back), too bright when most of the frame is clipped, unsharp when even the
    sharpest 5 % has almost no fine detail. Protect night skies, fireworks, silhouettes, fog.
  - **A cull view** (`/immich-raw/cull`, from Immich's selection, an album, a day or the
    filmstrip): every file type, RAW + JPEG pairs and stacks as one item; grid, loupe and 2–4 up
    compare with synchronised zoom; P/X/U/0–5, D mark, K keep, Z 100 % on the eyes or sharpest
    spot, Tab next unreviewed; clipping overlay and histogram; filters and progress; works
    without the culler (the marks need it).
  - **Review marked:** by reason, most certain first, with the measurement; K keep, Del trash,
    Trash all shown (asks first), undo per run; kept photos feed threshold suggestions.
  - **Documents, screenshots, no subject** (hardest): screenshots from metadata (no camera,
    PNG, screen-sized); CLIP zero-shot against junk labels (document, receipt, whiteboard, screen,
    QR code, floor, pocket, finger) and keep labels, with text embeddings computed once and kept
    as constants; "no subject" only when there is almost no detail, nothing detected and CLIP
    agrees. Per category: off, mark, or archive / album "Documents" instead of the trash.
  - **Order:** step 0, the exposure and sharpness marks, the cull view, the review, then
    documents. Risk: CLIP confusing menus and posters with documents.
