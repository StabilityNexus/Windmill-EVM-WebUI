import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TermsOfUseModal from '@/components/terms/TermsOfUseModal';

const LEGACY_STORAGE_KEY = 'windmill_terms_accepted_v1';

let rafQueue: FrameRequestCallback[] = [];

function flushRaf() {
  const callbacks = rafQueue.splice(0);
  act(() => {
    callbacks.forEach((callback) => callback(0));
  });
}

function stubTermsFetch() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      text: async () => '# Terms of Use\n\nSample terms content.',
    }))
  );
}

describe('TermsOfUseModal storage handling', () => {
  beforeEach(() => {
    localStorage.clear();
    rafQueue = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      rafQueue.push(callback);
      return rafQueue.length;
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders and opens without throwing when storage reads fail', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Storage blocked', 'SecurityError');
    });

    expect(() => render(<TermsOfUseModal />)).not.toThrow();
    flushRaf();

    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('does not re-prompt legacy-accepted users on window focus', () => {
    localStorage.setItem(LEGACY_STORAGE_KEY, 'true');
    render(<TermsOfUseModal />);
    flushRaf();
    expect(screen.queryByRole('dialog')).toBeNull();

    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    flushRaf();

    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('closes the modal on accept even when storage writes fail', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Storage full', 'QuotaExceededError');
    });
    stubTermsFetch();

    render(<TermsOfUseModal />);
    flushRaf();
    flushRaf();

    const checkbox = await screen.findByRole('checkbox');
    fireEvent.click(checkbox);
    const acceptButton = screen.getByRole('button', { name: 'Accept Terms of Use' });
    expect((acceptButton as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(acceptButton);

    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    flushRaf();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('still closes the modal when storage reads and writes both fail', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Storage blocked', 'SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Storage blocked', 'SecurityError');
    });
    stubTermsFetch();

    render(<TermsOfUseModal />);
    flushRaf();
    flushRaf();

    const checkbox = await screen.findByRole('checkbox');
    fireEvent.click(checkbox);
    fireEvent.click(screen.getByRole('button', { name: 'Accept Terms of Use' }));

    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
