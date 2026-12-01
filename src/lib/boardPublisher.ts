/**
 * Storage + upload side of the live cheat-sheet board (see boardSheet.ts).
 *
 * A board is identified by a random id and protected by a random write token
 * that both live only in this browser's localStorage. The first upload claims
 * the id on the server (which stores a hash of the token); later uploads must
 * present the same token. The read side (`/board/:id`) needs only the id.
 *
 * To publish the same board from another PC, copy the "link code"
 * (`<id>.<token>`) from the Insights tab and paste it there.
 */
import { boardSheetFingerprint, type BoardSheet } from "./boardSheet";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface BoardConfig {
  id: string;
  token: string;
  /** Upload automatically whenever the saved keymap changes. */
  autoPublish: boolean;
  /** Free text shown under the layers on the board. */
  notes: string;
}

export interface BoardPublishState {
  fingerprint: string;
  publishedAt: string;
}

export const BOARD_CONFIG_KEY = "dya-studio-board-config";
export const BOARD_STATE_KEY = "dya-studio-board-state";
/** Window event fired after the config or publish state changes. */
export const BOARD_CHANGED_EVENT = "dya-studio-board-changed";

const ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

function randomString(bytes: number): string {
  const data = new Uint8Array(bytes);
  crypto.getRandomValues(data);
  let text = "";
  for (const byte of data) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function notify(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(BOARD_CHANGED_EVENT));
  }
}

export function loadBoardConfig(storage: StorageLike): BoardConfig | null {
  try {
    const raw = storage.getItem(BOARD_CONFIG_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<BoardConfig>;
    if (
      typeof parsed.id !== "string" ||
      !ID_PATTERN.test(parsed.id) ||
      typeof parsed.token !== "string" ||
      parsed.token.length < 16
    ) {
      return null;
    }
    return {
      id: parsed.id,
      token: parsed.token,
      autoPublish: parsed.autoPublish !== false,
      notes: typeof parsed.notes === "string" ? parsed.notes : "",
    };
  } catch {
    return null;
  }
}

export function saveBoardConfig(
  storage: StorageLike,
  config: BoardConfig | null,
): void {
  try {
    if (config) storage.setItem(BOARD_CONFIG_KEY, JSON.stringify(config));
    else storage.removeItem(BOARD_CONFIG_KEY);
    storage.removeItem(BOARD_STATE_KEY);
  } catch {
    // storage unavailable: the board just won't persist
  }
  notify();
}

export function createBoardConfig(): BoardConfig {
  return {
    id: randomString(12),
    token: randomString(24),
    autoPublish: true,
    notes: "",
  };
}

export function formatLinkCode(config: BoardConfig): string {
  return `${config.id}.${config.token}`;
}

export function parseLinkCode(
  code: string,
): { id: string; token: string } | null {
  const trimmed = code.trim();
  const dot = trimmed.indexOf(".");
  if (dot < 0) return null;
  const id = trimmed.slice(0, dot);
  const token = trimmed.slice(dot + 1);
  if (!ID_PATTERN.test(id) || !/^[A-Za-z0-9_-]{16,128}$/.test(token)) {
    return null;
  }
  return { id, token };
}

export function boardViewUrl(origin: string, id: string): string {
  return `${origin.replace(/\/$/, "")}/board/${id}`;
}

export function loadBoardPublishState(
  storage: StorageLike,
): BoardPublishState | null {
  try {
    const raw = storage.getItem(BOARD_STATE_KEY);
    return raw ? (JSON.parse(raw) as BoardPublishState) : null;
  } catch {
    return null;
  }
}

export type PublishResult =
  | { status: "published"; publishedAt: string }
  | { status: "unchanged" }
  | { status: "error"; message: string };

/**
 * Upload the sheet unless it matches what this browser last uploaded
 * (`force` skips that check).
 */
export async function publishBoardSheet(
  storage: StorageLike,
  config: BoardConfig,
  sheet: BoardSheet,
  options: { force?: boolean; fetchImpl?: typeof fetch } = {},
): Promise<PublishResult> {
  const fingerprint = boardSheetFingerprint(sheet);
  const previous = loadBoardPublishState(storage);
  if (!options.force && previous?.fingerprint === fingerprint) {
    return { status: "unchanged" };
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(`/api/board/${config.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.token}`,
      },
      body: JSON.stringify(sheet),
    });
  } catch (error) {
    return {
      status: "error",
      message: error instanceof Error ? error.message : String(error),
    };
  }
  if (!response.ok) {
    let message = `HTTP ${response.status}`;
    try {
      const body = (await response.json()) as { error?: string };
      if (body.error) message = body.error;
    } catch {
      // keep the status text
    }
    return { status: "error", message };
  }
  const state: BoardPublishState = {
    fingerprint,
    publishedAt: sheet.updatedAt,
  };
  try {
    storage.setItem(BOARD_STATE_KEY, JSON.stringify(state));
  } catch {
    // ignore
  }
  notify();
  return { status: "published", publishedAt: sheet.updatedAt };
}
