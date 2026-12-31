import React from 'react';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WALLET_SESSION_KEY, WalletProvider, useWallet } from '@/context/WalletContext';
import { useContract } from '@/hooks/useContract';
import { SUPPORTED_CHAINS, getTokenAddress } from '@/lib/contractConfig';
import Navbar from '@/components/layout/Navbar';
import WalletModal from '@/components/wallet/WalletModal';
import {
  ACCOUNT_A,
  ACCOUNT_B,
  COINBASE,
  LOCALHOST,
  METAMASK,
  MockProvider,
  TX_HASH,
  announceWallet,
  deferred,
  encodeTokens,
} from '../helpers/mockWallet';

const ethersImport = vi.hoisted(() => {
  let releaseHold: (() => void) | null = null;
  let holdPromise: Promise<void> | null = null;

  return {
    hold() {
      holdPromise = new Promise<void>((resolve) => {
        releaseHold = resolve;
      });
    },
    release() {
      releaseHold?.();
      releaseHold = null;
      holdPromise = null;
    },
    async wait() {
      if (holdPromise) await holdPromise;
    },
  };
});

vi.mock('@/lib/loadEthers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/loadEthers')>();
  return {
    loadEthers: async () => {
      await ethersImport.wait();
      return actual.loadEthers();
    },
  };
});

function holdEthersImport() {
  ethersImport.hold();
  return () => ethersImport.release();
}

const SEPOLIA_ID = 11155111;
const EXCHANGE = SUPPORTED_CHAINS[SEPOLIA_ID].contractAddress;
const WETH = getTokenAddress('WETH', SEPOLIA_ID)!;
const USDC = getTokenAddress('USDC', SEPOLIA_ID)!;
const ORDER_ARGS = [WETH, USDC, '1000', '3000', '-1', '0', '0', '0', true];
const SESSION_EVENTS = ['accountsChanged', 'chainChanged', 'disconnect'];

function renderExchange() {
  return renderHook(() => ({ wallet: useWallet(), contract: useContract() }), { wrapper: WalletProvider });
}

async function connectedExchange(id: string) {
  const view = renderExchange();
  await waitFor(() => {
    expect(view.result.current.wallet.walletOptions.find((w) => w.id === id)?.installed).toBe(true);
  });
  await act(() => view.result.current.wallet.connectWallet(id));
  return view;
}

function sentTransactions(wallet: MockProvider) {
  return wallet.callsTo('eth_sendTransaction').map(([args]) => args.params?.[0] as Record<string, string>);
}

afterEach(() => {
  ethersImport.release();
});

async function withSepoliaRpcUrl<T>(rpcUrl: string, run: () => Promise<T>): Promise<T> {
  const sepolia = SUPPORTED_CHAINS[SEPOLIA_ID];
  const originalRpcUrl = sepolia.rpcUrl;
  sepolia.rpcUrl = rpcUrl;
  try {
    return await run();
  } finally {
    sepolia.rpcUrl = originalRpcUrl;
  }
}

describe('E. Contract interactions and transaction routing', () => {
  it('Test 29: reads and writes go through the selected wallet with its account and chain', async () => {
    const metamask = announceWallet(new MockProvider({ accounts: [ACCOUNT_A] }), METAMASK);
    const coinbase = announceWallet(new MockProvider({ accounts: [ACCOUNT_B] }), COINBASE);
    window.ethereum = coinbase;
    const view = await connectedExchange('io.metamask');

    const { contract } = view.result.current;
    const session = contract.captureSession();
    expect(session).toMatchObject({ provider: metamask, fullAddress: ACCOUNT_A, chainId: SEPOLIA_ID });

    expect((await contract.readERC20(WETH, 'balanceOf', [session!.fullAddress])).error).toBeNull();
    const balanceCall = metamask.callsTo('eth_call')[0][0].params?.[0] as { to: string; data: string };
    expect(balanceCall.to).toBe(WETH);
    expect(balanceCall.data.toLowerCase().endsWith(ACCOUNT_A.slice(2))).toBe(true);

    expect((await contract.approveERC20(WETH, EXCHANGE, '1000', session)).txHash).toBe(TX_HASH);
    expect((await contract.writeContract('createOrder', ORDER_ARGS, undefined, session)).txHash).toBe(TX_HASH);
    expect((await contract.writeContract('cancelOrder', [7], undefined, session)).txHash).toBe(TX_HASH);
    expect((await contract.waitForReceipt(TX_HASH, { session })).status).toBe('success');

    expect(sentTransactions(metamask)).toEqual([
      expect.objectContaining({ from: ACCOUNT_A, to: WETH }),
      expect.objectContaining({ from: ACCOUNT_A, to: EXCHANGE }),
      expect.objectContaining({ from: ACCOUNT_A, to: EXCHANGE }),
    ]);
    expect(coinbase.request).not.toHaveBeenCalled();
  });

  it('Test 29: disconnected or replaced sessions cannot start a write', async () => {
    const metamask = announceWallet(new MockProvider(), METAMASK);
    const view = renderExchange();
    await waitFor(() => expect(view.result.current.wallet.hasWallet).toBe(true));

    expect((await view.result.current.contract.writeContract('cancelOrder', [1])).txHash).toBeNull();
    expect((await view.result.current.contract.approveERC20(WETH, EXCHANGE, '1')).txHash).toBeNull();

    await act(() => view.result.current.wallet.connectWallet('io.metamask'));
    const stale = { provider: new MockProvider(), fullAddress: ACCOUNT_A, chainId: SEPOLIA_ID };
    const { error } = await view.result.current.contract.writeContract('cancelOrder', [1], undefined, stale);

    expect(error).toMatch(/connected wallet changed/);
    expect(metamask.callsTo('eth_sendTransaction')).toHaveLength(0);
  });

  it('Test 37: switching wallets during a pending transaction keeps it on the original wallet', async () => {
    const pendingTx = deferred<unknown>();
    const metamask = announceWallet(new MockProvider({ accounts: [ACCOUNT_A] }), METAMASK);
    metamask.respond('eth_sendTransaction', () => pendingTx.promise);
    const coinbase = announceWallet(new MockProvider({ accounts: [ACCOUNT_B] }), COINBASE);
    const view = await connectedExchange('io.metamask');
    await waitFor(() => expect(view.result.current.wallet.walletOptions.find((w) => w.id === 'com.coinbase.wallet')?.installed).toBe(true));

    const session = view.result.current.contract.captureSession();
    const approval = view.result.current.contract.approveERC20(WETH, EXCHANGE, '1000', session);
    await waitFor(() => expect(metamask.callsTo('eth_sendTransaction')).toHaveLength(1));
    await act(() => view.result.current.wallet.connectWallet('com.coinbase.wallet'));
    pendingTx.resolve(TX_HASH);

    expect((await approval).txHash).toBe(TX_HASH);
    expect(sentTransactions(metamask)[0]).toMatchObject({ from: ACCOUNT_A });

    const receipt = await view.result.current.contract.waitForReceipt(TX_HASH, { session });
    expect(receipt.status).toBe('success');
    expect(metamask.callsTo('eth_getTransactionReceipt')).toHaveLength(1);

    const next = await view.result.current.contract.writeContract('createOrder', ORDER_ARGS, undefined, session);
    expect(next.error).toMatch(/connected wallet changed/);
    expect(coinbase.callsTo('eth_sendTransaction')).toHaveLength(0);
    expect(coinbase.callsTo('eth_getTransactionReceipt')).toHaveLength(0);
  });

  it('stops a write if the wallet changes while the transaction is being prepared', async () => {
    const metamask = announceWallet(new MockProvider({ accounts: [ACCOUNT_A] }), METAMASK);
    const coinbase = announceWallet(new MockProvider({ accounts: [ACCOUNT_B] }), COINBASE);
    const view = await connectedExchange('io.metamask');
    await waitFor(() => expect(view.result.current.wallet.walletOptions.find((w) => w.id === 'com.coinbase.wallet')?.installed).toBe(true));

    const session = view.result.current.contract.captureSession();
    const release = holdEthersImport();
    const write = view.result.current.contract.writeContract('cancelOrder', [1], undefined, session);
    await act(async () => {
      await Promise.resolve();
    });
    expect(metamask.callsTo('eth_sendTransaction')).toHaveLength(0);

    await act(() => view.result.current.wallet.connectWallet('com.coinbase.wallet'));
    await waitFor(() => expect(view.result.current.wallet.fullAddress).toBe(ACCOUNT_B));
    release();

    const { txHash, error } = await write;
    expect(txHash).toBeNull();
    expect(error).toMatch(/connected wallet changed/);
    expect(metamask.callsTo('eth_sendTransaction')).toHaveLength(0);
    expect(coinbase.callsTo('eth_sendTransaction')).toHaveLength(0);
  });

  it('stops an approval if the account changes while the transaction is being prepared', async () => {
    const metamask = announceWallet(new MockProvider({ accounts: [ACCOUNT_A] }), METAMASK);
    const view = await connectedExchange('io.metamask');
    const session = view.result.current.contract.captureSession();

    const release = holdEthersImport();
    const approval = view.result.current.contract.approveERC20(WETH, EXCHANGE, '1000', session);
    await act(async () => {
      await Promise.resolve();
    });
    expect(metamask.callsTo('eth_sendTransaction')).toHaveLength(0);

    metamask.accounts = [ACCOUNT_B];
    act(() => metamask.emit('accountsChanged', [ACCOUNT_B]));
    await waitFor(() => expect(view.result.current.wallet.fullAddress).toBe(ACCOUNT_B));
    release();

    const { txHash, error } = await approval;
    expect(txHash).toBeNull();
    expect(error).toMatch(/connected wallet changed/);
    expect(metamask.callsTo('eth_sendTransaction')).toHaveLength(0);
  });

  it('polls the original chain for a receipt after the wallet switches networks', async () => {
    const metamask = announceWallet(new MockProvider({ accounts: [ACCOUNT_A] }), METAMASK);
    const view = await connectedExchange('io.metamask');
    const session = view.result.current.contract.captureSession();
    const fetchMock = vi.fn(async () => ({
      json: async () => ({ result: { status: '0x1' } }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    metamask.chainId = LOCALHOST;
    act(() => metamask.emit('chainChanged', LOCALHOST));

    const receipt = await view.result.current.contract.waitForReceipt(TX_HASH, { session, pollMs: 1 });
    expect(receipt.status).toBe('success');
    expect(fetchMock).toHaveBeenCalledWith(
      SUPPORTED_CHAINS[SEPOLIA_ID].rpcUrl,
      expect.objectContaining({ method: 'POST' })
    );
    expect(metamask.callsTo('eth_getTransactionReceipt')).toHaveLength(0);
    vi.unstubAllGlobals();
  });

  it('does not ask the switched wallet for a receipt when the original network has no RPC URL', async () => {
    const metamask = announceWallet(new MockProvider({ accounts: [ACCOUNT_A] }), METAMASK);
    const view = await connectedExchange('io.metamask');
    const session = view.result.current.contract.captureSession();

    await withSepoliaRpcUrl('', async () => {
      metamask.chainId = LOCALHOST;
      act(() => metamask.emit('chainChanged', LOCALHOST));

      const receipt = await view.result.current.contract.waitForReceipt(TX_HASH, {
        session,
        timeoutMs: 30,
        pollMs: 5,
      });

      expect(receipt.status).toBe('timeout');
      expect(metamask.callsTo('eth_getTransactionReceipt')).toHaveLength(0);
    });
  });

  it('still reads the receipt from the wallet when it stays on a network with no RPC URL', async () => {
    const metamask = announceWallet(new MockProvider({ accounts: [ACCOUNT_A] }), METAMASK);
    const view = await connectedExchange('io.metamask');
    const session = view.result.current.contract.captureSession();

    await withSepoliaRpcUrl('', async () => {
      const receipt = await view.result.current.contract.waitForReceipt(TX_HASH, { session, pollMs: 1 });
      expect(receipt.status).toBe('success');
      expect(metamask.callsTo('eth_getTransactionReceipt')).toHaveLength(1);
    });
  });

  it('still reads the receipt from the wallet when chain lookup fails and there is no RPC URL', async () => {
    const metamask = announceWallet(new MockProvider({ accounts: [ACCOUNT_A] }), METAMASK);
    const view = await connectedExchange('io.metamask');
    const session = view.result.current.contract.captureSession();
    metamask.respond('eth_chainId', () => {
      throw new Error('chain unavailable');
    });

    await withSepoliaRpcUrl('', async () => {
      const receipt = await view.result.current.contract.waitForReceipt(TX_HASH, { session, pollMs: 1 });
      expect(receipt.status).toBe('success');
      expect(metamask.callsTo('eth_getTransactionReceipt')).toHaveLength(1);
    });
  });

  it('Test 37: an account change mid-flow stops the next write', async () => {
    const metamask = announceWallet(new MockProvider({ accounts: [ACCOUNT_A] }), METAMASK);
    const view = await connectedExchange('io.metamask');
    const session = view.result.current.contract.captureSession();

    metamask.accounts = [ACCOUNT_B];
    act(() => metamask.emit('accountsChanged', [ACCOUNT_B]));

    const { error } = await view.result.current.contract.writeContract('createOrder', ORDER_ARGS, undefined, session);
    expect(error).toMatch(/connected wallet changed/);
    expect(metamask.callsTo('eth_sendTransaction')).toHaveLength(0);
  });

  it('Test 38: a late allowance read for the previous wallet cannot lead to a write for it', async () => {
    const lateAllowance = deferred<unknown>();
    const metamask = announceWallet(new MockProvider({ accounts: [ACCOUNT_A] }), METAMASK);
    metamask.respond('eth_call', () => lateAllowance.promise);
    const coinbase = announceWallet(new MockProvider({ accounts: [ACCOUNT_B] }), COINBASE);
    const view = await connectedExchange('io.metamask');
    await waitFor(() => expect(view.result.current.wallet.walletOptions.find((w) => w.id === 'com.coinbase.wallet')?.installed).toBe(true));

    const session = view.result.current.contract.captureSession();
    const allowance = view.result.current.contract.readERC20(WETH, 'allowance', [ACCOUNT_A, EXCHANGE]);
    await act(() => view.result.current.wallet.connectWallet('com.coinbase.wallet'));
    lateAllowance.resolve(encodeTokens(0));
    expect((await allowance).error).toBeNull();

    const approval = await view.result.current.contract.approveERC20(WETH, EXCHANGE, '1000', session);
    expect(approval.error).toMatch(/connected wallet changed/);
    expect(metamask.callsTo('eth_sendTransaction')).toHaveLength(0);
    expect(coinbase.callsTo('eth_sendTransaction')).toHaveLength(0);
    expect(view.result.current.wallet.fullAddress).toBe(ACCOUNT_B);
  });
});

function App() {
  return (
    <WalletProvider>
      <Navbar />
      <WalletModal />
    </WalletProvider>
  );
}

describe('E. Application regression and cleanup', () => {
  it('Test 30: navbar, wallet modal, connect and disconnect work end to end', async () => {
    const metamask = announceWallet(new MockProvider({ accounts: [ACCOUNT_A] }), METAMASK);
    render(<App />);

    fireEvent.click(screen.getAllByRole('button', { name: 'Connect Wallet' })[0]);
    expect(screen.getByRole('dialog', { name: 'Connect a Wallet' })).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: /^MetaMask/ }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getAllByText('0xaaaa...aaaa').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Sepolia').length).toBeGreaterThan(0);
    expect(screen.getAllByRole('link', { name: 'Dashboard' }).length).toBeGreaterThan(0);
    for (const event of SESSION_EVENTS) expect(metamask.listenerCount(event)).toBe(1);

    fireEvent.click(screen.getAllByText('0xaaaa...aaaa')[0]);

    expect(screen.getAllByRole('button', { name: 'Connect Wallet' }).length).toBeGreaterThan(0);
    expect(metamask.listenerCount()).toBe(0);
    expect(localStorage.getItem(WALLET_SESSION_KEY)).toBeNull();
  });

  it('Test 30: unmounting removes wallet and discovery listeners', async () => {
    const removeSpy = vi.spyOn(window, 'removeEventListener');
    const metamask = announceWallet(new MockProvider(), METAMASK);
    const coinbase = announceWallet(new MockProvider({ accounts: [ACCOUNT_B] }), COINBASE);
    const view = await connectedExchange('io.metamask');
    await act(() => view.result.current.wallet.connectWallet('com.coinbase.wallet'));

    view.unmount();

    expect(metamask.listenerCount()).toBe(0);
    expect(coinbase.listenerCount()).toBe(0);
    expect(removeSpy.mock.calls.some(([type]) => type === 'eip6963:announceProvider')).toBe(true);
  });

  it('Test 40: server HTML hydrates without mismatches and the wallet works afterwards', async () => {
    const html = renderToString(<App />);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const metamask = announceWallet(new MockProvider(), METAMASK);
    localStorage.setItem(WALLET_SESSION_KEY, 'io.metamask');
    metamask.authorized = true;

    const container = document.createElement('div');
    container.innerHTML = html;
    document.body.appendChild(container);
    const recoverable: unknown[] = [];
    let root!: ReturnType<typeof hydrateRoot>;
    await act(async () => {
      root = hydrateRoot(container, <App />, { onRecoverableError: (error) => recoverable.push(error) });
    });

    await waitFor(() => expect(container.textContent).toContain('0xaaaa...aaaa'));
    expect(recoverable).toEqual([]);
    expect(errors.mock.calls.flat().join(' ')).not.toMatch(/hydrat/i);

    act(() => root.unmount());
    container.remove();
  });
});
