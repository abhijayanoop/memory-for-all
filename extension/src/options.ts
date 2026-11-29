const select = document.querySelector<HTMLSelectElement>('#organizations')!;
const status = document.querySelector('#status')!;
const autoSync = document.querySelector<HTMLInputElement>('#auto-sync')!;
const port = document.querySelector<HTMLInputElement>('#server-port')!;
chrome.storage.local.get('serverPort').then(state => { port.value = String(state.serverPort ?? 8765); });
document.querySelector('#save-port')!.addEventListener('click', async () => {
  const value = port.valueAsNumber;
  if (!Number.isInteger(value) || value < 1 || value > 65535) { status.textContent = 'Enter a port between 1 and 65535.'; return; }
  await chrome.storage.local.set({serverPort:value}); status.textContent = 'Server port saved.';
});
autoSync.addEventListener('change', () => chrome.storage.local.set({autoSync:autoSync.checked}));
chrome.storage.local.get('autoSync').then(state => { autoSync.checked = !!state.autoSync; });
chrome.storage.local.get(['claudeOrganizations','claudeOrganization']).then(state => {
select.replaceChildren(...(state.claudeOrganizations || []).map((org:any) => new Option(org.name, org.uuid)));
if (state.claudeOrganization) select.value = state.claudeOrganization;
if (!select.options.length) status.textContent = 'Sync Claude first to load your organizations.';
});
document.querySelector('#save')!.addEventListener('click', async () => { if (select.value) { await chrome.storage.local.set({claudeOrganization:select.value}); status.textContent = 'Saved.'; } });
