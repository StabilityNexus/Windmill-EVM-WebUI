import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deferred } from './helpers/mockWallet';
import DashboardPage from '@/app/dashboard/page';

const mocks = vi.hoisted(() => ({
  writeContract: vi.fn(),
  waitForReceipt: vi.fn(),
  readContract: vi.fn(),
  readERC20: vi.fn(),
  fetchEvents: vi.fn(),
}));

vi.mock('@/context/WalletContext', () => ({
  useWallet: () => ({ isConnected: true, fullAddress: '0x1111111111111111111111111111111111111111', chainId: 1, network: null, setWalletModalOpen: vi.fn() }),
}));
vi.mock('@/hooks/useKeeperApiAvailable', () => ({ useKeeperApiAvailable: () => false }));
vi.mock('@/components/wallet/WalletModal', () => ({ default: () => null }));
vi.mock('@/hooks/useContract', () => ({
  useContract: () => ({
    ...mocks, isReady: true, contractAddress: '0x3333333333333333333333333333333333333333', rpcUrl: 'http://localhost:8545',
    captureSession: () => ({ provider: {}, fullAddress: '0x1111111111111111111111111111111111111111', chainId: 1 }),
  }),
}));

const weth = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2';
const dai = '0x6B175474E89094C44Da98b954EedeAC495271d0F';
const ray = BigInt(10) ** BigInt(27);
const order = (id: number, isBuy: boolean) => ({
  id, isBuy, active: true, maker: isBuy ? '0x1111111111111111111111111111111111111111' : '0x2222222222222222222222222222222222222222',
  tokenIn: isBuy ? dai : weth, tokenOut: isBuy ? weth : dai,
  amountIn: BigInt(10) ** BigInt(18), remainingIn: BigInt(10) ** BigInt(18), startPrice: ray,
  slope: BigInt(0), minPrice: BigInt(0), maxPrice: BigInt(0), createdAt: 1, expiry: 0,
});

const rejected = { txHash: null, error: 'User rejected the request', failureStage: 'send', errorCode: 4001 };
const submitted = { txHash: '0x1234567890', error: null };
const retryButton = { name: /retry match.*buy #1.*sell #2/i };

let totalOrders: number;
let missingOrder: number | null;

afterEach(() => {
  vi.useRealTimers();
});

beforeEach(() => {
  vi.resetAllMocks();
  totalOrders = 2;
  missingOrder = null;
  mocks.readContract.mockImplementation(async (method: string, args: number[] = []) => {
    if (method === 'getOrder' && args[0] === missingOrder) return { data: null, error: 'RPC failed' };
    return {
      data: method === 'totalOrders' ? BigInt(totalOrders) : method === 'paused' ? false : order(args[0], args[0] === 1),
      error: null,
    };
  });
  mocks.readERC20.mockResolvedValue({ data: BigInt(10) ** BigInt(18), error: null });
  mocks.fetchEvents.mockResolvedValue({ data: [], error: null });
  mocks.writeContract.mockResolvedValue(rejected);
});

describe('automatic match recovery', () => {
  it.each(['rejected', 'confirmed'])('completes a manual retry when it is %s', async (outcome) => {
    const pending = deferred();
    mocks.writeContract.mockResolvedValueOnce(rejected).mockReturnValueOnce(pending.promise);
    render(<DashboardPage />);
    fireEvent.click(await screen.findByRole('button', retryButton, { timeout: 3000 }));
    expect(mocks.writeContract).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('button', retryButton)).toBeNull();
    expect(screen.getByText(/executing match on-chain/i)).toBeTruthy();

    if (outcome === 'confirmed') {
      totalOrders = 0;
      mocks.waitForReceipt.mockResolvedValue({ status: 'success', error: null });
      pending.resolve(submitted);
      await screen.findByText(/orders matched on-chain/i);
      await waitFor(() => expect(screen.queryByText(/crossing match opportunity/i)).toBeNull());
      expect(screen.queryByRole('button', retryButton)).toBeNull();
      expect(screen.queryByText(/match attempt failed/i)).toBeNull();
    } else {
      pending.resolve(rejected);
      expect(await screen.findByRole('button', retryButton, { timeout: 3000 })).toHaveProperty('disabled', false);
    }
    expect(screen.queryByText(/executing match on-chain/i)).toBeNull();
    expect(mocks.writeContract).toHaveBeenCalledTimes(2);
  });

  it.each(['rejection', 'timeout'])('preserves the %s guard across a failed order read', async (outcome) => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    if (outcome === 'timeout') {
      mocks.writeContract.mockResolvedValue(submitted);
      mocks.waitForReceipt.mockResolvedValue({ status: 'timeout', error: 'Timed out' });
    }
    render(<DashboardPage />);
    const status = outcome === 'timeout' ? /transaction outcome unknown/i : /match attempt failed/i;
    await screen.findByText(status);
    missingOrder = 2;
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(screen.queryByText(status)).toBeNull();
    missingOrder = null;
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(screen.getByText(status)).toBeTruthy();
    expect(mocks.writeContract).toHaveBeenCalledTimes(1);
  });

  it('blocks retry after an ambiguous send without a hash', async () => {
    mocks.writeContract.mockResolvedValue({ txHash: null, error: 'Disconnected', failureStage: 'send', errorCode: 4900 });
    render(<DashboardPage />);
    await screen.findByText(/check your wallet activity/i);
    expect(screen.queryByRole('button', retryButton)).toBeNull();
    expect(mocks.writeContract).toHaveBeenCalledTimes(1);
  });

  it('allows retry after a preparation failure', async () => {
    mocks.writeContract.mockResolvedValue({ txHash: null, error: 'Encoding failed', failureStage: 'prepare' });
    render(<DashboardPage />);
    expect(await screen.findByRole('button', retryButton, { timeout: 3000 })).toBeTruthy();
  });

  it('exposes retry and transaction links beyond the first five pairs', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    totalOrders = 8;
    mocks.writeContract.mockImplementation(async (_method: string, [, sell]: number[]) => sell === 8 ? submitted : rejected);
    mocks.waitForReceipt.mockResolvedValue({ status: 'timeout', error: 'Timed out' });
    render(<DashboardPage />);
    await screen.findByRole('button', { name: /show all matches/i });
    // Give the automatic loop one price tick per remaining pair.
    for (let i = 0; i < 6; i++) {
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    }
    expect(screen.queryByRole('button', { name: /retry match.*sell #7/i })).toBeNull();
    expect(screen.queryByRole('link', { name: /0x12345678/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /show all matches/i }));
    expect(screen.getByRole('button', { name: /retry match.*sell #7/i })).toBeTruthy();
    expect(screen.getByRole('link', { name: /0x12345678/i }).getAttribute('href')).toContain(submitted.txHash);
    expect(mocks.writeContract).toHaveBeenCalledTimes(7);
  });

  it('offers a retry after a confirmed revert', async () => {
    mocks.writeContract.mockResolvedValue(submitted);
    mocks.waitForReceipt.mockResolvedValue({ status: 'reverted', error: 'Transaction reverted on-chain' });
    render(<DashboardPage />);
    expect(await screen.findByRole('button', { name: /retry match.*buy #1.*sell #2/i })).toBeTruthy();
    expect(mocks.writeContract).toHaveBeenCalledTimes(1);
  });

  it('does not offer a retry while a submitted transaction has an unknown outcome', async () => {
    mocks.writeContract.mockResolvedValue(submitted);
    mocks.waitForReceipt.mockResolvedValue({ status: 'timeout', error: 'Timed out waiting for transaction confirmation' });
    render(<DashboardPage />);
    await screen.findByText(/match not confirmed/i);
    expect(screen.queryByRole('button', { name: /retry match/i })).toBeNull();
    expect(screen.getByText(/check transaction status before retrying/i)).toBeTruthy();
    expect(mocks.writeContract).toHaveBeenCalledTimes(1);
  });
});
