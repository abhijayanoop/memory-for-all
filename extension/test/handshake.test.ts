import { expect, test } from 'vitest';
import examples from '../../fixtures/handshake.json';

test('fake program agrees with the shared handshake examples', () => {
  const saved = new Map<string, any>(); const counts:Record<string,number> = {};
  for (const example of examples) {
    const data:any = example.request; let answer:any;
    if (example.path === '/needs') answer = {needed:data.items.filter((i:any) => {const old = saved.get(i.chat_id); return !old || i.updated > old.updated || i.archived !== (old.archived ?? false) || i.project !== (old.project ?? null)}).map((i:any) => i.chat_id)};
    if (example.path === '/save') { const c = data.conversation; const result = saved.has(c.chat_id) ? 'unchanged' : 'created'; saved.set(c.chat_id,c); counts[result] = (counts[result] || 0) + 1; answer = {result}; }
    if (example.path === '/finish') answer = {last_good_sync:null,watermark:null,last_counts:counts,degraded_reason:null,degraded_since:null};
    expect(answer).toEqual(example.response);
  }
});
