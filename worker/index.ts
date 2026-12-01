/**
 * Cloudflare Worker for DYA Studio.
 *
 * Static assets (the Studio SPA) are served by the assets binding; this script
 * only runs for the routes listed in wrangler.toml `run_worker_first`:
 *
 *   GET  /api/board/:id   live cheat-sheet JSON (public, read-only)
 *   PUT  /api/board/:id   upload a sheet (Authorization: Bearer <token>).
 *                         The first upload claims the id; later uploads must
 *                         use the same token (only its SHA-256 is stored).
 *   GET  /board/:id       the viewer page (public/board-view.html)
 *   GET  /board           the viewer, which asks for (or remembers) a board name
 *
 * Board data lives in the BOARD KV namespace as `board:<id>`.
 */

interface KVNamespaceLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
}

interface AssetsBinding {
  fetch(request: Request | string): Promise<Response>;
}

interface Env {
  ASSETS: AssetsBinding;
  BOARD?: KVNamespaceLike;
}

interface StoredBoard {
  tokenHash: string;
  etag: string;
  sheet: unknown;
}

const ID_PATTERN = /^[A-Za-z0-9_-]{3,64}$/;
const MAX_BODY_BYTES = 256 * 1024;

function json(
  body: unknown,
  status = 200,
  headers: HeadersInit = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...headers,
    },
  });
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function isValidSheet(sheet: unknown): boolean {
  if (!sheet || typeof sheet !== "object") return false;
  const value = sheet as { layers?: unknown; geometry?: unknown };
  return Array.isArray(value.layers) && Array.isArray(value.geometry);
}

async function handleBoardApi(
  request: Request,
  env: Env,
  id: string,
): Promise<Response> {
  if (!env.BOARD) return json({ error: "board storage not configured" }, 503);
  const key = `board:${id}`;

  if (request.method === "GET" || request.method === "HEAD") {
    const raw = await env.BOARD.get(key);
    if (!raw) return json({ error: "board not found" }, 404);
    const stored = JSON.parse(raw) as StoredBoard;
    const etag = `"${stored.etag}"`;
    if (request.headers.get("If-None-Match") === etag) {
      return new Response(null, {
        status: 304,
        headers: { ETag: etag, "Cache-Control": "no-store" },
      });
    }
    return json(stored.sheet, 200, { ETag: etag });
  }

  if (request.method === "PUT") {
    const auth = request.headers.get("Authorization") ?? "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
    if (token.length < 16) return json({ error: "missing token" }, 401);

    const body = await request.text();
    if (body.length > MAX_BODY_BYTES) return json({ error: "too large" }, 413);
    let sheet: unknown;
    try {
      sheet = JSON.parse(body);
    } catch {
      return json({ error: "invalid JSON" }, 400);
    }
    if (!isValidSheet(sheet)) return json({ error: "invalid sheet" }, 400);

    const tokenHash = await sha256Hex(token);
    const existing = await env.BOARD.get(key);
    if (existing) {
      const stored = JSON.parse(existing) as StoredBoard;
      if (!timingSafeEqual(stored.tokenHash, tokenHash)) {
        return json({ error: "this board name is already used with a different passphrase" }, 403);
      }
    }
    const etag = (await sha256Hex(body)).slice(0, 16);
    const record: StoredBoard = { tokenHash, etag, sheet };
    await env.BOARD.put(key, JSON.stringify(record));
    return json({ ok: true, etag });
  }

  return json({ error: "method not allowed" }, 405, { Allow: "GET, PUT" });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const parts = url.pathname.split("/").filter(Boolean);

    if (parts[0] === "api" && parts[1] === "board") {
      const id = parts[2] ?? "";
      if (parts.length !== 3 || !ID_PATTERN.test(id)) {
        return json({ error: "invalid board id" }, 400);
      }
      return handleBoardApi(request, env, id);
    }

    if (
      parts[0] === "board" &&
      (parts.length === 1 || (parts.length === 2 && ID_PATTERN.test(parts[1])))
    ) {
      const page = await env.ASSETS.fetch(
        new URL("/board-view", url).toString(),
      );
      const headers = new Headers(page.headers);
      headers.set("Cache-Control", "no-cache");
      return new Response(page.body, { status: page.status, headers });
    }

    return env.ASSETS.fetch(request);
  },
};
