export function createCoordinator(run: (platform: string, full?: boolean) => Promise<void>, storage?: {get: (key: string) => Promise<number | undefined>, set: (key: string, value: number) => Promise<void>}) {
  const running = new Set<string>();
  const lastAuto = new Map<string, number>();
  return {
    async start(platform: string, automatic: boolean, accepted: boolean, enabled: boolean, full = false) {
      if (!accepted || automatic && !enabled) return 'notice required';
      if (running.has(platform)) return 'already running';
      running.add(platform);
      try {
        const key = `lastAutoSync_${platform}`;
        const last = storage ? await storage.get(key) : lastAuto.get(platform);
        if (automatic && Date.now() - (last ?? -Infinity) < 3600000) return 'too soon';
        if (automatic) { if (storage) await storage.set(key, Date.now()); else lastAuto.set(platform, Date.now()); }
        await run(platform, full); return 'complete';
      }
      finally { running.delete(platform); }
    }
  };
}
