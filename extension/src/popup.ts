const progress = document.querySelector('#progress')!;
const organization = document.querySelector<HTMLDivElement>('#organization')!;
const select = document.querySelector<HTMLSelectElement>('#organizations')!;
const show = async () => {const state = await chrome.storage.local.get(['progress','chooseClaudeOrganization','claudeOrganizations']); progress.textContent = state.progress || ''; organization.hidden = !state.chooseClaudeOrganization; select.replaceChildren(...(state.claudeOrganizations || []).map((org:any) => new Option(org.name, org.uuid)));};
document.querySelector('#choose')!.addEventListener('click', () => chrome.storage.local.set({claudeOrganization:select.value}));
chrome.storage.onChanged.addListener(show);
show();
document.querySelector('#sync')!.addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({url:'https://claude.ai/*'});
  if (!tab?.id) { progress.textContent = 'Open claude.ai to sync Claude'; return; }
  try { await chrome.tabs.sendMessage(tab.id,{kind:'sync'}); } catch { progress.textContent = 'Reload claude.ai and try again'; }
});
