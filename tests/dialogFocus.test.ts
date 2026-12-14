import { describe, expect, test } from 'bun:test';
import {
  computeNextTrapTarget,
  hasActiveDialog,
  isTopmostDialog,
} from '../src/hooks/useDialogFocus';

describe('dialog keyboard focus trap logic', () => {
  const first = { id: 'first' } as unknown as HTMLElement;
  const middle = { id: 'middle' } as unknown as HTMLElement;
  const last = { id: 'last' } as unknown as HTMLElement;
  const container = { id: 'container' } as unknown as HTMLElement;
  const outside = { id: 'outside' } as unknown as HTMLElement;

  test('wraps forward Tab from last to first and backward Shift+Tab from first to last', () => {
    const list = [first, middle, last];
    expect(computeNextTrapTarget(list, last, false, container)).toBe(first);
    expect(computeNextTrapTarget(list, first, true, container)).toBe(last);
  });

  test('allows native Tab traversal for intermediate controls', () => {
    const list = [first, middle, last];
    expect(computeNextTrapTarget(list, first, false, container)).toBeNull();
    expect(computeNextTrapTarget(list, middle, false, container)).toBeNull();
    expect(computeNextTrapTarget(list, middle, true, container)).toBeNull();
    expect(computeNextTrapTarget(list, last, true, container)).toBeNull();
  });

  test('recovers focus back inside dialog when activeElement is outside or on fallback container', () => {
    const list = [first, middle, last];
    expect(computeNextTrapTarget(list, outside, false, container)).toBe(first);
    expect(computeNextTrapTarget(list, outside, true, container)).toBe(last);
    expect(computeNextTrapTarget(list, container, false, container)).toBe(
      first,
    );
  });

  test('traps focus on dialog container when no focusable children exist', () => {
    expect(computeNextTrapTarget([], container, false, container)).toBe(
      container,
    );
    expect(computeNextTrapTarget([], container, true, container)).toBe(
      container,
    );
  });

  test('isTopmostDialog and hasActiveDialog safely handle null and empty stacks', () => {
    expect(isTopmostDialog(null)).toBe(false);
    expect(isTopmostDialog(container)).toBe(false);
    expect(hasActiveDialog()).toBe(false);
  });
});
