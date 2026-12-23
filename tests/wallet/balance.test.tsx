import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WalletProvider, useWallet } from '@/context/WalletContext';
import DashboardPage from '@/app/dashboard/page';
import {
  ACCOUNT_A,
  ACCOUNT_B,
  METAMASK,
  MockProvider,
  announceWallet,
  deferred,
  encodeTokens,
} from '../helpers/mockWallet';

function ConnectButton() {
  const { connectWallet, isConnected, fullAddress } = useWallet();
  return (
    <>
      <button type="button" onClick={() => void connectWallet('io.metamask')}>
        Connect test wallet
      </button>
      <output aria-label="account">{isConnected ? fullAddress : 'disconnected'}</output>
    </>
  );
}

function balanceText() {
  return screen.getByText('Balance:').parentElement?.textContent ?? '';
}

describe('Stale token balance responses', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('does not let a late balance from the previous account replace the current balance', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: false,
        json: async () => ({}),
      }))
    );

    const staleBalance = deferred<unknown>();
    const metamask = announceWallet(new MockProvider({ accounts: [ACCOUNT_A] }), METAMASK);
    metamask.respond('eth_call', (params) => {
      const data = String((params?.[0] as { data?: string } | undefined)?.data ?? '').toLowerCase();
      if (data.endsWith(ACCOUNT_A.slice(2))) return staleBalance.promise;
      if (data.endsWith(ACCOUNT_B.slice(2))) return encodeTokens(2);
      return '0x' + '0'.repeat(64);
    });

    render(
      <WalletProvider>
        <ConnectButton />
        <DashboardPage />
      </WalletProvider>
    );

    await waitFor(() => screen.getByRole('button', { name: 'Connect test wallet' }));
    await act(async () => {
      screen.getByRole('button', { name: 'Connect test wallet' }).click();
    });
    await waitFor(() => expect(screen.getByLabelText('account').textContent).toBe(ACCOUNT_A));
    await waitFor(() => expect(metamask.callsTo('eth_call').length).toBeGreaterThan(0));

    metamask.accounts = [ACCOUNT_B];
    act(() => metamask.emit('accountsChanged', [ACCOUNT_B]));
    await waitFor(() => expect(screen.getByLabelText('account').textContent).toBe(ACCOUNT_B));
    await waitFor(() => expect(balanceText()).toContain('2 WETH'));

    await act(async () => {
      staleBalance.resolve(encodeTokens(1));
    });

    expect(balanceText()).toContain('2 WETH');
    expect(balanceText()).not.toContain('1 WETH');
  });
});
