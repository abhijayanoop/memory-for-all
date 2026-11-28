const progress = document.querySelector('#progress')!;
const banner = document.querySelector('#banner')!;
const organization = document.querySelector<HTMLDivElement>('#organization')!;
const select = document.querySelector<HTMLSelectElement>('#organizations')!;
const show = async () => {
  const stored = await chrome.storage.local.get(['progress','chooseClaudeOrganization','claudeOrganizations']);
  progress.textContent = stored.progress || '';
  organization.hidden = !stored.chooseClaudeOrganization;
  select.replaceChildren(...(stored.claudeOrganizations || []).map((org:any) => new Option(org.name, org.uuid)));
  try {
    const {body} = await chrome.runtime.sendMessage({kind:'state'});
    banner.textContent = Object.entries(body).map(([platform, value]:[string, any]) => value.logged_out ? `please log in to ${platform === 'claude' ? 'claude.ai' : platform}` : value.degraded_reason ? `${platform} sync degraded since ${value.degraded_since}: ${value.degraded_reason}` : '').filter(Boolean).join('\n');
  } catch { banner.textContent = ''; }
};
document.querySelector('#choose')!.addEventListener('click', () => chrome.storage.local.set({claudeOrganization:select.value}));
chrome.storage.onChanged.addListener(show);
show();
document.querySelector('#sync')!.addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({url:'https://claude.ai/*'});
  if (!tab?.id) { progress.textContent = 'Open claude.ai to sync Claude'; return; }
  try { await chrome.tabs.sendMessage(tab.id,{kind:'sync'}); } catch { progress.textContent = 'Reload claude.ai and try again'; }
});
for (const [id, full] of [['chatgpt-sync', false], ['chatgpt-full', true]] as const) {
  document.querySelector(`#${id}`)!.addEventListener('click', async () => {
    const [tab] = await chrome.tabs.query({url:'https://chatgpt.com/*'});
    if (!tab?.id) { progress.textContent = 'Open chatgpt.com to sync ChatGPT'; return; }
    try { await chrome.tabs.sendMessage(tab.id,{kind:'sync',full}); } catch { progress.textContent = 'Reload chatgpt.com and try again'; }
  });
}
