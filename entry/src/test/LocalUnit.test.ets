import { describe, it, expect } from '@ohos/hypium';
import { SensorFrame, TelemetryPacket, validPacket, metricValue } from '../main/ets/service/Models';

export default function localUnitTest() {
  describe('BuildingMonitorProtocol', () => {
    it('accepts_frame_and_rejects_wrong_device', 0, () => {
      const f = new SensorFrame(); f.seq = 1; f.uptimeMs = 1000; f.validMask = 31;
      const p = new TelemetryPacket(); p.deviceId = 'BM-001'; p.bootId = '0123456789abcdef';
      p.seq = 1; p.uptimeMs = 1001; p.samples = [f];
      expect(validPacket(p, 'BM-001')).assertTrue();
      expect(validPacket(p, 'BM-002')).assertFalse();
    });
    it('rejects_invalid_event_sequence', 0, () => {
      const f = new SensorFrame(); f.seq = 1; f.uptimeMs = 1000;
      f.levels[0] = 2; f.eventSeq[0] = 7;
      const p = new TelemetryPacket(); p.deviceId = 'BM-001'; p.bootId = '0123456789abcdef';
      p.seq = 1; p.uptimeMs = 1001; p.samples = [f];
      expect(validPacket(p, 'BM-001')).assertFalse();
    });
    it('tilt_uses_absolute_pitch_and_roll', 0, () => {
      const f = new SensorFrame(); f.tiltPitchDeg = -3.2; f.tiltRollDeg = 2.1;
      expect(metricValue(f, 1)).assertEqual(3.2);
    });
  });
}
