// Run with BM_ADMIN_PASSWORD in the environment; never prints credentials/cookies.
import assert from 'node:assert/strict';
import https from 'node:https';
import { checkServerIdentity } from 'node:tls';
const base = process.env.BM_VERIFY_BASE || 'https://154.8.173.152';
const route = process.env.BM_VERIFY_ROUTE || '';
// Optional local route checks the same public certificate before cloud firewall changes.
const request = (address, options = {}) => {
  if (!route) return fetch(address, options);
  const url = new URL(address);
  return new Promise((resolve, reject) => {
    const req = https.request({ hostname: route, port: url.port || 443, path: url.pathname + url.search,
      method: options.method || 'GET', headers: { ...options.headers, host: url.host }, servername: '',
      checkServerIdentity: (_, cert) => checkServerIdentity(url.hostname, cert) }, res => {
      const chunks = []; res.on('data', chunk => chunks.push(chunk)); res.on('end', () => {
        const headers = new Headers();
        for (const [key, value] of Object.entries(res.headers)) for (const item of Array.isArray(value) ? value : [value]) if (item !== undefined) headers.append(key, item);
        resolve(new Response(Buffer.concat(chunks), { status: res.statusCode, headers }));
      });
    });
    req.on('error', reject); req.setTimeout(15000, () => req.destroy(Error('HTTPS request timeout')));
    req.end(options.body || '');
  });
};
assert.ok(base.startsWith('https://'));
const page = await request(base + '/');
assert.equal(page.status, 200);
assert.match(await page.text(), /校园建筑/);
const health = await request(base + '/api/health');
assert.deepEqual(await health.json(), { ok: true });
assert.equal((await request(base + '/api/devices')).status, 401);
assert.equal((await request(base + '/api/auth/login', { method: 'POST', headers: { origin: 'https://invalid.example', 'content-type': 'application/json' }, body: '{}' })).status, 403);
const login = await request(base + '/api/auth/login', { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: process.env.BM_ADMIN_PASSWORD }) });
assert.equal(login.status, 200);
const cookieHeader = login.headers.get('set-cookie');
assert.match(cookieHeader, /; Secure/); assert.match(cookieHeader, /HttpOnly/);
const cookie = cookieHeader.split(';')[0];
const get = async path => {
  const r = await request(base + '/api' + path, { headers: { cookie } });
  assert.equal(r.status, 200); return r.json();
};
try {
  const me = await get('/auth/me'); assert.equal(me.role, 'admin');
  const summary = await get('/summary'), devices = await get('/devices');
  const users = await get('/users'), buildings = await get('/buildings');
  assert.ok(summary.total >= 154); assert.equal(devices.length, 1);
  assert.equal(users.length, 4); assert.equal(buildings.length, 11);
  assert.equal(devices[0].id, 'BM-001'); if(process.env.BM_EXPECT_LIVE==='1'){assert.equal(devices[0].online,true);assert.ok(Date.now()-devices[0].lastAdvance<12000);assert.ok(devices[0].packet.samples.length>0);}
  const report = await get('/reports'); assert.ok(report.total >= 154);
  const history = await get('/devices/BM-001/samples?since=' + (Date.now() - 7 * 86400000)); assert.equal(history.length, 500);
  const events = await get('/alerts?limit=200'); assert.ok(events.length >= 154);
  const archived = events.find(e => e.status === 3);
  const detail = await get('/alerts/' + encodeURIComponent(archived.id)); assert.equal(detail.actions.length, 2);
  const changes = await get('/changes?after=0'); assert.ok(Number.isInteger(changes.revision));
  console.log(JSON.stringify({ base, route: route || 'public', trustedTls: true, login: 'passed', secureCookie: true, originCheck: 'passed', users: users.length, buildings: buildings.length, devices: devices.length, alerts: summary.total, online: devices[0].online, bootId: devices[0].packet?.bootId, seq: devices[0].packet?.seq, historyPage: history.length, archivedActions: detail.actions.length }));
} finally {
  const logout = await request(base + '/api/auth/logout', { method: 'POST', headers: { cookie, origin: base, 'content-type': 'application/json' }, body: '{}' });
  assert.equal(logout.status, 200);
}
