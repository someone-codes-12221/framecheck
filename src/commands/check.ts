/**
 * `framecheck <url>` command implementation:
 * captures frames, runs blank/frozen/error analysis, writes contact-sheet PNG,
 * and emits compact human-readable output or strict JSON.
 */

import { captureFrames } from "../capture.js";
import type { CheckConfig, CheckReport } from "../config.js";
import {
  findBlankFrames,
  formatCheckReport,
  isSequenceFrozen,
  renderContactSheet,
  writeContactSheet,
} from "../image.js";

export async function runCheckCommand(config: CheckConfig): Promise<number> {
  const result = await captureFrames(config);

  const blankFrames = findBlankFrames(result.frames, {
    channelTolerance: config.channelTolerance,
    blankThreshold: config.blankThreshold,
  });

  const frozen = isSequenceFrozen(result.frames, {
    channelTolerance: config.channelTolerance,
    freezeThreshold: config.freezeThreshold,
  });

  const allConsoleErrors = [
    ...result.consoleErrors,
    ...result.failedRequests.map((msg) => `network error: ${msg}`),
  ];

  const hasBlank = blankFrames.length > 0;
  const hasFreeze = frozen;
  const hasErrors = allConsoleErrors.length > 0 || result.pageErrors.length > 0;

  const passed = !hasBlank && !hasFreeze && !hasErrors;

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
    consoleErrors: allConsoleErrors,
    pageErrors: result.pageErrors,
    passed,
  };

  if (config.json) {
    process.stdout.write(`${formatCheckReport(report)}\n`);
  } else {
    const status = passed ? "PASS" : "FAIL";
    const lines = [
      `[${status}] ${report.url}`,
      `  sheet: ${report.sheetPath} (${report.framesCaptured} frames, canvas=${report.canvasFound})`,
    ];
    if (hasBlank) {
      lines.push(`  blank frames: [${blankFrames.join(", ")}]`);
    }
    if (hasFreeze) {
      lines.push("  frozen: true (no significant change between frames)");
    }
    if (allConsoleErrors.length > 0) {
      lines.push(`  console errors (${allConsoleErrors.length}): ${allConsoleErrors.join(" | ")}`);
    }
    if (result.pageErrors.length > 0) {
      lines.push(`  page errors (${result.pageErrors.length}): ${result.pageErrors.join(" | ")}`);
    }
    process.stdout.write(`${lines.join("\n")}\n`);
  }

  return passed ? 0 : 1;
}
