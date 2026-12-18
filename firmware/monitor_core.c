#include "monitor_core.h"
#include "board_config.h"
#include <math.h>
#include <string.h>

/* Demonstration thresholds only: [attention, warning, emergency].
 * Environment metrics are changes since the explicit baseline operation. */
static const float kLimits[5][3] = {
    {0.5f, 1.0f, 2.0f}, {1.0f, 3.0f, 5.0f}, {0.05f, 0.15f, 0.30f},
    {2.0f, 5.0f, 8.0f}, {5.0f, 10.0f, 20.0f}
};
void BmInit(BmCore *c) { memset(c, 0, sizeof(*c)); }
float BmAtan2(float y, float x)
{
    if (x > 0) return (float)atan((double)y / x);
    if (x < 0) return (float)(atan((double)y / x) + (y >= 0 ? 3.141592653589793 : -3.141592653589793));
    return y > 0 ? 1.570796327f : y < 0 ? -1.570796327f : 0;
}
static float AngleDiff(float value, float baseline)
{
    float delta = value - baseline;
    while (delta > 180) delta -= 360;
    while (delta < -180) delta += 360;
    return delta;
}
float BmDisplacement(float v, float v0, float v1, float stroke)
{
    if (!isfinite(v) || v1 <= v0 || stroke <= 0) return NAN;
    return (v - v0) * stroke / (v1 - v0);
}
uint8_t BmShtCrc(const uint8_t *p, unsigned int n)
{
    uint8_t crc = 0;
    for (unsigned int i = 0; i < n; ++i) {
        crc ^= p[i];
        for (int b = 0; b < 8; ++b)
            crc = (uint8_t)((crc & 0x80) ? (crc << 1) ^ 0x31 : crc << 1);
    }
    return crc;
}
int BmCalibrate(BmCore *c, const BmFrame *f)
{
    if ((f->validMask & BM_VALID_ALL) != BM_VALID_ALL || f->vibrationRmsG >= 0.05f) return -1;
    /* f is absolute at this boundary; the collector supplies a fresh raw frame. */
    BmInit(c);
    c->displacement = f->displacementMm;
    c->pitch = f->tiltPitchDeg;
    c->roll = f->tiltRollDeg;
    c->temperature = f->temperatureC;
    c->humidity = f->humidityPct;
    c->calibrated = 1;
    return 0;
}
static int Classify(float v, int m)
{
    v = fabsf(v);
    if (v >= kLimits[m][2]) return 3;
    if (v >= kLimits[m][1]) return 2;
    return v >= kLimits[m][0] ? 1 : 0;
}
static void Confirm(BmCore *c, int m, int target, uint32_t seq)
{
    /* Count each threshold independently: 1,2,1 still confirms attention. */
    int next = c->levels[m];
    for (int level = 1; level <= 3; ++level) {
        int *count = &c->rises[m][level-1];
        if (target >= level) { if (*count < 3) ++*count; } else *count = 0;
        if (*count >= 3 && level > next) next = level;
    }
    if (next > c->levels[m]) {
        c->levels[m] = next; c->eventSeq[m] = seq; c->counts[m] = 0;
    }
    if (target < c->levels[m]) {
        if (c->counts[m] == 0) c->candidates[m] = target;
        else if (target > c->candidates[m]) c->candidates[m] = target;
        if (++c->counts[m] >= 5) {
            c->levels[m] = c->candidates[m]; c->counts[m] = 0;
            if (c->levels[m] == 0) c->eventSeq[m] = 0;
        }
    } else {
        c->counts[m] = 0;
    }
}
void BmEvaluate(BmCore *c, BmFrame *f)
{
    f->calibrated = c->calibrated;
    if (c->calibrated) {
        f->displacementMm -= c->displacement;
        f->tiltPitchDeg = AngleDiff(f->tiltPitchDeg, c->pitch);
        f->tiltRollDeg = AngleDiff(f->tiltRollDeg, c->roll);
        f->deltaTemperatureC = f->temperatureC - c->temperature;
        f->deltaHumidityPct = f->humidityPct - c->humidity;
        float values[5] = {f->displacementMm,
            (fabsf(f->tiltPitchDeg) > fabsf(f->tiltRollDeg) ? fabsf(f->tiltPitchDeg) : fabsf(f->tiltRollDeg)),
            f->vibrationRmsG, f->deltaTemperatureC, f->deltaHumidityPct};
        for (int m = 0; m < 5; ++m) {
            if (f->validMask & (1u << m)) Confirm(c, m, Classify(values[m], m), f->seq);
            else {
                c->counts[m] = 0;
                memset(c->rises[m], 0, sizeof(c->rises[m]));
            } /* Never accept stale data as recovery. */
        }
        if ((f->validMask & BM_VALID_FUSION) == BM_VALID_FUSION) {
            int fusion = (c->levels[0] > 0 || c->levels[1] > 0) &&
                (fabsf(f->deltaTemperatureC) >= 5 || fabsf(f->deltaHumidityPct) >= 10) ? 2 : 0;
            Confirm(c, 5, fusion, f->seq);
        } else {
            c->counts[5] = 0;
            memset(c->rises[5], 0, sizeof(c->rises[5]));
        }
    }
    Confirm(c, 6, ((f->validMask & BM_VALID_ALL) != BM_VALID_ALL || !c->calibrated) ? 1 : 0, f->seq);
    memcpy(f->levels, c->levels, sizeof(f->levels));
    memcpy(f->eventSeq, c->eventSeq, sizeof(f->eventSeq));
}
int BmMaxLevel(const BmFrame *f)
{
    int level = 0;
    for (int m = 0; m < BM_METRICS; ++m) if (f->levels[m] > level) level = f->levels[m];
    return level;
}
int BmAudibleLevel(const BmFrame *f, uint32_t endedCrackEvent)
{
    int level = 0;
    for (int m = 0; m < BM_METRICS; ++m) {
        if (m == 0 && endedCrackEvent && endedCrackEvent == f->eventSeq[0]) continue;
        if (f->levels[m] > level) level = f->levels[m];
    }
    return level;
}
int BmCrackCanEnd(const BmFrame *f, uint32_t baseline, uint32_t event)
{
    return f->calibrated && (f->validMask & 1u) && f->calibrationId == baseline &&
        event && f->levels[0] > 0 && f->eventSeq[0] == event;
}
