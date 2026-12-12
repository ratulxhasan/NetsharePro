import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export interface ServerConfig {
  http: { host: string; port: number; requireAuth: boolean };
  ftp: { host: string; port: number; allowAnonymous: boolean; lanOnly: boolean };
  sftp: { host: string; port: number };
  webdav: { host: string; port: number; requireAuth: boolean };
  tunnel: { targetPort: number; defaultOff: boolean };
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

export interface AccessLogRecord {
  id: string;
  event: string;
  username: string;
  clientIp: string;
  detail: string;
  createdAt: string;
}

export interface ShareUser {
  username: string;
  passwordHash: string;
  role: 'viewer' | 'user' | 'admin';
  createdAt: string;
}

export interface PersistedState {
  adminUser: { username: string; passwordHash: string } | null;
  shareUsers: ShareUser[];
  config: {
    sharedDir: string;
    allowUploads: boolean;
    maxUploadMb: number;
    sessionTtlMinutes: number;
    loginRateLimitMax: number;
    loginRateLimitWindowSec: number;
    servers: ServerConfig;
  };
  bandwidthTotals: {
    totalUploaded: number;
    totalDownloaded: number;
  };
  transferHistory: TransferRecord[];
  accessLogs: AccessLogRecord[];
}

export const WORKSPACE_ROOT = process.cwd();
export const DATA_ROOT = path.resolve(WORKSPACE_ROOT, 'data');
export const DEFAULT_SHARED_DIR = path.resolve(DATA_ROOT, 'NetShare');
const STATE_FILE = path.resolve(DATA_ROOT, 'web-state.json');

function ensureDirs(): void {
  fs.mkdirSync(DATA_ROOT, { recursive: true });
  fs.mkdirSync(DEFAULT_SHARED_DIR, { recursive: true });
  const welcomePath = path.join(DEFAULT_SHARED_DIR, 'NetShare_Pro_Guide.txt');
  if (!fs.existsSync(welcomePath) && fs.readdirSync(DEFAULT_SHARED_DIR).length === 0) {
    fs.writeFileSync(
      welcomePath,
      [
        'NetShare Pro v1.0.0 — Your Phone, Your Personal File Server.',
        '',
        'This is your confined shared directory (representing ~/storage/shared/NetShare on Termux).',
        'You can upload files, create folders, download via HTTP/FTP/WebDAV, or inspect transfers in the dashboard.',
      ].join('\n'),
      'utf-8'
    );
  }
}

export function hashPasswordScrypt(password: string): string {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('hex')}$${derived.toString('hex')}`;
}

export function verifyPasswordScrypt(password: string, storedHash: string): boolean {
  try {
    const parts = storedHash.split('$');
    if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
    const salt = Buffer.from(parts[1], 'hex');
    const expected = Buffer.from(parts[2], 'hex');
    const actual = crypto.scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 });
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

function defaultState(): PersistedState {
  return {
    adminUser: null,
    shareUsers: [],
    config: {
      sharedDir: process.env.NETSHARE_SHARED_DIR
        ? path.resolve(process.env.NETSHARE_SHARED_DIR)
        : DEFAULT_SHARED_DIR,
      allowUploads: true,
      maxUploadMb: 250,
      sessionTtlMinutes: 120,
      loginRateLimitMax: 5,
      loginRateLimitWindowSec: 900,
      servers: {
        http: { host: '0.0.0.0', port: 8080, requireAuth: true },
        ftp: { host: '0.0.0.0', port: 2121, allowAnonymous: false, lanOnly: true },
        sftp: { host: '0.0.0.0', port: 2222 },
        webdav: { host: '0.0.0.0', port: 8085, requireAuth: true },
        tunnel: { targetPort: 3000, defaultOff: true },
      },
    },
    bandwidthTotals: { totalUploaded: 0, totalDownloaded: 0 },
    transferHistory: [],
    accessLogs: [],
  };
}

class StateStore {
  private state: PersistedState;
  private sessions = new Map<string, { username: string; ip: string; expiresAt: number }>();
  private loginAttempts = new Map<string, number[]>();
  private sessionUploaded = 0;
  private sessionDownloaded = 0;
  private windowUploaded = 0;
  private windowDownloaded = 0;
  private lastTick = Date.now();
  private bwSeries: Array<{ timestamp: number; uploadBps: number; downloadBps: number }> = [];
  private runtimeLogs: string[] = [];

  constructor() {
    ensureDirs();
    this.state = this.load();
    this.pushLog('NetShare Pro backend initialized');
  }

  private load(): PersistedState {
    if (!fs.existsSync(STATE_FILE)) {
      const init = defaultState();
      fs.writeFileSync(STATE_FILE, JSON.stringify(init, null, 2), 'utf-8');
      return init;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(STATE_FILE, 'utf-8')) as Partial<PersistedState>;
      const base = defaultState();
      return {
        ...base,
        ...parsed,
        config: {
          ...base.config,
          ...(parsed.config || {}),
          servers: {
            ...base.config.servers,
            ...(parsed.config?.servers || {}),
          },
        },
        bandwidthTotals: {
          ...base.bandwidthTotals,
          ...(parsed.bandwidthTotals || {}),
        },
        shareUsers: Array.isArray(parsed.shareUsers) ? parsed.shareUsers : [],
        transferHistory: Array.isArray(parsed.transferHistory) ? parsed.transferHistory : [],
        accessLogs: Array.isArray(parsed.accessLogs) ? parsed.accessLogs : [],
      };
    } catch {
      return defaultState();
    }
  }

  private save(): void {
    fs.mkdirSync(DATA_ROOT, { recursive: true });
    fs.writeFileSync(STATE_FILE, JSON.stringify(this.state, null, 2), 'utf-8');
  }

  pushLog(msg: string): void {
    const line = `${new Date().toISOString().replace('T', ' ').slice(0, 19)} [INFO] ${msg}`;
    this.runtimeLogs.push(line);
    if (this.runtimeLogs.length > 200) {
      this.runtimeLogs = this.runtimeLogs.slice(-200);
    }
  }

  getRuntimeLogs(limit = 60): string[] {
    return this.runtimeLogs.slice(-limit);
  }

  getEnvAdminPassword(): string {
    return (process.env.NETSHARE_ADMIN_PASSWORD || '').trim();
  }

  needsSetup(): boolean {
    if (this.getEnvAdminPassword().length > 0) return false;
    return this.state.adminUser === null;
  }

  claimAdmin(username: string, password: string): void {
    if (!this.needsSetup()) {
      throw new Error('Administrator account is already configured.');
    }
    const cleanUser = username.trim() || 'admin';
    this.state.adminUser = {
      username: cleanUser,
      passwordHash: hashPasswordScrypt(password),
    };
    this.save();
    this.pushLog(`Admin account '${cleanUser}' claimed`);
  }

  updatePassword(newPassword: string): void {
    const username = this.state.adminUser?.username || 'admin';
    this.state.adminUser = {
      username,
      passwordHash: hashPasswordScrypt(newPassword),
    };
    this.save();
    this.pushLog(`Admin password updated for '${username}'`);
  }

  verifyCredentials(username: string, password: string): boolean {
    const envPass = this.getEnvAdminPassword();
    if (envPass.length > 0) {
      const expectedUser = this.state.adminUser?.username || 'admin';
      if (username === expectedUser) {
        const a = Buffer.from(password);
        const b = Buffer.from(envPass);
        return a.length === b.length && crypto.timingSafeEqual(a, b);
      }
    }
    if (this.state.adminUser && username === this.state.adminUser.username) {
      return verifyPasswordScrypt(password, this.state.adminUser.passwordHash);
    }
    const extraAdmin = this.state.shareUsers.find((u) => u.username === username && u.role === 'admin');
    return extraAdmin ? verifyPasswordScrypt(password, extraAdmin.passwordHash) : false;
  }

  verifyShareCredentials(username: string, password: string): { ok: boolean; role: 'viewer' | 'user' | 'admin' } {
    if (this.verifyCredentials(username, password)) {
      return { ok: true, role: 'admin' };
    }
    const user = this.state.shareUsers.find((u) => u.username === username);
    if (user && verifyPasswordScrypt(password, user.passwordHash)) {
      return { ok: true, role: user.role };
    }
    return { ok: false, role: 'viewer' };
  }

  listShareUsers(): Array<{ username: string; role: 'viewer' | 'user' | 'admin'; createdAt: string }> {
    const list: Array<{ username: string; role: 'viewer' | 'user' | 'admin'; createdAt: string }> = [];
    if (this.state.adminUser) {
      list.push({
        username: this.state.adminUser.username,
        role: 'admin',
        createdAt: 'Primary Admin',
      });
    }
    for (const u of this.state.shareUsers) {
      list.push({ username: u.username, role: u.role, createdAt: u.createdAt });
    }
    return list;
  }

  upsertShareUser(username: string, password: string, role: 'viewer' | 'user' | 'admin'): void {
    const clean = username.trim();
    if (!/^[A-Za-z0-9._-]{2,32}$/.test(clean)) {
      throw new Error('Username must be 2-32 chars (letters, numbers, ., _, -).');
    }
    if (password.length < 4) {
      throw new Error('Password must be at least 4 characters.');
    }
    if (this.state.adminUser && clean === this.state.adminUser.username) {
      this.updatePassword(password);
      return;
    }
    const existingIdx = this.state.shareUsers.findIndex((u) => u.username === clean);
    const record: ShareUser = {
      username: clean,
      passwordHash: hashPasswordScrypt(password),
      role,
      createdAt: new Date().toISOString(),
    };
    if (existingIdx >= 0) {
      this.state.shareUsers[existingIdx] = record;
    } else {
      this.state.shareUsers.push(record);
    }
    this.save();
    this.pushLog(`Access user saved: ${clean} (${role})`);
  }

  deleteShareUser(username: string): boolean {
    if (this.state.adminUser && username === this.state.adminUser.username) {
      throw new Error('Cannot delete the primary administrator.');
    }
    const before = this.state.shareUsers.length;
    this.state.shareUsers = this.state.shareUsers.filter((u) => u.username !== username);
    if (this.state.shareUsers.length !== before) {
      for (const [tok, sess] of this.sessions.entries()) {
        if (sess.username === username) this.sessions.delete(tok);
      }
      this.save();
      this.pushLog(`Access user removed: ${username}`);
      return true;
    }
    return false;
  }

  isRateLimited(ip: string): { limited: boolean; retryAfter: number } {
    const now = Date.now();
    const windowMs = this.state.config.loginRateLimitWindowSec * 1000;
    const list = (this.loginAttempts.get(ip) || []).filter((ts) => now - ts < windowMs);
    this.loginAttempts.set(ip, list);
    if (list.length >= this.state.config.loginRateLimitMax) {
      const retryAfter = Math.max(1, Math.ceil((windowMs - (now - list[0])) / 1000));
      return { limited: true, retryAfter };
    }
    return { limited: false, retryAfter: 0 };
  }

  recordLoginFailure(ip: string): void {
    const now = Date.now();
    const windowMs = this.state.config.loginRateLimitWindowSec * 1000;
    const list = (this.loginAttempts.get(ip) || []).filter((ts) => now - ts < windowMs);
    list.push(now);
    this.loginAttempts.set(ip, list);
  }

  resetRateLimit(ip: string): void {
    this.loginAttempts.delete(ip);
  }

  createSession(username: string, ip: string): { token: string; expiresAt: number } {
    const token = crypto.randomBytes(32).toString('base64url');
    const expiresAt = Date.now() + this.state.config.sessionTtlMinutes * 60 * 1000;
    this.sessions.set(token, { username, ip, expiresAt });
    return { token, expiresAt };
  }

  getSession(token: string): { username: string; ip: string; expiresAt: number } | null {
    const entry = this.sessions.get(token);
    if (!entry) return null;
    if (Date.now() >= entry.expiresAt) {
      this.sessions.delete(token);
      return null;
    }
    return entry;
  }

  deleteSession(token: string): void {
    this.sessions.delete(token);
  }

  getConfig() {
    return this.state.config;
  }

  updateConfig(patch: Partial<PersistedState['config']>) {
    if (patch.sharedDir !== undefined) {
      const resolved = path.resolve(DATA_ROOT, path.basename(patch.sharedDir) || 'NetShare');
      fs.mkdirSync(resolved, { recursive: true });
      this.state.config.sharedDir = resolved;
    }
    if (typeof patch.allowUploads === 'boolean') this.state.config.allowUploads = patch.allowUploads;
    if (typeof patch.maxUploadMb === 'number' && patch.maxUploadMb > 0 && patch.maxUploadMb <= 2048) {
      this.state.config.maxUploadMb = patch.maxUploadMb;
    }
    if (typeof patch.sessionTtlMinutes === 'number' && patch.sessionTtlMinutes >= 5) {
      this.state.config.sessionTtlMinutes = patch.sessionTtlMinutes;
    }
    if (patch.servers) {
      this.state.config.servers = {
        ...this.state.config.servers,
        ...patch.servers,
      };
    }
    this.save();
    this.pushLog('Configuration updated');
    return this.state.config;
  }

  getSharedDir(): string {
    const dir = path.resolve(this.state.config.sharedDir);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  resolveSafePath(requestedPath: string): string {
    const baseDir = this.getSharedDir();
    const cleaned = (requestedPath || '').replace(/^[/\\]+/, '');
    const resolved = path.resolve(baseDir, cleaned);
    if (resolved !== baseDir && !resolved.startsWith(baseDir + path.sep)) {
      throw new Error('Path traversal outside shared directory is forbidden.');
    }
    return resolved;
  }

  recordTransfer(
    protocol: string,
    direction: 'upload' | 'download',
    filename: string,
    bytes: number,
    clientIp: string,
    status = 'completed'
  ): void {
    const record: TransferRecord = {
      id: crypto.randomUUID(),
      protocol,
      direction,
      filename,
      bytes,
      clientIp,
      status,
      createdAt: new Date().toISOString(),
    };
    this.state.transferHistory.unshift(record);
    if (this.state.transferHistory.length > 300) {
      this.state.transferHistory = this.state.transferHistory.slice(0, 300);
    }
    if (direction === 'upload') {
      this.state.bandwidthTotals.totalUploaded += bytes;
      this.sessionUploaded += bytes;
      this.windowUploaded += bytes;
    } else {
      this.state.bandwidthTotals.totalDownloaded += bytes;
      this.sessionDownloaded += bytes;
      this.windowDownloaded += bytes;
    }
    this.save();
    this.pushLog(`${protocol} ${direction}: ${filename} (${bytes} B) from ${clientIp}`);
  }

  listTransfers(protocol = 'all', limit = 100): TransferRecord[] {
    const filtered =
      protocol === 'all'
        ? this.state.transferHistory
        : this.state.transferHistory.filter((t) => t.protocol.toLowerCase() === protocol.toLowerCase());
    return filtered.slice(0, limit);
  }

  logAccess(event: string, clientIp: string, username = '-', detail = ''): void {
    this.state.accessLogs.unshift({
      id: crypto.randomUUID(),
      event,
      username,
      clientIp,
      detail,
      createdAt: new Date().toISOString(),
    });
    if (this.state.accessLogs.length > 200) {
      this.state.accessLogs = this.state.accessLogs.slice(0, 200);
    }
    this.save();
  }

  getAccessLogs(limit = 50): AccessLogRecord[] {
    return this.state.accessLogs.slice(0, limit);
  }

  getBandwidthSample() {
    const now = Date.now();
    const dtSec = Math.max(0.5, (now - this.lastTick) / 1000);
    const uploadBps = Math.round(this.windowUploaded / dtSec);
    const downloadBps = Math.round(this.windowDownloaded / dtSec);
    this.windowUploaded = 0;
    this.windowDownloaded = 0;
    this.lastTick = now;

    this.bwSeries.push({ timestamp: now, uploadBps, downloadBps });
    if (this.bwSeries.length > 40) {
      this.bwSeries = this.bwSeries.slice(-40);
    }

    return {
      uploadBps,
      downloadBps,
      sessionUploaded: this.sessionUploaded,
      sessionDownloaded: this.sessionDownloaded,
      totalUploaded: this.state.bandwidthTotals.totalUploaded,
      totalDownloaded: this.state.bandwidthTotals.totalDownloaded,
      series: this.bwSeries,
    };
  }
}

export const store = new StateStore();
