'use client';

import { useEffect, useSyncExternalStore } from 'react';

export const KEEPER_API_URL =
  process.env.NEXT_PUBLIC_KEEPER_API_URL || 'http://127.0.0.1:4310/api/keeper';

let keeperApiAvailablePromise: Promise<boolean> | null = null;
let lastKnownAvailability: boolean | null =
  process.env.NEXT_PUBLIC_STATIC_EXPORT === 'true' && !process.env.NEXT_PUBLIC_KEEPER_API_URL
    ? false
    : null;
const listeners = new Set<() => void>();

function notifyListeners(available: boolean | null) {
  lastKnownAvailability = available;
  for (const listener of listeners) {
    listener();
  }
}

async function probeKeeperApi(force = false): Promise<boolean> {
  if (
    !force &&
    process.env.NEXT_PUBLIC_STATIC_EXPORT === 'true' &&
    !process.env.NEXT_PUBLIC_KEEPER_API_URL
  ) {
    return false;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const res = await fetch(KEEPER_API_URL, {
      cache: 'no-store',
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));

    if (!res.ok) return false;

    const data = await res.json();
    return Boolean(data && typeof data === 'object' && 'running' in data);
  } catch {
    return false;
  }
}

export function isKeeperApiAvailable(): Promise<boolean> {
  if (!keeperApiAvailablePromise) {
    keeperApiAvailablePromise = probeKeeperApi().then((available) => {
      notifyListeners(available);
      return available;
    });
  }

  return keeperApiAvailablePromise;
}

export function recheckKeeperApiAvailable(): Promise<boolean> {
  keeperApiAvailablePromise = probeKeeperApi(true).then((available) => {
    notifyListeners(available);
    return available;
  });

  return keeperApiAvailablePromise;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot() {
  return lastKnownAvailability;
}

function getServerSnapshot() {
  return process.env.NEXT_PUBLIC_STATIC_EXPORT === 'true' && !process.env.NEXT_PUBLIC_KEEPER_API_URL
    ? false
    : null;
}

export function useKeeperApiAvailable(): boolean | null {
  const apiAvailable = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useEffect(() => {
    if (lastKnownAvailability === null) {
      isKeeperApiAvailable();
    }
  }, []);

  return apiAvailable;
}
