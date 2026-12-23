import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CodebaseWorkspace, Language, ProblemWorkspace } from '../domain.ts';
import { Header } from './header.tsx';
import { Library } from './library.tsx';
import { RunnerBusyContext } from './use-runner.ts';
import type { LibraryView } from './library.tsx';
import { Workspace } from './workspace.tsx';
import { api, errorText } from './api.ts';
import { CodebaseScreen } from './codebase.tsx';
import { ImportScreen } from './import.tsx';
import { SettingsScreen } from './settings.tsx';
import { NavigationGuard, parseRoute, preferredLanguage, rememberLanguage, routeHash } from './navigation.ts';

type Navigate = (id: string | null, language?: Language, attemptId?: string, replace?: boolean) => void;

function WorkspaceLoader({ id, language, attemptId, navigate }: {
  id: string; language: Language; attemptId?: string; navigate: Navigate;
}) {
  const [workspace, setWorkspace] = useState<ProblemWorkspace | CodebaseWorkspace | null>(null);
  const [issue, setIssue] = useState('');
  useEffect(() => {
    let active = true;
    api<ProblemWorkspace | CodebaseWorkspace>('/problems/' + encodeURIComponent(id) + '?language=' + language).then(
      (data) => {
        if (!active) return;
        if ('language' in data && data.language && data.language !== language) {
          // A question-specific fallback should never change the user's preference.
          navigate(id, data.language, undefined, true);
        } else setWorkspace(data);
      },
      (error) => { if (active) setIssue(errorText(error)); },
    );
    return () => { active = false; };
  }, [id, language, navigate]);

  const leave = () => navigate(null);
  if (workspace && 'attempts' in workspace) {
    return <CodebaseScreen data={workspace} attemptId={attemptId}
      selectAttempt={(next) => navigate(id, language, next, true)}
      header={(canLeave) => <Header wide practice={{ problem: workspace.problem, target: 'codebase' }} onLibrary={() => {
        if (canLeave()) leave();
      }} />} />;
  }
  return workspace ? <Workspace data={workspace} language={language} leave={leave} selectLanguage={(next) => {
    rememberLanguage(next);
    navigate(id, next, undefined, true);
  }} /> : (
    <><Header wide onLibrary={leave} /><main className="workspace-page">
      {issue ? <p role="alert">{issue}</p> : <p role="status">Opening workspace…</p>}
    </main></>
  );
}

function currentRoute() {
  return parseRoute(window.location.hash, preferredLanguage());
}

export function App() {
  const [route, setRoute] = useState(currentRoute);
  const [runnerBusy, setRunnerBusy] = useState(false);
  const libraryView = useRef<LibraryView | null>(null);
  const guard = useRef<(() => boolean | Promise<boolean>) | null>(null);
  const address = useRef(window.location.href);
  const navigate = useCallback<Navigate>((id, language = preferredLanguage(), attemptId, replace = false) => {
    const hash = routeHash(id, language, attemptId);
    if (hash === window.location.hash) return;
    const url = window.location.pathname + window.location.search + hash;
    if (replace) window.history.replaceState(null, '', url);
    else window.history.pushState(null, '', url);
    address.current = window.location.href;
    setRoute(currentRoute());
  }, []);

  // Let the library capture its scroll offset before resetting the next screen.
  useLayoutEffect(() => {
    if (route.id !== null) window.scrollTo(0, 0);
  }, [route]);

  useEffect(() => {
    const history = window.history;
    const restoration = history.scrollRestoration;
    history.scrollRestoration = 'manual';
    async function onPopState() {
      const target = window.location.href;
      const allowed = await guard.current?.();
      if (window.location.href !== target) return;
      if (allowed === false) {
        history.pushState(null, '', address.current);
        return;
      }
      address.current = target;
      setRoute(currentRoute());
    }
    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
      history.scrollRestoration = restoration;
    };
  }, []);

  const onSettings = () => navigate('settings');
  if (route.id === null) {
    return <Library view={libraryView} runnerBusy={runnerBusy} open={navigate}
      startImport={() => navigate('import')} onSettings={onSettings} />;
  }
  if (route.id === 'settings') return <>
    <Header activePage="settings" onLibrary={() => navigate(null)} onSettings={onSettings} />
    <SettingsScreen />
  </>;
  if (route.id === 'import') return <><Header onLibrary={() => navigate(null)} />
    <ImportScreen openProblem={(id) => navigate(id, undefined, undefined, true)} /></>;
  return <NavigationGuard.Provider value={guard}>
    <RunnerBusyContext.Provider value={[runnerBusy, setRunnerBusy]}>
      <WorkspaceLoader key={route.id + '/' + route.language}
        id={route.id} language={route.language} attemptId={route.attemptId} navigate={navigate} />
    </RunnerBusyContext.Provider>
  </NavigationGuard.Provider>;
}
