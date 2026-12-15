// Serves the page and forwards /api/* to the Rust backend, so the browser
// only ever talks to one origin.
import { retryAfter } from "./admission";
import index from "./index.html";

const BACKEND_URL = process.env.BACKEND_URL ?? "http://127.0.0.1:8787";
const PORT = Number(process.env.PORT ?? 3000);

// Worst-case JSON escaping for 64 KiB of source, plus envelope and level ID.
const MAX_BODY = 6 * 64 * 1024 + 1024;

async function submissionBody(req: Request): Promise<Uint8Array<ArrayBuffer> | Response> {
  const reader = req.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY) {
        void reader.cancel().catch(() => {});
        return new Response("submission too large", { status: 413 });
      }
      chunks.push(value);
    }
  } catch {
    return new Response("could not read submission", { status: 400 });
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, size);
}

async function proxy(req: Request, server: Bun.Server<unknown>): Promise<Response> {
  const { pathname, search } = new URL(req.url);
  const submit = req.method === "POST" && pathname === "/api/submit";
  const wait = retryAfter(server.requestIP(req)?.address ?? "unknown", submit);
  if (wait) return new Response(`Too many requests. Try again in ${wait}s.`, {
    status: 429, headers: { "Retry-After": String(wait), "Cache-Control": "no-store" },
  });
  if (!submit && req.method !== "GET" && req.method !== "HEAD") {
    return new Response("method not allowed", { status: 405 });
  }
  const body = submit ? await submissionBody(req) : undefined;
  if (body instanceof Response) return body;
  try {
    return await fetch(BACKEND_URL + pathname + search, {
      method: req.method,
      headers: submit ? { "content-type": req.headers.get("content-type") ?? "" } : undefined,
      body,
    });
  } catch {
    return new Response("backend unavailable", { status: 502 });
  }
}

const server = Bun.serve({
  port: PORT,
  maxRequestBodySize: MAX_BODY,
  // Result streams stay open while a job runs; the backend pings every 5s.
  idleTimeout: 60,
  routes: {
    "/": index,
    "/api/*": proxy,
  },
  development: process.env.NODE_ENV !== "production" && { hmr: true, console: true },
});

console.log(`frontend listening on ${server.url}`);
