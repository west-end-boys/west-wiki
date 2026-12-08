import { Buffer } from "node:buffer";
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import process from "node:process";
import { fileURLToPath, URL } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
const port = Number(process.env.PORT ?? 5173);
const backendBase = process.env.APP_BE_URL ?? "http://localhost:3000";

const contentTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

async function readRequestBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return chunks.length === 0 ? undefined : Buffer.concat(chunks);
}

async function proxyApi(req, res, url) {
  const body = await readRequestBody(req);
  const headers = new globalThis.Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (typeof value === "string") headers.set(name, value);
  }
  headers.delete("host");

  const response = await globalThis.fetch(
    `${backendBase}${url.pathname.slice("/api".length)}${url.search}`,
    {
      method: req.method,
      headers,
      body,
    },
  );

  res.statusCode = response.status;
  const contentType = response.headers.get("content-type");
  if (contentType) res.setHeader("content-type", contentType);
  res.end(Buffer.from(await response.arrayBuffer()));
}

async function serveStatic(res, url) {
  const requestedPath = url.pathname === "/" ? "/index.html" : url.pathname;
  const relativePath = normalize(globalThis.decodeURIComponent(requestedPath))
    .replace(/^[/\\]+/, "");

  if (relativePath.startsWith("..")) {
    res.statusCode = 403;
    res.end("Forbidden");
    return;
  }

  const filePath = join(root, relativePath);
  try {
    const info = await stat(filePath);
    if (!info.isFile()) throw new Error("Not a file");
    const content = await readFile(filePath);
    res.statusCode = 200;
    res.setHeader(
      "content-type",
      contentTypes[extname(filePath)] ?? "application/octet-stream",
    );
    res.end(content);
  } catch {
    res.statusCode = 404;
    res.end("Not found");
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://localhost:${port}`);

  try {
    if (url.pathname.startsWith("/api/")) {
      await proxyApi(req, res, url);
      return;
    }
    await serveStatic(res, url);
  } catch (error) {
    globalThis.console.error(error);
    res.statusCode = 502;
    res.end("West Wiki frontend could not reach the backend.");
  }
});

server.listen(port, () => {
  globalThis.console.log(`West Wiki frontend: http://localhost:${port}`);
  globalThis.console.log(`Proxying /api requests to ${backendBase}`);
});
