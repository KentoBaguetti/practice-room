import { useCallback, useEffect, useRef, useState } from 'react';
import type { Language, RunnerAvailability } from '../domain.ts';
import type { ImportAvailability } from '../import-domain.ts';
import { api, errorText } from './api.ts';

export function useRunner(language: Language, enabled = true) {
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

  return { runner, checking, checkRunner };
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
