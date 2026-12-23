/**
 * Shared configuration types, defaults, validation, and JSON report shapes
 * for framecheck.
 */

export interface CheckConfig {
  /** Target HTTP/HTTPS/file URL or local file path to verify. */
  target: string;
  /** Number of frames to capture. */
  frames: number;
  /** Delay between frame captures in milliseconds. */
  intervalMs: number;
  /** CSS selector for the target canvas element. */
  selector: string;
  /** Viewport width in pixels. */
  width: number;
  /** Viewport height in pixels. */
  height: number;
  /** Output path for the stitched contact-sheet PNG. */
  out: string;
  /** Number of columns in the contact-sheet grid. */
  cols: number;
  /** Fail (exit 1) when any captured frame is blank/solid. */
  failOnBlank: boolean;
  /** Fail (exit 1) when the captured frame sequence is frozen/static. */
  failOnFreeze: boolean;
  /** Fail (exit 1) when console or page errors are observed. */
  failOnError: boolean;
  /** Emit strictly structured JSON to stdout. */
  json: boolean;
  /** Per-channel RGB tolerance (0..255) used in pixel diffs. */
  channelTolerance: number;
  /** Minimum fraction (0..1) of pixels differing from background to be non-blank. */
  blankThreshold: number;
  /** Maximum fraction (0..1) of changed pixels between adjacent frames to be considered frozen. */
  freezeThreshold: number;
  /** Maximum fraction (0..1) of changed pixels allowed in baseline diff mode. */
  diffThreshold: number;
  /** Optional CSS selector to click after page load before capturing frames. */
  click?: string;
  /** Optional delay in ms after load (and after --click) before capturing frames. */
  waitMs: number;
}

export interface DiffConfig {
  /** Path to baseline PNG. */
  baseline: string;
  /** Path to current PNG. */
  current: string;
  /** Output path for the diff PNG. */
  out: string;
  /** Maximum allowed pixel diff fraction (0..1). */
  threshold: number;
  /** Per-channel RGB tolerance (0..255). */
  channelTolerance: number;
  /** Emit strictly structured JSON to stdout. */
  json: boolean;
}

/**
 * Exact JSON output shape for `framecheck <url> --json` defined in CONTEXT.md.
 */
export interface CheckReport {
  url: string;
  sheetPath: string;
  framesCaptured: number;
  canvasFound: boolean;
  blankFrames: number[];
  frozen: boolean;
  consoleErrors: string[];
  pageErrors: string[];
  passed: boolean;
}

export const DEFAULT_CHECK_CONFIG: Omit<CheckConfig, "target"> = {
  frames: 6,
  intervalMs: 250,
  selector: "canvas",
  width: 1280,
  height: 720,
  out: "framecheck-sheet.png",
  cols: 3,
  failOnBlank: false,
  failOnFreeze: false,
  failOnError: false,
  json: false,
  channelTolerance: 4,
  blankThreshold: 0.005,
  freezeThreshold: 0.001,
  diffThreshold: 0.05,
  waitMs: 0,
};

export const DEFAULT_DIFF_CONFIG: Omit<DiffConfig, "baseline" | "current"> = {
  out: "framecheck-diff.png",
  threshold: 0.05,
  channelTolerance: 4,
  json: false,
};

export class ConfigValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigValidationError";
  }
}

function assertPositiveInt(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 1) {
    throw new ConfigValidationError(`${name} must be a positive integer, got ${value}`);
  }
}

function assertNonNegativeNumber(name: string, value: number): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new ConfigValidationError(`${name} must be a non-negative finite number, got ${value}`);
  }
}

function assertWaitMs(value: number): void {
  if (!Number.isInteger(value) || value < 0 || value > 30000) {
    throw new ConfigValidationError(`waitMs must be an integer between 0 and 30000, got ${value}`);
  }
}

function assertUnitInterval(name: string, value: number): void {
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new ConfigValidationError(`${name} must be between 0 and 1, got ${value}`);
  }
}

function assertByte(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 0 || value > 255) {
    throw new ConfigValidationError(`${name} must be an integer between 0 and 255, got ${value}`);
  }
}

function assertNonEmptyString(name: string, value: string): void {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new ConfigValidationError(`${name} must be a non-empty string`);
  }
}

/**
 * Validate and normalize a partial check configuration against defaults.
 * Accepts HTTP/HTTPS/file URLs or non-empty local file paths as `target`.
 */
export function validateCheckConfig(
  input: Partial<CheckConfig> & { target: string }
): CheckConfig {
  assertNonEmptyString("target", input.target);

  if (input.click !== undefined) {
    assertNonEmptyString("click", input.click);
  }

  const frames = input.frames ?? DEFAULT_CHECK_CONFIG.frames;
  const cfg: CheckConfig = {
    ...DEFAULT_CHECK_CONFIG,
    ...input,
    frames,
    cols: input.cols ?? Math.ceil(Math.sqrt(Math.max(1, frames))),
    target: input.target.trim(),
    ...(input.click !== undefined ? { click: input.click.trim() } : {}),
  };

  assertPositiveInt("frames", cfg.frames);
  assertNonNegativeNumber("intervalMs", cfg.intervalMs);
  assertNonEmptyString("selector", cfg.selector);
  assertPositiveInt("width", cfg.width);
  assertPositiveInt("height", cfg.height);
  assertNonEmptyString("out", cfg.out);
  assertPositiveInt("cols", cfg.cols);
  assertByte("channelTolerance", cfg.channelTolerance);
  assertUnitInterval("blankThreshold", cfg.blankThreshold);
  assertUnitInterval("freezeThreshold", cfg.freezeThreshold);
  assertUnitInterval("diffThreshold", cfg.diffThreshold);
  assertWaitMs(cfg.waitMs);

  return cfg;
}

/**
 * Validate and normalize a partial diff configuration against defaults.
 */
export function validateDiffConfig(
  input: Partial<DiffConfig> & { baseline: string; current: string }
): DiffConfig {
  assertNonEmptyString("baseline", input.baseline);
  assertNonEmptyString("current", input.current);

  const cfg: DiffConfig = {
    ...DEFAULT_DIFF_CONFIG,
    ...input,
    baseline: input.baseline.trim(),
    current: input.current.trim(),
  };

  assertNonEmptyString("out", cfg.out);
  assertUnitInterval("threshold", cfg.threshold);
  assertByte("channelTolerance", cfg.channelTolerance);

  return cfg;
}
