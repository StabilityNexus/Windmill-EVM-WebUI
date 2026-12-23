import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { INJECTED_WALLET_ID } from '@/context/WalletContext';
import {
  ACCOUNT_A,
  ACCOUNT_B,
  COINBASE,
  METAMASK,
  MockProvider,
  PHANTOM,
  RABBY,
  announceWallet,
  settle,
} from '../helpers/mockWallet';
import { openModal, queryWalletButtons, renderModal, renderWallet, sessionText, walletButton } from '../helpers/render';

describe('A. Wallet discovery and availability', () => {
  it.each([
    ['MetaMask', 'https://metamask.io/download/'],
    ['Coinbase Wallet', 'https://www.coinbase.com/wallet/downloads'],
    ['Rainbow', 'https://rainbow.me/download'],
  ])('Test 01: with no wallets installed, selecting %s shows its install message', (name, url) => {
    renderModal();
    openModal();

    expect(screen.queryByRole('button', { name: /^Browser Wallet/ })).toBeNull();
    fireEvent.click(walletButton(name));

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain(`${name} is not installed in this browser`);
    expect(within(alert).getByRole('link', { name: `Install ${name}` }).getAttribute('href')).toBe(url);
    expect(sessionText()).toBe('disconnected');
  });

  it('Test 02: a single installed wallet is discovered, shown and connectable', async () => {
    const metamask = announceWallet(new MockProvider(), METAMASK);
    const { result } = renderWallet();

    await waitFor(() => {
      expect(result.current.wallet.walletOptions.find((w) => w.id === 'io.metamask')?.installed).toBe(true);
    });
    expect(result.current.wallet.hasWallet).toBe(true);

    await act(() => result.current.wallet.connectWallet('io.metamask'));

    expect(result.current.wallet.isConnected).toBe(true);
    expect(result.current.wallet.fullAddress).toBe(ACCOUNT_A);
    expect(result.current.wallet.provider).toBe(metamask);
  });

  it('Test 03: multiple installed wallets are all discovered and individually connectable', async () => {
    const wallets = {
      'io.metamask': announceWallet(new MockProvider({ accounts: [ACCOUNT_A] }), METAMASK),
      'com.coinbase.wallet': announceWallet(new MockProvider({ accounts: [ACCOUNT_B] }), COINBASE),
      'io.rabby': announceWallet(new MockProvider({ accounts: [ACCOUNT_A] }), RABBY),
    };
    const { result } = renderWallet();

    await waitFor(() => {
      const installed = result.current.wallet.walletOptions.filter((w) => w.installed).map((w) => w.id);
      expect(installed).toEqual(expect.arrayContaining(Object.keys(wallets)));
    });

    for (const [id, provider] of Object.entries(wallets)) {
      await act(() => result.current.wallet.connectWallet(id));
      expect(result.current.wallet.provider).toBe(provider);
      expect(provider.callsTo('eth_requestAccounts')).toHaveLength(1);
    }
  });

  it('Test 04: selecting an uninstalled wallet never opens another installed wallet', async () => {
    const rabby = announceWallet(new MockProvider(), RABBY);
    window.ethereum = rabby;
    renderModal();
    openModal();

    fireEvent.click(await waitFor(() => walletButton('Coinbase Wallet')));
    await settle();

    expect(screen.getByRole('alert').textContent).toContain('Coinbase Wallet is not installed');
    expect(rabby.request).not.toHaveBeenCalled();
    expect(sessionText()).toBe('disconnected');
  });

  it('Test 05: Phantom, Rabby and unknown EIP-6963 wallets are discovered without hardcoding', async () => {
    const phantom = announceWallet(new MockProvider(), PHANTOM);
    announceWallet(new MockProvider(), RABBY);
    announceWallet(new MockProvider(), { rdns: 'com.example.wallet', name: 'Example Wallet' });
    renderModal();
    openModal();

    await waitFor(() => walletButton('Phantom'));
    expect(walletButton('Rabby Wallet').textContent).toContain('Detected in this browser');
    expect(walletButton('Example Wallet').textContent).toContain('Detected in this browser');

    fireEvent.click(walletButton('Phantom'));
    await waitFor(() => expect(sessionText()).toBe(ACCOUNT_A));
    expect(phantom.callsTo('eth_requestAccounts')).toHaveLength(1);
  });

  it('Test 06: repeated announcements and predefined entries never create duplicates', async () => {
    const metamask = new MockProvider();
    announceWallet(metamask, METAMASK);
    announceWallet(metamask, METAMASK);
    announceWallet(metamask, { ...METAMASK, uuid: 'another-uuid-same-provider' });
    const rabby = new MockProvider();
    announceWallet(rabby, RABBY);
    announceWallet(rabby, RABBY);
    window.ethereum = metamask;

    const { result } = renderWallet();
    await waitFor(() => expect(result.current.wallet.walletOptions.some((w) => w.id === 'io.rabby')).toBe(true));
    act(() => result.current.wallet.refreshWallets());
    act(() => result.current.wallet.refreshWallets());

    const ids = result.current.wallet.walletOptions.map((w) => w.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.filter((id) => id === 'io.metamask')).toHaveLength(1);
    expect(ids).not.toContain(INJECTED_WALLET_ID);
  });

  it('Test 07: a wallet that announces after startup is still detected', async () => {
    const { result } = renderWallet();
    await act(() => settle());
    expect(result.current.wallet.walletOptions.some((w) => w.id === 'io.rabby')).toBe(false);

    const rabby = new MockProvider();
    act(() => {
      announceWallet(rabby, RABBY);
    });

    await waitFor(() => expect(result.current.wallet.walletOptions.some((w) => w.id === 'io.rabby')).toBe(true));
    await act(() => result.current.wallet.connectWallet('io.rabby'));
    expect(result.current.wallet.provider).toBe(rabby);
  });

  describe('Test 08: legacy providers', () => {
    it('offers an unclaimed window.ethereum as a neutral Browser Wallet and connects only to it', async () => {
      const legacy = new MockProvider();
      window.ethereum = legacy;
      const { result } = renderWallet();

      await waitFor(() => {
        expect(result.current.wallet.walletOptions.map((w) => w.id)).toContain(INJECTED_WALLET_ID);
      });
      expect(result.current.wallet.walletOptions.find((w) => w.id === 'io.metamask')?.installed).toBe(false);

      await act(() => result.current.wallet.connectWallet(INJECTED_WALLET_ID));
      expect(result.current.wallet.provider).toBe(legacy);
    });

    it('does not list window.ethereum twice when an announced wallet owns it', async () => {
      const metamask = announceWallet(new MockProvider(), METAMASK);
      window.ethereum = metamask;
      const { result } = renderWallet();

      await waitFor(() => {
        expect(result.current.wallet.walletOptions.find((w) => w.id === 'io.metamask')?.installed).toBe(true);
      });
      expect(result.current.wallet.walletOptions.map((w) => w.id)).not.toContain(INJECTED_WALLET_ID);
    });

    it('keeps an unrelated legacy provider separate from announced wallets', async () => {
      announceWallet(new MockProvider(), RABBY);
      const legacy = new MockProvider();
      window.ethereum = legacy;
      const { result } = renderWallet();

      await waitFor(() => {
        expect(result.current.wallet.walletOptions.map((w) => w.id)).toEqual(
          expect.arrayContaining(['io.rabby', INJECTED_WALLET_ID])
        );
      });
      await act(() => result.current.wallet.connectWallet('io.metamask'));

      expect(result.current.wallet.walletError).toContain('MetaMask is not installed');
      expect(legacy.request).not.toHaveBeenCalled();
    });
  });

  it('Test 33: malformed EIP-6963 announcements are ignored without breaking discovery', async () => {
    const good = announceWallet(new MockProvider(), RABBY);
    const { result } = renderWallet();
    await waitFor(() => expect(result.current.wallet.walletOptions.some((w) => w.id === 'io.rabby')).toBe(true));
    const optionCount = result.current.wallet.walletOptions.length;

    const provider = new MockProvider();
    const malformed: unknown[] = [
      null,
      'not an object',
      { provider },
      { info: { uuid: 'u1', name: 'No Provider', rdns: 'com.noprovider' } },
      { info: { uuid: 'u2', name: 'Bad Provider', rdns: 'com.badprovider' }, provider: { request: 'nope' } },
      { info: { uuid: 'u3', name: 'Bad Rdns', rdns: 'not a domain' }, provider },
      { info: { uuid: 'u4', name: '   ', rdns: 'com.emptyname' }, provider },
      { info: { uuid: 42, name: 'Bad Uuid', rdns: 'com.baduuid' }, provider },
    ];
    act(() => {
      for (const detail of malformed) {
        window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail }));
      }
      window.dispatchEvent(
        new CustomEvent('eip6963:announceProvider', {
          detail: {
            info: { uuid: 'u5', name: 'Script Icon', rdns: 'com.scripticon', icon: 'javascript:alert(1)' },
            provider: new MockProvider(),
          },
        })
      );
    });

    const options = result.current.wallet.walletOptions;
    expect(options).toHaveLength(optionCount + 1);
    expect(options.find((w) => w.id === 'com.scripticon')?.icon).toBeNull();
    await act(() => result.current.wallet.connectWallet('io.rabby'));
    expect(result.current.wallet.provider).toBe(good);
  });

  it('Test 34: reopening the modal adds no duplicates, listeners or connection requests', async () => {
    const addSpy = vi.spyOn(window, 'addEventListener');
    const metamask = announceWallet(new MockProvider(), METAMASK);
    const rabby = announceWallet(new MockProvider(), RABBY);
    renderModal();

    for (let i = 0; i < 5; i += 1) {
      openModal();
      await waitFor(() => walletButton('Rabby Wallet'));
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      expect(screen.queryByRole('dialog')).toBeNull();
    }
    openModal();

    expect(queryWalletButtons('MetaMask')).toHaveLength(1);
    expect(queryWalletButtons('Rabby Wallet')).toHaveLength(1);
    expect(addSpy.mock.calls.filter(([type]) => type === 'eip6963:announceProvider')).toHaveLength(1);
    expect(metamask.request).not.toHaveBeenCalled();
    expect(rabby.request).not.toHaveBeenCalled();
    expect(metamask.listenerCount() + rabby.listenerCount()).toBe(0);
  });
});
