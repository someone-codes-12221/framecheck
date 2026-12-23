/**
 * Minimal zero-dependency newline-delimited JSON-RPC 2.0 stdio MCP server.
 * `process.stdout` is strictly reserved for valid JSON-RPC 2.0 messages.
 * All logs and diagnostics go to `process.stderr`.
 */

import { existsSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { captureFrames } from "../capture.js";
import {
  ConfigValidationError,
  validateCheckConfig,
  validateDiffConfig,
  type CheckReport,
} from "../config.js";
import {
  findBlankFrames,
  isSequenceFrozen,
  renderContactSheet,
  writeContactSheet,
} from "../image.js";
import { runDiff } from "./diff.js";

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

const PROTOCOL_VERSION = "2024-11-05";
const SERVER_INFO = { name: "framecheck", version: "0.2.0" };

const TOOLS = [
  {
    name: "framecheck",
    description:
      "Capture animated frames from a URL or local HTML path into a compact contact-sheet PNG, detect blank/frozen frames, and report console/page errors.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Target http(s):// URL or local file/directory path" },
        frames: { type: "number", description: "Number of frames to capture (default: 6)" },
        intervalMs: { type: "number", description: "Interval between frames in ms (default: 250)" },
        selector: { type: "string", description: "CSS selector for canvas (default: canvas)" },
        width: { type: "number", description: "Viewport width (default: 1280)" },
        height: { type: "number", description: "Viewport height (default: 720)" },
        out: { type: "string", description: "Output path for contact-sheet PNG" },
        cols: { type: "number", description: "Contact-sheet grid columns (default: auto)" },
        click: { type: "string", description: "Optional CSS selector to click before capture" },
        waitMs: { type: "number", description: "Optional delay in ms after load/click before capture (default: 0)" },
      },
      required: ["url"],
    },
  },
  {
    name: "framecheck_diff",
    description:
      "Compare a baseline PNG against a current PNG and write a diff PNG if changed pixels exceed the threshold.",
    inputSchema: {
      type: "object",
      properties: {
        baseline: { type: "string", description: "Path to baseline PNG" },
        current: { type: "string", description: "Path to current PNG" },
        out: { type: "string", description: "Output path for diff PNG" },
        threshold: { type: "number", description: "Max allowed diff fraction 0..1 (default: 0.05)" },
      },
      required: ["baseline", "current"],
    },
  },
];

function sendMessage(msg: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function sendResult(id: string | number | null, result: unknown): void {
  sendMessage({ jsonrpc: "2.0", id, result });
}

function sendError(id: string | number | null, code: number, message: string): void {
  sendMessage({ jsonrpc: "2.0", id, error: { code, message } });
}

async function handleToolCall(
  id: string | number | null,
  params: Record<string, unknown> | undefined
): Promise<void> {
  const toolName = params?.name;
  const rawArgs = (params?.arguments ?? {}) as Record<string, unknown>;

  if (toolName === "framecheck") {
    const url = rawArgs.url;
    if (typeof url !== "string" || url.trim().length === 0) {
      sendError(id, -32602, "Invalid params: 'url' must be a non-empty string");
      return;
    }

    if (rawArgs.click !== undefined && typeof rawArgs.click !== "string") {
      sendError(id, -32602, "Invalid params: 'click' must be a string");
      return;
    }
    if (rawArgs.waitMs !== undefined && typeof rawArgs.waitMs !== "number") {
      sendError(id, -32602, "Invalid params: 'waitMs' must be a number");
      return;
    }

    try {
      const config = validateCheckConfig({
        target: url,
        ...(typeof rawArgs.frames === "number" ? { frames: rawArgs.frames } : {}),
        ...(typeof rawArgs.intervalMs === "number" ? { intervalMs: rawArgs.intervalMs } : {}),
        ...(typeof rawArgs.selector === "string" ? { selector: rawArgs.selector } : {}),
        ...(typeof rawArgs.width === "number" ? { width: rawArgs.width } : {}),
        ...(typeof rawArgs.height === "number" ? { height: rawArgs.height } : {}),
        ...(typeof rawArgs.out === "string" ? { out: rawArgs.out } : {}),
        ...(typeof rawArgs.cols === "number" ? { cols: rawArgs.cols } : {}),
        ...(typeof rawArgs.click === "string" ? { click: rawArgs.click } : {}),
        ...(typeof rawArgs.waitMs === "number" ? { waitMs: rawArgs.waitMs } : {}),
        json: true,
      });

      const result = await captureFrames(config);
      const blankFrames = findBlankFrames(result.frames, {
        channelTolerance: config.channelTolerance,
        blankThreshold: config.blankThreshold,
      });
      const frozen = isSequenceFrozen(result.frames, {
        channelTolerance: config.channelTolerance,
        freezeThreshold: config.freezeThreshold,
      });
      const consoleErrors = [
        ...result.consoleErrors,
        ...result.failedRequests.map((msg) => `network error: ${msg}`),
      ];
      const passed =
        blankFrames.length === 0 &&
        !frozen &&
        consoleErrors.length === 0 &&
        result.pageErrors.length === 0;

      const sheetPng = renderContactSheet(result.frames, {
        cols: config.cols,
        blankFrames,
        frozen,
      });
      writeContactSheet(config.out, sheetPng);

      const report: CheckReport = {
        url: result.url,
        sheetPath: config.out,
        framesCaptured: result.frames.length,
        canvasFound: result.canvasFound,
        blankFrames,
        frozen,
        consoleErrors,
        pageErrors: result.pageErrors,
        passed,
      };

      sendResult(id, {
        content: [
          { type: "text", text: JSON.stringify(report) },
          { type: "image", data: sheetPng.toString("base64"), mimeType: "image/png" },
        ],
        isError: !passed,
      });
    } catch (err) {
      const code = err instanceof ConfigValidationError ? -32602 : -32603;
      sendError(id, code, err instanceof Error ? err.message : String(err));
    }
    return;
  }

  if (toolName === "framecheck_diff") {
    const baseline = rawArgs.baseline;
    const current = rawArgs.current;
    if (typeof baseline !== "string" || typeof current !== "string") {
      sendError(id, -32602, "Invalid params: 'baseline' and 'current' must be strings");
      return;
    }

    try {
      const config = validateDiffConfig({
        baseline,
        current,
        ...(typeof rawArgs.out === "string" ? { out: rawArgs.out } : {}),
        ...(typeof rawArgs.threshold === "number" ? { threshold: rawArgs.threshold } : {}),
        json: true,
      });
      const report = runDiff(config);
      const content: Array<Record<string, unknown>> = [
        { type: "text", text: JSON.stringify(report) },
      ];
      if (report.diffPath && existsSync(report.diffPath)) {
        content.push({
          type: "image",
          data: readFileSync(report.diffPath).toString("base64"),
          mimeType: "image/png",
        });
      }
      sendResult(id, { content, isError: !report.passed });
    } catch (err) {
      const code = err instanceof ConfigValidationError ? -32602 : -32603;
      sendError(id, code, err instanceof Error ? err.message : String(err));
    }
    return;
  }

  sendError(id, -32601, `Unknown tool: ${String(toolName)}`);
}

export async function runMcpServer(): Promise<number> {
  const rl = createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    let msg: JsonRpcRequest;
    try {
      msg = JSON.parse(trimmed) as JsonRpcRequest;
    } catch {
      sendError(null, -32700, "Parse error: invalid JSON");
      continue;
    }

    const id = msg.id ?? null;

    if (msg.method === "initialize") {
      sendResult(id, {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
      });
      continue;
    }

    if (msg.method === "notifications/initialized") {
      continue;
    }

    if (msg.method === "tools/list") {
      sendResult(id, { tools: TOOLS });
      continue;
    }

    if (msg.method === "tools/call") {
      await handleToolCall(id, msg.params);
      continue;
    }

    if (msg.id !== undefined) {
      sendError(id, -32601, `Method not found: ${msg.method}`);
    }
  }

  return 0;
}
