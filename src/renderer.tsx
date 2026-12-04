import { createRoot } from 'react-dom/client';
import App from './renderer/App';
import { registerAddonUis } from './renderer/slots';
import './index.css';

registerAddonUis();
const root = document.getElementById('root');
if (root) createRoot(root).render(<App />);
