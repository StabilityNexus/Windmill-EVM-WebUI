import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DashboardPage from '@/app/dashboard/page';
import { WalletProvider } from '@/context/WalletContext';
import { SUPPORTED_CHAINS } from '@/lib/contractConfig';
import { announceWallet, encodeTokens, METAMASK, MockProvider, settle } from '../helpers/mockWallet';

const OUTDATED = '0x96dce657ba9bd3db2533bbee0b2e2dbf334232d2';
const CURRENT = '0x' + '7'.repeat(40);
const sepolia = SUPPORTED_CHAINS[11155111];
const original = { ...sepolia };

describe('outdated exchange deployment', { timeout: 20_000 }, () => {
  beforeEach(() => {
    sepolia.rpcUrl = '';
    vi.stubEnv(
      'NEXT_PUBLIC_PRICE_ENCODING_V2_DEPLOYMENTS',
      JSON.stringify({ [`11155111:${OUTDATED}`]: 1, [`11155111:${CURRENT}`]: 1 })
    );
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
  });

  afterEach(() => {
    Object.assign(sepolia, original);
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  async function submitOrder(contractAddress: string) {
    sepolia.contractAddress = contractAddress;
    const wallet = announceWallet(new MockProvider(), METAMASK);
    wallet.respond('eth_call', (params) => {
      const { to } = params![0] as { to: string };
      return encodeTokens(to === contractAddress ? 0 : 5);
    });
    render(
      <WalletProvider>
        <DashboardPage />
      </WalletProvider>
    );
    await act(async () => {
      await settle();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Connect Wallet' }));
    fireEvent.click(await screen.findByRole('button', { name: /^MetaMask\b/ }));
    await screen.findByRole('button', { name: 'Deploy Order' });
    fireEvent.change(screen.getByLabelText('Token In'), { target: { value: 'USDC' } });
    fireEvent.submit((screen.getByLabelText('Amount') as HTMLInputElement).form!);
    return wallet;
  }

  it('blocks WETH/USDC orders even when the migration is configured', async () => {
    const wallet = await submitOrder(OUTDATED);

    await screen.findByText(/this exchange contract is outdated/, {}, { timeout: 5_000 });
    expect(wallet.callsTo('eth_sendTransaction')).toHaveLength(0);
  });

  it('still allows them on another configured deployment', async () => {
    const wallet = await submitOrder(CURRENT);

    await screen.findByText(/Order deployed on-chain/, {}, { timeout: 5_000 });
    expect(wallet.callsTo('eth_sendTransaction')).toHaveLength(1);
  });
});
