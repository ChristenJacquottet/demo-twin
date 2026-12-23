import { createServer } from "node:http";
import { asset } from "./fixture.js";
import { history } from "./history.js";
import { parseSettings, run } from "./run.js";
import type { Update } from "./protocol.js";

const port = 4779;
const host = "127.0.0.1:" + port;
const origin = "http://" + host;
let busy = false;
const server = createServer(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
  );
  const end = (code: number, text: string) => {
    res.writeHead(code);
    res.end(text);
  };
  if (
    req.headers.host !== host ||
    (req.headers.origin && req.headers.origin !== origin)
  ) {
    end(403, "Local requests only");
    return;
  }
  try {
    const path = req.url ?? "";
    if (req.method === "GET") {
      if (path === "/api/lab/history") {
        res.setHeader("Content-Type", "application/json");
        end(200, JSON.stringify(await history()));
        return;
      }
      if (path === "/" || path === "/lab/") {
        res.writeHead(302, { Location: "/lab" });
        res.end();
        return;
      }
      const item = await asset(
        "packages/companion/dist",
        path === "/lab" ? "/" : path,
      );
      if (!item) {
        end(404, "Missing resource");
        return;
      }
      res.setHeader("Content-Type", item.mime);
      res.end(item.body);
      return;
    }
    if (req.method !== "POST" || path !== "/api/lab/run") {
      end(404, "Unknown route");
      return;
    }
    if (
      req.headers.origin !== origin ||
      req.headers["content-type"] !== "application/json"
    ) {
      end(403, "Use the Rehearsal Lab");
      return;
    }
    let body = "";
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 1024) {
        end(413, "Request too large");
        return;
      }
    }
    let settings;
    try {
      settings = parseSettings(JSON.parse(body));
    } catch {
      end(400, "Invalid lab settings");
      return;
    }
    if (busy) {
      end(
        409,
        "A run is in progress. Wait until it finishes or stop it in the other tab.",
      );
      return;
    }
    busy = true;
    const controller = new AbortController();
    res.on("close", () => controller.abort());
    const emit = (u: Update) => {
      if (!res.destroyed) res.write(JSON.stringify(u) + "\n");
    };
    try {
      res.writeHead(200, {
        "Content-Type": "application/x-ndjson; charset=utf-8",
      });
      res.flushHeaders();
      await run(settings, emit, controller.signal, true);
    } catch (err) {
      if (!controller.signal.aborted) {
        console.error(err);
        emit({
          type: "error",
          message:
            "Could not finish. Check the terminal and ensure Chromium is installed.",
        });
      }
    } finally {
      busy = false;
      res.end();
    }
  } catch (err) {
    console.error(err);
    if (!res.headersSent) end(500, "Lab unavailable");
    else res.end();
  }
});
server.listen(port, "127.0.0.1", () =>
  console.log("Rehearsal Lab   " + origin + "/lab"),
);
