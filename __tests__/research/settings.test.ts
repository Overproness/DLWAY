import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { installLocalStorageShim, uninstallLocalStorageShim } from '../helpers/localStorageShim';
beforeEach(() => { vi.resetModules(); installLocalStorageShim(); }); afterEach(() => uninstallLocalStorageShim());
it('migrates an existing Copilot profile idempotently, preserving its model and preferences', async () => {
  const { defaultAISettings } = await import('@/lib/account-store');
  const legacy = { ...defaultAISettings(), provider: 'openai-compatible' as const, model: 'custom-model', baseUrl: 'https://example.invalid/v1', apiKey: 'migration-test-secret' };
  localStorage.setItem('studio:ai', JSON.stringify(legacy));
  const settings = await import('@/lib/ai/settings'), first = settings.migrateProviderSettings(legacy), second = settings.migrateProviderSettings(legacy);
  expect(second).toEqual(first); expect(first.profiles[0].model).toBe('custom-model'); expect(localStorage.getItem('studio:ai')).toBeNull();
  expect(localStorage.getItem('studio:ai:v2')).not.toContain('migration-test-secret');
  expect((await import('@/lib/ai/credentials')).getCredential(first.profiles[0].credentialRef)).toBe('migration-test-secret');
});
it('keeps corrupt new and old records intact for recovery', async () => {
  const { defaultAISettings } = await import('@/lib/account-store'); localStorage.setItem('studio:ai:v2', '{broken'); localStorage.setItem('studio:ai', 'old recovery record');
  (await import('@/lib/ai/settings')).migrateProviderSettings({ ...defaultAISettings(), apiKey: 'do-not-persist' });
  expect(localStorage.getItem('studio:ai:v2')).toBe('{broken'); expect(localStorage.getItem('studio:ai')).toBe('old recovery record');
  expect(localStorage.getItem('studio:credential:previous-copilot')).toBeNull();
});
