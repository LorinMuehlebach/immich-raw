// The manual on GitHub: the README lists every guide, docs/ holds them.
const REPO = 'https://github.com/LorinMuehlebach/immich-raw';

/** The README's list of guides, one per feature. */
export const MANUAL_URL = `${REPO}#features`;

/** One guide of docs/, by its file name without .md (for example "cull"). */
export const manualPage = (page: string): string => `${REPO}/blob/main/docs/${page}.md`;
