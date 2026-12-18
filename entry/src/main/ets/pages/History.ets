import router from '@ohos.router';
import { monitor } from '../service/MonitorService';
import { DeviceRuntime, TrendPoint, displayTime } from '../service/Models';

interface HistoryParams { device?: string; metric?: number; }

@Entry
@Component
struct History {
  @State device: string = '';
  @State metric: number = 0;
  @State hours: number = 1;
  @State @Watch('draw') data: TrendPoint[] = [];
  @State nodes: DeviceRuntime[] = [];
  @State message: string = '';
  private settings: RenderingContextSettings = new RenderingContextSettings(true);
  private canvas: CanvasRenderingContext2D = new CanvasRenderingContext2D(this.settings);
  private since: number = 0;
  private until: number = 0;
  private revision: number = 0;
  private metricNames: string[] = ['位移偏差 mm', '最大倾角偏差 °', '振动 RMS g', '温度 °C', '湿度 %RH'];

  aboutToAppear(): void {
    this.nodes = monitor.devices.slice();
    const params = router.getParams() as HistoryParams;
    this.device = params?.device || (this.nodes.length > 0 ? this.nodes[0].config.id : '');
    this.metric = params?.metric === undefined ? 0 : params.metric;
    this.load();
  }

  private async load(): Promise<void> {
    const current = ++this.revision;
    this.until = Date.now(); this.since = this.until - this.hours * 3600000;
    try {
      const data = await monitor.store.trend(this.device, this.metric, this.hours);
      if (current !== this.revision) return;
      this.data = data;
      this.message = data.length === 0 ? '此时段没有有效实测数据。结构指标需完成基线标定。' : '折线为分桶均值，竖线为最小值至最大值；缺测区间留空。';
    } catch (error) { this.message = (error as Error).message; }
  }

  private draw(): void {
    const ctx = this.canvas; const w = ctx.width; const h = ctx.height;
    if (w <= 0 || h <= 0) return;
    ctx.clearRect(0, 0, w, h); ctx.fillStyle = '#FFFFFF'; ctx.fillRect(0, 0, w, h);
    if (this.data.length === 0) return;
    let low = this.data[0].low; let high = this.data[0].high;
    for (const p of this.data) { low = Math.min(low, p.low); high = Math.max(high, p.high); }
    const pad = Math.max((high - low) * 0.12, this.metric === 2 ? 0.005 : 0.05); low -= pad; high += pad;
    const left = 56; const right = w - 12; const top = 20; const bottom = h - 38;
    ctx.strokeStyle = '#DBE4F1'; ctx.lineWidth = 1;
    ctx.fillStyle = '#68788E'; ctx.font = '11px sans-serif';
    for (let i = 0; i <= 4; i++) {
      const y = top + (bottom - top) * i / 4;
      ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(right, y); ctx.stroke();
      ctx.fillText((high - (high - low) * i / 4).toFixed(this.metric === 2 ? 3 : 2), 2, y + 4);
    }
    let previous = 0;
    for (let i = 0; i < this.data.length; i++) {
      const p = this.data[i];
      const x = left + (p.time - this.since) / (this.until - this.since) * (right - left);
      const y = bottom - (p.value - low) / (high - low) * (bottom - top);
      ctx.strokeStyle = '#B4CAE8'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(x, bottom - (p.low - low) / (high - low) * (bottom - top));
      ctx.lineTo(x, bottom - (p.high - low) / (high - low) * (bottom - top)); ctx.stroke();
      if (i > 0 && p.time - previous < (this.until - this.since) / 60 * 1.8) {
        const prev = this.data[i - 1];
        ctx.strokeStyle = '#2857A3'; ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(left + (prev.time - this.since) / (this.until - this.since) * (right - left),
          bottom - (prev.value - low) / (high - low) * (bottom - top));
        ctx.lineTo(x, y); ctx.stroke();
      }
      ctx.fillStyle = '#2857A3'; ctx.beginPath(); ctx.arc(x, y, 2.5, 0, Math.PI * 2); ctx.fill(); previous = p.time;
    }
    ctx.fillStyle = '#68788E'; ctx.fillText(displayTime(this.since).slice(5, 16), left, h - 12);
    ctx.fillText(displayTime(this.until).slice(5, 16), Math.max(left + 100, right - 95), h - 12);
  }

  private summary(): string {
    if (this.data.length === 0) return '暂无统计';
    let count = 0; let total = 0; let low = this.data[0].low; let high = this.data[0].high;
    for (const p of this.data) { count += p.count; total += p.value * p.count; low = Math.min(low, p.low); high = Math.max(high, p.high); }
    return `${count} 条实测 · 最小 ${low.toFixed(3)} · 最大 ${high.toFixed(3)} · 均值 ${(total / count).toFixed(3)}`;
  }

  build() {
    Column() {
      Row({ space: 16 }) {
        Button('返回').fontSize(13).onClick(() => { router.back(); })
        Text('实测历史趋势').fontSize(22).fontWeight(FontWeight.Bold)
      }.padding(16).width('100%')
      Scroll() {
        Column({ space: 14 }) {
          Flex({ wrap: FlexWrap.Wrap }) {
            ForEach(this.nodes, (node: DeviceRuntime) => {
              Button(`${node.config.building} / ${node.config.id}`).fontSize(12).margin({ right: 6, bottom: 6 })
                .backgroundColor(this.device === node.config.id ? '#2857A3' : '#91A6C5')
                .onClick(() => { this.device = node.config.id; this.load(); })
            }, (node: DeviceRuntime) => node.config.id)
          }.width('100%')
          Flex({ wrap: FlexWrap.Wrap }) {
            ForEach(this.metricNames, (name: string, index: number) => {
              Button(name).fontSize(12).margin({ right: 6, bottom: 6 }).backgroundColor(this.metric === index ? '#2857A3' : '#91A6C5')
                .onClick(() => { this.metric = index; this.load(); })
            }, (name: string) => name)
          }.width('100%')
          Row({ space: 8 }) {
            Button('近1小时').fontSize(12).onClick(() => { this.hours = 1; this.load(); })
            Button('近24小时').fontSize(12).onClick(() => { this.hours = 24; this.load(); })
            Button('近7天').fontSize(12).onClick(() => { this.hours = 168; this.load(); })
          }.width('100%')
          Text(this.metricNames[this.metric]).fontSize(19).fontWeight(FontWeight.Bold).width('100%')
          Text(this.summary()).fontSize(12).fontColor('#68788E').width('100%')
          Canvas(this.canvas).width('100%').height(260).backgroundColor('#FFFFFF').borderRadius(12)
            .onReady(() => { this.draw(); }).onAreaChange(() => { this.draw(); })
          Text(this.message).fontSize(12).fontColor('#68788E').width('100%')
          Button('刷新实测记录').width('100%').onClick(() => { this.load(); })
          Text('原始采样保留7天；结构曲线只使用最近一次安装基线的数据。预警快照与处置台账持续保存。未采集的时段留空。').fontSize(12).fontColor('#68788E').width('100%')
        }.padding(16).width('100%')
      }.layoutWeight(1).width('100%')
    }.width('100%').height('100%').backgroundColor('#F3F6FB')
  }
}
