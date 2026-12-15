import { useEffect, useState } from 'react';
import type { CodebaseWorkspace, Language, ProblemWorkspace } from '../domain.ts';
import { isLanguage } from '../domain.ts';
import { Header } from './header.tsx';
import { Library } from './library.tsx';
import { Workspace } from './workspace.tsx';
import type { WorkspaceNavigation } from './workspace.tsx';
import { api, errorText } from './api.ts';
import { CodebaseScreen } from './codebase.tsx';
import { ImportScreen } from './import.tsx';
import { SettingsScreen } from './settings.tsx';

function WorkspaceLoader({ id, ...navigation }: WorkspaceNavigation & { id: string }) {
  const { language, selectLanguage, leave } = navigation;
  const [workspace, setWorkspace] = useState<ProblemWorkspace | CodebaseWorkspace | null>(null);
  const [issue, setIssue] = useState('');
  useEffect(() => {
    let active = true;
    api<ProblemWorkspace | CodebaseWorkspace>('/problems/' + encodeURIComponent(id) + '?language=' + language).then(
      (data) => {
        if (!active) return;
        if ('language' in data && data.language && data.language !== language) selectLanguage(data.language);
        else setWorkspace(data);
      },
      (error) => { if (active) setIssue(errorText(error)); },
    );
    return () => { active = false; };
  }, [id, language, selectLanguage]);

  if (workspace && 'attempts' in workspace) {
    return <CodebaseScreen data={workspace} header={(canLeave) => <Header wide timerProblemId={id} onLibrary={() => {
      if (canLeave()) leave();
    }} />} />;
  }
  return workspace ? <Workspace data={workspace} {...navigation} /> : (
    <><Header wide onLibrary={leave} /><main className="workspace-page">
      {issue ? <p role="alert">{issue}</p> : <p role="status">Opening workspace…</p>}
    </main></>
  );

}

export function App() {
  const [route, setRoute] = useState(() => {
    const [id, language] = window.location.hash.slice(1).split('/');
    return {
      id: /^[a-z0-9-]+$/.test(id) ? id : null,
      language: isLanguage(language) ? language : 'python' as const,
    };
  });
  function navigate(id: string | null, language: Language = route.language) {
    const hash = language === 'python' || id === 'import' || id === 'settings' ? id : id + '/' + language;
    window.history.replaceState(null, '', id ? '#' + hash : window.location.pathname);
    setRoute({ id, language });
  }
  if (route.id === null || route.id === 'settings') {
    const settings = route.id === 'settings';
    return <>
      <Header activePage={settings ? 'settings' : 'library'} onLibrary={() => navigate(null)} onSettings={() => navigate('settings')} />
      {settings ? <SettingsScreen /> : <Library open={navigate} startImport={() => navigate('import')} />}
    </>;
  }
  if (route.id === 'import') return <><Header onLibrary={() => navigate(null)} /><ImportScreen openProblem={navigate} /></>;
  return <WorkspaceLoader
    key={route.id + '/' + route.language}
    id={route.id}
    language={route.language}
    selectLanguage={(language) => navigate(route.id, language)}
    leave={() => navigate(null)}
  />;
}
