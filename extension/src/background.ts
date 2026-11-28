chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  if (message.kind !== 'program') return;
  fetch(`http://127.0.0.1:8765/${message.path}`, message.path === 'state' ? {} : {method:'POST', headers:{'Content-Type':'application/json'},body:JSON.stringify(message.body)})
    .then(async response => { const body = await response.json(); if (!response.ok) throw new Error(body.error || 'Program request failed'); return body; })
    .then(body => reply({body}), error => reply({error:String(error)}));
  return true;
});
