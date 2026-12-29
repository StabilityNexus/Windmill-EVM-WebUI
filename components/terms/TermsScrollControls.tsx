'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';

const DESKTOP_QUERY = '(min-width: 1024px)';
const buttonClass =
  'flex h-9 w-9 items-center justify-center rounded-full border border-neutral-300 bg-background text-neutral-700 shadow-sm transition-colors hover:bg-neutral-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 dark:border-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-800';

function scrollLimit() {
  return Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
}

function jumpTo(top: number, smooth = true) {
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  window.scrollTo({ top, behavior: smooth && !reducedMotion ? 'smooth' : 'instant' });
}

export default function TermsScrollControls() {
  const [position, setPosition] = useState({ progress: 0, thumb: 100, up: false, down: false });
  const trackRef = useRef<HTMLDivElement>(null);
  const dragOffset = useRef<number | null>(null);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const limit = scrollLimit();
      const top = Math.max(0, Math.min(window.scrollY, limit));
      setPosition({
        progress: limit ? top / limit : 0,
        thumb: Math.min(100, Math.max(8, window.innerHeight / document.documentElement.scrollHeight * 100)),
        up: top > 2,
        down: top < limit - 2,
      });
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(document.body);
    schedule();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      observer.disconnect();
      window.cancelAnimationFrame(frame);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, []);

  useEffect(() => {
    const desktop = window.matchMedia(DESKTOP_QUERY);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let start: { x: number; y: number; time: number } | null = null;
    let scrolling = false;
    let lastY = 0;
    const reset = () => { start = null; scrolling = false; };
    const onStart = (event: TouchEvent) => {
      reset();
      if (desktop.matches || reduced.matches || event.touches.length !== 1 ||
          !(event.target instanceof Element) || !event.target.closest('#terms-reader') ||
          event.target.closest('button, input, [role="dialog"]')) return;
      const touch = event.touches[0];
      start = { x: touch.clientX, y: touch.clientY, time: performance.now() };
      lastY = touch.clientY;
      // Stop an in-progress animated jump when a new gesture starts.
      jumpTo(window.scrollY, false);
    };
    const onMove = (event: TouchEvent) => {
      if (!start || event.touches.length !== 1) { reset(); return; }
      const touch = event.touches[0];
      const dy = start.y - touch.clientY;
      const dx = start.x - touch.clientX;
      if (!scrolling && Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(dx)) scrolling = true;
      if (scrolling && event.cancelable) {
        event.preventDefault();
        window.scrollBy({ top: lastY - touch.clientY, behavior: 'instant' });
      }
      lastY = touch.clientY;
    };
    const onEnd = () => {
      if (start && scrolling) {
        const delta = start.y - lastY;
        const speed = Math.abs(delta) / Math.max(performance.now() - start.time, 1);
        if (Math.abs(delta) > 60 && speed > 1.2) {
          const pages = Math.min(4, Math.max(1.5, speed * 1.4));
          jumpTo(window.scrollY + Math.sign(delta) * window.innerHeight * pages);
        }
      }
      reset();
    };

    window.addEventListener('touchstart', onStart, { passive: true });
    window.addEventListener('touchmove', onMove, { passive: false });
    window.addEventListener('touchend', onEnd, { passive: true });
    window.addEventListener('touchcancel', reset, { passive: true });
    return () => {
      window.removeEventListener('touchstart', onStart);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onEnd);
      window.removeEventListener('touchcancel', reset);
    };
  }, []);

  const moveTrack = (clientY: number, offset: number) => {
    const track = trackRef.current;
    if (!track) return;
    const rect = track.getBoundingClientRect();
    const thumbHeight = rect.height * position.thumb / 100;
    const travel = rect.height - thumbHeight;
    if (travel > 0) jumpTo(Math.max(0, Math.min(1, (clientY - rect.top - offset) / travel)) * scrollLimit(), false);
  };

  const arrows = (
    <div className="flex flex-col gap-2">
      {position.up && (
        <button type="button" aria-label="Scroll to top" className={buttonClass} onClick={() => jumpTo(0)}>
          <ArrowUp className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
      {position.down && (
        <button type="button" aria-label="Scroll to bottom" className={buttonClass} onClick={() => jumpTo(scrollLimit())}>
          <ArrowDown className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
    </div>
  );

  return (
    <>
      <div className="fixed bottom-4 right-4 z-40 sm:bottom-6 sm:right-6 lg:hidden">{arrows}</div>
      <div className="absolute inset-y-0 left-[calc(100%+1rem)] hidden w-9 lg:block">
        <div className="sticky top-28 flex h-[calc(100dvh-9rem)] flex-col items-center gap-3">
          {position.thumb < 100 && (
            <div
              ref={trackRef}
              role="scrollbar"
              tabIndex={0}
              aria-label="Terms page scroll"
              aria-controls="terms-document"
              aria-orientation="vertical"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(position.progress * 100)}
              className="relative w-8 flex-1 touch-none rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 before:absolute before:inset-y-0 before:inset-x-3 before:rounded-full before:bg-neutral-200 dark:before:bg-neutral-800"
              onPointerDown={(event) => {
                const rect = event.currentTarget.getBoundingClientRect();
                const thumbHeight = rect.height * position.thumb / 100;
                const thumbTop = rect.top + (rect.height - thumbHeight) * position.progress;
                dragOffset.current = event.clientY >= thumbTop && event.clientY <= thumbTop + thumbHeight
                  ? event.clientY - thumbTop : thumbHeight / 2;
                event.currentTarget.setPointerCapture(event.pointerId);
                moveTrack(event.clientY, dragOffset.current);
              }}
              onPointerMove={(event) => {
                if (dragOffset.current !== null) moveTrack(event.clientY, dragOffset.current);
              }}
              onPointerUp={() => { dragOffset.current = null; }}
              onPointerCancel={() => { dragOffset.current = null; }}
              onLostPointerCapture={() => { dragOffset.current = null; }}
              onKeyDown={(event) => {
                const targets: Record<string, number> = {
                  ArrowUp: window.scrollY - 80, ArrowDown: window.scrollY + 80,
                  PageUp: window.scrollY - window.innerHeight, PageDown: window.scrollY + window.innerHeight,
                  Home: 0, End: scrollLimit(),
                };
                if (event.key in targets) { event.preventDefault(); jumpTo(targets[event.key], false); }
              }}
            >
              <div
                className="absolute inset-x-3 rounded-full bg-cyan-700/65 hover:bg-cyan-700 dark:bg-cyan-500/65 dark:hover:bg-cyan-400"
                style={{ height: `${position.thumb}%`, top: `${position.progress * (100 - position.thumb)}%` }}
              />
            </div>
          )}
          {arrows}
        </div>
      </div>
    </>
  );
}
