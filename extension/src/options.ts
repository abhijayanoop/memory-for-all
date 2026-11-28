const select = document.querySelector<HTMLSelectElement>('#organizations')!;
const status = document.querySelector('#status')!;
const autoSync = document.querySelector<HTMLInputElement>('#auto-sync')!;
autoSync.addEventListener('change', () => chrome.storage.local.set({autoSync:autoSync.checked}));
chrome.storage.local.get('autoSync').then(state => { autoSync.checked = !!state.autoSync; });
chrome.storage.local.get(['claudeOrganizations','claudeOrganization']).then(state => {
select.replaceChildren(...(state.claudeOrganizations || []).map((org:any) => new Option(org.name, org.uuid)));
if (state.claudeOrganization) select.value = state.claudeOrganization;
if (!select.options.length) status.textContent = 'Sync Claude first to load your organizations.';
});
document.querySelector('#save')!.addEventListener('click', async () => { if (select.value) { await chrome.storage.local.set({claudeOrganization:select.value}); status.textContent = 'Saved.'; } });
