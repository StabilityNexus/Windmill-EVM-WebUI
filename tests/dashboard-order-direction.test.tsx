import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Interface } from 'ethers';
import { describe, expect, it, vi } from 'vitest';
import DashboardPage from '@/app/dashboard/page';
import { WALLET_SESSION_KEY, WalletProvider } from '@/context/WalletContext';
import { ERC20_ABI, SUPPORTED_CHAINS, WINDMILL_EXCHANGE_ABI, getTokenAddress } from '@/lib/contractConfig';
import { METAMASK, MockProvider, announceWallet } from './helpers/mockWallet';

// The dashboard reads event logs over public RPC; keep the test offline.
vi.mock('ethers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('ethers')>()),
  JsonRpcProvider: class {},
  Contract: class {
    filters = new Proxy({}, { get: () => () => ({}) });
    queryFilter = async () => [];
  },
}));

const WETH = getTokenAddress('WETH', 11155111)!;
const USDC = getTokenAddress('USDC', 11155111)!;
const exchange = new Interface(WINDMILL_EXCHANGE_ABI);
const erc20 = new Interface(ERC20_ABI);
const PLENTY = '0x' + (BigInt(10) ** BigInt(30)).toString(16).padStart(64, '0');
const ZERO = '0x' + '0'.repeat(64);

async function renderDashboard() {
  // WETH and USDC differ in decimals, so orders need a deployment with the new price encoding.
  const deployment = `11155111:${SUPPORTED_CHAINS[11155111].contractAddress.toLowerCase()}`;
  vi.stubEnv('NEXT_PUBLIC_PRICE_ENCODING_V2_DEPLOYMENTS', JSON.stringify({ [deployment]: 1 }));
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
  const wallet = announceWallet(new MockProvider({ authorized: true }), METAMASK);
  // Balances and allowances are ample; every exchange view reads as zero.
  wallet.respond('eth_call', (params) => {
    const { data } = params![0] as { data: string };
    return ['balanceOf', 'allowance'].some((f) => data.startsWith(erc20.getFunction(f)!.selector)) ? PLENTY : ZERO;
  });
  localStorage.setItem(WALLET_SESSION_KEY, METAMASK.rdns);
  render(
    <WalletProvider>
      <DashboardPage />
    </WalletProvider>
  );
  await screen.findByText('Contract Connected');
  return wallet;
}

// USDC/WETH prices are RAY values adjusted for 6 and 18 decimals: 10^(27 + 6 - 18).
const usdcPerWeth = (value: number) => BigInt(value * 10) * BigInt(10) ** BigInt(14);

async function deploy(wallet: MockProvider, amount: string) {
  fireEvent.change(screen.getByLabelText(/^Min Price/), { target: { value: '2500' } });
  fireEvent.change(screen.getByLabelText(/^Max Price/), { target: { value: '3500' } });
  fireEvent.change(screen.getByLabelText(/^Amount/), { target: { value: amount } });
  fireEvent.click(screen.getByRole('button', { name: 'Deploy Order' }));
  await waitFor(() => expect(wallet.callsTo('eth_sendTransaction')).toHaveLength(1));
  const { data } = wallet.callsTo('eth_sendTransaction')[0][0].params![0] as { data: string };
  return exchange.decodeFunctionData('createOrder', data);
}

describe('dashboard order direction', () => {
  it('a buy pays USDC to receive WETH', async () => {
    const order = await deploy(await renderDashboard(), '3000');

    expect([order.tokenIn, order.tokenOut]).toEqual([USDC, WETH]);
    expect(order.amountIn).toBe(BigInt(3000) * BigInt(10) ** BigInt(6));
    expect(order.isBuy).toBe(true);
    expect([order.startPrice, order.slope, order.minPrice, order.maxPrice]).toEqual(
      [3000, 0.2, 2500, 3500].map(usdcPerWeth)
    );
  });

  it('a sell pays WETH to receive USDC, mirroring the buy', async () => {
    const wallet = await renderDashboard();
    fireEvent.click(screen.getByRole('button', { name: /^Sell Order/ }));
    const order = await deploy(wallet, '1');

    expect([order.tokenIn, order.tokenOut]).toEqual([WETH, USDC]);
    expect(order.amountIn).toBe(BigInt(10) ** BigInt(18));
    expect(order.isBuy).toBe(false);
    expect([order.startPrice, order.slope, order.minPrice, order.maxPrice]).toEqual(
      [3000, 0.2, 2500, 3500].map(usdcPerWeth)
    );
  });

  it('clears the amount on a side change because its token changes', async () => {
    await renderDashboard();
    const amount = screen.getByLabelText(/^Amount/) as HTMLInputElement;
    fireEvent.change(amount, { target: { value: '3000' } });
    fireEvent.click(screen.getByRole('button', { name: /^Sell Order/ }));

    expect(amount.value).toBe('');
    expect(screen.getByLabelText('Amount (WETH)')).toBe(amount);
    expect(screen.getByLabelText('Starting Price (USDC/WETH)')).toBeTruthy();
  });

  it('clears the amount when a token collision changes the paid token', async () => {
    await renderDashboard();
    const amount = screen.getByLabelText(/^Amount/) as HTMLInputElement;
    fireEvent.change(amount, { target: { value: '1' } });
    // A buy pays USDC; picking USDC as the token moves the quote, and the paid token, to WETH.
    fireEvent.click(screen.getByRole('combobox', { name: /^Token/ }));
    fireEvent.click(screen.getByRole('option', { name: /USDC/ }));

    expect(screen.getByLabelText('Amount (WETH)')).toBe(amount);
    expect(amount.value).toBe('');
  });

  it('keeps the slope the user typed when switching sides', async () => {
    await renderDashboard();
    const slope = screen.getByLabelText(/^Slope/) as HTMLInputElement;
    fireEvent.change(slope, { target: { value: '-0.5' } });
    fireEvent.click(screen.getByRole('button', { name: /^Sell Order/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Buy Order/ }));

    expect(slope.value).toBe('-0.5');
  });

  it('selects a token from the dropdown with the keyboard', async () => {
    await renderDashboard();
    const token = screen.getByRole('combobox', { name: /^Token/ });
    fireEvent.keyDown(token, { key: 'ArrowDown' });
    fireEvent.keyDown(token, { key: 'ArrowDown' });
    fireEvent.keyDown(token, { key: 'Enter' });

    expect(screen.queryByRole('listbox')).toBeNull();
    expect(token.textContent).toContain('USDC');
  });
});
