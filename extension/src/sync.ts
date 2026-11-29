import { claudeReader } from './claude';
import { chatgptReader } from './chatgpt';
const REQUEST_GAP_MS = 500, DEFAULT_RETRY_MS = 30_000, MAX_RATE_LIMIT_RETRIES = 3;
export async function syncPlatform(platform: string, deps: any) {
  if (platform !== 'claude' && platform !== 'chatgpt') throw new Error('Unsupported platform');
  const {fetch, program, clock, settings} = deps;
  let last = -Infinity, token:string | undefined;
  let requestPath = '', status:number | null = null, responseBody:any = null;
  const outline = (value:any):any => {
    if (Array.isArray(value)) return value.length ? [outline(value[0])] : [];
    if (value === null) return 'null';
    if (typeof value !== 'object') return typeof value;
    const known = new Set(['items','id','uuid','name','title','create_time','update_time','created_at','updated_at','is_archived','gizmo_id','project_uuid','mapping','current_node','current_leaf_message_uuid','chat_messages','parent','parent_message_uuid','message','sender','author','role','content','content_type','parts','text','type','metadata','attachments','files','file_name']);
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [known.has(key) ? key : '{field}', outline(child)]));
  };
  class LoggedOut extends Error {}
  class Interrupted extends Error {}
  const get = async (path: string, optional = false) => {
    let response: Response;
    let retries = 0, serverRetries = 0;
    while (true) {
      await clock.sleep(Math.max(0, REQUEST_GAP_MS - (clock.now() - last)));
      last = clock.now();
      requestPath = path.split('?')[0].replace(/(\/organizations\/)[^/]+(?=\/)/, '$1{id}').replace(/(\/chat_conversations\/|\/conversation\/|\/gizmos\/)[^/]+$/, '$1{id}');
      responseBody = null; status = null;
      response = await fetch(path, token ? {headers:{Authorization:`Bearer ${token}`}} : undefined);
      status = response.status;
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
    if (response.status === 401 || response.status === 403 || response.redirected && response.url.includes('/login') || response.ok && response.headers.get('content-type')?.includes('text/html')) throw new LoggedOut(`please log in to ${platform === 'claude' ? 'claude.ai' : 'chatgpt.com'}`);
    if (!response.ok) { if (optional) return null; throw new Error(`request ${path.split('?')[0]}: HTTP ${response.status}`); }
    try { responseBody = await response.json(); return responseBody; } catch { if (optional) return null; throw new Error(`request ${path.split('?')[0]}: invalid JSON`); }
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
    const list = await reader.list(get, settings);
    const items = list.map((c: any) => ({chat_id:c.chat_id, updated:c.updated, archived:c.archived, project:c.project, ...(c.project_known === false ? {project_known:false} : {})}));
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
      await program.save({conversation:reader.convert(item, chat), ...(item.project_known === false ? {project_known:false} : {})});
      settings.progress?.(++done, needed.size);
    }
    const watermark = list.map((item:any) => item.updated).sort().at(-1);
    const finish:any = {platform, outcome:'ok'};
    if (list.length > needed.size) finish.unchanged = list.length - needed.size;
    if (platform === 'claude' || reader.fullList) finish.full_list = items.map((item:any) => item.chat_id);
    else finish.present_list = items.map((item:any) => item.chat_id);
    if (platform === 'claude') finish.organization = reader.organization;
    if (watermark) finish.watermark = watermark;
    if (reader.unresolvedProjects) finish.unresolved_projects = reader.unresolvedProjects;
    return await program.finish(finish);
  } catch (error) {
    if (!(error instanceof Interrupted) && !(error instanceof LoggedOut)) {
      const message = error instanceof Error ? error.message : '';
      const match = /^(session|organizations|list|chat|message): missing ([a-z_]+)(?: or ([a-z_]+))?$/.exec(message);
      const step = /^(session|organizations|list|chat|message):/.exec(message)?.[1] || 'request';
      await settings.report?.({platform, step, path:requestPath, status, missing_fields:match ? match.slice(2).filter(Boolean) : [], response_outline:outline(responseBody), extension_version:settings.extensionVersion || 'unknown', reader_version:'1', time:new Date(clock.now()).toISOString()});
    }
    await program.finish(error instanceof Interrupted ? {platform, outcome:'interrupted'} : error instanceof LoggedOut ? {platform, outcome:'logged_out'} : {platform, outcome:'degraded', reason:error instanceof Error ? error.message : String(error)});
    throw error;
  }
}
