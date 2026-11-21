import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router';
import './index.css';
import { AppLayout } from './layouts/AppLayout';
import { SessionProvider } from './lib/session';
import { registerPwa } from './lib/pwa';
import { CampPage } from './pages/CampPage';
import { CivilPage } from './pages/CivilPage';
import { MessagesPage } from './pages/MessagesPage';
import { CampsPage } from './pages/CampsPage';
import { DashboardPage } from './pages/DashboardPage';
import { DistributePage } from './pages/DistributePage';
import { DataCenterPage } from './pages/DataCenterPage';
import { ExplorePage } from './pages/ExplorePage';
import { HouseholdFormPage } from './pages/HouseholdFormPage';
import { RegistryPage } from './pages/RegistryPage';
import { SheetPage } from './pages/SheetPage';
import { ReportsPage } from './pages/ReportsPage';
import { UsersPage } from './pages/UsersPage';
import { HouseholdPage } from './pages/HouseholdPage';
import { HouseholdsPage } from './pages/HouseholdsPage';
import { LiveMapPage } from './pages/LiveMapPage';
import { LoginPage } from './pages/LoginPage';
import { ProjectPage } from './pages/ProjectPage';
import { ProjectsPage } from './pages/ProjectsPage';

const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: false } } });

const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  { path: '/print/projects/:id/sheet', element: <SheetPage /> },
  // The front door is the map, open to everyone (aggregated numbers only), like Balligh.
  { path: '/', element: <ExplorePage /> },
  { path: '/explore', element: <Navigate to="/" replace /> },
  {
    element: <AppLayout />,
    children: [
      { path: '/dashboard', element: <DashboardPage /> },
      { path: '/map', element: <LiveMapPage /> },
      { path: '/camps', element: <CampsPage /> },
      { path: '/camps/:id', element: <CampPage /> },
      { path: '/households', element: <HouseholdsPage /> },
      { path: '/households/new', element: <HouseholdFormPage /> },
      { path: '/households/:id', element: <HouseholdPage /> },
      { path: '/households/:id/edit', element: <HouseholdFormPage /> },
      { path: '/data', element: <DataCenterPage /> },
      { path: '/registry', element: <RegistryPage /> },
      { path: '/reports', element: <ReportsPage /> },
      { path: '/users', element: <UsersPage /> },
      { path: '/projects', element: <ProjectsPage /> },
      { path: '/projects/:id', element: <ProjectPage /> },
      { path: '/distribute', element: <DistributePage /> },
      { path: '/messages', element: <MessagesPage /> },
      { path: '/civil', element: <CivilPage /> },
    ],
  },
]);

registerPwa((link) => void router.navigate(link));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={qc}>
      <SessionProvider>
        <RouterProvider router={router} />
      </SessionProvider>
    </QueryClientProvider>
  </StrictMode>,
);
