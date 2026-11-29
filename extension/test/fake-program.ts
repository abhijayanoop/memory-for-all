export class FakeProgram {
  saved = new Map<string, any>();
  finishes:any[] = [];
  counts:Record<string,number> = {};
  async needs({items}:any) { return {needed:items.filter((i:any) => { const old = this.saved.get(i.chat_id); return !old || i.updated > old.updated || i.archived !== (old.archived ?? false) || (i.project_known !== false && i.project !== (old.project ?? null)); }).map((i:any) => i.chat_id)}; }
  async save({conversation:c,project_known}:any) { const old = this.saved.get(c.chat_id); if (old && project_known === false) c.project = old.project; const result = !old ? 'created' : c.updated > old.updated || (c.archived ?? false) !== (old.archived ?? false) || (c.project ?? null) !== (old.project ?? null) ? 'updated' : 'unchanged'; if (result !== 'unchanged') this.saved.set(c.chat_id,c); this.counts[result] = (this.counts[result] || 0) + 1; return {result}; }
  async finish(body:any) { this.finishes.push(body); const state = {last_good_sync:null,watermark:null,last_counts:{...this.counts},degraded_reason:null,degraded_since:null,logged_out:false,index_error:null}; this.counts = {}; return state; }
}
