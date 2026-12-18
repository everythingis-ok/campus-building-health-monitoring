#ifndef BM_MONITOR_CORE_H
#define BM_MONITOR_CORE_H
#include <stdint.h>
#define BM_METRICS 7
/* validMask bits: crack, tilt, vibration, temperature, humidity. */
typedef struct {
    uint32_t seq, validMask, calibrationId;
    uint64_t uptimeMs;
    int calibrated;
    float crackVoltage, displacementMm, crackWidthMm, tiltPitchDeg, tiltRollDeg;
    float vibrationRmsG, vibrationPeakG, temperatureC, humidityPct;
    float deltaTemperatureC, deltaHumidityPct;
    int levels[BM_METRICS];
    uint32_t eventSeq[BM_METRICS];
} BmFrame;
typedef struct {
    float displacement, pitch, roll, temperature, humidity;
    int calibrated;
    int levels[BM_METRICS], candidates[BM_METRICS], counts[BM_METRICS];
    int rises[BM_METRICS][3];
    uint32_t eventSeq[BM_METRICS];
} BmCore;
void BmInit(BmCore *core);
int BmCalibrate(BmCore *core, const BmFrame *frame);
void BmEvaluate(BmCore *core, BmFrame *frame);
float BmDisplacement(float voltage, float v0, float v1, float stroke);
uint8_t BmShtCrc(const uint8_t *data, unsigned int length);
int BmMaxLevel(const BmFrame *frame);
int BmAudibleLevel(const BmFrame *frame, uint32_t endedCrackEvent);
int BmCrackCanEnd(const BmFrame *frame, uint32_t baseline, uint32_t event);
float BmAtan2(float y, float x);
#endif
