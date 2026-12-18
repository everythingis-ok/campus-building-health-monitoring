import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server.mjs';
import { Store } from '../store.mjs';

const password='Test-password-2026';
export function packet(seq=3,level=2,event=2) {
  const f={seq,uptimeMs:seq*1000,validMask:31,calibrated:true,calibrationId:1,crackVoltage:.5,displacementMm:1.2,crackWidthMm:1.2,tiltPitchDeg:0,tiltRollDeg:0,vibrationRmsG:.005,vibrationPeakG:.01,temperatureC:25,humidityPct:50,deltaTemperatureC:0,deltaHumidityPct:0,levels:[level,0,0,0,0,0,0],eventSeq:[level?event:0,0,0,0,0,0,0]};
  return {protocol:1,deviceId:'BM-001',bootId:'0123456789abcdef',seq,uptimeMs:seq*1000+100,oldestSeq:seq,gap:false,alarmOn:level>0,alarmHardwareOk:true,batteryValid:false,batteryMv:0,batteryPercent:0,crackAlarmEnded:false,crackEndedEventSeq:0,samples:[f]};
}
test('late offline backlog respects newer recovery and cannot roll live state back',()=>{
  const store=new Store(':memory:',password);
  try {
    store.createDevice({id:'BM-001',building:'教学楼',floor:'2层'});
    store.exchange(store.get('SELECT * FROM devices'),packet(100,0,0));
    store.exchange(store.get('SELECT * FROM devices'),{...packet(20,2,20),bridgeReplay:true,bridgeReceivedAt:Date.now()-80000});
    assert.equal(store.get('SELECT recovered FROM alerts').recovered,1);
    assert.equal(JSON.parse(store.get('SELECT packet FROM devices').packet).seq,100);
    store.exchange(store.get('SELECT * FROM devices'),packet(101,3,101));
    store.exchange(store.get('SELECT * FROM devices'),{...packet(21,0,0),bridgeReplay:true});
    assert.equal(store.get('SELECT recovered FROM alerts WHERE level=3').recovered,0);
  }finally{store.close();}
});
test('cloud API: authorization, replay, fan-out, conflicts, device execution, expiration and persistence',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'bm-cloud-')),database=join(dir,'test.db');
  let app=createApp({database,adminPassword:password});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
  const base=`http://127.0.0.1:${app.server.address().port}`;
  async function call(path,body,token='',headers={}) {
    const r=await fetch(base+path,{method:body?'POST':'GET',headers:{...headers,...(token?{Authorization:`Bearer ${token}`} : {}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
    return {status:r.status,body:await r.json(),headers:r.headers};
  }
  try {
    assert.equal((await call('/api/devices')).status,401);
    assert.equal((await call('/api/auth/login',{username:'admin',password:'bad'})).status,401);
    const login=await call('/api/auth/login',{username:'admin',password});assert.equal(login.status,200);
    assert.match(login.headers.get('set-cookie'),/HttpOnly; SameSite=Strict/);
    const admin=login.body.token;
    const users={};
    for(const [username,role,buildings] of [['property','property',['教学楼']],['logistics','logistics',['*']],['security','security',['*']],['outsider','property',['图书馆']]]) {
      assert.equal((await call('/api/users',{username,password,name:username,role,buildings},admin)).status,201);
      users[username]=(await call('/api/auth/login',{username,password})).body.token;
    }
    const d=await call('/api/devices',{id:'BM-001',building:'教学楼',floor:'2层'},admin);assert.equal(d.status,201);
    const gateway=d.body.gatewayToken,head={'X-Device-Id':'BM-001'};
    assert.equal((await call('/api/gateway/exchange',packet(),admin,head)).status,401);
    assert.equal((await call('/api/gateway/exchange',{...packet(),deviceId:'wrong'},gateway,head)).status,400);
    assert.equal((await call('/api/gateway/exchange',packet(),gateway,head)).status,200);
    await call('/api/gateway/exchange',packet(),gateway,head);
    const events=(await call('/api/alerts',null,admin)).body;assert.equal(events.length,1);
    const id=events[0].id,path='/api/alerts/'+encodeURIComponent(id);
    assert.equal((await call('/api/alerts',null,users.outsider)).body.length,0);
    assert.equal((await call(path,null,users.outsider)).status,404);
    assert.equal((await call('/api/devices',null,users.outsider)).body.length,0);
    assert.equal((await call('/api/users',null,users.property)).status,403);
    assert.equal((await call('/api/notifications?after=0',null,users.property)).body.items.length,1);
    // Reading on phone A does not consume phone B's inbox, even with the same account.
    assert.equal((await call('/api/notifications?after=0',null,users.property)).body.items.length,1);
    assert.equal((await call('/api/notifications?after=0',null,users.logistics)).body.items.length,1);
    assert.equal((await call('/api/notifications?after=0',null,users.security)).body.items.length,0);
    assert.equal((await call(path+'/actions',{status:1,version:0,note:'只读账号尝试操作'},users.security)).status,403);
    assert.equal((await call(path+'/actions',{status:1,version:0,note:'值班人员已到现场'},users.property)).status,200);
    assert.equal((await call(path+'/actions',{status:1,version:0,note:'另一人同时接单'},users.logistics)).status,409);
    assert.equal((await call(path+'/actions',{status:2,version:1,note:'已完成修缮复核'},users.logistics)).status,200);
    assert.equal((await call(path+'/actions',{status:2,version:2,note:'重复归档'},users.property)).status,409);
    const c=(await call(path+'/end-crack',{reason:'现场确认后结束本次提示'},users.property)).body;
    assert.equal(c.status,'pending');
    assert.equal((await call(path+'/end-crack',{reason:'重复点击'},users.property)).body.id,c.id);
    let exchange=await call('/api/gateway/exchange',packet(4),gateway,head);assert.equal(exchange.body.commands[0].id,c.id);
    assert.equal((await call(`/api/gateway/commands/${c.id}/result`,{status:'succeeded'},gateway,head)).status,409);
    const confirmed={...packet(5),crackAlarmEnded:true,crackEndedEventSeq:2};
    await call('/api/gateway/exchange',confirmed,gateway,head);
    assert.equal((await call(`/api/gateway/commands/${c.id}/result`,{status:'succeeded',result:'遥测确认'},gateway,head)).body.status,'succeeded');
    assert.equal((await call(path,null,admin)).body.event.ended,1);
    assert.equal((await call('/api/devices',null,admin)).body[0].packet.samples[0].levels[0],2);
    // Replay cannot regress the live device or make it online, but history is retained.
    await call('/api/gateway/exchange',{...packet(2),bridgeReplay:true,bridgeReceivedAt:Date.now()-60000},gateway,head);
    assert.equal((await call('/api/devices',null,admin)).body[0].packet.seq,5);
    assert.equal((await call('/api/gateway/exchange',packet(3),gateway,head)).status,409);
    await call('/api/gateway/exchange',packet(6,3,6),gateway,head);
    assert.ok((await call('/api/notifications?after=0',null,users.security)).body.items.length>0);
    assert.equal((await call(path+'/end-crack',{reason:'对旧事件操作'},users.property)).status,409);
    const newer=(await call('/api/alerts',null,admin)).body.find(e=>e.level===3);
    const expired=(await call('/api/alerts/'+encodeURIComponent(newer.id)+'/end-crack',{reason:'超时测试'},admin)).body;
    app.store.run('UPDATE commands SET expires=? WHERE id=?',Date.now()-1,expired.id);
    const result=await call('/api/gateway/exchange',packet(7,3,6),gateway,head);
    assert.equal(result.body.commands.length,0);
    assert.equal((await call('/api/alerts/'+encodeURIComponent(newer.id),null,admin)).body.commands[0].status,'expired');
    // A command issued directly over the LAN must also become visible to every cloud terminal.
    await call('/api/gateway/exchange',{...packet(8,3,6),crackAlarmEnded:true,crackEndedEventSeq:6},gateway,head);
    assert.equal((await call('/api/alerts/'+encodeURIComponent(newer.id),null,admin)).body.event.ended,1);
    app.store.run('UPDATE devices SET lastAdvance=? WHERE id=?',Date.now()-13000,'BM-001');
    assert.equal((await call('/api/devices',null,admin)).body[0].online,false);
    assert.equal((await call('/api/alerts/'+encodeURIComponent(newer.id)+'/end-crack',{reason:'离线设备操作'},admin)).status,409);
    assert.equal((await call('/api/users',{username:'hacker',password,name:'test',role:'admin',buildings:['*']},admin,{Origin:'https://evil.example'})).status,403);
    await app.close();app=null;
    app=createApp({database,adminPassword:'unused-existing-password'});
    assert.equal(app.store.get('SELECT COUNT(*) AS n FROM alerts').n,2);
    assert.equal(app.store.get('SELECT status FROM commands WHERE id=?',c.id).status,'succeeded');
    assert.ok(app.store.get('SELECT COUNT(*) AS n FROM notifications').n>0);
  } finally {if(app)await app.close();rmSync(dir,{recursive:true,force:true});}
});
