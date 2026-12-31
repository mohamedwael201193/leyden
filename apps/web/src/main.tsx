import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/funnel-sans';
import '@fontsource-variable/spline-sans-mono';
import './styles/base.css';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'framer-motion';
import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router-dom';

import Landing from './landing/Landing';
import { openRoads } from './lib/road';

openRoads();

const Soon = lazy(() => import('./app/routes'));
const router = createBrowserRouter([
  { path: '/', element: <Landing /> },
  { path: '*', element: <Suspense fallback={<div className="opening" aria-busy="true" aria-label="Opening Leyden" />}><Soon /></Suspense> },
]);
const client = new QueryClient({ defaultOptions: { queries: { staleTime: 5_000, refetchOnWindowFocus: false } } });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <MotionConfig reducedMotion="user">
        <RouterProvider router={router} />
      </MotionConfig>
    </QueryClientProvider>
  </StrictMode>,
);
