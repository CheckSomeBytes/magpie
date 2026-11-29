import { createRoot } from 'react-dom/client';
import '../shared/base.css';
import './app.css';
import '../library/library.css';
import '../editor/editor.css';
import { App } from './App';

createRoot(document.getElementById('root')!).render(<App />);
