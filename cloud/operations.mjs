import { randomUUID } from 'node:crypto';
import { metrics } from './protocol.mjs';

const bad = (message, status=400) => { const e=new Error(message);e.status=status;throw e; };
const text = (v,max=100) => { if(typeof v!=='string'||!v.trim()||v.length>max)bad('字段为空或超长');return v.trim(); };
const roles=['admin','property','logistics','security','leader'];
const day = t => new Date(t+8*3600000).toISOString().slice(0,10);
const defaults={propertyMin:1,logisticsMin:2,securityMin:3,quietStart:'',quietEnd:'',reminderMinutes:5,digestHour:8};
export function migrate(s) {
  const add=(table,column,definition)=>{if(!s.all(`PRAGMA table_info(${table})`).some(c=>c.name===column))s.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);};
  for(const [t,c,d] of [
    ['users','wecomUserId',"TEXT DEFAULT ''"],['devices','campus',"TEXT DEFAULT '默认校区'"],['devices','pointTypes',"TEXT DEFAULT '[0,1,2,3]'"],
    ['alerts','assigneeId',"TEXT DEFAULT ''"],['alerts','assignee',"TEXT DEFAULT ''"],['alerts','claimedAt','INTEGER DEFAULT 0'],['alerts','terminal',"TEXT DEFAULT ''"],
    ['alerts','dueAt','INTEGER DEFAULT 0'],['alerts','escalated','INTEGER DEFAULT 0'],['alerts','recoveryNotified','INTEGER DEFAULT 0'],['alerts','evacuation','INTEGER DEFAULT 0'],
    ['actions','terminal',"TEXT DEFAULT ''"],['notifications','kind',"TEXT DEFAULT 'event'"],['notifications','system','INTEGER DEFAULT 1'],['notifications','popup','INTEGER DEFAULT 0']
  ]) add(t,c,d);
  s.db.exec(`CREATE TABLE IF NOT EXISTS recipients(eventId TEXT,userId TEXT,PRIMARY KEY(eventId,userId));
    CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT);
    CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY AUTOINCREMENT,time INTEGER,actor TEXT,kind TEXT,target TEXT,detail TEXT);
    CREATE TABLE IF NOT EXISTS buildings(name TEXT PRIMARY KEY,campus TEXT);
    CREATE TABLE IF NOT EXISTS deliveries(id TEXT PRIMARY KEY,eventId TEXT,userId TEXT,channel TEXT,phase TEXT,status TEXT,attempts INTEGER DEFAULT 0,nextAt INTEGER,result TEXT DEFAULT '',UNIQUE(eventId,userId,channel,phase));
    CREATE TABLE IF NOT EXISTS digests(userId TEXT,date TEXT,PRIMARY KEY(userId,date));`);
  s.run("INSERT OR IGNORE INTO settings VALUES('rules',?)",JSON.stringify(defaults));
  s.run('INSERT OR IGNORE INTO buildings SELECT DISTINCT building,campus FROM devices');
  s.run('INSERT OR IGNORE INTO recipients SELECT DISTINCT eventId,userId FROM notifications WHERE eventId IN (SELECT id FROM alerts)');
  s.run('UPDATE alerts SET dueAt=time+CASE level WHEN 3 THEN 180000 WHEN 2 THEN 7200000 ELSE 86400000 END WHERE dueAt=0');
  s.run("UPDATE deliveries SET status='pending' WHERE status='sending'");
  s.run("UPDATE deliveries SET status='cancelled',result='已切换企业微信群机器人' WHERE channel='wecom' AND status IN ('pending','blocked','failed','sending')");
}
export const operations={
  audit(user,kind,target,detail=''){this.run('INSERT INTO audit(time,actor,kind,target,detail) VALUES(?,?,?,?,?)',Date.now(),user?.name||'系统',kind,target,detail);},
  rules(){return JSON.parse(this.get("SELECT value FROM settings WHERE key='rules'").value);},
  setRules(user,input){
    const r={...defaults,...input};
    for(const k of ['propertyMin','logisticsMin','securityMin'])if(!Number.isInteger(r[k])||r[k]<1||r[k]>3)bad('推送等级需为1至3');
    for(const k of ['quietStart','quietEnd'])if(r[k]!==''&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(r[k]))bad('静默时间格式为 HH:mm');
    if(!!r.quietStart!==!!r.quietEnd)bad('静默开始和结束需同时填写');
    if(!Number.isInteger(r.reminderMinutes)||r.reminderMinutes<1||r.reminderMinutes>1440||!Number.isInteger(r.digestHour)||r.digestHour<0||r.digestHour>23)bad('提醒间隔或汇总时间无效');
    this.run("UPDATE settings SET value=? WHERE key='rules'",JSON.stringify(r));this.audit(user,'修改推送规则','rules',JSON.stringify(r));return r;
  },
  quiet(now=Date.now()) {const r=this.rules(),hh=new Date(now+8*3600000).toISOString().slice(11,16);return !!r.quietStart && (r.quietStart<r.quietEnd?hh>=r.quietStart&&hh<r.quietEnd:hh>=r.quietStart||hh<r.quietEnd);},
  quietEndAt(now=Date.now()) {
    if(!this.quiet(now))return now;
    const [hour,minute]=this.rules().quietEnd.split(':').map(Number),local=new Date(now+8*3600000);
    let remaining=hour*60+minute-local.getUTCHours()*60-local.getUTCMinutes();
    if(remaining<=0)remaining+=1440;
    return now+remaining*60000;
  },
  eligible(u,e){const r=this.rules();return this.visible(u,e.building)&&u.role!=='leader'&&(u.role==='admin'||e.level>=r[u.role+'Min']||(u.role==='security'&&e.evacuation));},
  enqueue(e,u,channel,phase,now=Date.now()){
    this.run("INSERT OR IGNORE INTO deliveries(id,eventId,userId,channel,phase,status,nextAt) VALUES(?,?,?,?,?,'pending',?)",randomUUID(),e.id,u.id,channel,phase,now);
  },
  notify(event,title,body,kind='event'){
    const current=this.get('SELECT * FROM alerts WHERE id=?',event.id)||event,initial=kind==='event'&&!this.get('SELECT 1 FROM recipients WHERE eventId=?',event.id);
    const users=this.all('SELECT * FROM users').map(u=>({...u,buildings:JSON.parse(u.buildings)}));
    const recipients=initial?users.filter(u=>this.eligible(u,current)):users.filter(u=>this.visible(u,current.building)&&this.get('SELECT 1 FROM recipients WHERE eventId=? AND userId=?',event.id,u.id));
    const recovery=kind==='recovery'||kind==='release',now=Date.now();
    for(const u of recipients){
      this.run('INSERT OR IGNORE INTO recipients VALUES(?,?)',event.id,u.id);
      const audible=!recovery && current.status===0 && (current.level===3||!this.quiet(now));
      this.run('INSERT INTO notifications(userId,eventId,title,body,time,kind,system,popup) VALUES(?,?,?,?,?,?,?,?)',u.id,event.id,title,body,now,kind,audible?1:0,audible&&current.level>=2?1:0);
    }
    if(initial){
      this.run('UPDATE alerts SET dueAt=? WHERE id=?',current.time+({1:86400000,2:7200000,3:180000}[current.level]),current.id);
      if(recipients.length&&current.level>=2)this.enqueue(current,{id:'group'},'wecom-webhook','event',current.level===3?now:this.quietEndAt(now));
    }
  },
  syncRecoveries(){
    for(const e of this.all('SELECT * FROM alerts WHERE recovered=1 AND recoveryNotified=0')){
      this.run('UPDATE alerts SET recoveryNotified=1 WHERE id=?',e.id);this.notify(e,'指标已恢复',`${e.building} / ${e.floor} · ${metrics[e.metric]}，仅留痕，无需确认`,'recovery');
      this.run("UPDATE deliveries SET status='cancelled',result='指标已恢复' WHERE eventId=? AND status IN ('pending','blocked','failed')",e.id);
    }
  },
  updateUser(user,id,input){
    const u=this.get('SELECT * FROM users WHERE id=?',id);if(!u)bad('人员不存在',404);
    const name=text(input.name,40),role=input.role,buildings=input.buildings,wecomUserId=input.wecomUserId||'';
    if(!roles.includes(role)||!Array.isArray(buildings)||!buildings.length||buildings.length>100||buildings.some(b=>typeof b!=='string'||!b.trim()||b.length>40))bad('角色或负责建筑无效');
    if(wecomUserId&&!/^[a-zA-Z0-9_.@-]{1,64}$/.test(wecomUserId))bad('企业微信成员ID格式错误');
    if(u.role==='admin'&&role!=='admin'&&this.get("SELECT COUNT(*) n FROM users WHERE role='admin'").n===1)bad('不能移除最后一个管理员');
    this.run('UPDATE users SET name=?,role=?,buildings=?,wecomUserId=? WHERE id=?',name,role,JSON.stringify(buildings.map(b=>b.trim())),wecomUserId,id);
    this.audit(user,'修改人员',id,JSON.stringify({name,role,buildings,wecomUserId}));return {id,name,role,buildings,wecomUserId};
  },
  updateDevice(user,id,input){
    const building=text(input.building,40),floor=text(input.floor,20),campus=text(input.campus||'默认校区',40),types=input.pointTypes;
    if(!Array.isArray(types)||!types.length||types.some(x=>!Number.isInteger(x)||x<0||x>3))bad('测点类型无效');
    this.device(user,id);this.run('INSERT INTO buildings VALUES(?,?) ON CONFLICT(name) DO UPDATE SET campus=excluded.campus',building,campus);
    this.run('UPDATE devices SET building=?,floor=?,campus=?,pointTypes=? WHERE id=?',building,floor,campus,JSON.stringify([...new Set(types)]),id);
    this.audit(user,'修改测点台账',id,JSON.stringify(input));return {ok:true};
  },
  transfer(user,id,input){
    this.control(user);return this.transaction(()=>{
      const e=this.alert(user,id);if(e.version!==input.version||e.status!==1)bad('只能转派已接单且版本未变化的事件',409);
      if(!['admin','logistics'].includes(user.role)&&e.assigneeId!==user.id)bad('仅接单人或主管可转派',403);
      const raw=this.get('SELECT * FROM users WHERE id=?',input.userId),note=text(input.note,1000);
      if(!raw||!['admin','property','logistics'].includes(raw.role)||!this.visible({...raw,buildings:JSON.parse(raw.buildings)},e.building))bad('接收人无权处理该建筑');
      this.run('UPDATE alerts SET assigneeId=?,assignee=?,version=version+1 WHERE id=?',raw.id,raw.name,id);
      this.run('INSERT OR IGNORE INTO recipients VALUES(?,?)',id,raw.id);
      this.run('INSERT INTO actions(eventId,userId,actor,time,kind,note,terminal) VALUES(?,?,?,?,?,?,?)',id,user.id,user.name,Date.now(),'转派',`转给 ${raw.name}：${note}`,input.terminal||'Web');
      this.notify(e,'事件已转派',`${user.name} → ${raw.name}：${note}`,'progress');this.audit(user,'转派事件',id,note);return this.alert(user,id);
    });
  },
  setEvacuation(user,id,input){
    this.control(user);const e=this.alert(user,id),note=text(input.note,1000);if(e.version!==input.version)bad('事件已更新',409);
    this.run('UPDATE alerts SET evacuation=1,version=version+1 WHERE id=?',id);
    for(const u of this.all("SELECT * FROM users WHERE role='security'").map(u=>({...u,buildings:JSON.parse(u.buildings)})))if(this.visible(u,e.building))this.run('INSERT OR IGNORE INTO recipients VALUES(?,?)',id,u.id);
    this.notify({...e,evacuation:1},'涉及人员疏散',note,'evacuation');this.audit(user,'标记人员疏散',id,note);return this.alert(user,id);
  },
  inbox(user,after=0,recent=false){
    const rows=this.all(`SELECT n.* FROM notifications n LEFT JOIN alerts a ON a.id=n.eventId WHERE n.userId=? AND n.id>? AND (a.id IS NOT NULL OR n.kind='digest') ORDER BY n.id ${recent?'DESC':'ASC'}`,user.id,recent?0:after);
    const allowed=rows.filter(n=>{if(n.kind==='digest')return user.role==='leader'&&JSON.parse(n.body).buildings.every(b=>this.visible(user,b));const e=this.get('SELECT * FROM alerts WHERE id=?',n.eventId);return e&&this.visible(user,e.building);}).slice(0,100);
    if(recent)allowed.reverse();
    return {items:allowed.map(n=>{const e=this.get('SELECT * FROM alerts WHERE id=?',n.eventId);return {...n,body:n.kind==='digest'?JSON.parse(n.body).text:n.body,system:n.system===1&&(!e||(e.status===0&&!e.recovered)),popup:n.popup===1&&!!e&&e.status===0&&!e.recovered};}),cursor:allowed.at(-1)?.id||after};
  },
  tick(now=Date.now()){
    this.syncRecoveries();const r=this.rules();
    for(const e of this.all('SELECT * FROM alerts WHERE status=0 AND recovered=0')){
      if(now>=e.dueAt&&!e.escalated){
        this.run('UPDATE alerts SET escalated=1 WHERE id=?',e.id);this.notify(e,'确认已超时',`${e.building} · ${metrics[e.metric]}，请立即确认`,'overdue');
        this.audit(null,'确认超时',e.id,`${e.level}级`);
      }
      if(now>=e.dueAt&&this.get('SELECT 1 FROM recipients WHERE eventId=?',e.id))this.enqueue(e,{id:'group'},'wecom-webhook','overdue',now);
      const last=this.get('SELECT MAX(time) t FROM notifications WHERE eventId=?',e.id)?.t||e.time;
      if(now-last>=r.reminderMinutes*60000&&(e.level===3||!this.quiet(now)))this.notify(e,'待确认提醒',`${e.building} · ${metrics[e.metric]}尚未接单`,'reminder');
    }
    const local=new Date(now+8*3600000),date=day(now-86400000),start=Date.parse(date+'T00:00:00+08:00');
    if(local.getUTCHours()>=r.digestHour)for(const raw of this.all("SELECT * FROM users WHERE role='leader'")){
      const u={...raw,buildings:JSON.parse(raw.buildings)};if(this.get('SELECT 1 FROM digests WHERE userId=? AND date=?',u.id,date))continue;
      const events=this.all('SELECT * FROM alerts WHERE level=3 AND time>=? AND time<?',start,start+86400000).filter(e=>this.visible(u,e.building));
      this.transaction(()=>{this.run('INSERT INTO digests VALUES(?,?)',u.id,date);this.run("INSERT INTO notifications(userId,eventId,title,body,time,kind,system,popup) VALUES(?,?,?,?,?,'digest',0,0)",u.id,'digest:'+date,`${date} 紧急事件日汇总`,JSON.stringify({buildings:[...new Set(events.map(e=>e.building))],text:`紧急事件 ${events.length} 条，未接单 ${events.filter(e=>e.status===0).length} 条，已归档 ${events.filter(e=>e.status>=2).length} 条。${[...new Set(events.map(e=>e.building))].join('、')}`}),now);});
    }
  },
  report(user,query={}){
    const until=query.until?Number(query.until):Date.now(),since=query.since?Number(query.since):until-30*86400000;
    if(!Number.isFinite(until)||!Number.isFinite(since)||since>until)bad('统计时间范围无效');
    const events=this.all('SELECT * FROM alerts WHERE time>=? AND time<=? ORDER BY time',since,until).filter(e=>this.visible(user,e.building)&&(!query.building||e.building===query.building));
    const group=fn=>Object.entries(events.reduce((r,e)=>{const k=fn(e);r[k]=(r[k]||0)+1;return r;},{})).map(([label,count])=>({label,count}));
    const responses=events.filter(e=>e.claimedAt>0).map(e=>Math.max(0,e.claimedAt-e.time));
    const closed=events.filter(e=>e.status>=2).length;
    return {since,until,total:events.length,closed,archiveRate:events.length?closed/events.length:null,averageResponseMs:responses.length?responses.reduce((a,b)=>a+b,0)/responses.length:null,responseCount:responses.length,
      daily:group(e=>day(e.time)),weekly:group(e=>{const d=new Date(e.time+8*3600000);d.setUTCDate(d.getUTCDate()-((d.getUTCDay()+6)%7));return d.toISOString().slice(0,10);}),monthly:group(e=>day(e.time).slice(0,7)),types:group(e=>metrics[e.metric]),buildings:group(e=>e.building),events};
  }
};

function groupWebhook(raw) {
  if(!raw)return null;
  let url;
  try{url=new URL(raw);}catch{return null;}
  const key=url.searchParams.getAll('key');
  if(url.origin!=='https://qyapi.weixin.qq.com'||url.pathname!=='/cgi-bin/webhook/send'||key.length!==1||key[0].length<16||url.searchParams.size!==1||url.hash)return null;
  return url.href;
}

export async function dispatchDeliveries(s,{webhookUrl=process.env.BM_WECOM_WEBHOOK_URL,fetcher=fetch,now=Date.now()}={}){
  for(const job of s.all("SELECT * FROM deliveries WHERE channel='wecom-webhook' AND status IN ('pending','blocked','failed') AND attempts<5 AND nextAt<=? ORDER BY nextAt LIMIT 30",now)){
    const e=s.get('SELECT * FROM alerts WHERE id=?',job.eventId);
    if(!e||e.status!==0||e.recovered){s.run("UPDATE deliveries SET status='cancelled',result='事件已确认或恢复' WHERE id=?",job.id);continue;}
    const recipients=s.all('SELECT u.* FROM users u JOIN recipients r ON r.userId=u.id WHERE r.eventId=?',e.id)
      .map(u=>({...u,buildings:JSON.parse(u.buildings)})).filter(u=>s.eligible(u,e));
    if(!recipients.length){s.run("UPDATE deliveries SET status='cancelled',result='当前无符合范围的接收人' WHERE id=?",job.id);continue;}
    const endpoint=groupWebhook(webhookUrl);
    if(!endpoint){s.run("UPDATE deliveries SET status='blocked',result='未配置有效的企业微信群机器人Webhook',nextAt=? WHERE id=?",now+60000,job.id);continue;}
    const mentioned_list=[...new Set(recipients.map(u=>u.wecomUserId).filter(Boolean))];
    const latest=s.get('SELECT status,recovered FROM alerts WHERE id=?',e.id);
    if(latest.status!==0||latest.recovered){s.run("UPDATE deliveries SET status='cancelled',result='事件已确认或恢复' WHERE id=?",job.id);continue;}
    s.run("UPDATE deliveries SET status='sending',attempts=attempts+1 WHERE id=?",job.id);
    try{
      const response=await fetcher(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
        msgtype:'text',text:{content:`【建筑监测：${job.phase==='event'?'新预警':'确认超时'}】\n${e.building} / ${e.floor} / ${e.device}\n${metrics[e.metric]} · ${['正常','关注','预警','紧急'][e.level]}\n请在监测APP或Web接单。事件：${e.id}`,mentioned_list}
      }),signal:AbortSignal.timeout(8000)});
      const result=await response.json();
      if(!response.ok||result.errcode!==0)throw Error('群机器人未受理，错误码 '+String(result.errcode??response.status));
      s.run("UPDATE deliveries SET status='accepted',result='群机器人已受理' WHERE id=?",job.id);
    }catch(error){s.run("UPDATE deliveries SET status='failed',result=?,nextAt=? WHERE id=?",String(error.message).slice(0,300),now+Math.min(3600000,30000*2**job.attempts),job.id);}
  }
}
