const progress = document.querySelector('#progress')!;
const banner = document.querySelector('#banner')!;
const organization = document.querySelector<HTMLDivElement>('#organization')!;
const select = document.querySelector<HTMLSelectElement>('#organizations')!;
const show = async () => {
  const stored = await chrome.storage.local.get(['progress','chooseClaudeOrganization','claudeOrganizations','noticeAccepted']);
  (document.querySelector('#notice') as HTMLElement).hidden = !!stored.noticeAccepted;
  progress.textContent = stored.progress || '';
  organization.hidden = !stored.chooseClaudeOrganization;
  select.replaceChildren(...(stored.claudeOrganizations || []).map((org:any) => new Option(org.name, org.uuid)));
  try {
    const {body, error} = await chrome.runtime.sendMessage({kind:'state'});
    if (error) throw new Error(error);
    document.querySelector('#states')!.textContent = ['claude','chatgpt'].map(platform => { const value = body[platform] || {}; const counts = value.last_counts || {}; return `${platform}: last good sync ${value.last_good_sync || 'never'}; new ${counts.created || 0}, updated ${counts.updated || 0}, unchanged ${counts.unchanged || 0}`; }).join(' | ');
    banner.textContent = Object.entries(body).map(([platform, value]:[string, any]) => value.logged_out ? `please log in to ${platform === 'claude' ? 'claude.ai' : platform}` : value.degraded_reason ? `${platform} sync degraded since ${value.degraded_since}: ${value.degraded_reason}` : '').filter(Boolean).join('\n');
  } catch (error) { banner.textContent = error instanceof Error ? error.message : String(error); }
};
document.querySelector('#accept')!.addEventListener('click', () => chrome.storage.local.set({noticeAccepted:true, autoSync:true}));
document.querySelector('#choose')!.addEventListener('click', () => chrome.storage.local.set({claudeOrganization:select.value}));
chrome.storage.onChanged.addListener(show);
show();
for (const [id, platform, full] of [['sync','claude',false],['sync-chatgpt','chatgpt',false],['chatgpt-full','chatgpt',true]] as const) document.querySelector(`#${id}`)!.addEventListener('click', async () => {
  const result = await chrome.runtime.sendMessage({kind:'start', platform, full});
  progress.textContent = result.error || (result.body === 'notice required' ? 'Accept the notice before syncing.' : result.body === 'already running' ? 'Sync already running.' : 'Sync complete.');
  show();
});
