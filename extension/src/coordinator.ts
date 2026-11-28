export function createCoordinator(run: (platform: string) => Promise<void>) {
  const running = new Set<string>();
  const lastAuto = new Map<string, number>();
  return {
    async start(platform: string, automatic: boolean, accepted: boolean, enabled: boolean) {
      if (!accepted || automatic && !enabled) return 'notice required';
      if (running.has(platform)) return 'already running';
      if (automatic && Date.now() - (lastAuto.get(platform) ?? -Infinity) < 3600000) return 'too soon';
      running.add(platform);
      if (automatic) lastAuto.set(platform, Date.now());
      try { await run(platform); return 'complete'; }
      finally { running.delete(platform); }
    }
  };
}
