/**
 * Live cheat-sheet board ("掲示ボード").
 *
 * Studio turns the loaded keymap into a small, self-describing JSON document
 * (labels already resolved, plus the physical key geometry) and uploads it to
 * the Worker (`/api/board/:id`). A separate lightweight viewer page
 * (`/board/:id`, public/board-view.html) polls that document and draws it —
 * meant for an always-on e-paper tablet (BOOX etc.) sitting next to the
 * keyboard. Because the viewer only needs strings and rectangles it has no
 * dependency on the Studio bundle, keycode tables or a keyboard connection.
 *
 * Everything in this module is pure (no fetch / storage) so it can be unit
 * tested; the network + localStorage side lives in boardPublisher.ts.
 */
import type {
  BehaviorBinding,
  Keymap,
  PhysicalLayout,
} from "@zmkfirmware/zmk-studio-ts-client/keymap";
import type { BehaviorBindingParametersSet } from "@zmkfirmware/zmk-studio-ts-client/behaviors";
import { formatBehaviorBinding, formatKeycode } from "./behaviorMetadata";
import type { KeyboardLayoutType } from "./keyboardLayouts";
import {
  HID_USAGE_PAGE_KEYBOARD,
  dropModifierFlags,
  extractModifierFlags,
  getHidUsageCode,
  getHidUsagePage,
} from "./keycodes";

export const BOARD_SHEET_VERSION = 1;

/** One key on one layer. */
export interface BoardKey {
  /** Tap / main label. Empty for transparent and none keys. */
  t: string;
  /** Hold label (layer name or modifier) for hold-tap keys. */
  h?: string;
  /** Special kinds the viewer draws differently. */
  k?: "trans" | "none";
}

export interface BoardLayer {
  name: string;
  keys: BoardKey[];
}

/** Key geometry in key units (1 = one 1u key). */
export interface BoardGeometryKey {
  x: number;
  y: number;
  w: number;
  h: number;
  r?: number;
  rx?: number;
  ry?: number;
}

export interface BoardSheet {
  v: number;
  title: string;
  /** ISO time the sheet was built. */
  updatedAt: string;
  geometry: BoardGeometryKey[];
  layers: BoardLayer[];
  /** Free text shown under the layers (combos, reminders...). */
  notes?: string;
}

interface BehaviorLike {
  displayName: string;
  metadata: BehaviorBindingParametersSet[];
}

export interface BoardLabelContext {
  layers: Array<{ id: number; name: string }>;
  keyboardLayout?: KeyboardLayoutType;
  runtimeMacros?: Array<{ slot: number; name?: string }>;
}

const TRANS_NAMES = new Set(["trans", "transparent"]);
const NONE_NAMES = new Set(["none"]);
const KEY_PRESS_NAMES = new Set(["key press", "kp", "key_press"]);

function layerName(
  id: number,
  layers: Array<{ id: number; name: string }>,
): string {
  const byId = layers.find((layer) => layer.id === id);
  const layer = byId ?? layers[id];
  return layer?.name || `L${id}`;
}

/** True when some parameter set of the behavior has param1 of kind `p1` and param2 of kind `p2`. */
function hasParamShape(
  behavior: BehaviorLike,
  p1: "layerId" | "hidUsage",
  p2: "hidUsage",
): boolean {
  return behavior.metadata.some(
    (set) =>
      set.param1.some((desc) => desc[p1] !== undefined) &&
      set.param2.some((desc) => desc[p2] !== undefined),
  );
}

/** Resolve one binding to the labels the board shows. */
export function describeBoardKey(
  binding: BehaviorBinding | undefined,
  behavior: BehaviorLike | undefined,
  context: BoardLabelContext,
): BoardKey {
  if (!binding) return { t: "", k: "none" };
  if (!behavior) return { t: "?" };
  const name = behavior.displayName.trim().toLowerCase();
  if (TRANS_NAMES.has(name)) return { t: "", k: "trans" };
  if (NONE_NAMES.has(name)) return { t: "", k: "none" };
  if (KEY_PRESS_NAMES.has(name)) {
    return { t: typedKeyLabel(binding.param1, context.keyboardLayout) };
  }
  // Hold-taps (Layer-Tap, Mod-Tap and custom ones such as "Alpha Layer-Tap"):
  // identified from the parameter metadata rather than the display name.
  if (hasParamShape(behavior, "layerId", "hidUsage")) {
    return {
      t: typedKeyLabel(binding.param2, context.keyboardLayout),
      h: layerName(binding.param1, context.layers),
    };
  }
  if (hasParamShape(behavior, "hidUsage", "hidUsage")) {
    return {
      t: typedKeyLabel(binding.param2, context.keyboardLayout),
      h: typedKeyLabel(binding.param1, context.keyboardLayout),
    };
  }
  return {
    t: shortenBehaviorLabel(
      formatBehaviorBinding(
        binding,
        { id: binding.behaviorId, ...behavior },
        {
          layers: context.layers.map((layer) => ({ ...layer, bindings: [] })),
          keyboardLayout: context.keyboardLayout,
          runtimeMacros: context.runtimeMacros,
        },
      ),
    ),
  };
}

/** Drop verbose behavior-name prefixes that waste space on a small key. */
export function shortenBehaviorLabel(label: string): string {
  const text = label
    .replace(/^Mouse Key Press\s+/i, "")
    .replace(/^MKP\s+/i, "")
    .replace(/^Bluetooth\s+/i, "BT ")
    .replace(/^Momentary Layer\s+/i, "MO ")
    .trim();
  const bt = text.match(/^BT Select Profile\s*(\d*)$/i);
  if (bt) return `BT${bt[1] || "0"}`;
  return BEHAVIOR_SHORT_NAMES[text.toLowerCase()] ?? text;
}

const BEHAVIOR_SHORT_NAMES: Record<string, string> = {
  "left click": "L-Click",
  "right click": "R-Click",
  "middle click": "M-Click",
  "button 4": "Back",
  "button 5": "Fwd",
  "serial update mode": "FW更新",
  "studio unlock": "Unlock",
  "bt clear": "BT Clear",
  "bt clear all": "BT Clear All",
};

/**
 * What a shifted / unshifted key actually types on the host, per OS keyboard
 * layout: HID code -> [plain, with Shift]. Only printable symbol keys are
 * listed; everything else uses its normal key name.
 */
const US_CHARS: Record<number, [string, string]> = {
  0x1e: ["1", "!"],
  0x1f: ["2", "@"],
  0x20: ["3", "#"],
  0x21: ["4", "$"],
  0x22: ["5", "%"],
  0x23: ["6", "^"],
  0x24: ["7", "&"],
  0x25: ["8", "*"],
  0x26: ["9", "("],
  0x27: ["0", ")"],
  0x2d: ["-", "_"],
  0x2e: ["=", "+"],
  0x2f: ["[", "{"],
  0x30: ["]", "}"],
  0x31: ["\\", "|"],
  0x32: ["#", "~"],
  0x33: [";", ":"],
  0x34: ["'", '"'],
  0x35: ["`", "~"],
  0x36: [",", "<"],
  0x37: [".", ">"],
  0x38: ["/", "?"],
  0x64: ["\\", "|"],
};

const JIS_CHARS: Record<number, [string, string]> = {
  ...US_CHARS,
  0x1f: ["2", '"'],
  0x23: ["6", "&"],
  0x24: ["7", "'"],
  0x25: ["8", "("],
  0x26: ["9", ")"],
  0x27: ["0", ""],
  0x2d: ["-", "="],
  0x2e: ["^", "~"],
  0x2f: ["@", "`"],
  0x30: ["[", "{"],
  // On a JIS host both the US "\\" and the non-US "#" key type "]".
  0x31: ["]", "}"],
  0x32: ["]", "}"],
  0x33: [";", "+"],
  0x34: [":", "*"],
  0x87: ["\\", "_"],
  0x89: ["¥", "|"],
};
delete (JIS_CHARS as Record<number, unknown>)[0x35];
delete (JIS_CHARS as Record<number, unknown>)[0x64];

const MODIFIER_KEY_NAMES: Record<number, string> = {
  0xe0: "Ctrl",
  0xe1: "Shift",
  0xe2: "Alt",
  0xe3: "Win",
  0xe4: "Ctrl",
  0xe5: "Shift",
  0xe6: "Alt",
  0xe7: "Win",
};

/** Modifier flag bits (left|right) in the order they are written. */
const MODIFIER_PREFIXES: Array<[number, string]> = [
  [0x01 | 0x10, "Ctrl"],
  [0x02 | 0x20, "Shift"],
  [0x04 | 0x40, "Alt"],
  [0x08 | 0x80, "Win"],
];
const SHIFT_FLAGS = 0x02 | 0x20;

/**
 * Label a key-press keycode by what it types: `LS(1!)` on a JIS host is "!",
 * an unshifted `/?` is "/", `LC(PgUp)` is "Ctrl+PgUp".
 */
export function typedKeyLabel(
  hidUsage: number,
  keyboardLayout?: KeyboardLayoutType,
): string {
  const mods = extractModifierFlags(hidUsage);
  const page = getHidUsagePage(hidUsage);
  const code = getHidUsageCode(hidUsage);
  const isKeyboard = page === HID_USAGE_PAGE_KEYBOARD || page === 0;
  const table = keyboardLayout === "JIS" ? JIS_CHARS : US_CHARS;
  const chars = isKeyboard ? table[code] : undefined;

  let base: string;
  let remaining = mods;
  if (chars) {
    if (mods & SHIFT_FLAGS && chars[1]) {
      base = chars[1];
      remaining = mods & ~SHIFT_FLAGS;
    } else {
      base = chars[0];
    }
  } else if (isKeyboard && MODIFIER_KEY_NAMES[code]) {
    base = MODIFIER_KEY_NAMES[code];
  } else {
    base = formatKeycode(dropModifierFlags(hidUsage), keyboardLayout);
  }
  const prefix = MODIFIER_PREFIXES.filter(([mask]) => remaining & mask).map(
    ([, name]) => name,
  );
  return prefix.length > 0 ? `${prefix.join("+")}+${base}` : base;
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function buildBoardGeometry(layout: PhysicalLayout): BoardGeometryKey[] {
  return layout.keys.map((key) => {
    const geometry: BoardGeometryKey = {
      x: round(key.x / 100),
      y: round(key.y / 100),
      w: round(key.width / 100),
      h: round(key.height / 100),
    };
    if (key.r) {
      geometry.r = round(key.r / 100);
      geometry.rx = round(key.rx / 100);
      geometry.ry = round(key.ry / 100);
    }
    return geometry;
  });
}

export function buildBoardSheet(input: {
  title: string;
  keymap: Keymap;
  layout: PhysicalLayout;
  behaviors: Map<number, BehaviorLike>;
  keyboardLayout?: KeyboardLayoutType;
  runtimeMacros?: Array<{ slot: number; name?: string }>;
  notes?: string;
  now?: Date;
}): BoardSheet {
  const context: BoardLabelContext = {
    layers: input.keymap.layers.map((layer, index) => ({
      id: layer.id,
      name: layer.name || `Layer ${index}`,
    })),
    keyboardLayout: input.keyboardLayout,
    runtimeMacros: input.runtimeMacros,
  };
  const keyCount = input.layout.keys.length;
  const sheet: BoardSheet = {
    v: BOARD_SHEET_VERSION,
    title: input.title,
    updatedAt: (input.now ?? new Date()).toISOString(),
    geometry: buildBoardGeometry(input.layout),
    layers: input.keymap.layers.map((layer, index) => ({
      name: layer.name || `Layer ${index}`,
      keys: Array.from({ length: keyCount }, (_, position) => {
        const binding = layer.bindings[position];
        return describeBoardKey(
          binding,
          binding ? input.behaviors.get(binding.behaviorId) : undefined,
          context,
        );
      }),
    })),
  };
  const notes = input.notes?.trim();
  if (notes) sheet.notes = notes;
  return sheet;
}

/** Content fingerprint that ignores the timestamp (used to skip no-op uploads). */
export function boardSheetFingerprint(sheet: BoardSheet): string {
  const { updatedAt: _ignored, ...rest } = sheet;
  void _ignored;
  const text = JSON.stringify(rest);
  // FNV-1a 32-bit — enough to detect "did anything change".
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${text.length.toString(16)}-${hash.toString(16)}`;
}

/** True when the sheet is worth publishing (labels actually resolved). */
export function isBoardSheetPublishable(sheet: BoardSheet): boolean {
  if (sheet.layers.length === 0 || sheet.geometry.length === 0) return false;
  const keys = sheet.layers.flatMap((layer) => layer.keys);
  const unresolved = keys.filter((key) => key.t === "?").length;
  return unresolved <= keys.length / 4;
}
