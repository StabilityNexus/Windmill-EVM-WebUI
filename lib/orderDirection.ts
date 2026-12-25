/**
 * The exchange only matches orders that mirror each other, so the side of an
 * order decides which token is paid in.
 */
export type OrderSide = 'Buy' | 'Sell';

/** A buy pays the quote token to receive the base token; a sell is the reverse. */
export function getOrderTokens(side: OrderSide, base: string, quote: string) {
  return side === 'Buy' ? { tokenIn: quote, tokenOut: base } : { tokenIn: base, tokenOut: quote };
}
