export const METRIC_NAMES: string[] = ['裂缝位移', '构件倾角', '楼板振动', '温度变化', '湿度变化', '多维联合', '设备故障'];
export const UNITS: string[] = ['mm', '°', 'g', '°C', '%RH', '', ''];
export const POINT_TYPES: string[] = ['裂缝位移', '构件倾角', '楼板振动', '温湿度'];
export const LEVEL_NAMES: string[] = ['正常', '关注', '预警', '紧急'];
export const LEVEL_COLORS: string[] = ['#087F72', '#B77600', '#DA5B19', '#C23141'];
export const STATUS_NAMES: string[] = ['待确认', '已确认', '已处置', '误报归档'];

export class DeviceConfig {
  id: string = 'BM-001';
  building: string = '3号教学楼';
  floor: string = '2层';
  url: string = 'http://192.168.3.100:8080';
  token: string = 'CHANGE_ME_BOARD_CONTROL_TOKEN';
}

export class SensorFrame {
  seq: number = 0;
  uptimeMs: number = 0;
  validMask: number = 0;
  calibrated: boolean = false;
  calibrationId: number = 0;
  crackVoltage: number = 0;
  displacementMm: number = 0;
  crackWidthMm: number = 0;
  tiltPitchDeg: number = 0;
  tiltRollDeg: number = 0;
  vibrationRmsG: number = 0;
  vibrationPeakG: number = 0;
  temperatureC: number = 0;
  humidityPct: number = 0;
  deltaTemperatureC: number = 0;
  deltaHumidityPct: number = 0;
  levels: number[] = [0, 0, 0, 0, 0, 0, 0];
  eventSeq: number[] = [0, 0, 0, 0, 0, 0, 0];
}

export class TelemetryPacket {
  signalValid: boolean = false;
  rssi: number = 0;
  protocol: number = 1;
  deviceId: string = '';
  bootId: string = '';
  uptimeMs: number = 0;
  seq: number = 0;
  oldestSeq: number = 0;
  gap: boolean = false;
  alarmOn: boolean = false;
  alarmHardwareOk: boolean = false;
  crackAlarmEnded: boolean = false;
  crackEndedEventSeq: number = 0;
  batteryValid: boolean = false;
  batteryMv: number = 0;
  batteryPercent: number = 0;
  samples: SensorFrame[] = [];
}

export class DeviceRuntime {
  config: DeviceConfig = new DeviceConfig();
  packet: TelemetryPacket = new TelemetryPacket();
  frame: SensorFrame = new SensorFrame();
  bootId: string = '';
  cursor: number = 0;
  lastAdvance: number = 0;
  online: boolean = false;
  message: string = '尚未收到数据';
}

export class AlertRecord {
  id: string = '';
  device: string = '';
  boot: string = '';
  building: string = '';
  floor: string = '';
  metric: number = 0;
  level: number = 0;
  time: number = 0;
  status: number = 0;
  recovered: number = 0;
  snapshot: string = '';
}

export class ActionRecord {
  id: number = 0;
  eventId: string = '';
  time: number = 0;
  status: number = 0;
  actor: string = '';
  inspection: string = '';
  measures: string = '';
}

export class TrendPoint {
  time: number = 0;
  value: number = 0;
  low: number = 0;
  high: number = 0;
  count: number = 0;
}

export class CountItem {
  label: string = '';
  count: number = 0;
}

export class StatisticsData {
  total: number = 0;
  closed: number = 0;
  trends: CountItem[] = [];
  buildings: CountItem[] = [];
  points: CountItem[] = [];
  types: CountItem[] = [];
}

export class StoredCursor {
  boot: string = '';
  seq: number = 0;
}

export function metricValue(f: SensorFrame, metric: number): number {
  if (metric === 0) return f.displacementMm;
  if (metric === 1) return Math.max(Math.abs(f.tiltPitchDeg), Math.abs(f.tiltRollDeg));
  if (metric === 2) return f.vibrationRmsG;
  if (metric === 3) return f.deltaTemperatureC;
  if (metric === 4) return f.deltaHumidityPct;
  return 0;
}

export function frameLevel(f: SensorFrame): number {
  return f.levels.reduce((level: number, value: number) => Math.max(level, value), 0);
}

export function displayTime(time: number): string {
  if (time === 0) return '暂无记录';
  const d = new Date(time);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

export function metricValid(f: SensorFrame, metric: number): boolean {
  return metric < 5 && (f.validMask & (1 << metric)) !== 0;
}

export function validPacket(p: TelemetryPacket, expectedId: string): boolean {
  if (!p || p.protocol !== 1 || p.deviceId !== expectedId || typeof p.bootId !== 'string' ||
    !new RegExp('^[a-fA-F0-9]{16}$').test(p.bootId) || !Number.isInteger(p.seq) || p.seq < 0 ||
    !Number.isFinite(p.uptimeMs) || p.uptimeMs < 0 || !Array.isArray(p.samples) || p.samples.length > 60 ||
    typeof p.gap !== 'boolean' || typeof p.alarmOn !== 'boolean' || typeof p.batteryValid !== 'boolean' ||
    typeof p.alarmHardwareOk !== 'boolean' || !Number.isFinite(p.batteryMv) || !Number.isFinite(p.batteryPercent) ||
    (p.batteryValid && (p.batteryPercent < 0 || p.batteryPercent > 100))) return false;
  let last = 0;
  let lastTime = -1;
  for (const f of p.samples) {
    if (!f || !Number.isInteger(f.seq) || f.seq <= last || (last > 0 && f.seq !== last + 1) || f.seq > p.seq ||
      !Number.isInteger(f.validMask) || f.validMask < 0 || f.validMask > 31 ||
      !Number.isFinite(f.uptimeMs) || f.uptimeMs <= lastTime || f.uptimeMs > p.uptimeMs ||
      typeof f.calibrated !== 'boolean' || !Number.isInteger(f.calibrationId) || f.calibrationId < 0 || f.calibrationId > f.seq ||
      !Array.isArray(f.levels) || f.levels.length !== 7 || !Array.isArray(f.eventSeq) || f.eventSeq.length !== 7) return false;
    const values: number[] = [f.crackVoltage, f.displacementMm, f.crackWidthMm, f.tiltPitchDeg, f.tiltRollDeg,
      f.vibrationRmsG, f.vibrationPeakG, f.temperatureC, f.humidityPct, f.deltaTemperatureC, f.deltaHumidityPct];
    if (!values.every((n: number) => Number.isFinite(n))) return false;
    for (let m = 0; m < 7; m++) {
      if (!Number.isInteger(f.levels[m]) || f.levels[m] < 0 || f.levels[m] > 3 ||
        !Number.isInteger(f.eventSeq[m]) || f.eventSeq[m] < 0 || f.eventSeq[m] > f.seq ||
        (f.levels[m] > 0 && f.eventSeq[m] === 0)) return false;
    }
    last = f.seq;
    lastTime = f.uptimeMs;
  }
  return p.samples.length === 0 ? p.seq === 0 : last === p.seq;
}
