import http from '@ohos.net.http';

class CloudError { error: string = ''; }
export class CloudApiError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
export function validCloudAddress(address: string): boolean {
  if (new RegExp('^https://[A-Za-z0-9.-]+(?::[0-9]{1,5})?$').test(address)) return true;
  // HTTP is limited to local development networks. Public deployment uses HTTPS.
  const match = new RegExp('^http://(localhost|127[.]0[.]0[.]1|10[.][0-9.]+|192[.]168[.][0-9.]+|172[.](?:1[6-9]|2[0-9]|3[01])[.][0-9.]+)(?::([0-9]{1,5}))?$').exec(address);
  if (!match) return false;
  if (match[2] && (Number(match[2]) < 1 || Number(match[2]) > 65535)) return false;
  if (match[1] === 'localhost') return true;
  const octets = match[1].split('.');
  return octets.length === 4 && octets.every((v: string) => v.length > 0 && Number(v) <= 255);
}
export class CloudApi {
  static async request<T>(base: string, token: string, path: string, body: string = ''): Promise<T> {
    if (!validCloudAddress(base)) throw new Error('请填写 HTTPS 云端地址，或局域网测试地址');
    const client = http.createHttp();
    try {
      const response = await client.request(`${base}/api${path}`, {
        method: body.length > 0 ? http.RequestMethod.POST : http.RequestMethod.GET,
        header: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        extraData: body, expectDataType: http.HttpDataType.STRING, connectTimeout: 4000, readTimeout: path.indexOf('/changes?') === 0 ? 25000 : 5000
      });
      if (response.responseCode < 200 || response.responseCode >= 300) {
        const error = JSON.parse(response.result as string) as CloudError;
        throw new CloudApiError(response.responseCode, error.error || `云端 HTTP ${response.responseCode}`);
      }
      return JSON.parse(response.result as string) as T;
    } finally { client.destroy(); }
  }
}
