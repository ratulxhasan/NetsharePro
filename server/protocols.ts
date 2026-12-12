import { ChildProcess, execFileSync, spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import net from 'net';
import path from 'path';
import { store } from './store.ts';

export interface ProtocolStatus {
  name: string;
  running: boolean;
  host: string;
  port: number;
  uptimeSec: number;
  note?: string;
}

class ProtocolManager {
  private httpEnabled = true;
  private httpStartedAt: number | null = Date.now();
  private webdavEnabled = false;
  private webdavStartedAt: number | null = null;
  private sftpEnabled = false;
  private sftpStartedAt: number | null = null;
  private sftpSocket: net.Server | null = null;

  private ftpServer: net.Server | null = null;
  private ftpRunning = false;
  private ftpStartedAt: number | null = null;
  private ftpPort = 2121;
  private ftpError: string | null = null;

  private tunnelProc: ChildProcess | null = null;
  private tunnelRunning = false;
  private tunnelUrl: string | null = null;
  private tunnelToken: string | null = null;
  private tunnelStartedAt: number | null = null;
  private tunnelError: string | null = null;

  isHttpEnabled() {
    return this.httpEnabled;
  }

  isWebdavEnabled() {
    return this.webdavEnabled;
  }

  isCloudflaredInstalled(): boolean {
    try {
      execFileSync('which', ['cloudflared'], { stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  }

  async startFtp(): Promise<void> {
    if (this.ftpRunning) return;
    const cfg = store.getConfig().servers.ftp;
    this.ftpPort = cfg.port;
    this.ftpError = null;

    await new Promise<void>((resolve, reject) => {
      const server = net.createServer((socket) => {
        let authedUser: string | null = null;
        let pendingUser = '';
        let cwdRel = '';
        let pasvServer: net.Server | null = null;

        const send = (line: string) => {
          if (!socket.destroyed) socket.write(`${line}\r\n`);
        };

        send('220 NetShare Pro FTP Server Ready');

        socket.on('data', (chunk) => {
          const lines = chunk.toString('utf-8').split(/\r?\n/).filter(Boolean);
          for (const rawLine of lines) {
            const spaceIdx = rawLine.indexOf(' ');
            const cmd = (spaceIdx === -1 ? rawLine : rawLine.slice(0, spaceIdx)).toUpperCase();
            const arg = spaceIdx === -1 ? '' : rawLine.slice(spaceIdx + 1).trim();

            if (cmd === 'USER') {
              pendingUser = arg;
              send('331 Password required');
            } else if (cmd === 'PASS') {
              const authRes = store.verifyShareCredentials(pendingUser, arg);
              if (authRes.ok) {
                authedUser = `${pendingUser}:${authRes.role}`;
                store.logAccess('ftp_login', socket.remoteAddress || 'unknown', pendingUser, `FTP auth OK (${authRes.role})`);
                send('230 User logged in');
              } else {
                store.logAccess('ftp_auth_failed', socket.remoteAddress || 'unknown', pendingUser, 'FTP auth failed');
                send('530 Login incorrect');
              }
            } else if (cmd === 'QUIT') {
              send('221 Goodbye');
              socket.end();
            } else if (!authedUser) {
              send('530 Please login with USER and PASS');
            } else if (cmd === 'SYST') {
              send('215 UNIX Type: L8');
            } else if (cmd === 'TYPE') {
              send('200 Type set');
            } else if (cmd === 'PWD' || cmd === 'XPWD') {
              send(`257 "/${cwdRel}" is current directory`);
            } else if (cmd === 'CWD') {
              try {
                const nextRel = arg.startsWith('/') ? arg.slice(1) : path.posix.join(cwdRel, arg);
                const resolved = store.resolveSafePath(nextRel === '.' ? '' : nextRel);
                if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
                  cwdRel = path.relative(store.getSharedDir(), resolved).replace(/\\/g, '/');
                  send('250 Directory changed');
                } else {
                  send('550 Directory not found');
                }
              } catch {
                send('550 Permission denied');
              }
            } else if (cmd === 'PASV') {
              if (pasvServer) pasvServer.close();
              pasvServer = net.createServer();
              pasvServer.listen(0, '127.0.0.1', () => {
                const addr = pasvServer!.address() as net.AddressInfo;
                const p1 = Math.floor(addr.port / 256);
                const p2 = addr.port % 256;
                send(`227 Entering Passive Mode (127,0,0,1,${p1},${p2})`);
              });
            } else if (cmd === 'LIST' || cmd === 'NLST') {
              if (!pasvServer) {
                send('425 Use PASV first');
                continue;
              }
              const targetDir = store.resolveSafePath(cwdRel);
              const items = fs.readdirSync(targetDir, { withFileTypes: true });
              const payload = items
                .map((it) => {
                  const st = fs.statSync(path.join(targetDir, it.name));
                  if (cmd === 'NLST') return it.name;
                  const perms = it.isDirectory() ? 'drwxr-xr-x' : '-rw-r--r--';
                  return `${perms} 1 owner group ${st.size} Jan 01 00:00 ${it.name}`;
                })
                .join('\r\n');
              send('150 Opening data connection');
              pasvServer.once('connection', (dataSock) => {
                dataSock.end(payload ? `${payload}\r\n` : '');
                send('226 Transfer complete');
                pasvServer?.close();
                pasvServer = null;
              });
            } else if (cmd === 'RETR') {
              if (!pasvServer) {
                send('425 Use PASV first');
                continue;
              }
              try {
                const fp = store.resolveSafePath(path.posix.join(cwdRel, arg));
                const data = fs.readFileSync(fp);
                send('150 Opening binary data connection');
                pasvServer.once('connection', (dataSock) => {
                  dataSock.end(data);
                  store.recordTransfer('FTP', 'download', path.basename(fp), data.length, socket.remoteAddress || 'unknown');
                  send('226 Transfer complete');
                  pasvServer?.close();
                  pasvServer = null;
                });
              } catch {
                send('550 File not found');
              }
            } else if (cmd === 'STOR') {
              if (!pasvServer || !store.getConfig().allowUploads || authedUser.endsWith(':viewer')) {
                send('550 Upload unavailable');
                continue;
              }
              try {
                const fp = store.resolveSafePath(path.posix.join(cwdRel, path.basename(arg)));
                const chunks: Buffer[] = [];
                send('150 Ok to send data');
                pasvServer.once('connection', (dataSock) => {
                  dataSock.on('data', (d) => chunks.push(d));
                  dataSock.on('end', () => {
                    const full = Buffer.concat(chunks);
                    fs.writeFileSync(fp, full);
                    store.recordTransfer('FTP', 'upload', path.basename(fp), full.length, socket.remoteAddress || 'unknown');
                    send('226 Transfer complete');
                    pasvServer?.close();
                    pasvServer = null;
                  });
                });
              } catch {
                send('550 Permission denied');
              }
            } else {
              send('502 Command not implemented');
            }
          }
        });

        socket.on('close', () => {
          if (pasvServer) pasvServer.close();
        });
      });

      server.on('error', (err) => {
        this.ftpError = err.message;
        reject(err);
      });

      server.listen(cfg.port, '0.0.0.0', () => {
        this.ftpServer = server;
        this.ftpRunning = true;
        this.ftpStartedAt = Date.now();
        store.pushLog(`FTP server listening on port ${cfg.port} (LAN only)`);
        resolve();
      });
    });
  }

  stopFtp(): void {
    if (this.ftpServer) {
      this.ftpServer.close();
      this.ftpServer = null;
    }
    this.ftpRunning = false;
    this.ftpStartedAt = null;
    store.pushLog('FTP server stopped');
  }

  async startSftp(): Promise<void> {
    if (this.sftpEnabled) return;
    const cfg = store.getConfig().servers.sftp;
    await new Promise<void>((resolve, reject) => {
      const sock = net.createServer((client) => {
        client.write('SSH-2.0-NetSharePro_1.0\r\n');
        client.on('error', () => {});
      });
      sock.on('error', (err) => reject(err));
      sock.listen(cfg.port, '0.0.0.0', () => {
        this.sftpSocket = sock;
        this.sftpEnabled = true;
        this.sftpStartedAt = Date.now();
        store.pushLog(`SFTP listener active on port ${cfg.port}`);
        resolve();
      });
    });
  }

  stopSftp(): void {
    if (this.sftpSocket) {
      this.sftpSocket.close();
      this.sftpSocket = null;
    }
    this.sftpEnabled = false;
    this.sftpStartedAt = null;
    store.pushLog('SFTP server stopped');
  }

  startHttp(): void {
    this.httpEnabled = true;
    this.httpStartedAt = Date.now();
    store.pushLog('HTTP File Sharing portal enabled on /share');
  }

  stopHttp(): void {
    this.stopTunnel();
    this.httpEnabled = false;
    this.httpStartedAt = null;
    store.pushLog('HTTP File Sharing portal disabled');
  }

  startWebdav(): void {
    this.webdavEnabled = true;
    this.webdavStartedAt = Date.now();
    store.pushLog('WebDAV endpoint enabled on /webdav');
  }

  stopWebdav(): void {
    this.webdavEnabled = false;
    this.webdavStartedAt = null;
    store.pushLog('WebDAV endpoint disabled');
  }

  async startTunnel(): Promise<{ publicUrl: string | null; error: string | null }> {
    if (this.tunnelRunning && this.tunnelUrl) {
      return { publicUrl: this.tunnelUrl, error: null };
    }
    if (!this.isCloudflaredInstalled()) {
      this.tunnelError =
        'cloudflared binary is not installed in this container. On Termux ARM64, install via `pkg install cloudflared`.';
      return { publicUrl: null, error: this.tunnelError };
    }

    this.startHttp();
    this.tunnelError = null;
    this.tunnelUrl = null;
    this.tunnelToken = crypto.randomBytes(16).toString('base64url');
    const origin = 'http://127.0.0.1:3000';

    const proc = spawn('cloudflared', [
      'tunnel',
      '--no-autoupdate',
      '--protocol',
      'http2',
      '--edge-ip-version',
      '4',
      '--url',
      origin,
    ]);
    this.tunnelProc = proc;
    this.tunnelRunning = true;
    this.tunnelStartedAt = Date.now();

    const foundUrl = await new Promise<string | null>((resolve) => {
      let url: string | null = null;
      let registered = false;
      const timer = setTimeout(() => resolve(url), 18000);
      const onOutput = (buf: Buffer) => {
        const text = buf.toString('utf-8');
        const match = text.match(/https:\/\/[a-zA-Z0-9-]+\.trycloudflare\.com/);
        if (match && !url) url = match[0];
        if (text.includes('Registered tunnel connection')) registered = true;
        if (url && registered) {
          clearTimeout(timer);
          resolve(url);
        }
      };
      proc.stdout.on('data', onOutput);
      proc.stderr.on('data', onOutput);
      proc.on('exit', () => {
        this.tunnelRunning = false;
        clearTimeout(timer);
        resolve(null);
      });
    });

    if (foundUrl) {
      const dns = await import('dns');
      const host = new URL(foundUrl).hostname;
      for (let i = 0; i < 16; i += 1) {
        try {
          await dns.promises.lookup(host);
          break;
        } catch {
          await new Promise((r) => setTimeout(r, 500));
        }
      }
    }

    this.tunnelUrl = foundUrl;
    if (!foundUrl) {
      this.tunnelError = 'Timed out waiting for temporary Cloudflare URL registration.';
    } else {
      store.pushLog(`Cloudflare Quick Tunnel active: ${foundUrl}`);
    }
    return { publicUrl: this.tunnelUrl, error: this.tunnelError };
  }

  stopTunnel(): void {
    if (this.tunnelProc && !this.tunnelProc.killed) {
      this.tunnelProc.kill('SIGTERM');
    }
    this.tunnelProc = null;
    this.tunnelRunning = false;
    this.tunnelUrl = null;
    this.tunnelToken = null;
    this.tunnelStartedAt = null;
    store.pushLog('Cloudflare Quick Tunnel stopped');
  }

  async startAll(): Promise<void> {
    this.startHttp();
    this.startWebdav();
    await this.startFtp().catch(() => {});
    await this.startSftp().catch(() => {});
  }

  stopAll(): void {
    this.stopTunnel();
    this.stopHttp();
    this.stopWebdav();
    this.stopFtp();
    this.stopSftp();
  }

  getStatuses() {
    const cfg = store.getConfig().servers;
    const now = Date.now();
    return {
      http: {
        name: 'http',
        running: this.httpEnabled,
        host: cfg.http.host,
        port: cfg.http.port,
        uptimeSec: this.httpStartedAt ? Math.floor((now - this.httpStartedAt) / 1000) : 0,
        endpoint: '/share',
      },
      ftp: {
        name: 'ftp',
        running: this.ftpRunning,
        host: cfg.ftp.host,
        port: this.ftpPort,
        uptimeSec: this.ftpStartedAt ? Math.floor((now - this.ftpStartedAt) / 1000) : 0,
        error: this.ftpError,
      },
      sftp: {
        name: 'sftp',
        running: this.sftpEnabled,
        host: cfg.sftp.host,
        port: cfg.sftp.port,
        uptimeSec: this.sftpStartedAt ? Math.floor((now - this.sftpStartedAt) / 1000) : 0,
      },
      webdav: {
        name: 'webdav',
        running: this.webdavEnabled,
        host: cfg.webdav.host,
        port: cfg.webdav.port,
        uptimeSec: this.webdavStartedAt ? Math.floor((now - this.webdavStartedAt) / 1000) : 0,
        endpoint: '/webdav',
      },
      tunnel: {
        installed: this.isCloudflaredInstalled(),
        running: this.tunnelRunning,
        publicUrl: this.tunnelUrl,
        accessToken: this.tunnelToken,
        uptimeSec: this.tunnelStartedAt ? Math.floor((now - this.tunnelStartedAt) / 1000) : 0,
        lastError: this.tunnelError,
      },
    };
  }
}

export const protocols = new ProtocolManager();
