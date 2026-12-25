'use client';

import React, { useEffect, useState, useCallback, useRef } from 'react';
import Link from 'next/link';
import WalletModal from '@/components/wallet/WalletModal';
import { Loader2, AlertCircle, ArrowUp, ArrowDown } from 'lucide-react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';

const TERMS_URL = 'https://raw.githubusercontent.com/StabilityNexus/Info/main/TermsOfUse.md';
const DESKTOP_MEDIA_QUERY = '(min-width: 1024px)';

function formatTermsHtml(html: string): string {
  const document = new DOMParser().parseFromString(html, 'text/html');
  const first = document.body.firstElementChild;
  // The page already provides the document title.
  if (first?.tagName === 'H1' && first.textContent?.trim().toLowerCase() === 'terms of use') {
    first.remove();
  }
  const paragraphs = Array.from(document.body.children).slice(0, 4);
  if (
    paragraphs.length === 4 &&
    paragraphs.every((element) => element.tagName === 'P') &&
    ['version', 'effective date:', 'domains:', 'repositories:'].every((label, index) =>
      paragraphs[index].textContent?.trim().toLowerCase().startsWith(label),
    )
  ) {
    const metadata = document.createElement('div');
    metadata.className = 'my-6 grid gap-3 rounded-xl border border-neutral-200 bg-neutral-50 p-4 dark:border-neutral-800 dark:bg-neutral-900/50 sm:grid-cols-2 [&>p]:my-0';
    paragraphs[0].before(metadata);
    let node: ChildNode | null = paragraphs[0];
    while (node) {
      const next: ChildNode | null = node.nextSibling;
      metadata.append(node);
      if (node === paragraphs[3]) break;
      node = next;
    }
  }
  return document.body.innerHTML;
}

export default function TermsOfUsePage() {
  const [htmlContent, setHtmlContent] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<boolean>(false);
  const [canScrollUp, setCanScrollUp] = useState<boolean>(false);
  const [canScrollDown, setCanScrollDown] = useState<boolean>(false);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const touchStartYRef = useRef<number | null>(null);
  const touchStartTimeRef = useRef<number>(0);

  const fetchTerms = useCallback(() => {
    setLoading(true);
    setError(false);
    fetch(TERMS_URL)
      .then((res) => {
        if (!res.ok) throw new Error('Fetch failed');
        return res.text();
      })
      .then(async (text) => {
        const rawHtml = await marked.parse(text);
        const cleanHtml = DOMPurify.sanitize(rawHtml);
        setHtmlContent(formatTermsHtml(cleanHtml));
        setLoading(false);
      })
      .catch(() => {
        setError(true);
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    requestAnimationFrame(() => {
      fetchTerms();
    });
  }, [fetchTerms]);

  // Track scroll position for either the desktop inner container or mobile window
  useEffect(() => {
    if (loading || error) {
      return;
    }

    const mq = window.matchMedia(DESKTOP_MEDIA_QUERY);
    const container = scrollContainerRef.current;

    const updateScrollState = () => {
      if (mq.matches && container) {
        const { scrollTop, clientHeight, scrollHeight } = container;
        setCanScrollUp(scrollTop > 80);
        setCanScrollDown(scrollTop + clientHeight < scrollHeight - 80);
      } else {
        const { scrollY, innerHeight } = window;
        const scrollHeight = document.documentElement.scrollHeight;
        setCanScrollUp(scrollY > 120);
        setCanScrollDown(scrollY + innerHeight < scrollHeight - 120);
      }
    };

    const frameId = requestAnimationFrame(updateScrollState);
    window.addEventListener('scroll', updateScrollState, { passive: true });
    window.addEventListener('resize', updateScrollState);
    container?.addEventListener('scroll', updateScrollState, { passive: true });
    mq.addEventListener('change', updateScrollState);

    return () => {
      cancelAnimationFrame(frameId);
      window.removeEventListener('scroll', updateScrollState);
      window.removeEventListener('resize', updateScrollState);
      container?.removeEventListener('scroll', updateScrollState);
      mq.removeEventListener('change', updateScrollState);
    };
  }, [loading, error, htmlContent]);

  // Mobile-only accelerated swipe scrolling (fast flick jumps multiple screens)
  useEffect(() => {
    if (loading || error) {
      return;
    }

    const mq = window.matchMedia(DESKTOP_MEDIA_QUERY);

    const onTouchStart = (e: TouchEvent) => {
      if (mq.matches || e.touches.length !== 1) return;
      touchStartYRef.current = e.touches[0].clientY;
      touchStartTimeRef.current = performance.now();
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (mq.matches || touchStartYRef.current === null || e.changedTouches.length !== 1) return;
      const endY = e.changedTouches[0].clientY;
      const deltaY = touchStartYRef.current - endY; // positive = swipe down the page (finger moved up)
      const deltaTime = Math.max(performance.now() - touchStartTimeRef.current, 1);
      touchStartYRef.current = null;

      const absDelta = Math.abs(deltaY);
      const velocity = absDelta / deltaTime; // px per ms

      // Trigger accelerated jump only on fast, intentional vertical flicks
      if (absDelta > 60 && velocity > 1.2) {
        const pages = Math.min(Math.max(velocity * 1.4, 1.5), 4);
        const distance = Math.sign(deltaY) * window.innerHeight * pages;
        window.scrollBy({ top: distance, behavior: 'smooth' });
      }
    };

    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchend', onTouchEnd, { passive: true });

    return () => {
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchend', onTouchEnd);
    };
  }, [loading, error]);

  const handleScrollClick = (direction: 'up' | 'down') => {
    const isDesktop = window.matchMedia(DESKTOP_MEDIA_QUERY).matches;
    const container = scrollContainerRef.current;

    if (isDesktop && container) {
      container.scrollTo({
        top: direction === 'up' ? 0 : container.scrollHeight,
        behavior: 'smooth',
      });
    } else {
      window.scrollTo({
        top: direction === 'up' ? 0 : document.documentElement.scrollHeight,
        behavior: 'smooth',
      });
    }
  };

  const scrollBtnClass =
    'flex h-9 w-9 items-center justify-center rounded-full border border-neutral-300/80 bg-white/90 text-neutral-700 shadow-sm backdrop-blur-sm transition-all hover:bg-neutral-100 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 dark:border-neutral-700/80 dark:bg-neutral-900/90 dark:text-neutral-200 dark:hover:bg-neutral-800 touch-manipulation select-none cursor-pointer';

  return (
    <main className="w-full min-w-0 min-h-screen bg-background text-foreground pt-28 pb-16 sm:pb-20 px-4 sm:px-6 lg:px-12 transition-colors duration-300 overscroll-y-auto">
      <WalletModal />

      <div className="mx-auto w-full min-w-0 max-w-3xl space-y-6 sm:space-y-8">
        {/* Header */}
        <div className="space-y-3 border-b border-neutral-200 dark:border-neutral-800 pb-6">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-cyan-50 dark:bg-cyan-950/80 border border-cyan-200 dark:border-cyan-700/50 text-cyan-700 dark:text-cyan-400 text-xs font-semibold uppercase tracking-wider">
            Legal &amp; Compliance
          </div>
          <h1 className="text-3xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight text-black dark:text-white">
            Terms of Use
          </h1>
          <p className="text-neutral-600 dark:text-neutral-400 text-base sm:text-lg leading-relaxed">
            Terms of Use governing access to and interaction with the Windmill Exchange interface.
          </p>
        </div>

        {/* Content Section (inner themed scrollbar on desktop) */}
        <section className="relative min-w-0 text-neutral-700 dark:text-neutral-300 text-base leading-7">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-20 text-neutral-400">
              <Loader2 className="w-8 h-8 animate-spin mb-3 text-cyan-600 dark:text-cyan-400" />
              <span>Loading Terms of Use...</span>
            </div>
          ) : error ? (
            <div className="flex flex-col items-center justify-center py-20 text-center text-neutral-400 space-y-4">
              <AlertCircle className="w-10 h-10 text-rose-500" />
              <p>Unable to load Terms of Use content from GitHub source.</p>
              <button
                type="button"
                onClick={fetchTerms}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-800 text-black dark:text-white transition-colors cursor-pointer"
              >
                Retry
              </button>
            </div>
          ) : (
            <div
              ref={scrollContainerRef}
              className="min-w-0 max-w-full lg:max-h-[calc(100vh-19rem)] lg:overflow-y-auto lg:pr-4 lg:rounded-xl lg:border lg:border-neutral-200 lg:bg-neutral-50/40 lg:p-6 dark:lg:border-neutral-800 dark:lg:bg-neutral-900/30 [scrollbar-width:thin] [scrollbar-color:rgba(8,145,178,0.45)_transparent] [&::-webkit-scrollbar]:w-2 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-neutral-300 hover:[&::-webkit-scrollbar-thumb]:bg-cyan-600/70 dark:[&::-webkit-scrollbar-thumb]:bg-neutral-700 dark:hover:[&::-webkit-scrollbar-thumb]:bg-cyan-500/70 [overflow-wrap:anywhere] [&_h1]:text-2xl [&_h1]:font-bold [&_h1]:text-black dark:[&_h1]:text-white [&_h2]:mt-10 [&_h2]:mb-3 [&_h2]:border-b [&_h2]:border-neutral-200 dark:[&_h2]:border-neutral-800 [&_h2]:pb-2 [&_h2]:text-xl sm:[&_h2]:text-2xl [&_h2]:font-semibold [&_h2]:leading-snug [&_h2]:text-black dark:[&_h2]:text-white [&_h3]:mt-6 [&_h3]:mb-2 [&_h3]:text-lg [&_h3]:font-semibold [&_h3]:text-neutral-900 dark:[&_h3]:text-neutral-100 [&_p]:my-4 [&_ul]:my-4 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:my-4 [&_ol]:list-decimal [&_ol]:pl-6 [&_li]:my-2 [&_hr]:my-8 [&_hr]:border-neutral-200 dark:[&_hr]:border-neutral-800 [&_strong]:font-semibold [&_strong]:text-neutral-900 dark:[&_strong]:text-neutral-100 [&_a]:text-cyan-700 dark:[&_a]:text-cyan-400 [&_a]:underline [&_pre]:whitespace-pre-wrap [&_pre]:break-words [&_img]:max-w-full"
              dangerouslySetInnerHTML={{ __html: htmlContent }}
            />
          )}

          {!loading && !error && (canScrollUp || canScrollDown) && (
            <div className="fixed bottom-4 right-4 z-40 flex flex-col gap-2 sm:bottom-6 sm:right-6 lg:absolute lg:bottom-4 lg:right-5">
              {canScrollUp && (
                <button
                  type="button"
                  aria-label="Scroll to top"
                  onClick={() => handleScrollClick('up')}
                  className={scrollBtnClass}
                >
                  <ArrowUp className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
              {canScrollDown && (
                <button
                  type="button"
                  aria-label="Scroll to bottom"
                  onClick={() => handleScrollClick('down')}
                  className={scrollBtnClass}
                >
                  <ArrowDown className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>
          )}
        </section>

        {/* Footer Navigation */}
        <div className="pt-8 border-t border-neutral-200 dark:border-neutral-800 flex flex-wrap gap-4 justify-between items-center text-sm">
          <Link href="/" className="text-cyan-600 dark:text-cyan-400 hover:text-cyan-500 dark:hover:text-cyan-300 transition-colors">
            &larr; Back to Windmill Exchange Home
          </Link>
          <Link href="/terms" className="text-neutral-600 dark:text-neutral-400 hover:text-black dark:hover:text-neutral-200 transition-colors">
            Terms of Service &rarr;
          </Link>
        </div>
      </div>
    </main>
  );
}
