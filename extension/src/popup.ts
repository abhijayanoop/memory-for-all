const progress = document.querySelector('#progress')!;
const show = async () => {const state = await chrome.storage.local.get('progress'); progress.textContent = state.progress || '';};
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
