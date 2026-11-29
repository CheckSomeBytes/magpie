import { createRoot } from 'react-dom/client';
import '../shared/base.css';
import './settings.css';
import { SettingsApp } from './Settings';

createRoot(document.getElementById('root')!).render(<SettingsApp />);
