import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { decodePng, encodePng, type RgbaFrame } from "../src/image.js";

const CLI_PATH = resolve(process.cwd(), "dist/cli.js");
const tempDir = mkdtempSync(join(tmpdir(), "framecheck-test-"));

after(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

function solidPngBuffer(width: number, height: number, r: number, g: number, b: number): Buffer {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = 255;
  }
  const frame: RgbaFrame = { width, height, data };
  return encodePng(frame);
}

function runCli(args: readonly string[], input?: string) {
  return spawnSync(process.execPath, [CLI_PATH, ...args], {
    encoding: "utf8",
    input,
    timeout: 30000,
  });
}

describe("framecheck diff CLI", () => {
  const basePath = join(tempDir, "base.png");
  const samePath = join(tempDir, "same.png");
  const alteredPath = join(tempDir, "altered.png");
  const wrongSizePath = join(tempDir, "wrong-size.png");
  const diffOutPath = join(tempDir, "nested", "diff.png");

  writeFileSync(basePath, solidPngBuffer(10, 10, 20, 40, 60));
  writeFileSync(samePath, solidPngBuffer(10, 10, 20, 40, 60));
  writeFileSync(alteredPath, solidPngBuffer(10, 10, 200, 40, 60));
  writeFileSync(wrongSizePath, solidPngBuffer(8, 8, 20, 40, 60));

  it("exits 0 for identical PNGs", () => {
    const res = runCli(["diff", basePath, samePath, "--json"]);
    assert.equal(res.status, 0, res.stderr);
    const report = JSON.parse(res.stdout.trim()) as { passed: boolean; diffRatio: number };
    assert.equal(report.passed, true);
    assert.equal(report.diffRatio, 0);
  });

  it("exits 1 and generates a valid diff PNG when threshold is exceeded", () => {
    const res = runCli([
      "diff",
      basePath,
      alteredPath,
      "--threshold",
      "0.05",
      "--out",
      diffOutPath,
      "--json",
    ]);
    assert.equal(res.status, 1, res.stderr);
    const report = JSON.parse(res.stdout.trim()) as { passed: boolean; diffPath: string };
    assert.equal(report.passed, false);
    assert.equal(report.diffPath, diffOutPath);
    assert.equal(existsSync(diffOutPath), true);
    const decoded = decodePng(readFileSync(diffOutPath));
    assert.equal(decoded.width, 10);
    assert.equal(decoded.height, 10);
  });

  it("exits 2 for missing file or dimension mismatch", () => {
    const missing = runCli(["diff", join(tempDir, "nope.png"), basePath]);
    assert.equal(missing.status, 2);

    const mismatch = runCli(["diff", basePath, wrongSizePath]);
    assert.equal(mismatch.status, 2);
  });
});

describe("framecheck check CLI fixtures", () => {
  it("animated.html exits 0 and writes contact sheet", () => {
    const out = join(tempDir, "animated-sheet.png");
    const res = runCli(["fixtures/animated.html", "--frames", "4", "--interval-ms", "100", "--out", out, "--json"]);
    assert.equal(res.status, 0, res.stderr);
    const report = JSON.parse(res.stdout.trim()) as { passed: boolean; frozen: boolean; blankFrames: number[] };
    assert.equal(report.passed, true);
    assert.equal(report.frozen, false);
    assert.deepEqual(report.blankFrames, []);
    assert.equal(existsSync(out), true);
  });

  it("frozen.html exits 1 and flags frozen", () => {
    const out = join(tempDir, "frozen-sheet.png");
    const res = runCli(["fixtures/frozen.html", "--frames", "3", "--interval-ms", "60", "--out", out, "--json"]);
    assert.equal(res.status, 1, res.stderr);
    const report = JSON.parse(res.stdout.trim()) as { passed: boolean; frozen: boolean };
    assert.equal(report.passed, false);
    assert.equal(report.frozen, true);
  });

  it("blank.html exits 1 and flags blank frames", () => {
    const out = join(tempDir, "blank-sheet.png");
    const res = runCli(["fixtures/blank.html", "--frames", "3", "--interval-ms", "60", "--out", out, "--json"]);
    assert.equal(res.status, 1, res.stderr);
    const report = JSON.parse(res.stdout.trim()) as { passed: boolean; blankFrames: number[] };
    assert.equal(report.passed, false);
    assert.equal(report.blankFrames.length, 3);
  });

  it("error.html exits 1 and captures console and page errors", () => {
    const out = join(tempDir, "error-sheet.png");
    const res = runCli(["fixtures/error.html", "--frames", "3", "--interval-ms", "80", "--out", out, "--json"]);
    assert.equal(res.status, 1, res.stderr);
    const report = JSON.parse(res.stdout.trim()) as {
      passed: boolean;
      consoleErrors: string[];
      pageErrors: string[];
    };
    assert.equal(report.passed, false);
    assert.ok(report.consoleErrors.length >= 1);
    assert.ok(report.pageErrors.length >= 1);
  });

  it("start-screen.html with --click #start-btn --wait-ms 200 exits 0", () => {
    const out = join(tempDir, "start-screen-pass.png");
    const res = runCli([
      "fixtures/start-screen.html",
      "--click",
      "#start-btn",
      "--wait-ms",
      "200",
      "--frames",
      "4",
      "--interval-ms",
      "100",
      "--out",
      out,
      "--json",
    ]);
    assert.equal(res.status, 0, res.stderr);
    const report = JSON.parse(res.stdout.trim()) as {
      passed: boolean;
      canvasFound: boolean;
      frozen: boolean;
      blankFrames: number[];
    };
    assert.equal(report.passed, true);
    assert.equal(report.canvasFound, true);
    assert.equal(report.frozen, false);
    assert.deepEqual(report.blankFrames, []);
  });

  it("start-screen.html without --click exits 1 and flags frozen", () => {
    const out = join(tempDir, "start-screen-frozen.png");
    const res = runCli([
      "fixtures/start-screen.html",
      "--frames",
      "3",
      "--interval-ms",
      "60",
      "--out",
      out,
      "--json",
    ]);
    assert.equal(res.status, 1, res.stderr);
    const report = JSON.parse(res.stdout.trim()) as { passed: boolean; frozen: boolean };
    assert.equal(report.passed, false);
    assert.equal(report.frozen, true);
  });

  it("start-screen.html with --click #missing-btn exits 2", () => {
    const out = join(tempDir, "start-screen-missing.png");
    const res = runCli([
      "fixtures/start-screen.html",
      "--click",
      "#missing-btn",
      "--frames",
      "3",
      "--interval-ms",
      "60",
      "--out",
      out,
    ]);
    assert.equal(res.status, 2);
  });
});

describe("framecheck mcp stdio server", () => {
  it("handles initialize, notifications/initialized, tools/list, and tools/call with strict JSON-RPC stdout", () => {
    const mcpSheet = join(tempDir, "mcp-sheet.png");
    const base = join(tempDir, "mcp-base.png");
    const same = join(tempDir, "mcp-same.png");
    writeFileSync(base, solidPngBuffer(6, 6, 10, 20, 30));
    writeFileSync(same, solidPngBuffer(6, 6, 10, 20, 30));

    const messages = [
      { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "framecheck",
          arguments: {
            url: "fixtures/start-screen.html",
            click: "#start-btn",
            waitMs: 150,
            frames: 3,
            intervalMs: 80,
            out: mcpSheet,
          },
        },
      },
      {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: {
          name: "framecheck_diff",
          arguments: { baseline: base, current: same },
        },
      },
    ];

    const stdin = messages.map((m) => JSON.stringify(m)).join("\n") + "\n";
    const res = runCli(["mcp"], stdin);
    assert.equal(res.status, 0, res.stderr);

    const lines = res.stdout.trim().split("\n");
    assert.equal(lines.length, 4);

    const parsed = lines.map((line) => {
      const obj = JSON.parse(line) as { jsonrpc: string; id: number; result?: Record<string, unknown> };
      assert.equal(obj.jsonrpc, "2.0");
      return obj;
    });

    assert.equal(parsed[0]?.id, 1);
    assert.equal(parsed[1]?.id, 2);
    const tools =
      (parsed[1]?.result?.tools as Array<{
        name: string;
        inputSchema?: { properties?: Record<string, unknown> };
      }>) ?? [];
    assert.deepEqual(
      tools.map((t) => t.name),
      ["framecheck", "framecheck_diff"]
    );
    assert.ok(tools[0]?.inputSchema?.properties?.click);
    assert.ok(tools[0]?.inputSchema?.properties?.waitMs);

    assert.equal(parsed[2]?.id, 3);
    assert.equal(parsed[2]?.result?.isError, false);
    const checkContent = (parsed[2]?.result?.content as Array<{ type: string }>) ?? [];
    assert.equal(checkContent[0]?.type, "text");
    assert.equal(checkContent[1]?.type, "image");

    assert.equal(parsed[3]?.id, 4);
    assert.equal(parsed[3]?.result?.isError, false);
  });

  it("returns proper JSON-RPC error codes for invalid JSON and unknown method/tool", () => {
    const stdin =
      "{not-json\n" +
      JSON.stringify({ jsonrpc: "2.0", id: 10, method: "nope/method" }) +
      "\n" +
      JSON.stringify({ jsonrpc: "2.0", id: 11, method: "tools/call", params: { name: "unknown_tool" } }) +
      "\n";

    const res = runCli(["mcp"], stdin);
    assert.equal(res.status, 0, res.stderr);

    const parsed = res.stdout
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { error?: { code: number } });

    assert.equal(parsed[0]?.error?.code, -32700);
    assert.equal(parsed[1]?.error?.code, -32601);
    assert.equal(parsed[2]?.error?.code, -32601);
  });
});
