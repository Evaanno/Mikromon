import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';

export interface RouterConnectionParams {
  host: string;
  port: number;
  username: string;
  password: string;
  useTls: boolean;
  mode: 'api' | 'rest';
}

export function validateRouterTarget(host: string, port: number): void {
  const trimmed = (host || '').trim().toLowerCase();
  if (!trimmed) {
    throw new Error('Router host/IP address is required.');
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Router port must be between 1 and 65535.');
  }
  const blockedHosts = new Set([
    'localhost',
    '127.0.0.1',
    '0.0.0.0',
    '::1',
    '169.254.169.254',
    'metadata.google.internal',
    'metadata',
  ]);
  if (blockedHosts.has(trimmed) || trimmed.startsWith('127.') || trimmed.startsWith('169.254.')) {
    throw new Error('Loopback and cloud metadata addresses are not permitted.');
  }
  if (/[\s/\\?#]/.test(trimmed)) {
    throw new Error('Invalid characters in router host.');
  }
}

function encodeLength(len: number): Buffer {
  if (len < 0x80) {
    return Buffer.from([len]);
  }
  if (len < 0x4000) {
    const val = len | 0x8000;
    return Buffer.from([(val >> 8) & 0xff, val & 0xff]);
  }
  if (len < 0x200000) {
    const val = len | 0xc00000;
    return Buffer.from([(val >> 16) & 0xff, (val >> 8) & 0xff, val & 0xff]);
  }
  if (len < 0x10000000) {
    const val = len | 0xe0000000;
    return Buffer.from([(val >> 24) & 0xff, (val >> 16) & 0xff, (val >> 8) & 0xff, val & 0xff]);
  }
  return Buffer.from([0xf0, (len >> 24) & 0xff, (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff]);
}

function encodeSentence(words: string[]): Buffer {
  const parts: Buffer[] = [];
  for (const w of words) {
    const wordBuf = Buffer.from(w, 'utf8');
    parts.push(encodeLength(wordBuf.length), wordBuf);
  }
  parts.push(Buffer.from([0x00]));
  return Buffer.concat(parts);
}

function decodeLength(buf: Buffer, offset: number): { length: number; nextOffset: number } | null {
  if (offset >= buf.length) return null;
  const b0 = buf[offset];
  if ((b0 & 0x80) === 0) {
    return { length: b0, nextOffset: offset + 1 };
  }
  if ((b0 & 0xc0) === 0x80) {
    if (offset + 1 >= buf.length) return null;
    return { length: ((b0 & 0x3f) << 8) + buf[offset + 1], nextOffset: offset + 2 };
  }
  if ((b0 & 0xe0) === 0xc0) {
    if (offset + 2 >= buf.length) return null;
    return {
      length: ((b0 & 0x1f) << 16) + (buf[offset + 1] << 8) + buf[offset + 2],
      nextOffset: offset + 3,
    };
  }
  if ((b0 & 0xf0) === 0xe0) {
    if (offset + 3 >= buf.length) return null;
    return {
      length: ((b0 & 0x0f) << 24) + (buf[offset + 1] << 16) + (buf[offset + 2] << 8) + buf[offset + 3],
      nextOffset: offset + 4,
    };
  }
  if (offset + 4 >= buf.length) return null;
  if ((b0 & 0xf8) !== 0xf0) {
    throw new Error('Unexpected non-RouterOS API response (verify API port vs API-SSL/TLS).');
  }
  const len =
    (((buf[offset + 1] << 24) >>> 0) +
      (buf[offset + 2] << 16) +
      (buf[offset + 3] << 8) +
      buf[offset + 4]) >>>
    0;
  if (len > 10 * 1024 * 1024) {
    throw new Error('RouterOS frame length exceeded limit (check API vs API-SSL/TLS setting).');
  }
  return {
    length: len,
    nextOffset: offset + 5,
  };
}

class RouterOSBinaryClient {
  private socket: net.Socket | tls.TLSSocket | null = null;
  private buffer = Buffer.alloc(0);
  private currentSentence: string[] = [];
  private waiters: Array<{
    resolve: (sentences: string[][]) => void;
    reject: (err: Error) => void;
    collected: string[][];
  }> = [];

  private async openSocket(params: RouterConnectionParams): Promise<void> {
    this.buffer = Buffer.alloc(0);
    this.currentSentence = [];
    this.waiters = [];

    await new Promise<void>((resolve, reject) => {
      const timeoutMs = 6000;
      const isIp = net.isIP(params.host) !== 0;
      const socket = params.useTls
        ? tls.connect({
            host: params.host,
            port: params.port,
            rejectUnauthorized: false,
            ...(isIp ? {} : { servername: params.host }),
          })
        : net.createConnection({ host: params.host, port: params.port });

      const timer = setTimeout(() => {
        socket.destroy();
        reject(new Error(`Connection timed out after ${timeoutMs}ms (${params.host}:${params.port})`));
      }, timeoutMs);

      const readyEvent = params.useTls ? 'secureConnect' : 'connect';
      socket.once(readyEvent, () => {
        clearTimeout(timer);
        this.socket = socket;
        resolve();
      });

      socket.once('error', (err) => {
        clearTimeout(timer);
        reject(new Error(`RouterOS socket error: ${err.message}`));
      });

      socket.on('data', (chunk: Buffer) => {
        try {
          this.onData(chunk);
        } catch (err) {
          while (this.waiters.length > 0) {
            const w = this.waiters.shift();
            w?.reject(err instanceof Error ? err : new Error('RouterOS protocol decode error'));
          }
          socket.destroy();
        }
      });

      socket.on('close', () => {
        while (this.waiters.length > 0) {
          const w = this.waiters.shift();
          w?.reject(new Error('RouterOS connection closed unexpectedly.'));
        }
      });
    });
  }

  private async authenticateChallenge(username: string, password: string, challengeHex: string): Promise<void> {
    const challengeBytes = Buffer.from(challengeHex.trim(), 'hex');
    const md5 = crypto
      .createHash('md5')
      .update(Buffer.concat([Buffer.from([0x00]), Buffer.from(password, 'utf8'), challengeBytes]))
      .digest('hex');
    await this.send(['/login', `=name=${username}`, `=response=00${md5}`]);
  }

  async connect(params: RouterConnectionParams): Promise<void> {
    validateRouterTarget(params.host, params.port);
    await this.openSocket(params);

    try {
      // First attempt: RouterOS >= 6.43 / 7.x single-step login AND RouterOS 6.3x-6.42 challenge trigger
      const loginRes = await this.send([
        '/login',
        `=name=${params.username}`,
        `=password=${params.password}`,
      ]);
      const doneRow = loginRes.find((s) => s[0] === '!done');
      const retAttr = doneRow?.find((a) => a.startsWith('=ret='));
      if (retAttr) {
        await this.authenticateChallenge(params.username, params.password, retAttr.slice(5));
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Login failed';
      if (msg.includes('timed out')) {
        throw new Error(
          `RouterOS /login timed out on ${params.host}:${params.port}. Check that IP > Services "api" is enabled (or toggle TLS if using "api-ssl").`
        );
      }

      // Fallback for legacy RouterOS v5.x / early v6.x where sending =name=/=password= in step 1 traps
      if (!this.socket || this.socket.destroyed) {
        this.close();
        await this.openSocket(params);
      }

      try {
        const challengeRes = await this.send(['/login']);
        const doneRow = challengeRes.find((s) => s[0] === '!done');
        const retAttr = doneRow?.find((a) => a.startsWith('=ret='));
        if (retAttr) {
          await this.authenticateChallenge(params.username, params.password, retAttr.slice(5));
          return;
        }
      } catch {
        // Throw original meaningful auth error below
      }
      throw err;
    }
  }

  private onData(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    let offset = 0;

    while (offset < this.buffer.length) {
      const decoded = decodeLength(this.buffer, offset);
      if (!decoded) break;
      if (decoded.nextOffset + decoded.length > this.buffer.length) break;

      const word = this.buffer.subarray(decoded.nextOffset, decoded.nextOffset + decoded.length).toString('utf8');
      offset = decoded.nextOffset + decoded.length;

      if (word.length === 0) {
        if (this.currentSentence.length > 0) {
          this.handleSentence(this.currentSentence);
          this.currentSentence = [];
        }
      } else {
        this.currentSentence.push(word);
      }
    }

    if (offset > 0) {
      this.buffer = this.buffer.subarray(offset);
    }
  }

  private handleSentence(sentence: string[]): void {
    const waiter = this.waiters[0];
    if (!waiter) {
      return;
    }

    waiter.collected.push(sentence);
    const kind = sentence[0];
    if (kind === '!done' || kind === '!fatal') {
      this.waiters.shift();
      const trap = waiter.collected.find((s) => s[0] === '!trap' || s[0] === '!fatal');
      if (trap) {
        const msg = trap.find((w) => w.startsWith('=message='))?.slice(9) || 'RouterOS API error';
        waiter.reject(new Error(msg));
      } else {
        waiter.resolve(waiter.collected);
      }
    }
  }

  send(words: string[], timeoutMs = 8000): Promise<string[][]> {
    return new Promise((resolve, reject) => {
      if (!this.socket || this.socket.destroyed) {
        reject(new Error('Not connected to RouterOS.'));
        return;
      }

      const timer = setTimeout(() => {
        const idx = this.waiters.findIndex((w) => w.resolve === wrappedResolve);
        if (idx >= 0) this.waiters.splice(idx, 1);
        reject(new Error(`RouterOS command timed out: ${words[0]}`));
      }, timeoutMs);

      const wrappedResolve = (sentences: string[][]) => {
        clearTimeout(timer);
        resolve(sentences);
      };
      const wrappedReject = (err: Error) => {
        clearTimeout(timer);
        reject(err);
      };

      this.waiters.push({ resolve: wrappedResolve, reject: wrappedReject, collected: [] });
      this.socket.write(encodeSentence(words));
    });
  }

  async command(words: string[], timeoutMs = 8000): Promise<Array<Record<string, string>>> {
    const sentences = await this.send(words, timeoutMs);
    const rows: Array<Record<string, string>> = [];
    for (const sentence of sentences) {
      if (sentence[0] !== '!re') continue;
      const obj: Record<string, string> = {};
      for (const word of sentence.slice(1)) {
        if (word.startsWith('=')) {
          const eqIdx = word.indexOf('=', 1);
          if (eqIdx > 1) {
            const key = word.slice(1, eqIdx);
            const val = word.slice(eqIdx + 1);
            obj[key] = val;
          }
        }
      }
      rows.push(obj);
    }
    return rows;
  }

  close(): void {
    if (this.socket && !this.socket.destroyed) {
      this.socket.end();
      this.socket.destroy();
    }
    this.socket = null;
  }
}

async function executeRestCommand(
  params: RouterConnectionParams,
  apiPath: string,
  args: Record<string, string> = {},
  timeoutMs = 6500
): Promise<Array<Record<string, unknown>>> {
  const cleanPath = apiPath.replace(/^\//, '');
  const isPrintNoArgs = apiPath.endsWith('/print') && Object.keys(args).length === 0;
  const method = isPrintNoArgs ? 'GET' : 'POST';
  const restEndpoint = isPrintNoArgs ? cleanPath.replace(/\/print$/, '') : cleanPath;
  const authHeader = 'Basic ' + Buffer.from(`${params.username}:${params.password}`).toString('base64');

  const bodyPayload = method === 'GET' ? undefined : JSON.stringify(args);
  const headers: Record<string, string> = {
    Authorization: authHeader,
    Accept: 'application/json',
  };
  if (bodyPayload !== undefined) {
    headers['Content-Type'] = 'application/json';
    headers['Content-Length'] = String(Buffer.byteLength(bodyPayload));
  }

  const requester = params.useTls ? https : http;
  const isIp = net.isIP(params.host) !== 0;

  return await new Promise((resolve, reject) => {
    const req = requester.request(
      {
        host: params.host,
        port: params.port,
        path: `/rest/${restEndpoint}`,
        method,
        headers,
        timeout: timeoutMs,
        ...(params.useTls
          ? {
              rejectUnauthorized: false,
              ...(isIp ? {} : { servername: params.host }),
            }
          : {}),
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          const status = res.statusCode || 500;
          if (status === 404 && text.includes('<!DOCTYPE')) {
            reject(
              new Error(
                'RouterOS REST API endpoint returned 404. REST API requires RouterOS v7.1+; switch Connection Mode to "RouterOS API (8728/8729)" for RouterOS v5/v6.'
              )
            );
            return;
          }
          if (status < 200 || status >= 300) {
            try {
              const parsedErr = JSON.parse(text) as { detail?: string; message?: string; error?: string };
              const msg = parsedErr.detail || parsedErr.message || parsedErr.error || text;
              reject(new Error(`RouterOS REST HTTP ${status}: ${msg || res.statusMessage}`));
            } catch {
              reject(new Error(`RouterOS REST HTTP ${status}: ${text || res.statusMessage}`));
            }
            return;
          }
          if (!text.trim()) {
            resolve([]);
            return;
          }
          try {
            const data = JSON.parse(text);
            resolve(Array.isArray(data) ? data : data ? [data] : []);
          } catch {
            resolve([]);
          }
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error(`RouterOS REST request timed out (${params.host}:${params.port})`));
    });
    req.on('error', (err) => {
      reject(new Error(`RouterOS REST connection error: ${err.message}`));
    });
    if (bodyPayload !== undefined) {
      req.write(bodyPayload);
    }
    req.end();
  });
}

export async function runRouterOSCommand(
  params: RouterConnectionParams,
  apiPath: string,
  args: Record<string, string> = {},
  timeoutMs?: number
): Promise<Array<Record<string, unknown>>> {
  validateRouterTarget(params.host, params.port);

  if (params.mode === 'rest') {
    return await executeRestCommand(params, apiPath, args, timeoutMs);
  }

  const client = new RouterOSBinaryClient();
  try {
    await client.connect(params);
    const words = [apiPath, ...Object.entries(args).map(([k, v]) => `=${k}=${v}`)];
    return await client.command(words, timeoutMs);
  } finally {
    client.close();
  }
}

export interface RouterOSBatchCall {
  path: string;
  args?: Record<string, string>;
}

export async function runRouterOSBatch(
  params: RouterConnectionParams,
  calls: RouterOSBatchCall[]
): Promise<Array<PromiseSettledResult<Array<Record<string, unknown>>>>> {
  validateRouterTarget(params.host, params.port);

  if (params.mode === 'rest') {
    return await Promise.allSettled(
      calls.map((c) => executeRestCommand(params, c.path, c.args || {}))
    );
  }

  const client = new RouterOSBinaryClient();
  try {
    await client.connect(params);
    const results: Array<PromiseSettledResult<Array<Record<string, unknown>>>> = [];
    for (const c of calls) {
      try {
        const words = [c.path, ...Object.entries(c.args || {}).map(([k, v]) => `=${k}=${v}`)];
        const value = await client.command(words);
        results.push({ status: 'fulfilled', value });
      } catch (reason) {
        results.push({ status: 'rejected', reason });
      }
    }
    return results;
  } catch (connErr) {
    return calls.map(() => ({ status: 'rejected', reason: connErr }));
  } finally {
    client.close();
  }
}
