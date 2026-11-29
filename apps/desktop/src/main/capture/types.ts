import type { NativeImage } from 'electron';
import type { DisplayInfo } from '@magpie/format';
import type { WindowRect } from '../../shared/ipc';

/**
 * A capture is one or more PNG frames plus a map of where each display sits.
 *  - Linux portal: one frame = whole composited desktop, every display maps into it.
 *  - Windows desktopCapturer: one frame per display.
 */
export interface CaptureFrame {
  /** PNG bytes. Encoded on first use when the frame came from a bitmap. */
  readonly png: Buffer;
  /** The decoded bitmap, when the provider has one. Crops are cut from it directly. */
  readonly image?: NativeImage;
  widthPx: number;
  heightPx: number;
}

/** A frame backed by a bitmap; its PNG is only encoded if something asks for it. */
export function frameFromImage(image: NativeImage): CaptureFrame {
  // Read the actual size: a grab isn't guaranteed to match the size requested.
  const { width, height } = image.getSize();
  let png: Buffer | null = null;
  return {
    image,
    widthPx: width,
    heightPx: height,
    get png(): Buffer {
      return (png ??= image.toPNG());
    },
  };
}

export interface CaptureResult {
  frames: CaptureFrame[];
  /** Per display: logical bounds, scaleFactor, and rectPx inside frames[frameIndex[id]]. */
  displays: DisplayInfo[];
  frameIndex: Record<string, number>;
  source: 'portal' | 'desktopCapturer';
  capturedAt: string;
}

export interface CaptureProvider {
  readonly name: string;
  /** All monitors. */
  captureDesktop(): Promise<CaptureResult>;
  /** One monitor; defaults to the one under the cursor (or primary where unknown). */
  captureDisplay(id?: string): Promise<CaptureResult>;
  /** Linux: GNOME's own picker (area/window/screen). Only way to get one window's pixels on Wayland. */
  captureInteractive?(): Promise<CaptureResult>;
  /** Windows: visible top-level windows, z-ordered, for overlay snapping. */
  listWindows?(): Promise<WindowRect[]>;
}

export class CaptureCancelled extends Error {
  override name = 'CaptureCancelled';
  constructor() {
    super('Capture cancelled');
  }
}
