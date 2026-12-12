import React, { useCallback, useEffect, useState } from 'react';
import { Download, FolderCode, Terminal } from 'lucide-react';
import { apiDownload, apiRequest, formatBytes } from '../api';
import { ErrorBanner, Spinner, useToast } from './FeedbackUI';

interface TermuxSuiteViewProps {
  token: string;
}

export function TermuxSuiteView({ token }: TermuxSuiteViewProps) {
  const { notify } = useToast();
  const [files, setFiles] = useState<Array<{ path: string; size: number }>>([]);
  const [selectedFile, setSelectedFile] = useState('main.py');
  const [fileContent, setFileContent] = useState('');
  const [filesLoading, setFilesLoading] = useState(true);
  const [filesError, setFilesError] = useState<string | null>(null);
  const [cliInput, setCliInput] = useState('');
  const [cliBusy, setCliBusy] = useState(false);
  const [cliHistory, setCliHistory] = useState<Array<{ cmd: string; out: string; isError?: boolean }>>([
    {
      cmd: 'menu',
      out: [
        'NETSHARE PRO v1.0.0 — Interactive Termux CLI',
        'Type "help" for commands, or try: "status", "netinfo", "files ls", "ftp start", "bandwidth"',
      ].join('\n'),
    },
  ]);
  const [downloading, setDownloading] = useState(false);

  const loadSourceFile = useCallback(async () => {
    setFilesLoading(true);
    setFilesError(null);
    try {
      const data = await apiRequest<{ files: Array<{ path: string; size: number }>; content?: string }>(
        `/api/termux/files?file=${encodeURIComponent(selectedFile)}`,
        token
      );
      setFiles(data.files);
      if (typeof data.content === 'string') setFileContent(data.content);
    } catch (err: unknown) {
      const msg = (err as Error).message || 'Failed to load Termux source files.';
      setFilesError(msg);
      notify(msg, 'error');
    } finally {
      setFilesLoading(false);
    }
  }, [selectedFile, token, notify]);

  useEffect(() => {
    loadSourceFile();
  }, [loadSourceFile]);

  const handleCliSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cmd = cliInput.trim();
    if (!cmd || cliBusy) return;
    setCliInput('');
    setCliBusy(true);
    try {
      const data = await apiRequest<{ output: string }>('/api/cli/exec', token, {
        method: 'POST',
        body: JSON.stringify({ command: cmd }),
      });
      setCliHistory((prev) => [...prev.slice(-20), { cmd, out: data.output }]);
    } catch (err: unknown) {
      const msg = (err as Error).message || 'Command failed.';
      setCliHistory((prev) => [...prev.slice(-20), { cmd, out: msg, isError: true }]);
      notify(msg, 'error');
    } finally {
      setCliBusy(false);
    }
  };

  const handleDownloadZip = async () => {
    setDownloading(true);
    try {
      await apiDownload('/api/termux/download-zip', token, 'NetShare-Pro-v1.0.0.zip');
      notify('Downloaded NetShare-Pro-v1.0.0.zip', 'success');
    } catch (err: unknown) {
      notify((err as Error).message || 'Failed to package ZIP.', 'error');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-[#111827] border border-slate-800/80 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h3 className="text-base font-semibold text-slate-100">
            NetShare Pro Python 3 Suite (Android 16 ARM64 Termux)
          </h3>
          <p className="text-xs text-slate-400 mt-1">
            Complete non-root Termux codebase with install.sh, uninstall.sh, Flask dashboard, pyftpdlib, Paramiko SFTP, WsgiDAV, Cloudflare Quick Tunnel, and unittest suite.
          </p>
        </div>
        <button
          type="button"
          onClick={handleDownloadZip}
          disabled={downloading}
          className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white rounded-lg cursor-pointer whitespace-nowrap shrink-0"
        >
          {downloading ? <Spinner className="w-4 h-4" /> : <Download className="w-4 h-4" />}
          {downloading ? 'Packaging ZIP...' : 'Download NetShare-Pro-v1.0.0.zip'}
        </button>
      </div>

      {/* Interactive CLI Emulator */}
      <div className="bg-[#111827] border border-slate-800/80 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-800/80 flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-200">
            <Terminal className="w-4 h-4 text-indigo-400" />
            Interactive CLI Console
          </div>
          <span className="text-xs text-slate-500 font-mono">netshare · v1.0.0</span>
        </div>
        <div className="bg-[#090D16] p-4 font-mono text-xs space-y-3 max-h-64 overflow-y-auto">
          {cliHistory.map((item, idx) => (
            <div key={idx} className="space-y-1">
              <div className="text-indigo-400">$ netshare &gt; {item.cmd}</div>
              <pre
                className={`whitespace-pre-wrap leading-relaxed ${
                  item.isError ? 'text-rose-300' : 'text-slate-300'
                }`}
              >
                {item.out}
              </pre>
            </div>
          ))}
          {cliBusy && (
            <div className="flex items-center gap-2 text-indigo-300">
              <Spinner className="w-3.5 h-3.5" /> Running command...
            </div>
          )}
        </div>
        <form
          onSubmit={handleCliSubmit}
          className="flex items-center gap-2 p-3 border-t border-slate-800/80 bg-[#0D1320]"
        >
          <span className="text-xs font-mono text-indigo-400 pl-1">$</span>
          <input
            type="text"
            disabled={cliBusy}
            value={cliInput}
            onChange={(e) => setCliInput(e.target.value)}
            placeholder="Enter command (e.g. help, status, netinfo, files ls, ftp start)..."
            className="flex-1 bg-transparent text-xs font-mono text-slate-100 focus:outline-none disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={cliBusy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-800 hover:bg-slate-700 disabled:opacity-60 text-slate-200 rounded-md cursor-pointer whitespace-nowrap"
          >
            {cliBusy && <Spinner className="w-3 h-3" />}
            {cliBusy ? 'Running...' : 'Execute'}
          </button>
        </form>
      </div>

      {filesError && (
        <ErrorBanner
          message={filesError}
          onRetry={loadSourceFile}
          onDismiss={() => setFilesError(null)}
        />
      )}

      {/* Source Explorer */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-4 bg-[#111827] border border-slate-800/80 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800/80 flex items-center justify-between text-xs font-medium text-slate-200">
            <span className="flex items-center gap-2">
              <FolderCode className="w-4 h-4 text-indigo-400" />
              Source Tree ({files.length} files)
            </span>
            {filesLoading && <Spinner className="w-3.5 h-3.5 text-indigo-400" />}
          </div>
          <div className="max-h-96 overflow-y-auto divide-y divide-slate-800/50">
            {files.map((f) => (
              <button
                key={f.path}
                type="button"
                onClick={() => setSelectedFile(f.path)}
                className={`w-full px-4 py-2 text-left text-xs font-mono flex items-center justify-between cursor-pointer transition-colors ${
                  selectedFile === f.path
                    ? 'bg-indigo-600/20 text-indigo-300'
                    : 'text-slate-300 hover:bg-slate-800/40'
                }`}
              >
                <span className="truncate pr-2">{f.path}</span>
                <span className="text-slate-500 tabular-nums shrink-0">{formatBytes(f.size)}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="lg:col-span-8 bg-[#111827] border border-slate-800/80 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800/80 flex items-center justify-between text-xs">
            <span className="font-mono text-slate-200">NetShare-Pro/{selectedFile}</span>
            <span className="text-slate-500">
              {filesLoading ? 'Loading file...' : 'Python 3 · Termux'}
            </span>
          </div>
          <pre className="p-4 bg-[#090D16] text-xs font-mono text-slate-300 overflow-auto max-h-96 leading-relaxed">
            {filesLoading && !fileContent ? 'Loading source code...' : fileContent}
          </pre>
        </div>
      </div>
    </div>
  );
}
