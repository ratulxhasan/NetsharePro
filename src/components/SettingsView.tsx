import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Trash2, UserPlus } from 'lucide-react';
import { apiRequest } from '../api';
import { NetShareConfig } from '../types';
import { ErrorBanner, Spinner, SuccessBanner, useToast } from './FeedbackUI';

interface AccessUser {
  username: string;
  role: 'viewer' | 'user' | 'admin';
  createdAt: string;
}

interface SettingsViewProps {
  token: string;
  config: NetShareConfig;
  envOverride: boolean;
  onRefresh: () => void;
}

export function SettingsView({ token, config, envOverride, onRefresh }: SettingsViewProps) {
  const { notify } = useToast();
  const [folderName, setFolderName] = useState(config.sharedDir.split('/').pop() || 'NetShare');
  const [allowUploads, setAllowUploads] = useState(config.allowUploads);
  const [maxUploadMb, setMaxUploadMb] = useState(String(config.maxUploadMb));
  const [sessionTtl, setSessionTtl] = useState(String(config.sessionTtlMinutes));
  const [newPassword, setNewPassword] = useState('');

  const [users, setUsers] = useState<AccessUser[]>([]);
  const [usersLoading, setUsersLoading] = useState(true);
  const [usersError, setUsersError] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState('');
  const [newUserName, setNewUserName] = useState('');
  const [newUserPass, setNewUserPass] = useState('');
  const [newUserRole, setNewUserRole] = useState<'viewer' | 'user' | 'admin'>('viewer');

  const [savingPolicy, setSavingPolicy] = useState(false);
  const [updatingPw, setUpdatingPw] = useState(false);
  const [creatingUser, setCreatingUser] = useState(false);
  const [deletingUsername, setDeletingUsername] = useState<string | null>(null);

  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const loadUsers = useCallback(async () => {
    setUsersLoading(true);
    setUsersError(null);
    try {
      const data = await apiRequest<{ users: AccessUser[]; currentUser: string }>('/api/users', token);
      setUsers(data.users || []);
      setCurrentUser(data.currentUser || '');
    } catch (error: unknown) {
      const message = (error as Error).message || 'Failed to load access users.';
      setUsersError(message);
    } finally {
      setUsersLoading(false);
    }
  }, [token]);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  const saveGeneral = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPolicy(true);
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
      setMsg('Policy settings saved.');
      notify('Policy settings saved.', 'success');
      onRefresh();
    } catch (error: unknown) {
      const message = (error as Error).message || 'Failed to save settings.';
      setErr(message);
      notify(message, 'error');
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingUser(true);
    setMsg(null);
    setErr(null);
    try {
      const res = await apiRequest<{ users: AccessUser[] }>('/api/users', token, {
        method: 'POST',
        body: JSON.stringify({
          username: newUserName.trim(),
          password: newUserPass,
          role: newUserRole,
        }),
      });
      setUsers(res.users || []);
      const createdName = newUserName.trim();
      setNewUserName('');
      setNewUserPass('');
      const okMsg = `User "${createdName}" saved to persistent database.`;
      setMsg(okMsg);
      notify(okMsg, 'success');
    } catch (error: unknown) {
      const message = (error as Error).message || 'Failed to create user.';
      setErr(message);
      notify(message, 'error');
    } finally {
      setCreatingUser(false);
    }
  };

  const handleDeleteUser = async (username: string) => {
    setDeletingUsername(username);
    setMsg(null);
    setErr(null);
    try {
      const res = await apiRequest<{ users: AccessUser[] }>(
        `/api/users/${encodeURIComponent(username)}`,
        token,
        { method: 'DELETE' }
      );
      setUsers(res.users || []);
      const okMsg = `Removed user "${username}".`;
      setMsg(okMsg);
      notify(okMsg, 'success');
    } catch (error: unknown) {
      const message = (error as Error).message || `Failed to remove "${username}".`;
      setErr(message);
      notify(message, 'error');
    } finally {
      setDeletingUsername(null);
    }
  };

  const updatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setUpdatingPw(true);
    setMsg(null);
    setErr(null);
    try {
      await apiRequest('/api/settings/password', token, {
        method: 'POST',
        body: JSON.stringify({ newPassword }),
      });
      setNewPassword('');
      const okMsg = 'Administrator password updated.';
      setMsg(okMsg);
      notify(okMsg, 'success');
    } catch (error: unknown) {
      const message = (error as Error).message || 'Failed to update password.';
      setErr(message);
      notify(message, 'error');
    } finally {
      setUpdatingPw(false);
    }
  };

  return (
    <div className="space-y-5">
      {err && <ErrorBanner message={err} onDismiss={() => setErr(null)} />}
      {msg && <SuccessBanner message={msg} onDismiss={() => setMsg(null)} />}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <form
          onSubmit={saveGeneral}
          className="bg-[#111827] border border-slate-800/80 rounded-xl p-6 space-y-4"
        >
          <h3 className="text-base font-semibold text-slate-100">Storage & Transfer Policy</h3>

          <div>
            <label className="block text-xs text-slate-400 mb-1.5">
              Shared Subfolder Name (confined inside data/; ~/storage/shared on Termux)
            </label>
            <input
              type="text"
              disabled={savingPolicy}
              value={folderName}
              onChange={(e) => setFolderName(e.target.value)}
              className="w-full px-3.5 py-2 text-sm bg-[#090D16] border border-slate-700 rounded-lg text-slate-100 font-mono disabled:opacity-60"
            />
            <div className="text-xs text-slate-500 mt-1 font-mono truncate">
              Active path: {config.sharedDir}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-slate-400 mb-1.5">Max Upload Size (MB)</label>
              <input
                type="number"
                min={1}
                max={2048}
                disabled={savingPolicy}
                value={maxUploadMb}
                onChange={(e) => setMaxUploadMb(e.target.value)}
                className="w-full px-3.5 py-2 text-sm bg-[#090D16] border border-slate-700 rounded-lg text-slate-100 font-mono tabular-nums disabled:opacity-60"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1.5">
                Session Expiration (Minutes)
              </label>
              <input
                type="number"
                min={5}
                max={1440}
                disabled={savingPolicy}
                value={sessionTtl}
                onChange={(e) => setSessionTtl(e.target.value)}
                className="w-full px-3.5 py-2 text-sm bg-[#090D16] border border-slate-700 rounded-lg text-slate-100 font-mono tabular-nums disabled:opacity-60"
              />
            </div>
          </div>

          <label className="flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer pt-1">
            <input
              type="checkbox"
              disabled={savingPolicy}
              checked={allowUploads}
              onChange={(e) => setAllowUploads(e.target.checked)}
              className="rounded border-slate-700 bg-[#090D16] text-indigo-600"
            />
            Allow File Uploads across File Manager, HTTP Share, FTP, and WebDAV
          </label>

          <button
            type="submit"
            disabled={savingPolicy}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white rounded-lg cursor-pointer whitespace-nowrap"
          >
            {savingPolicy && <Spinner className="w-3.5 h-3.5" />}
            {savingPolicy ? 'Saving Policy...' : 'Save Policy Settings'}
          </button>
        </form>

        <div className="space-y-5">
          <form
            onSubmit={updatePassword}
            className="bg-[#111827] border border-slate-800/80 rounded-xl p-6 space-y-4"
          >
            <h3 className="text-base font-semibold text-slate-100">Security & Credentials</h3>
            {envOverride ? (
              <p className="text-xs text-slate-400 leading-relaxed">
                Administrator password is currently controlled by the{' '}
                <span className="font-mono text-slate-200">NETSHARE_ADMIN_PASSWORD</span> environment
                variable.
              </p>
            ) : (
              <>
                <div>
                  <label className="block text-xs text-slate-400 mb-1.5">
                    New Administrator Password
                  </label>
                  <input
                    type="password"
                    minLength={4}
                    required
                    disabled={updatingPw}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm bg-[#090D16] border border-slate-700 rounded-lg text-slate-100 disabled:opacity-60"
                  />
                </div>
                <button
                  type="submit"
                  disabled={updatingPw}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 disabled:opacity-60 text-slate-100 rounded-lg cursor-pointer whitespace-nowrap"
                >
                  {updatingPw && <Spinner className="w-3.5 h-3.5" />}
                  {updatingPw ? 'Updating Password...' : 'Update Password'}
                </button>
              </>
            )}
            <div className="pt-3 border-t border-slate-800 text-xs text-slate-400 space-y-1">
              <div>Password Hashing: scrypt (N=16384, r=8, p=1)</div>
              <div>
                Login Rate Limit: {config.loginRateLimitMax} attempts /{' '}
                {Math.round(config.loginRateLimitWindowSec / 60)} min
              </div>
              <div>Path Confinement: Strict boundary check active</div>
            </div>
          </form>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <form
          onSubmit={handleCreateUser}
          className="bg-[#111827] border border-slate-800/80 rounded-xl p-6 space-y-4"
        >
          <h3 className="text-base font-semibold text-slate-100 flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-indigo-400" />
            Create Access User (Persistent Database)
          </h3>
          <p className="text-xs text-slate-400">
            Create specific login accounts for authorized visitors. Users persist across server restarts and can sign in to HTTP Share, FTP, and WebDAV.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1.5">Username</label>
              <input
                type="text"
                minLength={2}
                maxLength={32}
                required
                disabled={creatingUser}
                placeholder="e.g. visitor1"
                value={newUserName}
                onChange={(e) => setNewUserName(e.target.value)}
                className="w-full px-3.5 py-2 text-sm bg-[#090D16] border border-slate-700 rounded-lg text-slate-100 disabled:opacity-60"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1.5">Password (min 4 chars)</label>
              <input
                type="password"
                minLength={4}
                required
                disabled={creatingUser}
                value={newUserPass}
                onChange={(e) => setNewUserPass(e.target.value)}
                className="w-full px-3.5 py-2 text-sm bg-[#090D16] border border-slate-700 rounded-lg text-slate-100 disabled:opacity-60"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1.5">Access Role</label>
            <select
              disabled={creatingUser}
              value={newUserRole}
              onChange={(e) => setNewUserRole(e.target.value as 'viewer' | 'user' | 'admin')}
              className="w-full px-3.5 py-2 text-sm bg-[#090D16] border border-slate-700 rounded-lg text-slate-100 disabled:opacity-60"
            >
              <option value="viewer">Visitor (Download Only — HTTP/FTP/WebDAV)</option>
              <option value="user">Standard User (Read + Upload via Protocols)</option>
              <option value="admin">Administrator (Full Dashboard Access)</option>
            </select>
          </div>
          <button
            type="submit"
            disabled={creatingUser}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white rounded-lg cursor-pointer whitespace-nowrap"
          >
            {creatingUser && <Spinner className="w-3.5 h-3.5" />}
            {creatingUser ? 'Saving User...' : 'Save User to Database'}
          </button>
        </form>

        <div className="bg-[#111827] border border-slate-800/80 rounded-xl p-6 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-semibold text-slate-100">Saved Access Users</h3>
            <button
              type="button"
              onClick={loadUsers}
              disabled={usersLoading}
              className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${usersLoading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>

          {usersError && (
            <ErrorBanner
              message={usersError}
              onRetry={loadUsers}
              onDismiss={() => setUsersError(null)}
            />
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2 pr-3 font-medium">Username</th>
                  <th className="py-2 pr-3 font-medium">Role</th>
                  <th className="py-2 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {usersLoading ? (
                  Array.from({ length: 3 }).map((_, idx) => (
                    <tr key={idx} className="animate-pulse">
                      <td className="py-2.5 pr-3">
                        <div className="h-3.5 w-24 rounded bg-slate-800" />
                      </td>
                      <td className="py-2.5 pr-3">
                        <div className="h-3.5 w-32 rounded bg-slate-800" />
                      </td>
                      <td className="py-2.5 text-right">
                        <div className="h-3.5 w-14 rounded bg-slate-800 ml-auto" />
                      </td>
                    </tr>
                  ))
                ) : users.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="py-6 text-center text-slate-400">
                      No users found.
                    </td>
                  </tr>
                ) : (
                  users.map((u) => {
                    const removing = deletingUsername === u.username;
                    return (
                      <tr key={u.username}>
                        <td className="py-2.5 pr-3 font-mono text-slate-200">{u.username}</td>
                        <td className="py-2.5 pr-3 text-slate-300">
                          {u.role === 'viewer'
                            ? 'Visitor (Download Only)'
                            : u.role === 'admin'
                            ? 'Admin'
                            : 'Standard User'}
                        </td>
                        <td className="py-2.5 text-right">
                          {u.username !== currentUser && u.createdAt !== 'Primary Admin' ? (
                            <button
                              type="button"
                              disabled={removing}
                              onClick={() => handleDeleteUser(u.username)}
                              className="inline-flex items-center gap-1 text-rose-400 hover:text-rose-300 cursor-pointer disabled:opacity-50"
                            >
                              {removing ? (
                                <Spinner className="w-3.5 h-3.5" />
                              ) : (
                                <Trash2 className="w-3.5 h-3.5" />
                              )}
                              {removing ? 'Removing...' : 'Remove'}
                            </button>
                          ) : (
                            <span className="text-slate-500">Active</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
