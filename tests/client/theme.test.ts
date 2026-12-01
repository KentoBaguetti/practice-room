import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyTheme, loadTheme, saveTheme } from '../../src/client/theme.ts';

test('uses the system theme by default and saves a light or dark override', (t) => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const values = new Map<string, string>();
  const dataset: Record<string, string> = {};
  let storageAvailable = true;

  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    get localStorage() {
      if (!storageAvailable) throw new Error('Storage is blocked');
      return {
        getItem: (key: string) => values.get(key),
        setItem: (key: string, value: string) => values.set(key, value),
        removeItem: (key: string) => values.delete(key),
      };
    },
  } });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { documentElement: { dataset } } });
  t.after(() => {
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else Reflect.deleteProperty(globalThis, 'document');
  });

  assert.equal(loadTheme(), 'system');
  saveTheme('dark');
  assert.equal(dataset.theme, 'dark');
  assert.equal(loadTheme(), 'dark');
  applyTheme('system');
  applyTheme(loadTheme());
  assert.equal(dataset.theme, 'dark');
  saveTheme('light');
  assert.equal(dataset.theme, 'light');
  assert.equal(loadTheme(), 'light');
  saveTheme('system');
  assert.equal(dataset.theme, undefined);
  assert.equal(loadTheme(), 'system');

  storageAvailable = false;
  assert.equal(loadTheme(), 'system');
  saveTheme('dark');
  assert.equal(dataset.theme, 'dark');
});
