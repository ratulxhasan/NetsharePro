import { execFile } from 'child_process';
import dns from 'dns';
import fs from 'fs';
import net from 'net';
import os from 'os';
import tls from 'tls';
import { promisify } from 'util';
import { store } from './store.ts';

const execFileAsync = promisify(execFile);
const HOSTNAME_RE = /^[a-zA-Z0-9.-]{1,253}$/;

export function isPrivateOrLoopbackIp(ip: string): boolean {
  if (ip === '::1' || ip === '127.0.0.1' || ip.startsWith('127.')) return true;
  if (ip.startsWith('10.') || ip.startsWith('192.168.') || ip.startsWith('169.254.')) return true;
  if (ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('fe80:')) return true;
  const parts = ip.split('.').map(Number);
  if (parts.length === 4 && parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  if (ip === '0.0.0.0' || ip === '::') return true;
  return false;
}

async function assertPublicTarget(host: string): Promise<void> {
  if (!HOSTNAME_RE.test(host)) {
    throw new Error('Invalid hostname or IP address.');
  }
  if (net.isIP(host)) {
    if (isPrivateOrLoopbackIp(host)) {
      throw new Error('Private, loopback, and link-local addresses are blocked.');
    }
    return;
  }
  const addrs = await dns.promises.lookup(host, { all: true });
  for (const a of addrs) {
    if (isPrivateOrLoopbackIp(a.address)) {
      throw new Error('Resolved IP belongs to a private or loopback range.');
    }
  }
}

function classifyInterface(name: string): 'loopback' | 'cellular' | 'hotspot' | 'wifi' | 'vpn' | 'other' {
  const low = name.toLowerCase();
  if (low === 'lo' || low.startsWith('lo:')) return 'loopback';
  if (low.startsWith('tun') || low.startsWith('tap') || low.startsWith('wg')) return 'vpn';
  if (low.startsWith('rmnet') || low.startsWith('ccmni') || low.startsWith('pdp') || low.startsWith('wwan')) return 'cellular';
  if (low.startsWith('ap') || low.startsWith('swlan') || low.startsWith('softap') || low.startsWith('wlan1') || low.startsWith('rndis') || low.startsWith('usb')) return 'hotspot';
  if (low.startsWith('wlan') || low.startsWith('eth') || low.startsWith('en') || low.startsWith('wl')) return 'wifi';
  return 'other';
}

export function getNetworkSnapshot() {
  const ifaces = os.networkInterfaces();
  const interfaces = Object.entries(ifaces).map(([name, list]) => ({
    name,
    kind: classifyInterface(name),
    isUp: true,
    ipv4: (list || []).filter((a) => a.family === 'IPv4').map((a) => a.address),
    ipv6: (list || []).filter((a) => a.family === 'IPv6').map((a) => a.address),
    mac: (list || []).find((a) => a.mac && a.mac !== '00:00:00:00:00:00')?.mac || '-',
  }));

  const lanAddresses: Array<{ interface: string; kind: string; label: string; ip: string }> = [];
  for (const iface of interfaces) {
    if (iface.kind === 'loopback' || iface.kind === 'cellular' || iface.kind === 'vpn') continue;
    for (const ip of iface.ipv4) {
      if (ip.startsWith('127.') || ip.startsWith('169.254.')) continue;
      if (isPrivateOrLoopbackIp(ip)) {
        lanAddresses.push({
          interface: iface.name,
          kind: iface.kind,
          label: iface.kind === 'hotspot' ? 'Wi-Fi Hotspot / Tether' : iface.kind === 'wifi' ? 'Wi-Fi / LAN' : 'LAN Interface',
          ip,
        });
      }
    }
  }
  lanAddresses.sort((a, b) => {
    const rank = (k: string) => (k === 'hotspot' ? 0 : k === 'wifi' ? 1 : 2);
    return rank(a.kind) - rank(b.kind);
  });

  const nonInternal = lanAddresses[0]?.ip || interfaces.flatMap((i) => i.ipv4).find((ip) => !ip.startsWith('127.'));
  let dnsServers: string[] = [];
  try {
    dnsServers = dns.getServers();
  } catch {
    dnsServers = [];
  }

  let gateway = 'Unavailable';
  try {
    if (fs.existsSync('/proc/net/route')) {
      const lines = fs.readFileSync('/proc/net/route', 'utf-8').trim().split('\n').slice(1);
      for (const line of lines) {
        const cols = line.trim().split(/\s+/);
        if (cols[1] === '00000000' && cols[2]) {
          const hex = cols[2];
          const bytes = [
            parseInt(hex.slice(6, 8), 16),
            parseInt(hex.slice(4, 6), 16),
            parseInt(hex.slice(2, 4), 16),
            parseInt(hex.slice(0, 2), 16),
          ];
          gateway = bytes.join('.');
          break;
        }
      }
    }
  } catch {
    gateway = 'Unavailable';
  }

  const accessLogs = store.getAccessLogs(50);
  const seen = new Map<string, { clientIp: string; username: string; lastEvent: string; lastSeen: string }>();
  for (const row of accessLogs) {
    if (!seen.has(row.clientIp)) {
      seen.set(row.clientIp, {
        clientIp: row.clientIp,
        username: row.username,
        lastEvent: row.event,
        lastSeen: row.createdAt,
      });
    }
  }

  return {
    localIp: nonInternal || '127.0.0.1',
    lanAddresses,
    gateway,
    dnsServers,
    interfaces,
    environment: {
      os: os.type(),
      machine: os.arch(),
      hostname: os.hostname(),
      runtime: `Node ${process.version}`,
      isNonRoot: typeof process.getuid === 'function' ? process.getuid() !== 0 : true,
    },
    authorizedClients: Array.from(seen.values()),
  };
}

export async function runDnsLookup(domain: string) {
  const clean = domain.trim();
  if (!HOSTNAME_RE.test(clean)) throw new Error('Invalid domain name.');
  const start = performance.now();
  const [ipv4, ipv6] = await Promise.all([
    dns.promises.resolve4(clean).catch(() => []),
    dns.promises.resolve6(clean).catch(() => []),
  ]);
  const latencyMs = Number((performance.now() - start).toFixed(2));
  return { domain: clean, ipv4, ipv6, latencyMs };
}

export async function runPing(host: string, count = 4) {
  const clean = host.trim();
  if (!HOSTNAME_RE.test(clean)) throw new Error('Invalid host.');
  const bounded = Math.max(1, Math.min(Number(count) || 4, 6));
  try {
    const { stdout, stderr } = await execFileAsync('ping', ['-c', String(bounded), '-W', '2', clean], {
      timeout: 12000,
    });
    return { host: clean, reachable: true, output: (stdout || stderr).trim() };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    return {
      host: clean,
      reachable: false,
      output: (e.stdout || e.stderr || e.message || 'Ping unavailable in unprivileged sandbox.').trim(),
    };
  }
}

export async function runHttpHeaders(rawUrl: string) {
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('URL must use http:// or https://');
  }
  await assertPublicTarget(parsed.hostname);
  const start = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(parsed.toString(), {
      method: 'HEAD',
      redirect: 'manual',
      signal: controller.signal,
      headers: { 'User-Agent': 'NetSharePro/1.0' },
    });
    const latencyMs = Number((performance.now() - start).toFixed(2));
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => {
      headers[k] = v;
    });
    return { url: parsed.toString(), status: res.status, latencyMs, headers };
  } finally {
    clearTimeout(timer);
  }
}

export async function runSslInspect(host: string, port = 443) {
  const clean = host.trim();
  const portNum = Number(port) || 443;
  if (portNum < 1 || portNum > 65535) throw new Error('Port must be 1–65535.');
  await assertPublicTarget(clean);

  return new Promise((resolve, reject) => {
    const sock = tls.connect(
      { host: clean, port: portNum, servername: clean, timeout: 6000 },
      () => {
        const cert = sock.getPeerCertificate();
        const cipher = sock.getCipher();
        const protocol = sock.getProtocol();
        sock.end();
        resolve({
          host: clean,
          port: portNum,
          protocol,
          cipher: cipher?.name || null,
          subject: cert.subject || {},
          issuer: cert.issuer || {},
          validFrom: cert.valid_from || null,
          validTo: cert.valid_to || null,
          fingerprint256: cert.fingerprint256 || null,
        });
      }
    );
    sock.on('timeout', () => {
      sock.destroy();
      reject(new Error('TLS handshake timed out.'));
    });
    sock.on('error', (err) => reject(err));
  });
}

export async function runTcpTest(host: string, port: number) {
  const clean = host.trim();
  if (!HOSTNAME_RE.test(clean)) throw new Error('Invalid host.');
  const portNum = Number(port);
  if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
    throw new Error('Port must be between 1 and 65535.');
  }
  const start = performance.now();
  return new Promise((resolve) => {
    const sock = new net.Socket();
    sock.setTimeout(4000);
    sock.connect(portNum, clean, () => {
      const latencyMs = Number((performance.now() - start).toFixed(2));
      sock.destroy();
      resolve({ host: clean, port: portNum, open: true, latencyMs });
    });
    sock.on('timeout', () => {
      sock.destroy();
      resolve({ host: clean, port: portNum, open: false, latencyMs: 4000 });
    });
    sock.on('error', () => {
      const latencyMs = Number((performance.now() - start).toFixed(2));
      sock.destroy();
      resolve({ host: clean, port: portNum, open: false, latencyMs });
    });
  });
}

export function parsePcapBuffer(buf: Buffer) {
  if (buf.length < 24) {
    throw new Error('File too small to be a valid libpcap (.pcap) capture.');
  }
  const magicLE = buf.readUInt32LE(0);
  const magicBE = buf.readUInt32BE(0);
  let littleEndian = true;
  if (magicLE === 0xa1b2c3d4) {
    littleEndian = true;
  } else if (magicBE === 0xa1b2c3d4) {
    littleEndian = false;
  } else {
    throw new Error('Unsupported capture format; expected standard libpcap (.pcap).');
  }

  const readU16 = (off: number) => (littleEndian ? buf.readUInt16LE(off) : buf.readUInt16BE(off));
  const readU32 = (off: number) => (littleEndian ? buf.readUInt32LE(off) : buf.readUInt32BE(off));

  const verMajor = readU16(4);
  const verMinor = readU16(6);
  const snaplen = readU32(16);
  const linkType = readU32(20);

  let offset = 24;
  let packetCount = 0;
  let totalBytes = 0;
  const protocols: Record<string, number> = { TCP: 0, UDP: 0, ICMP: 0, Other: 0 };
  const samplePackets: Array<{
    index: number;
    timestamp: string;
    length: number;
    protocol: string;
    src: string;
    dst: string;
  }> = [];

  while (offset + 16 <= buf.length) {
    const tsSec = readU32(offset);
    const tsUsec = readU32(offset + 4);
    const inclLen = readU32(offset + 8);
    const origLen = readU32(offset + 12);
    offset += 16;
    if (offset + inclLen > buf.length) break;

    const pkt = buf.subarray(offset, offset + inclLen);
    offset += inclLen;
    packetCount += 1;
    totalBytes += origLen;

    let protoName = 'Other';
    let srcIp = '-';
    let dstIp = '-';
    if (linkType === 1 && pkt.length >= 34 && pkt[12] === 0x08 && pkt[13] === 0x00) {
      const ipProto = pkt[23];
      srcIp = `${pkt[26]}.${pkt[27]}.${pkt[28]}.${pkt[29]}`;
      dstIp = `${pkt[30]}.${pkt[31]}.${pkt[32]}.${pkt[33]}`;
      if (ipProto === 6) protoName = 'TCP';
      else if (ipProto === 17) protoName = 'UDP';
      else if (ipProto === 1) protoName = 'ICMP';
    }
    protocols[protoName] = (protocols[protoName] || 0) + 1;
    if (samplePackets.length < 30) {
      samplePackets.push({
        index: packetCount,
        timestamp: `${tsSec}.${String(tsUsec).padStart(6, '0')}`,
        length: origLen,
        protocol: protoName,
        src: srcIp,
        dst: dstIp,
      });
    }
  }

  return {
    version: `${verMajor}.${verMinor}`,
    snaplen,
    linkType,
    packetCount,
    totalBytes,
    protocols,
    samplePackets,
  };
}
