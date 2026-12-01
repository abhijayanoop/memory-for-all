import { expect, test } from 'vitest';
import { syncPlatform } from '../src/sync';

test('Claude accepts conversations without a project field', async () => {
  const { FakeProgram } = await import('./fake-program');
  const program = new FakeProgram();
  const item = {uuid:'one',name:'Chat',created_at:'2025-01-01T00:00:00Z',updated_at:'2025-01-02T00:00:00Z',is_archived:false};
  await syncPlatform('claude', {fetch:async (path:string) => new Response(JSON.stringify(path === '/api/organizations' ? [{uuid:'org'}] : path.includes('?') ? {current_leaf_message_uuid:null,chat_messages:[]} : [item])),program,clock:{sleep:async()=>{},now:()=>0},settings:{}});
  expect(program.saved.get('one').project).toBeNull();
  expect(program.finishes[0].outcome).toBe('ok');
});

test('Claude preserves a known project when the list omits project membership', async () => {
  const { FakeProgram } = await import('./fake-program');
  const program = new FakeProgram();
  program.saved.set('one',{chat_id:'one',updated:'2025-01-01T00:00:00Z',archived:false,project:'Work'});
  const item = {uuid:'one',name:'Chat',created_at:'2025-01-01T00:00:00Z',updated_at:'2025-01-02T00:00:00Z',is_archived:false};
  await syncPlatform('claude',{fetch:async (path:string)=>new Response(JSON.stringify(path === '/api/organizations' ? [{uuid:'org'}] : path.includes('?') ? {current_leaf_message_uuid:null,chat_messages:[]} : [item])),program,clock:{sleep:async()=>{},now:()=>0},settings:{}});
  expect(program.saved.get('one')).toMatchObject({updated:'2025-01-02T00:00:00Z',project:'Work'});
});

test('Claude accepts its root parent sentinel', async () => {
  const { claudeReader } = await import('../src/claude');
  const chat = claudeReader().convert({}, {current_leaf_message_uuid:'a',chat_messages:[{uuid:'a',parent_message_uuid:'00000000-0000-4000-8000-000000000000',sender:'human',text:'Hello'}]});
  expect(chat.messages).toEqual([{sender:'user',time:null,text:'Hello',attachments:[]}]);
});

test('Claude accepts an empty chat without a current leaf', async () => {
  const { claudeReader } = await import('../src/claude');
  expect(claudeReader().convert({}, {chat_messages:[]}).messages).toEqual([]);
});

test('Claude updates marks and uses the project name or unresolved id', async () => {
  const { FakeProgram } = await import('./fake-program');
  const program = new FakeProgram();
  const item = {uuid:'one',name:'Chat',created_at:'2025-01-01T00:00:00Z',updated_at:'2025-01-02T00:00:00Z',is_archived:false,project_uuid:null as string | null};
  const deps = {fetch:async (path:string) => new Response(JSON.stringify(path === '/api/organizations' ? [{uuid:'org'}] : path.endsWith('/projects') ? [{uuid:'p1',name:'Project One'}] : path.includes('chat_conversations/') ? {current_leaf_message_uuid:null,chat_messages:[]} : [item])),program,clock:{sleep:async()=>{},now:()=>0},settings:{}};
  await syncPlatform('claude',deps);
  item.is_archived = true; item.project_uuid = 'p1';
  await syncPlatform('claude',deps);
  expect(program.saved.get('one')).toMatchObject({archived:true,project:'Project One'});
  item.project_uuid = 'missing';
  await syncPlatform('claude',deps);
  expect(program.saved.get('one').project).toBe('missing');
  expect(program.finishes.at(-1).unresolved_projects).toBe(1);
});

test('a rate-limited project lookup interrupts the sync', async () => {
  const finishes:any[] = [];
  let lookups = 0;
  const item = {uuid:'one',name:'Chat',created_at:'2025-01-01T00:00:00Z',updated_at:'2025-01-02T00:00:00Z',is_archived:false,project_uuid:'p1'};
  await expect(syncPlatform('claude',{fetch:async (path:string) => {
    if (path.endsWith('/projects')) { lookups++; return new Response('',{status:429}); }
    return new Response(JSON.stringify(path === '/api/organizations' ? [{uuid:'org'}] : [item]));
  },program:{finish:async (body:any)=>finishes.push(body)},clock:{sleep:async()=>{},now:()=>0},settings:{}})).rejects.toThrow('rate limit retries exhausted');
  expect(lookups).toBe(4);
  expect(finishes).toEqual([{platform:'claude',outcome:'interrupted'}]);
});

test('ChatGPT full sync updates marks and resolves project names', async () => {
  const { FakeProgram } = await import('./fake-program');
  const program = new FakeProgram();
  const item = {id:'one',title:'Chat',create_time:1735689600,update_time:1735776000,is_archived:false,gizmo_id:null as string | null};
  const deps = {fetch:async (path:string) => new Response(JSON.stringify(path === '/api/auth/session' ? {accessToken:'token'} : path.startsWith('/backend-api/conversations?') ? {items:[item]} : path.includes('/gizmos/') ? {gizmo:{id:'p1',display:{name:'Project One'}}} : {current_node:null,mapping:{}})),program,clock:{sleep:async()=>{},now:()=>0},settings:{full:true}};
  await syncPlatform('chatgpt',deps);
  item.is_archived = true; item.gizmo_id = 'p1';
  await syncPlatform('chatgpt',deps);
  expect(program.saved.get('one')).toMatchObject({archived:true,project:'Project One'});
  item.gizmo_id = 'missing';
  await syncPlatform('chatgpt',deps);
  expect(program.saved.get('one').project).toBe('missing');
  expect(program.finishes.at(-1).unresolved_projects).toBe(1);
});

test('archiving an already synced ChatGPT conversation keeps it present and updates its archive mark', async () => {
  const { FakeProgram } = await import('./fake-program');
  const program = new FakeProgram();
  const item = {id:'one',title:'Chat',create_time:1735689600,update_time:1735776000,is_archived:false,gizmo_id:null};
  const deps = {fetch:async (path:string) => {
    if (path === '/api/auth/session') return new Response(JSON.stringify({accessToken:'token'}));
    if (path.startsWith('/backend-api/conversations?')) {
      const archived = new URLSearchParams(path.split('?')[1]).get('is_archived') === 'true';
      return new Response(JSON.stringify({items:archived === item.is_archived ? [item] : [],total:archived === item.is_archived ? 1 : 0}));
    }
    return new Response(JSON.stringify({current_node:null,mapping:{}}));
  },program,clock:{sleep:async()=>{},now:()=>0},settings:{}};
  await syncPlatform('chatgpt',deps);
  item.is_archived = true;
  await syncPlatform('chatgpt',deps);
  expect(program.finishes.at(-1).full_list).toContain('one');
  expect(program.saved.get('one').archived).toBe(true);
});

test('first Claude sync saves the active branch and finishes with the full list', async () => {
  const chats = [{uuid:'chat-1',name:'Example',created_at:'2025-01-01T00:00:00Z',updated_at:'2025-01-02T00:00:00Z',is_archived:false,project_uuid:null}];
  const chat = {...chats[0], current_leaf_message_uuid:'m3', chat_messages:[
    {uuid:'m1',parent_message_uuid:null,sender:'human',text:'Question',attachments:[],files:[]},
    {uuid:'m2',parent_message_uuid:'m1',sender:'assistant',text:'Old branch',attachments:[],files:[]},
    {uuid:'m3',parent_message_uuid:'m1',sender:'assistant',text:'fallback ignored',content:[{type:'text',text:'Answer'}],attachments:[{file_name:'notes.txt'}],files:[{file_name:'image.png'}]}
  ]};
  const saved:any[] = [], finishes:any[] = [];
  await syncPlatform('claude', {fetch: async (path:string) => new Response(JSON.stringify(path === '/api/organizations' ? [{uuid:'org-1'}] : path.includes('?') ? chat : chats)), program: {needs: async ({items}:any) => ({needed:items.map((i:any)=>i.chat_id)}), save: async ({conversation}:any) => {saved.push(conversation); return {result:'created'}}, finish: async (body:any) => {finishes.push(body); return {}}}, clock:{sleep:async()=>{}, now:()=>0}, settings:{}});
  expect(saved).toHaveLength(1);
  expect(saved[0].messages).toEqual([{sender:'user',time:null,text:'Question',attachments:[]},{sender:'assistant',time:null,text:'Answer',attachments:['notes.txt','image.png']}]);
  expect(finishes).toEqual([{platform:'claude',outcome:'ok',watermark:'2025-01-02T00:00:00Z',full_list:['chat-1'],organization:'org-1'}]);
});

test('a malformed list stops without marking chats gone', async () => {
  const finishes:any[] = [];
  await expect(syncPlatform('claude', {fetch:async (path:string) => new Response(JSON.stringify(path.endsWith('organizations') ? [{uuid:'org'}] : [{uuid:'broken'}])), program:{needs:async()=>({needed:[]}), save:async()=>({}), finish:async (body:any)=>finishes.push(body)},clock:{sleep:async()=>{},now:()=>0},settings:{}})).rejects.toThrow('missing name');
  expect(finishes).toEqual([{platform:'claude',outcome:'degraded',reason:'list: missing name'}]);
});

test('a second sync skips unchanged conversations', async () => {
  const { FakeProgram } = await import('./fake-program');
  const program = new FakeProgram();
  const list = ['one','two'].map(uuid => ({uuid,name:uuid,created_at:'2025-01-01T00:00:00Z',updated_at:'2025-01-02T00:00:00Z',is_archived:false,project_uuid:null}));
  let fetched = 0;
  const deps = {fetch:async (path:string) => { if (path.includes('?')) {fetched++; return new Response(JSON.stringify({current_leaf_message_uuid:null,chat_messages:[]}));} return new Response(JSON.stringify(path.endsWith('organizations') ? [{uuid:'org'}] : list));},program,clock:{sleep:async()=>{},now:()=>0},settings:{}};
  await syncPlatform('claude',deps);
  expect(program.saved.size).toBe(2);
  await syncPlatform('claude',deps);
  expect(fetched).toBe(2);
  expect(program.finishes[1].full_list).toEqual(['one','two']);
  expect(program.finishes[1].unchanged).toBe(2);
});

test('sync accepts a sanitized recorded Claude chat response', async () => {
  const { default: chat } = await import('./fixtures/claude-chat.json');
  const { FakeProgram } = await import('./fake-program');
  const program = new FakeProgram();
  await syncPlatform('claude',{fetch:async (path:string)=>new Response(JSON.stringify(path.endsWith('organizations') ? [{uuid:'org'}] : path.includes('?') ? chat : [chat])),program,clock:{sleep:async()=>{},now:()=>0},settings:{}});
  expect(program.saved.get('chat-recorded').messages.length).toBeGreaterThan(0);
});

test('ChatGPT first sync saves the active visible branch and sends the full list', async () => {
  const { FakeProgram } = await import('./fake-program');
  const program = new FakeProgram();
  const item = {id:'one',title:'Example',create_time:1735689600,update_time:1735776000,is_archived:false,gizmo_id:null};
  const chat = {current_node:'a',mapping:{root:{parent:null,message:null},u:{parent:'root',message:{author:{role:'user'},create_time:1735689600,content:{content_type:'text',parts:['Question']},metadata:{}}},old:{parent:'u',message:{author:{role:'assistant'},content:{content_type:'text',parts:['Old']},metadata:{}}},hidden:{parent:'u',message:{author:{role:'assistant'},content:{content_type:'text',parts:['Hidden']},metadata:{is_visually_hidden_from_conversation:true}}},a:{parent:'hidden',message:{author:{role:'assistant'},content:{content_type:'multimodal_text',parts:['A <badge>badge</badge> <Entity value="London" />']},metadata:{attachments:[{name:'notes.txt'}]}}}}};
  await syncPlatform('chatgpt',{fetch:async (path:string)=>new Response(JSON.stringify(path === '/api/auth/session' ? {accessToken:'token'} : path.startsWith('/backend-api/conversations?') ? (path.includes('is_archived=true') ? {items:[],total:0} : {items:[item],total:1}) : chat)),program,clock:{sleep:async()=>{},now:()=>0},settings:{}});
  expect(program.saved.get('one').messages).toEqual([{sender:'user',time:'2025-01-01T00:00:00.000Z',text:'Question',attachments:[]},{sender:'assistant',time:null,text:'A badge London',attachments:['notes.txt']}]);
  expect(program.finishes[0].full_list).toEqual(['one']);
});

test('ChatGPT accepts string timestamps in the conversation list and messages', async () => {
  const { chatgptReader } = await import('../src/chatgpt');
  const reader = chatgptReader(null, true);
  const [item] = await reader.list(async () => ({items:[{id:'one',title:'Chat',create_time:'2025-01-01T00:00:00Z',update_time:'2025-01-02T00:00:00Z',is_archived:false,gizmo_id:null}]}), {});
  const chat = reader.convert(item, {current_node:'a',mapping:{a:{parent:null,message:{author:{role:'user'},create_time:'1735689600',content:{content_type:'text',parts:['Hi']}}}}});
  expect(item).toMatchObject({created:'2025-01-01T00:00:00.000Z',updated:'2025-01-02T00:00:00.000Z'});
  expect(chat.messages[0].time).toBe('2025-01-01T00:00:00.000Z');
});

test('ChatGPT incremental sync scans older metadata, while full sync reads all', async () => {
  const { FakeProgram } = await import('./fake-program');
  const program = new FakeProgram();
  const items = Array.from({length:101}, (_,i) => ({id:`chat-${i}`,title:'Chat',create_time:1735689600,update_time:1736000000-i,is_archived:false,gizmo_id:null}));
  let pages = 0;
  const deps = {fetch:async (path:string, init:any) => {if (path === '/api/auth/session') return new Response(JSON.stringify({accessToken:'secret'})); expect(init.headers.Authorization).toBe('Bearer secret'); if (path.startsWith('/backend-api/conversations?')) {pages++; const query = new URLSearchParams(path.split('?')[1]); const offset = Number(query.get('offset')); const archived = query.get('is_archived') === 'true'; return new Response(JSON.stringify({items:archived ? [] : items.slice(offset,offset+100),total:archived ? 0 : items.length}));} return new Response(JSON.stringify({current_node:null,mapping:{}}));},program:Object.assign(program,{state:async()=>({chatgpt:{watermark:new Date((1736000000-2)*1000).toISOString()}})}),clock:{sleep:async()=>{},now:()=>0},settings:{full:false}};
  await syncPlatform('chatgpt',deps);
  expect(pages).toBe(3);
  expect(program.saved.size).toBe(101);
  expect(program.finishes[0].full_list).toHaveLength(101);
  deps.settings.full = true;
  await syncPlatform('chatgpt',deps);
  expect(pages).toBe(6);
  expect(program.finishes[1].full_list).toHaveLength(101);
});

test('an incomplete ChatGPT listing never marks missing chats gone', async () => {
  const finishes:any[] = [];
  const item = {id:'one',title:'Chat',create_time:1735689600,update_time:1735776000,is_archived:false,gizmo_id:null};
  const deps = {fetch:async (path:string) => new Response(JSON.stringify(path === '/api/auth/session' ? {accessToken:'token'} : {items:[item],total:2})),program:{needs:async()=>({needed:[]}),finish:async (body:any)=>finishes.push(body)},clock:{sleep:async()=>{},now:()=>0},settings:{}};
  await expect(syncPlatform('chatgpt',deps)).rejects.toThrow('list: incomplete conversations (active: received 1 of 2, last page 1)');
  expect(finishes.every(body => !('full_list' in body))).toBe(true);
});

test('ChatGPT sync handles growing totals without marking unseen chats gone', async () => {
  const items = Array.from({length:219}, (_,i) => ({id:`chat-${i}`,title:'Chat',create_time:1735689600,update_time:1735776000,is_archived:false,gizmo_id:null}));
  const finishes:any[] = [];
  const deps = {fetch:async (path:string) => {if (path === '/api/auth/session') return new Response(JSON.stringify({accessToken:'token'})); const query = new URLSearchParams(path.split('?')[1]); const offset = Number(query.get('offset')); return new Response(JSON.stringify(query.get('is_archived') === 'true' ? {items:[],total:0} : {items:items.slice(offset,offset+100),total:Math.min(offset+101,219)}));},program:{needs:async()=>({needed:[]}),finish:async (body:any)=>finishes.push(body)},clock:{sleep:async()=>{},now:()=>0},settings:{}};
  await syncPlatform('chatgpt',deps);
  expect(finishes[0].present_list).toHaveLength(219);
  expect(finishes[0]).not.toHaveProperty('full_list');
});

test('a ChatGPT list without a total restores seen chats but cannot mark others gone', async () => {
  const finishes:any[] = [];
  const item = {id:'one',title:'Chat',create_time:1735689600,update_time:1735776000,is_archived:false,gizmo_id:null};
  const deps = {fetch:async (path:string) => new Response(JSON.stringify(path === '/api/auth/session' ? {accessToken:'token'} : {items:[item]})),program:{needs:async()=>({needed:[]}),finish:async (body:any)=>finishes.push(body)},clock:{sleep:async()=>{},now:()=>0},settings:{}};
  await syncPlatform('chatgpt',deps);
  expect(finishes[0].present_list).toEqual(['one']);
  expect(finishes[0]).not.toHaveProperty('full_list');
});

test('malformed visible ChatGPT messages are rejected, while non-text messages are ignored', async () => {
  const { chatgptReader } = await import('../src/chatgpt');
  const reader = chatgptReader(null, false);
  const chat = (message:any) => ({current_node:'a',mapping:{a:{parent:null,message}}});
  for (const message of [{content:{content_type:'text',parts:['x']}}, {author:{role:'user'}}, {author:{role:'assistant'},content:{content_type:'text'}}, {author:{role:'user'},content:{content_type:'text',parts:'x'}}]) {
    expect(() => reader.convert({}, chat(message))).toThrow();
  }
  expect(reader.convert({}, chat({author:{role:'system'},content:{content_type:'text',parts:['x']}})).messages).toEqual([]);
  expect(reader.convert({}, chat({author:{role:'assistant'},content:{content_type:'image'}})).messages).toEqual([]);
});

test('malformed conversation trees do not silently discard messages', async () => {
  const { chatgptReader } = await import('../src/chatgpt');
  const { claudeReader } = await import('../src/claude');
  expect(() => chatgptReader(null, false).convert({}, {current_node:'a',mapping:{a:{message:{author:{role:'user'},content:{content_type:'text',parts:['Hi']}}}}})).toThrow();
  expect(() => claudeReader().convert({}, {current_leaf_message_uuid:null,chat_messages:[{uuid:'a',parent_message_uuid:null,sender:'human',text:'Hi'}]})).toThrow();
});

test('ChatGPT preserves angle brackets in ordinary message text', async () => {
  const { chatgptReader } = await import('../src/chatgpt');
  const message = {author:{role:'user'},content:{content_type:'text',parts:['Array<string> and a < b && c > d and <badge>example</badge>']}};
  const chat = {current_node:'a',mapping:{a:{parent:null,message}}};
  expect(chatgptReader(null, false).convert({}, chat).messages[0].text).toBe('Array<string> and a < b && c > d and <badge>example</badge>');
});

test('Claude rejects malformed content rather than saving an empty message', async () => {
  const { claudeReader } = await import('../src/claude');
  expect(() => claudeReader().convert({}, {current_leaf_message_uuid:'a',chat_messages:[{uuid:'a',parent_message_uuid:null,sender:'human',content:'bad'}]})).toThrow('invalid content');
});

test('login responses finish as logged out', async () => {
  const finishes:any[] = [];
  await expect(syncPlatform('claude', {fetch:async()=>new Response('',{status:401}),program:{finish:async (body:any)=>finishes.push(body)},clock:{sleep:async()=>{},now:()=>0},settings:{}})).rejects.toThrow('please log in to claude.ai');
  expect(finishes).toEqual([{platform:'claude',outcome:'logged_out'}]);
});

test('a malformed later chat preserves earlier saves and ignores extra fields', async () => {
  const saved:any[] = [], finishes:any[] = [];
  const list = ['one','two'].map(uuid=>({uuid,name:uuid,created_at:'2025-01-01T00:00:00Z',updated_at:'2025-01-02T00:00:00Z',is_archived:false,project_uuid:null,extra:true}));
  const program = {needs:async ({items}:any)=>({needed:items.map((i:any)=>i.chat_id)}),save:async ({conversation}:any)=>saved.push(conversation),finish:async (body:any)=>finishes.push(body)};
  await expect(syncPlatform('claude',{fetch:async (path:string)=>new Response(JSON.stringify(path.endsWith('organizations') ? [{uuid:'org',extra:true}] : path.includes('/one?') ? {current_leaf_message_uuid:null,chat_messages:[],extra:true} : path.includes('/two?') ? {chat_messages:[{uuid:'message',parent_message_uuid:null,sender:'human',text:'Hello'}]} : list)),program,clock:{sleep:async()=>{},now:()=>0},settings:{}})).rejects.toThrow('chat: missing current_leaf_message_uuid');
  expect(saved.map(c=>c.chat_id)).toEqual(['one']);
  expect(finishes).toEqual([{platform:'claude',outcome:'degraded',reason:'chat: missing current_leaf_message_uuid'}]);
});

test('Claude organization choice is requested only when needed and saved choices are reused', async () => {
  const orgs = [{uuid:'one',name:'Personal'}, {uuid:'two',name:'Work'}];
  let saved:string | undefined;
  const requests:string[] = [], choices:any[] = [];
  const deps = {fetch:async (path:string) => {requests.push(path); return new Response(JSON.stringify(path === '/api/organizations' ? orgs : []));}, program:{needs:async()=>({needed:[]}),save:async()=>({}),finish:async()=>({})},clock:{sleep:async()=>{},now:()=>0},settings:{getOrganization:async()=>saved, chooseOrganization:async (options:any[])=>{choices.push(options); return saved = 'two';}}};
  await syncPlatform('claude',deps);
  expect(choices).toEqual([orgs]);
  expect(requests).toContain('/api/organizations/two/chat_conversations');
  await syncPlatform('claude',deps);
  expect(choices).toHaveLength(1);
  saved = 'vanished';
  await syncPlatform('claude',deps);
  expect(choices).toHaveLength(2);
  orgs.pop();
  saved = undefined;
  await syncPlatform('claude',deps);
  expect(choices).toHaveLength(2);
  expect(requests).toContain('/api/organizations/one/chat_conversations');
});

test('rate limits wait for Retry-After and maintain the request gap', async () => {
  const { vi } = await import('vitest');
  vi.useFakeTimers();
  try {
    const times:number[] = [];
    let calls = 0;
    const run = syncPlatform('claude', {fetch:async (path:string) => {times.push(Date.now()); calls++; if (calls === 1) return new Response('',{status:429,headers:{'Retry-After':'2'}}); return new Response(JSON.stringify(path.endsWith('organizations') ? [{uuid:'org'}] : []));}, program:{finish:async()=>({})},clock:{sleep:(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms)),now:()=>Date.now()},settings:{}});
    const result = run.catch(error => error);
    await vi.runAllTimersAsync();
    await result;
    expect(times.slice(1).map((t,i)=>t-times[i])).toEqual([2000,500]);
  } finally { vi.useRealTimers(); }
});

test('exhausting retries preserves saves and a later sync resumes without refetching', async () => {
  const { vi } = await import('vitest');
  const { FakeProgram } = await import('./fake-program');
  vi.useFakeTimers();
  try {
    const program = new FakeProgram();
    const list = ['one','two'].map(uuid => ({uuid,name:uuid,created_at:'2025-01-01T00:00:00Z',updated_at:'2025-01-02T00:00:00Z',is_archived:false,project_uuid:null}));
    const times:number[] = [], fetched:Record<string,number> = {};
    let limited = true;
    const deps = {fetch:async (path:string) => {
      if (path.includes('?')) {
        const id = path.includes('/one?') ? 'one' : 'two';
        fetched[id] = (fetched[id] || 0) + 1;
        if (id === 'two' && limited) { times.push(Date.now()); return new Response('',{status:429}); }
        return new Response(JSON.stringify({current_leaf_message_uuid:null,chat_messages:[]}));
      }
      return new Response(JSON.stringify(path.endsWith('organizations') ? [{uuid:'org'}] : list));
    },program,clock:{sleep:(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms)),now:()=>Date.now()},settings:{}};
    const first = syncPlatform('claude',deps).catch(error => error);
    await vi.runAllTimersAsync();
    expect(await first).toBeInstanceOf(Error);
    expect(times.slice(1).map((t,i)=>t-times[i])).toEqual([30000,30000,30000]);
    expect(program.finishes).toEqual([{platform:'claude',outcome:'interrupted'}]);
    expect([...program.saved.keys()]).toEqual(['one']);
    limited = false;
    const second = syncPlatform('claude',deps);
    await vi.runAllTimersAsync();
    await second;
    expect(fetched).toEqual({one:1,two:5});
    expect([...program.saved.keys()]).toEqual(['one','two']);
    expect(program.finishes[1].outcome).toBe('ok');
  } finally { vi.useRealTimers(); }
});

test('a degraded sync exposes a sanitized report for the user to review', async () => {
  const reports:any[] = [];
  const list = [{uuid:'secret-chat-id',name:'Private title',created_at:'2025-01-01',updated_at:'2025-01-02',is_archived:false,project_uuid:null}];
  await expect(syncPlatform('claude', {fetch:async (path:string) => new Response(JSON.stringify(path.endsWith('organizations') ? [{uuid:'secret-org-id'}] : path.includes('?') ? {chat_messages:[{uuid:'secret-message-id',text:'Private chat text'}]} : list)), program:{needs:async ({items}:any)=>({needed:items.map((i:any)=>i.chat_id)}),save:async()=>{},finish:async()=>{}},clock:{sleep:async()=>{},now:()=>0},settings:{report:(report:any)=>reports.push(report), extensionVersion:'1.2.3'}})).rejects.toThrow('missing current_leaf_message_uuid');
  expect(reports[0]).toMatchObject({platform:'claude',step:'chat',status:200,missing_fields:['current_leaf_message_uuid'],path:'/api/organizations/{id}/chat_conversations/{id}',extension_version:'1.2.3'});
  for (const secret of ['secret-chat-id','secret-org-id','secret-message-id','Private title','Private chat text']) expect(JSON.stringify(reports[0])).not.toContain(secret);
});
