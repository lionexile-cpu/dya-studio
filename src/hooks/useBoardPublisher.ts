/**
 * Builds the live-board sheet from a useKeymap() instance and keeps the
 * published board in sync (see lib/boardSheet.ts, lib/boardPublisher.ts).
 *
 * `autoSync: true` (used by the Keymap tab, where edits and saves happen)
 * uploads automatically a few seconds after the keymap settles in a saved
 * state — on connect, after "Save", after a profile import, etc. Unsaved
 * in-progress edits are never published.
 */
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ConnectionContext } from "../components/DeviceConnection";
import { KeyboardLayoutContext } from "../contexts/KeyboardLayoutContext";
import {
  BOARD_CHANGED_EVENT,
  loadBoardConfig,
  loadBoardPublishState,
  publishBoardSheet,
  type BoardConfig,
  type BoardPublishState,
  type PublishResult,
} from "../lib/boardPublisher";
import {
  boardSheetFingerprint,
  buildBoardSheet,
  isBoardSheetPublishable,
  type BoardSheet,
} from "../lib/boardSheet";
import type { UseKeymapReturn } from "./useKeymap";

const AUTO_SYNC_DELAY_MS = 3000;

/**
 * The newest SAVED sheet from any useKeymap() instance. The Keymap tab and the
 * Insights tab each own an independent keymap copy, and edits saved in the
 * Keymap tab never reach the Insights copy — so publishing "this instance's"
 * sheet from Insights could push an outdated keymap. Every publish uses this
 * shared, most recently changed sheet instead.
 */
let latestSavedSheet: BoardSheet | null = null;
let latestSavedFingerprint: string | null = null;

function safeStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function useBoardConfig(): {
  config: BoardConfig | null;
  publishState: BoardPublishState | null;
} {
  const read = () => {
    const storage = safeStorage();
    return {
      config: storage ? loadBoardConfig(storage) : null,
      publishState: storage ? loadBoardPublishState(storage) : null,
    };
  };
  const [value, setValue] = useState(read);
  useEffect(() => {
    const update = () => setValue(read());
    window.addEventListener(BOARD_CHANGED_EVENT, update);
    window.addEventListener("storage", update);
    return () => {
      window.removeEventListener(BOARD_CHANGED_EVENT, update);
      window.removeEventListener("storage", update);
    };
  }, []);
  return value;
}

export function useBoardPublisher(
  keymap: UseKeymapReturn,
  runtimeMacros: Array<{ slot: number; name?: string }>,
  options: { autoSync?: boolean } = {},
) {
  const connection = useContext(ConnectionContext);
  const keyboardLayoutContext = useContext(KeyboardLayoutContext);
  const { config, publishState } = useBoardConfig();
  const [lastResult, setLastResult] = useState<PublishResult | null>(null);
  const [isPublishing, setIsPublishing] = useState(false);

  const activeLayout = useMemo(() => {
    const layouts = keymap.physicalLayouts;
    if (!layouts || layouts.layouts.length === 0) return null;
    return layouts.layouts[layouts.activeLayoutIndex] ?? layouts.layouts[0];
  }, [keymap.physicalLayouts]);

  const sheet: BoardSheet | null = useMemo(() => {
    if (!keymap.keymap || !activeLayout || keymap.behaviors.size === 0) {
      return null;
    }
    return buildBoardSheet({
      title: connection.deviceName || "Keyboard",
      keymap: keymap.keymap,
      layout: activeLayout,
      behaviors: keymap.behaviors,
      keyboardLayout: keyboardLayoutContext.layout,
      runtimeMacros,
      notes: config?.notes,
    });
  }, [
    keymap.keymap,
    keymap.behaviors,
    activeLayout,
    connection.deviceName,
    keyboardLayoutContext.layout,
    runtimeMacros,
    config?.notes,
  ]);

  const fingerprint = sheet ? boardSheetFingerprint(sheet) : null;
  const isSaved =
    keymap.isFullyLoaded && !keymap.hasUnsavedChanges && sheet !== null;
  // Record this instance's sheet as the newest one whenever its saved content
  // changes (a save in the Keymap tab, a reload after reconnecting, ...).
  useEffect(() => {
    if (!isSaved || !sheet || !fingerprint) return;
    if (fingerprint === latestSavedFingerprint) return;
    latestSavedSheet = sheet;
    latestSavedFingerprint = fingerprint;
    // sheet is derived from the same inputs as fingerprint
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSaved, fingerprint]);

  /** The sheet to upload: the newest saved one from any tab. */
  const currentSheet = useCallback(
    (): BoardSheet | null => latestSavedSheet ?? sheet,
    [sheet],
  );

  const publish = useCallback(
    async (force = false): Promise<PublishResult> => {
      const storage = safeStorage();
      if (!storage || !config) {
        return { status: "error", message: "board not set up" };
      }
      const target = latestSavedSheet ?? sheet;
      if (!target || !isBoardSheetPublishable(target)) {
        return { status: "error", message: "keymap not loaded" };
      }
      setIsPublishing(true);
      try {
        // Notes may have been edited since that sheet was built.
        const notes = config.notes.trim();
        const withNotes: BoardSheet = { ...target };
        if (notes) withNotes.notes = notes;
        else delete withNotes.notes;
        const result = await publishBoardSheet(storage, config, withNotes, {
          force,
        });
        setLastResult(result);
        return result;
      } finally {
        setIsPublishing(false);
      }
    },
    [config, sheet],
  );

  const canAutoSync =
    options.autoSync === true && config?.autoPublish === true && isSaved;

  // Keyed on the content fingerprint (not on `publish`/`sheet` identity), so
  // unrelated re-renders — live key highlighting re-renders the keymap tab
  // constantly — don't keep restarting the debounce timer.
  const publishRef = useRef(publish);
  publishRef.current = publish;
  useEffect(() => {
    if (!canAutoSync || !fingerprint) return;
    const timer = window.setTimeout(() => {
      void publishRef.current(false);
    }, AUTO_SYNC_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [canAutoSync, fingerprint]);

  return {
    config,
    publishState,
    sheet,
    currentSheet,
    publish,
    isPublishing,
    lastResult,
    canPublish: !!config && !!sheet && isBoardSheetPublishable(sheet),
  };
}
