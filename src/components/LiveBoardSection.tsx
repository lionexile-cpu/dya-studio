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
  BOARD_NAME_PATTERN,
  boardConfigFromPassphrase,
  boardViewUrl,
  formatLinkCode,
  normalizeBoardName,
  parseLinkCode,
  publishBoardSheet,
  saveBoardConfig,
  type BoardConfig,
  type PublishResult,
} from "../lib/boardPublisher";
import { isBoardSheetPublishable } from "../lib/boardSheet";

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
  const [nameInput, setNameInput] = useState<string | null>(null);
  const [passphrase, setPassphrase] = useState("");
  const [isJoining, setIsJoining] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const boardName =
    nameInput ?? normalizeBoardName(board.sheet?.title ?? "keyboard");
  const errorText = useCallback(
    (result: Extract<PublishResult, { status: "error" }>) =>
      result.httpStatus === 403
        ? tr(
            "This board name is already used with a different passphrase. Check the passphrase, or pick another name.",
            "このボード名は別の合言葉で使われています。合言葉を確認するか、別の名前にしてください。",
          )
        : `${tr("Upload failed: ", "送信に失敗しました: ")}${result.message}`,
    [tr],
  );

  const update = useCallback(
    (patch: Partial<BoardConfig>) => {
      const store = storage();
      if (!store || !config) return;
      saveBoardConfig(store, { ...config, ...patch });
    },
    [config],
  );

  const handleJoin = useCallback(async () => {
    const store = storage();
    if (!store) return;
    const next = await boardConfigFromPassphrase(
      boardName,
      passphrase,
      config?.notes ?? "",
    );
    if (!next) {
      setMessage(
        tr(
          "Use 3+ letters, digits, - or _ for the name and at least 4 characters for the passphrase.",
          "ボード名は英小文字・数字・-・_ で3文字以上、合言葉は4文字以上にしてください。",
        ),
      );
      return;
    }
    // Upload right away so a name taken with another passphrase is caught
    // here, not later in the background.
    saveBoardConfig(store, next);
    const sheet = board.currentSheet();
    if (sheet && isBoardSheetPublishable(sheet)) {
      setIsJoining(true);
      const result = await publishBoardSheet(store, next, sheet, {
        force: true,
      });
      setIsJoining(false);
      if (result.status === "error") {
        saveBoardConfig(store, config);
        setMessage(errorText(result));
        return;
      }
    }
    setPassphrase("");
    setMessage(
      tr(
        "Board ready. Open the URL below on the tablet (once — it never changes).",
        "ボードを設定しました。下のURLをタブレットで開いてください（URLは今後変わりません）。",
      ),
    );
  }, [boardName, passphrase, config, board, tr, errorText]);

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
      setMessage(errorText(result));
    } else {
      setMessage(tr("Board updated.", "ボードを更新しました。"));
    }
  }, [board, tr, errorText]);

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
        <div className="flex flex-col gap-3 text-sm">
          <p className="text-xs text-[var(--color-text-muted)]">
            {tr(
              "Pick a board name and a passphrase. The name becomes the tablet's URL; entering the same name and passphrase on another PC (or after clearing the browser) keeps updating the same board, so the URL never has to change.",
              "ボード名と合言葉を決めてください。ボード名がタブレットで開くURLになります。別のPCやブラウザでも同じ名前と合言葉を入れれば同じボードを更新できるので、URLを作り直す必要はありません。",
            )}
          </p>
          <div className="flex flex-wrap gap-2 items-end">
            <label className="flex flex-col gap-1 text-xs text-[var(--color-text-muted)]">
              {tr("Board name", "ボード名")}
              <input
                id="board-name"
                className="text-sm px-2 py-1 rounded border border-[var(--color-border)] bg-transparent text-[var(--color-text)]"
                value={boardName}
                onChange={(event) => setNameInput(event.target.value)}
                autoComplete="off"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-[var(--color-text-muted)]">
              {tr("Passphrase", "合言葉")}
              <input
                id="board-passphrase"
                type="password"
                className="text-sm px-2 py-1 rounded border border-[var(--color-border)] bg-transparent text-[var(--color-text)]"
                value={passphrase}
                onChange={(event) => setPassphrase(event.target.value)}
                autoComplete="current-password"
              />
            </label>
            <button
              className="btn-electric text-sm"
              onClick={() => void handleJoin()}
              disabled={isJoining || !passphrase}
            >
              {tr("Use this board", "このボードを使う")}
            </button>
          </div>
          <div className="text-xs text-[var(--color-text-muted)]">
            {tr("URL: ", "URL: ")}
            <code className="break-all">
              {BOARD_NAME_PATTERN.test(normalizeBoardName(boardName))
                ? boardViewUrl(
                    window.location.origin,
                    normalizeBoardName(boardName),
                  )
                : "—"}
            </code>
          </div>
          <details className="text-xs text-[var(--color-text-muted)]">
            <summary className="cursor-pointer">
              {tr(
                "Continue a board made with a link code",
                "連携コードで作ったボードを使い続ける",
              )}
            </summary>
            <div className="flex flex-wrap gap-2 items-center mt-2">
              <input
                id="board-link-code"
                className="input text-sm flex-1 min-w-0 px-2 py-1 rounded border border-[var(--color-border)] bg-transparent"
                placeholder={tr("Paste the link code", "連携コードを貼り付け")}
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
          </details>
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
                  "On another PC, enter the same board name and passphrase in this section (or paste this link code). Keep both private: anyone with them can change the board.",
                  "別のPCでは、この欄に同じボード名と合言葉を入力してください（またはこの連携コードを貼り付け）。知っている人はボードを書き換えられるので、他人に教えないでください。",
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
