import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import DashboardPage from '@/app/dashboard/page';
import { getTokenAddress } from '@/lib/contractConfig';
import { deferred } from '../helpers/mockWallet';

const ACCOUNT = '0x1111111111111111111111111111111111111111';
const SEPOLIA_ID = 11155111;
const LOCAL_ID = 31337;

interface MockWalletState {
  isConnected: boolean;
  fullAddress: string | null;
  chainId: number | null;
  network: string;
}

interface MockContractState {
  isReady: boolean;
  contractAddress: string | null;
  rpcUrl: string | null;
  readContract: ReturnType<typeof vi.fn>;
  fetchEvents: ReturnType<typeof vi.fn>;
  readERC20: ReturnType<typeof vi.fn>;
}

let walletState: MockWalletState;
let contractState: MockContractState;

vi.mock('@/components/wallet/WalletModal', () => ({
  default: () => null,
}));

vi.mock('@/hooks/useKeeperApiAvailable', () => ({
  useKeeperApiAvailable: () => false,
}));

vi.mock('@/context/WalletContext', () => ({
  useWallet: () => ({
    ...walletState,
    setWalletModalOpen: vi.fn(),
  }),
}));

vi.mock('@/hooks/useContract', () => ({
  useContract: () => ({
    ...contractState,
    captureSession: vi.fn(() => null),
    writeContract: vi.fn(),
    waitForReceipt: vi.fn(),
    approveERC20: vi.fn(),
  }),
}));

function makeOnChainOrder(id: number, chainId: number) {
  const tokenIn = getTokenAddress('WETH', chainId)!;
  const tokenOut = getTokenAddress('USDC', chainId)!;
  const ray3000 = (BigInt(3000) * BigInt('1000000000000000000000000000')).toString();
  return {
    id: BigInt(id),
    maker: ACCOUNT,
    isBuy: true,
    active: true,
    tokenIn,
    tokenOut,
    amountIn: BigInt('1000000000000000000'),
    remainingIn: BigInt('1000000000000000000'),
    startPrice: BigInt(ray3000),
    slope: BigInt(0),
    minPrice: BigInt(0),
    maxPrice: BigInt(0),
    createdAt: BigInt(Math.floor(Date.now() / 1000) - 30),
    expiry: BigInt(0),
  };
}

function makeMatchedLog(buyOrderId: number, sellOrderId: number) {
  return {
    args: {
      buyOrderId: BigInt(buyOrderId),
      sellOrderId: BigInt(sellOrderId),
      keeper: ACCOUNT,
      settlementPrice: BigInt('3000000000000000000000000000000'),
      executedQuantity: BigInt('1000000000000000000'),
    },
    transactionHash: '0x' + 'a'.repeat(64),
  };
}

describe('DashboardPage stale orderbook state', () => {
  beforeEach(() => {
    walletState = {
      isConnected: true,
      fullAddress: ACCOUNT,
      chainId: SEPOLIA_ID,
      network: 'Sepolia',
    };

    contractState = {
      isReady: true,
      contractAddress: '0x96dce657ba9bd3db2533bbee0b2e2dbf334232d2',
      rpcUrl: 'https://ethereum-sepolia-rpc.publicnode.com',
      readERC20: vi.fn().mockResolvedValue({ data: BigInt(0), error: null }),
      fetchEvents: vi.fn().mockImplementation(async (eventName: string) => {
        if (eventName === 'OrderMatched') {
          return { data: [makeMatchedLog(1, 2)], error: null };
        }
        return { data: [], error: null };
      }),
      readContract: vi.fn().mockImplementation(async (method: string, args?: unknown[]) => {
        if (method === 'totalOrders') return { data: BigInt(1), error: null };
        if (method === 'paused') return { data: false, error: null };
        if (method === 'getOrder') {
          const orderId = Number(args?.[0] ?? 1);
          return { data: makeOnChainOrder(orderId, SEPOLIA_ID), error: null };
        }
        return { data: null, error: null };
      }),
    };
  });

  it('clears orders when switching to a chain with zero orders', async () => {
    const { rerender } = render(<DashboardPage />);

    await waitFor(() => {
      expect(screen.getByText('#1')).toBeTruthy();
      expect(screen.getByText('My Active Orders (1)')).toBeTruthy();
    });

    walletState = {
      isConnected: true,
      fullAddress: ACCOUNT,
      chainId: LOCAL_ID,
      network: 'Localhost',
    };
    contractState = {
      ...contractState,
      contractAddress: '0xDc64a140Aa3E981100a9becA4E685f962f0cF6C9',
      rpcUrl: 'http://127.0.0.1:8545',
      fetchEvents: vi.fn().mockResolvedValue({ data: [], error: null }),
      readContract: vi.fn().mockImplementation(async (method: string) => {
        if (method === 'totalOrders') return { data: BigInt(0), error: null };
        if (method === 'paused') return { data: false, error: null };
        return { data: null, error: null };
      }),
    };

    rerender(<DashboardPage />);

    await waitFor(() => {
      expect(screen.queryByText('#1')).toBeNull();
      expect(screen.getByText('My Active Orders (0)')).toBeTruthy();
      expect(screen.getByText('0 Total Orders')).toBeTruthy();
    });
  });

  it('clears orders, settled history, and total orders on disconnect', async () => {
    const { rerender } = render(<DashboardPage />);

    await waitFor(() => {
      expect(screen.getByText('#1')).toBeTruthy();
      expect(screen.getByText('Buy #1 ↔ Sell #2')).toBeTruthy();
    });

    walletState = {
      isConnected: false,
      fullAddress: null,
      chainId: null,
      network: 'Sepolia',
    };
    contractState = {
      ...contractState,
      isReady: false,
    };

    rerender(<DashboardPage />);

    await waitFor(() => {
      expect(screen.queryByText('#1')).toBeNull();
      expect(screen.queryByText('Buy #1 ↔ Sell #2')).toBeNull();
      expect(screen.queryByText(/Total Orders/)).toBeNull();
    });
  });

  it('ignores out-of-order responses from an earlier chain after switching chains', async () => {
    const slowChainTotal = deferred<{ data: unknown; error: string | null }>();

    contractState = {
      ...contractState,
      fetchEvents: vi.fn().mockResolvedValue({ data: [], error: null }),
      readContract: vi.fn().mockImplementation(async (method: string) => {
        if (method === 'totalOrders') return slowChainTotal.promise;
        if (method === 'paused') return { data: false, error: null };
        if (method === 'getOrder') return { data: makeOnChainOrder(1, SEPOLIA_ID), error: null };
        return { data: null, error: null };
      }),
    };

    const { rerender } = render(<DashboardPage />);

    walletState = {
      isConnected: true,
      fullAddress: ACCOUNT,
      chainId: LOCAL_ID,
      network: 'Localhost',
    };
    contractState = {
      ...contractState,
      contractAddress: '0xDc64a140Aa3E981100a9becA4E685f962f0cF6C9',
      rpcUrl: 'http://127.0.0.1:8545',
      fetchEvents: vi.fn().mockResolvedValue({ data: [], error: null }),
      readContract: vi.fn().mockImplementation(async (method: string, args?: unknown[]) => {
        if (method === 'totalOrders') return { data: BigInt(1), error: null };
        if (method === 'paused') return { data: false, error: null };
        if (method === 'getOrder') {
          const id = Number(args?.[0] ?? 99);
          return { data: makeOnChainOrder(id === 1 ? 99 : id, LOCAL_ID), error: null };
        }
        return { data: null, error: null };
      }),
    };

    rerender(<DashboardPage />);

    await waitFor(() => {
      expect(screen.getByText('#99')).toBeTruthy();
    });

    await act(async () => {
      slowChainTotal.resolve({ data: BigInt(5), error: null });
      await Promise.resolve();
    });

    expect(screen.getByText('#99')).toBeTruthy();
    expect(screen.getByText('1 Total Orders')).toBeTruthy();
    expect(screen.queryByText('5 Total Orders')).toBeNull();
  });
});

