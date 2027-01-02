import { AppProvider, useApp } from './context/AppContext.tsx';
import { Layout } from './components/Layout.tsx';
import { ToastViewport } from './components/ToastViewport.tsx';
import { Skeleton } from './components/ui.tsx';
import { LoginScreen } from './screens/LoginScreen.tsx';
import { OverviewScreen } from './screens/OverviewScreen.tsx';
import { StatsScreen } from './screens/StatsScreen.tsx';
import { DevicesScreen } from './screens/DevicesScreen.tsx';
import { DeviceDetailScreen } from './screens/DeviceDetailScreen.tsx';
import { DeviceGroupsScreen } from './screens/DeviceGroupsScreen.tsx';
import { EnrollmentCodesScreen } from './screens/EnrollmentCodesScreen.tsx';
import { AccountsScreen } from './screens/AccountsScreen.tsx';
import { AccountDetailScreen } from './screens/AccountDetailScreen.tsx';
import { PagesScreen } from './screens/PagesScreen.tsx';
import { PageDetailScreen } from './screens/PageDetailScreen.tsx';
import { SyncStatusScreen } from './screens/SyncStatusScreen.tsx';
import { SyncHistoryScreen } from './screens/SyncHistoryScreen.tsx';
import { IntegrationsScreen } from './screens/IntegrationsScreen.tsx';
import { AlertsScreen } from './screens/AlertsScreen.tsx';
import { ActivityScreen } from './screens/ActivityScreen.tsx';
import { SystemScreen } from './screens/SystemScreen.tsx';
import { BackupsScreen } from './screens/BackupsScreen.tsx';
import { ApiDocsScreen } from './screens/ApiDocsScreen.tsx';
import { AiBoardScreen } from './screens/AiBoardScreen.tsx';
import { UsersScreen } from './screens/UsersScreen.tsx';
import { PermissionsScreen } from './screens/PermissionsScreen.tsx';
import { JobsScreen } from './screens/JobsScreen.tsx';
import { PageSyncHistoryScreen } from './screens/PageSyncHistoryScreen.tsx';
import { SettingsScreen } from './screens/SettingsScreen.tsx';
import { ServersScreen } from './screens/ServersScreen.tsx';

function AppRouter() {
  const {
    authReady,
    session,
    devicesEnabled,
    route,
    toasts,
    dismissToast,
    t,
  } = useApp();

  if (!authReady) {
    return (
      <div
        className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] p-6"
        role="status"
        aria-busy="true"
      >
        <div className="w-full max-w-xs space-y-3">
          <Skeleton className="h-5 w-32 mx-auto" />
          <Skeleton className="h-9 w-full" />
        </div>
      </div>
    );
  }

  let view;
  if (!session || route.path === '/login') {
    view = <LoginScreen />;
  } else {
    let screen;
    if (route.path === '/overview') {
      screen = <OverviewScreen />;
    } else if (route.path === '/stats') {
      screen = <StatsScreen />;
    } else if (route.path === '/activity') {
      screen = <ActivityScreen key="operations" category="operations" />;
    } else if (route.path === '/audit') {
      screen = <ActivityScreen key="audit" category="audit" />;
    } else if (route.path === '/devices') {
      screen = devicesEnabled ? <DevicesScreen /> : <OverviewScreen />;
    } else if (route.segments[0] === 'devices' && route.segments[1]) {
      screen = devicesEnabled ? (
        <DeviceDetailScreen
          key={route.segments[1]}
          deviceId={decodeURIComponent(route.segments[1])}
        />
      ) : (
        <OverviewScreen />
      );
    } else if (route.path === '/device-groups') {
      screen = devicesEnabled ? <DeviceGroupsScreen /> : <OverviewScreen />;
    } else if (route.path === '/enrollment-codes') {
      screen = devicesEnabled ? <EnrollmentCodesScreen /> : <OverviewScreen />;
    } else if (route.path === '/accounts') {
      screen = <AccountsScreen />;
    } else if (route.segments[0] === 'accounts' && route.segments[1]) {
      screen = (
        <AccountDetailScreen
          key={route.segments[1]}
          accountId={decodeURIComponent(route.segments[1])}
        />
      );
    } else if (route.path === '/pages') {
      screen = <PagesScreen />;
    } else if (route.segments[0] === 'pages' && route.segments[1]) {
      screen = (
        <PageDetailScreen
          key={route.segments[1]}
          pageId={decodeURIComponent(route.segments[1])}
        />
      );
    } else if (route.path === '/sync') {
      screen = <SyncStatusScreen />;
    } else if (route.path === '/sync-history') {
      screen = <SyncHistoryScreen />;
    } else if (route.path === '/jobs') {
      screen = <JobsScreen />;
    } else if (route.path === '/page-sync-history') {
      screen = <PageSyncHistoryScreen />;
    } else if (route.path === '/integrations') {
      screen = <IntegrationsScreen />;
    } else if (route.path === '/alerts') {
      screen = <AlertsScreen />;
    } else if (route.path === '/system') {
      screen = <SystemScreen />;
    } else if (route.path === '/backups') {
      screen = <BackupsScreen />;
    } else if (route.path === '/permissions') {
      screen = <PermissionsScreen />;
    } else if (route.path.includes('api')) {
      screen = <ApiDocsScreen />;
    } else if (route.path === '/ai') {
      screen = <AiBoardScreen />;
    } else if (route.path === '/users') {
      screen = <UsersScreen />;
    } else if (route.path === '/servers') {
      screen = <ServersScreen />;
    } else if (route.path === '/settings') {
      screen = <SettingsScreen />;
    } else {
      screen = <OverviewScreen />;
    }
    view = <Layout>{screen}</Layout>;
  }

  return (
    <>
      {view}
      <ToastViewport
        toasts={toasts}
        closeLabel={t('common.close')}
        onDismiss={dismissToast}
      />
    </>
  );
}

export function App() {
  return (
    <AppProvider>
      <AppRouter />
    </AppProvider>
  );
}
