import { dispatchDeliveries } from './operations.mjs';
import { workbook } from './xlsx.mjs';
import http from 'node:http';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { Store, fail, digest } from './store.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const assets = new Map([['/',['index.html','text/html; charset=utf-8']],['/app.js',['app.js','text/javascript; charset=utf-8']],['/style.css',['style.css','text/css; charset=utf-8']],['/operations.js',['operations.js','text/javascript; charset=utf-8']]]);
export function createApp({ database = ':memory:', adminPassword, origin = '', secureCookie = false } = {}) {
  const store = new Store(database,adminPassword), streams = new Set(), attempts = new Map(), waiters=new Set();
  let revision=1, dispatching=false;
  function broadcast() { revision++;for(const wake of [...waiters])wake(); for (const s of streams) s.write(`event: refresh\ndata: {}\n\n`); }
  const server = http.createServer(async (req,res)=>{
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','same-origin');
    res.setHeader('Content-Security-Policy',"default-src 'self'; connect-src 'self'; style-src 'self'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    res.setHeader('Cache-Control','no-store');
    const send=(code,data)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));};
    try {
      const url=new URL(req.url,'http://localhost'), path=url.pathname;
      if(req.method==='GET' && assets.has(path)) {
        const [file,type]=assets.get(path); res.writeHead(200,{'Content-Type':type});res.end(readFileSync(join(here,'public',file)));return;
      }
      if(path==='/api/health' && req.method==='GET') {send(200,{ok:true});return;}
      if(!path.startsWith('/api/')) fail(404,'页面不存在');
      // Cookie requests originate in our Web UI; native clients use bearer authentication.
      const bearer=req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : '';
      if(!['GET','HEAD'].includes(req.method) && req.headers.origin && req.headers.origin!==(origin || `http://${req.headers.host}`)) fail(403,'请求来源不匹配');
      let body={};
      if(['POST','PUT'].includes(req.method)) {
        const chunks=[];let size=0;
        for await (const chunk of req) {size+=chunk.length;if(size>256000) fail(413,'请求体过大');chunks.push(chunk);}
        try {body=JSON.parse(Buffer.concat(chunks).toString() || '{}');}catch{fail(400,'JSON格式错误');}
        if(!body || Array.isArray(body) || typeof body!=='object') fail(400,'需要JSON对象');
      }
      if(path==='/api/auth/login' && req.method==='POST') {
        const key=req.socket.remoteAddress, now=Date.now();
        if(attempts.size>10000) for(const [k,v] of attempts) if(now-v.since>600000) attempts.delete(k);
        let attempt=attempts.get(key);if(!attempt || now-attempt.since>600000) {attempt={since:now,count:0};attempts.set(key,attempt);}
        if(++attempt.count>20) fail(429,'登录尝试过多，请稍后再试');
        const session=store.login(body.username,body.password);
        res.setHeader('Set-Cookie',`bm_session=${session.token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200${secureCookie?'; Secure':''}`);
        send(200,session);return;
      }
      if(path.startsWith('/api/gateway/')) {
        const d=store.gateway(req.headers['x-device-id'],bearer);
        if(path==='/api/gateway/exchange' && req.method==='POST') {const result=store.exchange(d,body);broadcast();send(200,result);return;}
        const match=/^\/api\/gateway\/commands\/([a-f0-9-]+)\/result$/.exec(path);
        if(match && req.method==='POST') {const result=store.commandResult(d,match[1],body);broadcast();send(200,result);return;}
        fail(404,'接口不存在');
      }
      const cookie=/(?:^|;\s*)bm_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '');
      const token=bearer || cookie?.[1] || '', user=store.auth(token);
      
      if(path==='/api/changes' && req.method==='GET') {
        if(Number(url.searchParams.get('after'))===revision) await new Promise(done=>{
          let timer;const wake=()=>{clearTimeout(timer);waiters.delete(wake);res.off('close',wake);done();};waiters.add(wake);res.once('close',wake);timer=setTimeout(wake,20000);
        });
        if(!res.destroyed){store.auth(token);send(200,{revision});}return;
      }
      if(path==='/api/notifications' && req.method==='GET') {
        const after=Number(url.searchParams.get('after')||0);if(!Number.isSafeInteger(after)||after<0)fail(400,'通知游标错误');
        send(200,store.inbox(user,after,url.searchParams.get('recent')==='1'));return;
      }
      if(path==='/api/reports' || path==='/api/reports/export') {
        const report=store.report(user,Object.fromEntries(url.searchParams));
        if(path.endsWith('/export')) {const bytes=workbook(report);res.writeHead(200,{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':'attachment; filename="building-report.xlsx"'});res.end(bytes);return;}
        send(200,report);return;
      }
      if(path==='/api/assignees'&&req.method==='GET') {store.control(user);const building=url.searchParams.get('building');if(!store.visible(user,building))fail(403,'无权访问建筑');send(200,store.all("SELECT id,name,role,buildings FROM users WHERE role IN ('admin','property','logistics')").filter(u=>store.visible({...u,buildings:JSON.parse(u.buildings)},building)).map(u=>({id:u.id,name:u.name})));return;}
      if(['/api/rules','/api/audit','/api/deliveries','/api/buildings'].includes(path)) {
        if(user.role!=='admin')fail(403,'需要管理员权限');
        if(path==='/api/rules'){if(req.method==='POST'){send(200,store.setRules(user,body));broadcast();}else send(200,store.rules());return;}
        if(path==='/api/audit'){send(200,store.all('SELECT * FROM audit ORDER BY id DESC LIMIT 500'));return;}
        if(path==='/api/deliveries'){send(200,store.all("SELECT d.*,COALESCE(u.name,'企业微信群') AS name FROM deliveries d LEFT JOIN users u ON u.id=d.userId ORDER BY d.nextAt DESC LIMIT 500"));return;}
        if(path==='/api/buildings'){if(req.method==='POST'){if(typeof body.name!=='string'||!body.name.trim()||body.name.length>40||typeof body.campus!=='string'||!body.campus.trim()||body.campus.length>40)fail(400,'校区和建筑必填');store.run('INSERT INTO buildings VALUES(?,?) ON CONFLICT(name) DO UPDATE SET campus=excluded.campus',body.name.trim(),body.campus.trim());store.run('UPDATE devices SET campus=? WHERE building=?',body.campus.trim(),body.name.trim());store.audit(user,'维护建筑',body.name,body.campus);broadcast();}send(200,store.all('SELECT * FROM buildings ORDER BY campus,name'));return;}
      }
      const edit=/^\/api\/(users|devices)\/([^/]+)\/update$/.exec(path);
      if(edit&&req.method==='POST'){if(user.role!=='admin')fail(403,'需要管理员权限');const result=edit[1]==='users'?store.updateUser(user,decodeURIComponent(edit[2]),body):store.updateDevice(user,decodeURIComponent(edit[2]),body);broadcast();send(200,result);return;}
      const extra=/^\/api\/alerts\/([^/]+)\/(transfer|evacuation)$/.exec(path);
      if(extra&&req.method==='POST'){const id=decodeURIComponent(extra[1]);const result=extra[2]==='transfer'?store.transfer(user,id,body):store.setEvacuation(user,id,body);broadcast();send(200,result);return;}
      if(path==='/api/auth/me' && req.method==='GET') {send(200,user);return;}
      if(path==='/api/auth/logout' && req.method==='POST') {store.run('DELETE FROM sessions WHERE hash=?',digest(token));res.setHeader('Set-Cookie','bm_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');send(200,{ok:true});return;}
      if(path==='/api/stream' && req.method==='GET') {
        res.writeHead(200,{'Content-Type':'text/event-stream','Connection':'keep-alive','X-Accel-Buffering':'no'});res.write('retry: 3000\n\n');streams.add(res);
        const keep=setInterval(()=>{try{store.auth(token);res.write(': heartbeat\n\n');}catch{res.end();}},15000);
        req.on('close',()=>{clearInterval(keep);streams.delete(res);});return;
      }
      if(path==='/api/devices' && req.method==='GET') {send(200,store.devices(user));return;}
      if(path==='/api/summary' && req.method==='GET') {
        const events=store.all('SELECT building,status FROM alerts').filter(e=>store.visible(user,e.building));
        send(200,{total:events.length,active:events.filter(e=>e.status<2).length,closed:events.filter(e=>e.status>=2).length});return;
      }
      if(path==='/api/users' && req.method==='GET') {
        if(user.role!=='admin') fail(403,'需要管理员权限');
        send(200,store.all('SELECT id,username,name,role,buildings,wecomUserId FROM users').map(u=>({...u,buildings:JSON.parse(u.buildings)})));return;
      }
      if(path==='/api/users' && req.method==='POST') {if(user.role!=='admin') fail(403,'需要管理员权限');const created=store.createUser(body);store.audit(user,'创建人员',created.id);send(201,created);return;}
      if(path==='/api/devices' && req.method==='POST') {if(user.role!=='admin') fail(403,'需要管理员权限');const created=store.createDevice(body);store.updateDevice(user,created.id,{...body,pointTypes:body.pointTypes||[0,1,2,3]});send(201,created);broadcast();return;}
      if(path==='/api/alerts' && req.method==='GET') {
        const limit=Math.min(200,Math.max(1,Number(url.searchParams.get('limit'))||100));
        const offset=Math.max(0,Math.floor(Number(url.searchParams.get('offset'))||0));
        const rows=store.all('SELECT * FROM alerts ORDER BY time DESC').filter(e=>store.visible(user,e.building));
        send(200,rows.filter(e=>(!url.searchParams.has('level')||e.level===Number(url.searchParams.get('level')))&&(!url.searchParams.has('since')||e.time>=Number(url.searchParams.get('since')))&&(!url.searchParams.has('until')||e.time<=Number(url.searchParams.get('until')))&&(!url.searchParams.get('building') || e.building===url.searchParams.get('building')) && (!url.searchParams.has('status') || e.status===Number(url.searchParams.get('status')))).slice(offset,offset+limit));return;
      }
      const detail=/^\/api\/alerts\/([^/]+)(?:\/(actions|end-crack))?$/.exec(path);
      if(detail) {
        const id=decodeURIComponent(detail[1]);const event=store.alert(user,id);
        if(req.method==='GET' && !detail[2]) {store.expire();send(200,{event,actions:store.all('SELECT * FROM actions WHERE eventId=? ORDER BY id',id),commands:store.all('SELECT * FROM commands WHERE eventId=? ORDER BY created DESC',id)});return;}
        if(req.method==='POST' && detail[2]==='actions') {const e=store.act(user,id,{...body,terminal:bearer?'APP':'Web'});broadcast();send(200,e);return;}
        if(req.method==='POST' && detail[2]==='end-crack') {const c=store.endCrack(user,id,body);broadcast();send(202,c);return;}
      }
      const history=/^\/api\/devices\/([^/]+)\/samples$/.exec(path);
      if(history && req.method==='GET') {
        const d=store.device(user,decodeURIComponent(history[1]));
        const since=Math.max(Date.now()-7*86400000,Number(url.searchParams.get('since'))||Date.now()-3600000);
        send(200,store.all('SELECT time,frame FROM samples WHERE device=? AND time>=? ORDER BY time DESC LIMIT 500',d.id,since).reverse().map(r=>({time:r.time,...JSON.parse(r.frame)})));return;
      }
      fail(404,'接口不存在');
    } catch(e) {if(!res.headersSent) send(e.status || 500,{error:e.status?e.message:'服务暂时不可用'});else res.end();if(!e.status) console.error(e);}
  });
  server.requestTimeout=15000;server.headersTimeout=10000;
  const scheduler=setInterval(async()=>{if(dispatching)return;dispatching=true;try{const before=store.db.prepare('SELECT total_changes() n').get().n;store.tick();await dispatchDeliveries(store);if(store.db.prepare('SELECT total_changes() n').get().n!==before)broadcast();}catch(e){console.error('Scheduler:',e.message);}finally{dispatching=false;}},1000);scheduler.unref();
  const cleanup=setInterval(()=>store.cleanup(),3600000);cleanup.unref();
  return { server, store, close:async()=>{clearInterval(cleanup);clearInterval(scheduler);for(const wake of [...waiters])wake();for(const s of streams)s.end();await new Promise(r=>{server.close(r);server.closeAllConnections();});store.close();} };
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const data=resolve(process.env.BM_DATA_DIR || join(here,'data'));mkdirSync(data,{recursive:true});
  const password=process.env.BM_ADMIN_PASSWORD || randomBytes(15).toString('base64url');
  const app=createApp({database:join(data,'monitor.db'),adminPassword:password,origin:process.env.BM_PUBLIC_ORIGIN||'',secureCookie:process.env.BM_SECURE_COOKIE==='1'});
  const host=process.env.BM_HOST||'127.0.0.1',port=Number(process.env.BM_PORT||8787);
  app.server.listen(port,host,()=>{console.log(`Building Monitor: http://${host}:${port}`);if(!process.env.BM_ADMIN_PASSWORD) console.log('首次初始化时的 admin 密码（已有数据库时不改变密码）:',password);});
  for(const signal of ['SIGTERM','SIGINT']) process.on(signal,()=>app.close().then(()=>process.exit(0)));
}
