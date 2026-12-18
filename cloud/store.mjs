import { migrate, operations } from './operations.mjs';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, scryptSync, timingSafeEqual, createHash, randomUUID } from 'node:crypto';
import { validPacket, eventId, metrics, levels } from './protocol.mjs';

export const digest = text => createHash('sha256').update(text).digest('hex');
export function fail(status, message) { const e = new Error(message); e.status = status; throw e; }
const required = (v, name, max = 100) => {
  if (typeof v !== 'string' || !v.trim() || v.length > max) fail(400, `${name}不能为空且长度不能超过${max}`);
  return v.trim();
};
const publicUser = u => ({ id: u.id, username: u.username, name: u.name, role: u.role, buildings: JSON.parse(u.buildings) });
export class Store {
  constructor(file, adminPassword) {
    this.db = new DatabaseSync(file);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,username TEXT UNIQUE NOT NULL,name TEXT NOT NULL,role TEXT NOT NULL,buildings TEXT NOT NULL,salt TEXT NOT NULL,hash TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,userId TEXT REFERENCES users(id),expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS devices(id TEXT PRIMARY KEY,building TEXT NOT NULL,floor TEXT NOT NULL,gatewayHash TEXT NOT NULL,packet TEXT,lastSeen INTEGER DEFAULT 0,lastAdvance INTEGER DEFAULT 0,boot TEXT DEFAULT '',seq INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS samples(device TEXT,boot TEXT,seq INTEGER,time INTEGER,frame TEXT,PRIMARY KEY(device,boot,seq));
      CREATE INDEX IF NOT EXISTS samples_time ON samples(device,time);
      CREATE TABLE IF NOT EXISTS alerts(id TEXT PRIMARY KEY,device TEXT,boot TEXT,baseline INTEGER,metric INTEGER,level INTEGER,time INTEGER,building TEXT,floor TEXT,snapshot TEXT,status INTEGER DEFAULT 0,recovered INTEGER DEFAULT 0,ended INTEGER DEFAULT 0,version INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS actions(id INTEGER PRIMARY KEY AUTOINCREMENT,eventId TEXT,userId TEXT,actor TEXT,time INTEGER,kind TEXT,note TEXT);
      CREATE TABLE IF NOT EXISTS notifications(id INTEGER PRIMARY KEY AUTOINCREMENT,userId TEXT,eventId TEXT,title TEXT,body TEXT,time INTEGER);
      CREATE INDEX IF NOT EXISTS notification_user ON notifications(userId,id);
      CREATE TABLE IF NOT EXISTS commands(id TEXT PRIMARY KEY,eventId TEXT,device TEXT,actor TEXT,reason TEXT,status TEXT,created INTEGER,expires INTEGER,result TEXT DEFAULT '');
      CREATE UNIQUE INDEX IF NOT EXISTS pending_command ON commands(eventId) WHERE status='pending';`);
    migrate(this);
    if (!this.get('SELECT id FROM users LIMIT 1')) this.createUser({ username: 'admin', password: required(adminPassword, '初始管理员密码', 128), name: '系统管理员', role: 'admin', buildings: ['*'] });
  }
  get(sql, ...args) { return this.db.prepare(sql).get(...args); }
  all(sql, ...args) { return this.db.prepare(sql).all(...args); }
  run(sql, ...args) { return this.db.prepare(sql).run(...args); }
  transaction(fn) { this.db.exec('BEGIN IMMEDIATE'); try { const r = fn(); this.db.exec('COMMIT'); return r; } catch (e) { this.db.exec('ROLLBACK'); throw e; } }
  createUser(input) {
    const username = required(input.username, '账号', 40), name = required(input.name, '姓名', 40);
    if (!/^[a-zA-Z0-9_-]{3,40}$/.test(username)) fail(400, '账号需为3~40位字母、数字、下划线或短横线');
    const password = required(input.password, '密码', 128);
    if (password.length < 12) fail(400, '密码至少12位');
    if (!['admin','property','logistics','security','leader'].includes(input.role)) fail(400, '角色无效');
    if (!Array.isArray(input.buildings) || !input.buildings.length || input.buildings.length > 100 || input.buildings.some(b => typeof b !== 'string' || !b.trim() || b.length > 40)) fail(400, '请指定可访问建筑，全部建筑填 *');
    if (this.get('SELECT id FROM users WHERE username=?', username)) fail(409, '账号已存在');
    const salt = randomBytes(16).toString('hex'), id = randomUUID();
    this.run('INSERT INTO users(id,username,name,role,buildings,salt,hash) VALUES(?,?,?,?,?,?,?)', id, username, name, input.role, JSON.stringify(input.buildings), salt, scryptSync(password, salt, 32).toString('hex'));
    if(input.wecomUserId){if(!/^[a-zA-Z0-9_.@-]{1,64}$/.test(input.wecomUserId))fail(400,'企业微信成员ID格式错误');this.run('UPDATE users SET wecomUserId=? WHERE id=?',input.wecomUserId,id);}
    return publicUser(this.get('SELECT * FROM users WHERE id=?', id));
  }
  login(username, password) {
    if (typeof username !== 'string' || typeof password !== 'string' || password.length > 128) fail(401, '账号或密码错误');
    const u = this.get('SELECT * FROM users WHERE username=?', username);
    const actual = scryptSync(password, u?.salt || 'invalid-account', 32);
    if (!u || !timingSafeEqual(actual, Buffer.from(u.hash, 'hex'))) fail(401, '账号或密码错误');
    const token = randomBytes(32).toString('hex'), expires = Date.now() + 12 * 3600000;
    this.run('DELETE FROM sessions WHERE expires<?', Date.now());
    this.run('INSERT INTO sessions VALUES(?,?,?)', digest(token), u.id, expires);
    return { token, expires, user: publicUser(u) };
  }
  auth(token) {
    const u = this.get('SELECT users.* FROM users JOIN sessions ON users.id=sessions.userId WHERE sessions.hash=? AND sessions.expires>?', digest(token || ''), Date.now());
    if (!u) fail(401, '请登录，或会话已过期');
    return publicUser(u);
  }
  visible(user, building) { return user.buildings.includes('*') || user.buildings.includes(building); }
  control(user) { if (!['admin','property','logistics'].includes(user.role)) fail(403, '当前角色没有设备控制或处置权限'); }
  device(user, id) {
    const d = this.get('SELECT * FROM devices WHERE id=?', id);
    if (!d || !this.visible(user, d.building)) fail(404, '设备不存在或无权访问');
    return d;
  }
  alert(user, id) {
    const a = this.get('SELECT * FROM alerts WHERE id=?', id);
    if (!a || !this.visible(user, a.building)) fail(404, '事件不存在或无权访问');
    return a;
  }
  createDevice(input) {
    const id = required(input.id, '设备编号', 24);
    if (!/^[A-Za-z0-9_-]+$/.test(id)) fail(400, '设备编号格式错误');
    if (this.get('SELECT id FROM devices WHERE id=?', id)) fail(409, '设备已存在');
    const building = required(input.building, '建筑', 40), floor = required(input.floor, '楼层', 20);
    const gatewayToken = randomBytes(32).toString('hex');
    this.run('INSERT INTO devices(id,building,floor,gatewayHash) VALUES(?,?,?,?)', id, building, floor, digest(gatewayToken));
    return { id, gatewayToken };
  }
  gateway(id, token) {
    const d = this.get('SELECT * FROM devices WHERE id=?', id);
    if (!d || !token || !timingSafeEqual(Buffer.from(d.gatewayHash,'hex'), Buffer.from(digest(token),'hex'))) fail(401, '转发程序凭证无效');
    return d;
  }
  devices(user) {
    return this.all('SELECT id,building,floor,campus,pointTypes,packet,lastSeen,lastAdvance FROM devices').filter(d => this.visible(user,d.building)).map(d => ({
      ...d, pointTypes:JSON.parse(d.pointTypes), online: Date.now()-d.lastAdvance < 12000 && !!JSON.parse(d.packet || '{}').samples?.length, packet: d.packet ? JSON.parse(d.packet) : null
    }));
  }
  expire() {
    this.run("UPDATE commands SET status='expired',result='设备未在有效期内确认执行' WHERE status='pending' AND expires<?", Date.now());
  }
  exchange(device, packet) {
    if (!validPacket(packet, device.id)) fail(400, '遥测协议或设备编号错误');
    const now = Date.now(), replay = packet.bridgeReplay === true;
    const received = Number.isFinite(packet.bridgeReceivedAt) ? Math.min(now,packet.bridgeReceivedAt) : now;
    if (!replay && device.boot === packet.bootId && packet.seq < device.seq) fail(409, '拒绝过期采样');
    this.transaction(() => {
      const advancing = device.boot !== packet.bootId || packet.seq > device.seq;
      const latest = packet.samples.at(-1);
      // Preserve only the latest frame in device status; full samples have their own table.
      if (!replay) this.run('UPDATE devices SET packet=?,lastSeen=?,lastAdvance=?,boot=?,seq=? WHERE id=?', JSON.stringify({...packet,samples:latest?[latest]:[]}),now,advancing?now:device.lastAdvance,packet.bootId,packet.seq,device.id);
      for (const f of packet.samples) {
        if (!Number(this.run('INSERT OR IGNORE INTO samples VALUES(?,?,?,?,?)',device.id,packet.bootId,f.seq,received-(packet.uptimeMs-f.uptimeMs),JSON.stringify(f)).changes)) continue;
        for (let m=0; m<7; m++) {
          if (f.levels[m] > 0) {
            const id = eventId(device.id,packet.bootId,f,m);
            if (Number(this.run('INSERT OR IGNORE INTO alerts(id,device,boot,baseline,metric,level,time,building,floor,snapshot) VALUES(?,?,?,?,?,?,?,?,?,?)',id,device.id,packet.bootId,f.calibrationId,m,f.levels[m],received-(packet.uptimeMs-f.uptimeMs),device.building,device.floor,JSON.stringify(f)).changes)) {
              const e = this.get('SELECT * FROM alerts WHERE id=?',id);
              this.notify(e,`${levels[e.level]} · ${metrics[m]}`,`${device.building} / ${device.floor} · ${device.id}`);
            }
          } else if ((m < 5 && (f.validMask & (1 << m))) || (m === 5 && (f.validMask & 27) === 27) || (m === 6 && f.validMask === (packet.requiredMask ?? 31) && f.calibrated)) {
            this.run("UPDATE alerts SET recovered=1 WHERE device=? AND boot=? AND baseline=? AND metric=? AND recovered=0 AND json_extract(snapshot,'$.seq')<=?",device.id,packet.bootId,f.calibrationId,m,f.seq);
          }
        }
      }
      // A long backlog can arrive after a newer recovery sample was already stored.
      // Reconcile against the live snapshot even when its sample was deduplicated.
      const live = replay ? (device.packet ? JSON.parse(device.packet) : null) : packet;
      const current = live?.samples.at(-1);
      if (current) for (let m=0;m<7;m++) {
        const valid = m<5 ? (current.validMask & (1<<m)) : m===5 ? (current.validMask & 27)===27 : current.validMask===(live.requiredMask??31) && current.calibrated;
        if (current.levels[m]===0 && valid) this.run("UPDATE alerts SET recovered=1 WHERE device=? AND boot=? AND baseline=? AND metric=? AND recovered=0 AND json_extract(snapshot,'$.seq')<=?",device.id,live.bootId,current.calibrationId,m,current.seq);
      }
      if (!replay && latest && packet.crackAlarmEnded && packet.crackEndedEventSeq === latest.eventSeq[0] && latest.levels[0] > 0) {
        const id=eventId(device.id,packet.bootId,latest,0), event=this.get('SELECT * FROM alerts WHERE id=?',id);
        if (event && !event.ended && !this.get("SELECT id FROM commands WHERE eventId=? AND status='pending'",id)) {
          this.run('UPDATE alerts SET ended=1,version=version+1 WHERE id=?',id);
          this.run('INSERT INTO actions(eventId,userId,actor,time,kind,note) VALUES(?,?,?,?,?,?)',id,'device','现场操作',now,'设备报告裂缝提示已结束','现场局域网命令已生效，风险测量仍保留');
          this.notify(event,'裂缝提示已在现场结束',`${device.building} / ${device.floor} · ${device.id}`,'release');
        }
      }
    });
    this.syncRecoveries();
    this.expire();
    return { acceptedSeq: packet.seq, commands: (replay ? [] : this.all("SELECT * FROM commands WHERE device=? AND status='pending' ORDER BY created LIMIT 10",device.id)).map(c=>{
      const e=this.get('SELECT * FROM alerts WHERE id=?',c.eventId);
      return { id:c.id, action:'crack-alarm/end', bootId:e.boot, calibrationId:e.baseline,eventSeq:JSON.parse(e.snapshot).eventSeq[0],expires:c.expires };
    }) };
  }
  act(user,id,input) {
    this.control(user);
    return this.transaction(()=>{
      const e=this.alert(user,id), note=required(input.note,'处置说明',1000);
      if (input.version !== e.version) fail(409,'事件已被其他人员更新，请刷新');
      const next=input.status;
      if (!((e.status===0 && next===1) || (e.status===1 && (next===2 || next===3)))) fail(409,'请先接单；已归档事件不能重复处理');
      if(next!==1&&!['admin','logistics'].includes(user.role)&&e.assigneeId&&e.assigneeId!==user.id)fail(403,'仅接单人或主管可以处置');
      const terminal=['Web','APP'].includes(input.terminal)?input.terminal:'Web';
      this.run('UPDATE alerts SET status=?,version=version+1,assigneeId=?,assignee=?,claimedAt=?,terminal=? WHERE id=?',next,next===1?user.id:e.assigneeId,next===1?user.name:e.assignee,next===1?Date.now():e.claimedAt,next===1?terminal:e.terminal,id);
      this.run("UPDATE deliveries SET status='cancelled',result='事件已接单' WHERE eventId=? AND status IN ('pending','blocked','failed')",id);
      this.audit(user,next===1?'接单':'处置',id,`${terminal}：${note}`);
      this.run('INSERT INTO actions(eventId,userId,actor,time,kind,note) VALUES(?,?,?,?,?,?)',id,user.id,user.name,Date.now(),['待确认','接单','完成处置','误报归档'][next],note);
      this.run('UPDATE actions SET terminal=? WHERE id=last_insert_rowid()',terminal);
      this.notify(e,next===1?`已被${user.name}认领`:'处置进度更新',`${user.name}：${note}`,'progress');
      return this.alert(user,id);
    });
  }
  endCrack(user,id,input) {
    this.control(user); this.expire();
    return this.transaction(()=>{
      const e=this.alert(user,id), d=this.device(user,e.device), reason=required(input.reason,'结束原因',500);
      const p=d.packet?JSON.parse(d.packet):null, f=p?.samples.at(-1), original=JSON.parse(e.snapshot);
      if (e.metric!==0 || e.recovered || !f || Date.now()-d.lastAdvance>=12000 || p.bootId!==e.boot || f.calibrationId!==e.baseline || f.eventSeq[0]!==original.eventSeq[0] || !f.levels[0]) fail(409,'设备离线或当前裂缝事件已变化，请刷新');
      if (e.ended && p.crackAlarmEnded && p.crackEndedEventSeq===original.eventSeq[0]) return this.get("SELECT * FROM commands WHERE eventId=? AND status='succeeded' ORDER BY created DESC LIMIT 1",id) || {id:'device-reported',status:'succeeded',result:'设备已报告本次裂缝提示结束'};
      const pending=this.get("SELECT * FROM commands WHERE eventId=? AND status='pending'",id);
      if (pending) return pending;
      const c={ id:randomUUID(),eventId:id,device:e.device,actor:user.name,reason,status:'pending',created:Date.now(),expires:Date.now()+30000 };
      this.run('INSERT INTO commands(id,eventId,device,actor,reason,status,created,expires) VALUES(?,?,?,?,?,?,?,?)',c.id,id,c.device,c.actor,reason,c.status,c.created,c.expires);
      this.run('INSERT INTO actions(eventId,userId,actor,time,kind,note) VALUES(?,?,?,?,?,?)',id,user.id,user.name,Date.now(),'请求结束裂缝提示',reason);
      return c;
    });
  }
  commandResult(device,id,input) {
    this.expire();
    const c=this.get('SELECT * FROM commands WHERE id=? AND device=?',id,device.id);
    if (!c) fail(404,'命令不存在');
    if (c.status!=='pending') return c;
    if (!['succeeded','failed'].includes(input.status)) fail(400,'执行状态错误');
    // A successful result requires an independently uploaded device state matching this event.
    if (input.status==='succeeded') {
      const p=JSON.parse(device.packet || '{}'), e=this.get('SELECT * FROM alerts WHERE id=?',c.eventId);
      if (Date.now()-device.lastAdvance>=12000 || !p.crackAlarmEnded || p.bootId!==e.boot || p.crackEndedEventSeq!==JSON.parse(e.snapshot).eventSeq[0] || p.samples?.at(-1)?.calibrationId!==e.baseline) fail(409,'尚未收到设备确认，请继续读取遥测');
    }
    this.transaction(()=>{
      this.run('UPDATE commands SET status=?,result=? WHERE id=?',input.status,String(input.result||'').slice(0,500),id);
      const e=this.get('SELECT * FROM alerts WHERE id=?',c.eventId);
      if(input.status==='succeeded') this.run('UPDATE alerts SET ended=1,version=version+1 WHERE id=?',e.id);
      this.run('INSERT INTO actions(eventId,userId,actor,time,kind,note) VALUES(?,?,?,?,?,?)',e.id,'device',c.actor,Date.now(),input.status==='succeeded'?'设备已结束裂缝提示':'裂缝提示结束失败',String(input.result||''));
      this.notify(e,input.status==='succeeded'?'裂缝提示已人工结束':'设备命令执行失败',`${c.actor}：${c.reason}`,input.status==='succeeded'?'release':'progress');
    });
    return this.get('SELECT * FROM commands WHERE id=?',id);
  }
  cleanup() { this.run('DELETE FROM samples WHERE time<?',Date.now()-7*86400000); this.run('DELETE FROM sessions WHERE expires<?',Date.now()); this.expire(); }
  close() { this.db.close(); }
}

Object.assign(Store.prototype, operations);
