import React, { useState } from 'react';
import { apiRequest } from '../api';
import { NetShareConfig } from '../types';

interface SettingsViewProps {
  token: string;
  config: NetShareConfig;
  envOverride: boolean;
  onRefresh: () => void;
}

export function SettingsView({ token, config, envOverride, onRefresh }: SettingsViewProps) {
  const [folderName, setFolderName] = useState(config.sharedDir.split('/').pop() || 'NetShare');
  const [allowUploads, setAllowUploads] = useState(config.allowUploads);
  const [maxUploadMb, setMaxUploadMb] = useState(String(config.maxUploadMb));
  const [sessionTtl, setSessionTtl] = useState(String(config.sessionTtlMinutes));
  const [newPassword, setNewPassword] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const saveGeneral = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    setErr(null);
    try {
      await apiRequest('/api/settings', token, {
        method: 'PATCH',
        body: JSON.stringify({
          sharedDir: folderName,
          allowUploads,
          maxUploadMb: Number(maxUploadMb),
          sessionTtlMinutes: Number(sessionTtl),
        }),
      });
      setMsg('Settings updated.');
      onRefresh();
    } catch (error: unknown) {
      setErr((error as Error).message);
    }
  };

  const updatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    setErr(null);
    try {
      await apiRequest('/api/settings/password', token, {
        method: 'POST',
        body: JSON.stringify({ newPassword }),
      });
      setNewPassword('');
      setMsg('Administrator password updated.');
    } catch (error: unknown) {
      setErr((error as Error).message);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
      <form onSubmit={saveGeneral} className="bg-[#111827] border border-slate-800/80 rounded-xl p-6 space-y-4">
        <h3 className="text-base font-semibold text-slate-100">Storage & Transfer Policy</h3>

        <div>
          <label className="block text-xs text-slate-400 mb-1.5">
            Shared Subfolder Name (confined inside data/; ~/storage/shared/NetShare on Termux)
          </label>
          <input
            type="text"
            value={folderName}
            onChange={(e) => setFolderName(e.target.value)}
            className="w-full px-3.5 py-2 text-sm bg-[#090D16] border border-slate-700 rounded-lg text-slate-100 font-mono"
          />
          <div className="text-xs text-slate-500 mt-1 font-mono truncate">Active path: {config.sharedDir}</div>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-xs text-slate-400 mb-1.5">Max Upload Size (MB)</label>
            <input
              type="number"
              min={1}
              max={2048}
              value={maxUploadMb}
              onChange={(e) => setMaxUploadMb(e.target.value)}
              className="w-full px-3.5 py-2 text-sm bg-[#090D16] border border-slate-700 rounded-lg text-slate-100 font-mono tabular-nums"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1.5">Session Expiration (Minutes)</label>
            <input
              type="number"
              min={5}
              max={1440}
              value={sessionTtl}
              onChange={(e) => setSessionTtl(e.target.value)}
              className="w-full px-3.5 py-2 text-sm bg-[#090D16] border border-slate-700 rounded-lg text-slate-100 font-mono tabular-nums"
            />
          </div>
        </div>

        <label className="flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer pt-1">
          <input
            type="checkbox"
            checked={allowUploads}
            onChange={(e) => setAllowUploads(e.target.checked)}
            className="rounded border-slate-700 bg-[#090D16] text-indigo-600"
          />
          Allow File Uploads across File Manager, HTTP Share, FTP, and WebDAV
        </label>

        <button
          type="submit"
          className="px-4 py-2 text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg cursor-pointer"
        >
          Save Policy Settings
        </button>
      </form>

      <div className="space-y-5">
        <form onSubmit={updatePassword} className="bg-[#111827] border border-slate-800/80 rounded-xl p-6 space-y-4">
          <h3 className="text-base font-semibold text-slate-100">Security & Credentials</h3>
          {envOverride ? (
            <p className="text-xs text-slate-400 leading-relaxed">
              Administrator password is currently controlled by the <span className="font-mono text-slate-200">NETSHARE_ADMIN_PASSWORD</span> environment variable.
            </p>
          ) : (
            <>
              <div>
                <label className="block text-xs text-slate-400 mb-1.5">New Administrator Password</label>
                <input
                  type="password"
                  minLength={4}
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm bg-[#090D16] border border-slate-700 rounded-lg text-slate-100"
                />
              </div>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 rounded-lg cursor-pointer"
              >
                Update Password
              </button>
            </>
          )}
          <div className="pt-3 border-t border-slate-800 text-xs text-slate-400 space-y-1">
            <div>Password Hashing: scrypt (N=16384, r=8, p=1)</div>
            <div>Login Rate Limit: {config.loginRateLimitMax} attempts / {Math.round(config.loginRateLimitWindowSec / 60)} min</div>
            <div>Path Confinement: Strict boundary check active</div>
          </div>
        </form>

        {msg && (
          <div className="text-xs text-emerald-400 bg-emerald-950/30 border border-emerald-800/50 rounded-lg px-4 py-3">
            {msg}
          </div>
        )}
        {err && (
          <div role="alert" className="text-xs text-rose-400 bg-rose-950/40 border border-rose-800/50 rounded-lg px-4 py-3">
            {err}
          </div>
        )}
      </div>
    </div>
  );
}
