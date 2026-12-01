/**
 * Insights tab: set up the live cheat-sheet board (an always-on page for an
 * e-paper tablet such as BOOX that follows keymap edits). See lib/boardSheet.ts.
 */
import { useCallback, useState } from "react";
import {
  IconCopy,
  IconDeviceTablet,
  IconExternalLink,
  IconRefresh,
} from "@tabler/icons-react";
import { useLanguage } from "../hooks/useLanguage";
import { useBoardPublisher } from "../hooks/useBoardPublisher";
import type { UseKeymapReturn } from "../hooks/useKeymap";
import {
  boardViewUrl,
  createBoardConfig,
  formatLinkCode,
  parseLinkCode,
  saveBoardConfig,
  type BoardConfig,
} from "../lib/boardPublisher";

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function LiveBoardSection({
  keymap,
  runtimeMacros,
}: {
  keymap: UseKeymapReturn;
  runtimeMacros: Array<{ slot: number; name?: string }>;
}) {
  const { language } = useLanguage();
  const tr = useCallback(
    (en: string, ja: string) => (language === "ja" ? ja : en),
    [language],
  );
  const board = useBoardPublisher(keymap, runtimeMacros, { autoSync: true });
  const { config } = board;
  const [linkCodeInput, setLinkCodeInput] = useState("");
  const [message, setMessage] = useState<string | null>(null);

  const update = useCallback(
    (patch: Partial<BoardConfig>) => {
      const store = storage();
      if (!store || !config) return;
      saveBoardConfig(store, { ...config, ...patch });
    },
    [config],
  );

  const handleCreate = useCallback(() => {
    const store = storage();
    if (!store) return;
    saveBoardConfig(store, createBoardConfig());
    setMessage(null);
  }, []);

  const handleApplyLinkCode = useCallback(() => {
    const parsed = parseLinkCode(linkCodeInput);
    const store = storage();
    if (!parsed || !store) {
      setMessage(
        tr(
          "That link code is not valid.",
          "連携コードの形式が正しくありません。",
        ),
      );
      return;
    }
    saveBoardConfig(store, {
      ...parsed,
      autoPublish: true,
      notes: config?.notes ?? "",
    });
    setLinkCodeInput("");
    setMessage(tr("Linked to the board.", "ボードと連携しました。"));
  }, [linkCodeInput, config?.notes, tr]);

  const handleForget = useCallback(() => {
    const store = storage();
    if (!store) return;
    saveBoardConfig(store, null);
    setMessage(
      tr(
        "This browser no longer updates the board. The board page keeps showing its last content.",
        "このブラウザからの更新を止めました。ボードの画面は最後の内容のまま残ります。",
      ),
    );
  }, [tr]);

  const handlePublishNow = useCallback(async () => {
    const result = await board.publish(true);
    if (result.status === "error") {
      setMessage(
        `${tr("Upload failed: ", "送信に失敗しました: ")}${result.message}`,
      );
    } else {
      setMessage(tr("Board updated.", "ボードを更新しました。"));
    }
  }, [board, tr]);

  const url = config ? boardViewUrl(window.location.origin, config.id) : "";
  const publishedAt = board.publishState?.publishedAt
    ? new Date(board.publishState.publishedAt).toLocaleString()
    : null;

  return (
    <section className="glass-card p-4">
      <div className="flex items-center gap-2 mb-3">
        <IconDeviceTablet size={18} className="text-[var(--color-electric)]" />
        <h2 className="text-sm font-medium text-[var(--color-text)]">
          {tr(
            "Live board (e-paper display)",
            "ライブ掲示ボード（電子ペーパー表示）",
          )}
        </h2>
      </div>
      <p className="text-xs text-[var(--color-text-muted)] mb-3">
        {tr(
          "A cheat-sheet page for an always-on tablet such as BOOX. Open its URL on the tablet once; whenever you save the keymap here, the page updates by itself within about a minute.",
          "BOOX などの常時表示用チートシートページです。タブレットでURLを一度開いておけば、ここでキーマップを保存するたびに1分ほどで自動的に表示が更新されます。",
        )}
      </p>

      {!config ? (
        <div className="flex flex-col gap-3">
          <div>
            <button className="btn-electric text-sm" onClick={handleCreate}>
              {tr("Create board", "ボードを作成")}
            </button>
          </div>
          <div className="flex flex-wrap gap-2 items-center">
            <input
              id="board-link-code"
              className="input text-sm flex-1 min-w-0 px-2 py-1 rounded border border-[var(--color-border)] bg-transparent"
              placeholder={tr(
                "…or paste a link code from another PC",
                "…または別のPCで表示した連携コードを貼り付け",
              )}
              value={linkCodeInput}
              onChange={(event) => setLinkCodeInput(event.target.value)}
            />
            <button
              className="btn-ghost text-sm"
              onClick={handleApplyLinkCode}
              disabled={!linkCodeInput.trim()}
            >
              {tr("Link", "連携")}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3 text-sm">
          <div>
            <div className="text-xs text-[var(--color-text-muted)] mb-1">
              {tr("Open this on the tablet", "タブレットで開くURL")}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <code className="break-all text-[var(--color-text)]">{url}</code>
              <button
                className="btn-ghost text-xs flex items-center gap-1"
                onClick={() => void copyText(url)}
              >
                <IconCopy size={14} />
                {tr("Copy", "コピー")}
              </button>
              <a
                className="btn-ghost text-xs flex items-center gap-1"
                href={url}
                target="_blank"
                rel="noreferrer"
              >
                <IconExternalLink size={14} />
                {tr("Open", "開く")}
              </a>
            </div>
          </div>

          <label className="flex items-center gap-2 text-[var(--color-text)]">
            <input
              id="board-auto-publish"
              type="checkbox"
              checked={config.autoPublish}
              onChange={(event) =>
                update({ autoPublish: event.target.checked })
              }
            />
            {tr(
              "Update automatically when the keymap is saved",
              "キーマップを保存したら自動で更新する",
            )}
          </label>

          <div>
            <label
              htmlFor="board-notes"
              className="text-xs text-[var(--color-text-muted)] block mb-1"
            >
              {tr(
                "Notes shown under the layers (combos, reminders…)",
                "レイヤーの下に表示するメモ（コンボ・覚え書きなど）",
              )}
            </label>
            <NotesEditor
              key={config.notes}
              initial={config.notes}
              onCommit={(notes) => update({ notes })}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              className="btn-electric text-sm flex items-center gap-1.5"
              onClick={() => void handlePublishNow()}
              disabled={!board.canPublish || board.isPublishing}
            >
              <IconRefresh size={16} />
              {tr("Update board now", "今すぐボードを更新")}
            </button>
            <span className="text-xs text-[var(--color-text-muted)]">
              {!board.canPublish
                ? tr(
                    "Waiting for the keymap to finish loading from the keyboard.",
                    "キーボードからキーマップを読み込み終わるのを待っています。",
                  )
                : publishedAt
                  ? `${tr("Last update: ", "最終更新: ")}${publishedAt}`
                  : tr("Not uploaded yet.", "まだ送信していません。")}
            </span>
          </div>

          <details className="text-xs text-[var(--color-text-muted)]">
            <summary className="cursor-pointer">
              {tr("Use from another PC / stop", "別のPCから使う・停止する")}
            </summary>
            <div className="flex flex-col gap-2 mt-2">
              <p>
                {tr(
                  "To update the same board from another PC, paste this link code into the same section there. Keep it private: anyone with it can change the board.",
                  "別のPCから同じボードを更新するには、この連携コードを向こうの同じ欄に貼り付けてください。コードを知っている人はボードを書き換えられるので、他人に渡さないでください。",
                )}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <code className="break-all">{formatLinkCode(config)}</code>
                <button
                  className="btn-ghost text-xs flex items-center gap-1"
                  onClick={() => void copyText(formatLinkCode(config))}
                >
                  <IconCopy size={14} />
                  {tr("Copy", "コピー")}
                </button>
              </div>
              <div>
                <button className="btn-ghost text-xs" onClick={handleForget}>
                  {tr(
                    "Stop updating from this browser",
                    "このブラウザからの更新をやめる",
                  )}
                </button>
              </div>
            </div>
          </details>
        </div>
      )}

      {message && (
        <p className="text-xs text-[var(--color-text-muted)] mt-3">{message}</p>
      )}
    </section>
  );
}

/** Keyed on the saved notes so it re-initialises when they change elsewhere. */
function NotesEditor({
  initial,
  onCommit,
}: {
  initial: string;
  onCommit: (notes: string) => void;
}) {
  const [draft, setDraft] = useState(initial);
  return (
    <textarea
      id="board-notes"
      rows={4}
      className="w-full text-sm px-2 py-1 rounded border border-[var(--color-border)] bg-transparent text-[var(--color-text)]"
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        if (draft !== initial) onCommit(draft);
      }}
    />
  );
}
