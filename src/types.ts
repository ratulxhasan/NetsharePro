export type NavSection =
  | 'overview'
  | 'files'
  | 'ftp'
  | 'sftp'
  | 'http'
  | 'webdav'
  | 'tunnel'
  | 'network'
  | 'analyzer'
  | 'bandwidth'
  | 'history'
  | 'termux'
  | 'settings';

export interface AuthStatus {
  needsSetup: boolean;
  authenticated: boolean;
  username: string | null;
  envOverride: boolean;
}

export interface ServerState {
  name: string;
  running: boolean;
  host: string;
  port: number;
  uptimeSec: number;
  endpoint?: string;
  error?: string | null;
}

export interface TunnelState {
  installed: boolean;
  running: boolean;
  publicUrl: string | null;
  accessToken: string | null;
  uptimeSec: number;
  lastError: string | null;
}

export interface AllServers {
  http: ServerState;
  ftp: ServerState;
  sftp: ServerState;
  webdav: ServerState;
  tunnel: TunnelState;
}

export interface BandwidthPoint {
  timestamp: number;
  uploadBps: number;
  downloadBps: number;
}

export interface BandwidthData {
  uploadBps: number;
  downloadBps: number;
  sessionUploaded: number;
  sessionDownloaded: number;
  totalUploaded: number;
  totalDownloaded: number;
  series: BandwidthPoint[];
}

export interface NetworkInterfaceInfo {
  name: string;
  isUp: boolean;
  ipv4: string[];
  ipv6: string[];
  mac: string;
}

export interface NetworkSnapshot {
  localIp: string;
  lanAddresses?: Array<{
    interface: string;
    kind: string;
    label: string;
    ip: string;
  }>;
  gateway: string;
  dnsServers: string[];
  interfaces: NetworkInterfaceInfo[];
  environment: {
    os: string;
    machine: string;
    hostname: string;
    runtime: string;
    isNonRoot: boolean;
  };
  authorizedClients: Array<{
    clientIp: string;
    username: string;
    lastEvent: string;
    lastSeen: string;
  }>;
}

export interface TransferRecord {
  id: string;
  protocol: string;
  direction: 'upload' | 'download';
  filename: string;
  bytes: number;
  clientIp: string;
  status: string;
  createdAt: string;
}

export interface FileEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
  modified: string;
}

export interface NetShareConfig {
  sharedDir: string;
  allowUploads: boolean;
  maxUploadMb: number;
  sessionTtlMinutes: number;
  loginRateLimitMax: number;
  loginRateLimitWindowSec: number;
  servers: {
    http: { host: string; port: number; requireAuth: boolean };
    ftp: { host: string; port: number; allowAnonymous: boolean; lanOnly: boolean };
    sftp: { host: string; port: number };
    webdav: { host: string; port: number; requireAuth: boolean };
    tunnel: { targetPort: number; defaultOff: boolean };
  };
}

export interface OverviewResponse {
  servers: AllServers;
  bandwidth: BandwidthData;
  network: NetworkSnapshot;
  logs: string[];
  accessLogs: Array<{
    id: string;
    event: string;
    username: string;
    clientIp: string;
    detail: string;
    createdAt: string;
  }>;
  transfers: TransferRecord[];
  config: NetShareConfig;
}
