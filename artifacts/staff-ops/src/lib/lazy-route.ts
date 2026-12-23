import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

export const CHUNK_RELOAD_STORAGE_KEY = 'staff-ops:chunk-reload-path';

const CHUNK_ERROR_PATTERNS = [
  /Failed to fetch dynamically imported module/i,
  /error loading dynamically imported module/i,
  /Importing a module script failed/i,
  /Unable to preload CSS/i,
  /Loading chunk [\w-]+ failed/i,
];

export function isChunkLoadError(error: unknown): boolean {
  if (!error) return false;
  const name = typeof error === 'object' && 'name' in error ? String((error as { name?: unknown }).name ?? '') : '';
  if (name === 'ChunkLoadError') return true;
  const message = error instanceof Error
    ? error.message
    : typeof error === 'string'
      ? error
      : typeof error === 'object' && 'message' in error
        ? String((error as { message?: unknown }).message ?? '')
        : '';
  return CHUNK_ERROR_PATTERNS.some((pattern) => pattern.test(message));
}

export function clearChunkReloadFlag(storage?: Pick<Storage, 'removeItem'> | null): void {
  try {
    const store = storage === undefined ? (typeof window !== 'undefined' ? window.sessionStorage : null) : storage;
    store?.removeItem(CHUNK_RELOAD_STORAGE_KEY);
  } catch {
    // Ignore storage access restrictions (e.g. private browsing).
  }
}

export function tryRecoverChunkError(
  error: unknown,
  options?: {
    storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
    pathname?: string;
    reload?: () => void;
  },
): boolean {
  if (!isChunkLoadError(error)) return false;
  const store = options?.storage === undefined
    ? (typeof window !== 'undefined' ? window.sessionStorage : null)
    : options.storage;
  const pathname = options?.pathname ?? (typeof window !== 'undefined' ? window.location.pathname : '/');
  const reload = options?.reload ?? (() => {
    if (typeof window !== 'undefined') window.location.reload();
  });
  try {
    if (store?.getItem(CHUNK_RELOAD_STORAGE_KEY) === pathname) {
      return false;
    }
    store?.setItem(CHUNK_RELOAD_STORAGE_KEY, pathname);
  } catch {
    // If sessionStorage is unavailable, do not reload blindly to avoid infinite loops.
    return false;
  }
  reload();
  return true;
}

export function lazyNamed<
  TModule extends Record<string, unknown>,
  TKey extends keyof TModule,
>(
  loader: () => Promise<TModule>,
  exportName: TKey,
): LazyExoticComponent<TModule[TKey] extends ComponentType<any> ? TModule[TKey] : never> {
  return lazy(async () => {
    try {
      const mod = await loader();
      clearChunkReloadFlag();
      return {
        default: mod[exportName] as TModule[TKey] extends ComponentType<any> ? TModule[TKey] : never,
      };
    } catch (error) {
      if (tryRecoverChunkError(error)) {
        return new Promise<never>(() => {});
      }
      throw error;
    }
  });
}
