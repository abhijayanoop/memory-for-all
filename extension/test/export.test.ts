import { expect, test } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { importExport } from '../src/export';

test('imports sharded ChatGPT exports without completing a full sync', async () => {
  const saved:any[] = [], finishes:any[] = [];
  const chat = (id:string) => ({id,title:id,create_time:1735689600,update_time:1735776000,mapping:{},current_node:null});
  const zip = zipSync({'conversations-1.json':strToU8(JSON.stringify([chat('one')])), 'conversations-2.json':strToU8(JSON.stringify([chat('two')]))});
  const result = await importExport(new Blob([zip]), {platform:'chatgpt',program:{needs:async ({items}:any)=>({needed:items.map((i:any)=>i.chat_id)}),save:async ({conversation}:any)=>{saved.push(conversation);return {result:'created'}},finish:async (body:any)=>finishes.push(body)}});
  expect(saved.map(c=>c.chat_id)).toEqual(['one','two']);
  expect(result).toEqual({created:2,updated:0,unchanged:0,rejected:[]});
  expect(finishes).toEqual([{platform:'chatgpt',outcome:'ok'}]);
});

test('imports Claude messages and counts unchanged and rejected chats', async () => {
  const chat = {uuid:'one',name:'Example',created_at:'2025-01-01T00:00:00Z',updated_at:'2025-01-02T00:00:00Z',chat_messages:[{uuid:'m1',sender:'human',text:'Hello'}]};
  const zip = zipSync({'conversations.json':strToU8(JSON.stringify([chat,{uuid:'bad'}]))});
  const saved:any[] = [];
  const program = {needs:async ({items}:any)=>({needed:items.map((i:any)=>i.chat_id)}),save:async ({conversation}:any)=>{saved.push(conversation);return {result:'created'}},finish:async()=>({})};
  const result = await importExport(new Blob([zip]), {platform:'claude',program});
  expect(saved[0].messages[0].text).toBe('Hello');
  expect(saved[0].project).toBeNull();
  expect(result.rejected).toHaveLength(1);
  program.needs = async () => ({needed:[]});
  expect((await importExport(new Blob([zip]), {platform:'claude',program})).unchanged).toBe(1);
});
