import { createServer } from "node:http";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { AddressInfo } from "node:net";

const target =
  '<details><summary data-ui="alert-evidence-toggle">Show evidence</summary>Activated</details>';
const mutations: Record<string, string> = {
  "/inert": '<button data-ui="alert-evidence-toggle">Show evidence</button>',
  "/duplicate": target + target,
  "/frames": '<iframe src="/tile"></iframe><iframe src="/tile"></iframe>',
  "/tile": target,
  "/missing": "<h2>No alerts yet</h2>",
};

export async function asset(root: string, path: string) {
  const file = path === "/" ? "/index.html" : path;
  if (file !== "/index.html" && !/^\/assets\/[\w.-]+\.(js|css)$/.test(file))
    return;
  try {
    const body = await readFile(join(root, file));
    const mime = file.endsWith(".css")
      ? "text/css"
      : file.endsWith(".js")
        ? "text/javascript"
        : "text/html";
    return { body, mime: mime + "; charset=utf-8" };
  } catch {
    return;
  }
}

export async function startFixture() {
  const server = createServer(async (req, res) => {
    const path = req.url?.split("?")[0] ?? "/";
    res.setHeader("Cache-Control", "no-store");
    if (Object.hasOwn(mutations, path)) {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(
        "<!doctype html><style>body{padding:48px;font:24px system-ui;background:#f7f8fa}button,details{padding:20px;font:inherit;background:white;border:1px solid #bbb;border-radius:12px;margin:12px}</style><h1>Acme Insights</h1>" +
          mutations[path],
      );
      return;
    }
    const item = await asset("fixtures/sample-app/dist", path);
    if (!item) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.setHeader("Content-Type", item.mime);
    res.end(item.body);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  return {
    origin,
    close: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}
