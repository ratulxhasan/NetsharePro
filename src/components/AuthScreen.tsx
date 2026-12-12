import React, { useState } from 'react';
import { Lock, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../api';
import { ErrorBanner, Spinner } from './FeedbackUI';

interface AuthScreenProps {
  needsSetup: boolean;
  initialError?: string | null;
  onAuthenticated: (token: string, username: string) => void;
}

export function AuthScreen({ needsSetup, initialError, onAuthenticated }: AuthScreenProps) {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(initialError || null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (needsSetup && password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      const endpoint = needsSetup ? '/api/auth/setup' : '/api/auth/login';
      const data = await apiRequest<{ token: string; username: string }>(endpoint, null, {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      onAuthenticated(data.token, data.username);
    } catch (err: unknown) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#090D16] text-slate-100 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-[#111827] border border-slate-800/80 rounded-xl p-7 sm:p-8 shadow-2xl">
        <div className="flex items-center gap-3 mb-2">
          <div className="w-10 h-10 rounded-lg bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center text-indigo-400">
            {needsSetup ? <ShieldCheck className="w-5 h-5" /> : <Lock className="w-5 h-5" />}
          </div>
          <div>
            <h1 className="font-display text-xl font-semibold tracking-tight text-slate-50">
              NetShare Pro
            </h1>
            <p className="text-xs text-slate-400">Your Phone, PC & VPS File Server</p>
          </div>
        </div>

        <p className="text-sm text-slate-400 mt-4 mb-6 leading-relaxed">
          {needsSetup
            ? 'First-run security setup: claim your administrator credentials to unlock the dashboard and file servers.'
            : 'Sign in with your administrator credentials to manage servers, shared files, and diagnostics.'}
        </p>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="auth-user" className="block text-xs font-medium text-slate-300 mb-1.5">
              Username
            </label>
            <input
              id="auth-user"
              type="text"
              required
              disabled={loading}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
              className="w-full px-3.5 py-2.5 text-sm bg-[#090D16] border border-slate-700/80 rounded-lg text-slate-100 focus:outline-none focus:border-indigo-500 disabled:opacity-60"
            />
          </div>

          <div>
            <label htmlFor="auth-pass" className="block text-xs font-medium text-slate-300 mb-1.5">
              Password
            </label>
            <input
              id="auth-pass"
              type="password"
              required
              minLength={4}
              disabled={loading}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={needsSetup ? 'new-password' : 'current-password'}
              className="w-full px-3.5 py-2.5 text-sm bg-[#090D16] border border-slate-700/80 rounded-lg text-slate-100 focus:outline-none focus:border-indigo-500 disabled:opacity-60"
            />
          </div>

          {needsSetup && (
            <div>
              <label htmlFor="auth-confirm" className="block text-xs font-medium text-slate-300 mb-1.5">
                Confirm Password
              </label>
              <input
                id="auth-confirm"
                type="password"
                required
                minLength={4}
                disabled={loading}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                autoComplete="new-password"
                className="w-full px-3.5 py-2.5 text-sm bg-[#090D16] border border-slate-700/80 rounded-lg text-slate-100 focus:outline-none focus:border-indigo-500 disabled:opacity-60"
              />
            </div>
          )}

          {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

          <button
            type="submit"
            disabled={loading}
            className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white text-sm font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            {loading && <Spinner className="w-4 h-4" />}
            {loading
              ? needsSetup
                ? 'Creating Account...'
                : 'Signing In...'
              : needsSetup
              ? 'Create Admin Account'
              : 'Sign In'}
          </button>
        </form>

        <div className="mt-6 pt-4 border-t border-slate-800/80 text-xs text-slate-500 flex items-center justify-between">
          <span>Android 16 ARM64 · Non-root</span>
          <span className="font-mono">v1.0.0</span>
        </div>
      </div>
    </div>
  );
}
