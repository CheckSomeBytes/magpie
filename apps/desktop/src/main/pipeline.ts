/**
 * Runs a pipeline's process steps and outputs for one capture.
 *
 * The capture itself is already in the library as a .magpie, untouched;
 * everything here works on a copy. A step that fails is reported and the rest
 * still run: a full disk shouldn't also cost you the clipboard copy.
 */
import { clipboard, nativeImage, type NativeImage } from 'electron';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { addBorder, expandPattern, fitSize, parseColor, type OutputStep, type Pipeline, type ProcessStep } from '../shared/pipeline';
import { copyPng } from './clipboard';
import { autosaveRoot } from './store/project-store';

export interface PipelineInput {
  /** The capture as taken. */
  png: Buffer;
  /** The library file it is being saved to; only awaited if an output needs the path. */
  projectPath: () => Promise<string>;
  capturedAt: Date;
  mode: string;
  sourceApp?: string;
}

export interface PipelineOutcome {
  /** Files written by save steps, in order. */
  saved: string[];
  copiedImage: boolean;
  copiedPath: boolean;
  openEditor: boolean;
  errors: string[];
}

/** Where a save step writes when its folder is left empty. */
export function defaultExportDir(): string {
  return join(autosaveRoot(), 'Exports');
}

function resolveFolder(folder: string): string {
  const f = folder.trim();
  if (!f) return defaultExportDir();
  if (f === '~') return homedir();
  if (f.startsWith('~/') || f.startsWith('~\\')) return join(homedir(), f.slice(2));
  return f;
}

function applyStep(img: NativeImage, step: ProcessStep): NativeImage {
  const { width, height } = img.getSize();
  if (step.type === 'resize') {
    const fit = fitSize(width, height, step.maxWidth, step.maxHeight);
    return fit.width === width && fit.height === height ? img : img.resize({ width: fit.width, height: fit.height, quality: 'best' });
  }
  if (step.width <= 0) return img;
  const [r, g, b] = parseColor(step.color);
  // toBitmap() is B G R A on every platform Magpie runs on.
  const out = addBorder(img.toBitmap(), width, height, step.width, [b, g, r, 255]);
  return nativeImage.createFromBitmap(Buffer.from(out.data.buffer, out.data.byteOffset, out.data.byteLength), { width: out.width, height: out.height });
}

/** The capture after every process step. With no steps, the original bytes come back as they are. */
export function processCapture(png: Buffer, steps: readonly ProcessStep[]): { png: Buffer; image: NativeImage } {
  const original = nativeImage.createFromBuffer(png);
  if (!steps.length) return { png, image: original };
  const image = steps.reduce(applyStep, original);
  return { png: image === original ? png : image.toPNG(), image };
}

async function uniquePath(dir: string, stem: string, ext: string): Promise<string> {
  await mkdir(dir, { recursive: true });
  let path = join(dir, `${stem}${ext}`);
  for (let i = 2; existsSync(path); i++) path = join(dir, `${stem} (${i})${ext}`);
  return path;
}

export async function runPipelineOutputs(p: Pipeline, input: PipelineInput): Promise<PipelineOutcome> {
  const outcome: PipelineOutcome = { saved: [], copiedImage: false, copiedPath: false, openEditor: false, errors: [] };
  let processed: { png: Buffer; image: NativeImage };
  try {
    processed = processCapture(input.png, p.process);
  } catch (err) {
    outcome.errors.push(`Processing failed: ${(err as Error).message}`);
    processed = { png: input.png, image: nativeImage.createFromBuffer(input.png) };
  }
  const { width, height } = processed.image.getSize();
  const has = (t: OutputStep['type']) => p.outputs.some((o) => o.type === t);

  for (const o of p.outputs) {
    if (o.type !== 'save') continue;
    try {
      const stem = expandPattern(o.pattern, { at: input.capturedAt, pipeline: p.name, mode: input.mode, width, height, app: input.sourceApp });
      const path = await uniquePath(resolveFolder(o.folder), stem, o.format === 'jpg' ? '.jpg' : '.png');
      await writeFile(path, o.format === 'jpg' ? processed.image.toJPEG(o.quality) : processed.png);
      outcome.saved.push(path);
    } catch (err) {
      outcome.errors.push(`Could not save to ${o.folder || defaultExportDir()}: ${(err as Error).message}`);
    }
  }

  // Clipboard last, once the path it may carry is known.
  try {
    const pathText = has('copyPath') ? (outcome.saved.at(-1) ?? (await input.projectPath())) : '';
    if (has('copyImage')) {
      await copyPng(processed.png, pathText || undefined);
      outcome.copiedImage = true;
      outcome.copiedPath = has('copyPath');
    } else if (has('copyPath')) {
      clipboard.writeText(pathText);
      outcome.copiedPath = true;
    }
  } catch (err) {
    outcome.errors.push(`Could not copy: ${(err as Error).message}`);
  }
  outcome.openEditor = has('openEditor');
  return outcome;
}
