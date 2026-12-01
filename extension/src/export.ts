import { unzipSync, strFromU8 } from 'fflate';
import { chatgptReader } from './chatgpt';
import { claudeReader } from './claude';

export async function importExport(file:Blob, {platform, program}:any) {
  if (platform !== 'chatgpt' && platform !== 'claude') throw new Error('Unsupported platform');
  const files = unzipSync(new Uint8Array(await file.arrayBuffer()));
  const names = Object.keys(files).filter(name => /(?:^|\/)conversations(?:[-_]\d+)?\.json$/i.test(name)).sort();
  if (!names.length) throw new Error('No conversations.json found in ZIP');
  const result:{created:number,updated:number,unchanged:number,rejected:string[]} = {created:0,updated:0,unchanged:0,rejected:[]};
  const reader = platform === 'chatgpt' ? chatgptReader(null, true) : claudeReader();
  try { for (const name of names) {
    const chats = JSON.parse(strFromU8(files[name]));
    if (!Array.isArray(chats)) throw new Error(`${name}: expected an array`);
    for (const chat of chats) {
      let item:any, conversation:any;
      try {
        let source = chat;
        if (platform === 'chatgpt') {
          if (!chat.id || !chat.title || !Number.isFinite(chat.create_time) || !Number.isFinite(chat.update_time)) throw new Error('missing id, title or timestamp');
          item = {chat_id:chat.id,title:chat.title,created:new Date(chat.create_time * 1000).toISOString(),updated:new Date(chat.update_time * 1000).toISOString(),archived:chat.is_archived ?? false,project:chat.gizmo_id ?? null};
        } else {
          if (!chat.uuid || !chat.name || !chat.created_at || !chat.updated_at || !Array.isArray(chat.chat_messages)) throw new Error('missing uuid, name, timestamp or chat_messages');
          item = {chat_id:chat.uuid,title:chat.name,created:chat.created_at,updated:chat.updated_at,archived:chat.is_archived ?? false,project:null};
          const messages = chat.chat_messages.map((m:any, i:number) => ({...m, parent_message_uuid:m.parent_message_uuid ?? (i ? chat.chat_messages[i-1].uuid : null)}));
          source = {...chat,chat_messages:messages,current_leaf_message_uuid:chat.current_leaf_message_uuid ?? messages.at(-1)?.uuid ?? null};
        }
        conversation = reader.convert(item, source);
      } catch (error) { result.rejected.push(`${chat?.id || chat?.uuid || 'Unknown chat'}: ${error instanceof Error ? error.message : String(error)}`); continue; }
      try {
        const {needed} = await program.needs({platform,items:[{chat_id:item.chat_id,updated:item.updated,archived:item.archived,project:item.project}],export:true});
        if (!needed.includes(item.chat_id)) { result.unchanged++; continue; }
        const saved = await program.save({conversation,export:true});
        if (saved.result === 'created') result.created++;
        else if (saved.result === 'unchanged') result.unchanged++;
        else result.updated++;
      } catch (error) {
        if ((error as any)?.status !== 400) throw error;
        result.rejected.push(`${chat?.id || chat?.uuid || 'Unknown chat'}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  } } catch (error) {
    try { await program.finish({platform,outcome:'interrupted'}); } catch { /* Keep the original import failure. */ }
    throw error;
  }
  await program.finish({platform,outcome:'ok'});
  return result;
}
