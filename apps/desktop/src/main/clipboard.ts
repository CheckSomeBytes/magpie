import { clipboard, ClipboardItem } from 'electron';

/**
 * Put a PNG on the system clipboard. Electron 45 replaced writeImage() with the
 * async W3C-style write([ClipboardItem]).
 *
 * On Wayland the clipboard contents vanish when the source app exits (A7), so
 * Magpie stays resident in the tray; never copy-then-quit.
 */
export async function copyPng(png: Uint8Array, text?: string): Promise<void> {
  const blob = new Blob([new Uint8Array(png)], { type: 'image/png' });
  // With text, one clipboard entry carries both: image apps paste the picture, text fields the text.
  const item: Record<string, Blob> = { 'image/png': blob };
  if (text) item['text/plain'] = new Blob([text], { type: 'text/plain' });
  await clipboard.write([new ClipboardItem(item)]);
}
