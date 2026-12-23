import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ConfigValidationError,
  DEFAULT_CHECK_CONFIG,
  validateCheckConfig,
  validateDiffConfig,
} from "../src/config.js";
import {
  computeFrameDiffPercent,
  computeFrameDiffRatio,
  findBlankFrames,
  formatCheckReport,
  isFrameBlank,
  isSequenceFrozen,
  type RgbaFrame,
} from "../src/image.js";

function solidFrame(
  width: number,
  height: number,
  r: number,
  g: number,
  b: number,
  a = 255
): RgbaFrame {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = a;
  }
  return { width, height, data };
}

function setPixel(
  frame: RgbaFrame,
  x: number,
  y: number,
  r: number,
  g: number,
  b: number,
  a = 255
): void {
  const idx = (y * frame.width + x) * 4;
  frame.data[idx] = r;
  frame.data[idx + 1] = g;
  frame.data[idx + 2] = b;
  frame.data[idx + 3] = a;
}

describe("config validation", () => {
  it("applies defaults for a valid target", () => {
    const cfg = validateCheckConfig({ target: "http://localhost:5173" });
    assert.equal(cfg.target, "http://localhost:5173");
    assert.equal(cfg.frames, DEFAULT_CHECK_CONFIG.frames);
    assert.equal(cfg.intervalMs, DEFAULT_CHECK_CONFIG.intervalMs);
    assert.equal(cfg.selector, "canvas");
    assert.equal(cfg.width, 1280);
    assert.equal(cfg.height, 720);
    assert.equal(cfg.out, "framecheck-sheet.png");
    assert.equal(cfg.cols, 3);
    assert.equal(cfg.waitMs, 0);
    assert.equal(cfg.click, undefined);

    const withClick = validateCheckConfig({
      target: "http://localhost:5173",
      click: "  #start-btn  ",
      waitMs: 500,
    });
    assert.equal(withClick.click, "#start-btn");
    assert.equal(withClick.waitMs, 500);
  });

  it("rejects empty target and invalid numeric fields", () => {
    assert.throws(() => validateCheckConfig({ target: "   " }), ConfigValidationError);
    assert.throws(
      () => validateCheckConfig({ target: "http://localhost:5173", click: "   " }),
      ConfigValidationError
    );
    assert.throws(
      () => validateCheckConfig({ target: "http://localhost:5173", waitMs: -1 }),
      ConfigValidationError
    );
    assert.throws(
      () => validateCheckConfig({ target: "http://localhost:5173", waitMs: 30001 }),
      ConfigValidationError
    );
    assert.throws(
      () => validateCheckConfig({ target: "http://localhost:5173", frames: 0 }),
      ConfigValidationError
    );
    assert.throws(
      () => validateCheckConfig({ target: "http://localhost:5173", intervalMs: -1 }),
      ConfigValidationError
    );
    assert.throws(
      () => validateCheckConfig({ target: "http://localhost:5173", blankThreshold: 1.5 }),
      ConfigValidationError
    );
    assert.throws(
      () => validateCheckConfig({ target: "http://localhost:5173", channelTolerance: 256 }),
      ConfigValidationError
    );
  });

  it("validates diff config and rejects invalid thresholds", () => {
    const diffCfg = validateDiffConfig({ baseline: "a.png", current: "b.png" });
    assert.equal(diffCfg.threshold, 0.05);
    assert.equal(diffCfg.out, "framecheck-diff.png");

    assert.throws(
      () => validateDiffConfig({ baseline: "", current: "b.png" }),
      ConfigValidationError
    );
    assert.throws(
      () => validateDiffConfig({ baseline: "a.png", current: "b.png", threshold: -0.1 }),
      ConfigValidationError
    );
  });
});

describe("blank frame detection", () => {
  it("flags solid/blank frames", () => {
    const black = solidFrame(10, 10, 0, 0, 0, 255);
    const white = solidFrame(10, 10, 255, 255, 255, 255);
    assert.equal(isFrameBlank(black), true);
    assert.equal(isFrameBlank(white), true);
  });

  it("passes varied frames", () => {
    const frame = solidFrame(10, 10, 0, 0, 0, 255);
    for (let x = 0; x < 5; x++) {
      setPixel(frame, x, 0, 255, 0, 0, 255);
    }
    assert.equal(isFrameBlank(frame), false);
  });

  it("returns indices of blank frames in a sequence", () => {
    const blank = solidFrame(4, 4, 10, 10, 10);
    const varied = solidFrame(4, 4, 10, 10, 10);
    setPixel(varied, 2, 2, 200, 100, 50);
    assert.deepEqual(findBlankFrames([blank, varied, blank]), [0, 2]);
  });
});

describe("frame diff and frozen detection", () => {
  it("computes pixel diff percentage with tolerance boundaries", () => {
    const frameA = solidFrame(2, 2, 100, 100, 100);
    const frameB = solidFrame(2, 2, 100, 100, 100);
    // Change pixel (0,0) by 4 (within default tolerance 4)
    setPixel(frameB, 0, 0, 104, 100, 100);
    // Change pixel (1,0) by 5 (exceeds default tolerance 4)
    setPixel(frameB, 1, 0, 105, 100, 100);

    assert.equal(computeFrameDiffRatio(frameA, frameB, { channelTolerance: 4 }), 0.25);
    assert.equal(computeFrameDiffPercent(frameA, frameB, { channelTolerance: 4 }), 25);
    assert.equal(computeFrameDiffPercent(frameA, frameB, { channelTolerance: 5 }), 0);
    assert.equal(computeFrameDiffPercent(frameA, frameB, { channelTolerance: 3 }), 50);
  });

  it("flags identical frame sequences as frozen", () => {
    const a = solidFrame(4, 4, 20, 40, 60);
    const b = solidFrame(4, 4, 20, 40, 60);
    const c = solidFrame(4, 4, 20, 40, 60);
    assert.equal(isSequenceFrozen([a, b, c]), true);
  });

  it("passes animated frame sequences", () => {
    const a = solidFrame(4, 4, 20, 40, 60);
    const b = solidFrame(4, 4, 20, 40, 60);
    setPixel(b, 0, 0, 255, 255, 255);
    assert.equal(isSequenceFrozen([a, b]), false);
  });

  it("does not flag a single frame as frozen", () => {
    const a = solidFrame(4, 4, 20, 40, 60);
    assert.equal(isSequenceFrozen([a]), false);
  });
});

describe("report formatter", () => {
  it("serializes CheckReport as compact JSON matching CONTEXT.md", () => {
    const json = formatCheckReport({
      url: "http://localhost:5173",
      sheetPath: "framecheck-sheet.png",
      framesCaptured: 6,
      canvasFound: true,
      blankFrames: [],
      frozen: false,
      consoleErrors: [],
      pageErrors: [],
      passed: true,
    });
    assert.equal(json.includes("\n"), false);
    const parsed = JSON.parse(json) as Record<string, unknown>;
    assert.equal(parsed.passed, true);
    assert.equal(parsed.framesCaptured, 6);
  });
});
