/* Executes the actual ArkTS service sources after TS erasure, with SQLite as
 * the RDB implementation. This is host integration verification, not an ArkUI
 * build or a substitute for device testing. Node >=22 and npm install needed. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const ts = require('typescript');
const project = path.resolve(__dirname, '..');
const source = path.join(project, 'entry/src/main/ets/service');
const output = path.join(project, 'tmp/host');
fs.mkdirSync(output, { recursive: true });
const database = path.join(output, 'monitor-test.db');
if (fs.existsSync(database)) fs.unlinkSync(database);
const connections = [];
const adapter = {
  SecurityLevel: { S1: 1 },
  async getRdbStore() {
    const db = new DatabaseSync(database); connections.push(db);
    return {
      async executeSql(sql, args = []) { db.prepare(sql).run(...args); },
      async querySql(sql, args = []) {
        const statement = db.prepare(sql); statement.setReturnArrays(true);
        const rows = statement.all(...args); let position = -1;
        return {
          goToNextRow() { return ++position < rows.length; },
          goToFirstRow() { position = 0; return rows.length > 0; },
          getString(i) { return String(rows[position][i]); },
          getLong(i) { return Number(rows[position][i]); },
          getDouble(i) { return Number(rows[position][i]); }, close() {}
        };
      },
      beginTransaction() { db.exec('BEGIN'); }, commit() { db.exec('COMMIT'); }, rollBack() { db.exec('ROLLBACK'); }
    };
  }
};
const modules = new Map();
function load(name) {
  if (modules.has(name)) return modules.get(name);
  const file = path.join(source, name + '.ets');
  const text = fs.readFileSync(file, 'utf8');
  const result = ts.transpileModule(text, {
    fileName: name + '.ts', reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.ES2021, module: ts.ModuleKind.CommonJS, strict: true }
  });
  const errors = result.diagnostics.filter(d => d.category === ts.DiagnosticCategory.Error);
  assert.equal(errors.length, 0, ts.formatDiagnosticsWithColorAndContext(errors, {
    getCanonicalFileName: x => x, getCurrentDirectory: () => project, getNewLine: () => '\n'
  }));
  const exports = {}; modules.set(name, exports);
  const context = { exports, console, Date, Math, Promise, setInterval, clearInterval,
    require(module) {
      if (module === '@ohos.data.relationalStore') return { default: adapter };
      if (module === '@ohos.net.http') return { default: { createHttp() { throw Error('Host network not used in this test'); } } };
      if (module.startsWith('./')) return load(module.slice(2));
      throw Error(`Unexpected runtime dependency: ${module}`);
    }
  };
  vm.runInNewContext(result.outputText, context, { filename: file });
  return exports;
}
(async () => {
  const models = load('Models');
  const { MonitorStore } = load('MonitorStore');
  const api = load('MonitorApi');
  const service = load('MonitorService').monitor;
  const store = new MonitorStore(); await store.init({});
  const configs = await store.devices(); assert.equal(configs.length, 1);
  const config = configs[0]; const boot = '0123456789abcdef'; const now = Date.now();
  const frame = (seq, level = 0, baseline = 1) => {
    const f = new models.SensorFrame(); f.seq = seq; f.uptimeMs = seq * 1000;
    f.calibrated = true; f.calibrationId = baseline; f.validMask = 31;
    f.temperatureC = 25; f.humidityPct = 50; f.crackWidthMm = 0.6;
    f.displacementMm = 0.6; f.levels[0] = level; f.eventSeq[0] = level ? 2 : 0;
    return f;
  };
  const packet = (frames) => {
    const p = new models.TelemetryPacket(); p.deviceId = config.id; p.bootId = boot;
    p.seq = frames.at(-1).seq; p.uptimeMs = frames.at(-1).uptimeMs + 100; p.oldestSeq = frames[0].seq;
    p.samples = frames; return p;
  };
  const p = packet([frame(1), frame(2, 2), frame(3, 2)]);
  assert.equal(models.validPacket(p, config.id), true);
  assert.equal(models.validPacket(p, 'wrong-device'), false);
  const invalid = JSON.parse(JSON.stringify(p)); invalid.samples[1].levels[0] = 4;
  assert.equal(models.validPacket(invalid, config.id), false);
  invalid.samples[1].levels[0] = 2; invalid.samples[1].eventSeq[0] = 10000;
  assert.equal(models.validPacket(invalid, config.id), false);
  assert.equal(api.validAddress('http://192.168.3.100:8080'), true);
  assert.equal(api.validAddress('http://192.168.999.100:8080'), false);
  assert.equal(api.validAddress('https://example.com'), false);
  await store.ingest(config, p, now, new models.StoredCursor());
  const cursor = await store.cursor(config.id); assert.equal(cursor.seq, 3);
  await store.ingest(config, p, now + 10, cursor);
  let events = await store.alerts('', -1, -1, 0); assert.equal(events.length, 1);
  const id = events[0].id;
  await assert.rejects(store.act(id, 2, '值班甲', '已现场复核', '已修复'), /先确认/);
  await assert.rejects(store.act(id, 1, '', '已到场', ''), /处理人/);
  await store.act(id, 1, '值班甲', '墙体裂缝有扩展', '已安排施工队');
  await assert.rejects(store.act(id, 2, '值班甲', '已复核', ''), /处置措施/);
  await store.act(id, 2, '后勤乙', '修补后复测正常', '已完成修缮并定期复测');
  await assert.rejects(store.act(id, 2, '甲', '重复', '重复'), /不能重复/);
  assert.equal((await store.actions(id)).length, 2);
  assert.equal((await store.alert(id)).status, 2);
  const p2 = packet([frame(4)]); await store.ingest(config, p2, now + 1000, cursor);
  assert.equal((await store.alert(id)).recovered, 1);
  const trend = await store.trend(config.id, 0, 1);
  assert.equal(trend.reduce((n, point) => n + point.count, 0), 4);
  assert.ok(trend.length < 60); // no generated bins for missing measurements
  const stat = await store.statistics(false, '全部建筑');
  assert.equal(stat.total, 1); assert.equal(stat.closed, 1); assert.equal(stat.trends.length, 7);
  assert.equal((await store.statistics(true, '全部建筑')).trends.length, 6);
  assert.equal((await store.alerts("';DROP TABLE alerts;--", -1, -1, 0)).length, 0);
  // A changed installation must preserve historical location and event snapshot.
  config.building = '图书馆'; await store.saveDevice(config);
  assert.equal((await store.alert(id)).building, '3号教学楼');
  const restart = new MonitorStore(); await restart.init({});
  assert.equal((await restart.alert(id)).status, 2);
  assert.equal((await restart.cursor(config.id)).seq, 4);
  assert.equal((await restart.actions(id))[1].measures, '已完成修缮并定期复测');
  // Recalibration isolates structural history from the prior baseline.
  const f5 = frame(5, 0, 5); f5.displacementMm = 0.02;
  await store.ingest(config, packet([f5]), now + 2000, await store.cursor(config.id));
  const freshTrend = await store.trend(config.id, 0, 1);
  assert.equal(freshTrend.reduce((n, point) => n + point.count, 0), 1);
  assert.ok(Math.abs(freshTrend[0].value - 0.02) < 1e-9);
  // Data retention does not remove the event/maintenance ledger.
  connections[0].prepare('UPDATE samples SET time=?').run(now - 8 * 86400000);
  await store.cleanup(); assert.equal((await store.trend(config.id, 0, 168)).length, 0);
  assert.equal((await store.alerts('', -1, -1, 0)).length, 1);
  const order = []; await Promise.all([
    service.write(async () => { order.push(1); await Promise.resolve(); order.push(2); }),
    service.write(async () => { order.push(3); })
  ]); assert.deepEqual(order, [1, 2, 3]);
  await assert.rejects(service.write(async () => { throw Error('test failure'); }));
  await service.write(async () => { order.push(4); }); assert.equal(order.at(-1), 4);
  console.log('PASS: protocol rejection, addressing, real SQLite ingestion, replay deduplication, event state machine, audit persistence, statistics, baseline isolation, retention, serialized writes');
  for (const db of connections) db.close();
})().catch(error => { console.error(error); process.exitCode = 1; });
