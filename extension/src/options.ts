const select = document.querySelector<HTMLSelectElement>('#organizations')!;
const status = document.querySelector('#status')!;
chrome.storage.local.get(['claudeOrganizations','claudeOrganization']).then(state => {
select.replaceChildren(...(state.claudeOrganizations || []).map((org:any) => new Option(org.name, org.uuid)));
if (state.claudeOrganization) select.value = state.claudeOrganization;
if (!select.options.length) status.textContent = 'Sync Claude first to load your organizations.';
});
document.querySelector('#save')!.addEventListener('click', async () => { if (select.value) { await chrome.storage.local.set({claudeOrganization:select.value}); status.textContent = 'Saved.'; } });
