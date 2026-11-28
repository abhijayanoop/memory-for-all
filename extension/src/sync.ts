export async function syncPlatform(platform: string, deps: any) {
  if (platform !== 'claude') throw new Error('Unsupported platform');
  const {fetch, program, clock, settings} = deps;
  let last = -Infinity;
  const get = async (path: string) => {
    await clock.sleep(Math.max(0, 500 - (clock.now() - last)));
    last = clock.now();
    const response = await fetch(path);
    if (!response.ok) throw new Error(`Claude request failed: ${response.status}`);
    return response.json();
  };
  const required = (object: any, fields: string[], step: string) => {
    if (!object || typeof object !== 'object') throw new Error(`${step}: expected object`);
    for (const field of fields) if (!(field in object)) throw new Error(`${step}: missing ${field}`);
  };
  try {
    const orgs = await get('/api/organizations');
    if (!Array.isArray(orgs) || orgs.length !== 1) throw new Error('Claude requires exactly one organization');
    required(orgs[0], ['uuid'], 'organizations');
    const base = `/api/organizations/${encodeURIComponent(orgs[0].uuid)}/chat_conversations`;
    const list = await get(base);
    if (!Array.isArray(list)) throw new Error('list: expected array');
    const items = list.map((c: any) => {
      required(c, ['uuid','name','created_at','updated_at','is_archived','project_uuid'], 'list');
      return {chat_id:c.uuid, updated:c.updated_at, archived:c.is_archived, project:c.project_uuid};
    });
    const needed = new Set<string>();
    for (let i = 0; i < items.length; i += 100) {
      const result = await program.needs({platform, items:items.slice(i, i + 100)});
      for (const id of result.needed) needed.add(id);
    }
    let done = 0;
    settings.progress?.(done, needed.size);
    for (const item of list) {
      if (!needed.has(item.uuid)) continue;
      const chat = await get(`${base}/${encodeURIComponent(item.uuid)}?tree=True&rendering_mode=messages`);
      required(chat, ['current_leaf_message_uuid','chat_messages'], 'chat');
      if (!Array.isArray(chat.chat_messages)) throw new Error('chat: invalid chat_messages');
      const byId = new Map<string, any>();
      for (const m of chat.chat_messages) { required(m, ['uuid','parent_message_uuid','sender'], 'message'); byId.set(m.uuid, m); }
      const chain: any[] = [], seen = new Set<string>();
      let id = chat.current_leaf_message_uuid;
      while (id) {
        if (seen.has(id) || !byId.has(id)) throw new Error('chat: invalid message tree');
        seen.add(id); const message = byId.get(id); chain.push(message); id = message.parent_message_uuid;
      }
      const messages = chain.reverse().filter(m => m.sender === 'human' || m.sender === 'assistant').map(m => {
        if (!('content' in m) && !('text' in m)) throw new Error('message: missing content or text');
        const text = 'content' in m ? (Array.isArray(m.content) ? m.content.filter((b:any) => b.type === 'text').map((b:any) => b.text).join('\n') : '') : m.text;
        const attachments = [...(m.attachments || []), ...(m.files || [])].map((a:any) => a.file_name || a.name).filter((n:any) => typeof n === 'string');
        return {sender:m.sender === 'human' ? 'user' : 'assistant', time:m.created_at || null, text, attachments};
      });
      await program.save({conversation:{platform, chat_id:item.uuid,title:item.name,created:item.created_at,updated:item.updated_at,archived:item.is_archived,project:item.project_uuid,messages}});
      settings.progress?.(++done, needed.size);
    }
    const watermark = list.map((item:any) => item.updated_at).sort().at(-1);
    const finish:any = {platform, outcome:'ok', full_list:items.map((item:any) => item.chat_id)};
    if (watermark) finish.watermark = watermark;
    return await program.finish(finish);
  } catch (error) {
    await program.finish({platform, outcome:'degraded', reason:error instanceof Error ? error.message : String(error)});
    throw error;
  }
}
