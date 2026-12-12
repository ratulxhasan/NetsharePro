import 'dotenv/config';
import express, { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import JSZip from 'jszip';
import multer from 'multer';
import path from 'path';
import QRCode from 'qrcode';
import {
  getNetworkSnapshot,
  parsePcapBuffer,
  runDnsLookup,
  runHttpHeaders,
  runPing,
  runSslInspect,
  runTcpTest,
} from './server/network.ts';
import { protocols } from './server/protocols.ts';
import { DATA_ROOT, store, WORKSPACE_ROOT } from './server/store.ts';

const PORT = 3000;
const TERMUX_DIR = path.resolve(WORKSPACE_ROOT, 'NetShare-Pro');

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getClientIp(req: Request): string {
  const remote = req.ip || req.socket.remoteAddress || '127.0.0.1';
  if (remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1') {
    const cfIp = req.headers['cf-connecting-ip'];
    if (typeof cfIp === 'string' && cfIp.trim()) return cfIp.trim();
  }
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  return remote;
}

function parseCookie(req: Request, name: string): string {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0 && part.slice(0, idx).trim() === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return '';
}

function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  const session = token ? store.getSession(token) : null;
  if (!session) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  (req as Request & { user?: string }).user = session.username;
  next();
}

function listDirEntries(relPath = '', search = '') {
  const target = store.resolveSafePath(relPath);
  if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
    throw new Error('Directory not found.');
  }
  const baseDir = store.getSharedDir();
  const query = search.trim().toLowerCase();
  const results: Array<{
    name: string;
    path: string;
    isDir: boolean;
    size: number;
    modified: string;
  }> = [];

  const walk = (dir: string, recursive: boolean) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const stat = fs.statSync(full);
      const rel = path.relative(baseDir, full).replace(/\\/g, '/');
      if (!query || entry.name.toLowerCase().includes(query)) {
        results.push({
          name: entry.name,
          path: rel,
          isDir: entry.isDirectory(),
          size: entry.isDirectory() ? 0 : stat.size,
          modified: stat.mtime.toISOString(),
        });
      }
      if (recursive && entry.isDirectory()) {
        walk(full, true);
      }
    }
  };

  walk(target, Boolean(query));
  results.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  return results;
}

function collectTermuxFiles(dir: string, prefix = ''): Array<{ path: string; size: number }> {
  if (!fs.existsSync(dir)) return [];
  const items: Array<{ path: string; size: number }> = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '__pycache__' || entry.name === '.venv') continue;
    const full = path.join(dir, entry.name);
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      items.push(...collectTermuxFiles(full, rel));
    } else {
      items.push({ path: rel, size: fs.statSync(full).size });
    }
  }
  return items.sort((a, b) => a.path.localeCompare(b.path));
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: false }));

  // Isolate Cloudflare Quick Tunnel traffic strictly to visitor /share portal
  app.use((req, res, next) => {
    const host = String(req.headers.host || '').toLowerCase();
    if (host.endsWith('.trycloudflare.com')) {
      if (req.path === '/' || req.path === '') {
        res.redirect(302, '/share');
        return;
      }
      if (!req.path.startsWith('/share')) {
        res.status(403).send('Public tunnel only exposes authenticated /share file access.');
        return;
      }
    }
    next();
  });

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 256 * 1024 * 1024 },
  });

  // --- Auth Endpoints ---
  app.get('/api/auth/status', (req, res) => {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const session = token ? store.getSession(token) : null;
    res.json({
      needsSetup: store.needsSetup(),
      authenticated: Boolean(session),
      username: session?.username || null,
      envOverride: store.getEnvAdminPassword().length > 0,
    });
  });

  app.post('/api/auth/setup', (req, res) => {
    if (!store.needsSetup()) {
      res.status(403).json({ error: 'Administrator account is already claimed.' });
      return;
    }
    const username = String(req.body?.username || 'admin').trim();
    const password = String(req.body?.password || '');
    if (password.length < 4) {
      res.status(400).json({ error: 'Password must be at least 4 characters.' });
      return;
    }
    store.claimAdmin(username, password);
    const ip = getClientIp(req);
    const session = store.createSession(username || 'admin', ip);
    store.logAccess('admin_setup', ip, username || 'admin', 'First-run admin claimed');
    res.json({ ok: true, token: session.token, username: username || 'admin' });
  });

  app.post('/api/auth/login', (req, res) => {
    const ip = getClientIp(req);
    const rate = store.isRateLimited(ip);
    if (rate.limited) {
      res.status(429).json({ error: `Too many failed attempts. Try again in ${rate.retryAfter}s.` });
      return;
    }
    const username = String(req.body?.username || '').trim();
    const password = String(req.body?.password || '');
    if (!store.verifyCredentials(username, password)) {
      store.recordLoginFailure(ip);
      store.logAccess('login_failed', ip, username || '-', 'Invalid credentials');
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
    }
    store.resetRateLimit(ip);
    const session = store.createSession(username, ip);
    store.logAccess('login_success', ip, username, 'Dashboard authenticated');
    res.json({ ok: true, token: session.token, username });
  });

  app.post('/api/auth/logout', (req, res) => {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (token) store.deleteSession(token);
    res.json({ ok: true });
  });

  // --- Overview & Server Lifecycle ---
  app.get('/api/overview', requireAuth, (_req, res) => {
    res.json({
      servers: protocols.getStatuses(),
      bandwidth: store.getBandwidthSample(),
      network: getNetworkSnapshot(),
      logs: store.getRuntimeLogs(80),
      accessLogs: store.getAccessLogs(30),
      transfers: store.listTransfers('all', 20),
      config: store.getConfig(),
    });
  });

  app.post('/api/servers/:name/:action', requireAuth, async (req, res) => {
    const name = String(req.params.name || '').toLowerCase();
    const action = String(req.params.action || '').toLowerCase();
    try {
      if (name === 'all' && action === 'start') {
        await protocols.startAll();
      } else if (name === 'all' && action === 'stop') {
        protocols.stopAll();
      } else if (name === 'http') {
        if (action === 'start') protocols.startHttp();
        else if (action === 'stop') protocols.stopHttp();
        else if (action === 'restart') {
          protocols.stopHttp();
          protocols.startHttp();
        }
      } else if (name === 'ftp') {
        if (action === 'start') await protocols.startFtp();
        else if (action === 'stop') protocols.stopFtp();
        else if (action === 'restart') {
          protocols.stopFtp();
          await protocols.startFtp();
        }
      } else if (name === 'sftp') {
        if (action === 'start') await protocols.startSftp();
        else if (action === 'stop') protocols.stopSftp();
        else if (action === 'restart') {
          protocols.stopSftp();
          await protocols.startSftp();
        }
      } else if (name === 'webdav') {
        if (action === 'start') protocols.startWebdav();
        else if (action === 'stop') protocols.stopWebdav();
        else if (action === 'restart') {
          protocols.stopWebdav();
          protocols.startWebdav();
        }
      } else if (name === 'tunnel') {
        if (action === 'start') {
          const result = await protocols.startTunnel();
          res.json({ ok: !result.error, ...result, servers: protocols.getStatuses() });
          return;
        }
        if (action === 'stop') protocols.stopTunnel();
      } else {
        res.status(400).json({ error: 'Unknown server target.' });
        return;
      }
      res.json({ ok: true, servers: protocols.getStatuses() });
    } catch (err: unknown) {
      res.status(400).json({ error: (err as Error).message, servers: protocols.getStatuses() });
    }
  });

  app.patch('/api/servers/:name/config', requireAuth, (req, res) => {
    const name = String(req.params.name || '').toLowerCase();
    const cfg = store.getConfig();
    const port = Number(req.body?.port);
    if (port && (!Number.isInteger(port) || port < 1024 || port > 65535)) {
      res.status(400).json({ error: 'Non-root ports must be between 1024 and 65535.' });
      return;
    }
    const nextServers = { ...cfg.servers };
    if (name === 'http') {
      nextServers.http = {
        ...nextServers.http,
        ...(port ? { port } : {}),
        ...(typeof req.body?.requireAuth === 'boolean' ? { requireAuth: req.body.requireAuth } : {}),
      };
    } else if (name === 'ftp') {
      nextServers.ftp = {
        ...nextServers.ftp,
        ...(port ? { port } : {}),
      };
    } else if (name === 'sftp') {
      nextServers.sftp = {
        ...nextServers.sftp,
        ...(port ? { port } : {}),
      };
    } else if (name === 'webdav') {
      nextServers.webdav = {
        ...nextServers.webdav,
        ...(port ? { port } : {}),
        ...(typeof req.body?.requireAuth === 'boolean' ? { requireAuth: req.body.requireAuth } : {}),
      };
    } else {
      res.status(400).json({ error: 'Invalid server name.' });
      return;
    }
    const updated = store.updateConfig({ servers: nextServers });
    res.json({ ok: true, config: updated, servers: protocols.getStatuses() });
  });

  // --- Confined File Manager ---
  app.get('/api/files', requireAuth, (req, res) => {
    try {
      const rel = String(req.query.path || '');
      const q = String(req.query.q || '');
      res.json({
        items: listDirEntries(rel, q),
        sharedDir: store.getSharedDir(),
        currentPath: rel,
      });
    } catch (err: unknown) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/files/folder', requireAuth, (req, res) => {
    try {
      const relParent = String(req.body?.path || '');
      const folderName = path.basename(String(req.body?.name || '').trim());
      if (!folderName || folderName === '.' || folderName === '..') {
        res.status(400).json({ error: 'Invalid folder name.' });
        return;
      }
      const target = store.resolveSafePath(relParent ? `${relParent}/${folderName}` : folderName);
      fs.mkdirSync(target, { recursive: true });
      store.pushLog(`Folder created: ${folderName}`);
      res.json({ ok: true });
    } catch (err: unknown) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/files/upload', requireAuth, upload.single('file'), (req, res) => {
    try {
      const cfg = store.getConfig();
      if (!cfg.allowUploads) {
        res.status(403).json({ error: 'File uploads are disabled in Settings.' });
        return;
      }
      if (!req.file) {
        res.status(400).json({ error: 'No file provided.' });
        return;
      }
      const maxBytes = cfg.maxUploadMb * 1024 * 1024;
      if (req.file.size > maxBytes) {
        res.status(400).json({ error: `File exceeds max upload limit of ${cfg.maxUploadMb} MB.` });
        return;
      }
      const relDir = String(req.body?.path || '');
      const safeName = path.basename(req.file.originalname).trim();
      if (!safeName || safeName === '.' || safeName === '..') {
        res.status(400).json({ error: 'Invalid filename.' });
        return;
      }
      const dirFull = store.resolveSafePath(relDir);
      fs.mkdirSync(dirFull, { recursive: true });
      const fileFull = store.resolveSafePath(relDir ? `${relDir}/${safeName}` : safeName);
      fs.writeFileSync(fileFull, req.file.buffer);
      store.recordTransfer('Dashboard', 'upload', safeName, req.file.size, getClientIp(req));
      res.json({ ok: true, filename: safeName, size: req.file.size });
    } catch (err: unknown) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/files/download', requireAuth, (req, res) => {
    try {
      const rel = String(req.query.path || '');
      const full = store.resolveSafePath(rel);
      if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
        res.status(404).json({ error: 'File not found.' });
        return;
      }
      const size = fs.statSync(full).size;
      store.recordTransfer('Dashboard', 'download', path.basename(full), size, getClientIp(req));
      res.download(full, path.basename(full));
    } catch (err: unknown) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/files/rename', requireAuth, (req, res) => {
    try {
      const relPath = String(req.body?.path || '');
      const newName = path.basename(String(req.body?.newName || '').trim());
      if (!newName || newName === '.' || newName === '..') {
        res.status(400).json({ error: 'Invalid new name.' });
        return;
      }
      const source = store.resolveSafePath(relPath);
      if (!fs.existsSync(source)) {
        res.status(404).json({ error: 'Item not found.' });
        return;
      }
      const parentRel = path.relative(store.getSharedDir(), path.dirname(source)).replace(/\\/g, '/');
      const dest = store.resolveSafePath(parentRel && parentRel !== '.' ? `${parentRel}/${newName}` : newName);
      fs.renameSync(source, dest);
      store.pushLog(`Renamed '${path.basename(source)}' -> '${newName}'`);
      res.json({ ok: true });
    } catch (err: unknown) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/files', requireAuth, (req, res) => {
    try {
      const relPath = String(req.query.path || '');
      const target = store.resolveSafePath(relPath);
      if (target === store.getSharedDir()) {
        res.status(403).json({ error: 'Cannot delete root shared directory.' });
        return;
      }
      if (!fs.existsSync(target)) {
        res.status(404).json({ error: 'Path not found.' });
        return;
      }
      fs.rmSync(target, { recursive: true, force: true });
      store.pushLog(`Deleted '${relPath}'`);
      res.json({ ok: true });
    } catch (err: unknown) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // --- Network Monitor & Analyzer ---
  app.get('/api/network/monitor', requireAuth, (_req, res) => {
    res.json(getNetworkSnapshot());
  });

  app.post('/api/analyzer/dns', requireAuth, async (req, res) => {
    try {
      res.json(await runDnsLookup(String(req.body?.domain || '')));
    } catch (err: unknown) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/analyzer/ping', requireAuth, async (req, res) => {
    try {
      res.json(await runPing(String(req.body?.host || ''), Number(req.body?.count || 4)));
    } catch (err: unknown) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/analyzer/headers', requireAuth, async (req, res) => {
    try {
      res.json(await runHttpHeaders(String(req.body?.url || '')));
    } catch (err: unknown) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/analyzer/ssl', requireAuth, async (req, res) => {
    try {
      res.json(await runSslInspect(String(req.body?.host || ''), Number(req.body?.port || 443)));
    } catch (err: unknown) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/analyzer/tcp', requireAuth, async (req, res) => {
    try {
      res.json(await runTcpTest(String(req.body?.host || ''), Number(req.body?.port || 443)));
    } catch (err: unknown) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/analyzer/pcap', requireAuth, upload.single('pcap'), (req, res) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: 'Please upload a .pcap capture file.' });
        return;
      }
      res.json(parsePcapBuffer(req.file.buffer));
    } catch (err: unknown) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/analyzer/sample-pcap', requireAuth, (_req, res) => {
    // Generate a valid minimal libpcap capture buffer for testing the non-root PCAP parser
    const globalHdr = Buffer.alloc(24);
    globalHdr.writeUInt32LE(0xa1b2c3d4, 0);
    globalHdr.writeUInt16LE(2, 4);
    globalHdr.writeUInt16LE(4, 6);
    globalHdr.writeUInt32LE(65535, 16);
    globalHdr.writeUInt32LE(1, 20);

    const makePacket = (proto: number, src: [number, number, number, number], dst: [number, number, number, number], ts: number) => {
      const eth = Buffer.alloc(14);
      eth[12] = 0x08;
      eth[13] = 0x00;
      const ip = Buffer.alloc(20);
      ip[0] = 0x45;
      ip[9] = proto;
      src.forEach((b, i) => (ip[12 + i] = b));
      dst.forEach((b, i) => (ip[16 + i] = b));
      const payload = Buffer.concat([eth, ip]);
      const hdr = Buffer.alloc(16);
      hdr.writeUInt32LE(ts, 0);
      hdr.writeUInt32LE(120000, 4);
      hdr.writeUInt32LE(payload.length, 8);
      hdr.writeUInt32LE(payload.length, 12);
      return Buffer.concat([hdr, payload]);
    };

    const full = Buffer.concat([
      globalHdr,
      makePacket(6, [192, 168, 1, 24], [93, 184, 216, 34], 1765400001),
      makePacket(17, [192, 168, 1, 24], [8, 8, 8, 8], 1765400002),
      makePacket(6, [93, 184, 216, 34], [192, 168, 1, 24], 1765400003),
      makePacket(1, [192, 168, 1, 24], [192, 168, 1, 1], 1765400004),
    ]);
    res.setHeader('Content-Type', 'application/vnd.tcpdump.pcap');
    res.setHeader('Content-Disposition', 'attachment; filename="netshare-sample.pcap"');
    res.send(full);
  });

  // --- Bandwidth, History, Logs, QR, Settings ---
  app.get('/api/bandwidth', requireAuth, (_req, res) => {
    res.json(store.getBandwidthSample());
  });

  app.get('/api/history', requireAuth, (req, res) => {
    const protocol = String(req.query.protocol || 'all');
    res.json({ items: store.listTransfers(protocol, 150) });
  });

  app.get('/api/logs', requireAuth, (_req, res) => {
    res.json({ runtimeLogs: store.getRuntimeLogs(100), accessLogs: store.getAccessLogs(50) });
  });

  app.get('/api/qr', requireAuth, async (req, res) => {
    try {
      const targetUrl = String(req.query.url || '').trim();
      if (!targetUrl) {
        res.status(400).json({ error: 'Missing url parameter.' });
        return;
      }
      const dataUrl = await QRCode.toDataURL(targetUrl, {
        width: 240,
        margin: 2,
        color: { dark: '#0F172A', light: '#FFFFFF' },
      });
      res.json({ dataUrl });
    } catch (err: unknown) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/settings', requireAuth, (_req, res) => {
    res.json({
      config: store.getConfig(),
      dataRoot: DATA_ROOT,
      envPasswordActive: store.getEnvAdminPassword().length > 0,
    });
  });

  app.patch('/api/settings', requireAuth, (req, res) => {
    try {
      const updated = store.updateConfig(req.body || {});
      res.json({ ok: true, config: updated });
    } catch (err: unknown) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/settings/password', requireAuth, (req, res) => {
    if (store.getEnvAdminPassword().length > 0) {
      res.status(400).json({ error: 'Password is managed via NETSHARE_ADMIN_PASSWORD environment secret.' });
      return;
    }
    const newPass = String(req.body?.newPassword || '');
    if (newPass.length < 4) {
      res.status(400).json({ error: 'Password must be at least 4 characters.' });
      return;
    }
    store.updatePassword(newPass);
    res.json({ ok: true });
  });

  app.get('/api/users', requireAuth, (req, res) => {
    const currentUser = (req as Request & { user?: string }).user || '';
    res.json({
      users: store.listShareUsers(),
      currentUser,
    });
  });

  app.post('/api/users', requireAuth, (req, res) => {
    try {
      const username = String(req.body?.username || '');
      const password = String(req.body?.password || '');
      const rawRole = String(req.body?.role || 'viewer').toLowerCase();
      const role: 'viewer' | 'user' | 'admin' =
        rawRole === 'admin' ? 'admin' : rawRole === 'user' ? 'user' : 'viewer';
      store.upsertShareUser(username, password, role);
      res.json({ ok: true, users: store.listShareUsers() });
    } catch (err: unknown) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/users/:username', requireAuth, (req, res) => {
    try {
      const target = String(req.params.username || '').trim();
      const currentUser = (req as Request & { user?: string }).user || '';
      if (target === currentUser) {
        res.status(400).json({ error: 'Cannot remove the currently signed-in account.' });
        return;
      }
      store.deleteShareUser(target);
      res.json({ ok: true, users: store.listShareUsers() });
    } catch (err: unknown) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // --- Termux Python Suite Browser & ZIP Export ---
  app.get('/api/termux/files', requireAuth, (req, res) => {
    const files = collectTermuxFiles(TERMUX_DIR);
    const requested = String(req.query.file || '').trim();
    if (!requested) {
      res.json({ files });
      return;
    }
    const cleaned = requested.replace(/^[/\\]+/, '');
    const resolved = path.resolve(TERMUX_DIR, cleaned);
    if (!resolved.startsWith(TERMUX_DIR + path.sep) || !fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      res.status(404).json({ error: 'Source file not found.' });
      return;
    }
    res.json({
      path: cleaned,
      content: fs.readFileSync(resolved, 'utf-8'),
      files,
    });
  });

  app.get('/api/termux/download-zip', requireAuth, async (_req, res) => {
    const zip = new JSZip();
    const files = collectTermuxFiles(TERMUX_DIR);
    for (const item of files) {
      const full = path.join(TERMUX_DIR, item.path);
      zip.file(`NetShare-Pro/${item.path}`, fs.readFileSync(full));
    }
    const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="NetShare-Pro-v1.0.0.zip"');
    res.send(buffer);
  });

  // --- Interactive CLI Command Bridge ---
  app.post('/api/cli/exec', requireAuth, async (req, res) => {
    const cmd = String(req.body?.command || '').trim();
    const lower = cmd.toLowerCase();
    try {
      if (lower === 'help' || lower === 'menu' || cmd === '') {
        res.json({
          output: [
            'NETSHARE PRO v1.0.0 — Interactive Termux CLI',
            '1. ftp start|stop|status       8. analyzer dns <domain>',
            '2. sftp start|stop|status      9. bandwidth',
            '3. http start|stop|status     10. history',
            '4. webdav start|stop|status   11. dashboard',
            '5. tunnel start|stop|status   12. settings',
            '6. files ls [path]            13. servers start-all|stop-all|status',
            '7. netinfo                    14. logs',
          ].join('\n'),
        });
        return;
      }
      if (lower === '13' || lower === 'servers status' || lower === 'status') {
        const st = protocols.getStatuses();
        res.json({
          output: [
            `HTTP   : ${st.http.running ? 'RUNNING' : 'STOPPED'} (port ${st.http.port}, endpoint /share)`,
            `FTP    : ${st.ftp.running ? 'RUNNING' : 'STOPPED'} (port ${st.ftp.port}, LAN only)`,
            `SFTP   : ${st.sftp.running ? 'RUNNING' : 'STOPPED'} (port ${st.sftp.port})`,
            `WebDAV : ${st.webdav.running ? 'RUNNING' : 'STOPPED'} (port ${st.webdav.port}, endpoint /webdav)`,
            `Tunnel : ${st.tunnel.running ? 'ACTIVE' : 'OFF'} (${st.tunnel.publicUrl || 'No public URL'})`,
          ].join('\n'),
        });
        return;
      }
      if (lower === 'servers start-all') {
        await protocols.startAll();
        res.json({ output: 'All LAN servers started.' });
        return;
      }
      if (lower === 'servers stop-all') {
        protocols.stopAll();
        res.json({ output: 'All servers and public tunnel stopped.' });
        return;
      }
      if (lower === 'ftp start') {
        await protocols.startFtp();
        res.json({ output: `FTP server started on port ${store.getConfig().servers.ftp.port}.` });
        return;
      }
      if (lower === 'ftp stop') {
        protocols.stopFtp();
        res.json({ output: 'FTP server stopped.' });
        return;
      }
      if (lower === 'sftp start') {
        await protocols.startSftp();
        res.json({ output: `SFTP server started on port ${store.getConfig().servers.sftp.port}.` });
        return;
      }
      if (lower === 'sftp stop') {
        protocols.stopSftp();
        res.json({ output: 'SFTP server stopped.' });
        return;
      }
      if (lower === 'http start') {
        protocols.startHttp();
        res.json({ output: 'HTTP File Sharing enabled at /share.' });
        return;
      }
      if (lower === 'http stop') {
        protocols.stopHttp();
        res.json({ output: 'HTTP File Sharing stopped.' });
        return;
      }
      if (lower === 'webdav start') {
        protocols.startWebdav();
        res.json({ output: 'WebDAV endpoint enabled at /webdav.' });
        return;
      }
      if (lower === 'webdav stop') {
        protocols.stopWebdav();
        res.json({ output: 'WebDAV endpoint stopped.' });
        return;
      }
      if (lower === 'tunnel start') {
        const result = await protocols.startTunnel();
        res.json({ output: result.publicUrl ? `Tunnel URL: ${result.publicUrl}` : result.error || 'Tunnel failed.' });
        return;
      }
      if (lower === 'tunnel stop') {
        protocols.stopTunnel();
        res.json({ output: 'Cloudflare Quick Tunnel stopped.' });
        return;
      }
      if (lower.startsWith('files ls')) {
        const rel = cmd.slice(8).trim();
        const items = listDirEntries(rel);
        res.json({
          output: items.length
            ? items.map((i) => `${i.isDir ? '[DIR] ' : '[FILE]'} ${i.name.padEnd(28)} ${i.size} B`).join('\n')
            : '(empty directory)',
        });
        return;
      }
      if (lower === 'netinfo' || lower === '7') {
        const snap = getNetworkSnapshot();
        res.json({
          output: `Local IP: ${snap.localIp}\nGateway : ${snap.gateway}\nDNS     : ${snap.dnsServers.join(', ') || 'N/A'}\nHost    : ${snap.environment.hostname} (${snap.environment.os} ${snap.environment.machine})`,
        });
        return;
      }
      if (lower.startsWith('analyzer dns ')) {
        const domain = cmd.slice(13).trim();
        const result = await runDnsLookup(domain);
        res.json({ output: JSON.stringify(result, null, 2) });
        return;
      }
      if (lower === 'bandwidth' || lower === '9') {
        const bw = store.getBandwidthSample();
        res.json({
          output: `Upload Speed: ${bw.uploadBps} B/s\nDownload Speed: ${bw.downloadBps} B/s\nTotal Up: ${bw.totalUploaded} B\nTotal Down: ${bw.totalDownloaded} B`,
        });
        return;
      }
      if (lower === 'history' || lower === '10') {
        const rows = store.listTransfers('all', 10);
        res.json({
          output: rows.length
            ? rows.map((r) => `${r.createdAt.slice(11, 19)} ${r.protocol.padEnd(9)} ${r.direction.padEnd(8)} ${r.filename} (${r.bytes} B)`).join('\n')
            : 'No transfers recorded yet.',
        });
        return;
      }
      if (lower === 'logs' || lower === '14') {
        res.json({ output: store.getRuntimeLogs(25).join('\n') || 'No logs yet.' });
        return;
      }
      res.json({ output: `Unknown command '${cmd}'. Type 'help' for available NetShare Pro commands.` });
    } catch (err: unknown) {
      res.json({ output: `Error: ${(err as Error).message}` });
    }
  });

  // --- Browser HTTP File Sharing Portal (/share) ---
  function renderShareLogin(errorMsg = '', nextUrl = '/share', status = 200): string {
    const errHtml = errorMsg ? `<div class="err">${escapeHtml(errorMsg)}</div>` : '';
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>NetShare Pro — Sign In</title>
<style>*{box-sizing:border-box}body{font-family:system-ui,-apple-system,sans-serif;background:#090d16;color:#f1f5f9;margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:18px}
.card{width:100%;max-width:380px;background:#111827;border:1px solid #1e293b;border-radius:14px;padding:24px}
h1{font-size:1.2rem;margin:0 0 6px}.sub{font-size:.82rem;color:#94a3b8;margin-bottom:18px}
label{display:block;font-size:.8rem;color:#94a3b8;margin-bottom:12px}
input{width:100%;margin-top:6px;padding:10px 12px;border-radius:8px;border:1px solid #334155;background:#090d16;color:#f8fafc;font-size:.92rem}
button{width:100%;padding:11px;border-radius:8px;border:0;background:#4f46e5;color:#fff;font-weight:600;font-size:.92rem;cursor:pointer;margin-top:4px}
.err{background:#450a0a;border:1px solid #991b1b;color:#fca5a5;padding:9px 11px;border-radius:8px;font-size:.82rem;margin-bottom:14px}</style></head><body>
<div class="card"><h1>NetShare Pro · File Access</h1><div class="sub">Sign in with your authorized username and password to view and download shared files.</div>${errHtml}
<form method="post" action="/share/login"><input type="hidden" name="next" value="${escapeHtml(nextUrl)}">
<label>Username<input type="text" name="username" autocomplete="username" required autofocus></label>
<label>Password<input type="password" name="password" autocomplete="current-password" required></label>
<button type="submit">Sign In</button></form></div></body></html>`;
  }

  function authenticateShare(req: Request, res: Response): string | null {
    const cookieToken = parseCookie(req, 'ns_share_token');
    if (cookieToken) {
      const sess = store.getSession(cookieToken);
      if (sess) return sess.username;
    }

    const authHeader = req.headers.authorization || '';
    if (authHeader.startsWith('Basic ')) {
      const decoded = Buffer.from(authHeader.slice(6), 'base64').toString('utf-8');
      const idx = decoded.indexOf(':');
      const user = (idx >= 0 ? decoded.slice(0, idx) : '').trim();
      const pass = idx >= 0 ? decoded.slice(idx + 1) : '';
      const ip = getClientIp(req);
      const rate = store.isRateLimited(ip);
      if (rate.limited) {
        res.status(429).send(`Too many failed attempts. Retry in ${rate.retryAfter}s.`);
        return null;
      }
      const shareCheck = store.verifyShareCredentials(user, pass);
      if (!shareCheck.ok) {
        store.recordLoginFailure(ip);
        store.logAccess('share_auth_failed', ip, user, 'Invalid Basic auth');
        res.setHeader('WWW-Authenticate', 'Basic realm="NetShare Pro File Share"');
        res.status(401).send('Invalid credentials.');
        return null;
      }
      store.resetRateLimit(ip);
      return user;
    }

    const accept = String(req.headers.accept || '');
    if (accept.includes('text/html')) {
      const nextUrl = req.originalUrl && req.originalUrl.startsWith('/share') ? req.originalUrl : '/share';
      res.status(401).send(renderShareLogin('', nextUrl, 401));
      return null;
    }
    res.setHeader('WWW-Authenticate', 'Basic realm="NetShare Pro File Share"');
    res.status(401).send('Authentication required.');
    return null;
  }

  function checkBasicAuth(req: Request, res: Response): string | null {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Basic ')) {
      res.setHeader('WWW-Authenticate', 'Basic realm="NetShare Pro File Share"');
      res.status(401).send('Authentication required.');
      return null;
    }
    const decoded = Buffer.from(authHeader.slice(6), 'base64').toString('utf-8');
    const idx = decoded.indexOf(':');
    const user = (idx >= 0 ? decoded.slice(0, idx) : '').trim();
    const pass = idx >= 0 ? decoded.slice(idx + 1) : '';
    const ip = getClientIp(req);
    const rate = store.isRateLimited(ip);
    if (rate.limited) {
      res.status(429).send(`Too many failed attempts. Retry in ${rate.retryAfter}s.`);
      return null;
    }
    const shareCheck = store.verifyShareCredentials(user, pass);
    if (!shareCheck.ok) {
      store.recordLoginFailure(ip);
      store.logAccess('share_auth_failed', ip, user, 'Invalid Basic auth');
      res.setHeader('WWW-Authenticate', 'Basic realm="NetShare Pro File Share"');
      res.status(401).send('Invalid credentials.');
      return null;
    }
    store.resetRateLimit(ip);
    return user;
  }

  app.get('/share/login', (req, res) => {
    const nextUrl = String(req.query.next || '/share');
    const safeNext = nextUrl.startsWith('/share') && !nextUrl.startsWith('//') ? nextUrl : '/share';
    res.send(renderShareLogin('', safeNext, 200));
  });

  app.post('/share/login', (req, res) => {
    const ip = getClientIp(req);
    const nextRaw = String(req.body?.next || '/share');
    const safeNext = nextRaw.startsWith('/share') && !nextRaw.startsWith('//') ? nextRaw : '/share';
    const rate = store.isRateLimited(ip);
    if (rate.limited) {
      res.status(429).send(renderShareLogin(`Too many failed attempts. Retry in ${rate.retryAfter}s.`, safeNext, 429));
      return;
    }
    const user = String(req.body?.username || '').trim();
    const pass = String(req.body?.password || '');
    const shareCheck = store.verifyShareCredentials(user, pass);
    if (!shareCheck.ok) {
      store.recordLoginFailure(ip);
      store.logAccess('share_auth_failed', ip, user, 'Invalid portal login');
      res.status(401).send(renderShareLogin('Invalid username or password.', safeNext, 401));
      return;
    }
    store.resetRateLimit(ip);
    const sess = store.createSession(user, ip);
    store.logAccess('share_login', ip, user, `Portal login (${shareCheck.role})`);
    res.cookie('ns_share_token', sess.token, { httpOnly: true, sameSite: 'lax' });
    res.redirect(303, safeNext);
  });

  app.get('/share/logout', (req, res) => {
    const token = parseCookie(req, 'ns_share_token');
    if (token) store.deleteSession(token);
    res.clearCookie('ns_share_token');
    res.redirect(303, '/share/login');
  });

  app.get('/share', (req, res) => {
    if (!protocols.isHttpEnabled()) {
      res.status(503).send('HTTP File Sharing Server is currently stopped.');
      return;
    }
    const cfg = store.getConfig();
    let activeUser = 'visitor';
    if (cfg.servers.http.requireAuth) {
      const user = authenticateShare(req, res);
      if (!user) return;
      activeUser = user;
    }
    const rel = String(req.query.path || '');
    const q = String(req.query.q || '');
    const media = String(req.query.media || 'all').toLowerCase();
    const isPhoto = (n: string) => /\.(jpg|jpeg|png|gif|webp|heic|heif|bmp|avif)$/i.test(n);
    const isVideo = (n: string) => /\.(mp4|mkv|mov|webm|avi|3gp|m4v)$/i.test(n);
    const isAudio = (n: string) => /\.(mp3|m4a|wav|ogg|flac|aac|opus)$/i.test(n);
    try {
      const allItems = listDirEntries(rel, q);
      const items =
        media === 'all'
          ? allItems
          : allItems.filter((it) => {
              if (it.isDir) return false;
              if (media === 'photo') return isPhoto(it.name);
              if (media === 'video') return isVideo(it.name);
              if (media === 'audio') return isAudio(it.name);
              return true;
            });

      const rows = items
        .map((it) => {
          const safeName = escapeHtml(it.name);
          const enc = encodeURIComponent(it.path);
          const size = it.isDir ? 'Folder' : `${it.size.toLocaleString()} B`;
          if (it.isDir) {
            return `<tr><td><a href="/share?path=${enc}&media=${encodeURIComponent(media)}">📁 ${safeName}</a></td><td>${size}</td><td>${escapeHtml(it.modified.slice(0, 19).replace('T', ' '))}</td><td style="text-align:right"><a class="btn-link" href="/share?path=${enc}">Open</a></td></tr>`;
          }
          const isMedia = isPhoto(it.name) || isVideo(it.name) || isAudio(it.name);
          const icon = isPhoto(it.name) ? '🖼️' : isVideo(it.name) ? '🎬' : isAudio(it.name) ? '🎵' : '📄';
          const previewBtn = isMedia ? `<a class="btn-link" href="/share/preview?path=${enc}" target="_blank">View</a> ` : '';
          return `<tr><td><a href="/share/download?path=${enc}">${icon} ${safeName}</a></td><td>${size}</td><td>${escapeHtml(it.modified.slice(0, 19).replace('T', ' '))}</td><td style="text-align:right;white-space:nowrap">${previewBtn}<a class="btn-dl" href="/share/download?path=${enc}">Download</a></td></tr>`;
        })
        .join('');

      const tabs = [
        ['all', 'All Files'],
        ['photo', 'Photos'],
        ['video', 'Videos'],
        ['audio', 'Audio'],
      ]
        .map(
          ([k, label]) =>
            `<a class="tab ${media === k ? 'active' : ''}" href="/share?path=${encodeURIComponent(rel)}&media=${k}&q=${encodeURIComponent(q)}">${label}</a>`
        )
        .join('');

      const logoutBtn = cfg.servers.http.requireAuth ? `<a class="btn-link" href="/share/logout">Sign Out</a>` : '';

      res.send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>NetShare Pro — Shared Media & Files</title>
<style>body{font-family:system-ui,sans-serif;background:#090d16;color:#f1f5f9;margin:0;padding:20px}
.wrap{max-width:960px;margin:0 auto}.hdr{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
.sub{font-size:13px;color:#94a3b8;margin-top:4px}.bar{display:flex;gap:10px;flex-wrap:wrap;margin:14px 0}
.tabs{display:flex;gap:6px;flex-wrap:wrap;margin:12px 0}.tab{padding:7px 12px;border-radius:8px;background:#111827;border:1px solid #1e293b;color:#94a3b8;font-size:13px}.tab.active{background:#4f46e5;border-color:#4f46e5;color:#fff}
input,button{padding:9px 12px;border-radius:8px;border:1px solid #334155;background:#111827;color:#f1f5f9}
button{background:#4f46e5;border-color:#4f46e5;cursor:pointer;font-weight:600}
table{width:100%;border-collapse:collapse;background:#111827;border:1px solid #1e293b}
th,td{padding:11px 14px;border-bottom:1px solid #1e293b;text-align:left;font-size:14px}
a{color:#818cf8;text-decoration:none}.btn-dl{padding:5px 10px;background:#4f46e5;color:#fff;border-radius:6px;font-size:12px}.btn-link{padding:5px 10px;background:#1e293b;color:#e2e8f0;border-radius:6px;font-size:12px}</style></head><body><div class="wrap">
<div class="hdr"><div><h1>NetShare Pro · Shared Media & Files</h1><div class="sub">Signed in as <strong>${escapeHtml(activeUser)}</strong></div></div>${logoutBtn}</div>
<div class="tabs">${tabs}</div>
<div class="bar"><form method="get" action="/share" style="display:flex;gap:8px"><input type="hidden" name="path" value="${escapeHtml(rel)}"><input type="hidden" name="media" value="${escapeHtml(media)}">
<input type="search" name="q" value="${escapeHtml(q)}" placeholder="Search photos, videos, files..."><button type="submit">Search</button></form></div>
<table><thead><tr><th>Name</th><th>Size</th><th>Modified</th><th style="text-align:right">Action</th></tr></thead><tbody>${rows || '<tr><td colspan="4">Empty folder</td></tr>'}</tbody></table>
</div></body></html>`);
    } catch (err: unknown) {
      res.status(400).send(escapeHtml((err as Error).message));
    }
  });

  app.get('/share/preview', (req, res) => {
    if (!protocols.isHttpEnabled()) {
      res.status(503).send('HTTP File Sharing Server is stopped.');
      return;
    }
    if (store.getConfig().servers.http.requireAuth) {
      const user = authenticateShare(req, res);
      if (!user) return;
    }
    try {
      const full = store.resolveSafePath(String(req.query.path || ''));
      if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
        res.status(404).send('File not found.');
        return;
      }
      res.sendFile(full);
    } catch (err: unknown) {
      res.status(400).send(escapeHtml((err as Error).message));
    }
  });

  app.get('/share/download', (req, res) => {
    if (!protocols.isHttpEnabled()) {
      res.status(503).send('HTTP File Sharing Server is stopped.');
      return;
    }
    if (store.getConfig().servers.http.requireAuth) {
      const user = authenticateShare(req, res);
      if (!user) return;
    }
    try {
      const full = store.resolveSafePath(String(req.query.path || ''));
      if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
        res.status(404).send('File not found.');
        return;
      }
      store.recordTransfer('HTTP', 'download', path.basename(full), fs.statSync(full).size, getClientIp(req));
      res.download(full, path.basename(full));
    } catch (err: unknown) {
      res.status(400).send(escapeHtml((err as Error).message));
    }
  });

  // --- WebDAV Endpoint (/webdav) ---
  app.all(['/webdav', '/webdav/*'], (req, res) => {
    if (!protocols.isWebdavEnabled()) {
      res.status(503).send('WebDAV Server is currently stopped.');
      return;
    }
    if (store.getConfig().servers.webdav.requireAuth) {
      const user = checkBasicAuth(req, res);
      if (!user) return;
    }
    const rel = req.path.replace(/^\/webdav\/?/, '');
    if (req.method === 'OPTIONS') {
      res.setHeader('DAV', '1, 2');
      res.setHeader('Allow', 'OPTIONS, PROPFIND, GET, PUT, DELETE, MKCOL');
      res.status(200).end();
      return;
    }
    try {
      const target = store.resolveSafePath(decodeURIComponent(rel));
      if (req.method === 'PROPFIND') {
        if (!fs.existsSync(target)) {
          res.status(404).end();
          return;
        }
        const entries = fs.statSync(target).isDirectory()
          ? fs.readdirSync(target).map((name) => path.join(target, name))
          : [target];
        const responses = entries
          .map((item) => {
            const st = fs.statSync(item);
            const itemRel = path.relative(store.getSharedDir(), item).replace(/\\/g, '/');
            const href = `/webdav/${itemRel.split('/').map(encodeURIComponent).join('/')}`;
            return `<D:response><D:href>${href}</D:href><D:propstat><D:prop><D:displayname>${escapeHtml(path.basename(item))}</D:displayname><D:getcontentlength>${st.size}</D:getcontentlength>${st.isDirectory() ? '<D:resourcetype><D:collection/></D:resourcetype>' : '<D:resourcetype/>'}</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`;
          })
          .join('');
        res.setHeader('Content-Type', 'application/xml; charset=utf-8');
        res.status(207).send(`<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">${responses}</D:multistatus>`);
        return;
      }
      if (req.method === 'GET') {
        if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
          res.status(404).end();
          return;
        }
        store.recordTransfer('WebDAV', 'download', path.basename(target), fs.statSync(target).size, getClientIp(req));
        res.sendFile(target);
        return;
      }
      if (req.method === 'MKCOL') {
        fs.mkdirSync(target, { recursive: true });
        res.status(201).end();
        return;
      }
      if (req.method === 'DELETE') {
        fs.rmSync(target, { recursive: true, force: true });
        res.status(204).end();
        return;
      }
      if (req.method === 'PUT') {
        const chunks: Buffer[] = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          const buf = Buffer.concat(chunks);
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.writeFileSync(target, buf);
          store.recordTransfer('WebDAV', 'upload', path.basename(target), buf.length, getClientIp(req));
          res.status(201).end();
        });
        return;
      }
      res.status(405).end();
    } catch (err: unknown) {
      res.status(400).send(escapeHtml((err as Error).message));
    }
  });

  // --- Vite Dev Middleware or Static Dist ---
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(WORKSPACE_ROOT, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`NetShare Pro running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
