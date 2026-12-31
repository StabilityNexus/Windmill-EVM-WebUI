import React from 'react';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { WalletProvider, useWallet } from '@/context/WalletContext';
import { useContract } from '@/hooks/useContract';
import { DEFAULT_CHAIN_ID, SUPPORTED_CHAINS } from '@/lib/contractConfig';
import { WALLET_MESSAGES } from '@/utils/constants';
import Navbar from '@/components/layout/Navbar';
import WalletModal from '@/components/wallet/WalletModal';
import {
  ACCOUNT_A,
  ACCOUNT_B,
  ACCOUNT_C,
  COINBASE,
  LOCALHOST,
  METAMASK,
  MockProvider,
  RABBY,
  SEPOLIA,
  announceWallet,
  deferred,
} from '../helpers/mockWallet';

function renderSession() {
  return renderHook(() => ({ wallet: useWallet(), contract: useContract() }), { wrapper: WalletProvider });
}

async function connectedTo(id: string) {
  const view = renderSession();
  await waitFor(() => {
    expect(view.result.current.wallet.walletOptions.find((w) => w.id === id)?.installed).toBe(true);
  });
  await act(() => view.result.current.wallet.connectWallet(id));
  expect(view.result.current.wallet.isConnected).toBe(true);
  return view;
}

async function expectWritesBlocked(view: Awaited<ReturnType<typeof connectedTo>>, wallet: MockProvider) {
  const { contract } = view.result.current;
  expect(contract.captureSession()).toBeNull();
  expect((await contract.writeContract('cancelOrder', [1])).txHash).toBeNull();
  expect((await contract.approveERC20(ACCOUNT_C, ACCOUNT_C, '1')).txHash).toBeNull();
  expect(wallet.callsTo('eth_sendTransaction')).toHaveLength(0);
}

describe('D. Account and network management', () => {
  it('Test 24: an account change on the active wallet updates address and signer', async () => {
    const metamask = announceWallet(new MockProvider({ accounts: [ACCOUNT_A] }), METAMASK);
    const view = await connectedTo('io.metamask');

    metamask.accounts = [ACCOUNT_B];
    act(() => metamask.emit('accountsChanged', [ACCOUNT_B]));

    expect(view.result.current.wallet.fullAddress).toBe(ACCOUNT_B);
    expect(view.result.current.wallet.address).toBe('0xbbbb...bbbb');
    expect(view.result.current.contract.captureSession()?.fullAddress).toBe(ACCOUNT_B);

    await view.result.current.contract.writeContract('cancelOrder', [1]);
    expect(metamask.callsTo('eth_sendTransaction')[0][0].params?.[0]).toMatchObject({ from: ACCOUNT_B });
  });

  it('Test 25: events from inactive wallets never touch the active session', async () => {
    const metamask = announceWallet(new MockProvider({ accounts: [ACCOUNT_A] }), METAMASK);
    const coinbase = announceWallet(new MockProvider({ accounts: [ACCOUNT_B], chainId: LOCALHOST }), COINBASE);
    const rabby = announceWallet(new MockProvider(), RABBY);
    const view = await connectedTo('io.metamask');
    await act(() => view.result.current.wallet.connectWallet('com.coinbase.wallet'));

    act(() => {
      for (const inactive of [metamask, rabby]) {
        inactive.emit('accountsChanged', [ACCOUNT_C]);
        inactive.emit('accountsChanged', []);
        inactive.emit('chainChanged', '0x1');
        inactive.emit('disconnect', { code: 4900 });
      }
    });

    const { wallet } = view.result.current;
    expect(wallet.isConnected).toBe(true);
    expect(wallet.provider).toBe(coinbase);
    expect(wallet.fullAddress).toBe(ACCOUNT_B);
    expect(wallet.chainId).toBe(31337);
  });

  it('Test 26: locking or revoking access invalidates the session and blocks writes', async () => {
    const metamask = announceWallet(new MockProvider({ accounts: [ACCOUNT_A] }), METAMASK);
    const view = await connectedTo('io.metamask');

    metamask.accounts = [];
    act(() => metamask.emit('accountsChanged', []));

    expect(view.result.current.wallet.isConnected).toBe(false);
    expect(view.result.current.wallet.fullAddress).toBeNull();
    await expectWritesBlocked(view, metamask);

    metamask.accounts = [ACCOUNT_A];
    act(() => metamask.emit('accountsChanged', [ACCOUNT_A]));
    expect(view.result.current.wallet.isConnected).toBe(true);
    await waitFor(() => expect(view.result.current.contract.captureSession()?.provider).toBe(metamask));
  });

  it('Test 27: a network change updates chain id, network name and contract config', async () => {
    const metamask = announceWallet(new MockProvider({ chainId: SEPOLIA }), METAMASK);
    const view = await connectedTo('io.metamask');
    expect(view.result.current.contract.contractAddress).toBe(SUPPORTED_CHAINS[11155111].contractAddress);

    metamask.chainId = LOCALHOST;
    act(() => metamask.emit('chainChanged', LOCALHOST));

    expect(view.result.current.wallet.chainId).toBe(31337);
    expect(view.result.current.wallet.network).toBe('Localhost');
    expect(view.result.current.contract.contractAddress).toBe(SUPPORTED_CHAINS[31337].contractAddress);
    expect(view.result.current.contract.captureSession()?.chainId).toBe(31337);
  });

  it('ignores a delayed eth_chainId response after a newer network change', async () => {
    const staleChain = deferred<unknown>();
    const metamask = announceWallet(new MockProvider({ chainId: SEPOLIA }), METAMASK);
    const view = await connectedTo('io.metamask');
    await waitFor(() => expect(view.result.current.wallet.chainId).toBe(11155111));

    metamask.respond('eth_chainId', () => staleChain.promise);
    metamask.accounts = [ACCOUNT_A];
    act(() => metamask.emit('accountsChanged', [ACCOUNT_A]));
    await waitFor(() => expect(metamask.callsTo('eth_chainId').length).toBeGreaterThan(0));

    metamask.chainId = LOCALHOST;
    act(() => metamask.emit('chainChanged', LOCALHOST));
    expect(view.result.current.wallet.chainId).toBe(31337);

    await act(async () => {
      staleChain.resolve(SEPOLIA);
    });

    expect(view.result.current.wallet.chainId).toBe(31337);
    expect(view.result.current.wallet.network).toBe('Localhost');
  });

  describe('Test 28: network switching', () => {
    it('sends the switch only to the active wallet and trusts the chain it reports', async () => {
      const metamask = announceWallet(new MockProvider({ chainId: SEPOLIA }), METAMASK);
      const coinbase = announceWallet(new MockProvider(), COINBASE);
      window.ethereum = coinbase;
      const view = await connectedTo('io.metamask');

      act(() => view.result.current.wallet.switchNetwork('Localhost'));

      await waitFor(() => expect(view.result.current.wallet.chainId).toBe(31337));
      expect(metamask.callsTo('wallet_switchEthereumChain')[0][0].params).toEqual([{ chainId: LOCALHOST }]);
      expect(coinbase.request).not.toHaveBeenCalled();
    });

    it('keeps the current chain and sets walletError when the user rejects the switch', async () => {
      const metamask = announceWallet(new MockProvider({ chainId: SEPOLIA }), METAMASK);
      metamask.respond('wallet_switchEthereumChain', () => Promise.reject({ code: 4001 }));
      const view = await connectedTo('io.metamask');

      await act(() => view.result.current.wallet.switchChain(31337));

      expect(view.result.current.wallet.chainId).toBe(11155111);
      expect(view.result.current.wallet.walletError).toBe(WALLET_MESSAGES.switchRejected);
    });

    it('derives the default network label for display without faking chainId when no wallet exists', async () => {
      const view = renderSession();

      expect(view.result.current.wallet.chainId).toBeNull();
      expect(view.result.current.wallet.isConnected).toBe(false);
      expect(view.result.current.wallet.network).toBe(SUPPORTED_CHAINS[DEFAULT_CHAIN_ID].shortName);
      expect(view.result.current.contract.captureSession()).toBeNull();

      await act(() => view.result.current.wallet.switchChain(31337));
      expect(view.result.current.wallet.chainId).toBeNull();
      expect(view.result.current.wallet.walletError).toBe(WALLET_MESSAGES.noWalletSwitch);

      act(() => view.result.current.wallet.clearWalletError());
      act(() => view.result.current.wallet.switchNetwork('Localhost'));
      expect(view.result.current.wallet.chainId).toBeNull();
      expect(view.result.current.wallet.walletError).toBe(WALLET_MESSAGES.noWalletSwitch);
    });

    it('keeps the actual eth_chainId and sets an error when switch resolves without changing chains', async () => {
      const metamask = announceWallet(new MockProvider({ chainId: SEPOLIA }), METAMASK);
      metamask.respond('wallet_switchEthereumChain', () => null);
      const view = await connectedTo('io.metamask');

      await act(() => view.result.current.wallet.switchChain(31337));

      expect(view.result.current.wallet.chainId).toBe(11155111);
      expect(view.result.current.wallet.walletError).toBe(WALLET_MESSAGES.switchMismatch('Localhost'));
    });

    it('ignores unsupported networks and does nothing while disconnected', async () => {
      const metamask = announceWallet(new MockProvider(), METAMASK);
      const view = renderSession();
      await waitFor(() => expect(view.result.current.wallet.hasWallet).toBe(true));

      await act(() => view.result.current.wallet.switchChain(31337));
      expect(metamask.request).not.toHaveBeenCalled();
      expect(view.result.current.wallet.chainId).toBeNull();
      expect(view.result.current.wallet.walletError).toBe(WALLET_MESSAGES.noConnectedWallet);

      await act(() => view.result.current.wallet.connectWallet('io.metamask'));
      expect(view.result.current.wallet.walletError).toBeNull();
      await act(() => view.result.current.wallet.switchChain(999_999));
      expect(view.result.current.wallet.walletError).toBe(WALLET_MESSAGES.unsupportedNetwork);
      act(() => view.result.current.wallet.switchNetwork('Narnia'));
      expect(view.result.current.wallet.walletError).toBe(WALLET_MESSAGES.unsupportedNetwork);
      expect(metamask.callsTo('wallet_switchEthereumChain')).toHaveLength(0);
      expect(view.result.current.wallet.chainId).toBe(11155111);
    });

    it.each([
      ['adds and switches', true, true, false, 31337, null],
      ['adds and switches on follow-up switch', true, false, true, 31337, null],
      ['adds but the wallet stays put', true, false, false, 11155111, WALLET_MESSAGES.addedNotSwitched('Localhost')],
      ['fails to add', false, false, false, 11155111, 'add failed'],
    ])(
      'when the chain is unknown to the wallet and it %s',
      async (_label, addOk, switchesOnAdd, switchesOnRetry, expectedChainId, expectedError) => {
        const metamask = announceWallet(new MockProvider({ chainId: SEPOLIA }), METAMASK);
        let added = false;
        metamask.respond('wallet_switchEthereumChain', () => {
          if (added && switchesOnRetry) {
            metamask.chainId = LOCALHOST;
            return null;
          }
          return Promise.reject({ code: 4902 });
        });
        metamask.respond('wallet_addEthereumChain', () => {
          if (!addOk) return Promise.reject(new Error('add failed'));
          added = true;
          if (switchesOnAdd) metamask.chainId = LOCALHOST;
          return null;
        });
        const view = await connectedTo('io.metamask');

        await act(() => view.result.current.wallet.switchChain(31337));

        expect(metamask.callsTo('wallet_addEthereumChain')[0][0].params?.[0]).toMatchObject({ chainId: LOCALHOST });
        expect(view.result.current.wallet.chainId).toBe(expectedChainId);
        expect(view.result.current.wallet.walletError).toBe(expectedError);
      }
    );

    it('sets an error when adding a chain is rejected by the user', async () => {
      const metamask = announceWallet(new MockProvider({ chainId: SEPOLIA }), METAMASK);
      metamask.respond('wallet_switchEthereumChain', () => Promise.reject({ code: 4902 }));
      metamask.respond('wallet_addEthereumChain', () => Promise.reject({ code: 4001 }));
      const view = await connectedTo('io.metamask');

      await act(() => view.result.current.wallet.switchChain(31337));

      expect(view.result.current.wallet.chainId).toBe(11155111);
      expect(view.result.current.wallet.walletError).toBe(WALLET_MESSAGES.addRejected('Localhost'));
    });

    it('surfaces switch errors in Navbar and clears them on dismiss or chain recovery', async () => {
      const metamask = announceWallet(new MockProvider({ chainId: SEPOLIA }), METAMASK);
      metamask.respond('wallet_switchEthereumChain', () => Promise.reject({ code: 4001 }));
      render(
        <WalletProvider>
          <Navbar />
          <WalletModal />
        </WalletProvider>
      );

      fireEvent.click(screen.getAllByRole('button', { name: 'Connect Wallet' })[0]);
      fireEvent.click(await screen.findByRole('button', { name: /^MetaMask/ }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

      fireEvent.click(screen.getByRole('button', { name: /Sepolia/i }));
      fireEvent.click(screen.getByRole('button', { name: 'Localhost' }));

      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toContain(WALLET_MESSAGES.switchRejected);

      fireEvent.click(screen.getByRole('button', { name: WALLET_MESSAGES.dismissError }));
      expect(screen.queryByRole('alert')).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: /Sepolia/i }));
      fireEvent.click(screen.getByRole('button', { name: 'Localhost' }));
      await screen.findByRole('alert');

      metamask.chainId = LOCALHOST;
      act(() => metamask.emit('chainChanged', LOCALHOST));
      expect(screen.queryByRole('alert')).toBeNull();
    });
  });
});

describe('F. Malformed responses and provider disconnects', () => {
  it.each([
    ['invalid addresses', { accounts: ['not-an-address', 42, '0x123'] }],
    ['a non-array account response', { accounts: { address: ACCOUNT_A } }],
    ['a missing account response', { accounts: null }],
    ['a garbage chain id', { chainId: 'banana' }],
    ['a zero chain id', { chainId: '0x0' }],
    ['a missing chain id', { chainId: null }],
  ])('Test 32: %s never produces a connected session', async (_label, options) => {
    announceWallet(new MockProvider(options), METAMASK);
    const view = renderSession();
    await waitFor(() => expect(view.result.current.wallet.hasWallet).toBe(true));

    await act(() => view.result.current.wallet.connectWallet('io.metamask'));

    expect(view.result.current.wallet.isConnected).toBe(false);
    expect(view.result.current.wallet.walletError).toMatch(/Connection failed/);
  });

  it('Test 32: malformed events on a live session are ignored or treated as no account', async () => {
    const metamask = announceWallet(new MockProvider({ chainId: SEPOLIA }), METAMASK);
    const view = await connectedTo('io.metamask');

    act(() => {
      metamask.emit('chainChanged', 'garbage');
      metamask.emit('chainChanged', undefined);
      metamask.emit('chainChanged', -5);
    });
    expect(view.result.current.wallet.chainId).toBe(11155111);
    expect(view.result.current.wallet.isConnected).toBe(true);

    act(() => metamask.emit('accountsChanged', ['0x123', null]));
    expect(view.result.current.wallet.isConnected).toBe(false);
  });

  it('Test 39: a provider disconnect event stops writes until the user reconnects', async () => {
    const metamask = announceWallet(new MockProvider(), METAMASK);
    const view = await connectedTo('io.metamask');

    act(() => metamask.emit('disconnect', { code: 4900, message: 'Disconnected' }));

    expect(view.result.current.wallet.isConnected).toBe(false);
    await expectWritesBlocked(view, metamask);

    await act(() => view.result.current.wallet.connectWallet('io.metamask'));
    expect(view.result.current.wallet.isConnected).toBe(true);
    expect((await view.result.current.contract.writeContract('cancelOrder', [1])).txHash).not.toBeNull();
    expect(metamask.listenerCount('disconnect')).toBe(1);
  });
});
