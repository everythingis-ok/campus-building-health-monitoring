import router from '@ohos.router';
import { cloud } from '../service/CloudService';
import { CloudDevice, CloudAlert, CloudDetail, CloudNotification, CloudAction, CloudCommand } from '../service/CloudModels';
import { LEVEL_NAMES, LEVEL_COLORS, METRIC_NAMES, STATUS_NAMES, SensorFrame, displayTime } from '../service/Models';

@Entry
@Component
struct Cloud {
  @State base: string = '';
  @State username: string = '';
  @State password: string = '';
  @State account: string = '';
  @State role: string = '';
  @State message: string = '';
  @State notification: string = '';
  @State connected: boolean = false;
  @State ready: boolean = false;
  @State busy: boolean = false;
  @State tab: number = 0;
  @State devices: CloudDevice[] = [];
  @State alerts: CloudAlert[] = [];
  @State inbox: CloudNotification[] = [];
  @State selected: string = '';
  @State detail: CloudDetail = new CloudDetail();
  @State note: string = '';
  @State buildingFilter: string = '';
  @State floorFilter: string = '';
  @State pointFilter: number = -1;
  @State levelFilter: number = 0;
  @State alertPage: number = 1;
  @State statusFilter: number = -1;
  @State eventSearch: string = '';
  private listener: () => void = () => { this.update(); };
  private loadingDetail: boolean = false;
  private lastRole: string = '';
  private settingsLoaded: boolean = false;

  aboutToAppear(): void { cloud.subscribe(this.listener); this.base = cloud.base; this.username = cloud.username; this.update(); cloud.resume(); }
  aboutToDisappear(): void { cloud.unsubscribe(this.listener); }
  private update(): void {
    this.ready = cloud.ready;
    if (cloud.ready && !this.settingsLoaded) {
      this.base = cloud.base; this.username = cloud.username; this.settingsLoaded = true;
    }
    this.alertPage = Math.floor(cloud.alertOffset / 100) + 1;
    this.account = cloud.user.name; this.role = cloud.user.role; this.connected = cloud.connected;
    if (this.role !== this.lastRole) {
      this.lastRole = this.role;
      this.tab = this.role === 'leader' ? 2 : (this.role === 'security' || this.role === 'logistics' ? 1 : 0);
      this.selected = '';
    }
    this.devices = cloud.devices.slice(); this.alerts = cloud.alerts.slice(); this.inbox = cloud.inbox.slice().reverse();
    this.message = cloud.message; this.notification = cloud.notificationMessage;
    if (this.account.length > 0 && cloud.pendingEventId.length > 0) {
      const id = cloud.pendingEventId; cloud.pendingEventId = ''; this.loadDetail(id); return;
    }
    if (this.selected.length > 0) this.loadDetail(this.selected);
  }
  private async login(): Promise<void> {
    this.busy = true;
    try { await cloud.login(this.base, this.username, this.password); this.password = ''; }
    catch (error) { this.message = (error as Error).message; }
    finally { this.busy = false; }
  }
  private async loadDetail(id: string): Promise<void> {
    if (id.indexOf('digest:') === 0) { this.message = '日汇总内容已显示在通知收件箱'; return; }
    if (this.loadingDetail) return;
    this.loadingDetail = true;
    try { this.detail = await cloud.detail(id); this.selected = id; }
    catch (error) { this.message = (error as Error).message; }
    finally { this.loadingDetail = false; }
  }
  private async act(status: number): Promise<void> {
    this.busy = true;
    try { await cloud.act(this.detail.event, status, this.note); this.note = ''; await this.loadDetail(this.selected); }
    catch (error) { this.message = (error as Error).message; }
    finally { this.busy = false; }
  }
  private endCrack(): void {
    if (this.note.trim().length === 0) { this.message = '请填写结束原因'; return; }
    AlertDialog.show({ title: '结束本次裂缝报警',
      message: '结束当前裂缝事件的声光提示。测量与风险等级保留；其他指标仍可报警。风险升级或恢复后复发会重新报警。',
      primaryButton: { value: '取消', action: () => {} },
      secondaryButton: { value: '确认下发', action: () => { this.sendEnd(); } }
    });
  }
  private async sendEnd(): Promise<void> {
    this.busy = true;
    try { await cloud.endCrack(this.selected, this.note); this.message = '命令已提交，等待设备确认，请查看下方命令状态'; await this.loadDetail(this.selected); }
    catch (error) { this.message = (error as Error).message; }
    finally { this.busy = false; }
  }
  private summary(node: CloudDevice): string {
    const packet = node.packet;
    if (!node.online || packet === null || packet.samples.length === 0) return '暂无在线采样';
    const f = packet.samples[packet.samples.length - 1];
    const crack = (f.validMask & 1) !== 0 && f.calibrated ? `${f.crackWidthMm.toFixed(3)} mm（变化 ${f.displacementMm.toFixed(3)} mm）` : '无有效基线数据';
    const tilt = (f.validMask & 2) !== 0 && f.calibrated ? `俯仰 ${f.tiltPitchDeg.toFixed(2)}° / 横滚 ${f.tiltRollDeg.toFixed(2)}°` : '无有效基线数据';
    const vibration = (f.validMask & 4) !== 0 && f.calibrated ? `RMS ${f.vibrationRmsG.toFixed(3)} g / 峰值 ${f.vibrationPeakG.toFixed(3)} g` : '无有效基线数据';
    const battery = packet.batteryValid ? `${packet.batteryPercent}%（${packet.batteryMv} mV）` : '未接入或无效';
    return `裂缝宽度 ${crack}\n倾角 ${tilt}\n振动 ${vibration}\n温度 ${(f.validMask & 8) !== 0 ? f.temperatureC.toFixed(1) + ' °C' : '无效'} / 湿度 ${(f.validMask & 16) !== 0 ? f.humidityPct.toFixed(1) + '%' : '无效'}\n电量 ${battery}\n采样序号 ${f.seq} · 更新于 ${displayTime(node.lastAdvance)}\n有效位 ${f.validMask}/31 · ${f.calibrated ? '已标定' : '待基线标定'}`;
  }
  private filteredDevices(): CloudDevice[] {
    return this.devices.filter((d: CloudDevice) => (this.buildingFilter.length === 0 || d.building.indexOf(this.buildingFilter) >= 0) && (this.floorFilter.length === 0 || d.floor.indexOf(this.floorFilter) >= 0) && (this.pointFilter < 0 || d.pointTypes.indexOf(this.pointFilter) >= 0));
  }
  private filteredAlerts(): CloudAlert[] {
    return this.alerts.filter((a: CloudAlert) => (this.levelFilter === 0 || a.level === this.levelFilter) && (this.statusFilter < 0 || a.status === this.statusFilter) && (this.eventSearch.length === 0 || `${a.building} ${a.floor} ${a.device} ${displayTime(a.time)}`.indexOf(this.eventSearch) >= 0));
  }
  private snapshotText(): string {
    if (this.detail.event.snapshot.length === 0) return '';
    const f = JSON.parse(this.detail.event.snapshot) as SensorFrame;
    const crack = (f.validMask & 1) !== 0 && f.calibrated ? `${f.crackWidthMm.toFixed(3)} mm / ${f.displacementMm.toFixed(3)} mm` : '无有效基线数据';
    const tilt = (f.validMask & 2) !== 0 && f.calibrated ? `${f.tiltPitchDeg.toFixed(2)}° / ${f.tiltRollDeg.toFixed(2)}°` : '无有效基线数据';
    const vibration = (f.validMask & 4) !== 0 && f.calibrated ? `${f.vibrationRmsG.toFixed(3)} / ${f.vibrationPeakG.toFixed(3)} g` : '无有效基线数据';
    const environment = `${(f.validMask & 8) !== 0 ? f.temperatureC.toFixed(1) + ' °C' : '无效'} / ${(f.validMask & 16) !== 0 ? f.humidityPct.toFixed(1) + ' %RH' : '无效'}`;
    const delta = (f.validMask & 24) === 24 && f.calibrated ? `${f.deltaTemperatureC.toFixed(1)} °C / ${f.deltaHumidityPct.toFixed(1)} %RH` : '无有效基线数据';
    return `触发时的完整数据快照\n裂缝宽度 / 位移偏差：${crack}\n俯仰 / 横滚偏差：${tilt}\n振动 RMS / 峰值：${vibration}\n温度 / 湿度：${environment}\nΔT / ΔRH：${delta}\n裂缝电压：${(f.validMask & 1) !== 0 ? f.crackVoltage.toFixed(4) + ' V' : '无效'}\n采样序号：${f.seq} · 运行时间：${(f.uptimeMs / 1000).toFixed(1)} 秒\n基线版本：${f.calibrationId} · ${f.calibrated ? '已标定' : '待标定'} · 有效位 ${f.validMask}/31`;
  }
  private commandStatus(command: CloudCommand): string {
    if (command.status === 'pending') return '正在下发，等待设备确认';
    if (command.status === 'succeeded') return '设备已确认执行';
    if (command.status === 'expired') return '命令已过期，未确认执行';
    return '执行失败';
  }
  private roleLabel(): string {
    if (this.role === 'admin') return '管理员 · 全校监测';
    if (this.role === 'property') return '物业值班 · 负责楼栋';
    if (this.role === 'logistics') return '后勤主管 · 协同处置';
    if (this.role === 'security') return '保卫处 · 只读巡查';
    return '校领导 · 每日汇总';
  }
  private canCloseEvent(): boolean {
    return this.role === 'admin' || this.role === 'logistics' || this.detail.event.assigneeId === cloud.user.id;
  }
  build() {
    Column() {
      Row({ space: 12 }) {
        Text(this.account.length === 0 ? '校园建筑健康监测 · 登录' : '云端监测与协同').fontSize(21).fontWeight(FontWeight.Bold)
      }.padding(16).width('100%')
      Scroll() {
        Column({ space: 14 }) {
          if (this.account.length === 0) {
            Column({ space: 12 }) {
              Text('登录统一监测后台').fontSize(18).fontWeight(FontWeight.Bold).width('100%')
              TextInput({ text: this.base, placeholder: 'https://154.8.173.152' }).maxLength(160).onChange((v: string) => { this.base = v; })
              TextInput({ text: this.username, placeholder: '管理员分配的账号' }).maxLength(40).onChange((v: string) => { this.username = v; })
              TextInput({ text: this.password, placeholder: '密码' }).type(InputType.Password).maxLength(128).onChange((v: string) => { this.password = v; })
              Button('登录云端').width('100%').enabled(!this.busy && this.ready).onClick(() => { this.login(); })
            }.padding(16).backgroundColor('#FFFFFF').borderRadius(14).width('100%')
          } else {
            Column({ space: 10 }) {
              Text(`${this.account} · ${this.connected ? '云端已连接' : '同步中断'}`).fontSize(17).fontWeight(FontWeight.Bold).width('100%')
              Text(this.roleLabel()).fontSize(12).fontColor('#2857A3').width('100%')
              Text(this.notification).fontSize(12).fontColor('#68788E').width('100%')
              Row({ space: 10 }) {
                Button('开启系统通知').fontSize(12).onClick(() => { cloud.enableNotifications(); })
                Button('立即同步').fontSize(12).onClick(() => { cloud.poll(); })
                Button('退出').fontSize(12).onClick(() => { this.selected = ''; cloud.logout(); })
              }
              Text('前台实时同步；后台通知依赖系统是否允许进程继续运行。系统终止 APP 后，请重新打开补取云端消息。').fontSize(11).fontColor('#68788E').width('100%')
              if (this.role === 'admin' || this.role === 'property' || this.role === 'logistics') {
                Button('本地监测').fontSize(12).onClick(() => { router.pushUrl({ url: 'pages/Index' }); })
              }
            }.padding(16).backgroundColor('#FFFFFF').borderRadius(14).width('100%')
            Row({ space: 10 }) {
              if (this.role === 'admin' || this.role === 'property' || this.role === 'logistics') {
                Button('监测节点').fontSize(12).onClick(() => { this.tab = 0; this.selected = ''; })
              }
              if (this.role !== 'leader') {
                Button(this.role === 'security' ? '预警巡查' : '统一预警').fontSize(12).onClick(() => { this.tab = 1; this.selected = ''; })
              }
              Button(this.role === 'leader' ? '每日汇总' : '通知收件箱').fontSize(12).onClick(() => { this.tab = 2; this.selected = ''; })
            }.width('100%')
            if (this.selected.length > 0) {
              Column({ space: 10 }) {
                Text(`${LEVEL_NAMES[this.detail.event.level]} · ${METRIC_NAMES[this.detail.event.metric]}`).fontSize(20).fontWeight(FontWeight.Bold).fontColor(LEVEL_COLORS[this.detail.event.level]).width('100%')
                Text(`${this.detail.event.building} / ${this.detail.event.floor} · ${this.detail.event.device}`).fontSize(13).width('100%')
                Text(`${STATUS_NAMES[this.detail.event.status]} · ${this.detail.event.recovered ? '指标已恢复' : '未观察到恢复'}`).fontSize(13).width('100%')
                Text(this.detail.event.assignee.length > 0 ? `已被 ${this.detail.event.assignee} 认领 · ${displayTime(this.detail.event.claimedAt)} · ${this.detail.event.terminal}` : '尚未认领').fontSize(14).fontColor('#2857A3').width('100%')
                Text(`确认截止：${displayTime(this.detail.event.dueAt)}`).fontSize(12).width('100%')
                Text(this.snapshotText()).fontSize(12).width('100%')
                if (this.detail.event.ended) { Text('本次裂缝提示已人工结束，风险测量与历史记录保留。').fontSize(12).fontColor('#A06428').width('100%') }
                if (this.role === 'admin' || this.role === 'property' || this.role === 'logistics') {
                  TextArea({ text: this.note, placeholder: '处置说明 / 结束本次报警的原因' }).height(100).maxLength(500).onChange((v: string) => { this.note = v; })
                  if (this.detail.event.status === 0) {
                    Button('确认并接单').width('100%').enabled(!this.busy).onClick(() => { this.act(1); })
                  } else if (this.detail.event.status === 1) {
                    Button(`已被 ${this.detail.event.assignee} 认领`).width('100%').enabled(false)
                    if (this.canCloseEvent()) {
                      Button('完成处置').width('100%').enabled(!this.busy).onClick(() => { this.act(2); })
                      Button('误报归档').width('100%').enabled(!this.busy).onClick(() => { this.act(3); })
                    }
                  }
                  if (this.detail.event.metric === 0 && !this.detail.event.recovered && !this.detail.event.ended) {
                    Button('结束本次裂缝报警').width('100%').backgroundColor('#B16A31').enabled(!this.busy).onClick(() => { this.endCrack(); })
                  }
                }
                ForEach(this.detail.commands, (command: CloudCommand) => {
                  Text(`${this.commandStatus(command)}：${command.result || command.reason}`).fontSize(12).fontColor('#2857A3').width('100%')
                }, (command: CloudCommand) => `${command.id}|${command.status}`)
                ForEach(this.detail.actions, (action: CloudAction) => {
                  Column({ space: 5 }) {
                    Text(`${action.kind} · ${action.actor}`).fontSize(14).width('100%')
                    Text(action.note).fontSize(12).width('100%')
                    Text(displayTime(action.time)).fontSize(11).fontColor('#68788E').width('100%')
                  }.padding(10).backgroundColor('#F3F6FB').borderRadius(8).width('100%')
                }, (action: CloudAction) => action.id.toString())
              }.padding(16).backgroundColor('#FFFFFF').borderRadius(14).width('100%')
            } else if (this.tab === 0) {
              if (this.devices.length === 0) { Text('负责区域暂无已登记节点，请联系管理员。').fontSize(13) }
              TextInput({ text: this.buildingFilter, placeholder: '按建筑筛选，如 3号教学楼' }).onChange((v: string) => { this.buildingFilter = v; })
              TextInput({ text: this.floorFilter, placeholder: '按楼层筛选' }).onChange((v: string) => { this.floorFilter = v; })
              Select([{ value: '全部测点类型' }, { value: '裂缝' }, { value: '倾角' }, { value: '振动' }, { value: '温湿度' }]).selected(this.pointFilter + 1).onSelect((index: number) => { this.pointFilter = index - 1; })
              ForEach(this.filteredDevices(), (node: CloudDevice) => {
                Column({ space: 8 }) {
                  Text(`${node.building} / ${node.floor}`).fontSize(18).fontWeight(FontWeight.Bold).width('100%')
                  Text(`${node.id} · ${node.online ? '在线' : '离线'}`).fontSize(13).width('100%')
                  Text(this.summary(node)).fontSize(13).width('100%')
                  Text(`最近采样推进 ${displayTime(node.lastAdvance)}`).fontSize(11).fontColor('#68788E').width('100%')
                }.padding(16).backgroundColor('#FFFFFF').borderRadius(14).width('100%')
              }, (node: CloudDevice) => `${node.id}|${node.lastAdvance}|${node.online}`)
            } else if (this.tab === 1) {
              Row({ space: 10 }) {
                Button('上一页').enabled(this.alertPage > 1).onClick(() => { cloud.alertOffset = Math.max(0, cloud.alertOffset - 100); cloud.poll(); })
                Text(`第 ${this.alertPage} 页 · 每页100条`).fontSize(12)
                Button('下一页').enabled(this.alerts.length === 100).onClick(() => { cloud.alertOffset += 100; cloud.poll(); })
              }
              if (this.alerts.length === 0) { Text('暂无云端告警事件').fontSize(13) }
              TextInput({ text: this.eventSearch, placeholder: '按建筑、设备或日期查询历史告警' }).onChange((v: string) => { this.eventSearch = v; })
              Select([{ value: '全部等级' }, { value: '关注' }, { value: '预警' }, { value: '紧急' }]).selected(this.levelFilter).onSelect((index: number) => { this.levelFilter = index; })
              Select([{ value: '全部处置状态' }, { value: '待确认' }, { value: '已接单' }, { value: '已处置' }, { value: '误报归档' }]).selected(this.statusFilter + 1).onSelect((index: number) => { this.statusFilter = index - 1; })
              ForEach(this.filteredAlerts(), (event: CloudAlert) => {
                Column({ space: 7 }) {
                  Text(`${LEVEL_NAMES[event.level]} · ${METRIC_NAMES[event.metric]}`).fontSize(17).fontWeight(FontWeight.Bold).fontColor(LEVEL_COLORS[event.level]).width('100%')
                  Text(`${event.building} / ${event.floor} · ${event.device}`).fontSize(12).width('100%')
                  Text(`${STATUS_NAMES[event.status]} · ${displayTime(event.time)}`).fontSize(12).fontColor('#68788E').width('100%')
                  Text(event.assignee.length > 0 ? `已被 ${event.assignee} 认领` : '尚未认领').fontSize(12).width('100%')
                  Button(this.role === 'security' ? '查看详情' : '查看与处理').fontSize(12).onClick(() => { this.note = ''; this.loadDetail(event.id); })
                }.padding(16).backgroundColor('#FFFFFF').borderRadius(14).width('100%')
              }, (event: CloudAlert) => `${event.id}|${event.status}|${event.ended}|${event.version}`)
            } else {
              if (this.inbox.length === 0) { Text('本机暂无新通知，告警与处理记录可在统一预警中查看。').fontSize(13) }
              ForEach(this.inbox, (item: CloudNotification) => {
                Column({ space: 7 }) {
                  Text(item.title).fontSize(16).fontWeight(FontWeight.Bold).width('100%')
                  Text(item.body).fontSize(12).width('100%')
                  Text(displayTime(item.time)).fontSize(11).fontColor('#68788E').width('100%')
                  if (item.kind !== 'digest') {
                    Button('查看事件').fontSize(12).onClick(() => { this.note = ''; this.loadDetail(item.eventId); })
                  }
                }.padding(16).backgroundColor('#FFFFFF').borderRadius(14).width('100%')
              }, (item: CloudNotification) => item.id.toString())
            }
          }
          Text(this.message).fontSize(12).fontColor('#2857A3').width('100%')
        }.padding(16).width('100%')
      }.layoutWeight(1).width('100%')
    }.width('100%').height('100%').backgroundColor('#F3F6FB')
  }
}
