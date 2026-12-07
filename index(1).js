import { Hub } from './hub.js';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};
const MAX = 40;

export class World {
  constructor(state, env) { this.hub = new Hub(MAX); }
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
      const [client, server] = Object.values(pair);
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
      return new Response('ERR: ' + String(e && e.stack || e), { status: 500, headers: { ...CORS, 'Content-Type': 'text/plain; charset=utf-8' } });
    }
  },
};
