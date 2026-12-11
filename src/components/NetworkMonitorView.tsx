import React from 'react';
import { NetworkSnapshot } from '../types';

interface NetworkMonitorViewProps {
  snapshot: NetworkSnapshot;
}

export function NetworkMonitorView({ snapshot }: NetworkMonitorViewProps) {
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#111827] border border-slate-800/80 rounded-xl p-4">
          <div className="text-xs text-slate-400">Primary Local IP</div>
          <div className="text-lg font-semibold font-mono tabular-nums text-slate-100 mt-1">
            {snapshot.localIp}
          </div>
        </div>
        <div className="bg-[#111827] border border-slate-800/80 rounded-xl p-4">
          <div className="text-xs text-slate-400">Default Gateway</div>
          <div className="text-lg font-semibold font-mono tabular-nums text-slate-100 mt-1">
            {snapshot.gateway}
          </div>
        </div>
        <div className="bg-[#111827] border border-slate-800/80 rounded-xl p-4">
          <div className="text-xs text-slate-400">DNS Resolvers</div>
          <div className="text-sm font-mono text-slate-100 mt-1.5 truncate">
            {snapshot.dnsServers.join(', ') || 'System Default'}
          </div>
        </div>
        <div className="bg-[#111827] border border-slate-800/80 rounded-xl p-4">
          <div className="text-xs text-slate-400">Host Environment</div>
          <div className="text-sm font-mono text-slate-100 mt-1.5">
            {snapshot.environment.os} · {snapshot.environment.machine} · {snapshot.environment.isNonRoot ? 'Non-root' : 'Root'}
          </div>
        </div>
      </div>

      {snapshot.lanAddresses && snapshot.lanAddresses.length > 0 && (
        <div className="bg-[#111827] border border-slate-800/80 rounded-xl p-5">
          <div className="text-sm font-semibold text-slate-100 mb-3">
            Shareable Wi-Fi, Mobile Hotspot & LAN Addresses
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {snapshot.lanAddresses.map((lan) => (
              <div
                key={`${lan.interface}-${lan.ip}`}
                className="bg-[#090D16] border border-slate-800 rounded-lg p-3"
              >
                <div className="text-xs text-slate-400">
                  {lan.label} · <span className="font-mono">{lan.interface}</span>
                </div>
                <div className="text-sm font-mono text-indigo-300 mt-1">{lan.ip}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="bg-[#111827] border border-slate-800/80 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800/80 text-sm font-semibold text-slate-100">
          Network Interfaces
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800/80 text-slate-400">
                <th className="py-3 px-4 font-medium">Interface</th>
                <th className="py-3 px-4 font-medium">State</th>
                <th className="py-3 px-4 font-medium">IPv4 Addresses</th>
                <th className="py-3 px-4 font-medium">IPv6 Addresses</th>
                <th className="py-3 px-4 font-medium">MAC</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono">
              {snapshot.interfaces.map((iface) => (
                <tr key={iface.name} className="hover:bg-slate-800/30">
                  <td className="py-2.5 px-4 text-slate-100 font-semibold">{iface.name}</td>
                  <td className="py-2.5 px-4 text-emerald-400">{iface.isUp ? 'UP' : 'DOWN'}</td>
                  <td className="py-2.5 px-4 text-slate-300">{iface.ipv4.join(', ') || '-'}</td>
                  <td className="py-2.5 px-4 text-slate-400 max-w-xs truncate">{iface.ipv6.join(', ') || '-'}</td>
                  <td className="py-2.5 px-4 text-slate-400">{iface.mac}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="bg-[#111827] border border-slate-800/80 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800/80 text-sm font-semibold text-slate-100">
          Authorized Local Client Activity
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800/80 text-slate-400">
                <th className="py-3 px-4 font-medium">Client IP</th>
                <th className="py-3 px-4 font-medium">Username</th>
                <th className="py-3 px-4 font-medium">Last Event</th>
                <th className="py-3 px-4 font-medium">Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {snapshot.authorizedClients.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-slate-400">
                    No client sessions recorded yet.
                  </td>
                </tr>
              ) : (
                snapshot.authorizedClients.map((client) => (
                  <tr key={`${client.clientIp}-${client.lastSeen}`} className="hover:bg-slate-800/30">
                    <td className="py-2.5 px-4 font-mono text-slate-200">{client.clientIp}</td>
                    <td className="py-2.5 px-4 text-slate-300">{client.username}</td>
                    <td className="py-2.5 px-4 text-indigo-300 font-mono">{client.lastEvent}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-400 tabular-nums">
                      {client.lastSeen.slice(0, 19).replace('T', ' ')}
                    </td>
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
