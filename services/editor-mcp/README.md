# immich-raw MCP server

Lets an AI agent edit and cull photos in Immich, as the Immich user whose API key it connects with.
Edits go through the real editor, running headless in Chromium: they render, save and show up in
the editor's History exactly like edits made by hand. Culling uses the culler service and the same
Immich tags, stars and stacks as the cull view.

## Connect

You need an Immich API key (Immich: **Account Settings → API Keys**). The agent can do only what
the key allows.

**Local (stdio):** one agent, the key in the environment.

```sh
npm ci && npm run build          # the editor the server drives (apps/editor/dist)
claude mcp add immich-raw -e IMMICH_URL=http://immich:2283 -e IMMICH_API_KEY=<key> \
  -- node /path/to/immich-raw/services/editor-mcp/src/main.ts
```

**Remote (HTTP):** any number of agents, each sending its own key. The server keeps no key of its
own: it checks each key with Immich (`/users/me`) and acts as that user.

```sh
node services/editor-mcp/src/main.ts --transport http --host 0.0.0.0 --immich-url http://immich:2283
claude mcp add --transport http immich-raw https://<host>/mcp --header "x-api-key: <key>"
```

`Authorization: Bearer <key>` works too. Keys travel in a header: serve it over HTTPS only (behind
the same reverse proxy as Immich). `--help` lists every option; each has an environment variable.

**Docker:** `docker build -f services/editor-mcp/Dockerfile -t immich-raw-mcp .` from the repository
root, then run it next to Immich (port 8790, `IMMICH_URL`, `RAW_MCP_CULLER_URL`):

```yaml
  immich-raw-mcp:
    image: immich-raw-mcp
    environment:
      IMMICH_URL: http://immich-server:2283
      RAW_MCP_GPU: vulkan            # leave out without a GPU (see Speed)
    devices:
      - /dev/dri:/dev/dri
    group_add:
      - '992'                        # example: the host's group of /dev/dri/renderD128 (stat -c %g /dev/dri/renderD128)
    restart: unless-stopped
```

## What a key needs

| To | Permissions |
|---|---|
| Search, read edits, preview (read-only) | `user.read`, `asset.read`, `asset.view`, `asset.download` |
| Edit and save | the above + `asset.upload`, `asset.update`, `stack.create`, `stack.update` |
| Stars, pick, reject, keep, marks | `asset.update`, `tag.read`, `tag.create`, `tag.asset` |
| Save or undo Auto cull, change its stacks | `asset.update`, `stack.create`, `stack.update`, `stack.delete`, `tag.read`, `tag.create`, `tag.asset` |
| Trash | `asset.delete` |

The server offers only the tools the key allows (`whoami` shows what's missing). A key with `all`
gets every tool.

## Tools

- **Find and read:** `whoami`, `list_params` (every setting with its range: patches use these
  paths), `search_photos`, `get_photo`, `get_recipe`, `check_patch`.
- **Edit:** `open_photo`, `preview` (a JPEG plus numbers: brightness in stops, clipping,
  saturation, colour cast; with a patch it changes nothing), `edit`, `auto_tone`, `undo`,
  `edit_state`, `save`, `edit_photos` (many photos), `export_photo`, `close_photo`.
- **Cull:** `cull_status`, `cull_preview` (Auto cull, nothing changes yet), `cull_save`,
  `cull_undo`, `cull_run_status`, `cull_runs`, `cull_lookup`, `cull_change_stacks`,
  `cull_make_best` (by the photo alone), `cull_decide` (stars, pick, reject, keep, marks),
  `cull_trash`, `cull_restore`. Auto cull needs the [culler](../culler/README.md); the rest doesn't.
  A preview's stack ids are provisional: saving makes the stacks anew.

`save` refuses when the edit in Immich changed since the agent opened the photo (someone saved it
in the editor meanwhile); `force: true` overwrites.

## Development

`--dev` (stdio only) adds `dev_screenshot` (the editor UI of an open photo), `dev_eval` (JavaScript
in its page, `editor` = the Editor), `dev_console` and `dev_check` (unit tests, typecheck,
`probe-versions`, build). With `--editor-url http://127.0.0.1:5173/immich-raw/` it drives the Vite
dev server, so editor changes need no build: `open_photo` with `reload: true` picks them up.

How it works: `src/host.ts` serves `apps/editor/dist` to Chromium on 127.0.0.1 and forwards `/api` to
Immich; `src/browser.ts` keeps one browser context per key (in memory: the key never reaches the
disk) and one page per open photo, opened with `?agent`; the page exposes
`globalThis.__rawAgent` ([apps/editor/src/lib/agent/](../../apps/editor/src/lib/agent/)).

## Speed: the GPU

Without `--gpu` Chromium renders with SwiftShader, on the CPU. With it, on the GPU through ANGLE:
Vulkan (`--gpu`, the default) or EGL/OpenGL ES (`--gpu egl`, for drivers without Vulkan). A 61 MP
RAW on an AMD Radeon 780M (integrated) against a 16-core CPU:

| | SwiftShader | `--gpu` |
|---|---|---|
| Open | 32 s | 3 s |
| Preview | 9–22 s | 0.1–0.2 s |
| Save or export (full-size render) | 5 min | 9 s |

Drivers don't all render alike, and an agent's save must look like the editor's. So at start,
`--gpu` renders the edit-version fixtures (`packages/recipe/src/fixtures/versions/`) and compares them
with their goldens, as `e2e/probe-versions.mjs` does (about 1 s). If they differ by more than 1/255,
or Chromium can't use the GPU at all, the server stops and says why. On the 780M, Vulkan (RADV)
passes; EGL (radeonsi) doesn't: its tone stage is up to 11/255 off. `--gpu-unchecked` skips the
check. The startup log and `whoami` name the renderer in use.

Chromium needs read/write access to `/dev/dri/renderD*` (the `render` or `video` group; in Docker
`devices` and `group_add` as above) and Mesa's drivers (in the image) or the vendor's.

## Limits

- Without a GPU: the times above, and Chromium uses several CPU cores while it renders.
- Each open photo holds its decoded RAW (up to ~2.4 GB at 61 MP): `--max-photos` (default 3 per
  key). Saves and exports run one at a time.
- Unsaved edits live in the server's browser, not in yours: save them, or they are gone when the
  server forgets the key (`--idle-minutes`, default 30).
- Fujifilm film looks and creative LUTs kept in your browser aren't in the server's: an edit using a
  missing film look renders as Color unless `save` gets `allowLookDownload: true`.
