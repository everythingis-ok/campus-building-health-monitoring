// Verifies every migrated source record against the cloud result, without printing secrets.
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const [sourcePath, targetPath, beforePath] = process.argv.slice(2);
const source = new DatabaseSync(sourcePath, { readOnly: true });
const target = new DatabaseSync(targetPath, { readOnly: true });
const before = new DatabaseSync(beforePath, { readOnly: true });
try {
  assert.equal(target.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  for (const table of ['users', 'buildings', 'settings']) {
    assert.deepEqual(target.prepare(`SELECT * FROM ${table} ORDER BY 1`).all(), before.prepare(`SELECT * FROM ${table} ORDER BY 1`).all());
  }
  for (const row of before.prepare('SELECT * FROM audit').all()) assert.deepEqual(target.prepare('SELECT * FROM audit WHERE id=?').get(row.id), row);
  for (const row of source.prepare('SELECT * FROM samples').all()) {
    const actual = target.prepare('SELECT * FROM samples WHERE device=? AND boot=? AND seq=?').get(row.device, row.boot, row.seq);
    assert.ok(actual); assert.equal(actual.time, row.time); assert.equal(actual.frame, row.snapshot);
  }
  for (const row of source.prepare('SELECT * FROM alerts').all()) {
    const actual = target.prepare('SELECT * FROM alerts WHERE id=?').get(row.id.replaceAll('|', ':'));
    assert.ok(actual);
    for (const key of ['device', 'boot', 'floor', 'metric', 'level', 'time', 'status', 'recovered', 'snapshot']) assert.equal(actual[key], row[key]);
    assert.equal(actual.building, row.building === '3号教学楼' ? '三号教学楼' : row.building);
    assert.equal(actual.baseline, JSON.parse(row.snapshot).calibrationId);
  }
  for (const row of source.prepare('SELECT * FROM actions').all()) {
    const actual = target.prepare('SELECT * FROM actions WHERE eventId=? AND time=? AND actor=?').get(row.eventId.replaceAll('|', ':'), row.time, row.actor);
    assert.ok(actual);
    assert.equal(actual.note, `现场排查：${row.inspection}\n处理措施：${row.measures}`);
    assert.equal(actual.kind, ['待确认', '确认接单', '完成处置', '误报归档'][row.status]);
  }
  for (const row of source.prepare('SELECT * FROM operations').all()) {
    assert.ok(target.prepare('SELECT id FROM audit WHERE time=? AND target=? AND detail=? AND kind=?').get(row.time, row.device, row.message, 'APP历史导入'));
  }
  const device = target.prepare('SELECT * FROM devices WHERE id=?').get('BM-001');
  assert.equal(device.building, '三号教学楼'); assert.equal(device.floor, '2层');
  assert.equal(device.packet, null); assert.equal(device.lastAdvance, 0);
  for (const table of ['notifications', 'deliveries']) assert.equal(target.prepare(`SELECT count(*) n FROM ${table}`).get().n, before.prepare(`SELECT count(*) n FROM ${table}`).get().n);
  console.log('PASS: all samples, alerts, actions and operations match; accounts, buildings, rules and prior audit preserved; device offline; no new notification or delivery');
} finally { source.close(); target.close(); before.close(); }
