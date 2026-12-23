import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { Language, RunnerAvailability } from '../domain.ts';
import type { ImportAvailability } from '../import-domain.ts';
import { api, errorText } from './api.ts';

// The server has one job slot. Leaving a question cancels the queue, but the
// active saved case still owns the slot until its request settles.
export const SavedRunContext = createContext<[boolean, (active: boolean) => void]>([false, () => {}]);

export function useRunner(language: Language, enabled = true) {
  const [savedRunActive, setSavedRunActive] = useContext(SavedRunContext);
  const [runner, setRunner] = useState<RunnerAvailability | null>(null);
  const [checking, setChecking] = useState(enabled);
  const request = useRef(0);
  const checkRunner = useCallback(async () => {
    if (!enabled) return;
    const current = ++request.current;
    setChecking(true);
    try {
      const status = await api<RunnerAvailability>('/health?language=' + language);
      if (current === request.current) setRunner(status);
    } catch (error) {
      if (current === request.current) setRunner({ ready: false, message: errorText(error) });
    } finally {
      if (current === request.current) setChecking(false);
    }
  }, [enabled, language]);

  useEffect(() => {
    void checkRunner();
    window.addEventListener('focus', checkRunner);
    return () => {
      request.current++;
      window.removeEventListener('focus', checkRunner);
    };
  }, [checkRunner]);

  return { runner: savedRunActive ? null : runner, checking, checkRunner, savedRunActive, setSavedRunActive };
}

export function useGenerationAvailable() {
  const [available, setAvailable] = useState<boolean | null>(null);
  useEffect(() => {
    let active = true;
    api<ImportAvailability>('/import/status').then(
      ({ provider }) => { if (active) setAvailable(Boolean(provider)); },
      () => { if (active) setAvailable(false); },
    );
    return () => { active = false; };
  }, []);
  return available;
}
