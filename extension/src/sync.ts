import { claudeReader } from './claude';
const REQUEST_GAP_MS = 500, DEFAULT_RETRY_MS = 30_000, MAX_RATE_LIMIT_RETRIES = 3;
export async function syncPlatform(platform: string, deps: any) {
  if (platform !== 'claude') throw new Error('Unsupported platform');
  const reader = claudeReader();
  const {fetch, program, clock, settings} = deps;
  let last = -Infinity;
  class LoggedOut extends Error {}
  class Interrupted extends Error {}
  const get = async (path: string) => {
    let response: Response;
    let retries = 0, serverRetries = 0;
    while (true) {
      await clock.sleep(Math.max(0, REQUEST_GAP_MS - (clock.now() - last)));
      last = clock.now();
      response = await fetch(path);
      if (response.status === 429) {
        if (retries++ >= MAX_RATE_LIMIT_RETRIES) throw new Interrupted('rate limit retries exhausted');
        const header = response.headers.get('Retry-After');
        const seconds = header === null ? NaN : Number(header);
        const date = header === null ? NaN : Date.parse(header);
        const delay = Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : Number.isFinite(date) ? Math.max(0, date - clock.now()) : DEFAULT_RETRY_MS;
        await clock.sleep(delay);
        continue;
      }
      if (response.status >= 500 && serverRetries++ === 0) continue;
      break;
    }
    if (response.status === 401 || response.status === 403 || response.redirected && response.url.includes('/login') || response.ok && response.headers.get('content-type')?.includes('text/html')) throw new LoggedOut('please log in to claude.ai');
    if (!response.ok) throw new Error(`request ${path.split('?')[0]}: HTTP ${response.status}`);
    try { return await response.json(); } catch { throw new Error(`request ${path.split('?')[0]}: invalid JSON`); }
  };
  try {
    const list = await reader.list(get, settings);
    const items = list.map((c: any) => ({chat_id:c.chat_id, updated:c.updated, archived:c.archived, project:c.project}));
    const needed = new Set<string>();
    for (let i = 0; i < items.length; i += 100) {
      const result = await program.needs({platform, items:items.slice(i, i + 100)});
      for (const id of result.needed) needed.add(id);
    }
    let done = 0;
    settings.progress?.(done, needed.size);
    for (const item of list) {
      if (!needed.has(item.chat_id)) continue;
      const chat = await reader.fetch(get, item);
      await program.save({conversation:reader.convert(item, chat)});
      settings.progress?.(++done, needed.size);
    }
    const watermark = list.map((item:any) => item.updated).sort().at(-1);
    const finish:any = {platform, outcome:'ok', full_list:items.map((item:any) => item.chat_id)};
    if (watermark) finish.watermark = watermark;
    return await program.finish(finish);
  } catch (error) {
    await program.finish(error instanceof Interrupted ? {platform, outcome:'interrupted'} : error instanceof LoggedOut ? {platform, outcome:'logged_out'} : {platform, outcome:'degraded', reason:error instanceof Error ? error.message : String(error)});
    throw error;
  }
}
