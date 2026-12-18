import router from '@ohos.router';
import { monitor } from '../service/MonitorService';
import { cloud } from '../service/CloudService';
import { AlertRecord, DeviceRuntime, LEVEL_COLORS, LEVEL_NAMES, METRIC_NAMES, POINT_TYPES,
  STATUS_NAMES, UNITS, displayTime, frameLevel, metricValid, metricValue } from '../service/Models';

@Entry
@Component
struct Index {
  @State tab: number = 0;
  @State nodes: DeviceRuntime[] = [];
  @State events: AlertRecord[] = [];
  @State building: string = '全部建筑';
  @State floor: string = '全部楼层';
  @State pointType: string = '全部类型';
  @State keyword: string = '';
  @State level: number = -1;
  @State status: number = -1;
  @State days: number = 30;
  @State message: string = '';
  @State authorized: boolean = false;
  @State accountName: string = '';
  private refreshing: boolean = false;
  private listener: () => void = () => { this.refresh(); };
  private authListener: () => void = () => { this.updateAccess(); };

  aboutToAppear(): void { monitor.subscribe(this.listener); cloud.subscribe(this.authListener); this.updateAccess(); this.refresh(); }
  aboutToDisappear(): void { monitor.unsubscribe(this.listener); cloud.unsubscribe(this.authListener); }
  onPageShow(): void { this.updateAccess(); this.refresh(); }
  private updateAccess(): void {
    this.authorized = cloud.operator();
    this.accountName = this.authorized ? cloud.user.name : '';
    if (!this.authorized) { this.nodes = []; this.events = []; }
  }

  private async refresh(): Promise<void> {
    if (!cloud.operator()) { this.updateAccess(); return; }
    this.nodes = monitor.devices.slice(); this.message = monitor.error;
    if (!monitor.ready || this.refreshing) return;
    this.refreshing = true;
    try {
      this.events = await monitor.store.alerts(this.keyword, this.level, this.status,
        this.days === 0 ? 0 : Date.now() - this.days * 86400000);
    } catch (error) { this.message = (error as Error).message; }
    finally { this.refreshing = false; }
  }

  private buildings(): string[] {
    const values: string[] = ['全部建筑'];
    for (const node of this.nodes) if (!values.includes(node.config.building)) values.push(node.config.building);
    return values;
  }

  private floors(): string[] {
    const values: string[] = ['全部楼层'];
    for (const node of this.nodes) {
      if ((this.building === '全部建筑' || node.config.building === this.building) && !values.includes(node.config.floor)) values.push(node.config.floor);
    }
    return values;
  }

  private filteredNodes(): DeviceRuntime[] {
    return this.nodes.filter((n: DeviceRuntime) => (this.building === '全部建筑' || n.config.building === this.building) &&
      (this.floor === '全部楼层' || n.config.floor === this.floor));
  }

  private pointValue(node: DeviceRuntime, metric: number): string {
    if (!node.online || !metricValid(node.frame, metric)) return '暂无有效数据';
    if (metric === 3 && (node.frame.validMask & 24) !== 24) return '温湿度数据不完整';
    if (metric < 3 && !node.frame.calibrated) return '待基线标定';
    if (metric === 3) return `${node.frame.temperatureC.toFixed(1)} °C / ${node.frame.humidityPct.toFixed(1)} %RH`;
    if (metric === 0) return `${node.frame.crackWidthMm.toFixed(2)} mm`;
    return `${metricValue(node.frame, metric).toFixed(metric === 2 ? 3 : 2)} ${UNITS[metric]}`;
  }

  private pointStatus(node: DeviceRuntime, metric: number): string {
    if (!node.online) return '离线';
    if (!metricValid(node.frame, metric) || (metric === 3 && (node.frame.validMask & 24) !== 24)) return '传感器故障';
    if (metric < 3 && !node.frame.calibrated) return '待基线标定';
    return LEVEL_NAMES[metric === 3 ? Math.max(node.frame.levels[3], node.frame.levels[4]) : node.frame.levels[metric]];
  }

  @Builder
  navigation(label: string, path: string) {
    Button(label).fontSize(13).height(36).backgroundColor('#E6EEFA').fontColor('#2857A3')
      .onClick(() => { router.pushUrl({ url: path }); })
  }

  @Builder
  point(node: DeviceRuntime, metric: number) {
    if (this.pointType === '全部类型' || this.pointType === POINT_TYPES[metric]) {
      Column({ space: 6 }) {
        Row() {
          Text(POINT_TYPES[metric]).fontSize(15).fontWeight(FontWeight.Medium)
          Blank()
          Text(this.pointStatus(node, metric))
            .fontSize(12).fontColor(!node.online ? '#778196' : LEVEL_COLORS[metric === 3 ? Math.max(node.frame.levels[3], node.frame.levels[4]) : node.frame.levels[metric]])
        }.width('100%')
        Text(this.pointValue(node, metric)).fontSize(22).fontWeight(FontWeight.Bold).fontColor('#223451').width('100%')
        if (metric === 0 && node.online && node.frame.calibrated) {
          Text(`相对安装基线变化 ${node.frame.displacementMm.toFixed(3)} mm`).fontSize(12).fontColor('#68788E').width('100%')
        }
        if (metric === 1 && node.online && node.frame.calibrated) {
          Text(`俯仰 ${node.frame.tiltPitchDeg.toFixed(2)}° · 横滚 ${node.frame.tiltRollDeg.toFixed(2)}°`).fontSize(12).fontColor('#68788E').width('100%')
        }
        if (metric === 2 && node.online) {
          Text(`窗口峰值 ${node.frame.vibrationPeakG.toFixed(3)} g · 100Hz 采样`).fontSize(12).fontColor('#68788E').width('100%')
        }
        if (metric === 3 && node.online && node.frame.calibrated) {
          Text(`相对基线：ΔT ${node.frame.deltaTemperatureC.toFixed(1)}°C · ΔRH ${node.frame.deltaHumidityPct.toFixed(1)}%`).fontSize(12).fontColor('#68788E').width('100%')
          Text(`多维联合：${LEVEL_NAMES[node.frame.levels[5]]}`).fontSize(12).fontColor(LEVEL_COLORS[node.frame.levels[5]]).width('100%')
        }
        Text(`${node.config.id} / ${POINT_TYPES[metric]}`).fontSize(11).fontColor('#8290A4').width('100%')
      }.padding(14).width('100%').backgroundColor('#FFFFFF').borderRadius(12)
      .onClick(() => { router.pushUrl({ url: 'pages/History', params: { device: node.config.id, metric: Math.min(metric, 3) } }); })
    }
  }

  @Builder
  dashboard() {
    Column({ space: 12 }) {
      Text('建筑 / 楼层 / 测点类型').fontSize(13).fontColor('#64758E').width('100%')
      Flex({ wrap: FlexWrap.Wrap }) {
        ForEach(this.buildings(), (value: string) => {
          Button(value).fontSize(12).height(32).margin({ right: 6, bottom: 6 })
            .backgroundColor(this.building === value ? '#2857A3' : '#E6EEFA').fontColor(this.building === value ? '#FFFFFF' : '#2857A3')
            .onClick(() => { this.building = value; this.floor = '全部楼层'; })
        }, (value: string) => value)
      }.width('100%')
      Flex({ wrap: FlexWrap.Wrap }) {
        ForEach(this.floors(), (value: string) => {
          Button(value).fontSize(12).height(30).margin({ right: 6, bottom: 6 })
            .backgroundColor(this.floor === value ? '#2857A3' : '#E6EEFA').fontColor(this.floor === value ? '#FFFFFF' : '#2857A3')
            .onClick(() => { this.floor = value; })
        }, (value: string) => value)
      }.width('100%')
      Flex({ wrap: FlexWrap.Wrap }) {
        ForEach(['全部类型', '裂缝位移', '构件倾角', '楼板振动', '温湿度'], (value: string) => {
          Button(value).fontSize(12).height(30).margin({ right: 6, bottom: 6 })
            .backgroundColor(this.pointType === value ? '#2857A3' : '#E6EEFA').fontColor(this.pointType === value ? '#FFFFFF' : '#2857A3')
            .onClick(() => { this.pointType = value; })
        }, (value: string) => value)
      }.width('100%')
      if (this.filteredNodes().length === 0) { Text('筛选条件下没有已配置的测点').fontColor('#64758E').padding(24) }
      ForEach(this.filteredNodes(), (node: DeviceRuntime) => {
        Column({ space: 10 }) {
          Row() {
            Column({ space: 4 }) {
              Text(`${node.config.building} · ${node.config.floor}`).fontSize(19).fontWeight(FontWeight.Bold)
              Text(node.config.id).fontSize(12).fontColor('#64758E')
            }.alignItems(HorizontalAlign.Start).layoutWeight(1)
            Text(node.online ? LEVEL_NAMES[frameLevel(node.frame)] : '离线')
              .fontSize(16).fontWeight(FontWeight.Bold).fontColor(node.online ? LEVEL_COLORS[frameLevel(node.frame)] : '#778196')
          }.width('100%')
          Text(node.message).fontSize(12).fontColor('#64758E').width('100%')
          Text(`最近采样更新：${displayTime(node.lastAdvance)}`).fontSize(11).fontColor('#64758E').width('100%')
          Text(`电量：${!node.online ? '离线，暂无当前读数' : node.packet.batteryValid ? node.packet.batteryPercent.toString() + '% / ' + node.packet.batteryMv.toString() + ' mV' : '未接入回路或读数无效'} · 现场报警：${node.online ? node.packet.alarmOn ? '正在报警' : '未触发' : '未知'}`)
            .fontSize(12).fontColor('#64758E').width('100%')
          this.point(node, 0)
          this.point(node, 1)
          this.point(node, 2)
          this.point(node, 3)
        }.padding(14).backgroundColor('#EAF0F8').borderRadius(16).width('100%')
      }, (node: DeviceRuntime) => `${node.config.id}|${node.frame.seq}|${node.online}|${node.message}|${node.config.building}|${node.config.floor}|${node.packet.alarmOn}`)
    }.width('100%')
  }

  @Builder
  alertList() {
    Column({ space: 12 }) {
      TextInput({ text: this.keyword, placeholder: '搜索建筑、楼层、设备编号' }).maxLength(60)
        .onChange((value: string) => { this.keyword = value; this.refresh(); })
      Flex({ wrap: FlexWrap.Wrap }) {
        ForEach(['全部等级', '关注', '预警', '紧急'], (label: string, index: number) => {
          Button(label).fontSize(12).height(30).margin({ right: 6, bottom: 6 })
            .backgroundColor(this.level === (index === 0 ? -1 : index) ? '#D4E4FA' : '#E6EEFA').fontColor('#2857A3')
            .onClick(() => { this.level = index === 0 ? -1 : index; this.refresh(); })
        }, (label: string) => label)
      }.width('100%')
      Flex({ wrap: FlexWrap.Wrap }) {
        ForEach(['全部状态', '待确认', '已确认', '已处置', '误报归档'], (label: string, index: number) => {
          Button(label).fontSize(12).height(30).margin({ right: 6, bottom: 6 })
            .backgroundColor(this.status === index - 1 ? '#D4E4FA' : '#E6EEFA').fontColor('#2857A3')
            .onClick(() => { this.status = index - 1; this.refresh(); })
        }, (label: string) => label)
      }.width('100%')
      Row({ space: 8 }) {
        Button('近7天').fontSize(12).height(30).onClick(() => { this.days = 7; this.refresh(); })
        Button('近30天').fontSize(12).height(30).onClick(() => { this.days = 30; this.refresh(); })
        Button('全部历史').fontSize(12).height(30).onClick(() => { this.days = 0; this.refresh(); })
      }.width('100%')
      Text(`显示 ${this.events.length} 条，最多显示最近500条；统计页使用完整台账`).fontSize(11).fontColor('#64758E').width('100%')
      if (this.events.length === 0) { Text('当前条件下暂无预警记录').padding(30).fontColor('#64758E') }
      ForEach(this.events, (event: AlertRecord) => {
        Column({ space: 8 }) {
          Row() {
            Text(`${LEVEL_NAMES[event.level]} · ${METRIC_NAMES[event.metric]}`).fontWeight(FontWeight.Bold).fontColor(LEVEL_COLORS[event.level])
            Blank()
            Text(STATUS_NAMES[event.status]).fontSize(12).fontColor('#2857A3')
          }.width('100%')
          Text(`${event.building} / ${event.floor} / ${event.device}`).fontSize(13).width('100%')
          Text(`${displayTime(event.time)} · ${event.recovered ? '指标已恢复' : '请结合实时数据复核'}`).fontSize(11).fontColor('#64758E').width('100%')
        }.width('100%').padding(16).backgroundColor('#FFFFFF').borderRadius(12)
          .onClick(() => { router.pushUrl({ url: 'pages/AlertDetail', params: { id: event.id } }); })
      }, (event: AlertRecord) => `${event.id}|${event.status}|${event.recovered}`)
    }.width('100%')
  }

  build() {
    if (!this.authorized) {
      Column({ space: 16 }) {
        Text('请先登录统一监测后台').fontSize(21).fontWeight(FontWeight.Bold)
        Text('本地监测仅对管理员、物业值班和后勤主管开放。').fontSize(14).fontColor('#64758E')
        Button('前往登录').onClick(() => { router.replaceUrl({ url: 'pages/Cloud' }); })
      }.padding(24).width('100%').height('100%').justifyContent(FlexAlign.Center).backgroundColor('#F3F6FB')
    } else {
    Column({ space: 12 }) {
      Column({ space: 6 }) {
        Text('校园建筑健康监测').fontSize(24).fontWeight(FontWeight.Bold).fontColor('#203552').width('100%')
        Text(`${this.accountName} · FS-Hi3861 本地监测与维修台账`).fontSize(12).fontColor('#64758E').width('100%')
        Row({ space: 8 }) {
          this.navigation('设备与标定', 'pages/Device')
          this.navigation('云端协同', 'pages/Cloud')
          this.navigation('历史曲线', 'pages/History')
          this.navigation('统计分析', 'pages/Statistics')
        }.width('100%')
      }.padding({ left: 16, right: 16, top: 18 })
      if (this.message.length > 0) { Text(this.message).fontColor('#C23141').fontSize(12).padding(10) }
      Row({ space: 10 }) {
        Button('实时监测').layoutWeight(1).backgroundColor(this.tab === 0 ? '#2857A3' : '#91A6C5')
          .onClick(() => { this.tab = 0; })
        Button('预警与维修台账').layoutWeight(1).backgroundColor(this.tab === 1 ? '#2857A3' : '#91A6C5')
          .onClick(() => { this.tab = 1; this.refresh(); })
      }.padding({ left: 16, right: 16 }).width('100%')
      Scroll() {
        Column() {
          if (this.tab === 0) { this.dashboard() } else { this.alertList() }
        }.padding({ left: 16, right: 16, bottom: 24 }).width('100%')
      }.layoutWeight(1).width('100%')
    }.width('100%').height('100%').backgroundColor('#F3F6FB')
    }
  }
}
