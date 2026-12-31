import { describe, expect, it } from 'vitest';
import { buildOrderBookDepth, type DepthOrder } from '../lib/orderBookDepth';

function order(overrides: Partial<DepthOrder>): DepthOrder {
  return {
    id: 1,
    type: 'Buy',
    tokenIn: '0xweth',
    tokenOut: '0xusdc',
    tokenInSymbol: 'WETH',
    tokenOutSymbol: 'USDC',
    remaining: '1',
    currentPrice: 3000,
    active: true,
    priceEncodingSafe: true,
    ...overrides,
  };
}

describe('buildOrderBookDepth', () => {
  it('sorts buys descending, sells ascending, and accumulates depth', () => {
    const orders: DepthOrder[] = [
      order({ id: 1, currentPrice: 2900, remaining: '2' }),
      order({ id: 2, currentPrice: 3000, remaining: '1' }),
      order({
        id: 3,
        type: 'Sell',
        tokenInSymbol: 'USDC',
        tokenOutSymbol: 'WETH',
        currentPrice: 3100,
        remaining: '4',
      }),
      order({
        id: 4,
        type: 'Sell',
        tokenInSymbol: 'USDC',
        tokenOutSymbol: 'WETH',
        currentPrice: 3050,
        remaining: '3',
      }),
    ];
    const book = buildOrderBookDepth(orders, 'WETH', 'USDC');
    expect(book.buys.map((l) => l.price)).toEqual([3000, 2900]);
    expect(book.buys.map((l) => l.cumulative)).toEqual([1, 3]);
    expect(book.sells.map((l) => l.price)).toEqual([3050, 3100]);
    expect(book.sells.map((l) => l.cumulative)).toEqual([3, 7]);
    expect(book.bestBid).toBe(3000);
    expect(book.bestAsk).toBe(3050);
    expect(book.crossed).toBe(false);
    expect(book.unit).toBe('WETH/USDC');
    expect(book.maxCumulative).toBe(7);
  });

  it('flags a crossed book when best bid meets or exceeds best ask', () => {
    const book = buildOrderBookDepth(
      [
        order({ id: 1, currentPrice: 3100 }),
        order({
          id: 2,
          type: 'Sell',
          tokenInSymbol: 'USDC',
          tokenOutSymbol: 'WETH',
          currentPrice: 3050,
        }),
      ],
      'WETH',
      'USDC'
    );
    expect(book.crossed).toBe(true);
  });

  it('ignores inactive, legacy-encoded, and other-pair orders', () => {
    const book = buildOrderBookDepth(
      [
        order({ id: 1, active: false, currentPrice: 9999 }),
        order({ id: 2, priceEncodingSafe: false, currentPrice: 8888 }),
        order({ id: 3, tokenInSymbol: 'WBTC', tokenOutSymbol: 'USDC', currentPrice: 7777 }),
        order({ id: 4, currentPrice: 3000 }),
      ],
      'WETH',
      'USDC'
    );
    expect(book.buys.map((l) => l.id)).toEqual([4]);
    expect(book.sells).toEqual([]);
    expect(book.crossed).toBe(false);
  });

  it('caps each side at maxLevels', () => {
    const orders = Array.from({ length: 10 }, (_, i) =>
      order({ id: i + 1, currentPrice: 2900 + i })
    );
    const book = buildOrderBookDepth(orders, 'WETH', 'USDC', 3);
    expect(book.buys).toHaveLength(3);
    expect(book.buys.map((l) => l.price)).toEqual([2909, 2908, 2907]);
  });
});
