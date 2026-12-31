'use client';

import React from 'react';
import { formatPrice, getPriceUnit } from '@/lib/price';
import {
  buildOrderBookDepth,
  type DepthLevel,
  type DepthOrder,
} from '@/lib/orderBookDepth';

interface OrderBookDepthProps {
  orders: DepthOrder[];
  baseSymbol: string;
  quoteSymbol: string;
}

function DepthColumn({
  title,
  levels,
  maxCumulative,
  side,
  unit,
}: {
  title: string;
  levels: DepthLevel[];
  maxCumulative: number;
  side: 'buy' | 'sell';
  unit: string;
}) {
  const isBuy = side === 'buy';
  return (
    <div className="flex-1 min-w-0">
      <div className="flex items-center justify-between mb-2">
        <span className={`text-[10px] font-bold uppercase ${
          isBuy
            ? 'text-emerald-700 dark:text-emerald-400'
            : 'text-blue-700 dark:text-blue-400'
        }`}>
          {title}
        </span>
        <span className="text-[9px] text-neutral-400 dark:text-neutral-500 font-mono">
          Price ({unit})
        </span>
      </div>
      {levels.length === 0 ? (
        <p className="text-[10px] text-neutral-400 dark:text-neutral-500 py-2">
          No resting {side}s
        </p>
      ) : (
        <div className="flex flex-col gap-1">
          {levels.map((level) => {
            const width =
              maxCumulative > 0
                ? Math.max(4, Math.round((level.cumulative / maxCumulative) * 100))
                : 0;
            return (
              <div
                key={level.id}
                className={`relative overflow-hidden rounded-md px-2 py-1 flex items-center justify-between text-[10px] font-mono ${
                  isBuy
                    ? 'bg-emerald-50/70 dark:bg-emerald-950/30'
                    : 'bg-blue-50/70 dark:bg-blue-950/30'
                }`}
                title={`Order #${level.id} · cumulative ${formatPrice(level.cumulative)}`}
              >
                <div
                  className={`absolute inset-y-0 right-0 opacity-25 ${
                    isBuy ? 'bg-emerald-400' : 'bg-blue-400'
                  }`}
                  style={{ width: `${width}%` }}
                />
                <span className="relative z-10 font-bold text-black dark:text-white">
                  {formatPrice(level.price)}
                </span>
                <span className="relative z-10 text-neutral-600 dark:text-neutral-300">
                  {formatPrice(level.amount)}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function OrderBookDepth({
  orders,
  baseSymbol,
  quoteSymbol,
}: OrderBookDepthProps) {
  const book = buildOrderBookDepth(orders, baseSymbol, quoteSymbol);
  return (
    <div className="border border-neutral-100 dark:border-neutral-800 rounded-3xl p-5 bg-white dark:bg-neutral-900 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <h3 className="text-xs font-bold uppercase tracking-wider text-black dark:text-white">
          Order Book · {baseSymbol}/{quoteSymbol}
        </h3>
        <span className={`text-[9px] font-bold uppercase px-2 py-0.5 rounded-full ${
          book.crossed
            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400'
            : 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300'
        }`}>
          {book.crossed ? 'Book crossed · match available' : 'Resting book'}
        </span>
      </div>
      <div className="flex gap-4">
        <DepthColumn
          title="Buys"
          levels={book.buys}
          maxCumulative={book.maxCumulative}
          side="buy"
          unit={book.unit}
        />
        <div className="w-px bg-neutral-100 dark:bg-neutral-800" />
        <DepthColumn
          title="Sells"
          levels={book.sells}
          maxCumulative={book.maxCumulative}
          side="sell"
          unit={book.unit}
        />
      </div>
      <p className="text-[9px] text-neutral-400 dark:text-neutral-500 mt-2">
        Values are each order&apos;s remaining input-token amount; prices in {getPriceUnit(true, baseSymbol, quoteSymbol)}.
      </p>
    </div>
  );
}
