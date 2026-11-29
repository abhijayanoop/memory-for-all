export function programAddress(port:unknown, path:string) {
  const value = port ?? 8765;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 65535) throw new Error('Invalid local server port');
  return `http://127.0.0.1:${value}/${path}`;
}
