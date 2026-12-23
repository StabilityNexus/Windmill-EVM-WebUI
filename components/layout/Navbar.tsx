'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { useWallet } from '@/context/WalletContext';
import { WALLET_MESSAGES } from '@/utils/constants';
import { AlertCircle, X } from 'lucide-react';
import {
  Navbar as BaseNavbar,
  NavBody,
  NavItems,
  MobileNav,
  MobileNavHeader,
  MobileNavToggle,
  MobileNavMenu,
  NavbarButton,
} from '@/components/ui/resizable-navbar';
import { ThemeToggle } from '@/components/ui/theme-toggle';

const focusRingClass =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-neutral-500 dark:focus-visible:ring-offset-neutral-950';

const desktopPillBase = `inline-flex h-8 items-center justify-center rounded-full px-3.5 text-xs font-bold whitespace-nowrap transition-colors ${focusRingClass}`;

export default function Navbar() {
  const {
    isConnected,
    address,
    chainId,
    network,
    walletModalOpen,
    walletError,
    setWalletModalOpen,
    disconnectWallet,
    switchNetwork,
    clearWalletError,
  } = useWallet();
  const pathname = usePathname();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [networkDropdownOpen, setNetworkDropdownOpen] = useState(false);
  const [mobileNetworkDropdownOpen, setMobileNetworkDropdownOpen] = useState(false);
  const networkDropdownRef = useRef<HTMLDivElement>(null);

  const networks = ['Localhost', 'Sepolia', 'Ethereum', 'Base', 'Polygon', 'BSC', 'ETC'];
  const connectedNetworkLabel = chainId !== null ? network : 'Unknown';
  const networkDotClass = chainId !== null ? 'bg-emerald-500' : 'bg-amber-400';

  useEffect(() => {
    if (!networkDropdownOpen) return;

    const handleOutsideClick = (event: MouseEvent) => {
      if (!networkDropdownRef.current?.contains(event.target as Node)) {
        setNetworkDropdownOpen(false);
      }
    };

    const handleEscapeKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setNetworkDropdownOpen(false);
      }
    };

    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleEscapeKey);

    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleEscapeKey);
    };
  }, [networkDropdownOpen]);

  const navItems = [
    { name: 'Home', link: '/' },
    { name: 'Dashboard', link: '/dashboard' },
    { name: 'How It Works', link: '/how-it-works' },
    { name: 'Stats', link: '/stats' },
    { name: 'Keepers', link: '/keepers' },
    { name: 'Support', link: '/support' },
    { name: 'Docs', link: '/docs' },
  ].map((item) => ({
    ...item,
    active:
      item.link === '/'
        ? pathname === '/'
        : pathname === item.link || pathname?.startsWith(`${item.link}/`),
  }));

  return (
    <div className="fixed top-6 left-0 right-0 z-50 flex flex-col items-center w-full pointer-events-none">
      <BaseNavbar className="w-full max-w-7xl px-4 pointer-events-auto">
        {/* Desktop Navigation using resizable NavBody */}
        <NavBody>
          {/* Logo */}
          <Link href="/" className="relative z-20 flex items-center gap-2 group cursor-pointer shrink-0 justify-self-start">
            <Image src="/windmill-logo.svg" alt="Windmill" width={36} height={36} priority className="shrink-0" />
            <span className="font-sans text-base font-bold tracking-tight text-black dark:text-white">
              WINDMILL
            </span>
          </Link>

          {/* Desktop Nav Items */}
          <NavItems items={navItems} />

          {/* Wallet Actions & Theme Switcher */}
          <div className="relative z-30 flex min-w-0 max-w-full items-center gap-1.5 shrink-0 justify-self-end pointer-events-auto xl:gap-2 2xl:gap-2.5">
            {/* Theme Toggle Button */}
            <ThemeToggle />

            {isConnected ? (
              <div className="flex min-w-0 items-center gap-1.5 xl:gap-2">
                {/* Network select indicator */}
                <div className="relative" ref={networkDropdownRef}>
                  <button
                    type="button"
                    aria-expanded={networkDropdownOpen}
                    onClick={() => setNetworkDropdownOpen(!networkDropdownOpen)}
                    className={`${desktopPillBase} max-w-[130px] gap-2 border border-neutral-200 bg-neutral-100 uppercase tracking-wider text-black hover:bg-neutral-200 dark:border-neutral-800 dark:bg-neutral-900 dark:text-white dark:hover:bg-neutral-800 cursor-pointer 2xl:max-w-none`}
                  >
                    <span className={`h-2 w-2 shrink-0 rounded-full ${networkDotClass}`} />
                    <span className="truncate">{connectedNetworkLabel}</span>
                    <span aria-hidden="true" className="text-[10px] leading-none">▾</span>
                  </button>
                  {networkDropdownOpen && (
                    <div className="absolute right-0 mt-2 w-32 rounded-2xl border border-neutral-200 bg-white p-1.5 shadow-2xl z-50 dark:border-neutral-800 dark:bg-neutral-900">
                      {networks.map((net) => (
                        <button
                          key={net}
                          type="button"
                          onClick={() => {
                            switchNetwork(net);
                            setNetworkDropdownOpen(false);
                          }}
                          className={`w-full text-left rounded-xl px-3 py-1.5 text-[10px] font-semibold hover:bg-neutral-50 dark:hover:bg-neutral-800 text-black dark:text-white transition-colors cursor-pointer ${focusRingClass}`}
                        >
                          {net}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Connected Wallet Disconnect CTA */}
                <NavbarButton
                  onClick={disconnectWallet}
                  variant="dark"
                  className={`${desktopPillBase} !px-3.5 !py-0 border-none bg-black text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200 2xl:!px-4`}
                >
                  {address}
                </NavbarButton>
              </div>
            ) : (
              <NavbarButton
                onClick={() => setWalletModalOpen(true)}
                variant="dark"
                className={`${desktopPillBase} !px-3.5 !py-0 border-none bg-black text-white shadow-sm hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200 2xl:!px-4`}
              >
                Connect Wallet
              </NavbarButton>
            )}
          </div>
        </NavBody>

        {/* Mobile Navigation */}
        <MobileNav className="w-full max-w-[calc(100vw-2rem)]">
          <MobileNavHeader className="px-4 py-2">
            {/* Logo */}
            <Link href="/" onClick={() => setIsMobileMenuOpen(false)} className="flex items-center gap-2">
              <Image src="/windmill-logo.svg" alt="Windmill" width={32} height={32} className="shrink-0" />
              <span className="font-sans text-base font-bold tracking-tight text-black dark:text-white">
                WINDMILL
              </span>
            </Link>
            <div className="flex items-center gap-2">
              <ThemeToggle />
              <MobileNavToggle
                isOpen={isMobileMenuOpen}
                onClick={() => {
                  setIsMobileMenuOpen(!isMobileMenuOpen);
                  if (isMobileMenuOpen) setMobileNetworkDropdownOpen(false);
                }}
              />
            </div>
          </MobileNavHeader>

          <MobileNavMenu
            isOpen={isMobileMenuOpen}
            onClose={() => setIsMobileMenuOpen(false)}
            className="max-h-[calc(100dvh-6rem)] overflow-y-auto bg-white/95 border border-neutral-100/50 backdrop-blur-xl p-6 rounded-2xl shadow-xl mt-4 dark:bg-neutral-900/95 dark:border-neutral-800/80"
          >
            <div className="flex flex-col gap-4 w-full">
              {navItems.map((item) => (
                <Link
                  key={item.name}
                  href={item.link}
                  onClick={() => {
                    setIsMobileMenuOpen(false);
                    setMobileNetworkDropdownOpen(false);
                  }}
                  aria-current={item.active ? 'page' : undefined}
                  className={`py-1 text-base font-semibold transition-colors duration-200 ${
                    item.active
                      ? 'text-black dark:text-white font-bold'
                      : 'text-neutral-600 dark:text-neutral-400 hover:text-black dark:hover:text-white'
                  }`}
                >
                  {item.name}
                </Link>
              ))}

              <div className="h-[1px] bg-neutral-100 dark:bg-neutral-800 my-2" />

              {/* Theme Switcher in Mobile Menu */}
              <div className="flex items-center justify-between py-1">
                <span className="text-xs font-bold text-neutral-500 dark:text-neutral-400">Theme</span>
                <ThemeToggle variant="segmented" />
              </div>

              <div className="h-[1px] bg-neutral-100 dark:bg-neutral-800 my-1" />

              {/* Wallet Button */}
              {isConnected ? (
                <div className="flex flex-col gap-3">
                  <div className="relative">
                    <button
                      type="button"
                      aria-expanded={mobileNetworkDropdownOpen}
                      aria-controls="mobile-network-options"
                      onClick={() => setMobileNetworkDropdownOpen((open) => !open)}
                      className={`flex h-10 w-full items-center justify-between rounded-full border border-neutral-200 bg-neutral-100 px-4 text-xs font-bold text-black transition-colors hover:bg-neutral-200 dark:border-neutral-800 dark:bg-neutral-800/80 dark:text-white dark:hover:bg-neutral-800 cursor-pointer ${focusRingClass}`}
                    >
                      <span>Network</span>
                      <span className="inline-flex items-center gap-2 uppercase tracking-wider text-neutral-600 dark:text-neutral-300">
                        <span className={`h-2 w-2 shrink-0 rounded-full ${networkDotClass}`} />
                        <span>{connectedNetworkLabel}</span>
                        <span aria-hidden="true" className="text-[10px] leading-none">▾</span>
                      </span>
                    </button>
                    {mobileNetworkDropdownOpen && (
                      <div
                        id="mobile-network-options"
                        className="mt-2 grid max-h-32 grid-cols-1 gap-1 overflow-y-auto rounded-xl border border-neutral-100 bg-white p-1.5 shadow-sm dark:border-neutral-800 dark:bg-neutral-900"
                      >
                        {networks.map((net) => (
                          <button
                            key={net}
                            type="button"
                            aria-current={
                              chainId !== null && network.toLowerCase() === net.toLowerCase()
                                ? 'true'
                                : undefined
                            }
                            onClick={() => {
                              switchNetwork(net);
                              setMobileNetworkDropdownOpen(false);
                            }}
                            className={`rounded-lg px-3 py-2 text-left text-xs font-semibold text-black hover:bg-neutral-50 dark:text-white dark:hover:bg-neutral-800 transition-colors cursor-pointer ${focusRingClass}`}
                          >
                            {net}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <NavbarButton
                    onClick={() => {
                      disconnectWallet();
                      setIsMobileMenuOpen(false);
                      setMobileNetworkDropdownOpen(false);
                    }}
                    variant="dark"
                    className={`inline-flex h-10 w-full items-center justify-center rounded-full !px-4 !py-0 text-xs font-bold transition-colors border-none bg-black text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200 ${focusRingClass}`}
                  >
                    Disconnect {address}
                  </NavbarButton>
                </div>
              ) : (
                <NavbarButton
                  onClick={() => {
                    setWalletModalOpen(true);
                    setIsMobileMenuOpen(false);
                    setMobileNetworkDropdownOpen(false);
                  }}
                  variant="dark"
                  className={`inline-flex h-10 w-full items-center justify-center rounded-full !px-4 !py-0 text-xs font-bold transition-colors border-none bg-black text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200 ${focusRingClass}`}
                >
                  Connect Wallet
                </NavbarButton>
              )}
            </div>
          </MobileNavMenu>
        </MobileNav>
      </BaseNavbar>

      {walletError && !walletModalOpen && (
        <div
          role="alert"
          className="relative z-[70] mt-5 flex w-[calc(100%-2rem)] max-w-md items-start justify-between gap-3 rounded-2xl border border-red-200 bg-white/95 px-4 py-3 text-xs font-medium text-red-700 shadow-lg backdrop-blur-md pointer-events-auto dark:border-red-900/60 dark:bg-neutral-900/95 dark:text-red-300"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <p>{walletError}</p>
          </div>
          <button
            type="button"
            onClick={clearWalletError}
            aria-label={WALLET_MESSAGES.dismissError}
            className="rounded-full p-0.5 text-red-600/80 hover:bg-red-100 hover:text-red-800 dark:text-red-300/80 dark:hover:bg-red-950/60 dark:hover:text-red-200 transition-colors cursor-pointer"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}
