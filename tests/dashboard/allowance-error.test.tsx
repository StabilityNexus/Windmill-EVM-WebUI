import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SUPPORTED_CHAINS } from '@/lib/contractConfig';
import DashboardPage from '@/app/dashboard/page';
import { ACCOUNT_A, MockProvider, TX_HASH } from '../helpers/mockWallet';

const SEPOLIA_ID = 11155111;
const EXCHANGE_ADDRESS = SUPPORTED_CHAINS[SEPOLIA_ID].contractAddress;
const DEPLOYMENT_KEY = `${SEPOLIA_ID}:${EXCHANGE_ADDRESS.toLowerCase()}`;

const mocks = vi.hoisted(() => ({
  readERC20: vi.fn(),
  approveERC20: vi.fn(),
  writeContract: vi.fn(),
  waitForReceipt: vi.fn(),
  readContract: vi.fn(),
  fetchEvents: vi.fn(),
  captureSession: vi.fn(),
}));

vi.mock('@/context/WalletContext', () => ({
  INJECTED_WALLET_ID: 'injected',
  useWallet: () => ({
    isConnected: true,
    setWalletModalOpen: vi.fn(),
    fullAddress: ACCOUNT_A,
    chainId: SEPOLIA_ID,
    network: 'Sepolia',
    walletModalOpen: false,
    isConnecting: false,
    connectingWallet: null,
    connectWallet: vi.fn(),
    walletError: null,
    clearWalletError: vi.fn(),
    walletOptions: [],
    refreshWallets: vi.fn(),
  }),
}));

vi.mock('@/hooks/useContract', () => ({
  useContract: () => ({
    contractAddress: EXCHANGE_ADDRESS,
    rpcUrl: SUPPORTED_CHAINS[SEPOLIA_ID].rpcUrl,
    captureSession: mocks.captureSession,
    writeContract: mocks.writeContract,
    waitForReceipt: mocks.waitForReceipt,
    readContract: mocks.readContract,
    readERC20: mocks.readERC20,
    approveERC20: mocks.approveERC20,
    fetchEvents: mocks.fetchEvents,
    isReady: true,
  }),
}));

vi.mock('@/hooks/useKeeperApiAvailable', () => ({
  useKeeperApiAvailable: () => false,
}));

function mockBalanceAndAllowance(
  balance: { data: unknown; error: string | null },
  allowance: { data: unknown; error: string | null }
) {
  mocks.readERC20.mockImplementation(async (_token: string, method: string) => {
    if (method === 'balanceOf') return balance;
    if (method === 'allowance') return allowance;
    return { data: null, error: `Unexpected ERC20 method: ${method}` };
  });
}

function selectUsdcToWethBuyPair() {
  // Use the contract's Buy orientation (quote tokenIn = USDC, base tokenOut = WETH)
  // so the default slope (0.2) stays within formMaxSlope for HTML5 form validation.
  fireEvent.change(screen.getByLabelText('Token In'), { target: { value: 'USDC' } });
}

describe('Dashboard order submission allowance guard (#227)', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_PRICE_ENCODING_V2_DEPLOYMENTS', JSON.stringify({ [DEPLOYMENT_KEY]: 1 }));
    vi.clearAllMocks();

    const provider = new MockProvider({ accounts: [ACCOUNT_A] });
    mocks.captureSession.mockReturnValue({
      provider,
      fullAddress: ACCOUNT_A,
      chainId: SEPOLIA_ID,
    });
    mocks.readContract.mockImplementation(async (method: string) => {
      if (method === 'totalOrders') return { data: BigInt(0), error: null };
      if (method === 'paused') return { data: false, error: null };
      return { data: null, error: null };
    });
    mocks.fetchEvents.mockResolvedValue({ data: [], error: null });
    mocks.approveERC20.mockResolvedValue({ txHash: TX_HASH, error: null });
    mocks.writeContract.mockResolvedValue({ txHash: TX_HASH, error: null });
    mocks.waitForReceipt.mockResolvedValue({ status: 'success', error: null });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('aborts without requesting approval when allowance read returns an error', async () => {
    mockBalanceAndAllowance(
      { data: BigInt('2000000'), error: null },
      { data: null, error: 'RPC timeout' }
    );

    render(<DashboardPage />);
    selectUsdcToWethBuyPair();

    const submitButton = await screen.findByRole('button', { name: 'Deploy Order' });
    fireEvent.click(submitButton);

    expect(
      await screen.findByText('Could not read your USDC allowance. Please try again.')
    ).toBeTruthy();
    expect(mocks.approveERC20).not.toHaveBeenCalled();
    expect(mocks.writeContract).not.toHaveBeenCalled();
    expect((submitButton as HTMLButtonElement).disabled).toBe(false);
  });

  it.each([null, undefined])(
    'aborts without requesting approval when allowance read returns %s data without an error',
    async (data) => {
      mockBalanceAndAllowance(
        { data: BigInt('2000000'), error: null },
        { data, error: null }
      );

      render(<DashboardPage />);
      selectUsdcToWethBuyPair();

      const submitButton = await screen.findByRole('button', { name: 'Deploy Order' });
      fireEvent.click(submitButton);

      expect(
        await screen.findByText('Could not read your USDC allowance. Please try again.')
      ).toBeTruthy();
      expect(mocks.approveERC20).not.toHaveBeenCalled();
      expect(mocks.writeContract).not.toHaveBeenCalled();
      expect((submitButton as HTMLButtonElement).disabled).toBe(false);
    }
  );

  it('requests approval, waits for confirmation, and submits order when allowance is zero', async () => {
    const approvalTxHash = '0x' + '2'.repeat(64);
    mocks.approveERC20.mockResolvedValueOnce({ txHash: approvalTxHash, error: null });
    mockBalanceAndAllowance(
      { data: BigInt('2000000'), error: null },
      { data: BigInt(0), error: null }
    );

    render(<DashboardPage />);
    selectUsdcToWethBuyPair();

    const submitButton = await screen.findByRole('button', { name: 'Deploy Order' });
    fireEvent.click(submitButton);

    await waitFor(() => {
      expect(mocks.approveERC20).toHaveBeenCalled();
      expect(mocks.waitForReceipt).toHaveBeenCalledWith(
        approvalTxHash,
        expect.objectContaining({
          session: expect.objectContaining({ fullAddress: ACCOUNT_A, chainId: SEPOLIA_ID }),
        })
      );
      expect(mocks.writeContract).toHaveBeenCalledWith(
        'createOrder',
        expect.any(Array),
        undefined,
        expect.objectContaining({ fullAddress: ACCOUNT_A, chainId: SEPOLIA_ID })
      );
    });
  });

  it('skips approval and submits order when allowance read succeeds with sufficient allowance', async () => {
    mockBalanceAndAllowance(
      { data: BigInt('2000000'), error: null },
      { data: BigInt('2000000'), error: null }
    );

    render(<DashboardPage />);
    selectUsdcToWethBuyPair();

    const submitButton = await screen.findByRole('button', { name: 'Deploy Order' });
    fireEvent.click(submitButton);

    await waitFor(() => {
      expect(mocks.writeContract).toHaveBeenCalledWith(
        'createOrder',
        expect.any(Array),
        undefined,
        expect.objectContaining({ fullAddress: ACCOUNT_A, chainId: SEPOLIA_ID })
      );
    });
    expect(mocks.approveERC20).not.toHaveBeenCalled();
  });
});
