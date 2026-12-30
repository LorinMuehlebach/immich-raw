# Deploying next to your Immich

The editor is a set of static files. It must be served from the **same host as Immich**, under
`/immich-raw/`. That way it uses your Immich login and can call Immich's API directly. Immich doesn't
allow cross-origin API calls.

The step-by-step guide is [docs/installation.md](../docs/installation.md). This folder holds the files
behind it:

- **[Dockerfile](Dockerfile):** the immich-raw image. Published as `ghcr.io/lorinmuehlebach/immich-raw`
  by [.github/workflows/images.yml](../.github/workflows/images.yml). To build it yourself, run
  `docker build -f deploy/Dockerfile -t immich-raw .` from the repository root. The build
  downloads AI Denoise's model (darktable's RawNIND, 58 MB archive, GPL-3.0) from github.com and
  ships it in the image: browsers load it from the editor, not from the internet.
- **[nginx.conf.template](nginx.conf.template):** nginx inside the container. Its routes:
  - `/immich-raw/`: the editor;
  - `/immich-raw/culler/`: the culler (`CULLER_URL`, default `http://immich-culler:8080`);
  - `/immich-raw/config.json`: the editor's settings (`HEIC_DECODER`, `LIBHEIF_URL`, see
    [HEIC photos](#heic-photos-and-hevc-patents));
  - everything else: Immich (`IMMICH_URL`, default `http://immich-server:2283`), with the button
    script added to Immich's pages.
- **[compose.example.yml](compose.example.yml):** the services to add to Immich's compose file.
- **[immich-nginx.snippet.conf](immich-nginx.snippet.conf)** and **[Caddyfile.snippet](Caddyfile.snippet):**
  for the advanced setup, where your own proxy routes `/immich-raw/` and adds the button.
- **[demo/](demo/README.md):** the try-it demo, a throwaway Immich with immich-raw and sample
  photos from one `docker compose` command.
- **[https/](https/README.md):** optional HTTPS on a home network, with a Let's Encrypt certificate
  for a DuckDNS name that points at the server's LAN address. Built locally, not published yet.

## Quick setup: the container in front of Immich

Give the container Immich's port (`2283:80`) and take it away from `immich-server`. Everything that
used port 2283 now goes through immich-raw, which passes it on to Immich: browsers, the mobile apps
and your reverse proxy. Proxies that reach Immich by container name (`immich-server:2283`) must point
at `immich-raw:80` instead.

What it does for Immich traffic:
- uses the same settings as Immich's own reverse-proxy guide: uploads up to 50 GB, WebSockets for live
  updates, 600 s timeouts;
- passes uploads straight through;
- keeps the `X-Forwarded-*` headers an outer HTTPS proxy sets;
- asks Immich for its HTML pages uncompressed so it can add the script tag, then compresses them
  again for the browser.

## HEIC photos and HEVC patents

HEIC photos (iPhones and many Android phones) are coded with HEVC. HEVC is covered by patents in
many countries (among them the US, Japan, Korea, China and much of Europe), held by patent pools
and companies; the main ones run into the early 2030s. immich-raw contains no HEVC decoder.
`HEIC_DECODER` sets how the editor decodes HEIC photos:

- **`device`** (the default): the device's own HEVC decoder, which comes with its licence. Safari
  has one; Chrome and Edge have one where the hardware or the operating system decodes HEVC. Where
  there is none, the editor uses Immich's JPEG of the photo, as for any file the browser can't read.
- **`libheif`**: as `device`, then [libheif](https://github.com/strukturag/libheif) with libde265,
  a software HEVC decoder, for browsers without one (Firefox, older hardware). It isn't part of
  immich-raw: each browser downloads it from `LIBHEIF_URL` the first time it needs it (empty, the
  default: libheif-js 1.23.5 on jsDelivr, about 2 MB) and runs it only if it is exactly that file
  (SHA-256 `095194187be00d3e36335b8ad7f5552d70655e5e2159486d7d36cd4daa47bba9`). For a network without
  internet access, serve that file yourself and set `LIBHEIF_URL` to it (it must allow cross-origin
  requests). Turn this on only if decoding HEVC in software is allowed where you and your users
  are: you decide that, immich-raw can't. This is not legal advice.
- **`off`**: no HEIC decoding of immich-raw's own: Safari decodes HEIC itself, other browsers get
  Immich's JPEG.

Immich itself decodes HEIC on the server with libheif and libde265 to make its thumbnails.

The setting lives in nginx (`/immich-raw/config.json`). In the advanced setup below, where your
proxy sends `/immich-raw/` to the container, it works the same.

## Advanced setup: your own reverse proxy

- **nginx**: copy the parts of [immich-nginx.snippet.conf](immich-nginx.snippet.conf) into your config.
  It sends `/immich-raw/` to the editor container and adds the "Edit RAW" button script to Immich's pages.
- **Caddy**: see [Caddyfile.snippet](Caddyfile.snippet). The button script needs Caddy built with the
  `replace-response` plugin.
- **Other proxies** (Traefik, ...): route `/immich-raw/` to the editor container, then use the
  loader's userscript (below) for the button.

The editor sends `Cross-Origin-Opener-Policy`, `Cross-Origin-Embedder-Policy` and
`Cross-Origin-Resource-Policy` headers. Keep them: on HTTPS they make the page cross-origin
isolated, which lets the AI models (masks, AI Denoise, AI Upscale) use up to 4 CPU threads when the
browser has no WebGPU. The editor works without them, on one thread.

### Button without proxy changes: the loader's userscript

immich-raw no longer builds its own userscript. If your proxy can't edit Immich's HTML, run
[immich-plugin-loader](https://github.com/LorinMuehlebach/immich-plugins) next to the editor
(`PLUGINS: immich-raw=http://immich-raw:80`), route `/immich-plugins/` to it as well, and install
its userscript (`https://<your-immich>/immich-plugins/immich-plugins.user.js`) in Violentmonkey or
Tampermonkey. Change its `// @match https://immich.example.com/*` to your Immich address, keeping
the trailing `/*`. Steps: [docs/installation.md](../docs/installation.md), step 3 of the advanced
setup.

Don't use both the proxy injection and the userscript. If you do anyway, only one set of buttons
appears.

## Check

Open a RAW in Immich's viewer. An iris icon appears at the left of the toolbar. Clicking it opens
`/immich-raw/?asset=…` and shows the photo after a few seconds. On HTTPS the editor page is also
cross-origin isolated (`crossOriginIsolated` is `true` in the developer tools), which shows the
headers come through.

## Optional: the culler

The culler stacks bursts, puts the best shot in front and tags why the others lost.

1. Add the `immich-culler` service from [compose.example.yml](compose.example.yml), with an Immich
   API key in `culler.env`. The key's permissions are listed in
   [docs/culler.md](../docs/culler.md#settings).
2. In the quick setup the immich-raw container already routes `/immich-raw/culler/` to it. The nginx
   and Caddy snippets do too; that route must come before `/immich-raw/`.
3. Check: `https://<your-immich>/immich-raw/culler/api/v1/health` answers `{"ok": true, …}`, and the
   editor's filmstrip shows **Auto-stack…**.

[docs/installation.md](../docs/installation.md#optional-the-culler-auto-stack-and-best-pick) has the step-by-step setup.
