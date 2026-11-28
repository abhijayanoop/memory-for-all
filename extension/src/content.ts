import { syncPlatform } from './sync';
const call = async (path:string, body:unknown) => {const result = await chrome.runtime.sendMessage({kind:'program',path,body}); if (result.error) throw new Error(result.error); return result.body;};
chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  if (message.kind !== 'sync') return;
  syncPlatform('claude', {fetch:(path:string)=>fetch(path,{credentials:'include',headers:{Accept:'application/json'}}), program:{needs:(body:unknown)=>call('needs',body), save:(body:unknown)=>call('save',body), finish:(body:unknown)=>call('finish',body)},clock:{now:()=>Date.now(),sleep:(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms))}, settings:{progress:(done:number,total:number)=>chrome.storage.local.set({progress:`Claude: ${done} of ${total} chats`})}})
    .then(()=>chrome.storage.local.set({progress:'Claude sync complete'}), error=>chrome.storage.local.set({progress:`Claude sync failed: ${error.message}`}));
  reply({started:true});
});
