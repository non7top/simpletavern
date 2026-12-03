import { createRoot } from 'react-dom/client';
import './urlbar.css';
import UrlBarView from './renderer/UrlBarView';

const container = document.getElementById('root');
if (!container) {
  throw new Error('root element not found');
}

createRoot(container).render(<UrlBarView />);
