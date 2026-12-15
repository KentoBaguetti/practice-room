import { createContext, useContext, useLayoutEffect } from 'react';
import type { RefObject } from 'react';
import { isLanguage } from '../domain.ts';
import type { Language } from '../domain.ts';

type Guard = () => boolean | Promise<boolean>;
export const NavigationGuard = createContext<RefObject<Guard | null> | null>(null);

// Browser Back and Forward must respect the same unsaved work as the Library button.
export function useBeforeNavigate(check: Guard) {
  const guard = useContext(NavigationGuard);
  useLayoutEffect(() => {
    if (!guard) return;
    guard.current = check;
    return () => { guard.current = null; };
  }, [guard, check]);
}

const preference = 'practice-room.language';

export function preferredLanguage(): Language {
  try {
    const value = window.localStorage.getItem(preference);
    if (isLanguage(value)) return value;
  } catch { /* Storage can be unavailable in a private browser. */ }
  return 'python';
}

export function rememberLanguage(language: Language) {
  try { window.localStorage.setItem(preference, language); }
  catch { /* The URL still preserves the current choice. */ }
}

export function parseRoute(hash: string, fallback: Language) {
  const [id, segment, attempt] = hash.slice(1).split('/');
  return {
    id: /^[a-z0-9-]+$/.test(id) ? id : null,
    language: isLanguage(segment) ? segment : fallback,
    attemptId: segment === 'attempt' && attempt && /^[a-z0-9-]+$/.test(attempt) ? attempt : undefined,
  };
}

export function routeHash(id: string | null, language: Language, attemptId?: string) {
  if (!id) return '';
  if (id === 'import' || id === 'settings') return '#' + id;
  return '#' + id + (attemptId ? '/attempt/' + attemptId : '/' + language);
}
