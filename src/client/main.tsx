import { createRoot } from 'react-dom/client';
import { App } from './app.tsx';
import { applyTheme, loadTheme } from './theme.ts';
import './styles.css';

applyTheme(loadTheme());

const root = document.getElementById('root');
if (!root) throw new Error('Practice room root missing');
createRoot(root).render(<App />);
