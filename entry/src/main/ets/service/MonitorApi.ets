import http from '@ohos.net.http';
import { DeviceConfig, TelemetryPacket, validPacket } from './Models';

export function validAddress(url: string): boolean {
  const match = new RegExp('^http://([0-9]{1,3})[.]([0-9]{1,3})[.]([0-9]{1,3})[.]([0-9]{1,3})(?::([0-9]{1,5}))?$').exec(url);
  if (!match) return false;
  for (let i = 1; i <= 4; i++) if (Number(match[i]) > 255) return false;
  return !match[5] || (Number(match[5]) > 0 && Number(match[5]) <= 65535);
}

export class MonitorApi {
  static async endCrack(config: DeviceConfig, boot: string, baseline: number, event: number): Promise<void> {
    if (!new RegExp('^[a-fA-F0-9]{16}$').test(boot) || !Number.isInteger(baseline) || baseline < 0 || !Number.isInteger(event) || event <= 0) throw new Error('裂缝事件标识无效');
    const client = http.createHttp();
    try {
      const response = await client.request(`${config.url}/api/v1/crack-alarm/end?boot=${boot}&baseline=${baseline}&event=${event}`, {
        method: http.RequestMethod.POST, header: { 'X-BM-Token': config.token, 'Content-Type': 'application/json' },
        extraData: '{}', expectDataType: http.HttpDataType.STRING, connectTimeout: 2500, readTimeout: 3000
      });
      if (response.responseCode === 404) throw new Error('板端固件尚不支持结束裂缝报警，请烧录新版固件');
      if (response.responseCode !== 202) throw new Error(`结束请求未接受（HTTP ${response.responseCode}），请检查当前事件、密钥和传感器状态`);
    } finally { client.destroy(); }
  }
  static async telemetry(config: DeviceConfig, boot: string, after: number): Promise<TelemetryPacket> {
    const client = http.createHttp();
    try {
      const response = await client.request(`${config.url}/api/v1/telemetry?after=${after}&boot=${boot}`, {
        method: http.RequestMethod.GET, expectDataType: http.HttpDataType.STRING,
        connectTimeout: 2500, readTimeout: 3000
      });
      if (response.responseCode !== 200) throw new Error(`HTTP ${response.responseCode}`);
      const packet = JSON.parse(response.result as string) as TelemetryPacket;
      if (!validPacket(packet, config.id)) throw new Error('数据协议或设备编号不匹配');
      return packet;
    } finally { client.destroy(); }
  }

  static async command(config: DeviceConfig, action: string): Promise<void> {
    if (action !== 'calibrate' && action !== 'alarm-test') throw new Error('不支持的设备操作');
    const client = http.createHttp();
    try {
      const response = await client.request(`${config.url}/api/v1/${action}`, {
        method: http.RequestMethod.POST,
        header: { 'X-BM-Token': config.token, 'Content-Type': 'application/json' },
        extraData: '{}', expectDataType: http.HttpDataType.STRING, connectTimeout: 2500, readTimeout: 3000
      });
      if (response.responseCode !== 202) throw new Error(`操作未被接受（HTTP ${response.responseCode}），请检查密钥、网络和静止条件`);
    } finally { client.destroy(); }
  }
}
