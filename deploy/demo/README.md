# Try it: a demo Immich with immich-raw

A throwaway Immich with immich-raw in front of it and eight RAW photos (Sony, Nikon, Canon,
Fujifilm and DNG; see [The photos](#the-photos)). Nothing else is needed but Docker. It doesn't touch an Immich you already run.

## Start it

There are two ways; both start the same demo.

**Straight from the registry** (macOS, Linux):

```sh
docker compose -f oci://ghcr.io/lorinmuehlebach/immich-raw-demo up -d
```

**From a downloaded compose file**: on Windows with Docker Desktop, and with Docker Compose
versions that can't run compose files from a registry.

```sh
curl -fsSLO https://raw.githubusercontent.com/LorinMuehlebach/immich-raw/main/deploy/demo/compose.yml
docker compose -f compose.yml up -d
```

In PowerShell, write `curl.exe` instead of `curl`. On Windows the `oci://` command currently fails
with `proxyconnect tcp: open ./pipe/dockerHttpProxy`. Compose sends the download through Docker
Desktop's proxy, a Windows named pipe, and can't open it (seen with Docker Compose 5.1.4).

The commands below use `-f oci://ghcr.io/lorinmuehlebach/immich-raw-demo`. With the downloaded
file, write `-f compose.yml` instead, in the folder you downloaded it to.

Then open **http://localhost:8088** and log in as `admin@example.com` / `raw-editor-e2e`. Open a
RAW from the album "immich-raw samples" and click the iris button (Edit RAW) in the viewer's
toolbar. Select photos in Immich, and the selection bar has **Export**, **Geotag** and **Cull
with immich-raw** (the [cull view](../../docs/cull.md)). The first start downloads Immich, its database and the sample photos, which takes a few
minutes. `docker compose -f oci://ghcr.io/lorinmuehlebach/immich-raw-demo logs seed` shows how far
the photos are.

**Not for your photos.** The login is public, and other devices on your network can open the demo.
Use your own Immich for real photos: see the [installation guide](../../docs/installation.md).

## With the culler: stacks of bursts

```sh
docker compose -f oci://ghcr.io/lorinmuehlebach/immich-raw-demo --profile culler up -d
```

This adds the culler and 15 test shots on 2015-06-01 (album "immich-raw bursts"): three bursts
with a too dark, a too bright and a blurred shot among sharp ones, and a single photo. They come
as RAW (DNG), RAW + JPEG pairs and JPEGs.

- **In the cull view:** open the album, select its photos (click the first one's check mark,
  then Ctrl+A), click **Cull with immich-raw** and then **✦ Auto cull**. It stacks the bursts,
  picks the best of each, sets the weak shots aside and marks photos to delete; ↑ ↓ go through
  a stack. More: [docs/cull.md](../../docs/cull.md).
- **In the editor:** open one of the RAWs from the album, then use **Auto-stack…** in the
  filmstrip: Preview shows the stacks it would make and why each shot lost; Apply makes them.
  More: [docs/culler.md](../../docs/culler.md).

The culler image is about 1.8 GB and is built for x86-64 only; on ARM computers (Apple
silicon) Docker runs it emulated and slowly.

## With other plugins

The demo runs immich-raw on its own, in front of Immich. With
[immich-plugin-loader](https://github.com/LorinMuehlebach/immich-plugins) in front instead,
immich-raw is one plugin among others, for example
[immich-video](https://github.com/LorinMuehlebach/immich-video); that is the setup the
[installation guide](../../docs/installation.md) recommends. immich-plugins has a demo of its own
with both plugins (`demo/compose.yml` there). It builds them from checkouts next to it, so it is for
development rather than a quick try.

## Other devices

The demo answers on every network address of the computer: open
`http://<this computer's address>:8088` on a phone or tablet. On Windows, allow Docker through the
firewall if it asks.

That is plain HTTP, so on those devices:
- the browser downloads the RAW again each time it opens one;
- AI Upscale handles crops only, because browsers give WebGPU only to secure pages.

On the computer itself, `localhost` counts as secure and everything works.

## Settings

Set these as environment variables for `docker compose`, for example
`DEMO_PORT=9000 docker compose -f oci://… up -d` (PowerShell: `$env:DEMO_PORT=9000` first).

| Variable | Default | |
|---|---|---|
| `DEMO_PORT` | `8088` | the port |
| `DEMO_BIND` | `0.0.0.0` | `127.0.0.1` keeps the demo to this computer |
| `DEMO_EMAIL`, `DEMO_PASSWORD` | `admin@example.com`, `raw-editor-e2e` | the login; set it on a network you share with others. It is made on the first start, so change it only together with `down -v` |

## Update and remove

```sh
docker compose -f oci://ghcr.io/lorinmuehlebach/immich-raw-demo pull
docker compose -f oci://ghcr.io/lorinmuehlebach/immich-raw-demo up -d
docker compose -f oci://ghcr.io/lorinmuehlebach/immich-raw-demo --profile culler down -v   # removes it with all its photos
```

Keep `--profile culler` in `down` even if you never used it: without it, a culler you started
once stays behind.

**A demo from before Immich 4.0** (it ran Immich 3.4) doesn't start after the update: its database
was made by Postgres 14, and the demo now uses Postgres 19 (`logs database` says "Found PostgreSQL
14 in /var/lib/postgresql/data"). Remove it with the `down -v` line above, then start it again; the
photos are uploaded again on the first start.

With the downloaded file, download it again before `pull`, so that you also get changes to the
demo itself.

## What's in it

- Immich 4.0.1 with its database (Postgres 19), without machine learning: smart search and face
  recognition don't work, the editor and the culler don't need them. Immich's security headers are
  on, as in a real 4.0 install.
- `immich-raw` in front of Immich, as in the README's quick setup.
- `seed`, which runs once per start: makes the account, uploads the photos into an album and
  creates the culler's API key. Starting again skips what is already there.
- With `--profile culler`: `seed-bursts` and the culler.

## For development

The demo is the same instance as the test Immich's Immich 4.0 variant in
[e2e/](../../e2e/README.md#immich-40), with the same address and login, so the e2e scripts run against it. To try changes, build the images from a
checkout (`-p` and the port keep it apart from the test Immich):

```sh
DEMO_PORT=8090 docker compose -f deploy/demo/compose.yml -f deploy/demo/compose.build.yml \
  -p immich-raw-demo-test --profile culler up -d --build
```

The e2e scripts run against it with `IMMICH_URL=http://127.0.0.1:8090`. They use Edge on Windows
and Playwright's Chromium on Linux ([e2e/README.md → Browsers](../../e2e/README.md#browsers)); on
Linux run `node_modules/.bin/playwright-core install chromium` once.

- [Dockerfile](Dockerfile) builds the seed image: the photos come from
  [fetch-photos.mjs](fetch-photos.mjs), and [make-bursts.mjs](make-bursts.mjs) makes the bursts
  from four of them with the culler's `make_burst.py`, as `e2e/cull.mjs` does.
- [seed.mjs](seed.mjs) uploads them, using `e2e/seed.mjs`.
- CI publishes the images and this compose file on every push to main and on version tags
  ([.github/workflows/images.yml](../../.github/workflows/images.yml)).

## The photos

The demo's RAWs, and the manuals' screenshots, are photos their authors share under free licences.
Thank you!

| File | Photo | Camera | Author | Licence |
|---|---|---|---|---|
| `venice-dawn.ARW` | [Venice Dawn 1](https://polyhaven.com/a/venice_dawn_1) | Sony ILCE-7R | Greg Zaal, Rico Cilliers (Poly Haven) | [CC0](https://polyhaven.com/license) |
| `night-piazza.ARW` | [Vignaioli Night](https://polyhaven.com/a/vignaioli_night) | Sony ILCE-7R | Greg Zaal, Rico Cilliers (Poly Haven) | [CC0](https://polyhaven.com/license) |
| `signal-hill.DNG` | [Signal Hill Sunrise](https://polyhaven.com/a/signal_hill_sunrise) | Canon EOS 70D | Greg Zaal, Rico Cilliers (Poly Haven) | [CC0](https://polyhaven.com/license) |
| `sky-on-fire.DNG` | [The Sky is on Fire](https://polyhaven.com/a/the_sky_is_on_fire) | Canon EOS 70D | Greg Zaal, Rico Cilliers (Poly Haven) | [CC0](https://polyhaven.com/license) |
| `lighthouse.NEF` | [Skagen Lighthouse](https://discuss.pixls.us/t/46318) | Nikon Z6 II | wrjfoto | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| `kitten.CR2` | [A picture of a kitten](https://discuss.pixls.us/t/42104) | Canon EOS 700D | dqpcoxeas | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| `cat.ARW` | [Big kitty in the brush](https://discuss.pixls.us/t/52989) | Sony ILCE-7M3 | Yannic (mino) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| `fog-sunrise.RAF` | [Foggy morning in the Duvenstedter Brook](https://discuss.pixls.us/t/54213) | Fujifilm X-T2 | Benjamin (piratenpanda) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |

The CC BY-SA photos are from the [Play Raw](https://discuss.pixls.us/c/processing/playraw/) threads
on discuss.pixls.us. The files are unchanged, renamed only; the bursts are made from them (cropped,
darkened, brightened, blurred and moved), and the screenshots show them edited. Those burst files and
screenshots are under CC BY-SA 4.0 as well.
