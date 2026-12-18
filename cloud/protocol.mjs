export const metrics = ['裂缝位移', '构件倾角', '楼板振动', '温度变化', '湿度变化', '多维联合', '设备故障'];
export const levels = ['正常', '关注', '预警', '紧急'];
export function validPacket(p, id) {
  if (!p || p.protocol !== 1 || p.deviceId !== id || !/^[a-f0-9]{16}$/i.test(p.bootId) ||
      !Number.isSafeInteger(p.seq) || p.seq < 0 || !Number.isFinite(p.uptimeMs) || p.uptimeMs < 0 ||
      !Array.isArray(p.samples) || p.samples.length > 60 || typeof p.alarmOn !== 'boolean' ||
      typeof p.alarmHardwareOk !== 'boolean' || typeof p.gap !== 'boolean') return false;
  let seq = 0, uptime = -1;
  for (const f of p.samples) {
    if (!f || !Number.isSafeInteger(f.seq) || f.seq <= seq || (seq && f.seq !== seq + 1) || f.seq > p.seq ||
        !Number.isFinite(f.uptimeMs) || f.uptimeMs <= uptime || f.uptimeMs > p.uptimeMs ||
        !Number.isInteger(f.validMask) || f.validMask < 0 || f.validMask > 31 || typeof f.calibrated !== 'boolean' ||
        !Number.isSafeInteger(f.calibrationId) || f.calibrationId < 0 || f.calibrationId > f.seq ||
        !Array.isArray(f.levels) || f.levels.length !== 7 || !Array.isArray(f.eventSeq) || f.eventSeq.length !== 7) return false;
    for (const key of ['crackVoltage','displacementMm','crackWidthMm','tiltPitchDeg','tiltRollDeg','vibrationRmsG','vibrationPeakG','temperatureC','humidityPct','deltaTemperatureC','deltaHumidityPct']) {
      if (!Number.isFinite(f[key])) return false;
    }
    for (let m = 0; m < 7; m++) {
      if (!Number.isInteger(f.levels[m]) || f.levels[m] < 0 || f.levels[m] > 3 ||
          !Number.isSafeInteger(f.eventSeq[m]) || f.eventSeq[m] < 0 || f.eventSeq[m] > f.seq ||
          (f.levels[m] && !f.eventSeq[m])) return false;
    }
    seq = f.seq; uptime = f.uptimeMs;
  }
  return p.samples.length ? seq === p.seq : p.seq === 0;
}
export function eventId(device, boot, frame, metric) {
  return `${device}:${boot}:${frame.calibrationId}:${metric}:${frame.eventSeq[metric]}`;
}
