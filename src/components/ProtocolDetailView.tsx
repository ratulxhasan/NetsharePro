import React, { useEffect, useState } from 'react';
import { CheckCircle2, Copy, ExternalLink, QrCode, ShieldAlert } from 'lucide-react';
import { apiRequest, formatUptime } from '../api';
import { ServerState, TunnelState } from '../types';
import { ErrorBanner, Spinner, SuccessBanner, useToast } from './FeedbackUI';

interface ProtocolDetailViewProps {
  protocol: 'ftp' | 'sftp' | 'http' | 'webdav' | 'tunnel';
  token: string;
  server?: ServerState;
  tunnel?: TunnelState;
  localIp: string;
  requireAuth?: boolean;
  onRefresh: () => void;
}

export function ProtocolDetailView({
  protocol,
  token,
  server,
  tunnel,
  localIp,
  requireAuth = true,
  onRefresh,
}: ProtocolDetailViewProps) {
  const { notify } = useToast();
  const [portInput, setPortInput] = useState(String(server?.port || 8080));
  const [authRequired, setAuthRequired] = useState(requireAuth);
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const [qrLoading, setQrLoading] = useState(false);
  const [qrError, setQrError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<'start' | 'stop' | 'restart' | 'config' | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedText, setCopiedText] = useState(false);

  useEffect(() => {
    if (server?.port) setPortInput(String(server.port));
  }, [server?.port]);

  useEffect(() => {
    setMessage(null);
    setError(null);
  }, [protocol]);

  useEffect(() => {
    const shareTarget =
      protocol === 'http'
        ? `${window.location.origin}/share`
        : protocol === 'tunnel' && tunnel?.publicUrl
        ? `${tunnel.publicUrl}/share`
        : null;

    if (!shareTarget) {
      setQrUrl(null);
      setQrError(null);
      return;
    }
    setQrLoading(true);
    setQrError(null);
    apiRequest<{ dataUrl: string }>(`/api/qr?url=${encodeURIComponent(shareTarget)}`, token, {
      silentLoading: true,
    })
      .then((res) => setQrUrl(res.dataUrl))
      .catch((err: unknown) => {
        setQrUrl(null);
        setQrError((err as Error).message || 'Could not generate QR code.');
      })
      .finally(() => setQrLoading(false));
  }, [protocol, tunnel?.publicUrl, token]);

  const handleAction = async (action: 'start' | 'stop' | 'restart') => {
    setBusyAction(action);
    setError(null);
    setMessage(null);
    try {
      const data = await apiRequest<{ error?: string; publicUrl?: string }>(
        `/api/servers/${protocol}/${action}`,
        token,
        { method: 'POST', timeoutMs: protocol === 'tunnel' ? 45000 : 15000 }
      );
      if (data.error) {
        setError(data.error);
        notify(data.error, 'error');
      } else {
        const okMsg = data.publicUrl
          ? `Tunnel active: ${data.publicUrl}`
          : `${protocol.toUpperCase()} ${action} completed.`;
        setMessage(okMsg);
        notify(okMsg, 'success');
      }
      onRefresh();
    } catch (err: unknown) {
      const msg = (err as Error).message || `Failed to ${action} ${protocol}.`;
      setError(msg);
      notify(msg, 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('config');
    setError(null);
    setMessage(null);
    try {
      await apiRequest(`/api/servers/${protocol}/config`, token, {
        method: 'PATCH',
        body: JSON.stringify({ port: Number(portInput), requireAuth: authRequired }),
      });
      const okMsg = 'Configuration saved.';
      setMessage(okMsg);
      notify(okMsg, 'success');
      onRefresh();
    } catch (err: unknown) {
      const msg = (err as Error).message || 'Failed to save configuration.';
      setError(msg);
      notify(msg, 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedText(true);
      notify('Endpoint copied to clipboard.', 'success');
      window.setTimeout(() => setCopiedText(false), 1800);
    } catch {
      notify('Unable to access clipboard.', 'error');
    }
  };

  if (protocol === 'tunnel' && tunnel) {
    return (
      <div className="space-y-5">
        <div className="bg-[#111827] border border-slate-800/80 rounded-xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-slate-100">
              Cloudflare Quick Tunnel (Public HTTPS Access)
            </h3>
            <p className="text-xs text-slate-400 mt-1">
              Exposes local HTTP File Sharing via a temporary trycloudflare.com HTTPS URL. No custom domain or VPS required.
            </p>
            <div className="text-xs text-slate-300 mt-3 flex flex-wrap items-center gap-3">
              <span>Status: {tunnel.running ? 'Active' : 'Stopped (Default Off)'}</span>
              <span aria-hidden="true">·</span>
              <span>cloudflared binary: {tunnel.installed ? 'Detected' : 'Not installed in container'}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">Uptime: {formatUptime(tunnel.uptimeSec)}</span>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {tunnel.running ? (
              <button
                type="button"
                onClick={() => handleAction('stop')}
                disabled={busyAction !== null}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-white rounded-lg cursor-pointer whitespace-nowrap"
              >
                {busyAction === 'stop' && <Spinner className="w-3.5 h-3.5" />}
                {busyAction === 'stop' ? 'Stopping Tunnel...' : 'Stop Tunnel'}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handleAction('start')}
                disabled={busyAction !== null}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white rounded-lg cursor-pointer whitespace-nowrap"
              >
                {busyAction === 'start' && <Spinner className="w-3.5 h-3.5" />}
                {busyAction === 'start' ? 'Starting Tunnel...' : 'Start Quick Tunnel'}
              </button>
            )}
          </div>
        </div>

        {(error || tunnel.lastError) && (
          <ErrorBanner
            message={error || tunnel.lastError || ''}
            onDismiss={() => setError(null)}
          />
        )}
        {message && <SuccessBanner message={message} onDismiss={() => setMessage(null)} />}

        <div className="bg-[#111827] border border-slate-800/80 rounded-xl p-5 flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-indigo-400 shrink-0 mt-0.5" />
          <div className="text-xs text-slate-300 space-y-1 leading-relaxed">
            <div className="font-semibold text-slate-100">Strict Public Exposure Boundary</div>
            <p>
              Origin binds strictly to <span className="font-mono">127.0.0.1</span>. FTP, SFTP, WebDAV, and the Admin Dashboard are never exposed to the public tunnel — only authenticated HTTPS file sharing is reachable remotely.
            </p>
          </div>
        </div>

        {tunnel.publicUrl && (
          <div className="bg-[#111827] border border-slate-800/80 rounded-xl p-6 flex flex-col sm:flex-row items-center justify-between gap-6">
            <div className="space-y-2.5 min-w-0">
              <div className="text-xs text-slate-400">Temporary HTTPS Public URL (Visitor Portal)</div>
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={`${tunnel.publicUrl}/share`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-sm font-mono text-indigo-400 hover:underline inline-flex items-center gap-1.5 break-all"
                >
                  {tunnel.publicUrl}/share <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                </a>
                <button
                  type="button"
                  onClick={() => handleCopy(`${tunnel.publicUrl}/share`)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-md cursor-pointer"
                >
                  {copiedText ? (
                    <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  {copiedText ? 'Copied' : 'Copy'}
                </button>
              </div>
              {tunnel.accessToken && (
                <div className="text-xs text-slate-400">
                  Access Token: <span className="font-mono text-slate-200">{tunnel.accessToken}</span>
                </div>
              )}
            </div>
            {qrLoading ? (
              <div className="w-32 h-32 rounded-lg bg-slate-800/60 flex items-center justify-center shrink-0">
                <Spinner className="w-5 h-5 text-indigo-400" />
              </div>
            ) : qrUrl ? (
              <div className="bg-white p-2 rounded-lg shrink-0">
                <img src={qrUrl} alt="Public Tunnel QR Code" className="w-32 h-32" />
              </div>
            ) : (
              qrError && <div className="text-xs text-rose-400">{qrError}</div>
            )}
          </div>
        )}
      </div>
    );
  }

  const running = Boolean(server?.running);
  const titleMap: Record<'ftp' | 'sftp' | 'http' | 'webdav' | 'tunnel', string> = {
    ftp: 'FTP File Transfer Server (LAN Only)',
    sftp: 'SFTP Encrypted SSH Server',
    http: 'HTTP Browser File Sharing Server',
    webdav: 'WebDAV Remote Folder Server',
    tunnel: 'Cloudflare Quick Tunnel',
  };

  return (
    <div className="space-y-5">
      <div className="bg-[#111827] border border-slate-800/80 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h3 className="text-base font-semibold text-slate-100">{titleMap[protocol]}</h3>
          <div className="text-xs text-slate-400 mt-1.5 flex flex-wrap items-center gap-3">
            <span className={running ? 'text-emerald-400 font-medium' : 'text-slate-400'}>
              State: {running ? 'Running' : 'Stopped'}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">Port: {server?.port}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">Uptime: {formatUptime(server?.uptimeSec || 0)}</span>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {running ? (
            <>
              <button
                type="button"
                onClick={() => handleAction('restart')}
                disabled={busyAction !== null}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 disabled:opacity-60 text-slate-100 rounded-lg cursor-pointer whitespace-nowrap"
              >
                {busyAction === 'restart' && <Spinner className="w-3.5 h-3.5" />}
                {busyAction === 'restart' ? 'Restarting...' : 'Restart'}
              </button>
              <button
                type="button"
                onClick={() => handleAction('stop')}
                disabled={busyAction !== null}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-white rounded-lg cursor-pointer whitespace-nowrap"
              >
                {busyAction === 'stop' && <Spinner className="w-3.5 h-3.5" />}
                {busyAction === 'stop' ? 'Stopping...' : 'Stop Server'}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => handleAction('start')}
              disabled={busyAction !== null}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white rounded-lg cursor-pointer whitespace-nowrap"
            >
              {busyAction === 'start' && <Spinner className="w-3.5 h-3.5" />}
              {busyAction === 'start' ? 'Starting...' : 'Start Server'}
            </button>
          )}
        </div>
      </div>

      {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}
      {message && <SuccessBanner message={message} onDismiss={() => setMessage(null)} />}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <form
          onSubmit={handleSaveConfig}
          className="bg-[#111827] border border-slate-800/80 rounded-xl p-5 space-y-4"
        >
          <h4 className="text-sm font-semibold text-slate-100">Configuration</h4>
          <div>
            <label className="block text-xs text-slate-400 mb-1.5">
              Listening Port (1024–65535 non-root)
            </label>
            <input
              type="number"
              min={1024}
              max={65535}
              disabled={busyAction !== null}
              value={portInput}
              onChange={(e) => setPortInput(e.target.value)}
              className="w-full px-3.5 py-2 text-sm bg-[#090D16] border border-slate-700 rounded-lg text-slate-100 font-mono tabular-nums disabled:opacity-60"
            />
          </div>

          {(protocol === 'http' || protocol === 'webdav') && (
            <label className="flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                disabled={busyAction !== null}
                checked={authRequired}
                onChange={(e) => setAuthRequired(e.target.checked)}
                className="rounded border-slate-700 bg-[#090D16] text-indigo-600"
              />
              Require Username & Password Authentication
            </label>
          )}

          <button
            type="submit"
            disabled={busyAction !== null}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white rounded-lg cursor-pointer whitespace-nowrap"
          >
            {busyAction === 'config' && <Spinner className="w-3.5 h-3.5" />}
            {busyAction === 'config' ? 'Saving...' : 'Save Port & Settings'}
          </button>
        </form>

        <div className="bg-[#111827] border border-slate-800/80 rounded-xl p-5 space-y-3">
          <h4 className="text-sm font-semibold text-slate-100">Connection & Client Access</h4>
          {protocol === 'http' && (
            <div className="space-y-4">
              <p className="text-xs text-slate-400">
                Open the mobile-responsive browser file portal or scan the QR code from another device on the same Wi-Fi network.
              </p>
              <div className="flex flex-wrap items-center gap-4">
                <a
                  href="/share"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-indigo-300 rounded-lg whitespace-nowrap"
                >
                  <ExternalLink className="w-3.5 h-3.5" /> Open /share Portal
                </a>
                {qrLoading ? (
                  <div className="w-24 h-24 rounded-lg bg-slate-800/60 flex items-center justify-center">
                    <Spinner className="w-4 h-4 text-indigo-400" />
                  </div>
                ) : qrUrl ? (
                  <div className="bg-white p-1.5 rounded-lg inline-flex items-center gap-1">
                    <img src={qrUrl} alt="HTTP Share QR Code" className="w-24 h-24" />
                  </div>
                ) : (
                  qrError && <span className="text-xs text-rose-400">{qrError}</span>
                )}
              </div>
            </div>
          )}
          {protocol === 'ftp' && (
            <div className="text-xs text-slate-300 space-y-2">
              <p>Connect from FileZilla, Solid Explorer, or macOS/Linux FTP clients:</p>
              <div className="p-3 bg-[#090D16] rounded-lg font-mono text-indigo-300 flex items-center justify-between gap-2">
                <span className="truncate">
                  ftp://{localIp}:{server?.port}
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy(`ftp://${localIp}:${server?.port}`)}
                  className="text-slate-400 hover:text-slate-100 cursor-pointer shrink-0"
                  aria-label="Copy FTP URL"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
              </div>
              <p className="text-slate-400">
                Plain FTP is restricted to local LAN interfaces and is blocked from public internet tunnels.
              </p>
            </div>
          )}
          {protocol === 'sftp' && (
            <div className="text-xs text-slate-300 space-y-2">
              <p>Connect securely over encrypted SSH file transfer:</p>
              <div className="p-3 bg-[#090D16] rounded-lg font-mono text-indigo-300 flex items-center justify-between gap-2">
                <span className="truncate">
                  sftp -P {server?.port} admin@{localIp}
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy(`sftp -P ${server?.port} admin@${localIp}`)}
                  className="text-slate-400 hover:text-slate-100 cursor-pointer shrink-0"
                  aria-label="Copy SFTP command"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
              </div>
              <p className="text-slate-400">
                Uses Paramiko SSH transport with RSA/Ed25519 host key verification in Termux.
              </p>
            </div>
          )}
          {protocol === 'webdav' && (
            <div className="text-xs text-slate-300 space-y-2">
              <p>Mount as a remote network drive in Windows Explorer, macOS Finder, or Android WebDAV clients:</p>
              <div className="p-3 bg-[#090D16] rounded-lg font-mono text-indigo-300 flex items-center justify-between gap-2">
                <span className="break-all">{window.location.origin}/webdav</span>
                <button
                  type="button"
                  onClick={() => handleCopy(`${window.location.origin}/webdav`)}
                  className="text-slate-400 hover:text-slate-100 cursor-pointer shrink-0"
                  aria-label="Copy WebDAV URL"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
              </div>
              <p className="text-slate-400">
                Supports PROPFIND, GET, PUT, MKCOL, DELETE, and HTTP Basic auth.
              </p>
            </div>
          )}
          {!qrUrl && protocol !== 'http' && (
            <div className="flex items-center gap-2 text-xs text-slate-500 pt-1">
              <QrCode className="w-3.5 h-3.5" /> QR access is provided for HTTP and Public HTTPS sharing.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
