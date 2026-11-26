import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router';
import './index.css';
import { AppLayout } from './layouts/AppLayout';
import { FamilyPortal } from './pages/FamilyPortal';
import { ReceivedPage } from './pages/ReceivedPage';
import { HistoryImportPage } from './pages/HistoryImportPage';
import { ProfilePage } from './pages/ProfilePage';
import { BackupsPage } from './pages/BackupsPage';
import { AlertsPage } from './pages/AlertsPage';
import { ActivitiesPage } from './pages/ActivitiesPage';
import { CampMonthPage } from './pages/CampMonthsPage';
import { ActivityPage } from './pages/ActivityPage';
import { AssistantPage } from './pages/AssistantPage';
import { PriorityPage } from './pages/PriorityPage';
import { OfflinePage } from './pages/OfflinePage';
import { HealthPage } from './pages/HealthPage';
import { OfficialReportPrint, OfficialReportsPage, VerifyPage } from './pages/OfficialReportPages';
import { AidCampPage, AidReportsPage } from './pages/AidReportsPage';
import { SheetPage } from './pages/SheetPage';
import { LabelsPage } from './pages/LabelsPage';
import { ReportPrintPage } from './pages/ReportsOversightPage';
import { ExplorePage } from './pages/ExplorePage';
import { DashboardPage } from './pages/DashboardPage';
import { LiveMapPage } from './pages/LiveMapPage';
import { CampsPage } from './pages/CampsPage';
import { CampPage } from './pages/CampPage';
import { CampMapPage } from './pages/CampMapPage';
import { CampStaffPage } from './pages/TrashStaffPages';
import { CampFinancePage } from './pages/CampOpsPages';
import { CampAidPage } from './pages/CampOpsPages';
import { OversightPage } from './pages/OversightPage';
import { OversightReportsPage } from './pages/ReportsOversightPage';
import { ReportEditPage } from './pages/ReportsOversightPage';
import { ReportPage } from './pages/ReportsOversightPage';
import { BoardPage } from './pages/BoardPages';
import { FamilyTicketsPage } from './pages/BoardPages';
import { FamilyRequestsPage } from './pages/BoardPages';
import { ComplaintsPage } from './pages/ComplaintsPage';
import { ComplaintPage } from './pages/ComplaintsPage';
import { ScanPage } from './pages/ScanPage';
import { HouseholdsPage } from './pages/HouseholdsPage';
import { HouseholdFormPage } from './pages/HouseholdFormPage';
import { TrashPage } from './pages/TrashStaffPages';
import { HouseholdPage } from './pages/HouseholdPage';
import { DataCenterPage } from './pages/DataCenterPage';
import { RegistryPage } from './pages/RegistryPage';
import { ReportsPage } from './pages/ReportsPage';
import { UsersPage } from './pages/UsersPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { AnnouncePage } from './pages/AnnouncePage';
import { InitiativePage } from './pages/InitiativePage';
import { ProjectPage } from './pages/ProjectPage';
import { DistributePage } from './pages/DistributePage';
import { MessagesPage } from './pages/MessagesPage';
import { CivilPage } from './pages/CivilPage';
import { SessionProvider } from './lib/session';
import { registerPwa } from './lib/pwa';
import { LoginPage } from './pages/LoginPage';

const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: false } } });

const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  { path: '/family', element: <FamilyPortal /> },
  { path: '/print/projects/:id/sheet', element: <SheetPage /> },
  { path: '/print/camps/:id/labels', element: <LabelsPage /> },
  { path: '/print/official/:id', element: <OfficialReportPrint /> },
  { path: '/verify/:code', element: <VerifyPage /> },
  { path: '/print/reports/:id', element: <ReportPrintPage /> },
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
      { path: '/camps/:id/map', element: <CampMapPage /> },
      { path: '/camps/:id/months/:ym?', element: <CampMonthPage /> },
      { path: '/camps/:id/staff', element: <CampStaffPage /> },
      { path: '/camps/:id/finance', element: <CampFinancePage /> },
      { path: '/camps/:id/aid', element: <CampAidPage /> },
      { path: '/oversight', element: <OversightPage /> },
      { path: '/oversight/reports', element: <OversightReportsPage /> },
      { path: '/oversight/reports/new', element: <ReportEditPage /> },
      { path: '/oversight/reports/:id', element: <ReportPage /> },
      { path: '/oversight/reports/:id/edit', element: <ReportEditPage /> },
      { path: '/received', element: <ReceivedPage /> },
      { path: '/history-import', element: <HistoryImportPage /> },
      { path: '/profile', element: <ProfilePage /> },
      { path: '/backups', element: <BackupsPage /> },
      { path: '/alerts', element: <AlertsPage /> },
      { path: '/activities', element: <ActivitiesPage /> },
      { path: '/activities/:id', element: <ActivityPage /> },
      { path: '/assistant', element: <AssistantPage /> },
      { path: '/priority', element: <PriorityPage /> },
      { path: '/offline', element: <OfflinePage /> },
      { path: '/health', element: <HealthPage /> },
      { path: '/official-reports', element: <OfficialReportsPage /> },
      { path: '/profile/:id', element: <ProfilePage /> },
      { path: '/aid-reports', element: <AidReportsPage /> },
      { path: '/aid-reports/:project/:camp', element: <AidCampPage /> },
      { path: '/board', element: <BoardPage /> },
      { path: '/family-tickets', element: <FamilyTicketsPage /> },
      { path: '/family-requests', element: <FamilyRequestsPage /> },
      { path: '/complaints', element: <ComplaintsPage /> },
      { path: '/complaints/:id', element: <ComplaintPage /> },
      { path: '/scan', element: <ScanPage /> },
      { path: '/households', element: <HouseholdsPage /> },
      { path: '/households/new', element: <HouseholdFormPage /> },
      { path: '/households/trash', element: <TrashPage /> },
      { path: '/households/:id', element: <HouseholdPage /> },
      { path: '/households/:id/edit', element: <HouseholdFormPage /> },
      { path: '/data', element: <DataCenterPage /> },
      { path: '/registry', element: <RegistryPage /> },
      { path: '/reports', element: <ReportsPage /> },
      { path: '/users', element: <UsersPage /> },
      { path: '/projects', element: <ProjectsPage /> },
      { path: '/projects/new', element: <AnnouncePage /> },
      { path: '/projects/initiative', element: <InitiativePage /> },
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
