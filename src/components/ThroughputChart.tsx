import React from 'react';
import { BandwidthPoint } from '../types';
import { formatBytes } from '../api';

interface ThroughputChartProps {
  series: BandwidthPoint[];
  height?: number;
}

export function ThroughputChart({ series, height = 160 }: ThroughputChartProps) {
  const width = 640;
  const pad = 16;
  const maxVal = Math.max(
    1024,
    ...series.map((p) => Math.max(p.uploadBps, p.downloadBps))
  );

  const buildPath = (key: 'uploadBps' | 'downloadBps') => {
    if (series.length === 0) return '';
    if (series.length === 1) {
      const y = height - pad - (series[0][key] / maxVal) * (height - pad * 2);
      return `M ${pad} ${y} L ${width - pad} ${y}`;
    }
    return series
      .map((pt, idx) => {
        const x = pad + (idx / (series.length - 1)) * (width - pad * 2);
        const y = height - pad - (pt[key] / maxVal) * (height - pad * 2);
        return `${idx === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
      })
      .join(' ');
  };

  return (
    <div className="w-full">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-40 overflow-visible"
        role="img"
        aria-label="Live upload and download throughput"
      >
        {[0.25, 0.5, 0.75, 1].map((frac) => {
          const y = height - pad - frac * (height - pad * 2);
          return (
            <line
              key={frac}
              x1={pad}
              y1={y}
              x2={width - pad}
              y2={y}
              stroke="rgba(148,163,184,0.12)"
              strokeDasharray="3 3"
            />
          );
        })}
        {series.length > 0 && (
          <>
            <path
              d={buildPath('downloadBps')}
              fill="none"
              stroke="#6366F1"
              strokeWidth="2"
              strokeLinecap="round"
            />
            <path
              d={buildPath('uploadBps')}
              fill="none"
              stroke="#A855F7"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </>
        )}
      </svg>
      <div className="flex items-center justify-between text-xs text-slate-400 mt-1 px-1">
        <div className="flex items-center gap-4">
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-0.5 bg-indigo-500 inline-block" /> Download
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-0.5 bg-purple-500 inline-block" /> Upload
          </span>
        </div>
        <span className="font-mono tabular-nums">Peak Scale: {formatBytes(maxVal)}/s</span>
      </div>
    </div>
  );
}
