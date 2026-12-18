/* Execute the actual Cloud*.ets services against the real HTTP/SQLite server.
 * Platform services are replaced with host adapters for this integration test.
 * This verifies two independent phone instances, not physical OS delivery. */
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const ts=require('typescript');
const source=path.resolve(__dirname,'../entry/src/main/ets/service');
function phone(saved=new Map()) {
  const modules=new Map(),notifications=[],agents=[],popups=[];
  let enabled=false;
  function load(name) {
    if(modules.has(name))return modules.get(name);
    const result=ts.transpileModule(fs.readFileSync(path.join(source,name+'.ets'),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2021,module:ts.ModuleKind.CommonJS}});
    const exports={};modules.set(name,exports);
    vm.runInNewContext(result.outputText,{exports,console,Date,Math,Promise,setInterval:()=>1,clearInterval:()=>{},
      require(id) {
        if(id.startsWith('./'))return load(id.slice(2));
        if(id==='@ohos.net.http')return {default:{RequestMethod:{GET:'GET',POST:'POST'},HttpDataType:{STRING:0},createHttp(){return {async request(url,options){const r=await fetch(url,{method:options.method,headers:options.header,body:options.method==='POST'?options.extraData:undefined});return {responseCode:r.status,result:await r.text()};},destroy(){}};}}};
        if(id==='@ohos.data.preferences')return {default:{async getPreferences(){return {async get(key,value){return saved.has(key)?saved.get(key):value;},async put(key,value){saved.set(key,value);},async flush(){}};}}};
        if(id==='@ohos.notificationManager')return {default:{async requestEnableNotification(){enabled=true;},async isNotificationEnabled(){return enabled;},async publish(item){notifications.push(item);},async cancel(){}}};
        if(id==='@ohos.notification')return {default:{SlotType:{SERVICE_INFORMATION:2},ContentType:{NOTIFICATION_CONTENT_BASIC_TEXT:0}}};
        if(id==='@ohos.app.ability.wantAgent')return {default:{OperationType:{START_ABILITY:1},WantAgentFlags:{UPDATE_PRESENT_FLAG:1},async getWantAgent(info){agents.push(info);return info;}}};
        if(id==='@ohos.promptAction')return {default:{async showDialog(options){popups.push(options);return {index:0};}}};
        if(id==='@ohos.router')return {default:{async pushUrl(){}}};
        throw Error('Unexpected platform dependency '+id);
      }
    },{filename:name+'.ets'});
    return exports;
  }
  return {cloud:load('CloudService').cloud,notifications,agents,popups,saved};
}
(async()=>{
  const {createApp}=await import('../cloud/server.mjs');
  const password='Mobile-test-password-2026',app=createApp({adminPassword:password});
  try{
    await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${app.server.address().port}`;
    app.store.createUser({username:'property',password,name:'值班测试',role:'property',buildings:['教学楼']});
    app.store.createDevice({id:'BM-001',building:'教学楼',floor:'2层'});
    const a=phone(),b=phone(),context={abilityInfo:{bundleName:'com.example.buildingmonitor'}};
    const wait=async fn=>{for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setTimeout(r,20));}throw Error('Phone service timeout');};
    for(const p of [a,b]){await p.cloud.start(context);await p.cloud.enableNotifications();await p.cloud.login(base,'property',password);await wait(()=>p.cloud.connected);}
    const f={seq:3,uptimeMs:3000,validMask:31,calibrated:true,calibrationId:1,crackVoltage:.5,displacementMm:1.2,crackWidthMm:1.2,tiltPitchDeg:0,tiltRollDeg:0,vibrationRmsG:.005,vibrationPeakG:.01,temperatureC:25,humidityPct:50,deltaTemperatureC:0,deltaHumidityPct:0,levels:[2,0,0,0,0,0,0],eventSeq:[2,0,0,0,0,0,0]};
    const packet={protocol:1,deviceId:'BM-001',bootId:'0123456789abcdef',seq:3,uptimeMs:3100,gap:false,alarmOn:true,alarmHardwareOk:true,samples:[f]};
    app.store.exchange(app.store.get('SELECT * FROM devices'),packet);
    for(const p of [a,b]){await p.cloud.poll();assert.equal(p.cloud.alerts.length,1);assert.equal(p.cloud.inbox.length,1);assert.equal(p.notifications.length,1);await wait(()=>p.popups.length===1);assert.match(p.popups[0].title,/预警/);assert.equal(p.agents[0].wants[0].parameters.cloudEventId,p.cloud.alerts[0].id);}
    const id=a.cloud.alerts[0].id;
    await a.cloud.act(a.cloud.alerts[0],1,'物业已到场复核');await b.cloud.poll();
    assert.equal(b.cloud.alerts[0].status,1);assert.equal((await b.cloud.detail(id)).actions[0].note,'物业已到场复核');
    const command=await b.cloud.endCrack(id,'现场复核后结束本次提示');assert.equal(command.status,'pending');
    await a.cloud.poll();assert.equal((await a.cloud.detail(id)).commands[0].status,'pending');
    const count=b.notifications.length;await b.cloud.poll();assert.equal(b.notifications.length,count);
    // Foreground resume keeps the session, but a fresh process must ask for login.
    const previousToken=b.saved.get('token');
    b.cloud.setBackground();b.cloud.resume();assert.ok(b.cloud.authenticated());
    const reopened=phone(new Map(b.saved));await reopened.cloud.start(context);
    assert.equal(reopened.cloud.authenticated(),false);assert.equal(reopened.cloud.user.id,'');
    assert.equal(reopened.cloud.connected,false);assert.equal(reopened.saved.get('token'),'');
    assert.equal(reopened.cloud.base,base);assert.equal(reopened.cloud.username,'property');
    assert.ok(app.store.auth(previousToken).id);
    await reopened.cloud.login(base,'property',password);await wait(()=>reopened.cloud.connected);
    assert.ok(reopened.cloud.inbox.length>=2);assert.equal(reopened.notifications.length,0);
    await a.cloud.logout();assert.equal(a.cloud.user.id,'');assert.equal(a.cloud.devices.length,0);assert.equal(a.cloud.inbox.length,0);
    assert.ok(b.cloud.user.id);assert.ok(app.store.auth(b.saved.get('token')).id);
    console.log('PASS: actual ArkTS cloud services over HTTP: two phone instances, notifications and popups, independent cursors, shared actions, cold-start login, foreground resume, inbox recovery after login and logout isolation');
  }finally{await app.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
