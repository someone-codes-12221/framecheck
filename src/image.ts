/**
 * Pure RGBA pixel-buffer analysis utilities.
 * Zero browser dependency so checks are fast and deterministically testable.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { PNG } from "pngjs";
import type { CheckReport } from "./config.js";

export interface RgbaFrame {
  width: number;
  height: number;
  data: Uint8Array;
}

export interface BlankDetectionOptions {
  /** Per-channel tolerance (0..255) when comparing a pixel to the reference background. */
  channelTolerance?: number;
  /** Minimum fraction (0..1) of non-background pixels required for a frame to be non-blank. */
  blankThreshold?: number;
}

export interface DiffOptions {
  /** Per-channel tolerance (0..255) above which a pixel is considered changed. */
  channelTolerance?: number;
}

export interface FreezeDetectionOptions {
  /** Per-channel tolerance (0..255) above which a pixel is considered changed. */
  channelTolerance?: number;
  /** Maximum fraction (0..1) of changed pixels between adjacent frames to treat as frozen. */
  freezeThreshold?: number;
}

const DEFAULT_CHANNEL_TOLERANCE = 4;
const DEFAULT_BLANK_THRESHOLD = 0.005;
const DEFAULT_FREEZE_THRESHOLD = 0.001;

function assertValidFrame(frame: RgbaFrame): void {
  const expectedLength = frame.width * frame.height * 4;
  if (frame.width < 1 || frame.height < 1) {
    throw new Error(`Invalid frame dimensions: ${frame.width}x${frame.height}`);
  }
  if (frame.data.length !== expectedLength) {
    throw new Error(
      `Invalid RGBA buffer length: expected ${expectedLength}, got ${frame.data.length}`
    );
  }
}

/**
 * Compute the fraction (0..1) of pixels that differ from the top-left reference pixel
 * by more than `channelTolerance` on any RGBA channel.
 */
export function nonBackgroundPixelRatio(
  frame: RgbaFrame,
  channelTolerance = DEFAULT_CHANNEL_TOLERANCE
): number {
  assertValidFrame(frame);

  const data = frame.data;
  const totalPixels = frame.width * frame.height;
  const refR = data[0] ?? 0;
  const refG = data[1] ?? 0;
  const refB = data[2] ?? 0;
  const refA = data[3] ?? 0;

  let nonBgPixels = 0;
  for (let i = 0; i < data.length; i += 4) {
    const dr = Math.abs((data[i] ?? 0) - refR);
    const dg = Math.abs((data[i + 1] ?? 0) - refG);
    const db = Math.abs((data[i + 2] ?? 0) - refB);
    const da = Math.abs((data[i + 3] ?? 0) - refA);

    if (
      dr > channelTolerance ||
      dg > channelTolerance ||
      db > channelTolerance ||
      da > channelTolerance
    ) {
      nonBgPixels++;
    }
  }

  return nonBgPixels / totalPixels;
}

/**
 * Returns true if the frame is blank or effectively a solid color.
 */
export function isFrameBlank(
  frame: RgbaFrame,
  options: BlankDetectionOptions = {}
): boolean {
  const tolerance = options.channelTolerance ?? DEFAULT_CHANNEL_TOLERANCE;
  const threshold = options.blankThreshold ?? DEFAULT_BLANK_THRESHOLD;
  return nonBackgroundPixelRatio(frame, tolerance) < threshold;
}

/**
 * Returns the zero-based indices of blank/solid frames in a sequence.
 */
export function findBlankFrames(
  frames: readonly RgbaFrame[],
  options: BlankDetectionOptions = {}
): number[] {
  const blankIndices: number[] = [];
  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i];
    if (frame !== undefined && isFrameBlank(frame, options)) {
      blankIndices.push(i);
    }
  }
  return blankIndices;
}

/**
 * Compute the fraction (0..1) of pixels that differ between two RGBA frames
 * by more than `channelTolerance` on any channel.
 */
export function computeFrameDiffRatio(
  frameA: RgbaFrame,
  frameB: RgbaFrame,
  options: DiffOptions = {}
): number {
  assertValidFrame(frameA);
  assertValidFrame(frameB);

  if (frameA.width !== frameB.width || frameA.height !== frameB.height) {
    throw new Error(
      `Frame dimension mismatch: ${frameA.width}x${frameA.height} vs ${frameB.width}x${frameB.height}`
    );
  }

  const tolerance = options.channelTolerance ?? DEFAULT_CHANNEL_TOLERANCE;
  const dataA = frameA.data;
  const dataB = frameB.data;
  const totalPixels = frameA.width * frameA.height;

  let changedPixels = 0;
  for (let i = 0; i < dataA.length; i += 4) {
    const dr = Math.abs((dataA[i] ?? 0) - (dataB[i] ?? 0));
    const dg = Math.abs((dataA[i + 1] ?? 0) - (dataB[i + 1] ?? 0));
    const db = Math.abs((dataA[i + 2] ?? 0) - (dataB[i + 2] ?? 0));
    const da = Math.abs((dataA[i + 3] ?? 0) - (dataB[i + 3] ?? 0));

    if (dr > tolerance || dg > tolerance || db > tolerance || da > tolerance) {
      changedPixels++;
    }
  }

  return changedPixels / totalPixels;
}

/**
 * Compute the percentage (0..100) of pixels that differ between two RGBA frames.
 */
export function computeFrameDiffPercent(
  frameA: RgbaFrame,
  frameB: RgbaFrame,
  options: DiffOptions = {}
): number {
  return computeFrameDiffRatio(frameA, frameB, options) * 100;
}

/**
 * Returns true if the frame sequence has at least two frames and every adjacent
 * pair has a diff ratio less than or equal to `freezeThreshold`.
 */
export function isSequenceFrozen(
  frames: readonly RgbaFrame[],
  options: FreezeDetectionOptions = {}
): boolean {
  if (frames.length < 2) {
    return false;
  }

  const threshold = options.freezeThreshold ?? DEFAULT_FREEZE_THRESHOLD;
  for (let i = 1; i < frames.length; i++) {
    const prev = frames[i - 1];
    const curr = frames[i];
    if (prev === undefined || curr === undefined) {
      continue;
    }
    const diffRatio = computeFrameDiffRatio(prev, curr, options);
    if (diffRatio > threshold) {
      return false;
    }
  }

  return true;
}

/**
 * Format a CheckReport as a compact JSON string matching CONTEXT.md.
 */
export function formatCheckReport(report: CheckReport): string {
  return JSON.stringify(report);
}

/**
 * Decode a PNG buffer into a raw RGBA frame.
 */
export function decodePng(buffer: Buffer): RgbaFrame {
  const png = PNG.sync.read(buffer);
  return {
    width: png.width,
    height: png.height,
    data: new Uint8Array(png.data.buffer, png.data.byteOffset, png.data.byteLength),
  };
}

/**
 * Encode a raw RGBA frame as a PNG buffer.
 */
export function encodePng(frame: RgbaFrame): Buffer {
  assertValidFrame(frame);
  const png = new PNG({ width: frame.width, height: frame.height });
  png.data.set(frame.data);
  return PNG.sync.write(png);
}

export interface ContactSheetOptions {
  /** Number of grid columns. */
  cols?: number;
  /** Maximum total width of the output sheet PNG in pixels. */
  maxWidth?: number;
  /** Maximum total height of the output sheet PNG in pixels. */
  maxHeight?: number;
  /** Gap between tiles in pixels. */
  gap?: number;
  /** Zero-based indices of blank frames to flag with a red border. */
  blankFrames?: readonly number[];
  /** Whether the sequence is frozen (flags tiles with an amber border). */
  frozen?: boolean;
}

const FONT_3X5: Record<string, string[]> = {
  "0": ["111", "101", "101", "101", "111"],
  "1": ["010", "110", "010", "010", "111"],
  "2": ["111", "001", "111", "100", "111"],
  "3": ["111", "001", "111", "001", "111"],
  "4": ["101", "101", "111", "001", "001"],
  "5": ["111", "100", "111", "001", "111"],
  "6": ["111", "100", "111", "101", "111"],
  "7": ["111", "001", "001", "001", "001"],
  "8": ["111", "101", "111", "101", "111"],
  "9": ["111", "101", "111", "001", "111"],
  "#": ["101", "111", "101", "111", "101"],
};

function drawPixel(
  dst: Uint8Array,
  dstW: number,
  dstH: number,
  x: number,
  y: number,
  r: number,
  g: number,
  b: number,
  a = 255
): void {
  if (x < 0 || y < 0 || x >= dstW || y >= dstH) return;
  const idx = (y * dstW + x) * 4;
  dst[idx] = r;
  dst[idx + 1] = g;
  dst[idx + 2] = b;
  dst[idx + 3] = a;
}

function drawBadge(
  dst: Uint8Array,
  dstW: number,
  dstH: number,
  ox: number,
  oy: number,
  text: string
): void {
  const padX = 3;
  const padY = 2;
  const glyphW = 3;
  const glyphH = 5;
  const spacing = 1;
  const badgeW = padX * 2 + text.length * glyphW + Math.max(0, text.length - 1) * spacing;
  const badgeH = padY * 2 + glyphH;

  for (let y = 0; y < badgeH; y++) {
    for (let x = 0; x < badgeW; x++) {
      drawPixel(dst, dstW, dstH, ox + x, oy + y, 16, 20, 28, 255);
    }
  }

  let cursorX = ox + padX;
  for (const ch of text) {
    const rows = FONT_3X5[ch];
    if (rows) {
      for (let ry = 0; ry < rows.length; ry++) {
        const row = rows[ry] ?? "";
        for (let rx = 0; rx < row.length; rx++) {
          if (row[rx] === "1") {
            drawPixel(dst, dstW, dstH, cursorX + rx, oy + padY + ry, 240, 244, 248, 255);
          }
        }
      }
    }
    cursorX += glyphW + spacing;
  }
}

/**
 * Composite captured RGBA frames into a single bounded grid PNG without
 * mutating the input frame buffers.
 */
export function renderContactSheet(
  frames: readonly RgbaFrame[],
  options: ContactSheetOptions = {}
): Buffer {
  if (frames.length === 0) {
    throw new Error("Cannot render a contact sheet from 0 frames");
  }

  const first = frames[0]!;
  assertValidFrame(first);

  const autoCols = Math.ceil(Math.sqrt(frames.length));
  const cols = Math.max(1, Math.min(options.cols ?? autoCols, frames.length));
  const rows = Math.ceil(frames.length / cols);
  const gap = Math.max(0, options.gap ?? 4);
  const maxWidth = Math.max(128, options.maxWidth ?? 1280);
  const maxHeight = Math.max(128, options.maxHeight ?? 960);

  const rawTileW = first.width;
  const rawTileH = first.height;
  const availW = Math.max(1, maxWidth - gap * (cols + 1));
  const availH = Math.max(1, maxHeight - gap * (rows + 1));
  const scale = Math.min(1, availW / (rawTileW * cols), availH / (rawTileH * rows));

  const tileW = Math.max(1, Math.floor(rawTileW * scale));
  const tileH = Math.max(1, Math.floor(rawTileH * scale));
  const sheetW = tileW * cols + gap * (cols + 1);
  const sheetH = tileH * rows + gap * (rows + 1);

  const data = new Uint8Array(sheetW * sheetH * 4);
  // Dark neutral background
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 18;
    data[i + 1] = 20;
    data[i + 2] = 26;
    data[i + 3] = 255;
  }

  const blankSet = new Set(options.blankFrames ?? []);
  const frozen = options.frozen ?? false;
  const border = Math.min(3, Math.max(1, Math.floor(Math.min(tileW, tileH) * 0.02)));

  for (let idx = 0; idx < frames.length; idx++) {
    const frame = frames[idx]!;
    assertValidFrame(frame);

    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const ox = gap + col * (tileW + gap);
    const oy = gap + row * (tileH + gap);

    for (let dy = 0; dy < tileH; dy++) {
      const sy = Math.min(frame.height - 1, Math.floor((dy * frame.height) / tileH));
      for (let dx = 0; dx < tileW; dx++) {
        const sx = Math.min(frame.width - 1, Math.floor((dx * frame.width) / tileW));
        const sIdx = (sy * frame.width + sx) * 4;
        const dIdx = ((oy + dy) * sheetW + (ox + dx)) * 4;
        data[dIdx] = frame.data[sIdx] ?? 0;
        data[dIdx + 1] = frame.data[sIdx + 1] ?? 0;
        data[dIdx + 2] = frame.data[sIdx + 2] ?? 0;
        data[dIdx + 3] = frame.data[sIdx + 3] ?? 255;
      }
    }

    // Visually flag blank (red) or frozen (amber) tiles with a subtle border
    const isBlank = blankSet.has(idx);
    if (isBlank || frozen) {
      const r = isBlank ? 231 : 243;
      const g = isBlank ? 76 : 156;
      const b = isBlank ? 60 : 18;
      for (let y = 0; y < tileH; y++) {
        for (let t = 0; t < border; t++) {
          drawPixel(data, sheetW, sheetH, ox + t, oy + y, r, g, b);
          drawPixel(data, sheetW, sheetH, ox + tileW - 1 - t, oy + y, r, g, b);
        }
      }
      for (let x = 0; x < tileW; x++) {
        for (let t = 0; t < border; t++) {
          drawPixel(data, sheetW, sheetH, ox + x, oy + t, r, g, b);
          drawPixel(data, sheetW, sheetH, ox + x, oy + tileH - 1 - t, r, g, b);
        }
      }
    }

    drawBadge(data, sheetW, sheetH, ox + 4, oy + 4, `#${idx}`);
  }

  return encodePng({ width: sheetW, height: sheetH, data });
}

/**
 * Write a PNG buffer to disk, creating parent directories if needed.
 */
export function writeContactSheet(outPath: string, pngBuffer: Buffer): void {
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, pngBuffer);
}

/**
 * Render a visual diff PNG highlighting pixels that differ between `baseline`
 * and `current` by more than `channelTolerance` on any RGBA channel.
 */
export function renderDiffImage(
  baseline: RgbaFrame,
  current: RgbaFrame,
  options: DiffOptions = {}
): { buffer: Buffer; changedPixels: number; totalPixels: number; diffRatio: number } {
  assertValidFrame(baseline);
  assertValidFrame(current);

  if (baseline.width !== current.width || baseline.height !== current.height) {
    throw new Error(
      `Frame dimension mismatch: ${baseline.width}x${baseline.height} vs ${current.width}x${current.height}`
    );
  }

  const tolerance = options.channelTolerance ?? DEFAULT_CHANNEL_TOLERANCE;
  const totalPixels = baseline.width * baseline.height;
  const outData = new Uint8Array(totalPixels * 4);
  let changedPixels = 0;

  for (let i = 0; i < outData.length; i += 4) {
    const rA = baseline.data[i] ?? 0;
    const gA = baseline.data[i + 1] ?? 0;
    const bA = baseline.data[i + 2] ?? 0;
    const aA = baseline.data[i + 3] ?? 255;

    const rB = current.data[i] ?? 0;
    const gB = current.data[i + 1] ?? 0;
    const bB = current.data[i + 2] ?? 0;
    const aB = current.data[i + 3] ?? 255;

    const changed =
      Math.abs(rA - rB) > tolerance ||
      Math.abs(gA - gB) > tolerance ||
      Math.abs(bA - bB) > tolerance ||
      Math.abs(aA - aB) > tolerance;

    if (changed) {
      changedPixels++;
      outData[i] = 255;
      outData[i + 1] = 45;
      outData[i + 2] = 120;
      outData[i + 3] = 255;
    } else {
      // Dimmed grayscale copy of current frame for spatial context
      const lum = Math.round(rB * 0.299 + gB * 0.587 + bB * 0.114) * 0.35;
      const gray = Math.round(lum);
      outData[i] = gray;
      outData[i + 1] = gray;
      outData[i + 2] = gray;
      outData[i + 3] = 255;
    }
  }

  const buffer = encodePng({
    width: baseline.width,
    height: baseline.height,
    data: outData,
  });

  return {
    buffer,
    changedPixels,
    totalPixels,
    diffRatio: changedPixels / totalPixels,
  };
}
