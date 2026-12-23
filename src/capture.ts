/**
 * Headless Chromium capture loop powered by playwright-core.
 * Supports http(s):// URLs and local file/directory paths via an ephemeral
 * 127.0.0.1 HTTP server. Always closes browser/context/server in finally.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { extname, join, resolve } from "node:path";
import { chromium, type Browser, type BrowserContext, type ElementHandle } from "playwright-core";
import type { CheckConfig } from "./config.js";
import { decodePng, type RgbaFrame } from "./image.js";

export interface CaptureResult {
  url: string;
  frames: RgbaFrame[];
  canvasFound: boolean;
  consoleErrors: string[];
  pageErrors: string[];
  failedRequests: string[];
}

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
};

function isHttpUrl(target: string): boolean {
  return target.startsWith("http://") || target.startsWith("https://");
}

function startStaticServer(targetPath: string): Promise<{ server: Server; url: string }> {
  const absPath = resolve(targetPath);
  if (!existsSync(absPath)) {
    throw new Error(`Local path not found: ${absPath}`);
  }

  const stat = statSync(absPath);
  const rootDir = stat.isDirectory() ? absPath : resolve(absPath, "..");
  const entryFile = stat.isDirectory() ? "index.html" : absPath.slice(rootDir.length + 1);

  return new Promise((resolvePromise, rejectPromise) => {
    const server = createServer((req, res) => {
      const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
      const relPath = reqUrl.pathname === "/" ? entryFile : decodeURIComponent(reqUrl.pathname.slice(1));
      const fullPath = resolve(rootDir, relPath);

      if (!fullPath.startsWith(rootDir)) {
        res.writeHead(403);
        res.end("Forbidden");
        return;
      }

      if (!existsSync(fullPath) || statSync(fullPath).isDirectory()) {
        const fallback = join(fullPath, "index.html");
        if (!existsSync(fallback)) {
          res.writeHead(404);
          res.end("Not Found");
          return;
        }
        const body = readFileSync(fallback);
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(body);
        return;
      }

      const ext = extname(fullPath).toLowerCase();
      const mime = MIME_TYPES[ext] ?? "application/octet-stream";
      const body = readFileSync(fullPath);
      res.writeHead(200, { "Content-Type": mime });
      res.end(body);
    });

    server.on("error", rejectPromise);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        server.close();
        rejectPromise(new Error("Failed to bind ephemeral local server"));
        return;
      }
      resolvePromise({
        server,
        url: `http://127.0.0.1:${addr.port}/`,
      });
    });
  });
}

function closeServer(server: Server | undefined): Promise<void> {
  if (!server) return Promise.resolve();
  return new Promise((resolvePromise) => {
    server.close(() => resolvePromise());
  });
}

export async function captureFrames(config: CheckConfig): Promise<CaptureResult> {
  let server: Server | undefined;
  let browser: Browser | undefined;
  let context: BrowserContext | undefined;

  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const failedRequests: string[] = [];

  try {
    let targetUrl = config.target;
    if (!isHttpUrl(targetUrl)) {
      const started = await startStaticServer(targetUrl);
      server = started.server;
      targetUrl = started.url;
    }

    browser = await chromium.launch({
      headless: true,
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
        "--use-gl=angle",
        "--use-angle=swiftshader",
        "--enable-unsafe-swiftshader",
        "--ignore-gpu-blocklist",
      ],
    });

    context = await browser.newContext({
      viewport: { width: config.width, height: config.height },
    });

    const page = await context.newPage();
    page.setDefaultTimeout(15000);

    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });

    page.on("pageerror", (err) => {
      pageErrors.push(err.message || String(err));
    });

    page.on("requestfailed", (req) => {
      const reason = req.failure()?.errorText ?? "request failed";
      failedRequests.push(`${req.url()} (${reason})`);
    });

    page.on("response", (res) => {
      if (res.status() >= 400) {
        failedRequests.push(`${res.url()} (HTTP ${res.status()})`);
      }
    });

    await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 15000 });
    // Give the page a brief moment to run initial draw / requestAnimationFrame
    await page.waitForTimeout(100);

    if (config.click !== undefined) {
      try {
        const target = page.locator(config.click).first();
        await target.waitFor({ state: "visible", timeout: 5000 });
        await target.click({ timeout: 5000 });
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        throw new Error(`Failed to click selector "${config.click}": ${detail}`);
      }
    }

    if (config.waitMs > 0) {
      await page.waitForTimeout(config.waitMs);
    }

    let canvasHandle: ElementHandle<Element> | null = null;
    if (config.selector && config.selector !== "canvas") {
      canvasHandle = await page.$(config.selector);
    }

    if (!canvasHandle) {
      // Auto-select the largest visible <canvas> element
      const handles = await page.$$("canvas");
      let bestArea = 0;
      for (const h of handles) {
        const box = await h.boundingBox();
        if (box && box.width > 0 && box.height > 0) {
          const area = box.width * box.height;
          if (area > bestArea) {
            bestArea = area;
            canvasHandle = h;
          }
        }
      }
    }

    const canvasFound = canvasHandle !== null;
    const frames: RgbaFrame[] = [];

    for (let i = 0; i < config.frames; i++) {
      if (i > 0 && config.intervalMs > 0) {
        await page.waitForTimeout(config.intervalMs);
      }

      const pngBuf = canvasHandle
        ? await canvasHandle.screenshot({ type: "png", timeout: 10000 })
        : await page.screenshot({ type: "png", timeout: 10000 });

      frames.push(decodePng(pngBuf));
    }

    return {
      url: config.target,
      frames,
      canvasFound,
      consoleErrors,
      pageErrors,
      failedRequests,
    };
  } finally {
    if (context) {
      await context.close().catch(() => {});
    }
    if (browser) {
      await browser.close().catch(() => {});
    }
    await closeServer(server);
  }
}
