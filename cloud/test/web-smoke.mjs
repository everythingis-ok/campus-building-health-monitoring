// Run with BM_PLAYWRIGHT_MODULE pointing to an installed Playwright index.js.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../server.mjs';
const require=createRequire(import.meta.url);
const { chromium }=require(process.env.BM_PLAYWRIGHT_MODULE||'playwright');
const output=resolve(dirname(fileURLToPath(import.meta.url)),'../../tmp/web-smoke');mkdirSync(output,{recursive:true});
const password='Web-test-password-2026',app=createApp({adminPassword:password});
let browser;
try {
  await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
  const base=`http://127.0.0.1:${app.server.address().port}`;
  app.store.createUser({username:'property',name:'测试值班人员',password,role:'property',buildings:['*']});
  app.store.createDevice({id:'WEB-TEST',building:'测试教学楼',floor:'2层'});
  const f={seq:3,uptimeMs:3000,validMask:31,calibrated:true,calibrationId:1,crackVoltage:.5,displacementMm:1.25,crackWidthMm:1.25,tiltPitchDeg:.3,tiltRollDeg:.2,vibrationRmsG:.005,vibrationPeakG:.01,temperatureC:25.1,humidityPct:49.3,deltaTemperatureC:0,deltaHumidityPct:0,levels:[2,0,0,0,0,0,0],eventSeq:[2,0,0,0,0,0,0]};
  app.store.exchange(app.store.get('SELECT * FROM devices WHERE id=?','WEB-TEST'),{protocol:1,deviceId:'WEB-TEST',bootId:'0123456789abcdef',seq:3,uptimeMs:3100,gap:false,alarmOn:true,alarmHardwareOk:true,samples:[f]});
  browser=await chromium.launch({headless:true,channel:'msedge'});
  const context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base);await page.locator('#login').waitFor({state:'visible'});
  await page.screenshot({path:resolve(output,'login.png'),fullPage:true});
  await page.locator('#login-form [name=username]').fill('admin');await page.locator('#login-form [name=password]').fill(password);await page.locator('#login-form button').click();
  await page.locator('#workspace').waitFor({state:'visible'});await page.getByRole('heading',{name:'测试教学楼',exact:true}).waitFor();
  await page.locator('#notice').evaluate(e=>{e.hidden=false;e.textContent='界面联调测试数据，仅用于验证功能，不代表实际建筑状态。';});
  await page.screenshot({path:resolve(output,'dashboard.png'),fullPage:true});
  await page.locator('[data-history]').click();await page.locator('#chart svg').waitFor();
  await page.locator('[data-page=alerts]').click();await page.locator('#alerts-table [data-event]').click();await page.locator('#detail').waitFor({state:'visible'});
  await page.locator('#action-note').fill('测试值班人员已到现场');await page.locator('[data-action="1"]').click();await page.locator('[data-action="2"]').waitFor();
  await page.locator('#action-note').fill('测试结束本次裂缝提示');page.once('dialog',d=>d.accept());await page.locator('#end-crack').click();
  await page.getByText('正在下发，等待设备确认',{exact:false}).waitFor();await page.screenshot({path:resolve(output,'alert-detail.png'),fullPage:true});
  await page.locator('#close-detail').click();await page.locator('[data-page=admin]').click();
  await page.locator('#device-form [name=id]').fill('WEB-SECOND');await page.locator('#device-form [name=building]').fill('测试图书馆');await page.locator('#device-form [name=floor]').fill('1层');await page.locator('#device-form button[type=submit], #device-form button.primary').click();await page.locator('#device-result').waitFor({state:'visible'});assert.match(await page.locator('#device-result').textContent(),/gatewayToken/);
  const second=await browser.newContext({viewport:{width:390,height:844}}),phone=await second.newPage();await phone.goto(base);await phone.locator('#login').waitFor({state:'visible'});await phone.locator('#login-form [name=username]').fill('property');await phone.locator('#login-form [name=password]').fill(password);await phone.locator('#login-form button').click();await phone.locator('#workspace').waitFor({state:'visible'});await phone.getByRole('heading',{name:'测试教学楼',exact:true}).waitFor();assert.equal(await phone.locator('#admin-nav').isVisible(),false);await phone.screenshot({path:resolve(output,'mobile.png'),fullPage:true});
  assert.deepEqual(errors,[]);console.log('PASS: Web login, live dashboard, history, collaborative action, pending command, onboarding, second account and mobile layout');console.log('Screenshots:',output);
} finally {if(browser)await browser.close();await app.close();}
