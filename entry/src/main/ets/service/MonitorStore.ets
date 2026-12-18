import relationalStore from '@ohos.data.relationalStore';
import common from '@ohos.app.ability.common';
import { ActionRecord, AlertRecord, CountItem, DeviceConfig, METRIC_NAMES, SensorFrame,
  StatisticsData, StoredCursor, TelemetryPacket, TrendPoint } from './Models';

export class MonitorStore {
  private db: relationalStore.RdbStore | undefined = undefined;

  private store(): relationalStore.RdbStore {
    if (!this.db) throw new Error('数据库未初始化');
    return this.db;
  }

  async init(context: common.UIAbilityContext): Promise<void> {
    this.db = await relationalStore.getRdbStore(context, {
      name: 'building_monitor.db', securityLevel: relationalStore.SecurityLevel.S1
    });
    const statements: string[] = [
      'CREATE TABLE IF NOT EXISTS devices(id TEXT PRIMARY KEY, json TEXT NOT NULL)',
      'CREATE TABLE IF NOT EXISTS cursors(device TEXT PRIMARY KEY, boot TEXT NOT NULL, seq INTEGER NOT NULL)',
      'CREATE TABLE IF NOT EXISTS samples(id TEXT PRIMARY KEY, device TEXT, boot TEXT, seq INTEGER, time INTEGER, valid INTEGER, calibrated INTEGER, crack REAL, tilt REAL, vibration REAL, temperature REAL, humidity REAL, snapshot TEXT, baseline INTEGER)',
      'CREATE INDEX IF NOT EXISTS sample_time ON samples(device,time)',
      'CREATE TABLE IF NOT EXISTS alerts(id TEXT PRIMARY KEY, device TEXT, boot TEXT, building TEXT, floor TEXT, metric INTEGER, level INTEGER, time INTEGER, status INTEGER DEFAULT 0, recovered INTEGER DEFAULT 0, snapshot TEXT)',
      'CREATE INDEX IF NOT EXISTS alert_time ON alerts(time)',
      'CREATE TABLE IF NOT EXISTS actions(id INTEGER PRIMARY KEY AUTOINCREMENT, eventId TEXT, time INTEGER, status INTEGER, actor TEXT, inspection TEXT, measures TEXT)',
      'CREATE TABLE IF NOT EXISTS operations(id INTEGER PRIMARY KEY AUTOINCREMENT, time INTEGER, device TEXT, message TEXT)'
    ];
    for (const statement of statements) await this.store().executeSql(statement);
    const configs = await this.devices();
    if (configs.length === 0) await this.saveDevice(new DeviceConfig());
  }

  async devices(): Promise<DeviceConfig[]> {
    const result = await this.store().querySql('SELECT json FROM devices ORDER BY id');
    const values: DeviceConfig[] = [];
    try {
      while (result.goToNextRow()) values.push(JSON.parse(result.getString(0)) as DeviceConfig);
    } finally { result.close(); }
    return values;
  }

  async saveDevice(config: DeviceConfig): Promise<void> {
    await this.store().executeSql('INSERT OR REPLACE INTO devices(id,json) VALUES(?,?)', [config.id, JSON.stringify(config)]);
  }

  async cursor(id: string): Promise<StoredCursor> {
    const value = new StoredCursor();
    const result = await this.store().querySql('SELECT boot,seq FROM cursors WHERE device=?', [id]);
    try {
      if (result.goToFirstRow()) { value.boot = result.getString(0); value.seq = result.getLong(1); }
    } finally { result.close(); }
    return value;
  }

  async ingest(config: DeviceConfig, packet: TelemetryPacket, received: number, cursor: StoredCursor): Promise<void> {
    const db = this.store();
    db.beginTransaction();
    try {
      for (const f of packet.samples) {
        if (cursor.boot === packet.bootId && f.seq <= cursor.seq) continue;
        const time = received - (packet.uptimeMs - f.uptimeMs);
        const snapshot = JSON.stringify(f);
        await db.executeSql('INSERT OR IGNORE INTO samples VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)', [
          `${config.id}|${packet.bootId}|${f.seq}`, config.id, packet.bootId, f.seq, time,
          f.validMask, f.calibrated ? 1 : 0, f.displacementMm,
          Math.max(Math.abs(f.tiltPitchDeg), Math.abs(f.tiltRollDeg)), f.vibrationRmsG,
          f.temperatureC, f.humidityPct, snapshot, f.calibrationId
        ]);
        for (let metric = 0; metric < 7; metric++) {
          if (f.levels[metric] === 0) {
            await db.executeSql('UPDATE alerts SET recovered=1 WHERE device=? AND boot=? AND metric=? AND recovered=0 AND id LIKE ?',
              [config.id, packet.bootId, metric, `${config.id}|${packet.bootId}|${f.calibrationId}|${metric}|%`]);
            continue;
          }
          const id = `${config.id}|${packet.bootId}|${f.calibrationId}|${metric}|${f.eventSeq[metric]}`;
          await db.executeSql('INSERT OR IGNORE INTO alerts(id,device,boot,building,floor,metric,level,time,status,recovered,snapshot) VALUES(?,?,?,?,?,?,?,?,0,0,?)',
            [id, config.id, packet.bootId, config.building, config.floor, metric, f.levels[metric], time, snapshot]);
        }
      }
      await db.executeSql('INSERT OR REPLACE INTO cursors VALUES(?,?,?)', [config.id, packet.bootId, packet.seq]);
      if (packet.gap) await db.executeSql('INSERT INTO operations(time,device,message) VALUES(?,?,?)',
        [received, config.id, '连接中断超过开发板缓存长度，部分采样未能补传']);
      db.commit();
    } catch (error) { db.rollBack(); throw new Error((error as Error).message); }
  }

  async cleanup(): Promise<void> {
    // Keep raw samples 7 days; maintenance and alert ledgers have no automatic expiry.
    await this.store().executeSql('DELETE FROM samples WHERE time<?', [Date.now() - 7 * 86400000]);
  }

  private readAlert(result: relationalStore.ResultSet): AlertRecord {
    const value = new AlertRecord();
    value.id = result.getString(0); value.device = result.getString(1); value.boot = result.getString(2);
    value.building = result.getString(3); value.floor = result.getString(4); value.metric = result.getLong(5);
    value.level = result.getLong(6); value.time = result.getLong(7); value.status = result.getLong(8);
    value.recovered = result.getLong(9); value.snapshot = result.getString(10);
    return value;
  }

  async alerts(keyword: string, level: number, status: number, since: number): Promise<AlertRecord[]> {
    const result = await this.store().querySql(
      'SELECT id,device,boot,building,floor,metric,level,time,status,recovered,snapshot FROM alerts WHERE time>=? AND (?<0 OR level=?) AND (?<0 OR status=?) AND (building LIKE ? OR device LIKE ? OR floor LIKE ?) ORDER BY time DESC LIMIT 500',
      [since, level, level, status, status, `%${keyword}%`, `%${keyword}%`, `%${keyword}%`]);
    const values: AlertRecord[] = [];
    try { while (result.goToNextRow()) values.push(this.readAlert(result)); } finally { result.close(); }
    return values;
  }

  async alert(id: string): Promise<AlertRecord> {
    const result = await this.store().querySql('SELECT id,device,boot,building,floor,metric,level,time,status,recovered,snapshot FROM alerts WHERE id=?', [id]);
    try {
      if (!result.goToFirstRow()) throw new Error('预警记录不存在');
      return this.readAlert(result);
    } finally { result.close(); }
  }

  async actions(id: string): Promise<ActionRecord[]> {
    const result = await this.store().querySql('SELECT id,eventId,time,status,actor,inspection,measures FROM actions WHERE eventId=? ORDER BY id', [id]);
    const values: ActionRecord[] = [];
    try {
      while (result.goToNextRow()) {
        const value = new ActionRecord();
        value.id = result.getLong(0); value.eventId = result.getString(1); value.time = result.getLong(2);
        value.status = result.getLong(3); value.actor = result.getString(4);
        value.inspection = result.getString(5); value.measures = result.getString(6); values.push(value);
      }
    } finally { result.close(); }
    return values;
  }

  async act(id: string, status: number, actor: string, inspection: string, measures: string): Promise<void> {
    if (actor.trim().length === 0) throw new Error('请填写处理人');
    if (inspection.trim().length === 0) throw new Error('请填写现场排查结果');
    if ((status === 2 || status === 3) && measures.trim().length === 0) throw new Error('归档前请填写处置措施或误报原因');
    const db = this.store(); db.beginTransaction();
    try {
      const current = await this.alert(id);
      const allowed = (current.status === 0 && status === 1) || (current.status === 1 && (status === 2 || status === 3));
      if (!allowed) throw new Error('请先确认事件；已归档事件不能重复处理');
      await db.executeSql('UPDATE alerts SET status=? WHERE id=?', [status, id]);
      await db.executeSql('INSERT INTO actions(eventId,time,status,actor,inspection,measures) VALUES(?,?,?,?,?,?)',
        [id, Date.now(), status, actor.trim(), inspection.trim(), measures.trim()]);
      db.commit();
    } catch (error) { db.rollBack(); throw new Error((error as Error).message); }
  }

  async operation(device: string, message: string): Promise<void> {
    await this.store().executeSql('INSERT INTO operations(time,device,message) VALUES(?,?,?)', [Date.now(), device, message]);
  }

  async trend(device: string, metric: number, hours: number): Promise<TrendPoint[]> {
    const fields: string[] = ['crack', 'tilt', 'vibration', 'temperature', 'humidity'];
    if (metric < 0 || metric >= fields.length) return [];
    const since = Date.now() - hours * 3600000;
    const width = hours * 3600000 / 60;
    const calibrated = metric < 3 ? ' AND calibrated=1 AND (boot,baseline)=(SELECT boot,baseline FROM samples WHERE device=? AND calibrated=1 ORDER BY time DESC LIMIT 1)' : '';
    const field = fields[metric];
    const args: relationalStore.ValueType[] = [since, width, device, since, 1 << metric];
    if (metric < 3) args.push(device);
    const result = await this.store().querySql(
      `SELECT CAST((time-?)/? AS INTEGER) AS bucket,AVG(${field}),MIN(${field}),MAX(${field}),COUNT(*) FROM samples WHERE device=? AND time>=? AND (valid & ?)<>0${calibrated} GROUP BY bucket ORDER BY bucket`,
      args);
    const values: TrendPoint[] = [];
    try {
      while (result.goToNextRow()) {
        const p = new TrendPoint(); p.time = since + (result.getLong(0) + 0.5) * width;
        p.value = result.getDouble(1); p.low = result.getDouble(2); p.high = result.getDouble(3);
        p.count = result.getLong(4); values.push(p);
      }
    } finally { result.close(); }
    return values;
  }

  private async counts(sql: string, args: relationalStore.ValueType[]): Promise<CountItem[]> {
    const result = await this.store().querySql(sql, args);
    const values: CountItem[] = [];
    try {
      while (result.goToNextRow()) {
        const item = new CountItem(); item.label = result.getString(0); item.count = result.getLong(1); values.push(item);
      }
    } finally { result.close(); }
    return values;
  }

  async statistics(monthly: boolean, building: string): Promise<StatisticsData> {
    const stat = new StatisticsData();
    const start = new Date(); start.setHours(0, 0, 0, 0);
    if (monthly) { start.setDate(1); start.setMonth(start.getMonth() - 5); }
    else start.setDate(start.getDate() - 6);
    const since = start.getTime();
    const condition = ' WHERE time>=? AND (?=\'全部建筑\' OR building=?)';
    const args: relationalStore.ValueType[] = [since, building, building];
    const dateFormat = monthly ? '%Y-%m' : '%Y-%m-%d';
    const source = await this.counts(`SELECT strftime('${dateFormat}',time/1000,'unixepoch','localtime'),COUNT(*) FROM alerts${condition} GROUP BY 1 ORDER BY 1`, args);
    const periods = monthly ? 6 : 7;
    for (let i = 0; i < periods; i++) {
      const d = new Date(since); if (monthly) d.setMonth(d.getMonth() + i); else d.setDate(d.getDate() + i);
      const label = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}${monthly ? '' : '-' + String(d.getDate()).padStart(2, '0')}`;
      const found = source.find((p: CountItem) => p.label === label);
      const row = new CountItem(); row.label = label; row.count = found ? found.count : 0;
      stat.trends.push(row); stat.total += row.count;
    }
    const closed = await this.counts(`SELECT 'closed',COUNT(*) FROM alerts${condition} AND status>=2`, args);
    stat.closed = closed.length > 0 ? closed[0].count : 0;
    stat.buildings = await this.counts(`SELECT building,COUNT(*) FROM alerts${condition} GROUP BY building ORDER BY 2 DESC`, args);
    stat.points = await this.counts(`SELECT device||' / '||metric,COUNT(*) FROM alerts${condition} GROUP BY device,metric ORDER BY 2 DESC LIMIT 20`, args);
    for (const p of stat.points) {
      const pieces = p.label.split(' / '); p.label = `${pieces[0]} / ${METRIC_NAMES[Number(pieces[1])]}`;
    }
    stat.types = await this.counts(`SELECT CAST(metric AS TEXT),COUNT(*) FROM alerts${condition} GROUP BY metric ORDER BY metric`, args);
    for (const p of stat.types) p.label = METRIC_NAMES[Number(p.label)];
    return stat;
  }
}

