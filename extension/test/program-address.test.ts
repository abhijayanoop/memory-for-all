import { expect, test } from 'vitest';
import { programAddress } from '../src/program-address';

test('uses the configured local server port and validates it', () => {
  expect(programAddress(undefined, 'state')).toBe('http://127.0.0.1:8765/state');
  expect(programAddress(9876, 'needs')).toBe('http://127.0.0.1:9876/needs');
  for (const port of [0, 65536, 'bad']) expect(() => programAddress(port, 'state')).toThrow();
});
