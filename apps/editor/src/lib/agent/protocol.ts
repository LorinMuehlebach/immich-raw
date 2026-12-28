// What the agent bridge (bridge.svelte.ts) offers the MCP server (services/editor-mcp), which calls
// it in the editor page with Playwright. Types only, shared by both sides; every value is plain JSON.
import type { Recipe, SettingsPatch } from '@immich-raw/recipe';
import type { ImageStats } from './stats.ts';

export type AgentExportPreset = 'low' | 'medium' | 'high';

export interface AgentState {
  status: 'loading' | 'auth' | 'error' | 'ready';
  error: string | null;
  warning: string | null;
  notice: string | null;
  asset: { id: string; originalFileName: string; isRaw: boolean; ownerId: string } | null;
  readOnly: boolean;
  /** Changes not saved to Immich yet. */
  dirty: boolean;
  copyId: string | null;
  copies: { id: string; name: string }[];
  recipe: Recipe;
  /** The photo's starting settings: the recipe's difference from these is "the edit". */
  start: Recipe;
  history: { steps: string[]; index: number };
  /** Full-resolution decode, needed by Save and export. */
  fullStatus: 'idle' | 'decoding' | 'ready' | 'error';
}

export interface AgentPreview {
  /** JPEG, base64. */
  jpeg: string;
  width: number;
  height: number;
  stats: ImageStats;
}

export interface AgentSaveResult {
  ok: boolean;
  notice: string | null;
  error: string | null;
  renderId: string | null;
  state: AgentState;
}

export interface AgentExport {
  base64: string;
  name: string;
  mime: string;
  width: number;
  height: number;
  notes: string[];
}

export interface AgentBridge {
  waitReady(timeoutMs: number): Promise<AgentState>;
  state(): AgentState;
  preview(patch: SettingsPatch | null, maxSide: number, quality: number): Promise<AgentPreview>;
  edit(patch: SettingsPatch, label: string, reset: boolean): AgentState;
  autoTone(): AgentState;
  undo(steps: number): AgentState;
  save(allowLookDownload: boolean): Promise<AgentSaveResult>;
  exportFile(preset: AgentExportPreset): Promise<AgentExport>;
}
