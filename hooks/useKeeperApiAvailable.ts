'use client';

import { useEffect, useState } from 'react';

let keeperApiAvailablePromise: Promise<boolean> | null = null;

export function isKeeperApiAvailable(): Promise<boolean> {
  if (process.env.NEXT_PUBLIC_STATIC_EXPORT === 'true') {
    return Promise.resolve(false);
  }

  if (!keeperApiAvailablePromise) {
    keeperApiAvailablePromise = fetch('/api/keeper')
      .then(async (res) => {
        if (!res.ok) return false;

        try {
          await res.json();
          return true;
        } catch {
          return false;
        }
      })
      .catch(() => false);
  }

  return keeperApiAvailablePromise;
}

export function useKeeperApiAvailable(): boolean | null {
  const [apiAvailable, setApiAvailable] = useState<boolean | null>(
    process.env.NEXT_PUBLIC_STATIC_EXPORT === 'true' ? false : null,
  );

  useEffect(() => {
    let mounted = true;

    isKeeperApiAvailable().then((available) => {
      if (mounted) setApiAvailable(available);
    });

    return () => {
      mounted = false;
    };
  }, []);

  return apiAvailable;
}
