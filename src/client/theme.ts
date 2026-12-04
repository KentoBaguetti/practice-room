export type Theme = 'system' | 'light' | 'dark';

const preferenceKey = 'practice-room.theme';

export function loadTheme(): Theme {
  try {
    const value = window.localStorage.getItem(preferenceKey);
    if (value === 'light' || value === 'dark') return value;
  } catch {
    // The system preference works when browser storage is unavailable.
  }
  return 'system';
}

export function applyTheme(theme: Theme) {
  const root = document.documentElement;
  if (theme === 'system') delete root.dataset.theme;
  else root.dataset.theme = theme;
}

export function saveTheme(theme: Theme) {
  applyTheme(theme);
  try {
    if (theme === 'system') window.localStorage.removeItem(preferenceKey);
    else window.localStorage.setItem(preferenceKey, theme);
  } catch {
    // The selected theme still applies to the current page.
  }
}

export function observeResolvedTheme(onChange: (theme: 'light' | 'dark') => void) {
  const root = document.documentElement;
  const system = window.matchMedia('(prefers-color-scheme: dark)');
  function update() {
    const selected = root.dataset.theme;
    onChange(selected === 'light' || selected === 'dark' ? selected : system.matches ? 'dark' : 'light');
  }

  const observer = new MutationObserver(update);
  observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
  system.addEventListener('change', update);
  update();
  return () => {
    observer.disconnect();
    system.removeEventListener('change', update);
  };
}
