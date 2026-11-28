const state = async () => {
  const response = await fetch('http://127.0.0.1:8765/state');
  if (!response.ok) throw new Error('Unable to read sync state');
  const data = await response.json();
  await chrome.action.setBadgeText({text:Object.values(data).some((s:any) => s.degraded_reason) ? '!' : ''});
  return data;
};
state().catch(() => {});
chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  if (message.kind === 'state') {
    state().then(body => reply({body}), error => reply({error:String(error)}));
    return true;
  }
  if (message.kind !== 'program') return;
  fetch(`http://127.0.0.1:8765/${message.path}`, message.path === 'state' ? {} : {method:'POST', headers:{'Content-Type':'application/json'},body:JSON.stringify(message.body)})
    .then(async response => { const body = await response.json(); if (!response.ok) throw new Error(body.error || 'Program request failed'); return body; })
    .then(async body => { if (message.path === 'finish') await state(); return body; })
    .then(body => reply({body}), error => reply({error:String(error)}));
  return true;
});
