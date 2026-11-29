/**
 * Render a project (capture + annotations, cropped) to PNG without the
 * editor: library Copy / Export and dragging a tray thumbnail onto the canvas.
 */
import { createRoot } from 'react-dom/client';
import type Konva from 'konva';
import { Image as KImage, Layer, Stage } from 'react-konva';
import type { EditorInit } from '../../shared/ipc';
import { dataUrlToBytes, loadImage, pngUrl } from '../shared/api';
import { AnnotationNode } from './shapes';

const noop = () => {};
const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

export async function flattenProject(init: EditorInit): Promise<Uint8Array> {
  const bgUrl = pngUrl(init.original);
  const urls: string[] = [bgUrl];
  try {
    const bg = await loadImage(bgUrl);
    const assetImages: Record<string, HTMLImageElement> = {};
    for (const [id, png] of Object.entries(init.assets ?? {})) {
      const u = pngUrl(png);
      urls.push(u);
      assetImages[id] = await loadImage(u);
    }
    const W = bg.naturalWidth;
    const H = bg.naturalHeight;
    const crop = init.doc.crop ?? { x: 0, y: 0, width: W, height: H };
    if (!init.doc.annotations.length && !init.doc.crop) return init.original;

    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:-100000px;top:0;pointer-events:none;';
    document.body.append(host);
    const root = createRoot(host);
    let stage: Konva.Stage | null = null;
    try {
      root.render(
        <Stage ref={(s) => void (stage = s)} width={W} height={H}>
          <Layer listening={false}>
            <KImage image={bg} x={0} y={0} width={W} height={H} />
            {init.doc.annotations.map((a) => (
              <AnnotationNode key={a.id} a={a} bg={bg} interactive={false} register={noop} onSelect={noop} onDragEnd={noop} assetImages={assetImages} />
            ))}
          </Layer>
        </Stage>,
      );
      // Mount, then let effects (blur caching, image loads) settle.
      for (let i = 0; i < 4 && !stage; i++) await frame();
      await frame();
      await frame();
      const s = stage as Konva.Stage | null;
      if (!s) throw new Error('Could not render the capture');
      s.draw();
      const url = s.toDataURL({ x: crop.x, y: crop.y, width: crop.width, height: crop.height, pixelRatio: 1, mimeType: 'image/png' });
      return await dataUrlToBytes(url);
    } finally {
      root.unmount();
      host.remove();
    }
  } finally {
    urls.forEach((u) => URL.revokeObjectURL(u));
  }
}
