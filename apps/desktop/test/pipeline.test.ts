import { describe, expect, it } from 'vitest';
import { parseCli } from '../src/shared/cli';
import { DEFAULT_SETTINGS } from '../src/shared/constants';
import { assignHotkey } from '../src/shared/hotkeys';
import {
  DEFAULT_PATTERN,
  DEFAULT_PIPELINE_ID,
  addBorder,
  defaultPipeline,
  describePipeline,
  expandPattern,
  findPipeline,
  fitSize,
  normalizePipeline,
  normalizePipelines,
  parseColor,
  pipelineFromPreset,
  safeFileName,
} from '../src/shared/pipeline';

describe('normalizePipeline', () => {
  it('fills defaults and clamps numbers', () => {
    const p = normalizePipeline({ id: 'a', name: '  ', mode: 'nope', delaySec: 99, process: [{ type: 'resize', maxWidth: -5, maxHeight: 1e9 }, { type: 'border', width: 9999, color: 'red' }] });
    expect(p).toMatchObject({ id: 'a', name: 'Pipeline', mode: 'region', delaySec: 30, reuseRegion: false, tags: [], outputs: [], hotkey: '' });
    expect(p!.process).toEqual([
      { type: 'resize', maxWidth: 0, maxHeight: 32000 },
      { type: 'border', width: 200, color: '#000000' },
    ]);
  });

  it('drops unknown steps and repeated simple outputs, keeps several saves', () => {
    const p = normalizePipeline({
      id: 'a',
      process: [{ type: 'sharpen' }, null],
      outputs: [{ type: 'copyImage' }, { type: 'copyImage' }, { type: 'upload' }, { type: 'save', folder: ' /x ', format: 'gif' }, { type: 'save', format: 'jpg', quality: 500, pattern: '' }],
    });
    expect(p!.process).toEqual([]);
    expect(p!.outputs).toEqual([
      { type: 'copyImage' },
      { type: 'save', folder: '/x', format: 'png', quality: 90, pattern: DEFAULT_PATTERN },
      { type: 'save', folder: '', format: 'jpg', quality: 100, pattern: DEFAULT_PATTERN },
    ]);
  });

  it('rejects junk, missing ids and the reserved default id', () => {
    expect(normalizePipeline(null)).toBeNull();
    expect(normalizePipeline('x')).toBeNull();
    expect(normalizePipeline({ name: 'no id' })).toBeNull();
    expect(normalizePipeline({ id: DEFAULT_PIPELINE_ID })).toBeNull();
    expect(normalizePipelines([{ id: 'a' }, { id: 'a' }, 7, { id: 'b' }]).map((p) => p.id)).toEqual(['a', 'b']);
    expect(normalizePipelines('nope')).toEqual([]);
  });
});

describe('presets and the default pipeline', () => {
  it('an old preset becomes a pipeline that does the same thing', () => {
    const p = pipelineFromPreset({ id: 'p1', name: 'Quiet', mode: 'full', delaySec: 3, copyToClipboard: true, openEditor: false, tags: ['auto'], hotkey: 'Alt+Q' });
    expect(p).toMatchObject({ id: 'p1', name: 'Quiet', mode: 'full', delaySec: 3, tags: ['auto'], hotkey: 'Alt+Q', process: [], outputs: [{ type: 'copyImage' }] });
    expect(pipelineFromPreset({ id: 'p2', name: 'Ed', mode: 'region', delaySec: 0, copyToClipboard: false, openEditor: true, tags: [], hotkey: '' })!.outputs).toEqual([{ type: 'openEditor' }]);
  });

  it('the default follows the After capture settings', () => {
    expect(defaultPipeline({ copyOnCapture: true, openEditorAfterCapture: true }).outputs).toEqual([{ type: 'copyImage' }, { type: 'openEditor' }]);
    expect(defaultPipeline({ copyOnCapture: false, openEditorAfterCapture: false }, 'full')).toMatchObject({ id: DEFAULT_PIPELINE_ID, mode: 'full', outputs: [] });
  });

  it('finds by id, then by name ignoring case', () => {
    const list = normalizePipelines([{ id: 'a', name: 'Docs' }, { id: 'docs', name: 'Other' }]);
    expect(findPipeline(list, 'docs')!.name).toBe('Other');
    expect(findPipeline(list, ' DOCS ')!.id).toBe('a');
    expect(findPipeline(list, 'missing')).toBeUndefined();
  });
});

describe('fitSize', () => {
  it('scales down to fit and keeps the aspect ratio', () => {
    expect(fitSize(3840, 2160, 1920, 0)).toEqual({ width: 1920, height: 1080 });
    expect(fitSize(3840, 2160, 0, 540)).toEqual({ width: 960, height: 540 });
    expect(fitSize(3840, 2160, 1000, 1000)).toEqual({ width: 1000, height: 563 });
  });
  it('never scales up and never reaches zero', () => {
    expect(fitSize(800, 600, 1920, 1080)).toEqual({ width: 800, height: 600 });
    expect(fitSize(800, 600, 0, 0)).toEqual({ width: 800, height: 600 });
    expect(fitSize(10000, 2, 100, 0)).toEqual({ width: 100, height: 1 });
  });
});

describe('addBorder', () => {
  it('frames the image and leaves its pixels alone', () => {
    const src = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]); // 2×1
    const out = addBorder(src, 2, 1, 1, [9, 8, 7, 255]);
    expect([out.width, out.height]).toEqual([4, 3]);
    const px = (x: number, y: number) => [...out.data.subarray((y * 4 + x) * 4, (y * 4 + x) * 4 + 4)];
    expect(px(0, 0)).toEqual([9, 8, 7, 255]);
    expect(px(3, 2)).toEqual([9, 8, 7, 255]);
    expect(px(0, 1)).toEqual([9, 8, 7, 255]);
    expect(px(1, 1)).toEqual([1, 2, 3, 4]);
    expect(px(2, 1)).toEqual([5, 6, 7, 8]);
  });
  it('a zero border returns the input', () => {
    const src = new Uint8Array(4);
    expect(addBorder(src, 1, 1, 0, [0, 0, 0, 255]).data).toBe(src);
  });
});

describe('file names', () => {
  const at = new Date(2026, 10, 29, 16, 4, 5);
  const ctx = { at, pipeline: 'Docs', mode: 'region', width: 800, height: 600, app: 'Firefox: Inbox' };
  it('expands tokens', () => {
    expect(expandPattern(DEFAULT_PATTERN, ctx)).toBe('Magpie 2026-11-29 16.04.05');
    expect(expandPattern('{pipeline}-{mode}-{w}x{h}', ctx)).toBe('Docs-region-800x600');
    expect(expandPattern('{app} {unknown}', ctx)).toBe('Firefox Inbox {unknown}');
    expect(expandPattern('   ', ctx)).toBe('Magpie 2026-11-29 16.04.05');
  });
  it('never yields a path or an illegal name', () => {
    expect(expandPattern('../../etc/{mode}', ctx)).toBe('.. .. etc region');
    expect(safeFileName('a<b>c:d"e/f\\g|h?i*j')).toBe('a b c d e f g h i j');
    expect(safeFileName('trailing. . ')).toBe('trailing');
    expect(safeFileName('///')).toBe('capture');
  });
});

describe('misc', () => {
  it('parses colours', () => {
    expect(parseColor('#ff8000')).toEqual([255, 128, 0]);
    expect(parseColor('f80')).toEqual([255, 136, 0]);
    expect(parseColor('tomato')).toEqual([0, 0, 0]);
  });
  it('describes a pipeline in a few words', () => {
    const p = normalizePipeline({
      id: 'a',
      process: [{ type: 'resize', maxWidth: 800 }],
      outputs: [{ type: 'save', folder: '/home/me/Shots/', format: 'jpg' }, { type: 'save' }, { type: 'copyPath' }, { type: 'openEditor' }],
    })!;
    expect(describePipeline(p)).toBe('Resize · JPEG to Shots · PNG to Exports · Copy path · Editor');
    expect(describePipeline(normalizePipeline({ id: 'b' })!)).toBe('Library only');
  });
  it('the CLI takes --pipeline, the older --preset, and --repeat', () => {
    expect(parseCli(['magpie', '--pipeline=Docs']).pipeline).toBe('Docs');
    expect(parseCli(['magpie', '--preset=Quiet']).pipeline).toBe('Quiet');
    expect(parseCli(['magpie', '--repeat']).repeat).toBe(true);
    expect(parseCli(['magpie']).repeat).toBe(false);
  });
});

describe('assignHotkey', () => {
  const base = { ...DEFAULT_SETTINGS, pipelines: [normalizePipeline({ id: 'a', name: 'Docs', hotkey: 'Control+Alt+D' })!] };

  it('sets a free key without touching the others', () => {
    const r = assignHotkey(base, 'repeat', 'Control+Shift+F9');
    expect(r.movedFrom).toBeUndefined();
    expect(r.patch.repeatHotkey).toBe('Control+Shift+F9');
    expect(r.patch.hotkeys).toEqual(base.hotkeys);
    expect(r.patch.pipelines![0]!.hotkey).toBe('Control+Alt+D');
  });

  it('moves a key from the action that held it', () => {
    const fromMode = assignHotkey(base, 'pipeline:a', 'printscreen');
    expect(fromMode.movedFrom).toBe('Region');
    expect(fromMode.patch.hotkeys!.region).toBe('');
    expect(fromMode.patch.pipelines![0]!.hotkey).toBe('printscreen');

    const fromPipeline = assignHotkey(base, 'repeat', 'Control+Alt+D');
    expect(fromPipeline.movedFrom).toBe('Docs');
    expect(fromPipeline.patch.pipelines![0]!.hotkey).toBe('');

    const fromRepeat = assignHotkey(base, 'video', 'Control+Alt+R');
    expect(fromRepeat.movedFrom).toBe('Repeat last capture');
    expect(fromRepeat.patch.repeatHotkey).toBe('');
    expect(fromRepeat.patch.hotkeys!.video).toBe('Control+Alt+R');
  });

  it('clears a key, and re-setting the same key is not a move', () => {
    expect(assignHotkey(base, 'region', '').patch.hotkeys!.region).toBe('');
    expect(assignHotkey(base, 'region', '').movedFrom).toBeUndefined();
    expect(assignHotkey(base, 'region', 'PrintScreen').movedFrom).toBeUndefined();
  });
});
