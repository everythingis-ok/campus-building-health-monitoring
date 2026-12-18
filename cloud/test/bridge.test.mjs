import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { createApp } from '../server.mjs';

test('real bridge process uploads packets and waits for device-applied state before command success',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'bm-bridge-')),app=createApp({adminPassword:'Bridge-test-2026'});
  let seq=2,ended=0,requests=0,child;
  const board=http.createServer((req,res)=>{
    const url=new URL(req.url,'http://board');res.setHeader('Content-Type','application/json');
    if(req.method==='POST') {
      requests++;
      if(req.headers['x-bm-token']!=='board-secret' || url.searchParams.get('boot')!=='0123456789abcdef' || url.searchParams.get('event')!=='2') {res.writeHead(409);res.end('{}');return;}
      setTimeout(()=>{ended=2;},350);res.writeHead(202);res.end('{"accepted":true}');return;
    }
    const frame={seq:++seq,uptimeMs:seq*1000,validMask:31,calibrated:true,calibrationId:1,crackVoltage:.5,displacementMm:1.2,crackWidthMm:1.2,tiltPitchDeg:0,tiltRollDeg:0,vibrationRmsG:.005,vibrationPeakG:.01,temperatureC:25,humidityPct:50,deltaTemperatureC:0,deltaHumidityPct:0,levels:[2,0,0,0,0,0,0],eventSeq:[2,0,0,0,0,0,0]};
    res.end(JSON.stringify({protocol:1,deviceId:'BM-001',bootId:'0123456789abcdef',seq,uptimeMs:seq*1000+100,gap:false,alarmOn:!ended,alarmHardwareOk:true,batteryValid:false,batteryMv:0,batteryPercent:0,crackAlarmEnded:!!ended,crackEndedEventSeq:ended,samples:[frame]}));
  });
  try {
    await new Promise(r=>app.server.listen(0,'127.0.0.1',r));await new Promise(r=>board.listen(0,'127.0.0.1',r));
    const user=app.store.auth(app.store.login('admin','Bridge-test-2026').token);
    const d=app.store.createDevice({id:'BM-001',building:'教学楼',floor:'2层'});
    const config=join(dir,'config.json');writeFileSync(config,JSON.stringify({cloudUrl:`http://127.0.0.1:${app.server.address().port}`,deviceId:d.id,gatewayToken:d.gatewayToken,boardUrl:`http://127.0.0.1:${board.address().port}`,boardToken:'board-secret',intervalMs:500,spoolDir:join(dir,'spool')}));
    child=spawn(process.execPath,[fileURLToPath(new URL('../bridge.mjs',import.meta.url)),config],{stdio:['ignore','pipe','pipe'],windowsHide:true});
    let output='';child.stdout.on('data',b=>{output+=b;});child.stderr.on('data',b=>{output+=b;});
    const wait=async condition=>{for(let i=0;i<60;i++){if(condition())return;await delay(100);}throw Error('Bridge timeout: '+output);};
    await wait(()=>!!app.store.get('SELECT id FROM alerts LIMIT 1'));
    await wait(()=>existsSync(join(dir,'bridge-status.json')));
    const status=JSON.parse(readFileSync(join(dir,'bridge-status.json'),'utf8'));
    assert.equal(status.deviceId,'BM-001');assert.ok(status.seq>0);assert.ok(status.lastAdvance>0);
    assert.equal(status.error,'');assert.equal(status.queued,0);
    assert.ok(!JSON.stringify(status).includes(d.gatewayToken));
    const event=app.store.get('SELECT * FROM alerts LIMIT 1');
    const c=app.store.endCrack(user,event.id,{reason:'集成测试现场复核'});
    await wait(()=>app.store.get('SELECT status FROM commands WHERE id=?',c.id).status==='succeeded');
    assert.equal(requests,1);assert.equal(app.store.get('SELECT ended FROM alerts WHERE id=?',event.id).ended,1);
    assert.ok(JSON.parse(app.store.get('SELECT packet FROM devices').packet).crackAlarmEnded);
  }finally{
    if(child){child.kill();await new Promise(r=>{if(child.exitCode!==null)r();else child.once('exit',r);});}
    await new Promise(r=>board.close(r));await app.close();rmSync(dir,{recursive:true,force:true});
  }
});
