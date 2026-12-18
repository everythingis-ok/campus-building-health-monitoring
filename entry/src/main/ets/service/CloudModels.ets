import { TelemetryPacket } from './Models';

export class CloudUser {
  id: string = '';
  username: string = '';
  name: string = '';
  role: string = '';
  buildings: string[] = [];
}
export class CloudSession {
  token: string = '';
  expires: number = 0;
  user: CloudUser = new CloudUser();
}
export class CloudDevice {
  campus: string = '';
  pointTypes: number[] = [0, 1, 2, 3];
  id: string = '';
  building: string = '';
  floor: string = '';
  online: boolean = false;
  lastAdvance: number = 0;
  packet: TelemetryPacket | null = null;
}
export class CloudAlert {
  assignee: string = '';
  assigneeId: string = '';
  claimedAt: number = 0;
  terminal: string = '';
  dueAt: number = 0;
  id: string = '';
  device: string = '';
  building: string = '';
  floor: string = '';
  metric: number = 0;
  level: number = 0;
  time: number = 0;
  status: number = 0;
  recovered: number = 0;
  ended: number = 0;
  version: number = 0;
  snapshot: string = '';
}
export class CloudAction {
  id: number = 0;
  actor: string = '';
  kind: string = '';
  note: string = '';
  time: number = 0;
}
export class CloudCommand {
  id: string = '';
  status: string = '';
  result: string = '';
  reason: string = '';
}
export class CloudDetail {
  event: CloudAlert = new CloudAlert();
  actions: CloudAction[] = [];
  commands: CloudCommand[] = [];
}
export class CloudNotification {
  kind: string = '';
  system: boolean = true;
  popup: boolean = false;
  id: number = 0;
  eventId: string = '';
  title: string = '';
  body: string = '';
  time: number = 0;
}
export class CloudInbox {
  items: CloudNotification[] = [];
  cursor: number = 0;
}

export class CloudChange { revision: number = 0; }
