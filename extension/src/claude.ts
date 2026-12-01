export interface Reader {
  list(get: (path: string, optional?: boolean) => Promise<any>, settings: any): Promise<any[]>;
  fetch(get: (path: string) => Promise<any>, item: any): Promise<any>;
  convert(item: any, chat: any): any;
  required: Record<string, string[]>;
  unresolvedProjects?: number;
  organization?: string;
}
const required = {organization:['uuid'], list:['uuid','name','created_at','updated_at','is_archived'], chat:['current_leaf_message_uuid','chat_messages'], message:['uuid','parent_message_uuid','sender']};
function check(object:any, fields:string[], step:string) {
  if (!object || typeof object !== 'object') throw new Error(`${step}: expected object`);
  for (const field of fields) if (!(field in object)) throw new Error(`${step}: missing ${field}`);
}
export function claudeReader(): Reader {
  let base = '';
  return {
    required, unresolvedProjects:0,
    async list(get, settings) {
      const orgs = await get('/api/organizations');
      if (!Array.isArray(orgs) || !orgs.length) throw new Error('organizations: expected a non-empty array');
      for (const org of orgs) check(org, orgs.length > 1 ? ['uuid', 'name'] : required.organization, 'organizations');
      let selected = orgs[0].uuid;
      if (orgs.length > 1) {
        await settings.setOrganizations?.(orgs.map(({uuid, name}:any) => ({uuid, name})));
        selected = await settings.getOrganization?.();
        if (!orgs.some((org:any) => org.uuid === selected)) selected = await settings.chooseOrganization(orgs.map(({uuid, name}:any) => ({uuid, name})));
        if (!orgs.some((org:any) => org.uuid === selected)) throw new Error('organizations: invalid choice');
      }
      base = `/api/organizations/${encodeURIComponent(selected)}/chat_conversations`;
      this.organization = selected;
      const list = await get(base);
      if (!Array.isArray(list)) throw new Error('list: expected array');
      for (const c of list) check(c, required.list, 'list');
      const names = new Map<string, string>();
      if (list.some((c:any) => c.project_uuid)) {
        const projects = await get(`/api/organizations/${encodeURIComponent(selected)}/projects`, true);
        if (Array.isArray(projects)) for (const project of projects) if (typeof project.uuid === 'string' && typeof project.name === 'string' && project.name) names.set(project.uuid, project.name);
      }
      return list.map((c:any) => {
        if (c.project_uuid && !names.has(c.project_uuid)) this.unresolvedProjects!++;
        return {chat_id:c.uuid,title:c.name,created:c.created_at,updated:c.updated_at,archived:c.is_archived,project:names.get(c.project_uuid) ?? c.project_uuid ?? null,project_known:'project_uuid' in c};
      });
    },
    fetch(get, item) { return get(`${base}/${encodeURIComponent(item.chat_id)}?tree=True&rendering_mode=messages`); },
    convert(item, chat) {
      check(chat, Array.isArray(chat?.chat_messages) && chat.chat_messages.length === 0 ? ['chat_messages'] : required.chat, 'chat');
      if (!Array.isArray(chat.chat_messages)) throw new Error('chat: invalid chat_messages');
      if (chat.chat_messages.length && !chat.current_leaf_message_uuid) throw new Error('chat: invalid message tree');
      const byId = new Map<string, any>();
      for (const m of chat.chat_messages) { check(m, required.message, 'message'); byId.set(m.uuid, m); }
      const chain: any[] = [], seen = new Set<string>();
      let id = chat.current_leaf_message_uuid;
      while (id && id !== '00000000-0000-4000-8000-000000000000') {
        if (seen.has(id) || !byId.has(id)) throw new Error('chat: invalid message tree');
        seen.add(id); const message = byId.get(id); chain.push(message); id = message.parent_message_uuid;
      }
      const messages = chain.reverse().filter(m => m.sender === 'human' || m.sender === 'assistant').map(m => {
        if (!('content' in m) && !('text' in m)) throw new Error('message: missing content or text');
        if ('content' in m && !Array.isArray(m.content)) throw new Error('message: invalid content');
        const text = 'content' in m ? m.content.filter((b:any) => b.type === 'text').map((b:any) => b.text).join('\n') : m.text;
        const attachments = [...(m.attachments || []), ...(m.files || [])].map((a:any) => a.file_name || a.name).filter((n:any) => typeof n === 'string');
        return {sender:m.sender === 'human' ? 'user' : 'assistant', time:m.created_at || null, text, attachments};
      });
      return {platform:'claude',chat_id:item.chat_id,title:item.title,created:item.created,updated:item.updated,archived:item.archived,project:item.project,messages};
    }
  };
}
