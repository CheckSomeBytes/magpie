/**
 * Dev-only provider: MAGPIE_FAKE_CAPTURE=/path/to/desktop.png serves that PNG
 * as the whole desktop. Lets the overlay/editor flow run anywhere (CI, WSL,
 * a non-GNOME session) without touching the portal.
 */
import { nativeImage, screen } from 'electron';
import { readFile } from 'node:fs/promises';
import { mapDisplaysToDesktopImage } from '../../shared/geometry';
import { frameFromImage, type CaptureProvider, type CaptureResult } from './types';

export class FakeCapture implements CaptureProvider {
  readonly name = 'fake';
  constructor(private readonly file: string) {}

  async captureDesktop(): Promise<CaptureResult> {
    const png = await readFile(this.file);
    // MAGPIE_FAKE_RAW=1 hands over a bitmap, like the Windows provider does.
    const frame = process.env['MAGPIE_FAKE_RAW'] ? frameFromImage(nativeImage.createFromBuffer(png)) : null;
    const { width, height } = nativeImage.createFromBuffer(png).getSize();
    const displays = screen.getAllDisplays().map((d) => ({ id: String(d.id), bounds: d.bounds, scaleFactor: d.scaleFactor }));
    const { maps } = mapDisplaysToDesktopImage(displays, width, height);
    return {
      frames: [frame ?? { png, widthPx: width, heightPx: height }],
      displays: maps,
      frameIndex: Object.fromEntries(maps.map((m) => [m.id, 0])),
      source: 'portal',
      capturedAt: new Date().toISOString(),
    };
  }

  captureDisplay(): Promise<CaptureResult> {
    return this.captureDesktop();
  }
}
