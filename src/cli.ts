#!/usr/bin/env node

import { createRequire } from "node:module";
import {
  ConfigValidationError,
  validateCheckConfig,
  validateDiffConfig,
} from "./config.js";
import { runCheckCommand } from "./commands/check.js";
import { runDiffCommand } from "./commands/diff.js";
import { runMcpServer } from "./commands/mcp.js";

const require = createRequire(import.meta.url);
const pkg = require("../package.json") as { name: string; version: string };

const HELP_TEXT = `framecheck — engine-agnostic <canvas> and WebGL visual verification CLI

Usage:
  framecheck <url> [--frames 6] [--interval-ms 250] [--selector canvas]
                   [--width 1280] [--height 720] [--out framecheck-sheet.png]
                   [--cols 3] [--click <selector>] [--wait-ms 0]
                   [--fail-on-blank] [--fail-on-freeze] [--fail-on-error] [--json]
  framecheck diff <baseline.png> <current.png> [--out framecheck-diff.png]
                  [--threshold 0.05] [--json]
  framecheck mcp

Commands:
  <url>           Capture animated frames, detect blank/frozen frames & errors
  diff            Compare baseline.png against current.png
  mcp             Run zero-dependency JSON-RPC 2.0 stdio MCP server

Options:
  -h, --help      Show this help message and exit
  -v, --version   Show version and exit
`;

function parseIntFlag(flag: string, value: string | undefined): number {
  if (value === undefined) {
    throw new ConfigValidationError(`Missing value for ${flag}`);
  }
  const n = Number(value);
  if (!Number.isInteger(n)) {
    throw new ConfigValidationError(`Expected integer for ${flag}, got "${value}"`);
  }
  return n;
}

function parseNumberFlag(flag: string, value: string | undefined): number {
  if (value === undefined) {
    throw new ConfigValidationError(`Missing value for ${flag}`);
  }
  const n = Number(value);
  if (!Number.isFinite(n)) {
    throw new ConfigValidationError(`Expected number for ${flag}, got "${value}"`);
  }
  return n;
}

function parseStringFlag(flag: string, value: string | undefined): string {
  if (value === undefined) {
    throw new ConfigValidationError(`Missing value for ${flag}`);
  }
  return value;
}

async function main(argv: readonly string[]): Promise<number> {
  const args = argv.slice(2);

  if (args.length === 0 || args.includes("--help") || args.includes("-h")) {
    process.stdout.write(HELP_TEXT);
    return 0;
  }

  if (args.includes("--version") || args.includes("-v")) {
    process.stdout.write(`${pkg.version}\n`);
    return 0;
  }

  const first = args[0]!;

  try {
    if (first === "mcp") {
      return await runMcpServer();
    }

    if (first === "diff") {
      const baseline = args[1];
      const current = args[2];
      if (!baseline || !current || baseline.startsWith("-") || current.startsWith("-")) {
        throw new ConfigValidationError(
          "Usage: framecheck diff <baseline.png> <current.png> [--out path] [--threshold 0.05] [--json]"
        );
      }

      const partial: Partial<Parameters<typeof validateDiffConfig>[0]> & {
        baseline: string;
        current: string;
      } = { baseline, current };

      for (let i = 3; i < args.length; i++) {
        const arg = args[i]!;
        switch (arg) {
          case "--out":
            partial.out = parseStringFlag(arg, args[++i]);
            break;
          case "--threshold":
            partial.threshold = parseNumberFlag(arg, args[++i]);
            break;
          case "--json":
            partial.json = true;
            break;
          default:
            throw new ConfigValidationError(`Unknown flag: ${arg}`);
        }
      }

      const config = validateDiffConfig(partial);
      return runDiffCommand(config);
    }

    if (first.startsWith("-")) {
      process.stderr.write(
        `Error: unknown flag "${first}". Run "framecheck --help" for usage.\n`
      );
      return 2;
    }

    const partial: Partial<Parameters<typeof validateCheckConfig>[0]> & { target: string } = {
      target: first,
    };

    for (let i = 1; i < args.length; i++) {
      const arg = args[i]!;
      switch (arg) {
        case "--frames":
          partial.frames = parseIntFlag(arg, args[++i]);
          break;
        case "--interval-ms":
          partial.intervalMs = parseIntFlag(arg, args[++i]);
          break;
        case "--selector":
          partial.selector = parseStringFlag(arg, args[++i]);
          break;
        case "--width":
          partial.width = parseIntFlag(arg, args[++i]);
          break;
        case "--height":
          partial.height = parseIntFlag(arg, args[++i]);
          break;
        case "--out":
          partial.out = parseStringFlag(arg, args[++i]);
          break;
        case "--cols":
          partial.cols = parseIntFlag(arg, args[++i]);
          break;
        case "--click":
          partial.click = parseStringFlag(arg, args[++i]);
          break;
        case "--wait-ms":
          partial.waitMs = parseIntFlag(arg, args[++i]);
          break;
        case "--fail-on-blank":
          partial.failOnBlank = true;
          break;
        case "--fail-on-freeze":
          partial.failOnFreeze = true;
          break;
        case "--fail-on-error":
          partial.failOnError = true;
          break;
        case "--json":
          partial.json = true;
          break;
        default:
          throw new ConfigValidationError(`Unknown flag: ${arg}`);
      }
    }

    const config = validateCheckConfig(partial);
    return await runCheckCommand(config);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`Error: ${message}\n`);
    return 2;
  }
}

main(process.argv).then(
  (code) => {
    process.exitCode = code;
  },
  (err) => {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`Fatal error: ${message}\n`);
    process.exitCode = 2;
  }
);
