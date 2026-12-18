// Compare the real emulator UI dumps with the preserved device SQLite record.
const fs=require('node:fs'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const [database,...layouts]=process.argv.slice(2);
assert.ok(database&&layouts.length>=2,'Usage: node verify_detail_ui.cjs database top.json bottom.json');
const texts=[];
function walk(node){if(node.attributes?.text)texts.push(node.attributes.text);for(const child of node.children||[])walk(child);}
for(const layout of layouts)walk(JSON.parse(fs.readFileSync(layout,'utf8')));
const db=new DatabaseSync(database,{readOnly:true});
try{
  const event=db.prepare('SELECT * FROM alerts').all().find(row=>texts.includes(row.id));
  assert.ok(event,'UI must show a stored event ID');
  const frame=JSON.parse(event.snapshot);
  for(const value of [event.device,`${event.building} / ${event.floor}`,`${frame.seq} / ${(frame.uptimeMs/1000).toFixed(1)} 秒`,
    `${frame.displacementMm.toFixed(3)} mm`,`${frame.tiltPitchDeg.toFixed(2)}° / ${frame.tiltRollDeg.toFixed(2)}°`,
    `${frame.temperatureC.toFixed(1)}°C`,`${frame.humidityPct.toFixed(1)}%RH`,`${frame.validMask}/31`])assert.ok(texts.includes(value),`UI missing stored value: ${value}`);
  assert.ok(!texts.includes('暂无记录'));
  console.log(JSON.stringify({passed:true,id:event.id,seq:frame.seq,device:event.device,location:`${event.building} / ${event.floor}`,temperatureC:frame.temperatureC,humidityPct:frame.humidityPct,validMask:frame.validMask}));
}finally{db.close();}
