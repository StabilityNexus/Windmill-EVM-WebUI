'use client';

import React, { useEffect, useId, useRef, useCallback, useState } from 'react';
import { INJECTED_WALLET_ID, useWallet, type WalletOption } from '@/context/WalletContext';
import { Wallet, Shield, Sparkles, Key, Globe, ArrowRight, X, AlertCircle, ExternalLink } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';

// WalletConnect is not offered: no WalletConnect SDK is installed, and the old
// option ignored the selection and connected whatever owned window.ethereum.
const FALLBACK_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  'io.metamask': Wallet,
  'com.coinbase.wallet': Shield,
  'me.rainbow': Sparkles,
  [INJECTED_WALLET_ID]: Globe,
};

function describeWallet(option: WalletOption): string {
  if (option.id === INJECTED_WALLET_ID) return 'Wallet injected by your browser';
  return option.installed ? 'Detected in this browser' : 'Not installed';
}

function WalletIcon({ option, className }: { option: WalletOption; className: string }) {
  if (option.icon) {
    return <Image src={option.icon} alt="" width={32} height={32} unoptimized className={className} />;
  }
  const Icon = FALLBACK_ICONS[option.id] ?? Key;
  return <Icon className={className} />;
}

// ─── Externalized Labels (ready for i18n adoption) ──────────────
const LABELS = {
  close: 'Close',
} as const;

export default function WalletModal() {
  const {
    walletModalOpen,
    setWalletModalOpen,
    isConnecting,
    connectingWallet,
    connectWallet,
    cancelPendingRestore,
    walletError,
    clearWalletError,
    walletOptions,
    refreshWallets,
  } = useWallet();

  const modalRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const [installTarget, setInstallTarget] = useState<WalletOption | null>(null);

  const closeModal = useCallback(() => {
    setInstallTarget(null);
    setWalletModalOpen(false);
  }, [setWalletModalOpen]);

  // Ask wallets that loaded after the page to announce themselves.
  useEffect(() => {
    if (walletModalOpen) refreshWallets();
  }, [walletModalOpen, refreshWallets]);

  useEffect(() => {
    if (!walletModalOpen) {
      previousFocusRef.current?.focus();
      previousFocusRef.current = null;
      clearWalletError();
      return;
    }

    if (!previousFocusRef.current) {
      previousFocusRef.current = document.activeElement as HTMLElement | null;
    }
    modalRef.current?.focus();

    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isConnecting) closeModal();
    };
    document.addEventListener('keydown', handleEscape);
    return () => document.removeEventListener('keydown', handleEscape);
  }, [walletModalOpen, isConnecting, closeModal, clearWalletError]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.key !== 'Tab') return;

      const focusable = modalRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      );

      if (!focusable || focusable.length === 0) {
        e.preventDefault();
        modalRef.current?.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      // Guard: when focus is on the modal container itself (initial state)
      if (document.activeElement === modalRef.current) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
        return;
      }

      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    },
    [],
  );

  if (!walletModalOpen) return null;

  const handleSelect = (option: WalletOption) => {
    clearWalletError();
    // Clicking any wallet, installed or not, is an explicit choice over restore.
    cancelPendingRestore();
    if (!option.installed) {
      setInstallTarget(option);
      return;
    }
    setInstallTarget(null);
    void connectWallet(option.id);
  };

  const connectingOption = walletOptions.find((w) => w.name === connectingWallet);

  return (
    <div
      ref={modalRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      tabIndex={-1}
      onKeyDown={handleKeyDown}
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
    >
      {/* Backdrop */}
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-black/40 backdrop-blur-sm"
        onClick={() => !isConnecting && closeModal()}
      />

      {/* Modal Card */}
      <div className="relative w-full max-w-md overflow-hidden rounded-3xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-6 text-black dark:text-white shadow-2xl transition-all duration-300">
        {/* Modal Header */}
        <div className="mb-6 flex items-center justify-between">
          <h3 id={titleId} className="text-xl font-bold tracking-tight text-black dark:text-white">Connect a Wallet</h3>
          <button
            type="button"
            aria-label={LABELS.close}
            onClick={() => !isConnecting && closeModal()}
            disabled={isConnecting}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-500 dark:text-neutral-400 hover:bg-neutral-200 dark:hover:bg-neutral-700 hover:text-black dark:hover:text-white transition-colors disabled:opacity-50 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {isConnecting ? (
          /* Connecting Screen */
          <div className="flex flex-col items-center justify-center py-12 text-center">
            <div className="relative mb-6 flex h-20 w-20 items-center justify-center">
              <span className="absolute inset-0 rounded-full border-4 border-neutral-100 dark:border-neutral-800" />
              <span className="absolute inset-0 rounded-full border-4 border-t-black dark:border-t-white border-r-transparent border-b-transparent border-l-transparent animate-spin" />
              <span className="text-black dark:text-white">
                {connectingOption ? (
                  <WalletIcon option={connectingOption} className="w-8 h-8" />
                ) : (
                  <Key className="w-8 h-8" />
                )}
              </span>
            </div>
            <h4 className="text-lg font-semibold text-black dark:text-white">Connecting to {connectingWallet}...</h4>
            <p className="mt-2 text-sm text-neutral-500 dark:text-neutral-400">
              Please approve the connection prompt in your wallet extension.
            </p>
          </div>
        ) : (
          /* Selection Screen */
          <div className="flex flex-col gap-3">
            {walletError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <p>{walletError}</p>
              </div>
            )}
            {installTarget && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <p>
                  {installTarget.name} is not installed in this browser.{' '}
                  {installTarget.installUrl && (
                    <a
                      href={installTarget.installUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 underline underline-offset-2"
                    >
                      Install {installTarget.name}
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </a>
                  )}
                  , then refresh this page.
                </p>
              </div>
            )}
            <div className="flex max-h-[50vh] flex-col gap-3 overflow-y-auto">
            {walletOptions.map((wallet) => {
              return (
                <button
                  key={wallet.id}
                  type="button"
                  onClick={() => handleSelect(wallet)}
                  className="flex w-full items-center gap-4 rounded-2xl border border-neutral-100 dark:border-neutral-800/80 bg-neutral-50/50 dark:bg-neutral-800/40 p-4 text-left hover:bg-neutral-50 dark:hover:bg-neutral-800 hover:border-neutral-300 dark:hover:border-neutral-700 transition-all duration-200 group active:scale-[0.99] cursor-pointer"
                >
                  <span className="text-neutral-700 dark:text-neutral-300 transition-transform duration-300 group-hover:scale-110">
                    <WalletIcon option={wallet} className="w-8 h-8" />
                  </span>
                  <div className="flex-1">
                    <h4 className="font-semibold text-black dark:text-white">{wallet.name}</h4>
                    <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">{describeWallet(wallet)}</p>
                  </div>
                  <span className="text-neutral-400 dark:text-neutral-500 group-hover:text-neutral-800 dark:group-hover:text-white transition-colors">
                    <ArrowRight className="w-4 h-4" />
                  </span>
                </button>
              );
            })}
            </div>
<div className="mt-4 text-center">
  <p className="text-xs text-neutral-400 dark:text-neutral-500">
    By connecting, you agree to our{' '}
    <Link
      href="/terms"
      onClick={closeModal}
      className="underline underline-offset-2 hover:text-neutral-600 dark:hover:text-neutral-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-400"
    >
      Terms of Service
    </Link>
    {' '}&amp;{' '}
    <Link
      href="/privacy"
      onClick={closeModal}
      className="underline underline-offset-2 hover:text-neutral-600 dark:hover:text-neutral-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-400"
    >
      Privacy Policy
    </Link>
    .
  </p>
</div>
                 </div>
        )}
      </div>
    </div>
  );
}