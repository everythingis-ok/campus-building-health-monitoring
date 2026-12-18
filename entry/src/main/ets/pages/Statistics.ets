import router from '@ohos.router';
import { monitor } from '../service/MonitorService';
import { CountItem, DeviceRuntime, StatisticsData } from '../service/Models';

@Entry
@Component
struct Statistics {
  @State monthly: boolean = false;
  @State building: string = '全部建筑';
  @State data: StatisticsData = new StatisticsData();
  @State buildings: string[] = ['全部建筑'];
  @State message: string = '';
  private revision: number = 0;

  aboutToAppear(): void {
    for (const node of monitor.devices) if (!this.buildings.includes(node.config.building)) this.buildings.push(node.config.building);
    this.load();
  }

  private async load(): Promise<void> {
    const current = ++this.revision;
    try {
      const data = await monitor.store.statistics(this.monthly, this.building);
      if (current === this.revision) { this.data = data; this.message = ''; }
    } catch (error) { this.message = (error as Error).message; }
  }

  private max(values: CountItem[]): number {
    return values.reduce((max: number, row: CountItem) => Math.max(max, row.count), 1);
  }

  @Builder
  chart(title: string, values: CountItem[]) {
    Column({ space: 12 }) {
      Text(title).fontSize(17).fontWeight(FontWeight.Bold).width('100%')
      if (values.length === 0) { Text('当前时段暂无记录').fontSize(12).fontColor('#68788E').padding(12) }
      ForEach(values, (row: CountItem) => {
        Column({ space: 5 }) {
          Row() {
            Text(row.label).fontSize(12).fontColor('#52657F').layoutWeight(1)
            Text(`${row.count} 次`).fontSize(12).fontColor('#2857A3')
          }.width('100%')
          Stack({ alignContent: Alignment.Start }) {
            Row().width('100%').height(10).backgroundColor('#E7EDF5').borderRadius(5)
            Row().width(`${row.count / this.max(values) * 100}%`).height(10).backgroundColor('#4679BA').borderRadius(5)
          }.width('100%')
        }.width('100%')
      }, (row: CountItem) => `${row.label}|${row.count}`)
    }.padding(16).backgroundColor('#FFFFFF').borderRadius(14).width('100%')
  }

  build() {
    Column() {
      Row({ space: 16 }) {
        Button('返回').fontSize(13).onClick(() => { router.back(); })
        Text('建筑预警统计分析').fontSize(22).fontWeight(FontWeight.Bold)
      }.padding(16).width('100%')
      Scroll() {
        Column({ space: 14 }) {
          Row({ space: 10 }) {
            Button('周趋势 · 近7天').layoutWeight(1).backgroundColor(!this.monthly ? '#2857A3' : '#91A6C5')
              .onClick(() => { this.monthly = false; this.load(); })
            Button('月趋势 · 近6月').layoutWeight(1).backgroundColor(this.monthly ? '#2857A3' : '#91A6C5')
              .onClick(() => { this.monthly = true; this.load(); })
          }.width('100%')
          Flex({ wrap: FlexWrap.Wrap }) {
            ForEach(this.buildings, (label: string) => {
              Button(label).fontSize(12).margin({ right: 6, bottom: 6 })
                .backgroundColor(this.building === label ? '#2857A3' : '#91A6C5')
                .onClick(() => { this.building = label; this.load(); })
            }, (label: string) => label)
          }.width('100%')
          Column({ space: 8 }) {
            Text(`预警 ${this.data.total} 次`).fontSize(28).fontWeight(FontWeight.Bold).fontColor('#223451')
            Text(`归档 ${this.data.closed} 次 · 处理率 ${this.data.total > 0 ? (this.data.closed / this.data.total * 100).toFixed(1) + '%' : '暂无数据'}`)
              .fontSize(14).fontColor('#68788E')
          }.padding(20).width('100%').backgroundColor('#FFFFFF').borderRadius(14)
          this.chart('周 / 月预警频次趋势', this.data.trends)
          this.chart('各建筑预警频次', this.data.buildings)
          this.chart('各测点预警频次（前20）', this.data.points)
          this.chart('预警传感器类型分布', this.data.types)
          Text('统计来自本机完整预警台账。持续同等级异常只记录一次；风险升级会新增事件。设备故障和多维联合预警单独列出。').fontSize(12).fontColor('#68788E').width('100%')
          Text(this.message).fontSize(12).fontColor('#C23141').width('100%')
          Button('刷新统计').width('100%').onClick(() => { this.load(); })
        }.padding(16).width('100%')
      }.layoutWeight(1).width('100%')
    }.width('100%').height('100%').backgroundColor('#F3F6FB')
  }
}
