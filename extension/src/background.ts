import { createCoordinator } from './coordinator';
import { programAddress } from './program-address';
const appError = 'App not running, start it with `memoryforall serve`';
const address = async (path:string) => programAddress((await chrome.storage.local.get('serverPort')).serverPort, path);
const state = async () => {
  let response: Response;
  try { response = await fetch(await address('state'), {method:'POST', headers:{'Content-Type':'application/json'}, body:'{}'}); } catch { throw new Error(appError); }
  if (!response.ok) throw new Error('Unable to read sync state');
  const data = await response.json();
  await chrome.action.setBadgeText({text:Object.values(data).some((s:any) => s.degraded_reason || s.index_error) ? '!' : ''});
  return data;
};
const coordinator = createCoordinator(async (platform, full) => {
  const host = platform === 'claude' ? 'claude.ai' : 'chatgpt.com';
  const [tab] = await chrome.tabs.query({url:`https://${host}/*`});
  if (!tab?.id) throw new Error(`Open ${host} to sync ${platform === 'claude' ? 'Claude' : 'ChatGPT'}`);
  await state();
  const result = await chrome.tabs.sendMessage(tab.id,{kind:'sync', platform, full});
  if (result?.error) throw new Error(result.error);
}, {get: async key => (await chrome.storage.local.get(key))[key], set: async (key, value) => { await chrome.storage.local.set({[key]:value}); }});
const start = async (platform:string, automatic:boolean, full = false) => {
  const settings = await chrome.storage.local.get(['noticeAccepted','autoSync']);
  return coordinator.start(platform, automatic, !!settings.noticeAccepted, !!settings.autoSync, full);
};
chrome.tabs.onUpdated.addListener((_id, change, tab) => {
  if (change.status !== 'complete' || !tab.url) return;
  const host = new URL(tab.url).hostname;
  const platform = host === 'claude.ai' ? 'claude' : host === 'chatgpt.com' ? 'chatgpt' : null;
  if (platform) start(platform, true).catch(error => chrome.storage.local.set({progress:error.message}));
});
state().catch(() => {});
chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  if (message.kind === 'report') {
    const key = `report_${message.platform}`;
    (message.report ? chrome.storage.session.set({[key]:message.report}) : chrome.storage.session.remove(key)).then(() => reply({}));
    return true;
  }
  if (message.kind === 'start') {
    start(message.platform, false, message.full).then(body => reply({body}), error => reply({error:error.message}));
    return true;
  }
  if (message.kind === 'state') {
    state().then(body => reply({body}), error => reply({error:String(error)}));
    return true;
  }
  if (message.kind !== 'program') return;
  address(message.path).then(url => fetch(url, {method:'POST', headers:{'Content-Type':'application/json'},body:JSON.stringify(message.body ?? {})}))
    .catch(() => { throw new Error(appError); })
    .then(async response => { const body = await response.json(); if (!response.ok) throw Object.assign(new Error(body.error || 'Program request failed'), {status:response.status}); return body; })
    .then(async body => { if (message.path === 'finish') await state(); return body; })
    .then(body => reply({body}), error => reply({error:String(error),status:error.status}));
  return true;
});
