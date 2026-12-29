import { getPriceUnit } from './price';

export interface DepthOrder {
  id: number;
  type: 'Buy' | 'Sell';
  tokenIn: string;
  tokenOut: string;
  tokenInSymbol: string;
  tokenOutSymbol: string;
  remaining: string;
  currentPrice: number;
  active: boolean;
  priceEncodingSafe: boolean;
}

export interface DepthLevel {
  id: number;
  price: number;
  amount: number;
  cumulative: number;
}

export interface OrderBookDepth {
  buys: DepthLevel[];
  sells: DepthLevel[];
  bestBid: number | null;
  bestAsk: number | null;
  crossed: boolean;
  unit: string;
  maxCumulative: number;
}

function samePair(
  order: DepthOrder,
  baseSymbol: string,
  quoteSymbol: string
): boolean {
  const a = order.tokenInSymbol.toLowerCase();
  const b = order.tokenOutSymbol.toLowerCase();
  const base = baseSymbol.toLowerCase();
  const quote = quoteSymbol.toLowerCase();
  return (
    (a === base && b === quote) || (a === quote && b === base)
  );
}

function makeLevels(orders: DepthOrder[], descending: boolean, maxLevels: number): DepthLevel[] {
  const sorted = [...orders].sort((a, b) =>
    descending ? b.currentPrice - a.currentPrice : a.currentPrice - b.currentPrice
  );
  let cumulative = 0;
  return sorted.slice(0, maxLevels).map((order) => {
    const amount = Number(order.remaining) || 0;
    cumulative += amount;
    return { id: order.id, price: order.currentPrice, amount, cumulative };
  });
}

/**
 * Builds resting buy/sell depth for the canonical (base, quote) pair from the
 * active orders already loaded by the dashboard — no extra RPC calls.
 */
export function buildOrderBookDepth(
  orders: DepthOrder[],
  baseSymbol: string,
  quoteSymbol: string,
  maxLevels = 6
): OrderBookDepth {
  const relevant = orders.filter(
    (o) => o.active && o.priceEncodingSafe && samePair(o, baseSymbol, quoteSymbol)
  );
  const buys = makeLevels(
    relevant.filter((o) => o.type === 'Buy'),
    true,
    maxLevels
  );
  const sells = makeLevels(
    relevant.filter((o) => o.type === 'Sell'),
    false,
    maxLevels
  );
  const bestBid = buys[0]?.price ?? null;
  const bestAsk = sells[0]?.price ?? null;
  return {
    buys,
    sells,
    bestBid,
    bestAsk,
    crossed: bestBid !== null && bestAsk !== null && bestBid >= bestAsk,
    unit: getPriceUnit(true, baseSymbol, quoteSymbol),
    maxCumulative: Math.max(
      buys[buys.length - 1]?.cumulative ?? 0,
      sells[sells.length - 1]?.cumulative ?? 0
    ),
  };
}
