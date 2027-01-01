import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import KeepersPage from '@/app/keepers/page';
import { deferred } from '../helpers/mockWallet';

interface MockContractState {
  isReady: boolean;
  readContract: ReturnType<typeof vi.fn>;
  fetchEvents: ReturnType<typeof vi.fn>;
}

let contractState: MockContractState;

vi.mock('@/components/wallet/WalletModal', () => ({
  default: () => null,
}));

vi.mock('@/hooks/useKeeperApiAvailable', () => ({
  useKeeperApiAvailable: () => false,
}));

vi.mock('@/hooks/useContract', () => ({
  useContract: () => contractState,
}));

function statValue(label: string): string | null | undefined {
  return screen.getByText(label).previousElementSibling?.textContent;
}

function makeMatchedEvent(buyOrderId: number, sellOrderId: number) {
  return {
    args: {
      buyOrderId: BigInt(buyOrderId),
      sellOrderId: BigInt(sellOrderId),
      keeper: '0x1111111111111111111111111111111111111111',
    },
  };
}

describe('KeepersPage network state', () => {
  beforeEach(() => {
    contractState = {
      isReady: true,
      readContract: vi.fn().mockResolvedValue({ data: BigInt(12), error: null }),
      fetchEvents: vi.fn().mockResolvedValue({
        data: [makeMatchedEvent(1, 2)],
        error: null,
      }),
    };
  });

  it('resets contract orders, match count, and logs on disconnect', async () => {
    const { rerender } = render(<KeepersPage />);

    await waitFor(() => {
      expect(statValue('Contract Orders')).toBe('12');
      expect(statValue('Matches Settled')).toBe('1');
      expect(screen.getByText('Buy #1 matched Sell #2 on-chain')).toBeTruthy();
    });

    contractState = {
      ...contractState,
      isReady: false,
    };

    rerender(<KeepersPage />);

    await waitFor(() => {
      expect(statValue('Contract Orders')).toBe('0');
      expect(statValue('Matches Settled')).toBe('0');
      expect(screen.queryByText('Buy #1 matched Sell #2 on-chain')).toBeNull();
    });
  });

  it('clears previous network metrics and logs when switching to a chain with zero events', async () => {
    const { rerender } = render(<KeepersPage />);

    await waitFor(() => {
      expect(statValue('Contract Orders')).toBe('12');
      expect(screen.getByText('Buy #1 matched Sell #2 on-chain')).toBeTruthy();
    });

    contractState = {
      isReady: true,
      readContract: vi.fn().mockResolvedValue({ data: BigInt(0), error: null }),
      fetchEvents: vi.fn().mockResolvedValue({ data: [], error: null }),
    };

    rerender(<KeepersPage />);

    await waitFor(() => {
      expect(statValue('Contract Orders')).toBe('0');
      expect(statValue('Matches Settled')).toBe('0');
      expect(screen.queryByText('Buy #1 matched Sell #2 on-chain')).toBeNull();
    });
  });

  it('ignores late responses from an earlier network after switching chains', async () => {
    const slowTotal = deferred<{ data: unknown; error: string | null }>();

    contractState = {
      isReady: true,
      readContract: vi.fn().mockReturnValue(slowTotal.promise),
      fetchEvents: vi.fn().mockResolvedValue({
        data: [makeMatchedEvent(1, 2)],
        error: null,
      }),
    };

    const { rerender } = render(<KeepersPage />);

    contractState = {
      isReady: true,
      readContract: vi.fn().mockResolvedValue({ data: BigInt(3), error: null }),
      fetchEvents: vi.fn().mockResolvedValue({
        data: [makeMatchedEvent(9, 10)],
        error: null,
      }),
    };

    rerender(<KeepersPage />);

    await waitFor(() => {
      expect(statValue('Contract Orders')).toBe('3');
      expect(statValue('Matches Settled')).toBe('1');
      expect(screen.getByText('Buy #9 matched Sell #10 on-chain')).toBeTruthy();
    });

    await act(async () => {
      slowTotal.resolve({ data: BigInt(99), error: null });
      await Promise.resolve();
    });

    expect(statValue('Contract Orders')).toBe('3');
    expect(statValue('Matches Settled')).toBe('1');
    expect(screen.getByText('Buy #9 matched Sell #10 on-chain')).toBeTruthy();
    expect(screen.queryByText('Buy #1 matched Sell #2 on-chain')).toBeNull();
  });
});
