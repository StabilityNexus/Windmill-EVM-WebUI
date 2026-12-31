import { describe, expect, it } from 'vitest';
import {
  currentPriceRay,
  formatPrice,
  getOrderPriceOrientation,
  getPriceEncodingV2StartOrderId,
  getPriceUnit,
  isPriceEncodingSafe,
  isSlopeWithinContractLimit,
  MAX_SLOPE_RAY,
  normalizeOptionalPrice,
  priceFromRay,
  priceToRay,
} from '../lib/price';

const RAY = BigInt('1000000000000000000000000000');

function settle(buyRemainingIn: bigint, sellRemainingIn: bigint, settlementPrice: bigint) {
  let executedQuantity = sellRemainingIn;
  if (buyRemainingIn * RAY < sellRemainingIn * settlementPrice) {
    executedQuantity = (buyRemainingIn * RAY) / settlementPrice;
  }

  const product = executedQuantity * settlementPrice;
  let notionalAmount = product / RAY;
  if (product % RAY !== BigInt(0)) notionalAmount += BigInt(1);

  return { executedQuantity, notionalAmount };
}

describe('RAY price conversion', () => {
  it('uses quote-per-base orientation for buys and sells', () => {
    const buy = getOrderPriceOrientation(true, 6, 18);
    const sell = getOrderPriceOrientation(false, 18, 6);

    expect(buy).toEqual({ baseDecimals: 18, quoteDecimals: 6 });
    expect(sell).toEqual(buy);
  });

  it('labels prices as quote per base for both order sides', () => {
    expect(getPriceUnit(true, 'USDC', 'WETH')).toBe('USDC/WETH');
    expect(getPriceUnit(false, 'WETH', 'USDC')).toBe('USDC/WETH');
  });

  it('normalizes a WETH/USDC price using both token decimals', () => {
    expect(priceToRay('3000', 18, 6)).toBe(BigInt('3000000000000000000'));
    expect(priceFromRay(BigInt('3000000000000000000'), 18, 6)).toBe(3000);
  });

  it('uses the same scale for slopes and bounds', () => {
    expect(priceToRay('0.2', 18, 6)).toBe(BigInt('200000000000000'));
    expect(priceToRay('0', 18, 6)).toBe(BigInt(0));
  });

  it('preserves trailing price precision without converting through Number', () => {
    expect(priceToRay('3000.000000000000001', 18, 6)).toBe(
      BigInt('3000000000000000001')
    );
  });

  it('treats blank optional bounds as zero without changing real values', () => {
    expect(normalizeOptionalPrice('')).toBe('0');
    expect(normalizeOptionalPrice('   ')).toBe('0');
    expect(normalizeOptionalPrice(' 2500 ')).toBe(' 2500 ');
    expect(priceToRay(normalizeOptionalPrice(''), 18, 6)).toBe(BigInt(0));
  });

  it('preserves the standard RAY scale for equal-decimal pairs', () => {
    expect(priceToRay('1', 18, 18)).toBe(BigInt('1000000000000000000000000000'));
    expect(priceFromRay(BigInt('1000000000000000000000000000'), 18, 18)).toBe(1);
  });

  it('rejects values with more precision than the pair can encode', () => {
    expect(() => priceToRay('0.0000000000000001', 18, 6)).toThrow();
  });

  it('accepts scientific notation without converting through floating point', () => {
    expect(priceToRay('1.079e-9', 6, 18)).toBe(
      BigInt('1079000000000000000000000000000')
    );
  });

  it('keeps small nonzero prices and slopes visible', () => {
    expect(formatPrice(0)).toBe('0');
    expect(formatPrice(3000)).toBe('3000');
    expect(formatPrice(1e-9)).not.toBe('0');
    expect(formatPrice(-1e-9)).not.toBe('0');
  });

  it('settles a WETH base / USDC quote buy against a sell in the contract direction', () => {
    const buyOrientation = getOrderPriceOrientation(true, 6, 18);
    const sellOrientation = getOrderPriceOrientation(false, 18, 6);
    expect(sellOrientation).toEqual(buyOrientation);

    const settlementPrice = priceToRay('3000', 18, 6);
    const buyRemainingIn = BigInt('3000000000');
    const sellRemainingIn = BigInt('1000000000000000000');
    const { executedQuantity, notionalAmount } = settle(
      buyRemainingIn,
      sellRemainingIn,
      settlementPrice
    );

    expect(executedQuantity).toBe(sellRemainingIn);
    expect(notionalAmount).toBe(buyRemainingIn);
  });

  it('settles a USDC base / WETH quote buy against a sell in the contract direction', () => {
    const buyOrientation = getOrderPriceOrientation(true, 18, 6);
    const sellOrientation = getOrderPriceOrientation(false, 6, 18);
    expect(sellOrientation).toEqual(buyOrientation);

    const settlementPrice = priceToRay('0.0005', 6, 18);
    const buyRemainingIn = BigInt('1000000000000000000');
    const sellRemainingIn = BigInt('2000000000');
    const { executedQuantity, notionalAmount } = settle(
      buyRemainingIn,
      sellRemainingIn,
      settlementPrice
    );

    expect(executedQuantity).toBe(sellRemainingIn);
    expect(notionalAmount).toBe(buyRemainingIn);
  });

  it('enforces the contract slope limit and computes curves in raw units', () => {
    expect(isSlopeWithinContractLimit(MAX_SLOPE_RAY)).toBe(true);
    expect(isSlopeWithinContractLimit(MAX_SLOPE_RAY + BigInt(1))).toBe(false);
    expect(
      currentPriceRay(BigInt(100), BigInt(-2), BigInt(50), BigInt(0), BigInt(30))
    ).toBe(BigInt(50));
  });
});

describe('price encoding migration configuration', () => {
  const deployment = '11155111:0xabc';

  it('is unconfigured when no deployment map is supplied', () => {
    expect(getPriceEncodingV2StartOrderId(11155111, '0xABC', undefined)).toBeNull();
  });

  it('reads the configured cutoff for a chain and lowercase address', () => {
    const config = JSON.stringify({ [deployment]: 25 });
    expect(getPriceEncodingV2StartOrderId(11155111, '0xABC', config)).toBe(25);
  });

  it('ignores invalid or non-positive cutoff values', () => {
    expect(getPriceEncodingV2StartOrderId(11155111, '0xABC', 'not-json')).toBeNull();
    expect(getPriceEncodingV2StartOrderId(11155111, '0xABC', JSON.stringify({ [deployment]: 0 }))).toBeNull();
    expect(getPriceEncodingV2StartOrderId(11155111, '0xABC', JSON.stringify({ '1:0xdef': 10 }))).toBeNull();
  });

  it('never enables a deployment that settles in the old price direction', () => {
    const address = '0x96dce657ba9bd3db2533bbee0b2e2dbf334232d2';
    const config = JSON.stringify({ [`11155111:${address}`]: 1, [`1:${address}`]: 1 });
    expect(getPriceEncodingV2StartOrderId(11155111, address, config)).toBeNull();
    expect(getPriceEncodingV2StartOrderId(11155111, address.toUpperCase().replace('0X', '0x'), config)).toBeNull();
    expect(getPriceEncodingV2StartOrderId(1, address, config)).toBe(1);
  });

  it('keeps equal-decimal orders matchable without migration configuration', () => {
    expect(isPriceEncodingSafe(1, 18, 18, null)).toBe(true);
  });

  it('pauses unconfigured mixed-decimal orders and excludes legacy orders before the cutoff', () => {
    expect(isPriceEncodingSafe(1, 18, 6, null)).toBe(false);
    expect(isPriceEncodingSafe(24, 18, 6, 25)).toBe(false);
  });

  it('allows mixed-decimal orders at and after the configured cutoff', () => {
    expect(isPriceEncodingSafe(25, 18, 6, 25)).toBe(true);
    expect(isPriceEncodingSafe(26, 18, 6, 25)).toBe(true);
  });
});
