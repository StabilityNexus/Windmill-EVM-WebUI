import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Interface } from 'ethers';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import StatsPage from '@/app/stats/page';
import { WalletProvider, useWallet } from '@/context/WalletContext';
import { SUPPORTED_CHAINS, WINDMILL_EXCHANGE_ABI } from '@/lib/contractConfig';
import { announceWallet, deferred, LOCALHOST, METAMASK, MockProvider, SEPOLIA } from './helpers/mockWallet';

const abi = new Interface(WINDMILL_EXCHANGE_ABI);
const sepoliaStats = { totalOrders: 42, paused: true, protocolFeeBps: 25 };

function reply(params: unknown[] | undefined, stats: Partial<typeof sepoliaStats>) {
  const method = abi.getFunction((params?.[0] as { data: string }).data)?.name;
  if (!method || !(method in stats)) throw new Error(`Read failed: ${method}`);
  return abi.encodeFunctionResult(method, [stats[method as keyof typeof stats]]);
}

function WalletProbe() {
  const { connectWallet, chainId } = useWallet();
  return (
    <>
      <button onClick={() => void connectWallet('io.metamask')}>Connect test wallet</button>
      <output aria-label="Test chain">{chainId}</output>
      <StatsPage />
    </>
  );
}

function connect(read: (params?: unknown[]) => unknown = (params) => reply(params, sepoliaStats)) {
  const wallet = announceWallet(new MockProvider(), METAMASK);
  wallet.respond('eth_call', read);
  render(<WalletProbe />, { wrapper: WalletProvider });
  fireEvent.click(screen.getByRole('button', { name: 'Connect test wallet' }));
  return wallet;
}

async function switchChain(wallet: MockProvider, chainId: string) {
  wallet.chainId = chainId;
  await act(async () => wallet.emit('chainChanged', chainId));
}

function cards() {
  return ['Total Orders', 'Protocol Fee', 'Exchange Status'].map(
    (label) => screen.getByText(label).previousElementSibling?.textContent
  );
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Public RPC offline')));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it('does not report an active exchange when public RPC reads fail', async () => {
  render(<StatsPage />, { wrapper: WalletProvider });
  await waitFor(() => expect(cards()).toEqual(['—', '—', 'Unavailable']));
  expect(screen.queryByText('Live from contract')).toBeNull();
});

it('clears the previous deployment when the new network has no contract', async () => {
  const wallet = connect();
  await waitFor(() => expect(cards()).toEqual(['42', '0.25%', 'Paused']));

  const address = SUPPORTED_CHAINS[1].contractAddress;
  try {
    SUPPORTED_CHAINS[1].contractAddress = '';
    await switchChain(wallet, '0x1');
    expect(screen.getByLabelText('Test chain').textContent).toBe('1');
    expect(cards()).toEqual(['—', '—', 'Unavailable']);
  } finally {
    SUPPORTED_CHAINS[1].contractAddress = address;
  }
});

it('ignores a late Sepolia response after localhost has loaded', async () => {
  const block = deferred<void>();
  const wallet = connect(async (params) => {
    if (wallet.chainId === SEPOLIA) {
      await block.promise;
      return reply(params, sepoliaStats);
    }
    return reply(params, { totalOrders: 3, paused: false, protocolFeeBps: 5 });
  });
  await waitFor(() => expect(wallet.callsTo('eth_call')).toHaveLength(3));

  await switchChain(wallet, LOCALHOST);
  await waitFor(() => expect(cards()).toEqual(['3', '0.05%', 'Active']));
  await act(async () => block.resolve(undefined));
  expect(screen.getByLabelText('Test chain').textContent).toBe('31337');
  expect(cards()).toEqual(['3', '0.05%', 'Active']);
});

it('hides old values while loading and keeps valid zeroes if only paused() fails', async () => {
  const wallet = connect();
  await waitFor(() => expect(cards()).toEqual(['42', '0.25%', 'Paused']));

  const block = deferred<void>();
  wallet.respond('eth_call', async (params) => {
    await block.promise;
    return reply(params, { totalOrders: 0, protocolFeeBps: 0 });
  });
  await switchChain(wallet, LOCALHOST);
  expect(cards()).toEqual(['—', '—', 'Loading…']);
  await act(async () => block.resolve(undefined));
  await waitFor(() => expect(cards()).toEqual(['0', '0%', 'Unavailable']));
});
