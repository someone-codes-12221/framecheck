/**
 * `framecheck diff <baseline.png> <current.png>` command implementation.
 * Exit codes:
 *   0 — diff ratio within threshold
 *   1 — diff ratio exceeds threshold (writes diff PNG)
 *   2 — missing file, dimension mismatch, invalid args, or runtime error
 */

import { existsSync, readFileSync } from "node:fs";
import type { DiffConfig } from "../config.js";
import { decodePng, renderDiffImage, writeContactSheet } from "../image.js";

export interface DiffReport {
  baseline: string;
  current: string;
  diffPath: string | null;
  diffRatio: number;
  diffPercent: number;
  threshold: number;
  changedPixels: number;
  totalPixels: number;
  passed: boolean;
}

export function runDiff(config: DiffConfig): DiffReport {
  if (!existsSync(config.baseline)) {
    throw new Error(`Baseline file not found: ${config.baseline}`);
  }
  if (!existsSync(config.current)) {
    throw new Error(`Current file not found: ${config.current}`);
  }

  const baselineFrame = decodePng(readFileSync(config.baseline));
  const currentFrame = decodePng(readFileSync(config.current));

  const rendered = renderDiffImage(baselineFrame, currentFrame, {
    channelTolerance: config.channelTolerance,
  });

  const passed = rendered.diffRatio <= config.threshold;
  let diffPath: string | null = null;
  if (!passed) {
    writeContactSheet(config.out, rendered.buffer);
    diffPath = config.out;
  }

  return {
    baseline: config.baseline,
    current: config.current,
    diffPath,
    diffRatio: rendered.diffRatio,
    diffPercent: Number((rendered.diffRatio * 100).toFixed(4)),
    threshold: config.threshold,
    changedPixels: rendered.changedPixels,
    totalPixels: rendered.totalPixels,
    passed,
  };
}

export function runDiffCommand(config: DiffConfig): number {
  const report = runDiff(config);

  if (config.json) {
    process.stdout.write(`${JSON.stringify(report)}\n`);
  } else {
    const status = report.passed ? "PASS" : "FAIL";
    const lines = [
      `[${status}] diff ${report.baseline} vs ${report.current}`,
      `  changed: ${report.diffPercent.toFixed(2)}% (${report.changedPixels}/${report.totalPixels} px, threshold=${(report.threshold * 100).toFixed(2)}%)`,
    ];
    if (report.diffPath) {
      lines.push(`  diff image: ${report.diffPath}`);
    }
    process.stdout.write(`${lines.join("\n")}\n`);
  }

  return report.passed ? 0 : 1;
}
