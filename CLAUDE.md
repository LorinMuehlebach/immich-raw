# immich-raw: notes for Claude

## Edit versions: old edits must keep rendering the same

Every saved recipe (the edit stored on the RAW in Immich under `raw-editor.recipe`, in copies,
history entries and drafts) carries `version`: the immich-raw edit version that wrote it
(`RECIPE_VERSION` in [packages/recipe/src/recipe.ts](packages/recipe/src/recipe.ts)). Recipes
saved before the field existed count as version 1.

**Older edits are converted to the newest version automatically.** `normalizeRecipe` runs
`migrateRecipe`, which applies `RECIPE_MIGRATIONS[n]` (version n → n + 1) step by step, so the
editor, export and album export always work on a current-version recipe. The user never has to
convert anything by hand, and a converted edit must look exactly as it did before.

### When you make a breaking change

A breaking change is anything that would render an existing saved recipe differently: changing a
slider's scale, range or default, changing what a pipeline stage does with the same values,
renaming or restructuring a recipe field, changing how masks/curves/crop are interpreted. For each
one:

1. Bump `RECIPE_VERSION` by one.
2. Add `RECIPE_MIGRATIONS[old]`: rewrite a recipe of the old version so the *new* code renders it
   the same as the old code did (for example map the old slider value to the new scale, or set a
   new option to the value that reproduces the old behaviour). Never edit a released step.
3. Before bumping, make sure the old version's fixture `packages/recipe/src/fixtures/versions/v<old>.json`
   has a recipe that uses the feature you are changing (add one and write its golden with the old
   code, step 4, if it doesn't). Then add `v<new>.json`: recipes as the new version saves them,
   covering the changed feature. Never edit an older fixture after its version was released.
4. Write the golden of the new version: `node e2e/probe-versions.mjs --update` (writes only the
   current version's `e2e/versions-harness/golden/v<new>.json`). Never regenerate an older golden
   to make a test pass: the older goldens are the proof of how those edits looked.
5. Check: `npm test` (`packages/recipe/src/versions.test.ts`: a migration step for every old
   version, a fixture per version, everything loads at the current version) and
   `node e2e/probe-versions.mjs` (every old fixture, migrated, renders pixel-for-pixel like its
   golden, within GPU rounding). Both must pass. CI runs both on every pull request into main
   and on every merge into main ([.github/workflows/render-versions.yml](.github/workflows/render-versions.yml)).

If a change renders old recipes differently and you did not bump the version, the probe fails:
fix the change or add the migration; don't touch the golden.

Presets (`SettingsPatch`, stored in the browser and exported as JSON) and Lightroom XMP import are
not recipes and are not migrated by this. If a breaking change touches settings presets can hold,
convert presets too.

`version` is left out of the recipe hash (`renderRelevant`), so bumping it alone does not mark
existing renders as stale. A recipe from a newer immich-raw (`isNewerRecipe`) cannot be migrated
down; it is loaded as well as this version understands it.

## The culler's own version

The culler (`services/culler`) has its own version, `version` in
[services/culler/pyproject.toml](services/culler/pyproject.toml); its release images are tagged with
it, not with immich-raw's. When a change touches the culler (anything but its tests and Markdown),
raise that version once per release and run `uv lock` there. `.github/scripts/check-culler-version.sh`
fails otherwise (CI, on pull requests into main). Release notes name the culler version that goes
with the release, and say whether it changed.

## Manuals: update them before merging into main

Before merging anything into `main` (or opening a pull request into it), bring the manuals up to
date with what the change does. The editor and the cull view link to them on GitHub (? in their
headers, [apps/editor/src/lib/manual.ts](apps/editor/src/lib/manual.ts)), so `main` must describe
what users get.

- [README.md](README.md): the feature list and anything it summarises (a new feature, a renamed
  button, changed requirements).
- The guide in [docs/](docs/) for each feature the change touches (for example
  [docs/cull.md](docs/cull.md) for the cull view, [docs/culler.md](docs/culler.md) for the culler),
  with its keys, buttons, settings and limits as they are now.
- Screenshots in `docs/images/` that no longer match the UI: retake them with
  `node e2e/screenshots.mjs <section>` (see the comment at its top), don't edit them by hand.
- Other READMEs next to what changed (`deploy/`, `deploy/demo/`, `e2e/`, `services/culler/`).

Write in the manuals' style: short sentences, what the user sees and does, the exact labels from the
UI. A change with nothing user-facing needs no manual update; say so in the pull request.
