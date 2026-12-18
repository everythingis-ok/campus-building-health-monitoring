import UIAbility from '@ohos.app.ability.UIAbility';
import window from '@ohos.window';
import { monitor } from '../service/MonitorService';
import { cloud } from '../service/CloudService';
import Want from '@ohos.app.ability.Want';

export default class EntryAbility extends UIAbility {
  private stage: window.WindowStage | undefined = undefined;
  onCreate(want: Want): void { this.captureNotification(want); }
  onNewWant(want: Want): void { this.captureNotification(want); this.openCloud(); }
  private captureNotification(want: Want): void {
    const id = want.parameters?.cloudEventId;
    if (typeof id === 'string' && id.length <= 200) cloud.pendingEventId = id;
  }
  private openCloud(): void {
    if (this.stage && cloud.pendingEventId.length > 0) {
      this.stage.getMainWindowSync().getUIContext().getRouter().pushUrl({ url: 'pages/Cloud' })
        .catch((error: Error) => { cloud.message = error.message; });
    }
  }
  onWindowStageCreate(stage: window.WindowStage): void {
    this.stage = stage;
    stage.loadContent('pages/Cloud');
    cloud.start(this.context).catch((error: Error) => { cloud.message = `云端初始化失败：${error.message}`; cloud.emit(); });
    monitor.start(this.context).catch((error: Error) => {
      monitor.error = `数据库初始化失败：${error.message}`;
    });
  }
  onForeground(): void { monitor.resume(); cloud.resume(); }
  onBackground(): void { monitor.pause(); cloud.setBackground(); }
  onDestroy(): void { monitor.pause(); cloud.stop(); }
}
