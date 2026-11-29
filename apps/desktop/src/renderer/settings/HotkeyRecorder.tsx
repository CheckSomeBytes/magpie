import { useEffect, useRef, type KeyboardEvent } from 'react';
import { acceleratorFromEvent, acceleratorLabel } from '../../shared/accelerator';
import { api } from '../shared/api';
import { Badge, Keycaps } from '../shared/ui';

/**
 * The keycaps of a binding, as a button. Clicking it records a new binding:
 * global hotkeys are suspended meanwhile, Esc cancels, Backspace/Delete clears.
 * Recording state lives in the parent so a Fix button can start it too.
 */
export function HotkeyRecorder({
  value,
  label,
  recording,
  onRecordingChange,
  onCommit,
}: {
  value: string;
  /** What the binding is for ("Region"), for the aria label. */
  label: string;
  recording: boolean;
  onRecordingChange: (recording: boolean) => void;
  onCommit: (accelerator: string) => void;
}) {
  const btn = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!recording) return;
    api.suspendHotkeys(true);
    btn.current?.focus();
    return () => api.suspendHotkeys(false);
  }, [recording]);

  const finish = (acc: string | null) => {
    if (acc !== null) onCommit(acc);
    onRecordingChange(false);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (!recording) return;
    const mods = e.ctrlKey || e.altKey || e.shiftKey || e.metaKey;
    // Plain Tab leaves the field instead of becoming a binding.
    if (e.key === 'Tab' && !mods) {
      onRecordingChange(false);
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') return finish(null);
    if ((e.key === 'Backspace' || e.key === 'Delete') && !mods) return finish('');
    const acc = acceleratorFromEvent(e.nativeEvent);
    if (acc) finish(acc);
  };

  // Windows only delivers keyup for PrintScreen.
  const onKeyUp = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (!recording || e.code !== 'PrintScreen') return;
    e.preventDefault();
    e.stopPropagation();
    const acc = acceleratorFromEvent(e.nativeEvent);
    if (acc) finish(acc);
  };

  const current = value ? acceleratorLabel(value) : 'not set';
  return (
    <button
      ref={btn}
      type="button"
      className={`hk-keys ghost${recording ? ' recording' : ''}`}
      aria-label={recording ? `Recording ${label} hotkey. Press keys, Esc cancels, Backspace clears` : `${label} hotkey: ${current}. Change`}
      title={recording ? undefined : 'Click to change'}
      onClick={() => onRecordingChange(!recording)}
      onBlur={() => recording && onRecordingChange(false)}
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
    >
      {recording ? (
        <Badge tone="mustard" glyph="rec">
          Press keys
        </Badge>
      ) : value ? (
        <Keycaps accelerator={value} />
      ) : (
        <span className="hk-none">Not set</span>
      )}
    </button>
  );
}

/** Shown beside a recorder while it is listening. */
export function RecordingHint() {
  return (
    <span className="hk-hint">
      <Keycaps keys={['Esc']} /> cancels · <Keycaps keys={['Bksp']} /> clears
    </span>
  );
}
