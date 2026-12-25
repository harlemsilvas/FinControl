import { Navigate, createBrowserRouter } from 'react-router-dom';
import { AppShell } from '../layouts/app-shell';
import { DashboardPage } from '../pages/dashboard-page';
import { NotFoundPage } from '../pages/not-found-page';
import { ProtectedRoute } from '../auth/protected-route';
import { LoginPage } from '../pages/login-page';
import { PasswordResetPage } from '../pages/password-reset-page';
import { MasterDataPage } from '../master-data/master-data-page';
import { SuppliersPage } from '../master-data/suppliers-page';
import { resources } from '../master-data/resources';
import { PayablesListPage } from '../payables/payables-list-page';
import { PayableFormPage } from '../payables/payable-form-page';
import { PaymentsPage } from '../payables/payments-page';
import { XmlImportsListPage } from '../payables/xml-imports-list-page';
import { RecurrencesPage } from '../payables/recurrences-page';
import { AgendaPage } from '../intelligence/agenda-page';
import { PlannedFeaturePage } from '../pages/planned-feature-page';
import { plannedFeatures } from '../pages/planned-features';
import { environment } from '../config/environment';
import { UsersPage } from '../administration/users-page';
import { NotificationRecipientsPage } from '../administration/notification-recipients-page';
import { BackupsPage } from '../administration/backups-page';
import { PayablesForecastPage } from '../reports/payables-forecast-page';
import { PaymentsReportPage } from '../reports/payments-report-page';
import { PlannedVsPaidPage } from '../reports/planned-vs-paid-page';
import { ImportedInvoicesPage } from '../reports/imported-invoices-page';
import { ChangelogPage } from '../changelog/changelog-page';
import { DigitalCertificatesPage } from '../integrations/digital-certificates-page';

export const router = createBrowserRouter(
  [
    { path: '/login', element: <LoginPage /> },
    { path: '/password-reset', element: <PasswordResetPage /> },
    {
      element: <ProtectedRoute />,
      children: [
        {
          path: '/',
          element: <AppShell />,
          children: [
            { index: true, element: <Navigate to="/dashboard" replace /> },
            { path: 'dashboard', element: <DashboardPage /> },
            { path: 'agenda', element: <AgendaPage /> },
            { path: 'changelog', element: <ChangelogPage /> },
            { path: 'payables', element: <PayablesListPage /> },
            { path: 'payments', element: <PaymentsPage /> },
            { path: 'xml-imports', element: <XmlImportsListPage /> },
            { path: 'recurrences', element: <RecurrencesPage /> },
            { path: 'users', element: <UsersPage /> },
            { path: 'backups', element: <BackupsPage /> },
            { path: 'notification-recipients', element: <NotificationRecipientsPage /> },
            { path: 'digital-certificates', element: <DigitalCertificatesPage /> },
            { path: 'reports', element: <PayablesForecastPage /> },
            { path: 'reports/imported-invoices', element: <ImportedInvoicesPage /> },
            { path: 'reports/payments', element: <PaymentsReportPage /> },
            { path: 'reports/planned-vs-paid', element: <PlannedVsPaidPage /> },
            { path: 'payables/new', element: <PayableFormPage /> },
            { path: 'payables/:id', element: <PayableFormPage /> },
            { path: 'suppliers', element: <SuppliersPage /> },
            ...Object.entries(resources)
              .filter(([path]) => path !== 'suppliers')
              .map(([path, config]) => ({ path, element: <MasterDataPage config={config} /> })),
            ...plannedFeatures.filter((feature) => !['recurrences', 'users', 'reports'].includes(feature.path)).map((feature) => ({
              path: feature.path,
              element: <PlannedFeaturePage feature={feature} />,
            })),
            { path: '*', element: <NotFoundPage /> },
          ],
        },
      ],
    },
  ],
  { basename: environment.VITE_BASE_PATH.replace(/\/$/, '') || '/' },
);
