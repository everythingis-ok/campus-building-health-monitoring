// Read-only browser verification against the deployed site and the actual board.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require(process.env.BM_PLAYWRIGHT_PACKAGE||'playwright');
(async()=>{
  const base=process.env.BM_VERIFY_BASE||'https://154.8.173.152';
  const board=process.env.BM_VERIFY_BOARD||'http://10.156.171.200:8080';
  const output=path.resolve(__dirname,'../tmp/live-verification');fs.mkdirSync(output,{recursive:true});
  const browser=await chromium.launch({headless:true,...(process.env.BM_BROWSER_EXECUTABLE?{executablePath:process.env.BM_BROWSER_EXECUTABLE}:{})});
  try{
    const context=await browser.newContext({viewport:{width:1440,height:1100}});
    const login=await context.request.post(base+'/api/auth/login',{headers:{origin:base},data:{username:'admin',password:process.env.BM_ADMIN_PASSWORD}});
    assert.equal(login.status(),200);
    const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
    await page.goto(base,{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>devices.some(d=>d.online&&d.packet?.samples.length));
    const first=await page.evaluate(()=>devices.find(d=>d.id==='BM-001'));
    await page.waitForFunction(seq=>devices.find(d=>d.id==='BM-001')?.packet?.seq>seq,first.packet.seq,{timeout:15000});
    const live=await page.evaluate(()=>devices.find(d=>d.id==='BM-001'));
    const packet=await (await fetch(board+'/api/v1/telemetry?after=0&boot=')).json();
    assert.equal(live.packet.bootId,packet.bootId);
    const frame=live.packet.samples.at(-1),source=packet.samples.find(f=>f.seq===frame.seq);
    assert.ok(source,'Cloud sample must still be in board ring');assert.deepEqual(frame,source);
    const card=page.locator('.device-card').filter({hasText:'BM-001'});
    const text=await card.innerText();
    for(const value of ['在线采样','环境温度','环境湿度',frame.temperatureC.toFixed(1),frame.humidityPct.toFixed(1),'采样序号'])assert.ok(text.includes(value),value);
    await page.screenshot({path:path.join(output,'public-live.png'),fullPage:true});
    await page.evaluate(()=>route('alerts'));
    await page.locator('#alerts-table [data-event]').first().click();
    await page.locator('#detail[open]').waitFor();
    const detail=await page.locator('#detail-content').innerText();
    for(const label of ['触发时的完整数据快照','温度','湿度','基线版本 / 有效位','采样序号 / 运行时间'])assert.ok(detail.includes(label),label);
    await page.screenshot({path:path.join(output,'public-detail.png'),fullPage:true});
    assert.deepEqual(errors,[]);
    const evidence={verifiedAt:new Date().toISOString(),base,trustedTls:true,browser:'Chromium',online:live.online,
      bootId:packet.bootId,firstSeq:first.packet.seq,secondSeq:live.packet.seq,comparedBoardSample:source,
      lastAdvance:live.lastAdvance,detailComplete:true,pageErrors:errors};
    fs.writeFileSync(path.join(output,'evidence.json'),JSON.stringify(evidence,null,2));
    console.log(JSON.stringify(evidence));
    await context.request.post(base+'/api/auth/logout',{headers:{origin:base},data:{}});
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
