/**
 * Counts outbound network requests from every window, so Settings can show
 * the no-network promise as a fact. Magpie makes none; the dev server and our
 * own schemes don't count.
 */
import { session } from 'electron';

let count = 0;

export function watchNetwork(): void {
  const dev = process.env['ELECTRON_RENDERER_URL'];
  const devOrigin = dev ? new URL(dev).origin : null;
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (details, cb) => {
    let origin = '';
    try {
      origin = new URL(details.url).origin.replace(/^ws/, 'http');
    } catch {
      /* unparsable: count it */
    }
    if (!devOrigin || origin !== devOrigin) {
      count++;
      console.warn('[network] request:', details.url);
    }
    cb({});
  });
}

export function networkRequests(): number {
  return count;
}
