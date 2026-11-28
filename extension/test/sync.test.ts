import { expect, test } from 'vitest';
import { syncPlatform } from '../src/sync';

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
  expect(finishes).toEqual([{platform:'claude',outcome:'ok',watermark:'2025-01-02T00:00:00Z',full_list:['chat-1']}]);
});

test('a malformed list stops without marking chats gone', async () => {
  const finishes:any[] = [];
  await expect(syncPlatform('claude', {fetch:async (path:string) => new Response(JSON.stringify(path.endsWith('organizations') ? [{uuid:'org'}] : [{uuid:'broken'}])), program:{needs:async()=>({needed:[]}), save:async()=>({}), finish:async (body:any)=>finishes.push(body)},clock:{sleep:async()=>{},now:()=>0},settings:{}})).rejects.toThrow('missing name');
  expect(finishes).toEqual([{platform:'claude',outcome:'degraded',reason:'list: missing name'}]);
});
