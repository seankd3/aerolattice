import React, { lazy, Suspense, useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import './styles.css';
import './volume/studio.css';

const Workbench = lazy(() => import('./App.tsx').then((m) => ({ default: m.App })));
const Studio = lazy(() => import('./volume/Studio.tsx'));
function Router() {
  const [twoD, setTwoD] = useState(location.hash === '#2d');
  useEffect(() => {
    const changed = () => setTwoD(location.hash === '#2d');
    window.addEventListener('hashchange', changed);
    return () => window.removeEventListener('hashchange', changed);
  }, []);
  return (
    <Suspense fallback={<div className="loading">Opening AeroLattice…</div>}>
      {twoD ? <Workbench /> : <Studio />}
    </Suspense>
  );
}
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Router />
  </React.StrictMode>,
);
