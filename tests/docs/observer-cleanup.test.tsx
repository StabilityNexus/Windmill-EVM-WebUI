import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DocsPage from '@/app/docs/page';

vi.mock('@/components/wallet/WalletModal', () => ({
  default: () => null,
}));

class MockIntersectionObserver {
  static instances: MockIntersectionObserver[] = [];

  readonly callback: IntersectionObserverCallback;
  readonly options?: IntersectionObserverInit;
  observed: Element[] = [];
  disconnected = false;

  constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
    this.callback = callback;
    this.options = options;
    MockIntersectionObserver.instances.push(this);
  }

  observe(target: Element) {
    this.observed.push(target);
  }

  unobserve(target: Element) {
    this.observed = this.observed.filter((element) => element !== target);
  }

  disconnect() {
    this.disconnected = true;
    this.observed = [];
  }

  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }

  trigger(isIntersecting: boolean) {
    const entries = this.observed.map(
      (target) => ({ target, isIntersecting }) as IntersectionObserverEntry
    );
    this.callback(entries, this as unknown as IntersectionObserver);
  }
}

describe('DocsPage reveal observer cleanup', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    MockIntersectionObserver.instances = [];
    vi.stubGlobal(
      'IntersectionObserver',
      MockIntersectionObserver as unknown as typeof IntersectionObserver
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('disconnects the previous observer when switching sections and on unmount', () => {
    const { unmount } = render(<DocsPage />);

    expect(MockIntersectionObserver.instances).toHaveLength(0);
    act(() => {
      vi.advanceTimersByTime(50);
    });

    expect(MockIntersectionObserver.instances).toHaveLength(1);
    const firstObserver = MockIntersectionObserver.instances[0];
    expect(firstObserver.observed).toHaveLength(1);
    expect(firstObserver.disconnected).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Price Curves' }));
    expect(firstObserver.disconnected).toBe(true);

    act(() => {
      vi.advanceTimersByTime(50);
    });

    expect(MockIntersectionObserver.instances).toHaveLength(2);
    const secondObserver = MockIntersectionObserver.instances[1];
    expect(secondObserver.observed).toHaveLength(1);
    expect(secondObserver.disconnected).toBe(false);

    unmount();
    expect(secondObserver.disconnected).toBe(true);
  });

  it('does not create an observer when the section changes before the reveal timeout', () => {
    render(<DocsPage />);

    fireEvent.click(screen.getByRole('button', { name: 'API Reference' }));
    act(() => {
      vi.advanceTimersByTime(50);
    });

    expect(MockIntersectionObserver.instances).toHaveLength(1);
    const observer = MockIntersectionObserver.instances[0];
    expect(observer.observed).toHaveLength(1);
    expect(observer.disconnected).toBe(false);
  });
});
