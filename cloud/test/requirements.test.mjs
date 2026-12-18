import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../store.mjs';
import { createApp } from '../server.mjs';
import { dispatchDeliveries } from '../operations.mjs';
import { workbook } from '../xlsx.mjs';
const password='Requirements-test-2026';
function packet(seq=1,level=1,event=1){return {protocol:1,deviceId:'TEST',bootId:'0123456789abcdef',seq,uptimeMs:seq*1000,gap:false,alarmOn:level>0,alarmHardwareOk:true,batteryValid:false,batteryMv:0,batteryPercent:0,samples:[{seq,uptimeMs:seq*1000,validMask:31,calibrated:true,calibrationId:1,crackVoltage:1,displacementMm:1,crackWidthMm:2,tiltPitchDeg:0,tiltRollDeg:0,vibrationRmsG:0,vibrationPeakG:0,temperatureC:25,humidityPct:50,deltaTemperatureC:0,deltaHumidityPct:0,levels:[level,0,0,0,0,0,0],eventSeq:[level?event:0,0,0,0,0,0,0]}]};}
function setup(){const s=new Store(':memory:',password);const users={admin:s.login('admin',password).user};for(const [name,role,buildings] of [['property','property',['A']],['second','property',['A']],['logistics','logistics',['*']],['security','security',['*']],['leader','leader',['*']],['outsider','property',['B']]])users[name]=s.createUser({username:name,password,name,role,buildings,wecomUserId:name});s.createDevice({id:'TEST',building:'A',floor:'2'});const ingest=(seq,level,event)=>s.exchange(s.get('SELECT * FROM devices WHERE id=?','TEST'),packet(seq,level,event));return {s,users,ingest};}
test('role routing, original recipients recovery, evacuation, and quiet period',()=>{const {s,users,ingest}=setup();try{
  ingest(1,1,1);assert.equal(s.inbox(users.property).items.length,1);assert.equal(s.inbox(users.logistics).items.length,0);assert.equal(s.inbox(users.leader).items.length,0);assert.equal(s.inbox(users.outsider).items.length,0);
  const event=s.get('SELECT * FROM alerts');assert.equal(event.dueAt-event.time,86400000);
  s.setEvacuation(users.admin,event.id,{version:0,note:'演练人员疏散'});assert.equal(s.inbox(users.security).items.length,1);
  ingest(2,0,0);const recovery=s.inbox(users.property).items.filter(n=>n.kind==='recovery');assert.equal(recovery.length,1);assert.equal(recovery[0].system,false);assert.equal(recovery[0].popup,false);ingest(3,0,0);assert.equal(s.inbox(users.property).items.filter(n=>n.kind==='recovery').length,1);
  s.setRules(users.admin,{...s.rules(),quietStart:'00:00',quietEnd:'00:00'});ingest(4,2,4);assert.equal(s.inbox(users.logistics).items.at(-1).system,false);assert.equal(s.inbox(users.logistics).items.at(-1).popup,false);
  assert.ok(s.get("SELECT nextAt FROM deliveries WHERE eventId=(SELECT id FROM alerts WHERE level=2) AND phase='event'").nextAt>Date.now());
  ingest(5,3,5);assert.equal(s.inbox(users.security).items.at(-1).system,true);assert.equal(s.inbox(users.security).items.at(-1).popup,true);
  assert.ok(s.get("SELECT nextAt FROM deliveries WHERE eventId=(SELECT id FROM alerts WHERE level=3) AND phase='event'").nextAt<=Date.now());
}finally{s.close();}});
test('claim records assignee, terminal, deadline and response time; conflict and transfer permissions',()=>{const {s,users,ingest}=setup();try{
  ingest(1,2,1);const e=s.get('SELECT * FROM alerts');assert.equal(e.dueAt-e.time,7200000);
  const claim=s.act(users.property,e.id,{status:1,version:0,note:'现场接单',terminal:'APP'});assert.equal(claim.assignee,users.property.name);assert.equal(claim.terminal,'APP');assert.ok(claim.claimedAt);
  assert.throws(()=>s.act(users.second,e.id,{status:1,version:0,note:'抢单'}),/更新/);
  assert.throws(()=>s.act(users.second,e.id,{status:2,version:1,note:'越权归档'}),/接单人/);
  assert.throws(()=>s.transfer(users.property,e.id,{version:1,userId:users.outsider.id,note:'错误范围'}),/无权/);
  const moved=s.transfer(users.property,e.id,{version:1,userId:users.second.id,note:'交班',terminal:'Web'});assert.equal(moved.assignee,'second');
  s.act(users.second,e.id,{status:2,version:2,note:'复核完成'});const r=s.report(users.admin);assert.equal(r.archiveRate,1);assert.equal(r.responseCount,1);assert.ok(r.averageResponseMs>=0);assert.equal(s.report(users.outsider).total,0);
  const count=s.inbox(users.property).items.length;s.tick(Date.now()+86400000);assert.equal(s.inbox(users.property).items.length,count);assert.ok(s.inbox(users.property).items.every(n=>!n.system&&!n.popup));
}finally{s.close();}});
test('group webhook sends a new urgent alert and one overdue reminder to eligible members',async()=>{const {s,users,ingest}=setup();try{
  ingest(1,3,1);const e=s.get('SELECT * FROM alerts');assert.equal(e.dueAt-e.time,180000);
  assert.equal(s.get("SELECT count(*) n FROM deliveries WHERE phase='event'").n,1);
  await dispatchDeliveries(s,{webhookUrl:'',now:Date.now()+1});assert.equal(s.get("SELECT status FROM deliveries WHERE phase='event'").status,'blocked');
  const requests=[],fetcher=async(url,opts)=>{requests.push({url,body:JSON.parse(opts.body)});return {ok:true,json:async()=>({errcode:0,errmsg:'ok'})};};
  const webhookUrl='https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=test-key-0123456789abcdef0123456789';
  await dispatchDeliveries(s,{webhookUrl:'https://wrong.example/cgi-bin/webhook/send?key=test-key-0123456789abcdef0123456789',fetcher,now:Date.now()+61001});assert.equal(requests.length,0);
  await dispatchDeliveries(s,{webhookUrl,fetcher,now:Date.now()+121001});
  assert.equal(requests.length,1);assert.equal(requests[0].url,webhookUrl);assert.equal(requests[0].body.msgtype,'text');
  assert.match(requests[0].body.text.content,/新预警/);
  assert.deepEqual(requests[0].body.text.mentioned_list.sort(),['property','second','logistics','security'].sort());
  assert.ok(!requests[0].body.text.mentioned_list.includes('@all'));
  assert.equal(s.get("SELECT status FROM deliveries WHERE phase='event'").status,'accepted');
  s.tick(e.dueAt+1);s.tick(e.dueAt+2);
  assert.equal(s.get("SELECT count(*) n FROM deliveries WHERE phase='overdue'").n,1);
  await dispatchDeliveries(s,{webhookUrl,fetcher,now:e.dueAt+1});assert.equal(requests.length,2);
  assert.match(requests[1].body.text.content,/确认超时/);
  await dispatchDeliveries(s,{webhookUrl,fetcher,now:e.dueAt+181001});assert.equal(requests.length,2);
  s.act(users.property,e.id,{version:0,status:1,note:'已接单'});s.tick(e.dueAt+86400000);
  assert.equal(s.get("SELECT count(*) n FROM deliveries WHERE status IN ('pending','blocked','failed')").n,0);
}finally{s.close();}});
test('group webhook failure retries, then recovery cancels the pending message',async()=>{const {s,ingest}=setup();try{
  ingest(1,2,1);const e=s.get('SELECT * FROM alerts');
  let calls=0;const webhookUrl='https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=test-key-0123456789abcdef0123456789';
  await dispatchDeliveries(s,{webhookUrl,fetcher:async()=>{calls++;return {ok:true,json:async()=>({errcode:93000})};},now:Date.now()+1});
  assert.equal(calls,1);assert.equal(s.get('SELECT status FROM deliveries').status,'failed');
  ingest(2,0,0);assert.equal(s.get('SELECT status FROM deliveries').status,'cancelled');
  await dispatchDeliveries(s,{webhookUrl,fetcher:async()=>{calls++;throw Error('unexpected send');},now:e.dueAt+120000});assert.equal(calls,1);
}finally{s.close();}});
test('leadership receives only previous-day urgent digest, once per day and permission scope',()=>{const {s,users,ingest}=setup();try{
  ingest(1,3,1);const now=Date.parse('2026-11-05T09:00:00+08:00');s.run('UPDATE alerts SET time=?',Date.parse('2026-11-04T12:00:00+08:00'));s.tick(now);s.tick(now+1000);const n=s.inbox(users.leader).items;assert.equal(n.length,1);assert.equal(n[0].kind,'digest');assert.match(n[0].body,/紧急事件 1 条/);assert.equal(n[0].system,false);
  assert.equal(s.inbox({...users.leader,buildings:['B']}).items.length,0);
}finally{s.close();}});
test('management edits apply without client hardcoding and exports contain real OOXML',()=>{const {s,users,ingest}=setup();try{
  s.updateUser(users.admin,users.property.id,{name:'值班甲',role:'property',buildings:['B'],wecomUserId:'user_a'});assert.equal(s.get('SELECT wecomUserId FROM users WHERE id=?',users.property.id).wecomUserId,'user_a');
  s.updateDevice(users.admin,'TEST',{building:'A',floor:'3',campus:'东校区',pointTypes:[0,2]});assert.deepEqual(s.devices(users.admin)[0].pointTypes,[0,2]);
  ingest(1,2,1);const bytes=workbook(s.report(users.admin));assert.equal(bytes.readUInt32LE(),0x04034b50);assert.ok(bytes.includes(Buffer.from('xl/worksheets/sheet6.xml')));assert.ok(bytes.includes(Buffer.from('事件明细')));
}finally{s.close();}});
test('authenticated long-poll wakes a second terminal within 2 seconds after claim',async()=>{
 const app=createApp({adminPassword:password});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${app.server.address().port}`;
 try{const session=app.store.login('admin',password),headers={Authorization:'Bearer '+session.token,'Content-Type':'application/json'};app.store.createDevice({id:'TEST',building:'A',floor:'2'});app.store.exchange(app.store.get('SELECT * FROM devices'),packet(1,3,1));const event=app.store.get('SELECT * FROM alerts');
 const first=await (await fetch(base+'/api/changes?after=0',{headers})).json();const started=Date.now(),waiting=fetch(base+'/api/changes?after='+first.revision,{headers}).then(r=>r.json());
 await new Promise(r=>setTimeout(r,30));const claim=await fetch(base+'/api/alerts/'+encodeURIComponent(event.id)+'/actions',{method:'POST',headers,body:JSON.stringify({version:0,status:1,note:'远程接单'})});assert.equal(claim.status,200);const changed=await waiting;assert.ok(changed.revision>first.revision);assert.ok(Date.now()-started<2000);
 const detail=await (await fetch(base+'/api/alerts/'+encodeURIComponent(event.id),{headers})).json();assert.equal(detail.event.assignee,'系统管理员');assert.equal(detail.event.terminal,'APP');
 }finally{await app.close();}
});
