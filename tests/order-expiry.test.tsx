import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DashboardPage from '@/app/dashboard/page';
import { SUPPORTED_CHAINS } from '@/lib/contractConfig';
import { ORDER_MESSAGES } from '@/utils/constants';
import { ACCOUNT_A, TX_HASH, deferred } from './helpers/mockWallet';

const chainId = 11155111;
const contractAddress = SUPPORTED_CHAINS[chainId].contractAddress;
const session = { fullAddress: ACCOUNT_A, chainId };
const contract = {
  contractAddress,
  isReady: true,
  captureSession: () => session,
  readContract: vi.fn().mockResolvedValue({ data: 0 }),
  fetchEvents: vi.fn().mockResolvedValue({ data: [] }),
  readERC20: vi.fn(),
  approveERC20: vi.fn().mockResolvedValue({ txHash: TX_HASH }),
  waitForReceipt: vi.fn().mockResolvedValue({ status: 'success' }),
  writeContract: vi.fn().mockResolvedValue({ txHash: TX_HASH }),
};

vi.mock('@/context/WalletContext', () => ({
  useWallet: () => ({ ...session, isConnected: true }),
}));
vi.mock('@/hooks/useContract', () => ({ useContract: () => contract }));
vi.mock('@/hooks/useKeeperApiAvailable', () => ({ useKeeperApiAvailable: () => false }));
vi.mock('@/components/wallet/WalletModal', () => ({ default: () => null }));

const expiry = '2030-06-15T12:00';
const deadline = Date.parse(expiry);
const balance = '100000000000000000000';

function submitOrder(value: string, allowance = '0') {
  vi.stubEnv(
    'NEXT_PUBLIC_PRICE_ENCODING_V2_DEPLOYMENTS',
    JSON.stringify({ [`${chainId}:${contractAddress.toLowerCase()}`]: 1 }),
  );
  contract.readERC20.mockImplementation(async (_, method) => ({
    data: method === 'allowance' ? allowance : balance,
  }));
  render(<DashboardPage />);
  const input = screen.getByLabelText(/Expiry/) as HTMLInputElement;
  fireEvent.change(input, { target: { value } });
  fireEvent.change(screen.getByPlaceholderText('0.2'), { target: { value: '0' } });
  fireEvent.click(screen.getByRole('button', { name: 'Deploy Order' }));
  return input;
}

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

describe('Order expiry', () => {
  it('rejects an expired order before requesting approval', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(deadline);
    submitOrder(expiry);
    await screen.findByText(ORDER_MESSAGES.invalidExpiry, { exact: false });
    expect(contract.approveERC20).not.toHaveBeenCalled();
    expect(contract.writeContract).not.toHaveBeenCalled();
  });

  it('rechecks expiry when approval is confirmed', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(deadline - 60_000);
    const approval = deferred();
    contract.waitForReceipt.mockReturnValueOnce(approval.promise);
    submitOrder(expiry);
    await waitFor(() => expect(contract.waitForReceipt).toHaveBeenCalled());
    clock.mockReturnValue(deadline);
    approval.resolve({ status: 'success' });
    await screen.findByText(ORDER_MESSAGES.invalidExpiry, { exact: false });
    expect(contract.writeContract).not.toHaveBeenCalled();
  });

  it('submits a future expiry directly with sufficient allowance and clears it after confirmation', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(deadline - 60_000);
    const confirmation = deferred();
    contract.waitForReceipt.mockReturnValueOnce(confirmation.promise);
    const input = submitOrder(expiry, balance);
    await waitFor(() => expect(contract.waitForReceipt).toHaveBeenCalled());
    expect(input.value).toBe(expiry);
    confirmation.resolve({ status: 'success' });
    await screen.findByText(/Order deployed on-chain/);
    expect(contract.approveERC20).not.toHaveBeenCalled();
    expect(contract.writeContract).toHaveBeenCalledWith('createOrder', expect.any(Array), undefined, session);
    expect(contract.writeContract.mock.calls[0][1][7]).toBe(String(deadline / 1000));
    expect(input.value).toBe('');
  });

  it('submits zero for an empty expiry after approval', async () => {
    submitOrder('');
    await screen.findByText(/Order deployed on-chain/);
    expect(contract.approveERC20).toHaveBeenCalledOnce();
    expect(contract.writeContract).toHaveBeenCalledWith('createOrder', expect.any(Array), undefined, session);
    expect(contract.writeContract.mock.calls[0][1][7]).toBe('0');
  });
});
