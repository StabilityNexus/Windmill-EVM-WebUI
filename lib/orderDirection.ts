/**
 * The exchange only matches orders that mirror each other, so the side of an
 * order decides which token is paid in. Prices are quote units per base unit.
 */
export type OrderSide = 'Buy' | 'Sell';

/** A buy pays the quote token to receive the base token; a sell is the reverse. */
export function getOrderTokens(side: OrderSide, base: string, quote: string) {
  return side === 'Buy' ? { tokenIn: quote, tokenOut: base } : { tokenIn: base, tokenOut: quote };
}

/** The inverse of getOrderTokens, for orders read back from the contract. */
export function getOrderPair(side: OrderSide, tokenIn: string, tokenOut: string) {
  return side === 'Buy' ? { base: tokenOut, quote: tokenIn } : { base: tokenIn, quote: tokenOut };
}
