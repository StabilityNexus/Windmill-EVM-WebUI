import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { INJECTED_WALLET_ID, WALLET_SESSION_KEY } from '@/context/WalletContext';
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
import { openModal, renderModal, renderWallet, walletButton } from '../helpers/render';

const SESSION_EVENTS = ['accountsChanged', 'chainChanged', 'disconnect'];

async function renderWithWallets(ids: string[]) {
  const view = renderWallet();
  await waitFor(() => {
    const installed = view.result.current.wallet.walletOptions.filter((w) => w.installed).map((w) => w.id);
    expect(installed).toEqual(expect.arrayContaining(ids));
  });
  return view;
}

describe('B. Wallet connection and switching', () => {
  it('Test 09: connection requests go only to the selected provider', async () => {
    const metamask = announceWallet(new MockProvider(), METAMASK);
    const coinbase = announceWallet(new MockProvider({ accounts: [ACCOUNT_B] }), COINBASE);
    const { result } = await renderWithWallets(['io.metamask', 'com.coinbase.wallet']);

    await act(() => result.current.wallet.connectWallet('com.coinbase.wallet'));

    expect(coinbase.callsTo('eth_requestAccounts')).toHaveLength(1);
    expect(metamask.request).not.toHaveBeenCalled();
    expect(result.current.wallet.fullAddress).toBe(ACCOUNT_B);
  });

  it.each([
    ['MetaMask', 'io.metamask'],
    ['Rabby', 'io.rabby'],
  ])('Test 10: selecting %s works no matter which extension owns window.ethereum', async (_name, target) => {
    const metamask = announceWallet(new MockProvider({ accounts: [ACCOUNT_A] }), METAMASK);
    const rabby = announceWallet(new MockProvider({ accounts: [ACCOUNT_B] }), RABBY);
    window.ethereum = target === 'io.metamask' ? rabby : metamask;
    const { result } = await renderWithWallets(['io.metamask', 'io.rabby']);

    await act(() => result.current.wallet.connectWallet(target));

    const [selected, other] = target === 'io.metamask' ? [metamask, rabby] : [rabby, metamask];
    expect(result.current.wallet.provider).toBe(selected);
    expect(other.request).not.toHaveBeenCalled();
  });

  it('Test 11: switching wallets updates provider, account, chain and signer', async () => {
    const metamask = announceWallet(new MockProvider({ accounts: [ACCOUNT_A], chainId: SEPOLIA }), METAMASK);
    const coinbase = announceWallet(new MockProvider({ accounts: [ACCOUNT_B], chainId: LOCALHOST }), COINBASE);
    const { result } = await renderWithWallets(['io.metamask', 'com.coinbase.wallet']);

    await act(() => result.current.wallet.connectWallet('io.metamask'));
    expect(result.current.wallet.chainId).toBe(11155111);

    await act(() => result.current.wallet.connectWallet('com.coinbase.wallet'));
    expect(result.current.wallet.provider).toBe(coinbase);
    expect(result.current.wallet.fullAddress).toBe(ACCOUNT_B);
    expect(result.current.wallet.chainId).toBe(31337);
    expect(result.current.wallet.network).toBe('Localhost');
    expect(localStorage.getItem(WALLET_SESSION_KEY)).toBe('com.coinbase.wallet');

    const { txHash } = await result.current.contract.writeContract('cancelOrder', [1]);
    expect(txHash).not.toBeNull();
    expect(coinbase.callsTo('eth_sendTransaction')[0][0].params?.[0]).toMatchObject({ from: ACCOUNT_B });
    expect(metamask.callsTo('eth_sendTransaction')).toHaveLength(0);
  });

  it('Test 12: repeated switching leaves exactly one set of listeners, on the active wallet', async () => {
    const metamask = announceWallet(new MockProvider({ accounts: [ACCOUNT_A] }), METAMASK);
    const coinbase = announceWallet(new MockProvider({ accounts: [ACCOUNT_B] }), COINBASE);
    const { result } = await renderWithWallets(['io.metamask', 'com.coinbase.wallet']);

    for (let i = 0; i < 5; i += 1) {
      await act(() => result.current.wallet.connectWallet('io.metamask'));
      await act(() => result.current.wallet.connectWallet('com.coinbase.wallet'));
    }

    for (const event of SESSION_EVENTS) {
      expect(coinbase.listenerCount(event)).toBe(1);
      expect(metamask.listenerCount(event)).toBe(0);
    }

    act(() => metamask.emit('accountsChanged', [ACCOUNT_C]));
    expect(result.current.wallet.fullAddress).toBe(ACCOUNT_B);
    expect(result.current.wallet.provider).toBe(coinbase);
  });

  it('Test 13: a rejected connection shows an error and leaves no session', async () => {
    const metamask = announceWallet(new MockProvider(), METAMASK);
    metamask.respond('eth_requestAccounts', () => Promise.reject({ code: 4001, message: 'User rejected' }));
    const { result } = await renderWithWallets(['io.metamask']);

    await act(() => result.current.wallet.connectWallet('io.metamask'));

    expect(result.current.wallet.walletError).toMatch(/Connection rejected/);
    expect(result.current.wallet.isConnected).toBe(false);
    expect(result.current.wallet.isConnecting).toBe(false);
    expect(result.current.wallet.provider).toBeNull();
    expect(localStorage.getItem(WALLET_SESSION_KEY)).toBeNull();
  });

  it('Test 14: an empty account list does not create a session', async () => {
    announceWallet(new MockProvider({ accounts: [] }), METAMASK);
    const { result } = await renderWithWallets(['io.metamask']);

    await act(() => result.current.wallet.connectWallet('io.metamask'));

    expect(result.current.wallet.isConnected).toBe(false);
    expect(result.current.wallet.fullAddress).toBeNull();
    expect(result.current.wallet.walletError).toMatch(/Connection failed/);
    expect(localStorage.getItem(WALLET_SESSION_KEY)).toBeNull();
  });

  it('Test 15: a late response from an older connect never replaces the latest choice', async () => {
    const pending = deferred<unknown>();
    const metamask = announceWallet(new MockProvider({ accounts: [ACCOUNT_A] }), METAMASK);
    metamask.respond('eth_requestAccounts', () => pending.promise);
    const coinbase = announceWallet(new MockProvider({ accounts: [ACCOUNT_B] }), COINBASE);
    const { result } = await renderWithWallets(['io.metamask', 'com.coinbase.wallet']);

    let first!: Promise<void>;
    act(() => {
      first = result.current.wallet.connectWallet('io.metamask');
    });
    await act(() => result.current.wallet.connectWallet('com.coinbase.wallet'));
    await act(async () => {
      pending.resolve([ACCOUNT_A]);
      await first;
    });

    expect(result.current.wallet.provider).toBe(coinbase);
    expect(result.current.wallet.fullAddress).toBe(ACCOUNT_B);
    expect(result.current.wallet.isConnecting).toBe(false);
    expect(metamask.listenerCount()).toBe(0);
    expect(localStorage.getItem(WALLET_SESSION_KEY)).toBe('com.coinbase.wallet');
  });

  describe('Test 16: conflicting wallet identifiers', () => {
    it('refuses to guess when two different providers claim the same rdns', async () => {
      const real = announceWallet(new MockProvider(), { ...METAMASK, uuid: 'real' });
      const impostor = announceWallet(new MockProvider(), { ...METAMASK, uuid: 'impostor' });
      const { result } = await renderWithWallets(['io.metamask']);

      await act(() => result.current.wallet.connectWallet('io.metamask'));

      expect(result.current.wallet.walletError).toMatch(/More than one installed extension claims to be MetaMask/);
      expect(real.request).not.toHaveBeenCalled();
      expect(impostor.request).not.toHaveBeenCalled();
      expect(result.current.wallet.walletOptions.filter((w) => w.id === 'io.metamask')).toHaveLength(1);
    });

    it('does not route by wallet name or legacy brand flags', async () => {
      const lookalike = announceWallet(new MockProvider(), { rdns: 'io.lookalike', name: 'MetaMask' });
      const flagged = Object.assign(new MockProvider(), { isMetaMask: true });
      window.ethereum = flagged;
      const { result } = await renderWithWallets(['io.lookalike', INJECTED_WALLET_ID]);

      expect(result.current.wallet.walletOptions.find((w) => w.id === 'io.metamask')?.installed).toBe(false);
      await act(() => result.current.wallet.connectWallet('io.metamask'));

      expect(result.current.wallet.walletError).toContain('MetaMask is not installed');
      expect(lookalike.request).not.toHaveBeenCalled();
      expect(flagged.request).not.toHaveBeenCalled();
    });
  });
});

describe('F. Connection edge cases', () => {
  it.each([
    ['eth_requestAccounts throws', 'eth_requestAccounts', new Error('RPC down'), /Connection failed/],
    ['a request is already pending', 'eth_requestAccounts', { code: -32002 }, /already pending/],
    ['eth_chainId throws', 'eth_chainId', new Error('RPC down'), /Connection failed/],
    ['eth_accounts throws', 'eth_accounts', new Error('RPC down'), /Connection failed/],
  ])('Test 31: when %s the app shows an error and stays disconnected', async (_label, method, error, message) => {
    const metamask = announceWallet(new MockProvider(), METAMASK);
    metamask.respond(method, () => Promise.reject(error));
    const { result } = await renderWithWallets(['io.metamask']);

    await act(() => result.current.wallet.connectWallet('io.metamask'));

    expect(result.current.wallet.walletError).toMatch(message);
    expect(result.current.wallet.isConnected).toBe(false);
    expect(result.current.wallet.isConnecting).toBe(false);
    expect(metamask.listenerCount()).toBe(0);
  });

  it('Test 35: clicking connect again while a request is pending sends no second prompt', async () => {
    const pending = deferred<unknown>();
    const metamask = announceWallet(new MockProvider({ authorized: true }), METAMASK);
    metamask.respond('eth_requestAccounts', () => pending.promise);
    const { result } = await renderWithWallets(['io.metamask']);

    act(() => {
      void result.current.wallet.connectWallet('io.metamask');
      void result.current.wallet.connectWallet('io.metamask');
      void result.current.wallet.connectWallet('io.metamask');
    });
    expect(metamask.callsTo('eth_requestAccounts')).toHaveLength(1);
    expect(result.current.wallet.isConnecting).toBe(true);

    await act(async () => pending.resolve([ACCOUNT_A]));
    await waitFor(() => expect(result.current.wallet.isConnected).toBe(true));
    expect(metamask.callsTo('eth_requestAccounts')).toHaveLength(1);
  });

  it('Test 35: the modal hides wallet buttons while a prompt is open', async () => {
    const pending = deferred<unknown>();
    const metamask = announceWallet(new MockProvider(), METAMASK);
    metamask.respond('eth_requestAccounts', () => pending.promise);
    renderModal();
    openModal();

    fireEvent.click(await waitFor(() => walletButton('MetaMask')));

    expect(await screen.findByText('Connecting to MetaMask...')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^MetaMask/ })).toBeNull();
    expect(metamask.callsTo('eth_requestAccounts')).toHaveLength(1);
    await act(async () => pending.resolve([ACCOUNT_A]));
  });

  it('Test 36: a failed switch keeps the previous session fully working', async () => {
    const metamask = announceWallet(new MockProvider({ accounts: [ACCOUNT_A] }), METAMASK);
    const coinbase = announceWallet(new MockProvider({ accounts: [ACCOUNT_B] }), COINBASE);
    coinbase.respond('eth_requestAccounts', () => Promise.reject({ code: 4001 }));
    const { result } = await renderWithWallets(['io.metamask', 'com.coinbase.wallet']);

    await act(() => result.current.wallet.connectWallet('io.metamask'));
    await act(() => result.current.wallet.connectWallet('com.coinbase.wallet'));

    expect(result.current.wallet.walletError).toMatch(/Connection rejected/);
    expect(result.current.wallet.isConnected).toBe(true);
    expect(result.current.wallet.provider).toBe(metamask);
    expect(result.current.wallet.fullAddress).toBe(ACCOUNT_A);
    expect(result.current.contract.captureSession()?.provider).toBe(metamask);
    expect(coinbase.listenerCount()).toBe(0);
    expect(localStorage.getItem(WALLET_SESSION_KEY)).toBe('io.metamask');

    metamask.accounts = [ACCOUNT_C];
    act(() => metamask.emit('accountsChanged', [ACCOUNT_C]));
    expect(result.current.wallet.fullAddress).toBe(ACCOUNT_C);
  });
});
