// @vitest-environment node
import React from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { WalletProvider } from '@/context/WalletContext';
import Navbar from '@/components/layout/Navbar';
import WalletModal from '@/components/wallet/WalletModal';

describe('F. Server-side rendering', () => {
  it('Test 40: wallet UI renders on the server without touching browser APIs', () => {
    expect(typeof window).toBe('undefined');

    const html = renderToString(
      <WalletProvider>
        <Navbar />
        <WalletModal />
      </WalletProvider>
    );

    expect(html).toContain('Connect Wallet');
    expect(html).not.toContain('role="dialog"');
  });
});
