import router from '@ohos.router';
import { monitor } from '../service/MonitorService';
import { DeviceConfig, DeviceRuntime, displayTime } from '../service/Models';

@Entry
@Component
struct Device {
  @State nodes: DeviceRuntime[] = [];
  @State deviceId: string = 'BM-001';
  @State building: string = '3号教学楼';
  @State floor: string = '2层';
  @State url: string = 'http://192.168.3.100:8080';
  @State token: string = 'CHANGE_ME_BOARD_CONTROL_TOKEN';
  @State message: string = '';
  @State busy: boolean = false;
  private listener: () => void = () => { this.nodes = monitor.devices.slice(); };

  aboutToAppear(): void {
    monitor.subscribe(this.listener); this.listener();
    if (monitor.devices.length > 0) this.edit(monitor.devices[0]);
  }
  aboutToDisappear(): void { monitor.unsubscribe(this.listener); }

  private edit(node: DeviceRuntime): void {
    this.deviceId = node.config.id; this.building = node.config.building; this.floor = node.config.floor;
    this.url = node.config.url; this.token = node.config.token;
  }

  private async save(): Promise<void> {
    this.busy = true;
    try {
      const config = new DeviceConfig(); config.id = this.deviceId.trim(); config.building = this.building.trim();
      config.floor = this.floor.trim(); config.url = this.url.trim().replace(new RegExp('/$'), ''); config.token = this.token.trim();
      await monitor.save(config); this.message = '配置已保存，正在连接开发板。相同编号会更新已有设备。';
    } catch (error) { this.message = (error as Error).message; }
    finally { this.busy = false; }
  }

  private async command(id: string, action: string): Promise<void> {
    this.busy = true;
    try {
      await monitor.command(id, action);
      this.message = action === 'calibrate' ? '标定请求已接受，请查看设备卡片中基线序号是否更新；保持全部传感器静止。' : '声光测试已请求，现场持续约5秒。';
    } catch (error) { this.message = (error as Error).message; }
    finally { this.busy = false; }
  }

  private confirmCalibration(id: string): void {
    AlertDialog.show({
      title: '设置安装基线',
      message: '现场确认结构状态正常并保持静止。该操作将以当前安装姿态、位移、温湿度为新基线。已有告警仍保留在台账中。断电后需重新设置基线。',
      primaryButton: { value: '取消', action: () => {} },
      secondaryButton: { value: '确认现场正常并标定', action: () => { this.command(id, 'calibrate'); } }
    });
  }
  private endCrack(node: DeviceRuntime): void {
    AlertDialog.show({ title: '结束本次裂缝报警',
      message: '结束当前裂缝事件的声光提示，测量和风险等级保留。其他指标仍可报警；裂缝升级或恢复后复发会重新报警。',
      primaryButton: { value: '取消', action: () => {} },
      secondaryButton: { value: '确认结束', action: () => { this.sendEnd(node); } }
    });
  }
  private async sendEnd(node: DeviceRuntime): Promise<void> {
    this.busy = true;
    try {
      await monitor.endCrack(node.config.id, node.bootId, node.frame.calibrationId, node.frame.eventSeq[0]);
      this.message = '请求已接受，请查看设备卡片中的裂缝提示状态；其他指标报警继续有效。';
    } catch (error) { this.message = (error as Error).message; }
    finally { this.busy = false; }
  }

  @Builder
  info(label: string, value: string) {
    Row() {
      Text(label).fontSize(12).fontColor('#68788E').width('40%')
      Text(value).fontSize(12).fontColor('#223451').layoutWeight(1)
    }.width('100%').padding({ top: 6, bottom: 6 })
  }

  build() {
    Column() {
      Row({ space: 16 }) {
        Button('返回').fontSize(13).onClick(() => { router.back(); })
        Text('设备接入与基线标定').fontSize(21).fontWeight(FontWeight.Bold)
      }.padding(16).width('100%')
      Scroll() {
        Column({ space: 14 }) {
          Column({ space: 10 }) {
            Text('新增 / 编辑监测节点').fontSize(18).fontWeight(FontWeight.Bold).width('100%')
            Text('设备编号（与 board_config.h 一致）').fontSize(12).width('100%')
            TextInput({ text: this.deviceId, placeholder: 'BM-001' }).maxLength(24).onChange((v: string) => { this.deviceId = v; })
            Text('安装建筑 / 楼层').fontSize(12).width('100%')
            TextInput({ text: this.building, placeholder: '3号教学楼' }).maxLength(40).onChange((v: string) => { this.building = v; })
            TextInput({ text: this.floor, placeholder: '2层' }).maxLength(20).onChange((v: string) => { this.floor = v; })
            Text('局域网地址').fontSize(12).width('100%')
            TextInput({ text: this.url, placeholder: 'http://192.168.3.100:8080' }).maxLength(80).onChange((v: string) => { this.url = v; })
            Text('设备控制密钥').fontSize(12).width('100%')
            TextInput({ text: this.token, placeholder: '与固件一致' }).type(InputType.Password).maxLength(64).onChange((v: string) => { this.token = v; })
            Button('保存并连接').width('100%').enabled(!this.busy).onClick(() => { this.save(); })
            Text(this.message).fontSize(12).fontColor('#2857A3').width('100%')
            Text('同一块板对应一组同建筑、同楼层的短距离测点。增加节点时使用不同固件编号与IP。').fontSize(12).fontColor('#68788E').width('100%')
          }.padding(16).backgroundColor('#FFFFFF').borderRadius(14).width('100%')
          ForEach(this.nodes, (node: DeviceRuntime) => {
            Column({ space: 6 }) {
              Row() {
                Text(node.config.id).fontSize(19).fontWeight(FontWeight.Bold)
                Blank()
                Button('编辑').height(30).fontSize(12).onClick(() => { this.edit(node); })
              }.width('100%')
              this.info('硬件', '华清远见 FS-Hi3861 完整套装')
              this.info('安装位置', `${node.config.building} / ${node.config.floor}`)
              this.info('连接', node.online ? '在线' : '离线')
              this.info('最近采样更新时间', displayTime(node.lastAdvance))
              this.info('采集序号', node.frame.seq.toString())
              this.info('有效传感器位图', `${node.frame.validMask}/31`)
              this.info('基线', node.frame.calibrated ? `已标定 / ${node.frame.calibrationId}` : '待标定')
              this.info('裂缝声光提示', node.packet.crackAlarmEnded ? '本次已人工结束，风险测量保留' : '按实时风险自动触发')
              this.info('ADS1115 A0', node.online ? `${node.frame.crackVoltage.toFixed(4)} V` : '暂无数据')
              this.info('倾角 MPU6050 0x68', (node.frame.validMask & 2) !== 0 && node.online ? '有效' : '无有效数据')
              this.info('振动 MPU6050 0x69', (node.frame.validMask & 4) !== 0 && node.online ? '有效' : '无有效数据')
              this.info('SHT20 0x40', (node.frame.validMask & 24) === 24 && node.online ? '有效' : '无有效数据')
              this.info('PCF8574 声光控制', node.online ? node.packet.alarmHardwareOk ? 'I²C 写入成功' : '写入失败' : '未知')
              this.info('电池检测', !node.online ? '离线，请以上次有效读数为准' : node.packet.batteryValid ? `${node.packet.batteryPercent}% / ${node.packet.batteryMv} mV` : '未接入回路或读数无效')
              Text(node.message).fontSize(12).fontColor('#68788E').width('100%')
              Button('设置安装基线').width('100%').enabled(node.online && !this.busy)
                .onClick(() => { this.confirmCalibration(node.config.id); })
              Button('测试蜂鸣器与 LED').width('100%').enabled(node.online && !this.busy)
                .onClick(() => { this.command(node.config.id, 'alarm-test'); })
              Button('结束本次裂缝报警').width('100%').backgroundColor('#B16A31')
                .enabled(node.online && node.frame.levels[0] > 0 && !node.packet.crackAlarmEnded && !this.busy)
                .onClick(() => { this.endCrack(node); })
            }.padding(16).backgroundColor('#FFFFFF').borderRadius(14).width('100%')
          }, (node: DeviceRuntime) => `${node.config.id}|${node.frame.seq}|${node.online}|${node.message}|${node.config.building}|${node.config.floor}|${node.packet.alarmHardwareOk}`)
          Column({ space: 6 }) {
            Text('当前固件判定规则').fontSize(17).fontWeight(FontWeight.Bold).width('100%')
            this.info('指标 / 关注、预警、紧急', '相对安装基线的变化量')
            this.info('裂缝位移绝对变化', '0.5 / 1.0 / 2.0 mm')
            this.info('俯仰/横滚最大偏差', '1 / 3 / 5 °')
            this.info('振动动态 RMS', '0.05 / 0.15 / 0.30 g')
            this.info('温度变化绝对值', '2 / 5 / 8 °C')
            this.info('湿度变化绝对值', '5 / 10 / 20 %RH')
            this.info('判定窗口', '100Hz 采样，约1秒一窗')
            this.info('确认 / 恢复', '连续3窗 / 连续5窗')
            Text('裂缝或倾角已关注，同时满足 |ΔT|≥5°C、|ΔRH|≥10%RH 中任一条件，连续3窗后形成多维联合预警。阈值用于实验演示，实际部署应由结构专业人员依据现场条件确定。').fontSize(12).fontColor('#68788E').width('100%')
          }.padding(16).backgroundColor('#FFFFFF').borderRadius(14).width('100%')
        }.padding({ left: 16, right: 16, bottom: 24 }).width('100%')
      }.layoutWeight(1).width('100%')
    }.width('100%').height('100%').backgroundColor('#F3F6FB')
  }
}
