const progress = document.querySelector('#progress')!;
const banner = document.querySelector('#banner')!;
const show = async () => {
  const stored = await chrome.storage.local.get('progress');
  progress.textContent = stored.progress || '';
  try {
    const {body} = await chrome.runtime.sendMessage({kind:'state'});
    banner.textContent = Object.entries(body).map(([platform, value]:[string, any]) => value.logged_out ? `please log in to ${platform === 'claude' ? 'claude.ai' : platform}` : value.degraded_reason ? `${platform} sync degraded since ${value.degraded_since}: ${value.degraded_reason}` : '').filter(Boolean).join('\n');
  } catch { banner.textContent = ''; }
};
chrome.storage.onChanged.addListener(show);
show();
document.querySelector('#sync')!.addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({url:'https://claude.ai/*'});
  if (!tab?.id) { progress.textContent = 'Open claude.ai to sync Claude'; return; }
  try { await chrome.tabs.sendMessage(tab.id,{kind:'sync'}); } catch { progress.textContent = 'Reload claude.ai and try again'; }
});
