// One-time, offline migration from the APP RDB backup to an existing cloud database.
// Never uses Store.exchange(): historical records must not dispatch fresh notifications.
import { DatabaseSync, backup } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store, digest } from './store.mjs';
import { eventId } from './protocol.mjs';

const hash = row => createHash('sha256').update(JSON.stringify(row)).digest('hex');
const requireValue = (ok, message) => { if (!ok) throw Error(message); };
const count = (db, table) => db.prepare(`SELECT count(*) n FROM ${table}`).get().n;
export function planMobileImport(sourcePath, targetPath, buildingMap = {}) {
  requireValue(existsSync(sourcePath) && existsSync(targetPath), 'Source and existing target database are required');
  requireValue(resolve(sourcePath) !== resolve(targetPath), 'Source and target must differ');
  const source = new DatabaseSync(sourcePath, { readOnly: true });
  const target = new DatabaseSync(targetPath, { readOnly: true });
  try {
    for (const db of [source, target]) requireValue(db.prepare('PRAGMA integrity_check').get().integrity_check === 'ok', 'Database integrity check failed');
    const rows = {};
    for (const table of ['devices', 'samples', 'alerts', 'actions', 'operations']) rows[table] = source.prepare(`SELECT * FROM ${table} ORDER BY ${table === 'samples' ? 'device,boot,seq' : 'id'}`).all();
    const devices = new Map(rows.devices.map(row => {
      const config = JSON.parse(row.json);
      requireValue(config.id === row.id && /^[A-Za-z0-9_-]{1,24}$/.test(row.id), 'Invalid source device');
      const building = buildingMap[config.building] || config.building;
      requireValue(typeof building === 'string' && building.length > 0 && config.floor, 'Missing device location');
      const existing = target.prepare('SELECT * FROM devices WHERE id=?').get(row.id);
      requireValue(!existing || existing.building === building && existing.floor === config.floor, `Device location conflict: ${row.id}`);
      return [row.id, { id: row.id, building, floor: config.floor, originalBuilding: config.building, existing: !!existing }];
    }));
    for (const row of rows.samples) {
      const frame = JSON.parse(row.snapshot);
      requireValue(devices.has(row.device) && frame.seq === row.seq && Number.isSafeInteger(row.time), 'Invalid sample identity/time');
    }
    const alertIds = new Map();
    for (const row of rows.alerts) {
      const frame = JSON.parse(row.snapshot);
      const id = eventId(row.device, row.boot, frame, row.metric);
      requireValue(devices.has(row.device) && row.id === id.replaceAll(':', '|') && [0, 1, 2, 3].includes(row.status), 'Invalid alert identity/status');
      alertIds.set(row.id, id);
    }
    for (const row of rows.actions) requireValue(alertIds.has(row.eventId), 'Action refers to a missing alert');
    return { rows, devices: [...devices.values()], alertIds, sourceCounts: Object.fromEntries(Object.entries(rows).map(([key, value]) => [key, value.length])), targetCounts: Object.fromEntries(['users', 'buildings', 'devices', 'samples', 'alerts', 'actions', 'audit', 'notifications', 'deliveries'].map(t => [t, count(target, t)])) };
  } finally { source.close(); target.close(); }
}

export async function importMobile(sourcePath, targetPath, { buildingMap = {}, backupPath, credentialsPath } = {}) {
  const plan = planMobileImport(sourcePath, targetPath, buildingMap);
  requireValue(backupPath && !existsSync(backupPath), 'A new backup path is required');
  requireValue(credentialsPath && !existsSync(credentialsPath), 'A new private credentials output path is required');
  const store = new Store(targetPath);
  const credentials = [];
  try {
    await backup(store.db, backupPath);
    store.transaction(() => {
      store.db.exec('CREATE TABLE IF NOT EXISTS mobile_imports(kind TEXT,sourceKey TEXT,payloadHash TEXT,targetId TEXT,PRIMARY KEY(kind,sourceKey))');
      const once = (kind, key, row, fn) => {
        const fingerprint = hash(row), previous = store.get('SELECT * FROM mobile_imports WHERE kind=? AND sourceKey=?', kind, key);
        if (previous) { requireValue(previous.payloadHash === fingerprint, `Changed source record requires review: ${kind}/${key}`); return; }
        const targetId = fn();
        store.run('INSERT INTO mobile_imports VALUES(?,?,?,?)', kind, key, fingerprint, String(targetId));
      };
      for (const d of plan.devices) {
        store.run('INSERT OR IGNORE INTO buildings(name,campus) VALUES(?,?)', d.building, '默认校区');
        if (!d.existing) {
          const token = randomBytes(32).toString('hex');
          // Offline until a real bridge reports fresh telemetry. Board HTTP keys are not gateway tokens.
          store.run('INSERT INTO devices(id,building,floor,gatewayHash) VALUES(?,?,?,?)', d.id, d.building, d.floor, digest(token));
          credentials.push({ deviceId: d.id, gatewayToken: token });
        }
      }
      for (const row of plan.rows.samples) once('sample', row.id, row, () => {
        const existing = store.get('SELECT * FROM samples WHERE device=? AND boot=? AND seq=?', row.device, row.boot, row.seq);
        requireValue(!existing || existing.time === row.time && existing.frame === row.snapshot, `Sample conflict: ${row.id}`);
        store.run('INSERT OR IGNORE INTO samples(device,boot,seq,time,frame) VALUES(?,?,?,?,?)', row.device, row.boot, row.seq, row.time, row.snapshot);
        return row.id;
      });
      for (const row of plan.rows.alerts) once('alert', row.id, row, () => {
        const id = plan.alertIds.get(row.id), frame = JSON.parse(row.snapshot);
        requireValue(!store.get('SELECT id FROM alerts WHERE id=?', id), `Alert conflict: ${id}`);
        const actions = plan.rows.actions.filter(a => a.eventId === row.id);
        const claim = actions.find(a => a.status === 1);
        const building = buildingMap[row.building] || row.building;
        store.run(`INSERT INTO alerts(id,device,boot,baseline,metric,level,time,building,floor,snapshot,status,recovered,assignee,claimedAt,terminal,dueAt,escalated,recoveryNotified)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,1)`, id, row.device, row.boot, frame.calibrationId, row.metric, row.level, row.time, building, row.floor, row.snapshot, row.status, row.recovered, claim?.actor || '', claim?.time || 0, 'APP历史导入', row.time + ({ 1: 86400000, 2: 7200000, 3: 180000 }[row.level]));
        // No recipients/deliveries: existing historical events retain their state without new pushes.
        return id;
      });
      for (const row of plan.rows.actions) once('action', String(row.id), row, () => store.run('INSERT INTO actions(eventId,userId,actor,time,kind,note,terminal) VALUES(?,?,?,?,?,?,?)', plan.alertIds.get(row.eventId), '', row.actor, row.time, ['待确认', '确认接单', '完成处置', '误报归档'][row.status], `现场排查：${row.inspection}\n处理措施：${row.measures}`, 'APP历史导入').lastInsertRowid);
      for (const row of plan.rows.operations) once('operation', String(row.id), row, () => store.run('INSERT INTO audit(time,actor,kind,target,detail) VALUES(?,?,?,?,?)', row.time, 'APP本地操作', 'APP历史导入', row.device, row.message).lastInsertRowid);
      // Writing inside the transaction lets filesystem errors roll back the import as well.
      writeFileSync(credentialsPath, JSON.stringify(credentials, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    });
    requireValue(store.get('PRAGMA integrity_check').integrity_check === 'ok', 'Target integrity check failed');
    return { sourceCounts: plan.sourceCounts, targetBefore: plan.targetCounts, targetAfter: Object.fromEntries(Object.keys(plan.targetCounts).map(t => [t, count(store.db, t)])), newGatewayCredentials: credentials.length, backupPath };
  } finally { store.close(); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), source = args[0], target = args[1];
  const option = name => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1]; };
  const mapping = option('--building-map');
  const buildingMap = mapping ? Object.fromEntries(mapping.split(',').map(pair => pair.split('='))) : {};
  if (args.includes('--apply')) console.log(JSON.stringify(await importMobile(source, target, { buildingMap, backupPath: option('--backup'), credentialsPath: option('--credentials') }), null, 2));
  else { const plan = planMobileImport(source, target, buildingMap); console.log(JSON.stringify({ dryRun: true, sourceCounts: plan.sourceCounts, targetCounts: plan.targetCounts, devices: plan.devices }, null, 2)); }
}
