import { syncPlatform } from './sync';
const call = async (path:string, body:unknown) => {const result = await chrome.runtime.sendMessage({kind:'program',path,body}); if (result.error) throw new Error(result.error); return result.body;};
chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  if (message.kind !== 'sync') return;
  syncPlatform('claude', {fetch:(path:string)=>fetch(path,{credentials:'include',headers:{Accept:'application/json'}}), program:{needs:(body:unknown)=>call('needs',body), save:(body:unknown)=>call('save',body), finish:(body:unknown)=>call('finish',body)},clock:{now:()=>Date.now(),sleep:(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms))}, settings:{getOrganization:async()=> (await chrome.storage.local.get('claudeOrganization')).claudeOrganization, setOrganizations:(organizations:any[])=>chrome.storage.local.set({claudeOrganizations:organizations}), chooseOrganization:(organizations:any[]) => {
    return new Promise<string>(resolve => {
      const listener = (changes:Record<string, chrome.storage.StorageChange>, area:string) => {
        if (area === 'local' && changes.claudeOrganization?.newValue && organizations.some(org => org.uuid === changes.claudeOrganization.newValue)) {
          chrome.storage.onChanged.removeListener(listener);
          chrome.storage.local.set({chooseClaudeOrganization:false});
          resolve(changes.claudeOrganization.newValue);
        }
      };
      chrome.storage.onChanged.addListener(listener);
      chrome.storage.local.set({chooseClaudeOrganization:true});
    });
  }, progress:(done:number,total:number)=>chrome.storage.local.set({progress:`Claude: ${done} of ${total} chats`})}})
    .then(async () => { await chrome.storage.local.set({progress:'Claude sync complete'}); reply({completed:true}); }, async error => { await chrome.storage.local.set({progress:`Claude sync failed: ${error.message}`}); reply({error:error.message}); });
  return true;
});
