import { useEffect, useRef, type MouseEvent, type RefObject } from 'react';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
  '[contenteditable="true"]',
].join(', ');

const activeDialogStack: HTMLElement[] = [];

function isElementVisible(el: HTMLElement): boolean {
  if (el.hasAttribute('disabled')) return false;
  if (el.getAttribute('aria-hidden') === 'true') return false;
  if (el.closest('[hidden], [aria-hidden="true"]') !== null) return false;
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
  }
  if (
    typeof el.getClientRects === 'function' &&
    typeof document !== 'undefined' &&
    Boolean(document.body?.contains(el)) &&
    el.getClientRects().length === 0
  ) {
    return false;
  }
  return true;
}

export function isTopmostDialog(el: HTMLElement | null): boolean {
  if (!el || activeDialogStack.length === 0) return false;
  return activeDialogStack[activeDialogStack.length - 1] === el;
}

export function hasActiveDialog(): boolean {
  return activeDialogStack.length > 0;
}

export function useBackdropClose(
  onClose?: () => void,
  disabled = false,
): {
  onMouseDown: (e: MouseEvent<HTMLElement>) => void;
  onClick: (e: MouseEvent<HTMLElement>) => void;
} {
  const startedOnBackdropRef = useRef(false);
  return {
    onMouseDown: (e) => {
      startedOnBackdropRef.current = e.target === e.currentTarget;
    },
    onClick: (e) => {
      e.stopPropagation();
      const started = startedOnBackdropRef.current;
      startedOnBackdropRef.current = false;
      if (!disabled && started && e.target === e.currentTarget) {
        onClose?.();
      }
    },
  };
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const nodes = Array.from(
    container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
  );
  return nodes.filter((el) => isElementVisible(el));
}

export function computeNextTrapTarget(
  focusables: HTMLElement[],
  activeElement: Element | null,
  shiftKey: boolean,
  fallback: HTMLElement,
): HTMLElement | null {
  if (focusables.length === 0) {
    return fallback;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const idx =
    activeElement !== null
      ? focusables.indexOf(activeElement as HTMLElement)
      : -1;

  if (idx === -1) {
    return shiftKey ? last : first;
  }
  if (shiftKey && idx === 0) {
    return last;
  }
  if (!shiftKey && idx === focusables.length - 1) {
    return first;
  }
  return null;
}

/**
 * Manages initial keyboard focus, circular Tab/Shift+Tab trapping within the topmost
 * open dialog, and focus restoration to the triggering element on unmount/close.
 */
export function useDialogFocus(
  containerRef: RefObject<HTMLElement | null>,
  active = true,
  options?: { onEscape?: () => void },
): void {
  const onEscapeRef = useRef(options?.onEscape);
  onEscapeRef.current = options?.onEscape;

  useEffect(() => {
    if (!active) return;
    const container = containerRef.current;
    if (!container) return;

    const previouslyFocused =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    if (container.getAttribute('tabindex') === null) {
      container.tabIndex = -1;
    }

    activeDialogStack.push(container);

    if (!container.contains(document.activeElement)) {
      const explicitTarget = container.querySelector<HTMLElement>(
        '[data-autofocus]:not([disabled])',
      );
      const focusables = getFocusableElements(container);
      const initialTarget =
        explicitTarget && isElementVisible(explicitTarget)
          ? explicitTarget
          : focusables[0] ?? container;
      initialTarget.focus({ preventScroll: true });
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (activeDialogStack[activeDialogStack.length - 1] !== container) return;
      if (e.key === 'Escape' && onEscapeRef.current) {
        const target = e.target as HTMLElement | null;
        if (
          target?.tagName === 'SELECT' ||
          (target instanceof HTMLInputElement && target.hasAttribute('list'))
        ) {
          return;
        }
        e.stopPropagation();
        onEscapeRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const focusables = getFocusableElements(container);
      const next = computeNextTrapTarget(
        focusables,
        document.activeElement,
        e.shiftKey,
        container,
      );
      if (next) {
        e.preventDefault();
        next.focus({ preventScroll: true });
      }
    };

    const handleFocusIn = (e: FocusEvent) => {
      if (activeDialogStack[activeDialogStack.length - 1] !== container) return;
      if (e.target instanceof Node && !container.contains(e.target)) {
        const focusables = getFocusableElements(container);
        const target = focusables[0] ?? container;
        target.focus({ preventScroll: true });
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('focusin', handleFocusIn);

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('focusin', handleFocusIn);

      const stackIdx = activeDialogStack.lastIndexOf(container);
      const wasTopmost =
        stackIdx !== -1 && stackIdx === activeDialogStack.length - 1;
      if (stackIdx !== -1) {
        activeDialogStack.splice(stackIdx, 1);
      }

      if (!wasTopmost) return;

      const nextTop = activeDialogStack[activeDialogStack.length - 1];
      if (
        previouslyFocused &&
        previouslyFocused.isConnected &&
        isElementVisible(previouslyFocused) &&
        (!nextTop || nextTop.contains(previouslyFocused))
      ) {
        previouslyFocused.focus({ preventScroll: true });
      }
      if (
        nextTop &&
        nextTop.isConnected &&
        !nextTop.contains(document.activeElement)
      ) {
        const nextFocusables = getFocusableElements(nextTop);
        const fallback = nextFocusables[0] ?? nextTop;
        fallback.focus({ preventScroll: true });
      }
    };
  }, [containerRef, active]);
}
