import { afterEach, expect, it, vi } from 'vitest';
import { createCoordinator } from '../src/coordinator';
afterEach(() => vi.useRealTimers());
it('requires notice and auto-sync and starts at most hourly', async () => {
  vi.useFakeTimers(); vi.setSystemTime(10000000);
  const run = vi.fn().mockResolvedValue(undefined);
  const coordinator = createCoordinator(run);
  await coordinator.start('claude', true, false, true);
  await coordinator.start('claude', true, true, false);
  expect(run).not.toHaveBeenCalled();
  await coordinator.start('claude', true, true, true);
  await coordinator.start('claude', true, true, true);
  expect(run).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(3600000);
  await coordinator.start('claude', true, true, true);
  expect(run).toHaveBeenCalledTimes(2);
});
it('refuses a second run while the first is running', async () => {
  let finish!: () => void;
  const coordinator = createCoordinator(() => new Promise<void>(resolve => { finish = resolve; }));
  const first = coordinator.start('claude', false, true, true);
  expect(await coordinator.start('claude', false, true, true)).toBe('already running');
  finish(); await first;
});
