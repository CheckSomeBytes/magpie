import { createRoot } from 'react-dom/client';
import '../shared/base.css';
import './tray.css';
import { TrayWindow } from './TrayWindow';

createRoot(document.getElementById('root')!).render(<TrayWindow />);
