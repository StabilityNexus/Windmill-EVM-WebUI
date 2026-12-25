'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import type { TokenMeta } from '@/lib/contractConfig';

interface TokenSelectProps {
  id: string;
  label: string;
  value: string;
  tokens: TokenMeta[];
  onChange: (symbol: string) => void;
}

/** A themed, keyboard-accessible replacement for the native token <select>. */
export default function TokenSelect({ id, label, value, tokens, onChange }: TokenSelectProps) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const selected = tokens.find((t) => t.symbol === value);

  useEffect(() => {
    if (!open) return;
    const closeOnOutsideClick = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', closeOnOutsideClick);
    return () => document.removeEventListener('mousedown', closeOnOutsideClick);
  }, [open]);

  const openList = () => {
    setActiveIndex(Math.max(0, tokens.findIndex((t) => t.symbol === value)));
    setOpen(true);
  };

  const choose = (symbol: string) => {
    setOpen(false);
    if (symbol !== value) onChange(symbol);
  };

  // Focus stays on the button; the highlighted option is tracked with aria-activedescendant.
  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) {
        event.preventDefault();
        openList();
      }
      return;
    }

    if (event.key === 'Tab') {
      setOpen(false);
      return;
    }

    const last = tokens.length - 1;
    const moves: Record<string, number> = {
      ArrowDown: Math.min(last, activeIndex + 1),
      ArrowUp: Math.max(0, activeIndex - 1),
      Home: 0,
      End: last,
    };

    if (event.key in moves) {
      event.preventDefault();
      setActiveIndex(moves[event.key]);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (tokens[activeIndex]) choose(tokens[activeIndex].symbol);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
    }
  };

  return (
    <div className="flex flex-col gap-1">
      <label id={`${id}-label`} htmlFor={id} className="text-[9px] text-neutral-400 dark:text-neutral-500">
        {label}
      </label>
      <div ref={rootRef} className="relative">
        <button
          id={id}
          type="button"
          role="combobox"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={`${id}-listbox`}
          aria-labelledby={`${id}-label ${id}`}
          aria-activedescendant={open ? `${id}-option-${activeIndex}` : undefined}
          onClick={() => (open ? setOpen(false) : openList())}
          onKeyDown={handleKeyDown}
          onBlur={() => setOpen(false)}
          className="flex w-full items-center justify-between gap-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 p-2.5 font-normal text-black dark:text-white hover:border-neutral-400 dark:hover:border-neutral-500 focus-visible:border-neutral-400 dark:focus-visible:border-neutral-500 focus:outline-hidden transition-colors cursor-pointer"
        >
          <span className="flex items-center gap-2">
            <span aria-hidden="true">{selected?.logoEmoji}</span>
            {value}
          </span>
          <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
        {open && (
          <ul
            id={`${id}-listbox`}
            role="listbox"
            aria-labelledby={`${id}-label`}
            className="absolute left-0 right-0 z-20 mt-2 max-h-56 overflow-auto rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-1.5 shadow-2xl"
          >
            {tokens.map((token, index) => (
              <li
                key={token.symbol}
                id={`${id}-option-${index}`}
                role="option"
                aria-selected={token.symbol === value}
                // Keep focus on the button so its blur does not close the list before the click.
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => choose(token.symbol)}
                className={`flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 font-semibold text-black dark:text-white cursor-pointer ${
                  index === activeIndex ? 'bg-neutral-100 dark:bg-neutral-800' : ''
                }`}
              >
                <span className="flex items-center gap-2">
                  <span aria-hidden="true">{token.logoEmoji}</span>
                  {token.symbol}
                </span>
                {token.symbol === value && <Check className="w-3.5 h-3.5" />}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
