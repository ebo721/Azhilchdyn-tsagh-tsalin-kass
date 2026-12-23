import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CHUNK_RELOAD_STORAGE_KEY,
  clearChunkReloadFlag,
  isChunkLoadError,
  tryRecoverChunkError,
} from './lazy-route.ts';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value); },
    removeItem: (key: string) => { map.delete(key); },
  };
}

describe('lazy-route chunk error recovery', () => {
  it('recognizes dynamic import and chunk load errors across browsers', () => {
    assert.equal(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: https://app/assets/Payroll-123.js')), true);
    assert.equal(isChunkLoadError(new Error('error loading dynamically imported module')), true);
    assert.equal(isChunkLoadError(new Error('Importing a module script failed.')), true);
    assert.equal(isChunkLoadError(new Error('Unable to preload CSS for assets/Payroll.css')), true);
    const named = new Error('chunk');
    named.name = 'ChunkLoadError';
    assert.equal(isChunkLoadError(named), true);
    assert.equal(isChunkLoadError(new Error('Regular runtime error')), false);
    assert.equal(isChunkLoadError(null), false);
  });

  it('reloads once per path on chunk error and prevents reload loops on repeat failure', () => {
    const storage = memoryStorage();
    let reloads = 0;
    const reload = () => { reloads += 1; };
    const chunkErr = new TypeError('Failed to fetch dynamically imported module');

    assert.equal(tryRecoverChunkError(chunkErr, { storage, pathname: '/payroll', reload }), true);
    assert.equal(reloads, 1);
    assert.equal(storage.getItem(CHUNK_RELOAD_STORAGE_KEY), '/payroll');

    // Second failure on the same path must not reload again (lets ErrorBoundary render fallback)
    assert.equal(tryRecoverChunkError(chunkErr, { storage, pathname: '/payroll', reload }), false);
    assert.equal(reloads, 1);

    // After a successful load clears the flag, a future deploy error can recover once again
    clearChunkReloadFlag(storage);
    assert.equal(tryRecoverChunkError(chunkErr, { storage, pathname: '/payroll', reload }), true);
    assert.equal(reloads, 2);
  });

  it('ignores non-chunk errors without reloading', () => {
    const storage = memoryStorage();
    let reloads = 0;
    assert.equal(
      tryRecoverChunkError(new Error('Network timeout'), { storage, pathname: '/cash', reload: () => { reloads += 1; } }),
      false,
    );
    assert.equal(reloads, 0);
  });
});
