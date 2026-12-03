import { AsyncLocalStorage } from 'async_hooks';

/**
 * Which world a run lives in. Sandbox runs read recorded sample data (so scenarios repeat exactly);
 * real runs ALWAYS use live sources and never read a fixture. EXTERNAL_MODE=replay forces recorded data
 * everywhere (offline demos only).
 */
export const scopeStore = new AsyncLocalStorage<{ scope: 'sandbox' | 'live' }>();

export const currentScope = () => scopeStore.getStore()?.scope ?? 'live';
export const useLive = () => currentScope() !== 'sandbox' && process.env.EXTERNAL_MODE !== 'replay';
export const modeLabel = () => (useLive() ? 'live' : 'recorded');
