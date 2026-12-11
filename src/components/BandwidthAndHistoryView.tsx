import React, { useState } from 'react';
import { formatBytes } from '../api';
import { BandwidthData, TransferRecord } from '../types';
import { ThroughputChart } from './ThroughputChart';

export function BandwidthView({ bandwidth }: { bandwidth: BandwidthData }) {
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#111827] border border-slate-800/80 rounded-xl p-4">
          <div className="text-xs text-slate-400">Upload Speed</div>
          <div className="text-xl font-semibold font-mono tabular-nums text-purple-300 mt-1">
            {formatBytes(bandwidth.uploadBps)}/s
          </div>
        </div>
        <div className="bg-[#111827] border border-slate-800/80 rounded-xl p-4">
          <div className="text-xs text-slate-400">Download Speed</div>
          <div className="text-xl font-semibold font-mono tabular-nums text-indigo-300 mt-1">
            {formatBytes(bandwidth.downloadBps)}/s
          </div>
        </div>
        <div className="bg-[#111827] border border-slate-800/80 rounded-xl p-4">
          <div className="text-xs text-slate-400">Total Uploaded</div>
          <div className="text-xl font-semibold font-mono tabular-nums text-slate-100 mt-1">
            {formatBytes(bandwidth.totalUploaded)}
          </div>
          <div className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
            Session: {formatBytes(bandwidth.sessionUploaded)}
          </div>
        </div>
        <div className="bg-[#111827] border border-slate-800/80 rounded-xl p-4">
          <div className="text-xs text-slate-400">Total Downloaded</div>
          <div className="text-xl font-semibold font-mono tabular-nums text-slate-100 mt-1">
            {formatBytes(bandwidth.totalDownloaded)}
          </div>
          <div className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
            Session: {formatBytes(bandwidth.sessionDownloaded)}
          </div>
        </div>
      </div>

      <div className="bg-[#111827] border border-slate-800/80 rounded-xl p-5">
        <div className="text-sm font-semibold text-slate-100 mb-3">Live Data Transfer Rate</div>
        <ThroughputChart series={bandwidth.series} height={180} />
      </div>
    </div>
  );
}

export function TransferHistoryView({ transfers }: { transfers: TransferRecord[] }) {
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');

  const filtered = transfers.filter((t) => {
    if (filter !== 'all' && t.protocol.toLowerCase() !== filter) return false;
    if (query.trim() && !t.filename.toLowerCase().includes(query.trim().toLowerCase())) return false;
    return true;
  });

  const protocols = ['all', 'http', 'ftp', 'webdav', 'dashboard'];

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-[#111827] border border-slate-800/80 rounded-lg overflow-x-auto">
          {protocols.map((p) => (
            <button
              key={p}
              onClick={() => setFilter(p)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors capitalize cursor-pointer whitespace-nowrap ${
                filter === p ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              {p === 'all' ? 'All Protocols' : p.toUpperCase()}
            </button>
          ))}
        </div>

        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter by filename..."
          className="w-full sm:w-64 px-3.5 py-2 text-xs bg-[#111827] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-indigo-500"
        />
      </div>

      <div className="bg-[#111827] border border-slate-800/80 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800/80 text-slate-400">
                <th className="py-3 px-4 font-medium">Timestamp</th>
                <th className="py-3 px-4 font-medium">Protocol</th>
                <th className="py-3 px-4 font-medium">Direction</th>
                <th className="py-3 px-4 font-medium">Filename</th>
                <th className="py-3 px-4 font-medium text-right">Size</th>
                <th className="py-3 px-4 font-medium">Client IP</th>
                <th className="py-3 px-4 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-400">
                    No file transfers recorded yet. Upload or download a file to populate transfer history.
                  </td>
                </tr>
              ) : (
                filtered.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-800/30">
                    <td className="py-2.5 px-4 font-mono text-slate-400 tabular-nums">
                      {row.createdAt.slice(0, 19).replace('T', ' ')}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-indigo-300">{row.protocol}</td>
                    <td className="py-2.5 px-4 capitalize text-slate-200">{row.direction}</td>
                    <td className="py-2.5 px-4 text-slate-100 font-medium">{row.filename}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-200">
                      {formatBytes(row.bytes)}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-400">{row.clientIp}</td>
                    <td className="py-2.5 px-4 text-emerald-400 capitalize">{row.status}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
