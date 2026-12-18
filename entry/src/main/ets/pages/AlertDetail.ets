import router from '@ohos.router';
import { monitor } from '../service/MonitorService';
import { ActionRecord, AlertRecord, LEVEL_COLORS, LEVEL_NAMES, METRIC_NAMES, SensorFrame,
  STATUS_NAMES, UNITS, displayTime, metricValue } from '../service/Models';

interface DetailParams { id: string; }

@Component
struct DetailInfo {
  @Prop label: string = '';
  @Prop value: string = '';

  build() {
    Row() {
      Text(this.label).fontSize(12).fontColor('#68788E').width('36%')
      Text(this.value).fontSize(13).fontColor('#223451').layoutWeight(1)
    }.width('100%').padding({ top: 6, bottom: 6 })
  }
}

@Entry
@Component
struct AlertDetail {
  @State event: AlertRecord = new AlertRecord();
  @State frame: SensorFrame = new SensorFrame();
  @State actions: ActionRecord[] = [];
  @State actor: string = '';
  @State inspection: string = '';
  @State measures: string = '';
  @State message: string = '';
  @State busy: boolean = false;
  @State loaded: boolean = false;
  @State loading: boolean = true;

  aboutToAppear(): void { this.load(); }
  private async load(): Promise<void> {
    try {
      const params = router.getParams() as DetailParams;
      if (!params || typeof params.id !== 'string' || params.id.length === 0) throw new Error('缺少预警编号，请返回预警列表重新选择');
      const event = await monitor.store.alert(params.id);
      const frame = JSON.parse(event.snapshot) as SensorFrame;
      const actions = await monitor.store.actions(event.id);
      this.event = event; this.frame = frame; this.actions = actions;
      this.loaded = true;
    } catch (error) { this.message = (error as Error).message; }
    finally { this.loading = false; }
  }

  private async act(status: number): Promise<void> {
    this.busy = true;
    try {
      await monitor.write(async () => { await monitor.store.act(this.event.id, status, this.actor, this.inspection, this.measures); });
      this.message = '已保存处置记录'; await this.load(); monitor.emit();
    } catch (error) { this.message = (error as Error).message; }
    finally { this.busy = false; }
  }
  private endCrack(): void {
    AlertDialog.show({ title: '结束本次裂缝报警',
      message: '仅结束这一裂缝事件的声光提示。测量、风险等级与历史记录保留，其他指标仍可报警。',
      primaryButton: { value: '取消', action: () => {} },
      secondaryButton: { value: '确认结束', action: () => { this.sendEnd(); } }
    });
  }
  private async sendEnd(): Promise<void> {
    this.busy = true;
    try {
      await monitor.endCrack(this.event.device, this.event.boot, this.frame.calibrationId, this.frame.eventSeq[0]);
      this.message = '请求已接受，请在设备与标定页面查看设备确认状态。';
    } catch (error) { this.message = (error as Error).message; }
    finally { this.busy = false; }
  }


  build() {
    Column() {
      Row({ space: 16 }) {
        Button('返回').fontSize(13).onClick(() => { router.back(); })
        Text('预警详情与维修台账').fontSize(21).fontWeight(FontWeight.Bold)
      }.padding(16).width('100%')
      if (!this.loaded) {
        Column({ space: 16 }) {
          Text(this.loading ? '正在读取预警详情…' : this.message).fontSize(16).fontColor('#68788E')
          if (!this.loading) {
            Button('重新读取').onClick(() => { this.loading = true; this.load(); })
          }
        }.padding(24).layoutWeight(1).width('100%')
      } else {
      Scroll() {
        Column({ space: 14 }) {
          Column({ space: 6 }) {
            Text(`${LEVEL_NAMES[this.event.level]} · ${METRIC_NAMES[this.event.metric]}`).fontSize(22).fontWeight(FontWeight.Bold)
              .fontColor(LEVEL_COLORS[this.event.level]).width('100%')
            DetailInfo({ label: '位置', value: `${this.event.building} / ${this.event.floor}` })
            DetailInfo({ label: '设备', value: this.event.device })
            DetailInfo({ label: '首次记录时间', value: displayTime(this.event.time) })
            DetailInfo({ label: '处理状态', value: STATUS_NAMES[this.event.status] })
            DetailInfo({ label: '指标恢复', value: this.event.recovered ? '已观察到恢复' : '请查阅当前实时测值' })
            if (this.event.metric === 0 && !this.event.recovered) {
              Button('结束本次裂缝报警').width('100%').backgroundColor('#B16A31').enabled(!this.busy)
                .onClick(() => { this.endCrack(); })
            }
            DetailInfo({ label: '事件编号', value: this.event.id })
            DetailInfo({ label: '采样序号 / 设备运行时间', value: `${this.frame.seq} / ${(this.frame.uptimeMs / 1000).toFixed(1)} 秒` })
            DetailInfo({ label: '基线版本', value: `${this.event.boot} / ${this.frame.calibrationId}` })
            if (this.event.metric < 5) {
              DetailInfo({ label: '触发指标', value: `${metricValue(this.frame, this.event.metric).toFixed(3)} ${UNITS[this.event.metric]}` })
            }
            Text(this.event.metric === 6 ? '检查供电、I²C 接线、传感器地址及安装基线。设备故障需要先复核数据质量。' :
              this.event.metric === 5 ? '结构与环境变化同时发生，请结合裂缝变化和温湿度记录复核。该规则提示关联变化，不能直接证明因果。' :
              '复核传感器安装与现场构件状态，必要时联系专业人员。现场排查与处置措施需写入下方台账。')
              .fontSize(13).fontColor('#68788E').width('100%')
          }.padding(16).backgroundColor('#FFFFFF').borderRadius(14).width('100%')
          Column() {
            Text('触发时的完整数据快照').fontSize(17).fontWeight(FontWeight.Bold).width('100%')
            DetailInfo({ label: '裂缝传感器电压', value: (this.frame.validMask & 1) !== 0 ? `${this.frame.crackVoltage.toFixed(4)} V` : '本窗无有效数据' })
            DetailInfo({ label: '位移偏差', value: (this.frame.validMask & 1) !== 0 && this.frame.calibrated ? `${this.frame.displacementMm.toFixed(3)} mm` : '本窗无有效基线数据' })
            DetailInfo({ label: '估算裂缝宽度', value: (this.frame.validMask & 1) !== 0 && this.frame.calibrated ? `${this.frame.crackWidthMm.toFixed(3)} mm` : '本窗无有效基线数据' })
            DetailInfo({ label: '俯仰 / 横滚偏差', value: (this.frame.validMask & 2) !== 0 && this.frame.calibrated ? `${this.frame.tiltPitchDeg.toFixed(2)}° / ${this.frame.tiltRollDeg.toFixed(2)}°` : '本窗无有效基线数据' })
            DetailInfo({ label: '振动 RMS / 峰值', value: (this.frame.validMask & 4) !== 0 ? `${this.frame.vibrationRmsG.toFixed(3)} / ${this.frame.vibrationPeakG.toFixed(3)} g` : '本窗无有效数据' })
            DetailInfo({ label: '温度', value: (this.frame.validMask & 8) !== 0 ? `${this.frame.temperatureC.toFixed(1)}°C` : '本窗无有效数据' })
            DetailInfo({ label: '湿度', value: (this.frame.validMask & 16) !== 0 ? `${this.frame.humidityPct.toFixed(1)}%RH` : '本窗无有效数据' })
            DetailInfo({ label: 'ΔT / ΔRH', value: (this.frame.validMask & 24) === 24 && this.frame.calibrated ? `${this.frame.deltaTemperatureC.toFixed(1)}°C / ${this.frame.deltaHumidityPct.toFixed(1)}%RH` : '本窗无有效基线数据' })
            DetailInfo({ label: '传感器有效位图', value: `${this.frame.validMask}/31` })
          }.padding(16).backgroundColor('#FFFFFF').borderRadius(14).width('100%')
          if (this.event.id.length > 0 && this.event.status < 2) {
            Column({ space: 10 }) {
              Text('现场处置').fontSize(18).fontWeight(FontWeight.Bold).width('100%')
              TextInput({ text: this.actor, placeholder: '处理人 / 值班人员' }).maxLength(40).onChange((v: string) => { this.actor = v; })
              TextArea({ text: this.inspection, placeholder: '现场排查结果，例如：已到场，支架牢固，墙体存在裂缝扩展。' }).height(110).maxLength(1000)
                .onChange((v: string) => { this.inspection = v; })
              TextArea({ text: this.measures, placeholder: '处置措施 / 误报原因，例如：已联系施工队修补，安排复测。' }).height(110).maxLength(1000)
                .onChange((v: string) => { this.measures = v; })
              if (this.event.status === 0) {
                Button('确认并接单').width('100%').enabled(!this.busy).onClick(() => { this.act(1); })
              } else {
                Button('完成处置并归档').width('100%').enabled(!this.busy).onClick(() => { this.act(2); })
                Button('记录误报原因并归档').width('100%').backgroundColor('#68788E').enabled(!this.busy).onClick(() => { this.act(3); })
              }
            }.padding(16).backgroundColor('#FFFFFF').borderRadius(14).width('100%')
          }
          Text(this.message).fontColor('#2857A3').fontSize(13).width('100%')
          Column({ space: 12 }) {
            Text('不可覆盖的处置记录').fontSize(18).fontWeight(FontWeight.Bold).width('100%')
            if (this.actions.length === 0) { Text('尚未处理').fontSize(13).fontColor('#68788E') }
            ForEach(this.actions, (action: ActionRecord) => {
              Column({ space: 5 }) {
                Text(`${STATUS_NAMES[action.status]} · ${action.actor}`).fontSize(15).fontWeight(FontWeight.Bold).width('100%')
                Text(displayTime(action.time)).fontSize(11).fontColor('#68788E').width('100%')
                Text(`排查：${action.inspection}`).fontSize(13).width('100%')
                Text(`措施：${action.measures.length > 0 ? action.measures : '已接单，待进一步处置'}`).fontSize(13).width('100%')
              }.padding(12).backgroundColor('#F3F6FB').borderRadius(10).width('100%')
            }, (action: ActionRecord) => action.id.toString())
          }.padding(16).backgroundColor('#FFFFFF').borderRadius(14).width('100%')
        }.padding({ left: 16, right: 16, bottom: 24 }).width('100%')
      }.layoutWeight(1).width('100%')
      }
    }.width('100%').height('100%').backgroundColor('#F3F6FB')
  }
}
