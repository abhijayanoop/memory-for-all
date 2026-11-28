import { claudeReader } from './claude';
import { chatgptReader } from './chatgpt';
export async function syncPlatform(platform: string, deps: any) {
  if (platform !== 'claude' && platform !== 'chatgpt') throw new Error('Unsupported platform');
  const {fetch, program, clock, settings} = deps;
  let last = -Infinity, token:string | undefined;
  const get = async (path: string) => {
    await clock.sleep(Math.max(0, 500 - (clock.now() - last)));
    last = clock.now();
    const response = await fetch(path, token ? {headers:{Authorization:`Bearer ${token}`}} : undefined);
    if (!response.ok) throw new Error(`Claude request failed: ${response.status}`);
    return response.json();
  };
  try {
    let reader:any = claudeReader();
    if (platform === 'chatgpt') {
      const session = await get('/api/auth/session');
      if (typeof session?.accessToken !== 'string' || !session.accessToken) throw new Error('session: missing accessToken');
      token = session.accessToken;
      const state = program.state ? await program.state() : {};
      reader = chatgptReader(state.chatgpt?.watermark ?? null, !!settings.full);
    }
    const list = await reader.list(get);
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
    const finish:any = {platform, outcome:'ok'};
    if (platform === 'claude' || reader.fullList) finish.full_list = items.map((item:any) => item.chat_id);
    if (watermark) finish.watermark = watermark;
    return await program.finish(finish);
  } catch (error) {
    await program.finish({platform, outcome:'degraded', reason:error instanceof Error ? error.message : String(error)});
    throw error;
  }
}
