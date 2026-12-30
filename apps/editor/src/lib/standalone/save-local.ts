// Save in the standalone editor (mode.ts): the edit's settings go on the photo kept in this
// browser, under the keys Save uses on an Immich asset (the original edit's, or its virtual
// copy's). No JPEG is made: Export downloads the photo when it is wanted.
import { APP_ID, RECIPE_KEY, cloneRecipe, type Recipe } from '@immich-raw/recipe';
import { copyValue, parseCopy, recipeKeyFor, type CopyMeta } from '../immich/copies.ts';
import { readMetadata, writeMetadata } from '../immich/save.ts';

/** Stores `recipe` as the photo's edit (or its copy's); the stored recipe comes back. */
export async function saveEditLocally(assetId: string, recipe: Recipe, copy: CopyMeta | null = null): Promise<Recipe> {
  const saved = cloneRecipe(recipe);
  delete saved.pending;
  delete saved.render;
  saved.app = APP_ID;
  if (!copy) {
    // A JSON round trip drops undefined fields.
    await writeMetadata(assetId, RECIPE_KEY, JSON.parse(JSON.stringify(saved)) as Record<string, unknown>);
    return saved;
  }
  // A copy keeps the name it has now (it may have been renamed in another tab).
  const key = recipeKeyFor(copy.id);
  const stored = parseCopy(key, await readMetadata(assetId, key));
  await writeMetadata(assetId, key, copyValue({ ...copy, name: stored?.name ?? copy.name, recipe: saved }));
  return saved;
}
