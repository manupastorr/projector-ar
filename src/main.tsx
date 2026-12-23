import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';

const Projector = lazy(() => import('./projector/Projector'));
const Remote = lazy(() => import('./remote/Remote'));
const isRemote = location.pathname.replace(/\/+$/, '') === '/remote';
document.documentElement.dataset.view = isRemote ? 'remote' : 'projector';
document.title = isRemote ? 'Remote · Projector AR' : 'Projector AR';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Suspense>{isRemote ? <Remote /> : <Projector />}</Suspense>
  </StrictMode>,
);
