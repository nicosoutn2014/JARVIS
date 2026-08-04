import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

/**
 * Ambient spin speed for the 2D graph (CSS rotate on the canvas).
 * Kept modest so labels stay readable while the brain feels alive.
 */
const ROTATE_SPEED = 0.5;
/** A beat after the pointer leaves, so brushing past does not restart it instantly. */
const RESUME_DELAY_MS = 900;

/**
 * The whole decision, in one place: rotate only when nobody is touching the
 * graph and the user has not asked for reduced motion. Kept pure so it can be
 * tested without a DOM.
 */
export function shouldRotate(input: {
  hovering: boolean;
  gesturing: boolean;
  reducedMotion: boolean;
  /** e.g. brain retrieve focus — keep upright for readable labels. */
  forcePause?: boolean;
}): boolean {
  return (
    !input.forcePause && !input.reducedMotion && !input.hovering && !input.gesturing
  );
}

export interface IdleRotation {
  /** Whether the 2D graph should keep spinning. */
  autoRotate: boolean;
  autoRotateSpeed: number;
  /** Spread onto the element wrapping the canvas. */
  containerHandlers: {
    onPointerEnter: () => void;
    onPointerLeave: () => void;
    onWheel: () => void;
  };
  /** Wire to drag / pan start & end. */
  onControlsStart: () => void;
  onControlsEnd: () => void;
}

/**
 * The graph drifts on its own while nobody is touching it, and holds still the
 * moment the cursor is on it.
 *
 * Pausing on pointer-enter rather than only on drag is deliberate: a user whose
 * cursor is over the graph is usually about to grab or click a node, and aiming
 * at a moving target is unpleasant.
 *
 * A drag can continue outside the canvas bounds, so an active gesture pins the
 * pause independently of hover, and rotation only resumes once both have
 * finished.
 *
 * Honours `prefers-reduced-motion`: continuous ambient motion is exactly what
 * that setting is asking us not to do, so it never rotates at all.
 */
export function useIdleRotation(reducedMotion: boolean, forcePause = false): IdleRotation {
  const [rotating, setRotating] = useState(!reducedMotion && !forcePause);
  const hoveringRef = useRef(false);
  const gestureRef = useRef(false);
  const forcePauseRef = useRef(forcePause);
  forcePauseRef.current = forcePause;
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const pause = useCallback(() => {
    clearTimer();
    setRotating(false);
  }, [clearTimer]);

  const scheduleResume = useCallback(() => {
    clearTimer();
    if (reducedMotion || forcePauseRef.current) return;
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      // Re-check: the pointer may have come back while we were waiting.
      if (
        shouldRotate({
          hovering: hoveringRef.current,
          gesturing: gestureRef.current,
          reducedMotion,
          forcePause: forcePauseRef.current,
        })
      ) {
        setRotating(true);
      }
    }, RESUME_DELAY_MS);
  }, [clearTimer, reducedMotion]);

  const settle = useCallback(() => {
    if (hoveringRef.current || gestureRef.current || forcePauseRef.current) pause();
    else scheduleResume();
  }, [pause, scheduleResume]);

  useEffect(() => {
    if (reducedMotion || forcePause) {
      clearTimer();
      setRotating(false);
      return;
    }
    settle();
  }, [reducedMotion, forcePause, clearTimer, settle]);

  useEffect(() => clearTimer, [clearTimer]);

  return useMemo(
    () => ({
      autoRotate: rotating && !reducedMotion && !forcePause,
      autoRotateSpeed: ROTATE_SPEED,
      containerHandlers: {
        onPointerEnter: () => {
          hoveringRef.current = true;
          pause();
        },
        onPointerLeave: () => {
          hoveringRef.current = false;
          settle();
        },
        // Wheel zoom does not always produce a start/end pair, so treat it as a
        // touch that restarts the idle countdown.
        onWheel: () => {
          pause();
          settle();
        },
      },
      onControlsStart: () => {
        gestureRef.current = true;
        pause();
      },
      onControlsEnd: () => {
        gestureRef.current = false;
        settle();
      },
    }),
    [rotating, reducedMotion, forcePause, pause, settle],
  );
}
