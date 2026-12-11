import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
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
  Server,
  Settings,
  Terminal,
  X,
} from 'lucide-react';
import { apiRequest, formatBytes, formatUptime } from './api';
import { AuthScreen } from './components/AuthScreen';
import { BandwidthView, TransferHistoryView } from './components/BandwidthAndHistoryView';
import { FileManagerView } from './components/FileManagerView';
import { NetworkAnalyzerView } from './components/NetworkAnalyzerView';
import { NetworkMonitorView } from './components/NetworkMonitorView';
import { ProtocolDetailView } from './components/ProtocolDetailView';
import { SettingsView } from './components/SettingsView';
import { TermuxSuiteView } from './components/TermuxSuiteView';
import { ThroughputChart } from './components/ThroughputChart';
import { AuthStatus, NavSection, OverviewResponse } from './types';

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: React.ReactNode }> = [
  { id: 'overview', label: 'Overview', icon: <LayoutDashboard className="w-4 h-4" /> },
  { id: 'files', label: 'File Manager', icon: <FolderOpen className="w-4 h-4" /> },
  { id: 'ftp', label: 'FTP Server', icon: <HardDrive className="w-4 h-4" /> },
  { id: 'sftp', label: 'SFTP Server', icon: <Lock className="w-4 h-4" /> },
  { id: 'http', label: 'HTTP Server', icon: <Server className="w-4 h-4" /> },
  { id: 'webdav', label: 'WebDAV Server', icon: <Network className="w-4 h-4" /> },
  { id: 'tunnel', label: 'Public Access', icon: <Globe className="w-4 h-4" /> },
  { id: 'network', label: 'Network Monitor', icon: <Radar className="w-4 h-4" /> },
  { id: 'analyzer', label: 'Network Analyzer', icon: <Activity className="w-4 h-4" /> },
  { id: 'bandwidth', label: 'Bandwidth Monitor', icon: <Activity className="w-4 h-4" /> },
  { id: 'history', label: 'Transfer History', icon: <History className="w-4 h-4" /> },
  { id: 'termux', label: 'Termux Suite & CLI', icon: <Terminal className="w-4 h-4" /> },
  { id: 'settings', label: 'Settings', icon: <Settings className="w-4 h-4" /> },
];

export default function App() {
  const [token, setToken] = useState<string | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [section, setSection] = useState<NavSection>('overview');
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [busyAction, setBusyAction] = useState(false);

  const checkAuth = useCallback(async () => {
    try {
      const status = await apiRequest<AuthStatus>('/api/auth/status', token);
      setAuthStatus(status);
    } catch {
      setAuthStatus({ needsSetup: false, authenticated: false, username: null, envOverride: false });
    }
  }, [token]);

  useEffect(() => {
    checkAuth();
  }, [checkAuth]);

  const fetchOverview = useCallback(async () => {
    if (!token) return;
    try {
      const data = await apiRequest<OverviewResponse>('/api/overview', token);
      setOverview(data);
    } catch {
      setToken(null);
      setAuthStatus((prev) => (prev ? { ...prev, authenticated: false } : prev));
    }
  }, [token]);

  useEffect(() => {
    if (!token) return;
    fetchOverview();
    const timer = setInterval(fetchOverview, 4000);
    return () => clearInterval(timer);
  }, [token, fetchOverview]);

  const handleBulkAction = async (action: 'start' | 'stop') => {
    if (!token) return;
    setBusyAction(true);
    try {
      await apiRequest(`/api/servers/all/${action}`, token, { method: 'POST' });
      await fetchOverview();
    } finally {
      setBusyAction(false);
    }
  };

  const handleToggleServer = async (name: string, running: boolean) => {
    if (!token) return;
    setBusyAction(true);
    try {
      await apiRequest(`/api/servers/${name}/${running ? 'stop' : 'start'}`, token, {
        method: 'POST',
      });
      await fetchOverview();
    } catch {
      await fetchOverview();
    } finally {
      setBusyAction(false);
    }
  };

  const handleLogout = async () => {
    if (token) {
      await apiRequest('/api/auth/logout', token, { method: 'POST' }).catch(() => {});
    }
    setToken(null);
    setOverview(null);
    checkAuth();
  };

  if (!authStatus) {
    return (
      <div className="min-h-screen bg-[#090D16] text-slate-400 flex items-center justify-center text-sm">
        Initializing NetShare Pro...
      </div>
    );
  }

  if (!token || !authStatus.authenticated) {
    return (
      <AuthScreen
        needsSetup={authStatus.needsSetup}
        onAuthenticated={(newToken, username) => {
          setToken(newToken);
          setAuthStatus({ ...authStatus, needsSetup: false, authenticated: true, username });
        }}
      />
    );
  }

  const currentNav = NAV_ITEMS.find((n) => n.id === section) || NAV_ITEMS[0];
  const anyRunning =
    overview &&
    (overview.servers.http.running ||
      overview.servers.ftp.running ||
      overview.servers.sftp.running ||
      overview.servers.webdav.running);

  return (
    <div className="min-h-screen bg-[#090D16] text-slate-100 flex">
      {/* Mobile overlay */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 bg-black/60 z-30 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed lg:static inset-y-0 left-0 z-40 w-64 bg-[#0C1220] border-r border-slate-800/80 flex flex-col transition-transform duration-200 lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-16 px-5 border-b border-slate-800/80 flex items-center justify-between">
          <div>
            <div className="font-display font-semibold text-base tracking-tight text-slate-50">
              NetShare Pro
            </div>
            <div className="text-[11px] text-slate-500">Your Personal File Server</div>
          </div>
          <button
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1.5 text-slate-400 hover:text-slate-100 cursor-pointer"
            aria-label="Close navigation"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto p-3 space-y-1">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              onClick={() => {
                setSection(item.id);
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                section === item.id
                  ? 'bg-indigo-600/20 text-indigo-300 border border-indigo-500/30'
                  : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/40 border border-transparent'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </nav>

        <div className="p-3 border-t border-slate-800/80 flex items-center justify-between text-xs text-slate-400">
          <div className="truncate px-2">
            Signed in: <span className="text-slate-200 font-medium">{authStatus.username}</span>
          </div>
          <button
            onClick={handleLogout}
            title="Sign Out"
            className="p-2 text-slate-400 hover:text-rose-400 rounded-lg cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 px-4 sm:px-6 border-b border-slate-800/80 bg-[#0B101C] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 text-slate-400 hover:text-slate-100 rounded-lg cursor-pointer"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-500 hidden sm:inline">NetShare Pro</span>
              <span className="text-slate-600 hidden sm:inline">/</span>
              <h1 className="font-display font-semibold text-slate-100 truncate">
                {currentNav.label}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => handleBulkAction(anyRunning ? 'stop' : 'start')}
              disabled={busyAction}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                anyRunning
                  ? 'bg-slate-800 hover:bg-slate-700 text-slate-100'
                  : 'bg-indigo-600 hover:bg-indigo-500 text-white'
              }`}
            >
              <Power className="w-3.5 h-3.5" />
              {anyRunning ? 'Stop All Servers' : 'Start All Servers'}
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto">
          {!overview ? (
            <div className="py-12 text-center text-sm text-slate-400">Loading server state...</div>
          ) : section === 'overview' ? (
            <div className="space-y-6">
              {/* Server Status Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
                {(
                  [
                    { key: 'http', label: 'HTTP File Share', state: overview.servers.http },
                    { key: 'ftp', label: 'FTP Server', state: overview.servers.ftp },
                    { key: 'sftp', label: 'SFTP Server', state: overview.servers.sftp },
                    { key: 'webdav', label: 'WebDAV Server', state: overview.servers.webdav },
                  ] as const
                ).map(({ key, label, state }) => (
                  <div
                    key={key}
                    className="bg-[#111827] border border-slate-800/80 rounded-xl p-4 flex flex-col justify-between gap-4"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-slate-100">{label}</span>
                        <span
                          className={`text-xs font-medium ${
                            state.running ? 'text-emerald-400' : 'text-slate-500'
                          }`}
                        >
                          {state.running ? 'Running' : 'Stopped'}
                        </span>
                      </div>
                      <div className="text-xs text-slate-400 font-mono tabular-nums mt-2">
                        Port {state.port} · Uptime {formatUptime(state.uptimeSec)}
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800/60">
                      <button
                        onClick={() => setSection(key)}
                        className="text-xs text-indigo-400 hover:underline cursor-pointer"
                      >
                        Configure
                      </button>
                      <button
                        onClick={() => handleToggleServer(key, state.running)}
                        disabled={busyAction}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                          state.running
                            ? 'bg-slate-800 hover:bg-slate-700 text-slate-200'
                            : 'bg-indigo-600 hover:bg-indigo-500 text-white'
                        }`}
                      >
                        {state.running ? 'Stop' : 'Start'}
                      </button>
                    </div>
                  </div>
                ))}

                {/* Tunnel Card */}
                <div className="bg-[#111827] border border-slate-800/80 rounded-xl p-4 flex flex-col justify-between gap-4">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-100">Quick Tunnel</span>
                      <span
                        className={`text-xs font-medium ${
                          overview.servers.tunnel.running ? 'text-emerald-400' : 'text-slate-500'
                        }`}
                      >
                        {overview.servers.tunnel.running ? 'Active' : 'Off'}
                      </span>
                    </div>
                    <div className="text-xs text-slate-400 mt-2 truncate">
                      {overview.servers.tunnel.publicUrl || 'HTTP File Share only'}
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800/60">
                    <button
                      onClick={() => setSection('tunnel')}
                      className="text-xs text-indigo-400 hover:underline cursor-pointer"
                    >
                      Manage
                    </button>
                    <button
                      onClick={() =>
                        handleToggleServer('tunnel', overview.servers.tunnel.running)
                      }
                      disabled={busyAction}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                        overview.servers.tunnel.running
                          ? 'bg-slate-800 hover:bg-slate-700 text-slate-200'
                          : 'bg-indigo-600 hover:bg-indigo-500 text-white'
                      }`}
                    >
                      {overview.servers.tunnel.running ? 'Stop' : 'Start'}
                    </button>
                  </div>
                </div>
              </div>

              {/* Throughput + Network Summary */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                <div className="lg:col-span-8 bg-[#111827] border border-slate-800/80 rounded-xl p-5">
                  <div className="flex items-center justify-between mb-3">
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
                      <div className="flex justify-between">
                        <dt className="text-slate-400">Local LAN IP</dt>
                        <dd className="font-mono text-slate-100">{overview.network.localIp}</dd>
                      </div>
                      <div className="flex justify-between">
                        <dt className="text-slate-400">Gateway</dt>
                        <dd className="font-mono text-slate-100">{overview.network.gateway}</dd>
                      </div>
                      <div className="flex justify-between">
                        <dt className="text-slate-400">Total Uploaded</dt>
                        <dd className="font-mono tabular-nums text-slate-100">
                          {formatBytes(overview.bandwidth.totalUploaded)}
                        </dd>
                      </div>
                      <div className="flex justify-between">
                        <dt className="text-slate-400">Total Downloaded</dt>
                        <dd className="font-mono tabular-nums text-slate-100">
                          {formatBytes(overview.bandwidth.totalDownloaded)}
                        </dd>
                      </div>
                    </dl>
                  </div>
                  <button
                    onClick={() => setSection('termux')}
                    className="w-full py-2 px-3 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-indigo-300 rounded-lg cursor-pointer"
                  >
                    Open Termux Python Suite & CLI
                  </button>
                </div>
              </div>

              {/* Recent Server Logs */}
              <div className="bg-[#111827] border border-slate-800/80 rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-800/80 flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-100">Server Activity Log</h2>
                  <button
                    onClick={() => setSection('history')}
                    className="text-xs text-indigo-400 hover:underline cursor-pointer"
                  >
                    View Transfer History
                  </button>
                </div>
                <pre className="p-4 bg-[#090D16] text-xs font-mono text-slate-300 max-h-52 overflow-y-auto leading-relaxed">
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
              onRefresh={fetchOverview}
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
              onRefresh={fetchOverview}
            />
          )}
        </main>
      </div>
    </div>
  );
}
