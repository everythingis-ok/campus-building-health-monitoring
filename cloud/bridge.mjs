import { readFileSync, mkdirSync, readdirSync, writeFileSync, unlinkSync, renameSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { validPacket } from './protocol.mjs';

const configPath=resolve(process.argv[2]||join(dirname(fileURLToPath(import.meta.url)),'bridge.config.json'));
const config=JSON.parse(readFileSync(configPath,'utf8'));
const cloud=new URL(config.cloudUrl), board=new URL(config.boardUrl);
if(!['https:','http:'].includes(cloud.protocol) || !/^https?:$/.test(board.protocol) || !config.gatewayToken || !config.boardToken || !/^[A-Za-z0-9_-]{1,24}$/.test(config.deviceId)) throw Error('转发配置不完整');
if(cloud.protocol!=='https:' && !['localhost','127.0.0.1','::1','[::1]'].includes(cloud.hostname) && process.env.BM_ALLOW_HTTP!=='1') throw Error('公网必须使用 HTTPS；仅局域网联调可显式设置 BM_ALLOW_HTTP=1');
const spool=resolve(config.spoolDir||join(dirname(configPath),'data','spool',config.deviceId));mkdirSync(spool,{recursive:true});
let running=true,boot='',after=0,lastWarn=0;
const statusPath=join(dirname(configPath),'bridge-status.json');
let lastSuccess=0,lastAdvance=0,confirmedBoot='',confirmedSeq=0;
function status(error='') {
  const temp=statusPath+'.tmp';
  writeFileSync(temp,JSON.stringify({deviceId:config.deviceId,pid:process.pid,updatedAt:Date.now(),
    lastSuccess,lastAdvance,bootId:confirmedBoot,seq:confirmedSeq,error,queued:readdirSync(spool).filter(n=>n.endsWith('.json')).length}));
  renameSync(temp,statusPath);
}
for(const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>{running=false;});
async function request(base,path,body,headers={}) {
  const r=await fetch(new URL(path,base),{method:body?'POST':'GET',body:body?JSON.stringify(body):undefined,headers:{...headers,...(body?{'Content-Type':'application/json'}:{})},signal:AbortSignal.timeout(5000),redirect:'error'});
  const data=await r.json();if(!r.ok) throw Error(`${r.status} ${data.error||r.statusText}`);return data;
}
const cloudHeaders={'Authorization':`Bearer ${config.gatewayToken}`,'X-Device-Id':config.deviceId};
async function exchange(packet) {return request(cloud,'/api/gateway/exchange',packet,cloudHeaders);}
async function execute(command) {
  if(Date.now()>=command.expires) return;
  try {
    if(command.action!=='crack-alarm/end') throw Error('不支持的设备命令');
    const query=new URLSearchParams({boot:command.bootId,baseline:String(command.calibrationId),event:String(command.eventSeq)});
    await request(board,`/api/v1/crack-alarm/end?${query}`,{}, {'X-BM-Token':config.boardToken});
    // HTTP 202 is acceptance only. Confirm SensorTask actually applied the state.
    let confirmed=false;
    for(let i=0;i<5 && Date.now()<command.expires;i++) {
      const p=await request(board,'/api/v1/telemetry?after=0&boot=');
      if(!validPacket(p,config.deviceId)) throw Error('设备响应协议错误');
      await exchange(p);
      if(p.bootId===command.bootId && p.crackAlarmEnded && p.crackEndedEventSeq===command.eventSeq && p.samples.at(-1)?.calibrationId===command.calibrationId) {confirmed=true;break;}
      await delay(300);
    }
    if(!confirmed) throw Error('设备尚未确认执行，或事件已经变化');
    await request(cloud,`/api/gateway/commands/${command.id}/result`,{status:'succeeded',result:'设备遥测已确认本次裂缝声光提示结束'},cloudHeaders);
  }catch(e) {
    try {await request(cloud,`/api/gateway/commands/${command.id}/result`,{status:'failed',result:e.message},cloudHeaders);}catch{}
    console.warn('命令未成功确认:',command.id,e.message);
  }
}
console.log(`转发已启动：${config.deviceId}，每 ${config.intervalMs||2000}ms 采集；缓存目录 ${spool}`);
while(running) {
  try {
    const p=await request(board,`/api/v1/telemetry?after=${after}&boot=${boot}`);
    p.bridgeReceivedAt=Date.now();
    if(!validPacket(p,config.deviceId)) throw Error('遥测协议或设备编号不匹配');
    if(p.seq) {
      const name=`${p.bootId}-${String(p.seq).padStart(12,'0')}.json`;
      const target=join(spool,name),temp=target+'.tmp';
      writeFileSync(temp,JSON.stringify(p));renameSync(temp,target);
      boot=p.bootId;after=p.seq;
    }
    // Old packets are replayed only for history; never execute commands against stale snapshots.
    const queued=[];
    for(const name of readdirSync(spool).filter(n=>/^[a-f0-9]{16}-\d{12}\.json$/i.test(n))) {
      try {
        const cached=JSON.parse(readFileSync(join(spool,name),'utf8'));
        if(!validPacket(cached,config.deviceId)) throw Error('缓存协议无效');
        queued.push({name,packet:cached});
      }catch(e){renameSync(join(spool,name),join(spool,name+'.invalid'));console.warn('已隔离损坏缓存:',name,e.message);}
    }
    const pending=queued.sort((a,b)=>(a.packet.bridgeReceivedAt||0)-(b.packet.bridgeReceivedAt||0));
    // Upload cached samples with their original board clock and receipt time. See replay endpoint handling.
    for(const item of pending.slice(0,30)) {
      const name=item.name,cached=item.packet;
      if(cached.bootId!==p.bootId || cached.seq<p.seq) {
        await request(cloud,'/api/gateway/exchange',{...cached,bridgeReplay:true},cloudHeaders);
        unlinkSync(join(spool,name));
      }
    }
    const result=await exchange(p);
    const current=join(spool,`${p.bootId}-${String(p.seq).padStart(12,'0')}.json`);
    if(p.seq) {try{unlinkSync(current);}catch{}}
    lastSuccess=Date.now();
    if(p.samples.length && (confirmedBoot!==p.bootId || confirmedSeq<p.seq)) lastAdvance=lastSuccess;
    confirmedBoot=p.bootId;confirmedSeq=p.seq;status();
    for(const command of result.commands) await execute(command);
  }catch(e) {console.warn(new Date().toISOString(),e.message);status(e.message);}
  const count=readdirSync(spool).length;
  if(count>10000 && Date.now()-lastWarn>60000) {console.warn(`离线缓存已累计 ${count} 个批次，请检查云端连接和磁盘空间`);lastWarn=Date.now();}
  await delay(Math.max(500,config.intervalMs||2000));
}
