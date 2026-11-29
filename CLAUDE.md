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
