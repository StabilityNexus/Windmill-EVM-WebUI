'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';

const DESKTOP_QUERY = '(min-width: 1024px)';
const buttonClass =
  'flex h-9 w-9 items-center justify-center rounded-full border border-neutral-300 bg-background text-neutral-700 shadow-sm transition-colors hover:bg-neutral-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 dark:border-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-800';

type TermsScrollControlsProps = {
  scrollAreaRef: RefObject<HTMLDivElement | null>;
};

// Use separate thresholds for showing and hiding controls near either end.
function showScrollButton(distance: number, wasVisible: boolean) {
  return distance > (wasVisible ? 2 : 24);
}

function getScrollArea(ref: RefObject<HTMLDivElement | null>) {
  return window.matchMedia(DESKTOP_QUERY).matches ? ref.current : null;
}

// Leave room for the fixed navbar when aligning the start of the document.
const READER_TOP_OFFSET = 112;

function getMetrics(ref: RefObject<HTMLDivElement | null>) {
  const area = getScrollArea(ref);
  if (area) {
    const height = area.clientHeight;
    const total = area.scrollHeight;
    return { height, total, top: area.scrollTop, limit: Math.max(0, total - height), start: 0 };
  }

  const rect = ref.current?.getBoundingClientRect();
  const start = Math.max(0, (rect?.top ?? 0) + window.scrollY - READER_TOP_OFFSET);
  const end = Math.max(start, (rect?.bottom ?? 0) + window.scrollY - window.innerHeight);
  const limit = end - start;
  const height = Math.max(1, window.innerHeight - READER_TOP_OFFSET);
  return { height, total: height + limit, top: window.scrollY - start, limit, start };
}

function jumpTo(ref: RefObject<HTMLDivElement | null>, top: number, smooth = true) {
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const options: ScrollToOptions = { top, behavior: smooth && !reducedMotion ? 'smooth' : 'instant' };
  const area = getScrollArea(ref);
  if (area) area.scrollTo(options);
  else window.scrollTo({ ...options, top: getMetrics(ref).start + top });
}

export default function TermsScrollControls({ scrollAreaRef }: TermsScrollControlsProps) {
  const [position, setPosition] = useState({ progress: 0, thumb: 100, up: false, down: false });
  const trackRef = useRef<HTMLDivElement>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const dragOffset = useRef<number | null>(null);

  useEffect(() => {
    const desktop = window.matchMedia(DESKTOP_QUERY);
    const area = scrollAreaRef.current;
    let frame = 0;
    const update = () => {
      frame = 0;
      const { height, total, top, limit } = getMetrics(scrollAreaRef);
      const clampedTop = Math.max(0, Math.min(top, limit));
      setPosition((previous) => ({
        progress: limit ? clampedTop / limit : 0,
        thumb: total ? Math.min(100, Math.max(8, height / total * 100)) : 100,
        up: showScrollButton(clampedTop, previous.up),
        down: showScrollButton(limit - clampedTop, previous.down),
      }));
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(document.body);
    if (area) {
      observer.observe(area);
      if (area.firstElementChild) observer.observe(area.firstElementChild);
    }
    schedule();
    window.addEventListener('scroll', schedule, { passive: true });
    area?.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    desktop.addEventListener('change', schedule);
    return () => {
      observer.disconnect();
      window.cancelAnimationFrame(frame);
      window.removeEventListener('scroll', schedule);
      area?.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      desktop.removeEventListener('change', schedule);
    };
  }, [scrollAreaRef]);

  useEffect(() => {
    const rail = railRef.current;
    if (!rail) return;
    const onWheel = (event: WheelEvent) => {
      const area = getScrollArea(scrollAreaRef);
      if (!area || event.ctrlKey) return;
      event.preventDefault();
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? area.clientHeight : 1;
      area.scrollBy({ top: event.deltaY * unit, behavior: 'instant' });
    };
    rail.addEventListener('wheel', onWheel, { passive: false });
    return () => rail.removeEventListener('wheel', onWheel);
  }, [scrollAreaRef]);

  const moveTrack = (clientY: number, offset: number) => {
    const track = trackRef.current;
    if (!track) return;
    const rect = track.getBoundingClientRect();
    const thumbHeight = rect.height * position.thumb / 100;
    const travel = rect.height - thumbHeight;
    if (travel > 0) {
      const progress = Math.max(0, Math.min(1, (clientY - rect.top - offset) / travel));
      jumpTo(scrollAreaRef, progress * getMetrics(scrollAreaRef).limit, false);
    }
  };

  // Keep both slots in the layout so the track does not resize while dragging.
  const arrows = (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        aria-label="Scroll to top"
        aria-hidden={!position.up}
        disabled={!position.up}
        className={`${buttonClass} ${position.up ? '' : 'invisible'}`}
        onClick={() => jumpTo(scrollAreaRef, 0)}
      >
        <ArrowUp className="h-4 w-4" aria-hidden="true" />
      </button>
      <button
        type="button"
        aria-label="Scroll to bottom"
        aria-hidden={!position.down}
        disabled={!position.down}
        className={`${buttonClass} ${position.down ? '' : 'invisible'}`}
        onClick={() => jumpTo(scrollAreaRef, getMetrics(scrollAreaRef).limit)}
      >
        <ArrowDown className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );

  return (
    <>
      <div className="fixed bottom-4 right-4 z-40 sm:bottom-6 sm:right-6 lg:hidden">{arrows}</div>
      <div ref={railRef} className="absolute inset-y-0 left-[calc(100%+1rem)] hidden w-9 lg:block">
        <div className="flex h-full flex-col items-center gap-3">
          {position.thumb < 100 && (
            <div
              ref={trackRef}
              role="scrollbar"
              tabIndex={0}
              aria-label="Terms document scroll"
              aria-controls="terms-scroll-area"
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
                const { top, height, limit } = getMetrics(scrollAreaRef);
                const targets: Record<string, number> = {
                  ArrowUp: top - 80, ArrowDown: top + 80,
                  PageUp: top - height, PageDown: top + height,
                  Home: 0, End: limit,
                };
                if (event.key in targets) { event.preventDefault(); jumpTo(scrollAreaRef, targets[event.key], false); }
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
