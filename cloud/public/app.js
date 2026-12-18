const $=id=>document.getElementById(id);
const escape=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const names=['裂缝位移','构件倾角','楼板振动','温度变化','湿度变化','多维联合','设备故障'];
const levels=['正常','关注','预警','紧急'],statuses=['待确认','已接单','已处置','误报归档'],roles={admin:'管理员',property:'物业值班',logistics:'后勤主管',security:'保卫处'};
let user=null,devices=[],alerts=[],page='overview',selected='',eventSource=null,polling=false,refreshAgain=false,historyId='',feed=[],summary={active:0,total:0},alertOffset=0,sessionEpoch=0;
const time=t=>t?new Date(t).toLocaleString('zh-CN',{hour12:false}):'尚未收到数据';
async function api(path,body) {
  const r=await fetch('/api'+path,{method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
  const d=await r.json();if(!r.ok){if(r.status===401 && user)showLogin();throw Error(d.error||`HTTP ${r.status}`);}return d;
}
function notice(message){$('notice').textContent=message;$('notice').hidden=!message;}
function showLogin(){sessionEpoch++;user=null;devices=[];alerts=[];feed=[];summary={active:0,total:0};selected='';eventSource?.close();$('workspace').hidden=true;$('login').hidden=false;$('detail').close();}
function badge(level,online=true){return `<span class="badge ${online?'level-'+level:'offline'}">${online?levels[level]:'离线'}</span>`;}
function empty(text){return `<div class="empty"><div class="empty-mark">▥</div>${escape(text)}</div>`;}
function snapshotRows(f){
  const value=(keys,bit,digits,unit,baseline=false)=>(f.validMask&bit)===bit&&(!baseline||f.calibrated)?keys.map(k=>Number(f[k]).toFixed(digits)).join(' / ')+' '+unit:(baseline?'无有效基线数据':'本窗无有效数据');
  return [['裂缝传感器电压',value(['crackVoltage'],1,4,'V')],['裂缝宽度 / 位移偏差',value(['crackWidthMm','displacementMm'],1,3,'mm',true)],['俯仰 / 横滚偏差',value(['tiltPitchDeg','tiltRollDeg'],2,2,'°',true)],['振动 RMS / 峰值',value(['vibrationRmsG','vibrationPeakG'],4,3,'g',true)],['温度',value(['temperatureC'],8,1,'°C')],['湿度',value(['humidityPct'],16,1,'%RH')],['ΔT',value(['deltaTemperatureC'],8,1,'°C',true)],['ΔRH',value(['deltaHumidityPct'],16,1,'%RH',true)],['采样序号 / 运行时间',`${f.seq} / ${(f.uptimeMs/1000).toFixed(1)} 秒`],['基线版本 / 有效位',`${f.calibrationId} · ${f.calibrated?'已标定':'待标定'} · ${f.validMask}/31`]];
}
function route(next){page=next;for(const p of ['overview','alerts','admin']){$(p+'-page').hidden=p!==page;document.querySelector(`[data-page="${p}"]`).classList.toggle('active',p===page);}const titles={overview:'全校建筑概览',alerts:'预警与协同处置',admin:'节点接入与人员管理'};$('title').textContent=titles[page];$('page-label').textContent={overview:'全校概览',alerts:'预警与处置',admin:'接入与人员'}[page];if(page==='admin')loadUsers();}
function render(){
  const online=devices.filter(d=>d.online).length,active=summary.active,urgent=devices.filter(d=>d.online && Math.max(...(d.packet?.samples.at(-1)?.levels||[0]))>=3).length;
  $('stats').innerHTML=[['监测节点',devices.length,'个节点','覆盖 '+new Set(devices.map(d=>d.building)).size+' 栋建筑'],['在线运行',online,'个节点','持续接收采样数据'],['待办预警',active,'条事件','待确认及正在处置'],['紧急状态',urgent,'个节点','按当前测量风险统计']].map(([label,value,unit,foot],i)=>`<article class="stat"><div class="stat-label">${label}<span>0${i+1}</span></div><div class="stat-value">${value}<span>${unit}</span></div><p class="stat-foot">${foot}</p></article>`).join('');
  $('alert-count').textContent=String(active);
  const filter=$('building-filter').value;
  $('building-filter').innerHTML='<option value="">全部建筑</option>'+[...new Set(devices.map(d=>d.building))].map(b=>`<option value="${escape(b)}">${escape(b)}</option>`).join('');$('building-filter').value=filter;
  const shown=devices.filter(d=>!filter||d.building===filter);
  $('devices').innerHTML=shown.map(d=>{
    const f=d.packet?.samples.at(-1),level=Math.max(...(f?.levels||[0]));
    const value=(key,bit,digits=2)=>d.online && f && (f.validMask&bit) && (bit>4||f.calibrated)?Number(f[key]).toFixed(digits):'—';
    return `<article class="device-card"><div class="device-top"><h3>${escape(d.building)}</h3>${badge(level,d.online)}</div><p class="device-meta">${escape(d.floor)} / ${escape(d.id)}${f&&!f.calibrated?' · 待基线标定':''}</p><div class="readings"><div class="reading"><span>裂缝位移变化</span><strong>${value('displacementMm',1)}<small>mm</small></strong></div><div class="reading"><span>倾角偏差</span><strong>${d.online&&f?.calibrated&&(f.validMask&2)?Math.max(Math.abs(f.tiltPitchDeg),Math.abs(f.tiltRollDeg)).toFixed(2):'—'}<small>°</small></strong></div><div class="reading"><span>振动 RMS</span><strong>${value('vibrationRmsG',4,3)}<small>g</small></strong></div><div class="reading"><span>环境温度</span><strong>${value('temperatureC',8,1)}<small>°C</small></strong></div><div class="reading"><span>环境湿度</span><strong>${value('humidityPct',16,1)}<small>%RH</small></strong></div></div><p class="device-meta">采样序号 ${f?.seq??'—'} · 更新于 ${time(d.lastAdvance)}</p>${d.packet?.crackAlarmEnded?'<p class="muted">本次裂缝提示已人工结束，风险测量仍保留。</p>':''}<div class="device-bottom"><span>${d.online?'● 在线采样':'○ 采样未推进'}</span><button class="link-button" data-history="${escape(d.id)}">查看趋势 ↗</button></div></article>`;
  }).join('')||empty(user.role==='admin'?'还没有监测节点，前往“接入与人员”登记设备。':'当前负责区域暂无监测节点。');
  const status=$('status-filter').value,rows=alerts.filter(a=>status===''||a.status===Number(status));
  $('alerts-table').innerHTML=rows.map(a=>`<tr><td>${badge(a.level)} <strong>${names[a.metric]}</strong>${a.ended?'<span class="secondary">本次声光提示已结束</span>':''}</td><td>${escape(a.building)} / ${escape(a.floor)}<span class="secondary">${escape(a.device)}</span></td><td>${time(a.time)}</td><td>${statuses[a.status]}</td><td>${a.recovered?'已恢复':'未观察到恢复'}</td><td><button class="link-button" data-event="${escape(a.id)}">查看与处理 →</button></td></tr>`).join('')||'<tr><td colspan="6">暂无符合条件的告警事件</td></tr>';
  $('previous-alerts').disabled=alertOffset===0;$('next-alerts').disabled=alerts.length<100;$('alert-page').textContent=`第 ${Math.floor(alertOffset/100)+1} 页 · 每页最多 100 条`;
  $('feed').innerHTML=feed.slice(-12).reverse().map(n=>`<article class="feed-item" data-event="${escape(n.eventId)}"><strong>${escape(n.title)}</strong><p>${escape(n.body)}</p><time>${time(n.time)}</time></article>`).join('')||empty('新告警与处置进度将在这里同步。');
}
async function refresh(){
  if(!user)return;if(polling){refreshAgain=true;return;}polling=true;
  const epoch=sessionEpoch,currentUser=user;
  try{
    const status=$('status-filter').value;
    const [nextDevices,nextAlerts,nextSummary]=await Promise.all([api('/devices'),api(`/alerts?limit=100&offset=${alertOffset}${status!==''?'&status='+status:''}`),api('/summary')]);
    const cursorKey=`bm-notification-${currentUser.id}`,cursor=Number(localStorage.getItem(cursorKey)||0);
    const result=await api('/notifications?after='+cursor);
    if(epoch!==sessionEpoch)return;
    user=await api('/auth/me');devices=nextDevices;alerts=nextAlerts;summary=nextSummary;feed=(await api('/notifications?recent=1')).items;
    for(const n of result.items){if(!feed.some(x=>x.id===n.id))feed.push(n);if(n.system!==false && 'Notification'in window && Notification.permission==='granted' && Date.now()-n.time<60000){const item=new Notification(n.title,{body:n.body,tag:'bm-'+n.id});item.onclick=()=>{window.focus();openDetail(n.eventId);};}}
    if(result.items.length)localStorage.setItem(cursorKey,String(result.cursor));feed=feed.sort((a,b)=>a.id-b.id).slice(-100);
    render();$('updated').textContent='更新于 '+new Date().toLocaleTimeString('zh-CN',{hour12:false});$('connection').textContent='同步已连接';
    if(selected)await openDetail(selected,false);
  }catch(e){notice(e.message);$('connection').textContent='连接中断，正在重试';}finally{polling=false;if(refreshAgain){refreshAgain=false;refresh();}}
}
async function enter(){
  sessionEpoch++;user=await api('/auth/me');devices=[];alerts=[];feed=[];summary={active:0,total:0};alertOffset=0;render();$('login').hidden=true;$('workspace').hidden=false;$('account').textContent=`${user.name} / ${roles[user.role]}`;$('admin-nav').hidden=user.role!=='admin';
  feed=(await api('/notifications?recent=1')).items;route('overview');await refresh();eventSource?.close();eventSource=new EventSource('/api/stream');eventSource.addEventListener('refresh',()=>refresh());eventSource.onerror=()=>{$('connection').textContent='正在重新连接';};
}
async function openDetail(id,show=true){
  try{
    const d=await api('/alerts/'+encodeURIComponent(id));selected=id;const a=d.event,f=JSON.parse(a.snapshot),note=$('action-note')?.value||'',can=['admin','property','logistics'].includes(user.role);
    $('detail-content').innerHTML=`${badge(a.level)}<h2 class="detail-title">${names[a.metric]}</h2><p class="detail-meta">${escape(a.building)} / ${escape(a.floor)} · ${escape(a.device)}<br>${time(a.time)} · ${statuses[a.status]} · ${a.recovered?'指标已恢复':'未观察到指标恢复'}</p><h3>触发时的完整数据快照</h3><p class="muted">事件编号：${escape(a.id)}</p><div class="detail-values">${snapshotRows(f).map(([label,value])=>`<div><p>${escape(label)}</p><strong>${escape(value)}</strong></div>`).join('')}</div>${a.ended?'<p class="muted">本次裂缝声光提示已人工结束。超限测量与历史记录保留，升级或恢复后复发会重新报警。</p>':''}${can?`<label>处置说明 / 结束原因<textarea id="action-note" maxlength="1000" placeholder="请填写现场情况或操作原因">${escape(note)}</textarea></label><div class="button-row">${a.status===0?'<button class="primary" data-action="1">确认并接单</button>':a.status===1?'<button class="primary" data-action="2">完成处置</button><button class="outline" data-action="3">误报归档</button>':''}${a.metric===0&&!a.recovered&&!a.ended?'<button class="danger-button" id="end-crack">结束本次裂缝报警</button>':''}</div>`:''}<div class="timeline"><h3>设备命令</h3>${d.commands.map(c=>`<p class="muted">${escape({pending:'正在下发，等待设备确认',succeeded:'设备已确认执行',failed:'执行失败',expired:'命令已过期'}[c.status]||c.status)} · ${escape(c.result||c.reason)}</p>`).join('')||'<p class="muted">暂无设备命令</p>'}</div><div class="timeline"><h3>协同处置记录</h3>${d.actions.map(x=>`<div class="timeline-item"><strong>${escape(x.kind)} · ${escape(x.actor)}</strong><p>${escape(x.note)}</p><time>${time(x.time)}</time></div>`).join('')||'<p class="muted">尚未处理</p>'}</div>`;
    document.querySelectorAll('[data-action]').forEach(b=>b.onclick=async()=>{b.disabled=true;try{await api('/alerts/'+encodeURIComponent(id)+'/actions',{status:Number(b.dataset.action),version:a.version,note:$('action-note').value});await openDetail(id,false);await refresh();}catch(e){notice(e.message);alert(e.message);}finally{b.disabled=false;}});
    if($('end-crack'))$('end-crack').onclick=async()=>{const reason=$('action-note').value.trim();if(!reason){alert('请填写结束原因');return;}if(!confirm('结束当前这次裂缝事件的声光提示。测量和风险等级仍保留；其他指标仍可报警。确认下发？'))return;try{await api('/alerts/'+encodeURIComponent(id)+'/end-crack',{reason});await openDetail(id,false);}catch(e){alert(e.message);}};
    if(show&&!$('detail').open)$('detail').showModal();
  }catch(e){notice(e.message);}
}
async function showHistory(id){
  try{
    historyId=id;const rows=await api('/devices/'+encodeURIComponent(id)+'/samples');$('history-panel').hidden=false;$('history-title').textContent=`${id} · 最近一小时裂缝位移`;
    const valid=rows.filter(f=>f.calibrated&&(f.validMask&1));
    if(!valid.length){$('chart').innerHTML=empty('暂无已标定的有效裂缝数据');return;}
    const low=Math.min(...valid.map(f=>f.displacementMm)),high=Math.max(...valid.map(f=>f.displacementMm)),range=Math.max(.1,high-low),start=rows[0].time,span=Math.max(1,rows.at(-1).time-start);
    let segments=[],segment=[],previous=null;
    for(const f of rows){const ok=f.calibrated&&(f.validMask&1);if(!ok || (previous && (f.time-previous.time>8000 || f.calibrationId!==previous.calibrationId))){if(segment.length)segments.push(segment);segment=[];}if(ok)segment.push(`${20+(f.time-start)/span*720},${145-(f.displacementMm-low)/range*110}`);previous=f;}
    if(segment.length)segments.push(segment);
    $('chart').innerHTML=`<svg viewBox="0 0 760 170" role="img" aria-label="裂缝位移历史曲线"><path d="M20 35H740 M20 90H740 M20 145H740" stroke="#e9eee1" fill="none"/>${segments.map(s=>s.length===1?`<circle cx="${s[0].split(',')[0]}" cy="${s[0].split(',')[1]}" r="3" fill="#608956"/>`:`<polyline points="${s.join(' ')}" fill="none" stroke="#608956" stroke-width="2"/>`).join('')}</svg><div class="chart-foot"><span>${time(start)}</span><span>${low.toFixed(3)}～${high.toFixed(3)} mm · 最近 ${rows.length} 条</span><span>${time(rows.at(-1).time)}</span></div>`;
    $('history-panel').scrollIntoView({behavior:'smooth',block:'nearest'});
  }catch(e){notice(e.message);}
}
async function loadUsers(){try{const users=await api('/users');$('users-table').innerHTML=users.map(u=>`<tr><td>${escape(u.name)}</td><td>${escape(u.username)}</td><td>${roles[u.role]}</td><td>${escape(u.buildings.join('、'))}</td></tr>`).join('');}catch(e){notice(e.message);}}
$('login-form').onsubmit=async e=>{e.preventDefault();const button=e.target.querySelector('button');button.disabled=true;try{const data=Object.fromEntries(new FormData(e.target));await api('/auth/login',data);e.target.reset();$('login-error').textContent='';await enter();}catch(e){$('login-error').textContent=e.message;}finally{button.disabled=false;}};
$('logout').onclick=async()=>{try{await api('/auth/logout',{});}finally{showLogin();}};
$('refresh').onclick=()=>{refresh();if(historyId)showHistory(historyId);};
$('building-filter').onchange=render;$('status-filter').onchange=()=>{alertOffset=0;refresh();};
$('previous-alerts').onclick=()=>{alertOffset=Math.max(0,alertOffset-100);refresh();};$('next-alerts').onclick=()=>{alertOffset+=100;refresh();};
document.querySelectorAll('[data-page]').forEach(b=>b.onclick=()=>route(b.dataset.page));
document.addEventListener('click',e=>{const target=e.target.closest('[data-event],[data-history]');if(target?.dataset.event)openDetail(target.dataset.event);if(target?.dataset.history)showHistory(target.dataset.history);});
$('close-detail').onclick=()=>{$('detail').close();selected='';};$('detail').addEventListener('close',()=>{selected='';});
$('device-form').onsubmit=async e=>{e.preventDefault();try{const result=await api('/devices',Object.fromEntries(new FormData(e.target)));$('device-result').hidden=false;$('device-result').textContent=`设备登记成功。以下接入凭证仅本次返回，请保存至现场 bridge.config.json：\n${JSON.stringify(result,null,2)}`;e.target.reset();await refresh();}catch(e){notice(e.message);}};
$('user-form').onsubmit=async e=>{e.preventDefault();try{const data=Object.fromEntries(new FormData(e.target));data.buildings=data.buildings.split(/[,，]/).map(s=>s.trim()).filter(Boolean);await api('/users',data);e.target.reset();notice('人员账号已创建，可在手机云端页面登录。');await loadUsers();}catch(e){notice(e.message);}};
$('enable-notifications').onclick=async()=>{if(!('Notification'in window)){notice('当前浏览器不支持系统通知');return;}const permission=await Notification.requestPermission();notice(permission==='granted'?'桌面通知已开启，请保持监测页面运行。':'未开启通知，可继续在协同动态中查看。');};
setInterval(()=>refresh(),5000);
enter().catch(()=>showLogin());
