import { useEffect, useRef, type RefObject } from 'react';

const NEAR_BOTTOM_PX = 96;

/**
 * Keep a scrollable transcript pinned to the bottom as messages append,
 * unless the user has scrolled up to read history.
 */
export function useStickToBottom(
  ref: RefObject<HTMLElement | null>,
  /** Bump when content that should stick-scroll changes (lengths, streaming text). */
  contentKey: string | number,
): { onScroll: () => void } {
  const stick = useRef(true);

  useEffect(() => {
    const el = ref.current;
    if (!el || !stick.current) return;
    el.scrollTop = el.scrollHeight;
  }, [ref, contentKey]);

  return {
    onScroll: () => {
      const el = ref.current;
      if (!el) return;
      const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
      stick.current = dist <= NEAR_BOTTOM_PX;
    },
  };
}
