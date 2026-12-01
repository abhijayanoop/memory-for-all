import { expect, test } from 'vitest';
import examples from '../../fixtures/handshake.json';
import { FakeProgram } from './fake-program';

test('fake program agrees with the shared handshake examples', async () => {
  const program = new FakeProgram();
  for (const example of examples) {
    const method = example.path.slice(1) as 'needs' | 'save' | 'finish';
    expect(await program[method](example.request)).toEqual(example.response);
  }
});
