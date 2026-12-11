import React, { useEffect, useState } from 'react';
import { Download, FolderCode, Terminal } from 'lucide-react';
import { apiRequest, formatBytes } from '../api';

interface TermuxSuiteViewProps {
  token: string;
}

export function TermuxSuiteView({ token }: TermuxSuiteViewProps) {
  const [files, setFiles] = useState<Array<{ path: string; size: number }>>([]);
  const [selectedFile, setSelectedFile] = useState('main.py');
  const [fileContent, setFileContent] = useState('');
  const [cliInput, setCliInput] = useState('');
  const [cliHistory, setCliHistory] = useState<Array<{ cmd: string; out: string }>>([
    {
      cmd: 'menu',
      out: [
        'NETSHARE PRO v1.0.0 — Interactive Termux CLI',
        'Type "help" for commands, or try: "status", "netinfo", "files ls", "ftp start", "bandwidth"',
      ].join('\n'),
    },
  ]);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    apiRequest<{ files: Array<{ path: string; size: number }>; content?: string }>(
      `/api/termux/files?file=${encodeURIComponent(selectedFile)}`,
      token
    )
      .then((data) => {
        setFiles(data.files);
        if (typeof data.content === 'string') setFileContent(data.content);
      })
      .catch(() => {});
  }, [selectedFile, token]);

  const handleCliSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cmd = cliInput.trim();
    if (!cmd) return;
    setCliInput('');
    try {
      const data = await apiRequest<{ output: string }>('/api/cli/exec', token, {
        method: 'POST',
        body: JSON.stringify({ command: cmd }),
      });
      setCliHistory((prev) => [...prev.slice(-20), { cmd, out: data.output }]);
    } catch (err: unknown) {
      setCliHistory((prev) => [...prev.slice(-20), { cmd, out: (err as Error).message }]);
    }
  };

  const handleDownloadZip = async () => {
    setDownloading(true);
    try {
      const res = await fetch('/api/termux/download-zip', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'NetShare-Pro-v1.0.0.zip';
      a.click();
      URL.revokeObjectURL(url);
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
            Complete non-root Termux codebase with install.sh, uninstall.sh, FastAPI dashboard, pyftpdlib, Paramiko SFTP, WsgiDAV, Cloudflare Quick Tunnel, and unittest suite.
          </p>
        </div>
        <button
          onClick={handleDownloadZip}
          disabled={downloading}
          className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg cursor-pointer whitespace-nowrap shrink-0"
        >
          <Download className="w-4 h-4" />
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
              <pre className="text-slate-300 whitespace-pre-wrap leading-relaxed">{item.out}</pre>
            </div>
          ))}
        </div>
        <form onSubmit={handleCliSubmit} className="flex items-center gap-2 p-3 border-t border-slate-800/80 bg-[#0D1320]">
          <span className="text-xs font-mono text-indigo-400 pl-1">$</span>
          <input
            type="text"
            value={cliInput}
            onChange={(e) => setCliInput(e.target.value)}
            placeholder="Enter command (e.g. help, status, netinfo, files ls, ftp start)..."
            className="flex-1 bg-transparent text-xs font-mono text-slate-100 focus:outline-none"
          />
          <button
            type="submit"
            className="px-3 py-1.5 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-md cursor-pointer"
          >
            Execute
          </button>
        </form>
      </div>

      {/* Source Explorer */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-4 bg-[#111827] border border-slate-800/80 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800/80 flex items-center gap-2 text-xs font-medium text-slate-200">
            <FolderCode className="w-4 h-4 text-indigo-400" />
            Source Tree ({files.length} files)
          </div>
          <div className="max-h-96 overflow-y-auto divide-y divide-slate-800/50">
            {files.map((f) => (
              <button
                key={f.path}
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
            <span className="text-slate-500">Python 3 · Termux</span>
          </div>
          <pre className="p-4 bg-[#090D16] text-xs font-mono text-slate-300 overflow-auto max-h-96 leading-relaxed">
            {fileContent}
          </pre>
        </div>
      </div>
    </div>
  );
}
