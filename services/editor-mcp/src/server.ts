// The MCP tools, for one caller (one Immich API key). Which tools a caller gets depends on what its
// key may do in Immich (auth.ts capabilities) and on the transport (files and dev tools: stdio only).
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { isRawFilename } from '@immich-raw/inject/raw';
import { defaultRecipe, type SettingsPatch } from '@immich-raw/recipe';
import { z } from 'zod';
import type { AgentPreview, AgentState } from '../../../apps/editor/src/lib/agent/protocol.ts';
import { capabilities } from './auth.ts';
import type { Browsers, Photo } from './browser.ts';
import { REPO_ROOT, type Config } from './config.ts';
import { CullDecisions, Culler, compactRun, cullSettings, type RunScope } from './cull.ts';
import { Immich, photoSummary, type Caller } from './immich.ts';
import { checkPatch, editState, paramTable, recipeChanges, storedFingerprint } from './recipe-tools.ts';

export const INSTRUCTIONS = `immich-raw: edit RAW photos stored in Immich, and cull shoots, as the Immich user whose API key you connected with.

Editing works like the immich-raw editor, because it is the editor (headless): an edit renders, saves and appears in the editor's History exactly as if made by hand.
1. Find photos: search_photos (dates, camera, album, person, file name). get_photo tells whether a photo has an edit and whether its saved JPEG is current.
2. list_params once: every slider's path, range and default; patches use those paths ({"basic": {"exposure": 0.5}}).
3. open_photo, then preview (with a trial patch, nothing changes) or edit (applies it as one History step). Both return a JPEG preview and numbers: medianEv (brightness in stops from middle grey), clipped highlights/shadows, saturation, cast (R-G, B-G on the midtones).
   auto_tone applies the editor's Auto (exposure, contrast, highlights, shadows, whites, blacks): a good starting point. undo steps back.
4. save renders at full size, uploads the JPEG to Immich stacked on the RAW and stores the edit on it (the RAW never changes). It refuses when the edit in Immich changed since you opened the photo.
edit_photos applies one patch (and/or Auto) to many photos, optionally saving each.

Culling: cull_preview runs Auto cull as a preview (nothing changes in Immich): it stacks bursts and picks the best of each, sets weak shots aside with the reason and the measurements, and marks photos to delete. cull_save saves exactly that preview; cull_undo takes a saved run back. cull_decide sets stars, pick, reject, keep and marks on whole shots, like the cull view's keys; cull_trash moves shots to Immich's trash (restorable). Auto cull needs the culler service; cull_decide and cull_trash don't.

Look at previews before saving, keep edits natural unless asked otherwise, and never trash photos the user didn't ask to remove.`;

export interface ServerContext {
  cfg: Config;
  caller: Caller;
  browsers: Browsers;
}

const text = (value: unknown): CallToolResult => ({ content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 1) }] });

const assetId = z.string().uuid().describe('Immich asset id of the photo (the RAW, or any photo)');
const copyId = z.string().optional().describe('A virtual copy of the edit (get_photo lists them); leave out for the main edit');
const patch = z.record(z.string(), z.unknown()).describe('Part of a recipe, e.g. {"basic": {"exposure": 0.5, "shadows": 25}} (list_params)');
const assetIds = z.array(z.string().uuid()).min(1).max(500);

function previewContent(p: AgentPreview, extra: Record<string, unknown> = {}): CallToolResult {
  return {
    content: [
      { type: 'image', data: p.jpeg, mimeType: 'image/jpeg' },
      { type: 'text', text: JSON.stringify({ ...extra, preview: { width: p.width, height: p.height }, stats: p.stats }, null, 1) },
    ],
  };
}

/** The edit as an agent reads it: what differs from the photo's starting settings. */
function stateSummary(s: AgentState) {
  return {
    photo: s.asset,
    readOnly: s.readOnly || undefined,
    unsaved: s.dirty,
    copyId: s.copyId,
    copies: s.copies.length ? s.copies : undefined,
    edit: recipeChanges(s.recipe, s.start),
    // Steps up to the current one; undone steps (redo would bring them back) separately.
    history: s.history.steps.slice(0, s.history.index + 1).slice(-15),
    undone: s.history.index + 1 < s.history.steps.length ? s.history.steps.slice(s.history.index + 1) : undefined,
    notice: s.notice ?? undefined,
    warning: s.warning ?? undefined,
  };
}

export function buildServer({ cfg, caller, browsers }: ServerContext): McpServer {
  const server = new McpServer({ name: 'immich-raw', version: '0.1.0' }, { instructions: INSTRUCTIONS });
  const immich = new Immich(cfg.immichUrl, caller);
  const culler = new Culler(cfg.cullerUrl, caller);
  const can = capabilities(caller.permissions);
  const stdio = cfg.transport === 'stdio';

  const open = async (id: string, copy: string | null, reload = false): Promise<{ photo: Photo; opened: boolean }> => {
    const items = reload || !(await browsers.find(caller, id, copy)) ? await immich.metadata(id) : null;
    const res = await browsers.open(caller, id, copy, { reload });
    if (items) res.photo.fingerprint = storedFingerprint(items, copy);
    return res;
  };

  const tagRoot = async () => {
    try {
      const s = await culler.status();
      return typeof s.tagRoot === 'string' && s.tagRoot ? s.tagRoot : 'Culling';
    } catch {
      return 'Culling';
    }
  };

  // ------------------------------------------------------------------ reading (no browser)

  server.registerTool('whoami', { description: 'The Immich user this key acts as, and which tools its permissions allow.', annotations: { readOnlyHint: true } }, async () =>
    text({
      user: { id: caller.userId, name: caller.userName, email: caller.email },
      immich: cfg.immichUrl,
      renderer: await browsers.renderer(),
      permissions: caller.permissions ?? 'not reported (all tools offered; Immich refuses what the key may not do)',
      canSave: can.save,
      canCullDecide: can.flag,
      canTrash: can.trash,
      canChangeCullerStacks: can.cull,
      missing: Object.fromEntries(Object.entries(can.missing).filter(([, v]) => v.length)),
    }),
  );

  server.registerTool(
    'list_params',
    { description: 'Every edit setting: recipe paths, ranges and defaults, setting groups, profiles, crop aspects, and the patch format.', annotations: { readOnlyHint: true } },
    async () => text(paramTable()),
  );

  server.registerTool(
    'search_photos',
    {
      description: 'Finds photos in Immich. Returns ids with camera, lens, date and exposure. Stacked photos (a RAW under its edited JPEG) are included.',
      inputSchema: {
        fileName: z.string().optional().describe('Part of the original file name'),
        takenAfter: z.string().optional().describe('ISO date/time'),
        takenBefore: z.string().optional().describe('ISO date/time'),
        albumId: z.string().uuid().optional(),
        personId: z.string().uuid().optional(),
        make: z.string().optional(),
        model: z.string().optional(),
        lens: z.string().optional(),
        city: z.string().optional(),
        favorite: z.boolean().optional(),
        rating: z.number().int().min(-1).max(5).optional(),
        rawOnly: z.boolean().optional().describe('Only RAW files (default false)'),
        page: z.number().int().min(1).optional(),
        size: z.number().int().min(1).max(250).optional().describe('Per page, default 50'),
      },
      annotations: { readOnlyHint: true },
    },
    async (a) => {
      const res = await immich.search({
        originalFileName: a.fileName,
        takenAfter: a.takenAfter,
        takenBefore: a.takenBefore,
        albumIds: a.albumId ? [a.albumId] : undefined,
        personIds: a.personId ? [a.personId] : undefined,
        make: a.make,
        model: a.model,
        lensModel: a.lens,
        city: a.city,
        isFavorite: a.favorite,
        rating: a.rating,
        type: 'IMAGE' as never,
        withExif: true,
        withStacked: true,
        page: a.page ?? 1,
        size: a.size ?? 50,
      });
      const items = res.assets.items.filter((x) => !a.rawOnly || isRawFilename(x.originalFileName));
      return text({ total: res.assets.total, nextPage: res.assets.nextPage, photos: items.map(photoSummary) });
    },
  );

  server.registerTool(
    'get_photo',
    {
      description: 'A photo: camera, lens, exposure, rating, tags, its stack, and its edit in Immich (edited?, the saved JPEG, whether that JPEG is out of date, virtual copies).',
      inputSchema: { assetId, copyId },
      annotations: { readOnlyHint: true },
    },
    async (a) => {
      const [asset, items] = await Promise.all([immich.asset(a.assetId), immich.metadata(a.assetId)]);
      const s = await editState(items, a.copyId ?? null);
      const { recipe, ...edit } = s;
      return text({
        ...photoSummary(asset),
        isRaw: isRawFilename(asset.originalFileName),
        canEdit: asset.ownerId === caller.userId,
        edit: { ...edit, changes: recipe ? recipeChanges(recipe, defaultRecipe()) : undefined },
      });
    },
  );

  server.registerTool(
    'get_recipe',
    {
      description: "The edit saved in Immich for a photo, converted to the current edit version, and what it changes from the default settings. Use an open photo's edit_state for unsaved changes.",
      inputSchema: { assetId, copyId },
      annotations: { readOnlyHint: true },
    },
    async (a) => {
      const s = await editState(await immich.metadata(a.assetId), a.copyId ?? null);
      if (!s.recipe) return text({ edited: false, note: 'No saved edit: the photo opens with its starting settings.' });
      return text({ edited: true, savedVersion: s.savedVersion, newerThanThisServer: s.newerThanThisServer || undefined, changes: recipeChanges(s.recipe, defaultRecipe()), recipe: s.recipe });
    },
  );

  server.registerTool(
    'check_patch',
    {
      description:
        'Checks a patch without applying it: the values clamped to their range, the paths that do nothing, the groups it touches, and the resulting changes. On an open photo it is checked against its current edit.',
      inputSchema: { patch, assetId: assetId.optional(), copyId },
      annotations: { readOnlyHint: true },
    },
    async (a) => {
      const photo = a.assetId ? await browsers.find(caller, a.assetId, a.copyId ?? null) : null;
      const state = photo ? await photo.call('state') : null;
      const base = state?.recipe ?? defaultRecipe();
      const c = checkPatch(a.patch as SettingsPatch, base);
      return text({
        against: state ? 'the open photo' : 'the default settings',
        groups: c.groups,
        clamped: c.clamped,
        ignored: c.ignored,
        changes: recipeChanges(c.recipe, state?.start ?? defaultRecipe()),
      });
    },
  );

  // ------------------------------------------------------------------ editing (headless editor)

  server.registerTool(
    'open_photo',
    {
      description:
        "Opens a photo in the headless editor (download + decode: seconds to minutes for a large RAW; later calls reuse it). Returns the current edit as changes from the photo's starting settings. reload: open again from Immich (unsaved changes come back as the editor's draft).",
      inputSchema: { assetId, copyId, reload: z.boolean().optional() },
      annotations: { readOnlyHint: true },
    },
    async (a) => {
      const { photo, opened } = await open(a.assetId, a.copyId ?? null, a.reload);
      return text({ opened, ...stateSummary(await photo.call('state')) });
    },
  );

  server.registerTool(
    'preview',
    {
      description: 'Renders the photo (opening it if needed) as a JPEG with statistics. With a patch, shows the edit with that patch on top without changing anything: use it to try values.',
      inputSchema: {
        assetId,
        copyId,
        patch: patch.optional(),
        maxSide: z.number().int().min(128).max(2560).optional().describe('Longest side in pixels, default 1024'),
        quality: z.number().min(0.3).max(1).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (a) => {
      const { photo } = await open(a.assetId, a.copyId ?? null);
      let extra: Record<string, unknown> = {};
      if (a.patch) {
        const c = checkPatch(a.patch as SettingsPatch, (await photo.call('state')).recipe);
        extra = { clamped: c.clamped.length ? c.clamped : undefined, ignored: c.ignored.length ? c.ignored : undefined };
      }
      return previewContent(await photo.call('preview', (a.patch as SettingsPatch) ?? null, a.maxSide ?? 1024, a.quality ?? 0.85), extra);
    },
  );

  // Editing without saving would leave the agent's work nowhere: the same permissions as save.
  if (can.save) {
    server.registerTool(
      'edit',
      {
        description:
          "Applies a patch to the open photo's edit as one History step (not saved to Immich until save). reset: start from the photo's starting settings first. Returns a preview unless preview is false.",
        inputSchema: { assetId, copyId, patch, label: z.string().max(60).optional().describe('History label, default "Agent edit"'), reset: z.boolean().optional(), preview: z.boolean().optional() },
      },
      async (a) => {
        const { photo } = await open(a.assetId, a.copyId ?? null);
        const before = await photo.call('state');
        const c = checkPatch(a.patch as SettingsPatch, before.recipe);
        const s = await photo.call('edit', a.patch as SettingsPatch, a.label ?? 'Agent edit', !!a.reset);
        const info = { ...stateSummary(s), clamped: c.clamped.length ? c.clamped : undefined, ignored: c.ignored.length ? c.ignored : undefined };
        if (a.preview === false) return text(info);
        return previewContent(await photo.call('preview', null, 1024, 0.85), info);
      },
    );

    server.registerTool(
      'auto_tone',
      {
        description: "Applies the editor's Auto: sets Exposure, Contrast, Highlights, Shadows, Whites and Blacks from the photo (one History step). Returns a preview unless preview is false.",
        inputSchema: { assetId, copyId, preview: z.boolean().optional() },
      },
      async (a) => {
        const { photo } = await open(a.assetId, a.copyId ?? null);
        const s = await photo.call('autoTone');
        if (a.preview === false) return text(stateSummary(s));
        return previewContent(await photo.call('preview', null, 1024, 0.85), stateSummary(s));
      },
    );

    server.registerTool('undo', { description: "Steps back in the open photo's History.", inputSchema: { assetId, copyId, steps: z.number().int().min(1).max(50).optional() } }, async (a) => {
      const photo = await browsers.find(caller, a.assetId, a.copyId ?? null);
      if (!photo) throw new Error('That photo is not open: open_photo first.');
      return text(stateSummary(await photo.call('undo', a.steps ?? 1)));
    });
  }

  server.registerTool(
    'edit_state',
    { description: "The open photo's current edit (saved or not): changes from its starting settings, unsaved?, History.", inputSchema: { assetId, copyId }, annotations: { readOnlyHint: true } },
    async (a) => {
      const photo = await browsers.find(caller, a.assetId, a.copyId ?? null);
      if (!photo) throw new Error('That photo is not open: open_photo first.');
      return text(stateSummary(await photo.call('state')));
    },
  );

  const saveOne = async (photo: Photo, force: boolean, allowLookDownload: boolean) => {
    const now = storedFingerprint(await immich.metadata(photo.assetId), photo.copyId);
    if (!force && now !== photo.fingerprint) {
      throw new Error(
        'The edit in Immich changed since this photo was opened here (saved from the editor or by another agent). open_photo with reload: true starts from that edit; save with force: true overwrites it.',
      );
    }
    const res = await browsers.heavy(() => photo.call('save', allowLookDownload));
    if (!res.ok) throw new Error(res.error ?? 'Saving failed.');
    photo.fingerprint = storedFingerprint(await immich.metadata(photo.assetId), photo.copyId);
    return { saved: true, renderId: res.renderId, ...stateSummary(res.state), notice: res.notice ?? undefined };
  };

  if (can.save) {
    server.registerTool(
      'save',
      {
        description:
          "Saves the open photo's edit to Immich, as the editor's Save does: renders at full size (can take minutes without a GPU), uploads the JPEG stacked on the RAW, stores the edit. The RAW is never changed; the previous JPEG goes to Immich's trash.",
        inputSchema: {
          assetId,
          copyId,
          force: z.boolean().optional().describe('Save even when the edit in Immich changed since the photo was opened'),
          allowLookDownload: z.boolean().optional().describe('Download Fujifilm film looks if the edit uses one that is missing (default false: renders as Color)'),
        },
        annotations: { destructiveHint: false, idempotentHint: true },
      },
      async (a) => {
        const photo = await browsers.find(caller, a.assetId, a.copyId ?? null);
        if (!photo) throw new Error('That photo is not open: open_photo and edit it first.');
        return text(await saveOne(photo, !!a.force, !!a.allowLookDownload));
      },
    );

    server.registerTool(
      'edit_photos',
      {
        description: 'Edits many photos one after another: optionally Auto tone, then the patch, then (save: true) saves each. Each photo is closed afterwards. Returns what happened to each.',
        inputSchema: {
          assetIds: assetIds.max(200),
          patch: patch.optional(),
          autoTone: z.boolean().optional().describe('Apply Auto before the patch'),
          reset: z.boolean().optional().describe("Start from each photo's starting settings"),
          save: z.boolean().optional(),
          label: z.string().max(60).optional(),
        },
      },
      async (a) => {
        const results: unknown[] = [];
        for (const id of a.assetIds) {
          try {
            const { photo } = await open(id, null);
            if (a.reset) await photo.call('edit', {}, 'Reset', true);
            if (a.autoTone) await photo.call('autoTone');
            let s = await photo.call('state');
            if (a.patch) s = await photo.call('edit', a.patch as SettingsPatch, a.label ?? 'Agent edit', false);
            const out = a.save ? await saveOne(photo, false, false) : { saved: false, edit: recipeChanges(s.recipe, s.start) };
            results.push({ assetId: id, ok: true, ...(a.save ? { renderId: (out as { renderId?: string }).renderId } : {}), edit: (out as { edit?: unknown }).edit });
            if (a.save) await browsers.close(caller, id, null);
          } catch (e) {
            results.push({ assetId: id, ok: false, error: e instanceof Error ? e.message : String(e) });
          }
        }
        return text({ results });
      },
    );
  }

  server.registerTool(
    'export_photo',
    {
      description: stdio
        ? "Renders the open photo's edit (saved or not) with one of the editor's export presets (low / medium / high, as set in the editor) and writes the file into dir."
        : "Renders the open photo's edit (saved or not) with one of the editor's export presets (low / medium / high) and returns the file.",
      inputSchema: {
        assetId,
        copyId,
        preset: z.enum(['low', 'medium', 'high']).optional(),
        ...(stdio ? { dir: z.string().describe('Absolute folder to write the file into') } : {}),
      },
      annotations: { readOnlyHint: !stdio },
    },
    async (a) => {
      const { photo } = await open(a.assetId, a.copyId ?? null);
      const file = await browsers.heavy(() => photo.call('exportFile', a.preset ?? 'high'));
      const info = { name: file.name, mime: file.mime, width: file.width, height: file.height, notes: file.notes.length ? file.notes : undefined };
      const dir = (a as { dir?: string }).dir;
      if (stdio && dir) {
        if (!isAbsolute(dir)) throw new Error('dir: an absolute path');
        mkdirSync(dir, { recursive: true });
        const path = join(dir, file.name.replace(/[/\\]/g, '_'));
        writeFileSync(path, Buffer.from(file.base64, 'base64'));
        return text({ ...info, path });
      }
      return {
        content: [
          { type: 'resource', resource: { uri: `immich-raw://export/${a.assetId}/${encodeURIComponent(file.name)}`, mimeType: file.mime, blob: file.base64 } },
          { type: 'text', text: JSON.stringify(info) },
        ],
      };
    },
  );

  server.registerTool(
    'close_photo',
    { description: "Closes the photo's editor page (frees its memory). Unsaved changes stay as a draft until the server forgets this key.", inputSchema: { assetId, copyId } },
    async (a) => text({ closed: await browsers.close(caller, a.assetId, a.copyId ?? null) }),
  );

  // ------------------------------------------------------------------ culling

  const scope = z
    .union([
      z.object({ kind: z.literal('assets'), ids: assetIds.max(5000) }),
      z.object({ kind: z.literal('day'), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
      z.object({ kind: z.literal('album'), id: z.string().uuid() }),
    ])
    .describe('Which photos: {"kind":"assets","ids":[…]}, {"kind":"day","date":"2026-05-01"} or {"kind":"album","id":"…"}');
  const waitSeconds = z.number().int().min(0).max(3600).optional().describe('How long to wait for the culler (default 300); a run still going comes back with its progress: cull_run_status later');
  const maxStacks = z.number().int().min(1).max(2000).optional();

  server.registerTool(
    'cull_status',
    { description: 'Whether the culler (Auto cull) is installed and whose library it works on, its models (eyes, people, aesthetic), tag root and watcher.', annotations: { readOnlyHint: true } },
    async () => text(await culler.status()),
  );

  server.registerTool(
    'cull_preview',
    {
      description:
        'Auto cull as a preview (nothing changes in Immich): stacks bursts and re-takes, ranks each stack (best, runner-up, set aside with the reason: lighting, blur, eyes, uninteresting) with the measurements behind it, and marks photos to delete (too dark, too bright, unsharp). cull_save then saves exactly this. Its groupIds are provisional: saving makes the stacks anew (cull_save and cull_lookup give the saved ones). Needs the culler.',
      inputSchema: {
        scope,
        similarity: z.number().min(0.5).max(0.99).optional().describe('How alike two shots must be to share a stack (cull view default 0.92)'),
        aesthetic: z.boolean().optional().describe('Let the aesthetic model help pick the best'),
        autoSelect: z.boolean().optional().describe('Set aside photos the aesthetic model scores below minAesthetic'),
        minAesthetic: z.number().min(1).max(10).optional(),
        eyes: z.boolean().optional(),
        smiles: z.boolean().optional(),
        people: z.boolean().optional(),
        brackets: z.boolean().optional(),
        settings: z.record(z.string(), z.record(z.string(), z.unknown())).optional().describe('Further culler settings by section, as in culler.toml'),
        force: z.boolean().optional().describe('Also stack shots whose stack was taken apart before'),
        edits: z
          .object({ remove: z.array(z.string()), join: z.record(z.string(), z.array(z.string())) })
          .optional()
          .describe('Stack changes on top, by frameId: remove = take shots out of their stack; join = {stack frameId: [frameIds to add]}'),
        waitSeconds,
        maxStacks,
      },
      annotations: { readOnlyHint: true },
    },
    async (a) => {
      const body: Record<string, unknown> = { scope: a.scope as RunScope, dryRun: true };
      const settings = cullSettings(a, a.settings as never);
      if (Object.keys(settings).length) body.options = settings;
      if (a.force) body.force = true;
      if (a.edits && (a.edits.remove.length || Object.keys(a.edits.join).length)) body.edits = a.edits;
      const run = await culler.wait(await culler.startRun(body), (a.waitSeconds ?? 300) * 1000);
      return text(compactRun(run, a.maxStacks));
    },
  );

  server.registerTool(
    'cull_run_status',
    { description: 'A culler run: its progress, or its result (stacks, verdicts, marks).', inputSchema: { runId: z.string(), maxStacks }, annotations: { readOnlyHint: true } },
    async (a) => text(compactRun(await culler.run(a.runId), a.maxStacks)),
  );

  server.registerTool(
    'cull_runs',
    { description: "The culler's recent runs (previews, saves, undos).", inputSchema: { limit: z.number().int().min(1).max(200).optional() }, annotations: { readOnlyHint: true } },
    async (a) =>
      text((await culler.runs(a.limit ?? 20)).runs.map((r) => ({ runId: r.id, status: r.status, preview: r.dryRun, createdAt: r.createdAt, summary: r.summary, undone: r.undoneAt ?? undefined }))),
  );

  server.registerTool(
    'cull_lookup',
    {
      description: 'What the culler last decided for these photos (stack, role, reason, measurements) and their marks for deletion.',
      inputSchema: { assetIds: assetIds.max(2000) },
      annotations: { readOnlyHint: true },
    },
    async (a) => text(await culler.lookup(a.assetIds)),
  );

  if (can.cull) {
    server.registerTool(
      'cull_save',
      {
        description: 'Saves an Auto cull preview to Immich exactly as previewed: Immich stacks with the best in front, verdict tags under the tag root, marks for deletion. cull_undo takes it back.',
        inputSchema: { runId: z.string().describe("The preview's runId"), waitSeconds, maxStacks },
      },
      async (a) => text(compactRun(await culler.wait(await culler.apply(a.runId), (a.waitSeconds ?? 300) * 1000), a.maxStacks ?? 20)),
    );

    server.registerTool('cull_undo', { description: 'Takes back a saved culler run (Auto cull or a stack change).', inputSchema: { runId: z.string(), waitSeconds } }, async (a) =>
      text(compactRun(await culler.wait(await culler.undo(a.runId), (a.waitSeconds ?? 300) * 1000), 0)),
    );

    server.registerTool(
      'cull_change_stacks',
      {
        description:
          "Changes the culler's stacks in Immich now (the culler remembers it on later runs): remove = frameIds to take out of their stack; join = {frameId in a stack: [frameIds to add to it]}; release = take every culler stack among these photos apart (forget: also drop what it measured). Undo with cull_undo.",
        inputSchema: {
          assetIds: assetIds.max(5000).describe('The photos concerned (the culler adds the rest of their stacks)'),
          remove: z.array(z.string()).optional(),
          join: z.record(z.string(), z.array(z.string())).optional(),
          release: z.boolean().optional(),
          forget: z.boolean().optional(),
          waitSeconds,
        },
      },
      async (a) => {
        const body: Record<string, unknown> = { scope: { kind: 'assets', ids: a.assetIds }, dryRun: false };
        if (a.release) {
          body.release = true;
          if (a.forget) body.forget = true;
        } else body.edits = { remove: a.remove ?? [], join: a.join ?? {} };
        return text(compactRun(await culler.wait(await culler.startRun(body), (a.waitSeconds ?? 300) * 1000), 50));
      },
    );

    server.registerTool(
      'cull_make_best',
      {
        description: "Puts this shot in front of its culler stack (a saved one: preview stacks aren't in Immich yet); the culler keeps the choice on later runs.",
        inputSchema: { assetId, waitSeconds },
      },
      async (a) => {
        // By the shot alone: a preview's group ids are provisional (saving makes the stacks anew).
        const info = (await culler.lookup([a.assetId])).items[a.assetId] as { groupId?: string | null } | undefined;
        if (!info?.groupId) throw new Error("That photo is in none of the culler's stacks in Immich (cull_save a preview first; cull_lookup shows where a photo is).");
        return text(compactRun(await culler.wait(await culler.makeBest(info.groupId, a.assetId), (a.waitSeconds ?? 120) * 1000), 5));
      },
    );
  }

  if (can.flag) {
    server.registerTool(
      'cull_decide',
      {
        description:
          "The cull view's decisions, on whole shots (the RAW, its camera JPEG and edits): rate (0-5 stars, 0 clears), pick (Immich favourite), reject, clear (neither), keep (never marked for deletion), unkeep, mark (for deletion), unmark (also the culler's marks, for good).",
        inputSchema: {
          assetIds: assetIds.max(500),
          action: z.enum(['rate', 'pick', 'reject', 'clear', 'keep', 'unkeep', 'mark', 'unmark']),
          rating: z.number().int().min(0).max(5).optional(),
        },
      },
      async (a) => {
        const d = new CullDecisions(immich, await tagRoot());
        switch (a.action) {
          case 'rate':
            if (a.rating === undefined) throw new Error('rating: 0 to 5');
            await d.flag(a.assetIds, { kind: 'rate', rating: a.rating });
            break;
          case 'pick':
          case 'reject':
          case 'clear':
            await d.flag(a.assetIds, { kind: a.action });
            break;
          case 'keep':
          case 'unkeep':
            await d.keep(a.assetIds, a.action === 'keep');
            break;
          case 'mark':
          case 'unmark':
            await d.mark(a.assetIds, a.action === 'mark');
            break;
        }
        return text({ done: a.action, photos: a.assetIds.length });
      },
    );
  }

  if (can.trash) {
    server.registerTool(
      'cull_trash',
      {
        description: "Moves whole shots (every file of each) to Immich's trash. Restorable with cull_restore, and from Immich's trash until it is emptied. Only when the user asked to remove them.",
        inputSchema: { assetIds: assetIds.max(500) },
        annotations: { destructiveHint: true },
      },
      async (a) => text({ trashed: await new CullDecisions(immich, await tagRoot()).trash(a.assetIds) }),
    );

    server.registerTool('cull_restore', { description: "Brings photos back from Immich's trash (the ids cull_trash returned).", inputSchema: { assetIds: assetIds.max(5000) } }, async (a) => {
      await immich.restore(a.assetIds);
      return text({ restored: a.assetIds.length });
    });
  }

  if (cfg.dev && stdio) registerDevTools(server, { cfg, caller, browsers });
  return server;
}

// ------------------------------------------------------------------ development (stdio --dev)

const CHECKS: Record<string, { cmd: string; args: (filter?: string) => string[] }> = {
  unit: { cmd: 'npx', args: (f) => ['vitest', 'run', ...(f ? [f] : [])] },
  typecheck: { cmd: 'npm', args: () => ['run', 'check'] },
  versions: { cmd: 'node', args: () => ['e2e/probe-versions.mjs'] },
  build: { cmd: 'npm', args: () => ['run', 'build'] },
};

function run(cmd: string, args: string[], timeoutMs: number): Promise<{ code: number | null; output: string }> {
  return new Promise((ok) => {
    const p = spawn(cmd, args, { cwd: REPO_ROOT, env: process.env });
    let out = '';
    const add = (d: Buffer) => {
      out += d.toString();
      if (out.length > 200_000) out = out.slice(-100_000);
    };
    p.stdout.on('data', add);
    p.stderr.on('data', add);
    const timer = setTimeout(() => p.kill('SIGTERM'), timeoutMs);
    p.on('close', (code) => {
      clearTimeout(timer);
      ok({ code, output: out });
    });
  });
}

function registerDevTools(server: McpServer, { caller, browsers }: ServerContext): void {
  const pageOf = async (id: string, copy?: string) => {
    const photo = await browsers.find(caller, id, copy ?? null);
    if (!photo) throw new Error('That photo is not open: open_photo first.');
    return photo;
  };

  server.registerTool(
    'dev_screenshot',
    {
      description: 'Development: a screenshot of the editor page the photo is open in (the full editor UI, as a user sees it).',
      inputSchema: { assetId, copyId, fullPage: z.boolean().optional() },
      annotations: { readOnlyHint: true },
    },
    async (a) => {
      const photo = await pageOf(a.assetId, a.copyId);
      const png = await photo.run(() => photo.page.screenshot({ fullPage: !!a.fullPage }));
      return { content: [{ type: 'image', data: png.toString('base64'), mimeType: 'image/png' }] };
    },
  );

  server.registerTool(
    'dev_eval',
    {
      description: "Development: evaluates a JavaScript expression in the photo's editor page; `editor` is the Editor (globalThis.__editor, ?debug). Awaited; the result comes back as JSON.",
      inputSchema: { assetId, copyId, expression: z.string() },
    },
    async (a) => {
      const photo = await pageOf(a.assetId, a.copyId);
      const result = await photo.run(() =>
        photo.page.evaluate(async (expr) => {
          const editor = (globalThis as { __editor?: unknown }).__editor;
          const value = await new Function('editor', `return (async () => (${expr}))()`)(editor);
          return JSON.parse(JSON.stringify(value ?? null, (_k, v) => (typeof v === 'bigint' ? String(v) : v)));
        }, a.expression),
      );
      return text(result);
    },
  );

  server.registerTool(
    'dev_console',
    { description: "Development: the editor page's console messages and errors (last 300).", inputSchema: { assetId, copyId, clear: z.boolean().optional() }, annotations: { readOnlyHint: true } },
    async (a) => {
      const photo = await pageOf(a.assetId, a.copyId);
      const lines = [...photo.console];
      if (a.clear) photo.console.length = 0;
      return text(lines.join('\n') || '(no messages)');
    },
  );

  server.registerTool(
    'dev_check',
    {
      description:
        'Development: runs a check in the repository and returns its exit code and the end of its output. unit = vitest (filter: a path), typecheck = npm run check, versions = e2e/probe-versions.mjs (old edits render as before), build = npm run build (then open_photo with reload: true to load it).',
      inputSchema: { check: z.enum(['unit', 'typecheck', 'versions', 'build']), filter: z.string().optional() },
    },
    async (a) => {
      const c = CHECKS[a.check]!;
      const { code, output } = await run(c.cmd, c.args(a.filter ? resolve(REPO_ROOT, a.filter) : undefined), 15 * 60_000);
      return text(`exit ${code}\n${output.slice(-12_000)}`);
    },
  );
}
