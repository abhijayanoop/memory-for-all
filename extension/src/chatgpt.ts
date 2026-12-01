import type { Reader } from './claude';
const required = {list:['id','title','create_time','update_time','is_archived','gizmo_id'], chat:['mapping','current_node']};
function check(value:any, fields:string[], step:string) {
  if (!value || typeof value !== 'object') throw new Error(`${step}: expected object`);
  for (const field of fields) if (!(field in value)) throw new Error(`${step}: missing ${field}`);
}
const date = (value:any) => value == null ? null : new Date(typeof value === 'string' && value.trim() && !Number.isFinite(Number(value)) ? value : Number(value) * 1000).toISOString();
function plain(text:string) {
  return text.replace(/<Entity\b[^>]*\bvalue="([^"]*)"[^>]*\/>/gi, '$1').replace(/<\/?badge\b[^>]*>/gi, '');
}
export function chatgptReader(watermark:string | null, full:boolean): Reader & {fullList:boolean; unresolvedProjects:number} {
  return {
    required, fullList:true, unresolvedProjects:0,
    async list(get) {
      const byId = new Map<string, any>();
      for (const archived of [false, true]) {
        const listName = archived ? 'archived' : 'active';
        let count = 0;
        let total:number | undefined;
        let unstableTotal = false;
        const seen = new Set<string>();
        for (let offset = 0;;) {
          const page = await get(`/backend-api/conversations?offset=${offset}&limit=100&order=updated&is_archived=${archived}`);
          if (!Array.isArray(page?.items)) throw new Error('list: missing items');
          if (page.has_missing_conversations === true) throw new Error(`list: incomplete conversations (${listName}: API reports missing conversations)`);
          if (typeof page.total !== 'number' || !Number.isInteger(page.total) || page.total < 0) this.fullList = false;
          else {
            if (total !== undefined && total !== page.total) { unstableTotal = true; this.fullList = false; }
            total = page.total;
          }
          count += page.items.length;
          for (const c of page.items) {
            check(c, required.list, 'list');
            if (seen.has(c.id)) throw new Error('list: duplicate conversation');
            seen.add(c.id);
            const updated = date(c.update_time);
            byId.set(c.id, {chat_id:c.id,title:c.title,created:date(c.create_time),updated,archived:c.is_archived,project:c.gizmo_id});
          }
          if (page.items.length < 100) {
            if (unstableTotal) {
              if (!page.items.length) break;
              offset += page.items.length;
              continue;
            }
            if (typeof page.total === 'number' && count < page.total) throw new Error(`list: incomplete conversations (${listName}: received ${count} of ${page.total}, last page ${page.items.length})`);
            break;
          }
          offset += page.items.length;
        }
      }
      const items = [...byId.values()];
      const names = new Map<string, string>();
      for (const item of items) {
        if (!item.project) continue;
        if (!names.has(item.project)) {
          let name = item.project;
          const result = await get(`/backend-api/gizmos/${encodeURIComponent(item.project)}`, true);
          if (result?.gizmo?.id === item.project && typeof result.gizmo.display?.name === 'string' && result.gizmo.display.name) name = result.gizmo.display.name;
          names.set(item.project, name);
        }
        const id = item.project;
        item.project = names.get(id);
        if (item.project === id) this.unresolvedProjects++;
      }
      return items;
    },
    fetch(get, item) { return get(`/backend-api/conversation/${encodeURIComponent(item.chat_id)}`); },
    convert(item, chat) {
      check(chat, required.chat, 'chat');
      const chain:any[] = [], seen = new Set<string>();
      let id = chat.current_node;
      while (id) {
        if (seen.has(id) || !chat.mapping?.[id]) throw new Error('chat: invalid message tree');
        seen.add(id); const node = chat.mapping[id];
        if (!('parent' in node) || (node.parent !== null && typeof node.parent !== 'string')) throw new Error('chat: invalid message tree');
        chain.push(node.message); id = node.parent;
      }
      const messages = chain.reverse().filter(m => {
        if (m == null) return false;
        if (!m.author || typeof m.author.role !== 'string') throw new Error('message: missing author');
        if ((m.author.role !== 'user' && m.author.role !== 'assistant') || m.metadata?.is_visually_hidden_from_conversation) return false;
        if (!m.content || typeof m.content.content_type !== 'string') throw new Error('message: missing content');
        if (!['text','multimodal_text'].includes(m.content.content_type)) return false;
        if (!Array.isArray(m.content.parts)) throw new Error('message: invalid parts');
        return true;
      }).map(m => ({
        sender:m.author.role, time:date(m.create_time), text:(m.content.parts || []).filter((p:any) => typeof p === 'string').map((p:string) => m.author.role === 'user' ? p : plain(p)).join('\n'),
        attachments:(m.metadata?.attachments || []).map((a:any) => a.name).filter((n:any) => typeof n === 'string')
      }));
      return {platform:'chatgpt',...item,messages};
    }
  };
}
