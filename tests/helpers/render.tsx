import React from 'react';
import { fireEvent, render, renderHook, screen } from '@testing-library/react';
import { WalletProvider, useWallet } from '@/context/WalletContext';
import { useContract } from '@/hooks/useContract';
import WalletModal from '@/components/wallet/WalletModal';

/** Wallet context plus the contract helpers that read the connected session. */
export function renderWallet() {
  return renderHook(() => ({ wallet: useWallet(), contract: useContract() }), { wrapper: WalletProvider });
}

function ModalHarness() {
  const { setWalletModalOpen, isConnected, fullAddress } = useWallet();
  return (
    <>
      <button type="button" onClick={() => setWalletModalOpen(true)}>
        Open wallets
      </button>
      <output aria-label="session">{isConnected ? fullAddress : 'disconnected'}</output>
      <WalletModal />
    </>
  );
}

export function renderModal() {
  return render(
    <WalletProvider>
      <ModalHarness />
    </WalletProvider>
  );
}

export function openModal() {
  fireEvent.click(screen.getByRole('button', { name: 'Open wallets' }));
}

export function sessionText() {
  return screen.getByLabelText('session').textContent;
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A wallet option button in the modal, matched by its leading wallet name. */
export function walletButton(name: string) {
  return screen.getByRole('button', { name: new RegExp(`^${escapeRegExp(name)}\\b`) });
}

export function queryWalletButtons(name: string) {
  return screen.queryAllByRole('button', { name: new RegExp(`^${escapeRegExp(name)}\\b`) });
}
