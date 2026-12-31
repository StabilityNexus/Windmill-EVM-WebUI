import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { INJECTED_WALLET_ID, WALLET_SESSION_KEY } from '@/context/WalletContext';
import {
  ACCOUNT_A,
  ACCOUNT_B,
  COINBASE,
  METAMASK,
  MockProvider,
  announceWallet,
  deferred,
  settle,
} from '../helpers/mockWallet';
import { openModal, renderModal, renderWallet, sessionText, walletButton } from '../helpers/render';

async function connected(id: string) {
  const view = renderWallet();
  await waitFor(() => {
    expect(view.result.current.wallet.walletOptions.find((w) => w.id === id)?.installed).toBe(true);
  });
  await act(() => view.result.current.wallet.connectWallet(id));
  expect(view.result.current.wallet.isConnected).toBe(true);
  return view;
}

describe('C. Disconnection and session restoration', () => {
  it('Test 17: disconnecting clears provider, account, signer and listeners', async () => {
    const metamask = announceWallet(new MockProvider(), METAMASK);
    const { result } = await connected('io.metamask');

    act(() => result.current.wallet.disconnectWallet());

    expect(result.current.wallet.isConnected).toBe(false);
    expect(result.current.wallet.fullAddress).toBeNull();
    expect(result.current.wallet.address).toBeNull();
    expect(result.current.wallet.chainId).toBeNull();
    expect(result.current.wallet.provider).toBeNull();
    expect(result.current.contract.captureSession()).toBeNull();
    expect(metamask.listenerCount()).toBe(0);
    expect(localStorage.getItem(WALLET_SESSION_KEY)).toBeNull();

    const { txHash, error } = await result.current.contract.writeContract('cancelOrder', [1]);
    expect(txHash).toBeNull();
    expect(error).toBeTruthy();
    expect(metamask.callsTo('eth_sendTransaction')).toHaveLength(0);
  });

  it('Test 18: refreshing after disconnect does not reconnect the still-authorized wallet', async () => {
    const metamask = announceWallet(new MockProvider(), METAMASK);
    window.ethereum = metamask;
    const first = await connected('io.metamask');
    act(() => first.result.current.wallet.disconnectWallet());
    first.unmount();

    const { result } = renderWallet();
    await act(() => settle());

    expect(result.current.wallet.isConnected).toBe(false);
    expect(result.current.wallet.provider).toBeNull();
    expect(metamask.callsTo('eth_requestAccounts')).toHaveLength(1);
  });

  it('Test 19: refreshing while connected restores the same wallet without a new prompt', async () => {
    const metamask = announceWallet(new MockProvider({ accounts: [ACCOUNT_A], authorized: true }), METAMASK);
    const coinbase = announceWallet(new MockProvider({ accounts: [ACCOUNT_B], authorized: true }), COINBASE);
    window.ethereum = coinbase;
    localStorage.setItem(WALLET_SESSION_KEY, 'io.metamask');

    const { result } = renderWallet();

    await waitFor(() => expect(result.current.wallet.isConnected).toBe(true));
    expect(result.current.wallet.provider).toBe(metamask);
    expect(result.current.wallet.fullAddress).toBe(ACCOUNT_A);
    expect(metamask.callsTo('eth_requestAccounts')).toHaveLength(0);
    expect(coinbase.request).not.toHaveBeenCalled();
  });

  it.each([
    ['an EIP-6963 wallet', 'io.metamask'],
    ['the legacy browser wallet', INJECTED_WALLET_ID],
  ])('Test 20: when %s used last time is gone, no other wallet is connected', async (_label, savedId) => {
    const coinbase = announceWallet(new MockProvider({ authorized: true }), COINBASE);
    if (savedId === 'io.metamask') window.ethereum = coinbase;
    localStorage.setItem(WALLET_SESSION_KEY, savedId);

    const { result } = renderWallet();
    await act(() => settle());

    expect(result.current.wallet.isConnected).toBe(false);
    expect(coinbase.request).not.toHaveBeenCalled();
  });

  it('Test 21: a late connect response after disconnect does not bring the session back', async () => {
    const pending = deferred<unknown>();
    const metamask = announceWallet(new MockProvider({ authorized: true }), METAMASK);
    metamask.respond('eth_requestAccounts', () => pending.promise);
    const { result } = renderWallet();
    await waitFor(() => expect(result.current.wallet.hasWallet).toBe(true));

    let connecting!: Promise<void>;
    act(() => {
      connecting = result.current.wallet.connectWallet('io.metamask');
    });
    act(() => result.current.wallet.disconnectWallet());
    await act(async () => {
      pending.resolve([ACCOUNT_A]);
      await connecting;
    });

    expect(result.current.wallet.isConnected).toBe(false);
    expect(result.current.wallet.isConnecting).toBe(false);
    expect(result.current.wallet.provider).toBeNull();
    expect(metamask.listenerCount()).toBe(0);
    expect(localStorage.getItem(WALLET_SESSION_KEY)).toBeNull();
  });

  it('does not restore a legacy Browser Wallet onto whoever now owns window.ethereum', async () => {
    const other = new MockProvider({ accounts: [ACCOUNT_B], authorized: true });
    window.ethereum = other;
    localStorage.setItem(WALLET_SESSION_KEY, INJECTED_WALLET_ID);

    const { result } = renderWallet();
    await act(() => settle());

    expect(result.current.wallet.isConnected).toBe(false);
    expect(result.current.wallet.provider).toBeNull();
    expect(other.request).not.toHaveBeenCalled();
    expect(localStorage.getItem(WALLET_SESSION_KEY)).toBeNull();
  });

  it('does not let a pending restore finish after the user picks an unavailable wallet', async () => {
    const restoreAccounts = deferred<unknown>();
    const metamask = announceWallet(new MockProvider({ authorized: true }), METAMASK);
    metamask.respond('eth_accounts', () => restoreAccounts.promise);
    localStorage.setItem(WALLET_SESSION_KEY, 'io.metamask');

    const { result } = renderWallet();
    await waitFor(() => expect(metamask.callsTo('eth_accounts').length).toBeGreaterThan(0));

    await act(() => result.current.wallet.connectWallet('me.rainbow'));
    expect(result.current.wallet.walletError).toMatch(/Rainbow is not installed/);

    await act(async () => {
      restoreAccounts.resolve([ACCOUNT_A]);
      await settle(50);
    });

    expect(result.current.wallet.isConnected).toBe(false);
    expect(result.current.wallet.provider).toBeNull();
    expect(metamask.listenerCount()).toBe(0);
  });

  it('does not let a pending restore finish after the user clicks an uninstalled wallet', async () => {
    const restoreAccounts = deferred<unknown>();
    const metamask = announceWallet(new MockProvider({ authorized: true }), METAMASK);
    metamask.respond('eth_accounts', () => restoreAccounts.promise);
    localStorage.setItem(WALLET_SESSION_KEY, 'io.metamask');

    renderModal();
    await waitFor(() => expect(metamask.callsTo('eth_accounts').length).toBeGreaterThan(0));

    openModal();
    fireEvent.click(walletButton('Rainbow'));
    expect(screen.getByRole('alert').textContent).toContain('Rainbow is not installed in this browser');

    await act(async () => {
      restoreAccounts.resolve([ACCOUNT_A]);
      await settle(50);
    });

    expect(sessionText()).toBe('disconnected');
    expect(screen.getByRole('dialog', { name: 'Connect a Wallet' })).toBeTruthy();
    expect(metamask.listenerCount()).toBe(0);
  });

  it('Test 22: a manual wallet choice wins over a restore that is still running', async () => {
    const restoreAccounts = deferred<unknown>();
    const metamask = announceWallet(new MockProvider({ authorized: true }), METAMASK);
    metamask.respond('eth_accounts', () => restoreAccounts.promise);
    const coinbase = announceWallet(new MockProvider({ accounts: [ACCOUNT_B] }), COINBASE);
    localStorage.setItem(WALLET_SESSION_KEY, 'io.metamask');

    const { result } = renderWallet();
    await waitFor(() => expect(metamask.callsTo('eth_accounts').length).toBeGreaterThan(0));

    await act(() => result.current.wallet.connectWallet('com.coinbase.wallet'));
    await act(async () => {
      restoreAccounts.resolve([ACCOUNT_A]);
      await settle(50);
    });

    expect(result.current.wallet.provider).toBe(coinbase);
    expect(result.current.wallet.fullAddress).toBe(ACCOUNT_B);
    expect(metamask.listenerCount()).toBe(0);
    expect(localStorage.getItem(WALLET_SESSION_KEY)).toBe('com.coinbase.wallet');
  });

  describe('Test 23: session storage failures', () => {
    it.each(['not a wallet id!', '{"rdns":1}', '', 'javascript:alert(1)'])(
      'discards the invalid saved value %j and restores nothing',
      async (value) => {
        const legacy = new MockProvider({ authorized: true });
        window.ethereum = legacy;
        localStorage.setItem(WALLET_SESSION_KEY, value);

        const { result } = renderWallet();
        await act(() => settle());

        expect(result.current.wallet.isConnected).toBe(false);
        expect(legacy.request).not.toHaveBeenCalled();
        expect(localStorage.getItem(WALLET_SESSION_KEY)).toBeNull();
      }
    );

    it('restores nothing for a well-formed id of a wallet that is not installed', async () => {
      const legacy = new MockProvider({ authorized: true });
      window.ethereum = legacy;
      localStorage.setItem(WALLET_SESSION_KEY, 'io.notinstalled');

      const { result } = renderWallet();
      await act(() => settle());

      expect(result.current.wallet.isConnected).toBe(false);
      expect(legacy.request).not.toHaveBeenCalled();
    });

    it('keeps working when storage access throws', async () => {
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('SecurityError');
      });
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('QuotaExceededError');
      });
      const metamask = announceWallet(new MockProvider({ authorized: true }), METAMASK);

      const { result } = renderWallet();
      await act(() => settle());
      expect(result.current.wallet.isConnected).toBe(false);

      await act(() => result.current.wallet.connectWallet('io.metamask'));
      expect(result.current.wallet.isConnected).toBe(true);
      expect(result.current.wallet.provider).toBe(metamask);
    });
  });
});
