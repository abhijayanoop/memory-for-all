import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, test, vi } from 'vitest';

test('built content script registers its listener as a classic script', () => {
  execSync('npm run build');
  const addListener = vi.fn();
  runInNewContext(readFileSync('dist/content.js', 'utf8'), {
    chrome: { runtime: { onMessage: { addListener } } },
  });
  expect(addListener).toHaveBeenCalledOnce();
}, 60_000);
