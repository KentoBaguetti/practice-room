import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyTheme, loadTheme, observeResolvedTheme, saveTheme } from '../../src/client/theme.ts';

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

test('observes explicit overrides and system changes and removes listeners on cleanup', (t) => {
  const dataset: Record<string, string> = {};
  const system = Object.assign(new EventTarget(), { matches: false });
  let notifyThemeChange: (() => void) | undefined;
  class ThemeObserver {
    constructor(notify: () => void) { notifyThemeChange = notify; }
    observe() {}
    disconnect() { notifyThemeChange = undefined; }
  }
  const globals = {
    window: { matchMedia: () => system },
    document: { documentElement: { dataset } },
    MutationObserver: ThemeObserver,
  };
  for (const [name, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original);
      else Reflect.deleteProperty(globalThis, name);
    });
  }

  const themes: string[] = [];
  const stop = observeResolvedTheme((theme) => themes.push(theme));
  assert.equal(themes.at(-1), 'light');
  system.matches = true;
  system.dispatchEvent(new Event('change'));
  assert.equal(themes.at(-1), 'dark');
  applyTheme('light');
  notifyThemeChange?.();
  assert.equal(themes.at(-1), 'light');
  system.dispatchEvent(new Event('change'));
  assert.equal(themes.at(-1), 'light');
  applyTheme('system');
  notifyThemeChange?.();
  assert.equal(themes.at(-1), 'dark');

  stop();
  assert.equal(notifyThemeChange, undefined);
  system.matches = false;
  system.dispatchEvent(new Event('change'));
  assert.equal(themes.at(-1), 'dark');
});
