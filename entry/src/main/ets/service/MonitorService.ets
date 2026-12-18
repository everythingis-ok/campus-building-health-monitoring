import common from '@ohos.app.ability.common';
import { MonitorApi, validAddress } from './MonitorApi';
import { MonitorStore } from './MonitorStore';
import { DeviceConfig, DeviceRuntime, StoredCursor } from './Models';

class MonitorService {
  readonly store: MonitorStore = new MonitorStore();
  devices: DeviceRuntime[] = [];
  error: string = '';
  ready: boolean = false;
  private timer: number = -1;
  private polling: boolean = false;
  private listeners: (() => void)[] = [];
  private queue: Promise<void> = Promise.resolve();
  private cleanupAt: number = 0;

  async start(context: common.UIAbilityContext): Promise<void> {
    if (this.ready) { this.resume(); return; }
    await this.store.init(context);
    const configs = await this.store.devices();
    for (const config of configs) {
      const runtime = new DeviceRuntime(); runtime.config = config;
      const saved = await this.store.cursor(config.id); runtime.bootId = saved.boot; runtime.cursor = saved.seq;
      this.devices.push(runtime);
    }
    this.ready = true; this.resume(); this.emit();
  }

  resume(): void {
    if (!this.ready || this.timer !== -1) return;
    this.poll();
    this.timer = setInterval(() => { this.poll(); }, 2000);
  }

  pause(): void {
    if (this.timer !== -1) clearInterval(this.timer);
    this.timer = -1;
    for (const node of this.devices) node.online = false;
    this.emit();
  }

  subscribe(callback: () => void): void { this.listeners.push(callback); }
  unsubscribe(callback: () => void): void { this.listeners = this.listeners.filter((fn: () => void) => fn !== callback); }
  emit(): void { for (const callback of this.listeners) callback(); }

  write(job: () => Promise<void>): Promise<void> {
    const pending = this.queue.then(job);
    this.queue = pending.catch(() => {});
    return pending;
  }

  async save(config: DeviceConfig): Promise<void> {
    if (!new RegExp('^[A-Za-z0-9_-]{1,24}$').test(config.id)) throw new Error('设备编号需为 1~24 位字母、数字、下划线或短横线，且与固件一致');
    if (!validAddress(config.url)) throw new Error('地址格式应为 http://192.168.3.100:8080');
    if (config.building.trim().length === 0 || config.floor.trim().length === 0) throw new Error('请填写建筑和楼层');
    if (!new RegExp('^[A-Za-z0-9_-]{8,64}$').test(config.token)) throw new Error('控制密钥需为 8~64 位字母、数字、下划线或短横线');
    await this.write(async () => {
      await this.store.saveDevice(config);
      const old = this.devices.findIndex((node: DeviceRuntime) => node.config.id === config.id);
      const node = new DeviceRuntime(); node.config = config;
      const saved = await this.store.cursor(config.id); node.bootId = saved.boot; node.cursor = saved.seq;
      if (old >= 0) this.devices[old] = node; else this.devices.push(node);
      await this.store.operation(config.id, `保存安装位置：${config.building} / ${config.floor}，地址 ${config.url}`);
    });
    this.emit(); this.poll();
  }

  async command(id: string, action: string): Promise<void> {
    const node = this.devices.find((item: DeviceRuntime) => item.config.id === id);
    if (!node || !node.online) throw new Error('设备离线，无法下发操作');
    await MonitorApi.command(node.config, action);
    await this.write(async () => { await this.store.operation(id, `已请求 ${action}`); });
  }

  async endCrack(id: string, boot: string, baseline: number, event: number): Promise<void> {
    const node = this.devices.find((item: DeviceRuntime) => item.config.id === id);
    if (!node || !node.online) throw new Error('设备离线，无法结束报警');
    if (node.bootId !== boot || node.frame.calibrationId !== baseline || node.frame.eventSeq[0] !== event || node.frame.levels[0] === 0) throw new Error('当前裂缝事件已变化，请刷新');
    await MonitorApi.endCrack(node.config, boot, baseline, event);
    await this.write(async () => { await this.store.operation(id, `请求结束本次裂缝提示：${boot}/${baseline}/${event}；保留风险测量`); });
    // Acceptance is not execution. The subsequent telemetry carries the applied state.
    await this.poll();
  }

  private async pollNode(node: DeviceRuntime): Promise<void> {
    try {
      const packet = await MonitorApi.telemetry(node.config, node.bootId, node.cursor);
      if (!this.devices.includes(node)) return;
      if (node.bootId === packet.bootId && packet.seq < node.cursor) throw new Error('设备序号回退，拒绝过期数据');
      const now = Date.now();
      const cursor = new StoredCursor(); cursor.boot = node.bootId; cursor.seq = node.cursor;
      await this.write(async () => { await this.store.ingest(node.config, packet, now, cursor); });
      if (packet.seq !== node.cursor || packet.bootId !== node.bootId || node.lastAdvance === 0) node.lastAdvance = now;
      node.cursor = packet.seq; node.bootId = packet.bootId; node.packet = packet;
      if (packet.samples.length > 0) node.frame = packet.samples[packet.samples.length - 1];
      node.online = packet.samples.length > 0 && now - node.lastAdvance < 8000;
      node.message = !node.online ? '采样停止或尚未启动' : packet.gap ? '存在采样缺口，已保存现有缓存' :
        !node.frame.calibrated ? '等待安装后的静止基线标定' : '数据已保存';
      this.error = '';
    } catch (error) {
      node.online = false;
      node.message = `连接或存储失败：${(error as Error).message}`;
    }
  }

  async poll(): Promise<void> {
    if (!this.ready || this.polling) return;
    this.polling = true;
    try {
      await Promise.all(this.devices.map((node: DeviceRuntime) => this.pollNode(node)));
      if (Date.now() - this.cleanupAt > 3600000) {
        await this.write(async () => { await this.store.cleanup(); }); this.cleanupAt = Date.now();
      }
    } catch (error) { this.error = `本地存储异常：${(error as Error).message}`; }
    finally { this.polling = false; this.emit(); }
  }
}

export const monitor: MonitorService = new MonitorService();
