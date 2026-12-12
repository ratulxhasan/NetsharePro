import React, { useState } from 'react';
import { Activity, Download, FileCode2, Globe, Lock, Network, Upload } from 'lucide-react';
import { apiDownload, apiRequest, formatBytes } from '../api';
import { ErrorBanner, Spinner, useToast } from './FeedbackUI';

type ToolTab = 'dns' | 'ping' | 'headers' | 'ssl' | 'tcp' | 'pcap';

interface NetworkAnalyzerViewProps {
  token: string;
}

export function NetworkAnalyzerView({ token }: NetworkAnalyzerViewProps) {
  const { notify } = useToast();
  const [tab, setTab] = useState<ToolTab>('dns');
  const [target, setTarget] = useState('example.com');
  const [port, setPort] = useState('443');
  const [url, setUrl] = useState('https://example.com');
  const [loading, setLoading] = useState(false);
  const [downloadingSample, setDownloadingSample] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Record<string, unknown> | null>(null);

  const runTool = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      let data: Record<string, unknown>;
      if (tab === 'dns') {
        data = await apiRequest('/api/analyzer/dns', token, {
          method: 'POST',
          body: JSON.stringify({ domain: target }),
        });
      } else if (tab === 'ping') {
        data = await apiRequest('/api/analyzer/ping', token, {
          method: 'POST',
          body: JSON.stringify({ host: target, count: 4 }),
        });
      } else if (tab === 'headers') {
        data = await apiRequest('/api/analyzer/headers', token, {
          method: 'POST',
          body: JSON.stringify({ url }),
        });
      } else if (tab === 'ssl') {
        data = await apiRequest('/api/analyzer/ssl', token, {
          method: 'POST',
          body: JSON.stringify({ host: target, port: Number(port) }),
        });
      } else {
        data = await apiRequest('/api/analyzer/tcp', token, {
          method: 'POST',
          body: JSON.stringify({ host: target, port: Number(port) }),
        });
      }
      setResult(data);
      notify(`${tab.toUpperCase()} diagnostic completed.`, 'success');
    } catch (err: unknown) {
      const msg = (err as Error).message || 'Diagnostic failed.';
      setError(msg);
      notify(msg, 'error');
    } finally {
      setLoading(false);
    }
  };

  const handlePcapUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const fd = new FormData();
      fd.append('pcap', file);
      const data = await apiRequest<Record<string, unknown>>('/api/analyzer/pcap', token, {
        method: 'POST',
        body: fd,
        timeoutMs: 30000,
      });
      setResult(data);
      notify(`Parsed "${file.name}"`, 'success');
    } catch (err: unknown) {
      const msg = (err as Error).message || 'Failed to parse .pcap capture.';
      setError(msg);
      notify(msg, 'error');
    } finally {
      setLoading(false);
      e.target.value = '';
    }
  };

  const downloadSamplePcap = async () => {
    setDownloadingSample(true);
    setError(null);
    try {
      await apiDownload('/api/analyzer/sample-pcap', token, 'netshare-sample.pcap');
      notify('Sample .pcap downloaded.', 'success');
    } catch (err: unknown) {
      const msg = (err as Error).message || 'Failed to download sample .pcap.';
      setError(msg);
      notify(msg, 'error');
    } finally {
      setDownloadingSample(false);
    }
  };

  const tabs: Array<{ id: ToolTab; label: string; icon: React.ReactNode }> = [
    { id: 'dns', label: 'DNS Lookup', icon: <Globe className="w-3.5 h-3.5" /> },
    { id: 'ping', label: 'Ping Diagnostics', icon: <Activity className="w-3.5 h-3.5" /> },
    { id: 'headers', label: 'HTTP Headers', icon: <Network className="w-3.5 h-3.5" /> },
    { id: 'ssl', label: 'SSL Certificate', icon: <Lock className="w-3.5 h-3.5" /> },
    { id: 'tcp', label: 'TCP Connect Test', icon: <Network className="w-3.5 h-3.5" /> },
    { id: 'pcap', label: 'PCAP Analyzer', icon: <FileCode2 className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-1.5 p-1 bg-[#111827] border border-slate-800/80 rounded-xl overflow-x-auto">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              setTab(item.id);
              setResult(null);
              setError(null);
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              tab === item.id
                ? 'bg-indigo-600 text-white'
                : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/60'
            }`}
          >
            {item.icon}
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'pcap' ? (
        <div className="bg-[#111827] border border-slate-800/80 rounded-xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">PCAP Capture File Analyzer</h3>
              <p className="text-xs text-slate-400 mt-1">
                Non-root Android Termux mode: inspect authorized libpcap (.pcap) packet captures without requiring root raw sockets.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              <button
                type="button"
                onClick={downloadSamplePcap}
                disabled={downloadingSample || loading}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 disabled:opacity-60 text-slate-200 rounded-lg cursor-pointer whitespace-nowrap"
              >
                {downloadingSample ? (
                  <Spinner className="w-3.5 h-3.5" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                {downloadingSample ? 'Downloading...' : 'Download Sample .pcap'}
              </button>
              <label
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg cursor-pointer whitespace-nowrap ${
                  loading ? 'opacity-60 pointer-events-none' : ''
                }`}
              >
                {loading ? <Spinner className="w-3.5 h-3.5" /> : <Upload className="w-3.5 h-3.5" />}
                {loading ? 'Analyzing...' : 'Upload .pcap'}
                <input type="file" accept=".pcap,.cap" onChange={handlePcapUpload} className="sr-only" />
              </label>
            </div>
          </div>
        </div>
      ) : (
        <form
          onSubmit={runTool}
          className="bg-[#111827] border border-slate-800/80 rounded-xl p-5 flex flex-col sm:flex-row items-stretch sm:items-end gap-3"
        >
          {tab === 'headers' ? (
            <div className="flex-1">
              <label className="block text-xs text-slate-400 mb-1.5">Target URL (http/https)</label>
              <input
                type="url"
                required
                disabled={loading}
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://example.com"
                className="w-full px-3.5 py-2 text-sm bg-[#090D16] border border-slate-700 rounded-lg text-slate-100 font-mono disabled:opacity-60"
              />
            </div>
          ) : (
            <div className="flex-1">
              <label className="block text-xs text-slate-400 mb-1.5">
                {tab === 'dns' ? 'Domain Name' : 'Hostname or IP Address'}
              </label>
              <input
                type="text"
                required
                disabled={loading}
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                placeholder="example.com"
                className="w-full px-3.5 py-2 text-sm bg-[#090D16] border border-slate-700 rounded-lg text-slate-100 font-mono disabled:opacity-60"
              />
            </div>
          )}

          {(tab === 'ssl' || tab === 'tcp') && (
            <div className="w-full sm:w-28">
              <label className="block text-xs text-slate-400 mb-1.5">Port</label>
              <input
                type="number"
                min={1}
                max={65535}
                disabled={loading}
                value={port}
                onChange={(e) => setPort(e.target.value)}
                className="w-full px-3.5 py-2 text-sm bg-[#090D16] border border-slate-700 rounded-lg text-slate-100 font-mono tabular-nums disabled:opacity-60"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center justify-center gap-1.5 px-5 py-2 text-xs font-medium bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white rounded-lg cursor-pointer whitespace-nowrap"
          >
            {loading && <Spinner className="w-3.5 h-3.5" />}
            {loading ? 'Running...' : 'Run Diagnostic'}
          </button>
        </form>
      )}

      {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

      {loading && (
        <div className="bg-[#111827] border border-slate-800/80 rounded-xl p-6 flex items-center gap-3 text-xs text-slate-300">
          <Spinner className="w-4 h-4 text-indigo-400" />
          <span>Running {tab.toUpperCase()} check... please wait.</span>
        </div>
      )}

      {result && !loading && (
        <div className="bg-[#111827] border border-slate-800/80 rounded-xl p-5 space-y-4">
          {tab === 'pcap' && Array.isArray(result.samplePackets) ? (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pb-4 border-b border-slate-800">
                <div>
                  <div className="text-xs text-slate-400">Packets Parsed</div>
                  <div className="text-lg font-semibold font-mono tabular-nums mt-0.5">
                    {String(result.packetCount)}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-400">Total Captured Bytes</div>
                  <div className="text-lg font-semibold font-mono tabular-nums mt-0.5">
                    {formatBytes(Number(result.totalBytes || 0))}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-400">libpcap Version</div>
                  <div className="text-lg font-semibold font-mono tabular-nums mt-0.5">
                    {String(result.version)}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-400">Protocol Breakdown</div>
                  <div className="text-xs font-mono text-indigo-300 mt-1">
                    {Object.entries((result.protocols as Record<string, number>) || {})
                      .map(([k, v]) => `${k}:${v}`)
                      .join(' · ')}
                  </div>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="text-slate-400 border-b border-slate-800">
                      <th className="py-2 px-3">#</th>
                      <th className="py-2 px-3">Timestamp</th>
                      <th className="py-2 px-3">Protocol</th>
                      <th className="py-2 px-3">Source</th>
                      <th className="py-2 px-3">Destination</th>
                      <th className="py-2 px-3 text-right">Length</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                    {(result.samplePackets as Array<Record<string, unknown>>).map((pkt) => (
                      <tr key={String(pkt.index)}>
                        <td className="py-2 px-3">{String(pkt.index)}</td>
                        <td className="py-2 px-3 text-slate-400">{String(pkt.timestamp)}</td>
                        <td className="py-2 px-3 text-indigo-300">{String(pkt.protocol)}</td>
                        <td className="py-2 px-3">{String(pkt.src)}</td>
                        <td className="py-2 px-3">{String(pkt.dst)}</td>
                        <td className="py-2 px-3 text-right">{String(pkt.length)} B</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <pre className="text-xs font-mono text-slate-200 overflow-x-auto whitespace-pre-wrap leading-relaxed">
              {typeof result.output === 'string'
                ? result.output
                : JSON.stringify(result, null, 2)}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
