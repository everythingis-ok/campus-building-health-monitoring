import common from '@ohos.app.ability.common';
import preferences from '@ohos.data.preferences';
import notificationManager from '@ohos.notificationManager';
import notification from '@ohos.notification';
import wantAgent from '@ohos.app.ability.wantAgent';
import promptAction from '@ohos.promptAction';
import router from '@ohos.router';
import { CloudApi, CloudApiError, validCloudAddress } from './CloudApi';
import { CloudUser, CloudSession, CloudDevice, CloudAlert, CloudDetail, CloudInbox, CloudNotification, CloudCommand, CloudChange } from './CloudModels';

class EmptyResponse { ok: boolean = false; }
class CloudService {
  base: string = 'https://154.8.173.152';
  username: string = '';
  user: CloudUser = new CloudUser();
  devices: CloudDevice[] = [];
  alerts: CloudAlert[] = [];
  alertOffset: number = 0;
  inbox: CloudNotification[] = [];
  message: string = '';
  notificationMessage: string = '未启用系统通知';
  ready: boolean = false;
  connected: boolean = false;
  background: boolean = false;
  pendingEventId: string = '';
  private context: common.UIAbilityContext | undefined = undefined;
  private settings: preferences.Preferences | undefined = undefined;
  private token: string = '';
  private expires: number = 0;
  private cursor: number = 0;
  private cursorKey: string = '';
  private timer: number = -1;
  private polling: boolean = false;
  private activePoll: Promise<void> | undefined = undefined;
  private watching: boolean = false;
  private changeCursor: number = 0;
  private revision: number = 0;
  private listeners: (() => void)[] = [];
  private popupQueue: CloudNotification[] = [];
  private popupBusy: boolean = false;

  authenticated(): boolean { return this.user.id.length > 0 && this.token.length > 0 && this.expires > Date.now(); }
  operator(): boolean { return this.authenticated() && ['admin', 'property', 'logistics'].includes(this.user.role); }
  private async clearLogin(): Promise<void> {
    this.stop(); this.token = ''; this.user = new CloudUser(); this.connected = false;
    this.devices = []; this.alerts = []; this.inbox = []; this.popupQueue = [];
    if (this.settings) { await this.settings.put('token', ''); await this.settings.put('expires', 0); await this.settings.flush(); }
    this.emit();
  }

  async start(context: common.UIAbilityContext): Promise<void> {
    if (this.ready) return;
    this.context = context;
    this.settings = await preferences.getPreferences(context, { name: 'building-monitor-cloud' });
    this.base = await this.settings.get('base', this.base) as string;
    this.username = await this.settings.get('username', '') as string;
    // A new process always starts at login; foreground/background keeps the live session.
    this.token = '';
    this.expires = 0;
    await this.settings.put('token', '');
    await this.settings.put('expires', 0);
    await this.settings.flush();
    this.cursorKey = await this.settings.get('cursorKey', '') as string;
    this.cursor = this.cursorKey.length > 0 ? await this.settings.get(this.cursorKey, 0) as number : 0;
    this.ready = true;
    this.emit();
  }
  subscribe(listener: () => void): void { this.listeners.push(listener); }
  unsubscribe(listener: () => void): void { this.listeners = this.listeners.filter((fn: () => void) => fn !== listener); }
  emit(): void { for (const listener of this.listeners) listener(); }
  async login(base: string, username: string, password: string): Promise<void> {
    if (!this.settings) throw new Error('云端配置尚未初始化');
    const address = base.trim().replace(new RegExp('/$'), '');
    if (!validCloudAddress(address)) throw new Error('云端地址应为 HTTPS 域名或局域网测试地址');
    const session = await CloudApi.request<CloudSession>(address, '', '/auth/login', JSON.stringify({ username: username.trim(), password: password }));
    this.revision++;
    this.base = address; this.username = username.trim(); this.token = session.token; this.expires = session.expires; this.user = session.user;
    this.cursorKey = `cursor:${address}:${session.user.id}`;
    this.cursor = await this.settings.get(this.cursorKey, 0) as number;
    await this.settings.put('base', this.base); await this.settings.put('username', this.username);
    await this.settings.put('token', this.token); await this.settings.put('expires', this.expires);
    await this.settings.put('cursorKey', this.cursorKey); await this.settings.flush();
    this.devices = []; this.alerts = []; this.inbox = []; this.changeCursor = 0; this.message = '登录成功，正在同步云端事件'; this.resume(); this.emit();
  }
  async logout(): Promise<void> {
    this.revision++;
    try { await CloudApi.request<EmptyResponse>(this.base, this.token, '/auth/logout', '{}'); } catch (_) {}
    await this.clearLogin();
  }
  resume(): void {
    this.background = false;
    if (this.token.length === 0 || this.expires <= Date.now()) return;
    this.poll();
    if (!this.watching) this.watch();
    if (this.timer === -1) this.timer = setInterval(() => { this.poll(); if (!this.watching) this.watch(); }, 1000);
  }
  setBackground(): void { this.background = true; }
  stop(): void { this.revision++; if (this.timer !== -1) clearInterval(this.timer); this.timer = -1; }
  private queuePopup(item: CloudNotification): void {
    if (!item.popup || this.background || Date.now() - item.time > 60000) return;
    this.popupQueue.push(item);
    this.showNextPopup();
  }
  private async showNextPopup(): Promise<void> {
    if (this.popupBusy || this.background || this.popupQueue.length === 0) return;
    this.popupBusy = true;
    const item = this.popupQueue.shift() as CloudNotification;
    try {
      const result = await promptAction.showDialog({ title: item.title, message: item.body,
        buttons: [{ text: '稍后', color: '#68788E' }, { text: '查看预警', color: '#B42C37' }] });
      if (result.index === 1 && this.authenticated()) {
        this.pendingEventId = item.eventId;
        this.emit();
        if (this.pendingEventId.length > 0) await router.pushUrl({ url: 'pages/Cloud' });
      }
    } catch (error) { this.message = (error as Error).message; this.emit(); }
    finally { this.popupBusy = false; if (this.popupQueue.length > 0) this.showNextPopup(); }
  }
  async enableNotifications(): Promise<void> {
    try {
      if (!this.context) return;
      await notificationManager.requestEnableNotification(this.context);
      this.notificationMessage = await notificationManager.isNotificationEnabled() ? '系统通知已启用' : '通知未授权，可在收件箱查看';
    } catch (error) { this.notificationMessage = `通知授权失败：${(error as Error).message}`; }
    this.emit();
  }
  private async watch(): Promise<void> {
    if (this.watching || this.token.length === 0) return;
    this.watching = true;
    const revision = this.revision;
    try {
      while (revision === this.revision && this.token.length > 0 && this.expires > Date.now()) {
        const change = await CloudApi.request<CloudChange>(this.base, this.token, `/changes?after=${this.changeCursor}`);
        if (revision !== this.revision) break;
        this.changeCursor = change.revision;
        await this.poll();
      }
    } catch (_) { /* The one-second foreground fallback reconnects the channel. */ }
    finally { this.watching = false; }
  }
  private eventNotificationId(eventId: string): number {
    let value = 0;
    for (let i = 0; i < eventId.length; i++) value = ((value * 31) + eventId.charCodeAt(i)) | 0;
    return value & 2147483647;
  }
  private async notify(item: CloudNotification): Promise<void> {
    this.queuePopup(item);
    if (item.system === false) {
      try { await notificationManager.cancel(this.eventNotificationId(item.eventId), 'building-cloud'); } catch (_) {}
      return;
    }
    if (Date.now() - item.time > 60000) return;
    if (!await notificationManager.isNotificationEnabled()) { this.notificationMessage = '通知未授权，新消息已保存在收件箱'; return; }
    if (!this.context) return;
    const agent = await wantAgent.getWantAgent({
      wants: [{ bundleName: this.context.abilityInfo.bundleName, abilityName: 'EntryAbility', parameters: { cloudEventId: item.eventId } }],
      operationType: wantAgent.OperationType.START_ABILITY, requestCode: item.id % 2147483647,
      wantAgentFlags: [wantAgent.WantAgentFlags.UPDATE_PRESENT_FLAG]
    });
    await notificationManager.publish({
      id: this.eventNotificationId(item.eventId), label: 'building-cloud', slotType: notification.SlotType.SERVICE_INFORMATION, wantAgent: agent,
      content: { contentType: notification.ContentType.NOTIFICATION_CONTENT_BASIC_TEXT,
        normal: { title: item.title, text: item.body, additionalText: '校园建筑健康监测 · 云端协同' } }
    });
    this.notificationMessage = '系统通知已启用';
  }
  async poll(): Promise<void> {
    if (this.activePoll) return this.activePoll;
    this.activePoll = this.pollOnce();
    try { await this.activePoll; } finally { this.activePoll = undefined; }
  }
  private async pollOnce(): Promise<void> {
    if (this.polling) return;
    if (!this.ready || this.token.length === 0) return;
    if (Date.now() >= this.expires) { await this.clearLogin(); this.message = '云端会话已过期，请重新登录'; this.emit(); return; }
    this.polling = true;
    const revision = this.revision;
    try {
      const currentUser = await CloudApi.request<CloudUser>(this.base, this.token, '/auth/me');
      const devices = await CloudApi.request<CloudDevice[]>(this.base, this.token, '/devices');
      const alerts = await CloudApi.request<CloudAlert[]>(this.base, this.token, `/alerts?limit=100&offset=${this.alertOffset}`);
      const result = await CloudApi.request<CloudInbox>(this.base, this.token, `/notifications?after=${this.cursor}`);
      const recent = await CloudApi.request<CloudInbox>(this.base, this.token, '/notifications?recent=1');
      if (revision !== this.revision) return;
      this.user = currentUser; this.devices = devices; this.alerts = alerts; this.inbox = recent.items;
      for (const item of result.items) {
        if (!this.inbox.some((n: CloudNotification) => n.id === item.id)) this.inbox.push(item);
        try { await this.notify(item); } catch (error) { this.notificationMessage = `系统通知失败，消息保留在收件箱：${(error as Error).message}`; }
        if (revision !== this.revision) return;
      }
      for (const item of recent.items) { if (item.system === false) await this.notify(item); }
      this.inbox = this.inbox.sort((a: CloudNotification, b: CloudNotification) => a.id - b.id).slice(-100);
      if (result.items.length > 0) {
        this.cursor = result.cursor;
        if (this.settings) { await this.settings.put(this.cursorKey, this.cursor); await this.settings.flush(); }
      }
      this.connected = true; this.message = '云端数据已同步';
    } catch (error) {
      if (revision === this.revision) {
        if (error instanceof CloudApiError && error.status === 401) await this.clearLogin();
        this.connected = false; this.message = `云端同步失败：${(error as Error).message}`;
      }
    }
    finally { this.polling = false; this.emit(); }
  }
  async detail(id: string): Promise<CloudDetail> { return CloudApi.request<CloudDetail>(this.base, this.token, `/alerts/${encodeURIComponent(id)}`); }
  async act(event: CloudAlert, status: number, note: string): Promise<void> {
    await CloudApi.request<CloudAlert>(this.base, this.token, `/alerts/${encodeURIComponent(event.id)}/actions`, JSON.stringify({ status: status, version: event.version, note: note, terminal: 'APP' }));
    await this.poll();
  }
  async endCrack(id: string, reason: string): Promise<CloudCommand> {
    return CloudApi.request<CloudCommand>(this.base, this.token, `/alerts/${encodeURIComponent(id)}/end-crack`, JSON.stringify({ reason: reason }));
  }
}
export const cloud: CloudService = new CloudService();
