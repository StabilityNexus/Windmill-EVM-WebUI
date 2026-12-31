'use client';

import React, { useEffect, useState, useCallback, useRef } from 'react';
import Link from 'next/link';
import WalletModal from '@/components/wallet/WalletModal';
import { Loader2, AlertCircle } from 'lucide-react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import TermsScrollControls from '@/components/terms/TermsScrollControls';

const TERMS_URL = 'https://raw.githubusercontent.com/StabilityNexus/Info/main/TermsOfUse.md';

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
  const scrollAreaRef = useRef<HTMLDivElement>(null);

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

  return (
    <main id="terms-document" className="w-full min-w-0 min-h-screen bg-background text-foreground pt-28 pb-16 sm:pb-20 px-4 sm:px-6 lg:px-12 transition-colors duration-300 overscroll-y-auto">
      <WalletModal />

      <div id="terms-reader" className="relative mx-auto w-full min-w-0 max-w-3xl space-y-6 sm:space-y-8">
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

        {/* Document content */}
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
              id="terms-scroll-area"
              ref={scrollAreaRef}
              tabIndex={0}
              aria-label="Terms of Use document"
              className="min-w-0 max-w-full lg:max-h-[calc(100dvh-12rem)] lg:overflow-y-auto lg:overscroll-y-contain lg:[scrollbar-width:none] lg:[&::-webkit-scrollbar]:hidden"
            >
              <div
                className="min-w-0 max-w-full [overflow-wrap:anywhere] [&_h1]:text-2xl [&_h1]:font-bold [&_h1]:text-black dark:[&_h1]:text-white [&_h2]:mt-10 [&_h2]:mb-3 [&_h2]:border-b [&_h2]:border-neutral-200 dark:[&_h2]:border-neutral-800 [&_h2]:pb-2 [&_h2]:text-xl sm:[&_h2]:text-2xl [&_h2]:font-semibold [&_h2]:leading-snug [&_h2]:text-black dark:[&_h2]:text-white [&_h3]:mt-6 [&_h3]:mb-2 [&_h3]:text-lg [&_h3]:font-semibold [&_h3]:text-neutral-900 dark:[&_h3]:text-neutral-100 [&_p]:my-4 [&_ul]:my-4 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:my-4 [&_ol]:list-decimal [&_ol]:pl-6 [&_li]:my-2 [&_hr]:my-8 [&_hr]:border-neutral-200 dark:[&_hr]:border-neutral-800 [&_strong]:font-semibold [&_strong]:text-neutral-900 dark:[&_strong]:text-neutral-100 [&_a]:text-cyan-700 dark:[&_a]:text-cyan-400 [&_a]:underline [&_pre]:whitespace-pre-wrap [&_pre]:break-words [&_img]:max-w-full"
                dangerouslySetInnerHTML={{ __html: htmlContent }}
              />
            </div>
          )}
          {!loading && !error && <TermsScrollControls scrollAreaRef={scrollAreaRef} />}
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
