import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Copy,
  FolderOpen,
  Globe,
  HardDrive,
  History,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  Network,
  Power,
  Radar,
  RefreshCw,
  Server,
  Settings,
  Terminal,
  Wifi,
  X,
} from 'lucide-react';
import {
  ApiError,
  apiRequest,
  formatBytes,
  formatUptime,
  subscribeGlobalLoading,
} from './api';
import { AuthScreen } from './components/AuthScreen';
import { BandwidthView, TransferHistoryView } from './components/BandwidthAndHistoryView';
import {
  ErrorBanner,
  SectionSkeleton,
  Spinner,
  ToastProvider,
  useToast,
} from './components/FeedbackUI';
import { FileManagerView } from './components/FileManagerView';
import { NetworkAnalyzerView } from './components/NetworkAnalyzerView';
import { NetworkMonitorView } from './components/NetworkMonitorView';
import { ProtocolDetailView } from './components/ProtocolDetailView';
import { SettingsView } from './components/SettingsView';
import { TermuxSuiteView } from './components/TermuxSuiteView';
import { ThroughputChart } from './components/ThroughputChart';
import { AuthStatus, NavSection, OverviewResponse } from './types';

interface NavGroup {
  label: string;
  items: Array<{ id: NavSection; label: string; icon: React.ReactNode }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Workspace',
    items: [
      { id: 'overview', label: 'Overview', icon: <LayoutDashboard className="w-4 h-4" /> },
      { id: 'files', label: 'File Manager', icon: <FolderOpen className="w-4 h-4" /> },
    ],
  },
  {
    label: 'Protocols & Access',
    items: [
      { id: 'http', label: 'HTTP Server', icon: <Server className="w-4 h-4" /> },
      { id: 'ftp', label: 'FTP Server', icon: <HardDrive className="w-4 h-4" /> },
      { id: 'sftp', label: 'SFTP Server', icon: <Lock className="w-4 h-4" /> },
      { id: 'webdav', label: 'WebDAV Server', icon: <Network className="w-4 h-4" /> },
      { id: 'tunnel', label: 'Public Access', icon: <Globe className="w-4 h-4" /> },
    ],
  },
  {
    label: 'Diagnostics & Telemetry',
    items: [
      { id: 'network', label: 'Network Monitor', icon: <Radar className="w-4 h-4" /> },
      { id: 'analyzer', label: 'Network Analyzer', icon: <Activity className="w-4 h-4" /> },
      { id: 'bandwidth', label: 'Bandwidth Monitor', icon: <Wifi className="w-4 h-4" /> },
      { id: 'history', label: 'Transfer History', icon: <History className="w-4 h-4" /> },
    ],
  },
  {
    label: 'System',
    items: [
      { id: 'termux', label: 'Termux Suite & CLI', icon: <Terminal className="w-4 h-4" /> },
      { id: 'settings', label: 'Settings', icon: <Settings className="w-4 h-4" /> },
    ],
  },
];

const ALL_NAV_ITEMS = NAV_GROUPS.flatMap((g) => g.items);

function DashboardShell() {
  const { notify } = useToast();
  const [token, setToken] = useState<string | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [section, setSection] = useState<NavSection>('overview');
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [activeRequestCount, setActiveRequestCount] = useState(0);
  const [signingOut, setSigningOut] = useState(false);
  const [copiedLogs, setCopiedLogs] = useState(false);

  useEffect(() => {
    return subscribeGlobalLoading(setActiveRequestCount);
  }, []);

  const checkAuth = useCallback(async () => {
    setAuthError(null);
    try {
      const status = await apiRequest<AuthStatus>('/api/auth/status', token);
      setAuthStatus(status);
    } catch (err: unknown) {
      const msg = (err as Error).message || 'Unable to verify server authentication status.';
      setAuthError(msg);
      setAuthStatus({ needsSetup: false, authenticated: false, username: null, envOverride: false });
    }
  }, [token]);

  useEffect(() => {
    checkAuth();
  }, [checkAuth]);

  const fetchOverview = useCallback(
    async (opts: { silent?: boolean; manual?: boolean } = {}) => {
      if (!token) return;
      if (opts.manual) setRefreshing(true);
      try {
        const data = await apiRequest<OverviewResponse>('/api/overview', token, {
          silentLoading: Boolean(opts.silent),
        });
        setOverview(data);
        setOverviewError(null);
        setLastSyncedAt(new Date().toLocaleTimeString([], { hour12: false }));
      } catch (err: unknown) {
        if (err instanceof ApiError && err.status === 401) {
          setToken(null);
          setAuthStatus((prev) => (prev ? { ...prev, authenticated: false } : prev));
          notify('Session expired. Please sign in again.', 'error');
          return;
        }
        const msg = (err as Error).message || 'Failed to load server telemetry.';
        setOverviewError(msg);
        if (opts.manual) {
          notify(msg, 'error');
        }
      } finally {
        if (opts.manual) setRefreshing(false);
      }
    },
    [token, notify]
  );

  useEffect(() => {
    if (!token) return;
    fetchOverview();
    const timer = setInterval(() => {
      fetchOverview({ silent: true });
    }, 4500);
    return () => clearInterval(timer);
  }, [token, fetchOverview]);

  const handleBulkAction = async (action: 'start' | 'stop') => {
    if (!token) return;
    setBusyKey(`all:${action}`);
    setOverviewError(null);
    try {
      await apiRequest(`/api/servers/all/${action}`, token, { method: 'POST' });
      await fetchOverview();
      notify(
        action === 'start' ? 'All file servers started.' : 'All file servers stopped.',
        'success'
      );
    } catch (err: unknown) {
      const msg = (err as Error).message || `Failed to ${action} servers.`;
      setOverviewError(msg);
      notify(msg, 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleServer = async (name: string, running: boolean) => {
    if (!token) return;
    const action = running ? 'stop' : 'start';
    setBusyKey(`server:${name}`);
    setOverviewError(null);
    try {
      const res = await apiRequest<{ publicUrl?: string; error?: string }>(
        `/api/servers/${name}/${action}`,
        token,
        { method: 'POST' }
      );
      await fetchOverview();
      if (res?.error) {
        setOverviewError(res.error);
        notify(res.error, 'error');
      } else if (res?.publicUrl) {
        notify(`Quick Tunnel active: ${res.publicUrl}`, 'success');
      } else {
        notify(`${name.toUpperCase()} ${action === 'start' ? 'started' : 'stopped'}.`, 'success');
      }
    } catch (err: unknown) {
      const msg = (err as Error).message || `Unable to ${action} ${name.toUpperCase()}.`;
      setOverviewError(msg);
      notify(msg, 'error');
      await fetchOverview({ silent: true });
    } finally {
      setBusyKey(null);
    }
  };

  const handleLogout = async () => {
    setSigningOut(true);
    try {
      if (token) {
        await apiRequest('/api/auth/logout', token, { method: 'POST' }).catch(() => {});
      }
      setToken(null);
      setOverview(null);
      await checkAuth();
      notify('Signed out safely.', 'info');
    } finally {
      setSigningOut(false);
    }
  };

  const handleCopyLogs = async () => {
    if (!overview) return;
    try {
      await navigator.clipboard.writeText(overview.logs.join('\n') || '');
      setCopiedLogs(true);
      notify('Server logs copied to clipboard.', 'success');
      window.setTimeout(() => setCopiedLogs(false), 1800);
    } catch {
      notify('Clipboard access unavailable.', 'error');
    }
  };

  if (!authStatus) {
    return (
      <div className="min-h-screen bg-[#090D16] text-slate-300 flex flex-col items-center justify-center gap-3 text-sm">
        <Spinner className="w-5 h-5 text-indigo-400" />
        <span>Connecting to NetShare Pro...</span>
      </div>
    );
  }

  if (!token || !authStatus.authenticated) {
    return (
      <AuthScreen
        needsSetup={authStatus.needsSetup}
        initialError={authError}
        onAuthenticated={(newToken, username) => {
          setToken(newToken);
          setAuthStatus({ ...authStatus, needsSetup: false, authenticated: true, username });
          notify(`Signed in as ${username}`, 'success');
        }}
      />
    );
  }

  const currentNav = ALL_NAV_ITEMS.find((n) => n.id === section) || ALL_NAV_ITEMS[0];
  const anyRunning =
    overview &&
    (overview.servers.http.running ||
      overview.servers.ftp.running ||
      overview.servers.sftp.running ||
      overview.servers.webdav.running);

  const runningCount = overview
    ? [
        overview.servers.http.running,
        overview.servers.ftp.running,
        overview.servers.sftp.running,
        overview.servers.webdav.running,
        overview.servers.tunnel.running,
      ].filter(Boolean).length
    : 0;

  return (
    <div className="min-h-screen bg-[#090D16] text-slate-100 flex">
      {/* Mobile overlay */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 bg-black/65 backdrop-blur-[1px] z-30 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed lg:sticky lg:top-0 lg:h-screen inset-y-0 left-0 z-40 w-64 bg-[#0B101B] border-r border-slate-800/80 flex flex-col transition-transform duration-200 lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-16 px-5 border-b border-slate-800/80 flex items-center justify-between shrink-0">
          <div className="min-w-0">
            <div className="font-display font-semibold text-base tracking-tight text-slate-50 truncate">
              NetShare Pro
            </div>
            <div className="text-[11px] text-slate-500 truncate">Control Console · v1.0</div>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1.5 text-slate-400 hover:text-slate-100 rounded-lg cursor-pointer"
            aria-label="Close navigation"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
          {NAV_GROUPS.map((group) => (
            <div key={group.label} className="space-y-1">
              <div className="px-3 pb-1 text-[11px] font-medium text-slate-500 tracking-wide">
                {group.label}
              </div>
              {group.items.map((item) => {
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSection(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-indigo-500/15 text-indigo-300 border border-indigo-500/30'
                        : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/45 border border-transparent'
                    }`}
                  >
                    <span className={active ? 'text-indigo-400' : 'text-slate-500'}>{item.icon}</span>
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="p-3 border-t border-slate-800/80 flex items-center justify-between text-xs text-slate-400 shrink-0">
          <div className="truncate px-2">
            <span className="text-slate-500">Account:</span>{' '}
            <span className="text-slate-200 font-medium">{authStatus.username}</span>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            disabled={signingOut}
            title="Sign Out"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-slate-400 hover:text-rose-300 hover:bg-rose-950/30 rounded-lg cursor-pointer disabled:opacity-50"
          >
            {signingOut ? <Spinner className="w-3.5 h-3.5" /> : <LogOut className="w-3.5 h-3.5" />}
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 h-16 px-4 sm:px-6 border-b border-slate-800/80 bg-[#0B101B]/95 backdrop-blur-md flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 text-slate-400 hover:text-slate-100 rounded-lg cursor-pointer"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-500 hidden sm:inline whitespace-nowrap">NetShare Pro</span>
              <span className="text-slate-700 hidden sm:inline">/</span>
              <h1 className="font-display font-semibold text-slate-100 truncate">
                {currentNav.label}
              </h1>
              {activeRequestCount > 0 ? (
                <span className="inline-flex items-center gap-1.5 text-xs text-indigo-300 ml-2 whitespace-nowrap">
                  <Spinner className="w-3 h-3" /> Loading
                </span>
              ) : (
                lastSyncedAt && (
                  <span className="hidden md:inline text-xs text-slate-500 font-mono tabular-nums ml-2 whitespace-nowrap">
                    Synced {lastSyncedAt}
                  </span>
                )
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => fetchOverview({ manual: true })}
              disabled={refreshing || busyKey !== null}
              aria-label="Refresh telemetry"
              className="inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-2 min-h-[38px] text-xs font-medium bg-slate-800/90 hover:bg-slate-700 text-slate-200 border border-slate-700/70 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{refreshing ? 'Syncing...' : 'Refresh'}</span>
            </button>
            <button
              type="button"
              onClick={() => handleBulkAction(anyRunning ? 'stop' : 'start')}
              disabled={busyKey !== null}
              className={`inline-flex items-center justify-center gap-1.5 px-3 sm:px-3.5 py-2 min-h-[38px] text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 ${
                anyRunning
                  ? 'bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700/70'
                  : 'bg-indigo-600 hover:bg-indigo-500 text-white'
              }`}
            >
              {busyKey?.startsWith('all:') ? (
                <Spinner className="w-3.5 h-3.5" />
              ) : (
                <Power className="w-3.5 h-3.5" />
              )}
              <span className="sm:hidden">
                {busyKey === 'all:start'
                  ? 'Starting...'
                  : busyKey === 'all:stop'
                  ? 'Stopping...'
                  : anyRunning
                  ? 'Stop All'
                  : 'Start All'}
              </span>
              <span className="hidden sm:inline">
                {busyKey === 'all:start'
                  ? 'Starting All...'
                  : busyKey === 'all:stop'
                  ? 'Stopping All...'
                  : anyRunning
                  ? 'Stop All Servers'
                  : 'Start All Servers'}
              </span>
            </button>
          </div>
        </header>

        {/* Global top progress bar */}
        <div className="h-[2px] w-full bg-transparent overflow-hidden relative">
          {(activeRequestCount > 0 || busyKey !== null) && (
            <div className="absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-indigo-500 via-sky-400 to-indigo-500 animate-top-progress" />
          )}
        </div>

        <main className="flex-1 p-3.5 sm:p-6 lg:p-8 max-w-[1680px] w-full mx-auto space-y-5">
          {overviewError && (
            <ErrorBanner
              message={overviewError}
              onRetry={() => fetchOverview({ manual: true })}
              onDismiss={() => setOverviewError(null)}
            />
          )}

          {!overview ? (
            overviewError ? null : <SectionSkeleton rows={5} />
          ) : section === 'overview' ? (
            <div className="space-y-6">
              {/* Top 4-column Summary Metrics */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-[#111827] border border-slate-800/80 rounded-xl p-4">
                  <div className="text-xs text-slate-400">Active Services</div>
                  <div className="mt-1.5 flex items-baseline justify-between">
                    <span className="text-2xl font-display font-semibold text-slate-50 tabular-nums">
                      {runningCount} / 5
                    </span>
                    <span
                      className={`text-xs font-medium ${
                        runningCount > 0 ? 'text-emerald-400' : 'text-slate-500'
                      }`}
                    >
                      {runningCount > 0 ? 'Online' : 'Standby'}
                    </span>
                  </div>
                </div>

                <div className="bg-[#111827] border border-slate-800/80 rounded-xl p-4">
                  <div className="flex items-center justify-between text-xs text-slate-400">
                    <span>Live Upload</span>
                    <ArrowUpRight className="w-3.5 h-3.5 text-indigo-400" />
                  </div>
                  <div className="mt-1.5 text-2xl font-display font-semibold font-mono tabular-nums text-slate-50">
                    {formatBytes(overview.bandwidth.uploadBps)}/s
                  </div>
                </div>

                <div className="bg-[#111827] border border-slate-800/80 rounded-xl p-4">
                  <div className="flex items-center justify-between text-xs text-slate-400">
                    <span>Live Download</span>
                    <ArrowDownLeft className="w-3.5 h-3.5 text-sky-400" />
                  </div>
                  <div className="mt-1.5 text-2xl font-display font-semibold font-mono tabular-nums text-slate-50">
                    {formatBytes(overview.bandwidth.downloadBps)}/s
                  </div>
                </div>

                <div className="bg-[#111827] border border-slate-800/80 rounded-xl p-4">
                  <div className="text-xs text-slate-400">Primary LAN / Hotspot IP</div>
                  <div className="mt-1.5 text-lg font-mono font-semibold tabular-nums text-indigo-300 truncate">
                    {overview.network.localIp}
                  </div>
                </div>
              </div>

              {/* Protocol Control Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
                {(
                  [
                    { key: 'http', label: 'HTTP File Share', state: overview.servers.http },
                    { key: 'ftp', label: 'FTP Server', state: overview.servers.ftp },
                    { key: 'sftp', label: 'SFTP Server', state: overview.servers.sftp },
                    { key: 'webdav', label: 'WebDAV Server', state: overview.servers.webdav },
                  ] as const
                ).map(({ key, label, state }) => {
                  const isBusy = busyKey === `server:${key}` || busyKey?.startsWith('all:');
                  return (
                    <div
                      key={key}
                      className="bg-[#111827] border border-slate-800/80 hover:border-slate-700/80 rounded-xl p-4 flex flex-col justify-between gap-4 transition-colors"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-slate-100 truncate">{label}</span>
                          <span
                            className={`text-xs font-medium shrink-0 ${
                              state.running ? 'text-emerald-400' : 'text-slate-500'
                            }`}
                          >
                            {state.running ? 'Running' : 'Stopped'}
                          </span>
                        </div>
                        <div className="text-xs text-slate-400 font-mono tabular-nums mt-2">
                          Port {state.port} · {formatUptime(state.uptimeSec)}
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-800/70">
                        <button
                          type="button"
                          onClick={() => setSection(key)}
                          className="text-xs text-indigo-400 hover:text-indigo-300 font-medium cursor-pointer"
                        >
                          Configure
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleServer(key, state.running)}
                          disabled={isBusy}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer transition-colors disabled:opacity-60 whitespace-nowrap ${
                            state.running
                              ? 'bg-slate-800 hover:bg-slate-700 text-slate-200'
                              : 'bg-indigo-600 hover:bg-indigo-500 text-white'
                          }`}
                        >
                          {isBusy && <Spinner className="w-3 h-3" />}
                          {isBusy
                            ? state.running
                              ? 'Stopping...'
                              : 'Starting...'
                            : state.running
                            ? 'Stop'
                            : 'Start'}
                        </button>
                      </div>
                    </div>
                  );
                })}

                {/* Quick Tunnel Card */}
                {(() => {
                  const tunnelBusy = busyKey === 'server:tunnel';
                  const tunnel = overview.servers.tunnel;
                  return (
                    <div className="bg-[#111827] border border-slate-800/80 hover:border-slate-700/80 rounded-xl p-4 flex flex-col justify-between gap-4 transition-colors">
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-slate-100">Quick Tunnel</span>
                          <span
                            className={`text-xs font-medium shrink-0 ${
                              tunnel.running ? 'text-emerald-400' : 'text-slate-500'
                            }`}
                          >
                            {tunnel.running ? 'Active' : 'Off'}
                          </span>
                        </div>
                        <div className="text-xs text-slate-400 mt-2 truncate font-mono">
                          {tunnel.publicUrl || 'HTTPS Visitor Portal'}
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-800/70">
                        <button
                          type="button"
                          onClick={() => setSection('tunnel')}
                          className="text-xs text-indigo-400 hover:text-indigo-300 font-medium cursor-pointer"
                        >
                          Manage
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleServer('tunnel', tunnel.running)}
                          disabled={tunnelBusy}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer transition-colors disabled:opacity-60 whitespace-nowrap ${
                            tunnel.running
                              ? 'bg-slate-800 hover:bg-slate-700 text-slate-200'
                              : 'bg-indigo-600 hover:bg-indigo-500 text-white'
                          }`}
                        >
                          {tunnelBusy && <Spinner className="w-3 h-3" />}
                          {tunnelBusy
                            ? tunnel.running
                              ? 'Stopping...'
                              : 'Starting...'
                            : tunnel.running
                            ? 'Stop'
                            : 'Start'}
                        </button>
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* Throughput + Network Summary */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                <div className="lg:col-span-8 bg-[#111827] border border-slate-800/80 rounded-xl p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <h2 className="text-sm font-semibold text-slate-100">Live Transfer Bandwidth</h2>
                    <div className="text-xs font-mono tabular-nums text-slate-400">
                      Up {formatBytes(overview.bandwidth.uploadBps)}/s · Down{' '}
                      {formatBytes(overview.bandwidth.downloadBps)}/s
                    </div>
                  </div>
                  <ThroughputChart series={overview.bandwidth.series} />
                </div>

                <div className="lg:col-span-4 bg-[#111827] border border-slate-800/80 rounded-xl p-5 flex flex-col justify-between space-y-4">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-100 mb-3">Host Network</h2>
                    <dl className="space-y-2.5 text-xs">
                      <div className="flex justify-between gap-2">
                        <dt className="text-slate-400">Local LAN IP</dt>
                        <dd className="font-mono tabular-nums text-slate-100">
                          {overview.network.localIp}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-slate-400">Gateway</dt>
                        <dd className="font-mono tabular-nums text-slate-100">
                          {overview.network.gateway}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-slate-400">Total Uploaded</dt>
                        <dd className="font-mono tabular-nums text-slate-100">
                          {formatBytes(overview.bandwidth.totalUploaded)}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-slate-400">Total Downloaded</dt>
                        <dd className="font-mono tabular-nums text-slate-100">
                          {formatBytes(overview.bandwidth.totalDownloaded)}
                        </dd>
                      </div>
                    </dl>
                  </div>
                  <div className="grid grid-cols-2 gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setSection('files')}
                      className="py-2 px-3 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      Open Files
                    </button>
                    <button
                      type="button"
                      onClick={() => setSection('termux')}
                      className="py-2 px-3 text-xs font-medium bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-300 border border-indigo-500/25 rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      Termux CLI
                    </button>
                  </div>
                </div>
              </div>

              {/* Recent Server Logs */}
              <div className="bg-[#111827] border border-slate-800/80 rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-800/80 flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-slate-100">Server Activity Log</h2>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={handleCopyLogs}
                      className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
                    >
                      {copiedLogs ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedLogs ? 'Copied' : 'Copy'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSection('history')}
                      className="text-xs text-indigo-400 hover:text-indigo-300 font-medium cursor-pointer"
                    >
                      Transfer History
                    </button>
                  </div>
                </div>
                <pre className="p-4 bg-[#090D16] text-xs font-mono text-slate-300 max-h-56 overflow-y-auto leading-relaxed">
                  {overview.logs.join('\n') || 'No server events recorded yet.'}
                </pre>
              </div>
            </div>
          ) : section === 'files' ? (
            <FileManagerView
              token={token}
              allowUploads={overview.config.allowUploads}
              maxUploadMb={overview.config.maxUploadMb}
            />
          ) : section === 'ftp' ||
            section === 'sftp' ||
            section === 'http' ||
            section === 'webdav' ||
            section === 'tunnel' ? (
            <ProtocolDetailView
              protocol={section}
              token={token}
              server={section === 'tunnel' ? undefined : overview.servers[section]}
              tunnel={section === 'tunnel' ? overview.servers.tunnel : undefined}
              localIp={overview.network.localIp}
              requireAuth={
                section === 'http'
                  ? overview.config.servers.http.requireAuth
                  : section === 'webdav'
                  ? overview.config.servers.webdav.requireAuth
                  : true
              }
              onRefresh={() => fetchOverview({ manual: true })}
            />
          ) : section === 'network' ? (
            <NetworkMonitorView snapshot={overview.network} />
          ) : section === 'analyzer' ? (
            <NetworkAnalyzerView token={token} />
          ) : section === 'bandwidth' ? (
            <BandwidthView bandwidth={overview.bandwidth} />
          ) : section === 'history' ? (
            <TransferHistoryView transfers={overview.transfers} />
          ) : section === 'termux' ? (
            <TermuxSuiteView token={token} />
          ) : (
            <SettingsView
              token={token}
              config={overview.config}
              envOverride={authStatus.envOverride}
              onRefresh={() => fetchOverview({ manual: true })}
            />
          )}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <DashboardShell />
    </ToastProvider>
  );
}
