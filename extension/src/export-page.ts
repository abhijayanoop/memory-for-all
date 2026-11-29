import { importExport } from './export';
const platform = document.querySelector<HTMLSelectElement>('#platform')!;
const instructions = document.querySelector('#instructions')!;
const result = document.querySelector('#result')!;
const input = document.querySelector<HTMLInputElement>('#file')!;
platform.value = new URLSearchParams(location.search).get('platform') === 'claude' ? 'claude' : 'chatgpt';
function show() { instructions.textContent = platform.value === 'chatgpt' ? '1. In ChatGPT, open Settings → Data Controls → Export data. 2. Confirm the export. 3. Wait for the email; it may take up to 7 days. The download link expires after 24 hours. 4. Download the ZIP and select it below.' : '1. In Claude, open Settings → Privacy → Export data. 2. Request your export. 3. Wait for the email and download the ZIP. 4. Select it below.'; }
platform.addEventListener('change', show); show();
const call = async (path:string, body:unknown) => { const response = await chrome.runtime.sendMessage({kind:'program',path,body}); if (response.error) throw Object.assign(new Error(response.error), {status:response.status}); return response.body; };
async function run(file:File) { result.textContent = 'Importing…'; try { const counts = await importExport(file,{platform:platform.value,program:{needs:(body:unknown)=>call('needs',body),save:(body:unknown)=>call('save',body),finish:(body:unknown)=>call('finish',body)}}); result.textContent = `New: ${counts.created}\nUpdated: ${counts.updated}\nUnchanged: ${counts.unchanged}\nRejected: ${counts.rejected.length}${counts.rejected.length ? '\n' + counts.rejected.join('\n') : ''}`; } catch (error) { result.textContent = `Import failed: ${error instanceof Error ? error.message : String(error)}`; } }
input.addEventListener('change', () => { if (input.files?.[0]) run(input.files[0]); });
document.body.addEventListener('dragover', event => event.preventDefault());
document.body.addEventListener('drop', event => { event.preventDefault(); if (event.dataTransfer?.files[0]) run(event.dataTransfer.files[0]); });
