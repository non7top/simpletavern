import { createRoot } from 'react-dom/client';
import './index.css';
import UrlBar from './renderer/UrlBar';

const container = document.getElementById('root');
if (!container) {
  throw new Error('root element not found');
}

createRoot(container).render(<UrlBar />);
