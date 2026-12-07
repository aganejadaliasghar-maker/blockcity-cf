// منطق رله‌ی بازی (کانال + حضور). مستقل از Cloudflare تا بشه تست کرد.
class Hub {
  constructor(max = 40) { this.max = max; this.chans = new Map(); }
  _ch(name) { let c = this.chans.get(name); if (!c) { c = new Map(); this.chans.set(name, c); } return c; }
  total() { let n = 0; for (const c of this.chans.values()) n += c.size; return n; }
  canJoin(name, uid) { const c = this._ch(name); return c.has(uid) || c.size < this.max; }
  _tx(ws, obj) { try { ws.send(JSON.stringify(obj)); } catch (e) { /* قطع شده */ } }
  _presence(c) {
    const st = {};
    for (const [uid, cl] of c) if (cl.presence != null) st[uid] = [cl.presence];
    return st;
  }
  _broadcastPresence(c) {
    const m = { t: 'presence', d: this._presence(c) };
    for (const cl of c.values()) this._tx(cl.ws, m);
  }
  join(name, uid, ws) {
    const c = this._ch(name);
    const old = c.get(uid);
    if (!old && c.size >= this.max) return false;
    c.set(uid, { ws, presence: old ? old.presence : null });
    if (old && old.ws !== ws) { try { old.ws.close(1000, 'replaced'); } catch (e) {} }
    this._tx(ws, { t: 'presence', d: this._presence(c) });
    return true;
  }
  leave(name, uid, ws) {
    const c = this._ch(name), cl = c.get(uid);
    if (cl && cl.ws === ws) {
      c.delete(uid);
      if (c.size === 0) this.chans.delete(name); else this._broadcastPresence(c);
    }
  }
  onMessage(name, uid, ws, raw) {
    if (typeof raw !== 'string' || raw.length > 262144) return;
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (!m || typeof m !== 'object') return;
    const c = this._ch(name), me = c.get(uid);
    if (!me || me.ws !== ws) return;
    if (m.t === 'track') {
      if (raw.length > 65536 || m.p == null || typeof m.p !== 'object') return;
      me.presence = m.p; this._broadcastPresence(c);
    } else if (m.t === 'untrack') {
      me.presence = null; this._broadcastPresence(c);
    } else if (m.t === 'send') {
      if (!m.m || typeof m.m.event !== 'string') return;
      const out = { t: 'msg', d: { event: m.m.event, payload: m.m.payload } };
      for (const [id, cl] of c) if (id !== uid) this._tx(cl.ws, out);
    }
  }
}

import { DurableObject } from 'cloudflare:workers';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};
const MAX = 40;

export class World extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.hub = new Hub(MAX); }
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === '/lan/info') {
      return new Response(JSON.stringify({ ok: true, server: 'block-city', players: this.hub.total(), max: MAX }),
        { headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
    }
    if (url.pathname === '/ws') {
      if (req.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426, headers: CORS });
      const ch = url.searchParams.get('ch') || '', uid = url.searchParams.get('uid') || '';
      if (!ch || !uid || ch.length > 80 || uid.length > 80) return new Response('bad', { status: 400, headers: CORS });
      if (!this.hub.canJoin(ch, uid)) return new Response('full', { status: 503, headers: CORS });
      const pair = new WebSocketPair();
      const client = pair[0], server = pair[1];
      server.accept();
      this.hub.join(ch, uid, server);
      server.addEventListener('message', e => this.hub.onMessage(ch, uid, server, e.data));
      const gone = () => this.hub.leave(ch, uid, server);
      server.addEventListener('close', gone);
      server.addEventListener('error', gone);
      return new Response(null, { status: 101, webSocket: client });
    }
    return new Response('not found', { status: 404, headers: CORS });
  }
}

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const url = new URL(req.url);
    if (url.pathname === '/') {
      return new Response('Block City server is running.', { headers: { ...CORS, 'Content-Type': 'text/plain; charset=utf-8' } });
    }
    try {
      const stub = env.WORLD.get(env.WORLD.idFromName('world'));
      return await stub.fetch(req);
    } catch (e) {
      return new Response('ERR2: ' + String(e && e.stack || e), { status: 500, headers: { ...CORS, 'Content-Type': 'text/plain; charset=utf-8' } });
    }
  },
};
