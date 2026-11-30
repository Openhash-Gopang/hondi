// 접수 API. 원장 규칙은 여기 없다 — 받은 문자열을 증인 장부에 넘기고, 결과만 돌려준다.
// 사건 원문은 어떤 경로로도 내주지 않는다 (공개하는 것은 해시와 서명한 요약값뿐).
import http from 'node:http';
import { Reject } from '../lib/base.js';

export const MAX_BODY = 16384;
const STATUS = { BUSY: 503, UNAVAILABLE: 503, CLOSED: 503, INTERNAL: 500, NOT_FOUND: 404, BAD_RANGE: 400 };

function limiter({ perSecond, burst }, now = () => Date.now()) {
  const seen = new Map();
  return key => {
    const t = now(); let b = seen.get(key);
    if (!b) { if (seen.size >= 10000) seen.clear(); seen.set(key, b = { n: burst, t }); }
    b.n = Math.min(burst, b.n + (t - b.t) / 1000 * perSecond); b.t = t;
    if (b.n < 1) return false;
    b.n -= 1; return true;
  };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const parts = []; let n = 0, over = false;
    req.on('data', c => { n += c.length; if (n > MAX_BODY) over = true; if (!over) parts.push(c); else if (n > MAX_BODY * 4) req.destroy(); });
    req.on('end', () => over ? reject(Object.assign(new Error(), { code: 'TOO_LARGE', status: 413 })) : resolve(Buffer.concat(parts)));
    req.on('error', reject);
    req.on('aborted', () => reject(Object.assign(new Error(), { code: 'ABORTED', status: 400 })));
  });
}

export function createApi(witness, { origins = [], rate = { perSecond: 20, burst: 40 } } = {}) {
  const allow = limiter(rate);
  const int = (q, name, dflt) => { const v = q.get(name); if (v === null) return dflt; return /^(0|[1-9]\d{0,14})$/.test(v) ? Number(v) : NaN; };
  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    const send = (status, body) => {
      if (res.headersSent || res.destroyed) return;
      res.writeHead(status, {
        'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
        ...(origin && origins.includes(origin) ? { 'access-control-allow-origin': origin, vary: 'origin' } : {}),
      });
      res.end(JSON.stringify(body));
    };
    try {
      const url = new URL(req.url, 'http://local'), q = url.searchParams;
      if (req.method === 'OPTIONS') {
        if (!origins.includes(origin)) return send(403, { error: 'ORIGIN' });
        res.writeHead(204, { 'access-control-allow-origin': origin, 'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '600', vary: 'origin' });
        return res.end();
      }
      if (url.pathname === '/v2/events') {
        if (req.method !== 'POST') return send(405, { error: 'METHOD' });
        if (!allow(req.socket.remoteAddress)) return send(429, { error: 'RATE' });
        const raw = await readBody(req);
        let wire; try { wire = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw); } catch { return send(400, { error: 'BAD_UTF8' }); }
        return send(200, await witness.submit(wire));
      }
      if (req.method !== 'GET') return send(405, { error: 'METHOD' });
      if (url.pathname === '/v2/sth') return send(200, witness.sth());
      if (url.pathname === '/v2/consistency') {
        const to = int(q, 'to', witness.sth().size), from = int(q, 'from', NaN);
        return send(200, { from, to, proof: await witness.consistency(from, to) });
      }
      if (url.pathname === '/v2/receipt') {
        const id = q.get('id') || '';
        return /^[0-9a-f]{64}$/.test(id) ? send(200, await witness.receipt(id)) : send(400, { error: 'BAD_ID' });
      }
      if (url.pathname === '/v2/leaf-hashes') {
        witness.sth();
        const from = int(q, 'from', 0), count = Math.min(int(q, 'count', 1000), 1000);
        return send(200, { from, leaf_hashes: witness.leafHashes(from, count) });
      }
      return send(404, { error: 'NOT_FOUND' });
    } catch (e) {
      if (e.status) return send(e.status, { error: e.code });
      if (e instanceof Reject) return send(STATUS[e.code] || 422, { error: e.code });
      return send(500, { error: 'INTERNAL' });                    // 내부 오류 내용은 내보내지 않는다
    }
  });
  server.requestTimeout = 10000; server.headersTimeout = 5000; server.maxConnections = 512; server.maxHeadersCount = 50;
  return server;
}
