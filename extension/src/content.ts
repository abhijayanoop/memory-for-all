import { syncPlatform } from './sync';
const call = async (path:string, body:unknown) => {const result = await chrome.runtime.sendMessage({kind:'program',path,body}); if (result.error) throw new Error(result.error); return result.body;};
chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  if (message.kind !== 'sync') return;
  const platform = location.hostname === 'chatgpt.com' ? 'chatgpt' : 'claude';
  syncPlatform(platform, {fetch:(path:string, init?:RequestInit)=>fetch(path,{credentials:'include',...init,headers:{Accept:'application/json',...init?.headers}}), program:{state:()=>call('state',null), needs:(body:unknown)=>call('needs',body), save:(body:unknown)=>call('save',body), finish:(body:unknown)=>call('finish',body)},clock:{now:()=>Date.now(),sleep:(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms))}, settings:{full:message.full,progress:(done:number,total:number)=>chrome.storage.local.set({progress:`${platform}: ${done} of ${total} chats`})}})
    .then(()=>chrome.storage.local.set({progress:`${platform} sync complete`}), error=>chrome.storage.local.set({progress:`${platform} sync failed: ${error.message}`}));
  reply({started:true});
});
