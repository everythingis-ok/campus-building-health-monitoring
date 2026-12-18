/* FS-Hi3861 complete baseboard: GPIO9=SCL, GPIO10=SDA, I2C0.
 * Only SensorTask accesses I2C. Wi-Fi/HTTP cannot stop local monitoring. */
#include <stdio.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <math.h>
#include <unistd.h>
#include "ohos_init.h"
#include "cmsis_os2.h"
#include "hi_i2c.h"
#include "hi_io.h"
#include "hi_time.h"
#include "hi_cipher.h"
#include "wifi_device.h"
#include "lwip/sockets.h"
#include "lwip/netifapi.h"
#include "lwip/netif.h"
#include "lwip/ip4_addr.h"
#include "monitor_core.h"
#include "board_config.h"
#include "bm_mpu_init.h"
#include "bm_register_read.h"

static osMutexId_t g_lock;
static BmFrame g_ring[BM_HISTORY_SIZE];
static unsigned int g_count, g_next;
static int g_stable, g_calRequest, g_testRequest;
static int g_alarmOn, g_alarmHardwareOk, g_batteryValid, g_batteryMv, g_batteryPercent;
static uint32_t g_crackEndedEventSeq;
static int g_crackAlarmEnded;
static volatile int g_connected;
static char g_bootId[17];
/* Single HTTP worker owns this snapshot, no heap fragmentation. */
static BmFrame g_snapshot[BM_HISTORY_SIZE];

static uint64_t NowMs(void) { return hi_get_us() / 1000; }
static void DelayMs(unsigned int ms)
{
    uint32_t ticks = (ms * osKernelGetTickFreq() + 999) / 1000;
    osDelay(ticks ? ticks : 1);
}
static int Write(uint8_t address, uint8_t *data, unsigned int size)
{
    hi_i2c_data io = {0}; io.send_buf = data; io.send_len = size;
    return hi_i2c_write(HI_I2C_IDX_0, (uint16_t)(address << 1), &io) == 0;
}
static int Read(uint8_t address, uint8_t *data, unsigned int size)
{
    hi_i2c_data io = {0}; io.receive_buf = data; io.receive_len = size;
    return hi_i2c_read(HI_I2C_IDX_0, (uint16_t)((address << 1) | 1), &io) == 0;
}
static int RegisterRead(uint8_t address, uint8_t reg, uint8_t *data, unsigned int size)
{
    return BmReadRegister(address, reg, data, size, Write, Read);
}
static int RegisterWrite(uint8_t address, uint8_t reg, uint8_t value)
{
    uint8_t data[2] = {reg, value}; return Write(address, data, 2);
}
static int MpuInit(uint8_t address)
{
#if !BM_HAS_MPU
    (void)address; return 0;
#else
    int identity = -1;
    int stage = BmMpuInitRegisters(address, RegisterRead, RegisterWrite, &identity);
    if (stage == 3) DelayMs(30);
    return stage == 3;
#endif
}
static int MpuRead(uint8_t address, float a[3])
{
    uint8_t b[6];
    if (!RegisterRead(address, 0x3B, b, 6)) return 0;
    for (int i = 0; i < 3; ++i) {
        int16_t raw = (int16_t)((b[2*i] << 8) | b[2*i+1]);
        if (raw > 32000 || raw < -32000) return 0; /* saturation is invalid */
        a[i] = raw / 8192.0f;
    }
    return 1;
}
static int AdsStart(int channel)
{
#if !BM_HAS_ADS
    (void)channel; return 0;
#else
    /* OS=1, single-ended AINx-GND, PGA +/-4.096V (125uV/LSB),
     * MODE=1, DR=128SPS, comparator disabled. 0xC383 for A0. */
    uint16_t config = (uint16_t)(0xC383 | (channel << 12));
    uint8_t data[3] = {1, (uint8_t)(config >> 8), (uint8_t)config};
    return Write(BM_ADS_ADDR, data, 3);
#endif
}
static int AdsResult(float *voltage)
{
    uint8_t b[2];
    if (!RegisterRead(BM_ADS_ADDR, 1, b, 2) || !(b[0] & 0x80)) return 0;
    if (!RegisterRead(BM_ADS_ADDR, 0, b, 2)) return 0;
    int16_t raw = (int16_t)((b[0] << 8) | b[1]);
    *voltage = raw * 0.000125f;
    return raw >= 0 && *voltage <= 3.35f;
}
static int ShtStart(uint8_t command) { return Write(BM_SHT_ADDR, &command, 1); }
static int ShtResult(float *value, int temperature)
{
    uint8_t b[3];
    if (!Read(BM_SHT_ADDR, b, 3) || BmShtCrc(b, 2) != b[2]) return 0;
    uint16_t raw = (uint16_t)(((b[0] << 8) | b[1]) & 0xFFFC);
    *value = temperature ? 175.72f * raw / 65536.0f - 46.85f : 125.0f * raw / 65536.0f - 6.0f;
    return temperature ? *value >= -40 && *value <= 125 : *value >= 0 && *value <= 100;
}
static int SetAlarm(int on)
{
    /* Match FS v4.2 SDK: P0 fan OFF, P1 buzzer, P2 LED, others preserved
     * at vendor initialization values. P1 polarity can be changed in config. */
    uint8_t output = 0x96;
    int buzzerHigh = BM_BUZZER_ACTIVE_LOW ? !on : on;
    if (buzzerHigh) output |= 2; else output &= (uint8_t)~2;
    if (on) output &= (uint8_t)~4; else output |= 4;
    return Write(BM_PCF_ADDR, &output, 1);
}
static void SensorTask(void *argument)
{
    (void)argument;
    hi_io_set_pull(HI_IO_NAME_GPIO_9, HI_IO_PULL_UP);
    hi_io_set_pull(HI_IO_NAME_GPIO_10, HI_IO_PULL_UP);
    hi_io_set_func(HI_IO_NAME_GPIO_9, HI_IO_FUNC_GPIO_9_I2C0_SCL);
    hi_io_set_func(HI_IO_NAME_GPIO_10, HI_IO_FUNC_GPIO_10_I2C0_SDA);
    /* The vendor startup may already initialize I2C0. Take ownership with a
     * clean controller, as its own peripheral_init() does on wake-up. */
    hi_i2c_deinit(HI_I2C_IDX_0);
    if (hi_i2c_init(HI_I2C_IDX_0, 100000) != 0) printf("[BM] I2C init FAILED\n");
    int tiltReady = MpuInit(BM_MPU_TILT_ADDR), vibReady = MpuInit(BM_MPU_VIB_ADDR);
    BmCore core; BmInit(&core);
    BmFrame frame = {0}, previous = {0};
    float gravity[3] = {0}, tiltSum[3] = {0}, vibSquares = 0, peak = 0;
    int gravityReady = 0, tiltCount = 0, vibCount = 0, phase = 0, stable = 0;
    int adcStarted = 0, tempStarted = 0, humStarted = 0, batteryStarted = 0;
    int batteryValid = 0, batteryMv = 0, batteryPercent = 0;
    uint32_t seq = 0, baselineId = 0;
    uint64_t testUntil = 0, sampleAt = NowMs();
    uint32_t nextTick = osKernelGetTickCount();
    uint32_t step = osKernelGetTickFreq() / 100; if (!step) step = 1;
    SetAlarm(0);
    for (;;) {
        float a[3];
        if (tiltReady && MpuRead(BM_MPU_TILT_ADDR, a)) {
            for (int i = 0; i < 3; ++i) tiltSum[i] += a[i];
            ++tiltCount;
        }
        if (vibReady && MpuRead(BM_MPU_VIB_ADDR, a)) {
            if (!gravityReady) { memcpy(gravity, a, sizeof(gravity)); gravityReady = 1; }
            float square = 0;
            for (int i = 0; i < 3; ++i) {
                gravity[i] += 0.02f * (a[i] - gravity[i]);
                float dynamic = a[i] - gravity[i]; square += dynamic * dynamic;
            }
            vibSquares += square; float amplitude = sqrt(square);
            if (amplitude > peak) peak = amplitude;
            ++vibCount;
        }
        if (phase == 0) { adcStarted = AdsStart(0); tempStarted = ShtStart(0xF3); }
        if (phase == 2 && adcStarted && AdsResult(&frame.crackVoltage)) {
            frame.displacementMm = BmDisplacement(frame.crackVoltage, BM_CRACK_V0, BM_CRACK_V1, BM_STROKE_MM);
            if (isfinite(frame.displacementMm)) frame.validMask |= 1;
        }
        if (phase == 10) {
            if (tempStarted && ShtResult(&frame.temperatureC, 1)) frame.validMask |= 8;
            humStarted = ShtStart(0xF5);
        }
        if (phase == 16 && humStarted && ShtResult(&frame.humidityPct, 0)) frame.validMask |= 16;
        if (phase == 20 && BM_BATTERY_ENABLED) batteryStarted = AdsStart(1);
        if (phase == 22 && BM_BATTERY_ENABLED) {
            float volts = 0; batteryValid = batteryStarted && AdsResult(&volts);
            if (batteryValid) {
                batteryMv = (int)(volts * 1000 * BM_BATTERY_DIVIDER);
                batteryValid = batteryMv >= 2500 && batteryMv <= 4500;
                batteryPercent = (batteryMv - BM_BATTERY_EMPTY_MV) * 100 / (BM_BATTERY_FULL_MV - BM_BATTERY_EMPTY_MV);
                if (batteryPercent < 0) batteryPercent = 0;
                if (batteryPercent > 100) batteryPercent = 100;
            }
        }
        if (phase % 10 == 0) {
            osMutexAcquire(g_lock, osWaitForever);
            if (g_testRequest) { testUntil = NowMs() + 5000; g_testRequest = 0; }
            uint32_t endedEvent = g_crackEndedEventSeq;
            osMutexRelease(g_lock);
            int level = BmAudibleLevel(&previous, endedEvent);
            int on = NowMs() < testUntil || (level >= 3) ||
                (level == 2 && phase % 50 < 25) || (level == 1 && phase < 10);
            int hardwareOk = SetAlarm(on);
            osMutexAcquire(g_lock, osWaitForever);
            g_alarmOn = on; g_alarmHardwareOk = hardwareOk;
            g_crackAlarmEnded = endedEvent && previous.levels[0] > 0 && previous.eventSeq[0] == endedEvent;
            osMutexRelease(g_lock);
        }
        if (++phase == 100) {
            frame.seq = ++seq; frame.uptimeMs = NowMs();
            /* Reject a window with >=10% missing samples or >20% timing drift. */
            int timingOk = frame.uptimeMs - sampleAt < 1200;
            if (tiltCount >= 90 && timingOk) {
                float x = tiltSum[0] / tiltCount, y = tiltSum[1] / tiltCount, z = tiltSum[2] / tiltCount;
                float norm = sqrt(x*x+y*y+z*z);
                if (norm > 0.8f && norm < 1.2f) {
                    frame.tiltPitchDeg = BmAtan2(x, sqrt(y*y+z*z)) * 57.2957795f;
                    frame.tiltRollDeg = BmAtan2(y, z) * 57.2957795f; frame.validMask |= 2;
                }
            }
            if (vibCount >= 90 && timingOk) {
                frame.vibrationRmsG = sqrt(vibSquares / vibCount); frame.vibrationPeakG = peak; frame.validMask |= 4;
            }
            if (frame.validMask == BM_VALID_ALL && frame.vibrationRmsG < 0.02f && previous.validMask == BM_VALID_ALL &&
                fabsf(frame.crackVoltage-previous.crackVoltage) < 0.002f &&
                fabsf(frame.temperatureC-previous.temperatureC) < 0.5f &&
                fabsf(frame.tiltPitchDeg-previous.tiltPitchDeg) < 0.2f &&
                fabsf(frame.tiltRollDeg-previous.tiltRollDeg) < 0.2f) ++stable;
            else stable = 0;
            osMutexAcquire(g_lock, osWaitForever);
            if (g_calRequest && stable >= 3) {
                if (BmCalibrate(&core, &frame) == 0) { baselineId = frame.seq; printf("[BM] calibrated seq=%lu\n", (unsigned long)baselineId); }
                g_calRequest = 0;
            }
            g_stable = stable;
            g_batteryValid = batteryValid; g_batteryMv = batteryMv; g_batteryPercent = batteryPercent;
            osMutexRelease(g_lock);
            /* Keep absolute raw readings privately for the stability check. */
            previous = frame;
            frame.calibrationId = baselineId;
            BmEvaluate(&core, &frame);
            frame.displacementMm *= BM_CRACK_DIRECTION;
            frame.crackWidthMm = core.calibrated ? BM_INITIAL_CRACK_MM + frame.displacementMm : 0;
            if (frame.crackWidthMm < 0) frame.crackWidthMm = 0;
            memcpy(previous.levels, frame.levels, sizeof(frame.levels));
            memcpy(previous.eventSeq, frame.eventSeq, sizeof(frame.eventSeq));
            osMutexAcquire(g_lock, osWaitForever);
            if (!frame.levels[0] || frame.eventSeq[0] != g_crackEndedEventSeq) {
                g_crackEndedEventSeq = 0; g_crackAlarmEnded = 0;
            }
            g_ring[g_next] = frame; g_next = (g_next + 1) % BM_HISTORY_SIZE;
            if (g_count < BM_HISTORY_SIZE) ++g_count;
            osMutexRelease(g_lock);
            if (seq % 5 == 0) {
                printf("[BM] seq=%lu valid=%lu baseline=%lu crack=%.3f tilt=%.2f rms=%.3f T=%.1f RH=%.1f level=%d\n",
                    (unsigned long)seq, (unsigned long)frame.validMask, (unsigned long)baselineId,
                    frame.displacementMm, frame.tiltPitchDeg, frame.vibrationRmsG, frame.temperatureC, frame.humidityPct, BmMaxLevel(&frame));
                if (!tiltReady || tiltCount < 90) tiltReady = MpuInit(BM_MPU_TILT_ADDR);
                if (!vibReady || vibCount < 90) { vibReady = MpuInit(BM_MPU_VIB_ADDR); gravityReady = 0; }
            }
            memset(&frame, 0, sizeof(frame)); memset(tiltSum, 0, sizeof(tiltSum));
            phase = 0; tiltCount = vibCount = 0; vibSquares = peak = 0; sampleAt = NowMs();
        }
        nextTick += step;
        if ((int32_t)(nextTick - osKernelGetTickCount()) > 0) osDelayUntil(nextTick);
        else { nextTick = osKernelGetTickCount(); osDelay(1); }
    }
}

static void WifiChanged(int state, WifiLinkedInfo *info)
{
    (void)info; g_connected = state == WIFI_STATE_AVALIABLE;
}
static void WifiTask(void *argument)
{
    (void)argument;
    WifiEvent event = {0}; event.OnWifiConnectionChanged = WifiChanged;
    RegisterWifiEvent(&event); EnableWifi();
    WifiDeviceConfig config = {0};
    snprintf(config.ssid, sizeof(config.ssid), "%s", BM_WIFI_SSID);
    snprintf(config.preSharedKey, sizeof(config.preSharedKey), "%s", BM_WIFI_PASSWORD);
    config.securityType = WIFI_SEC_TYPE_PSK;
    int networkId = -1;
    if (AddDeviceConfig(&config, &networkId) != WIFI_SUCCESS) { printf("[BM] invalid WiFi config\n"); return; }
    for (;;) {
        if (!g_connected) {
            Disconnect(); ConnectTo(networkId);
            for (int i = 0; i < 15 && !g_connected; ++i) DelayMs(1000);
        }
        struct netif *iface = netifapi_netif_find("wlan0");
        if (g_connected && iface) {
            netifapi_dhcp_start(iface);
            for (int i = 0; i < 15 && g_connected; ++i) {
                ip4_addr_t ip, mask, gateway;
                if (netifapi_netif_get_addr(iface, &ip, &mask, &gateway) == 0 && ip.addr != 0) {
                    char address[20]; ip4addr_ntoa_r(&ip, address, sizeof(address));
                    printf("[BM] %s http://%s:%d boot=%s\n", BM_DEVICE_ID, address, BM_HTTP_PORT, g_bootId); break;
                }
                DelayMs(1000);
            }
            while (g_connected) DelayMs(1000);
            netifapi_dhcp_stop(iface);
        }
        DelayMs(5000);
    }
}
static int SendAll(int fd, const char *data, size_t length)
{
    while (length) { int n = send(fd, data, length, 0); if (n <= 0) return 0; data += n; length -= (size_t)n; }
    return 1;
}
static int Header(int fd, int status, size_t size)
{
    char header[256];
    int n = snprintf(header, sizeof(header), "HTTP/1.1 %d %s\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: %u\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
        status, status == 200 ? "OK" : status == 202 ? "Accepted" : "Error", (unsigned int)size);
    return SendAll(fd, header, (size_t)n);
}
static void Reply(int fd, int status, const char *body)
{
    if (Header(fd, status, strlen(body))) SendAll(fd, body, strlen(body));
}
static int FrameJson(char *out, size_t size, const BmFrame *f)
{
    return snprintf(out, size,
        "{\"seq\":%lu,\"uptimeMs\":%llu,\"validMask\":%lu,\"calibrated\":%s,\"calibrationId\":%lu,"
        "\"crackVoltage\":%.5f,\"displacementMm\":%.4f,\"crackWidthMm\":%.4f,\"tiltPitchDeg\":%.4f,\"tiltRollDeg\":%.4f,"
        "\"vibrationRmsG\":%.5f,\"vibrationPeakG\":%.5f,\"temperatureC\":%.3f,\"humidityPct\":%.3f,"
        "\"deltaTemperatureC\":%.3f,\"deltaHumidityPct\":%.3f,\"levels\":[%d,%d,%d,%d,%d,%d,%d],"
        "\"eventSeq\":[%lu,%lu,%lu,%lu,%lu,%lu,%lu]}",
        (unsigned long)f->seq, (unsigned long long)f->uptimeMs, (unsigned long)f->validMask,
        f->calibrated ? "true" : "false", (unsigned long)f->calibrationId,
        f->crackVoltage, f->displacementMm, f->crackWidthMm, f->tiltPitchDeg, f->tiltRollDeg,
        f->vibrationRmsG, f->vibrationPeakG, f->temperatureC, f->humidityPct,
        f->deltaTemperatureC, f->deltaHumidityPct,
        f->levels[0],f->levels[1],f->levels[2],f->levels[3],f->levels[4],f->levels[5],f->levels[6],
        (unsigned long)f->eventSeq[0],(unsigned long)f->eventSeq[1],(unsigned long)f->eventSeq[2],
        (unsigned long)f->eventSeq[3],(unsigned long)f->eventSeq[4],(unsigned long)f->eventSeq[5],(unsigned long)f->eventSeq[6]);
}
static void Telemetry(int fd, const char *path)
{
    uint32_t after = 0; const char *query = strstr(path, "?after="); const char *boot = strstr(path, "&boot=");
    if (query && boot && strcmp(boot+6, g_bootId) == 0) after = (uint32_t)strtoul(query+7, NULL, 10);
    osMutexAcquire(g_lock, osWaitForever);
    unsigned int count = g_count;
    for (unsigned int i = 0; i < count; ++i) g_snapshot[i] = g_ring[(g_next + BM_HISTORY_SIZE - count + i) % BM_HISTORY_SIZE];
    int alarm = g_alarmOn, hardware = g_alarmHardwareOk, batteryValid = g_batteryValid, mv = g_batteryMv, percent = g_batteryPercent;
    int crackEnded = g_crackAlarmEnded; uint32_t endedSeq = g_crackEndedEventSeq;
    osMutexRelease(g_lock);
    unsigned int start = 0;
    while (start < count && g_snapshot[start].seq <= after) ++start;
    if (start == count && count) start = count - 1; /* always include latest for fresh UI instances */
    uint32_t seq = count ? g_snapshot[count-1].seq : 0, oldest = count ? g_snapshot[0].seq : 0;
    int gap = after > 0 && oldest > after + 1;
    WifiLinkedInfo linked = {0};
    int signalValid = GetLinkedInfo(&linked) == WIFI_SUCCESS && linked.rssi < 0 && linked.rssi >= -127;
    char prefix[768], line[1024];
    int n = snprintf(prefix, sizeof(prefix), "{\"protocol\":1,\"deviceId\":\"%s\",\"bootId\":\"%s\",\"uptimeMs\":%llu,\"seq\":%lu,\"oldestSeq\":%lu,\"gap\":%s,\"alarmOn\":%s,\"alarmHardwareOk\":%s,\"batteryValid\":%s,\"batteryMv\":%d,\"batteryPercent\":%d,\"crackAlarmEnded\":%s,\"crackEndedEventSeq\":%lu,\"requiredMask\":%u,\"signalValid\":%s,\"rssi\":%d,\"samples\":[",
        BM_DEVICE_ID, g_bootId, (unsigned long long)NowMs(), (unsigned long)seq, (unsigned long)oldest,
        gap ? "true" : "false", alarm ? "true" : "false", hardware ? "true" : "false", batteryValid ? "true" : "false", mv, percent,
        crackEnded ? "true" : "false", (unsigned long)endedSeq, (unsigned int)BM_VALID_ALL, signalValid ? "true" : "false", signalValid ? linked.rssi : 0);
    size_t length = (size_t)n + 2;
    for (unsigned int i = start; i < count; ++i) {
        int len = FrameJson(line, sizeof(line), &g_snapshot[i]);
        if (len <= 0 || (size_t)len >= sizeof(line)) { Reply(fd, 500, "{\"error\":\"serialization\"}"); return; }
        length += (size_t)len + (i > start ? 1 : 0);
    }
    if (!Header(fd, 200, length) || !SendAll(fd, prefix, (size_t)n)) return;
    for (unsigned int i = start; i < count; ++i) {
        if (i > start && !SendAll(fd, ",", 1)) return;
        int len = FrameJson(line, sizeof(line), &g_snapshot[i]); if (!SendAll(fd, line, (size_t)len)) return;
    }
    SendAll(fd, "]}", 2);
}
static int Authorized(const char *request)
{
    const char *line = strstr(request, "\r\n");
    while (line && line[2]) {
        line += 2;
        if (strncasecmp(line, "X-BM-Token:", 11) == 0) {
            const char *value = line+11; while (*value == ' ' || *value == '\t') ++value;
            const char *end = strstr(value, "\r\n"); if (!end) return 0;
            while (end > value && (end[-1] == ' ' || end[-1] == '\t')) --end;
            return (size_t)(end-value) == strlen(BM_CONTROL_TOKEN) && memcmp(value, BM_CONTROL_TOKEN, end-value) == 0;
        }
        line = strstr(line, "\r\n");
        if (line && line[2] == '\r') break;
    }
    return 0;
}
static void EndCrack(int fd, const char *path)
{
    char boot[17] = {0}; unsigned long baseline = 0, event = 0; int consumed = 0;
    int parsed = sscanf(path, "/api/v1/crack-alarm/end?boot=%16[0-9a-fA-F]&baseline=%lu&event=%lu%n",
        boot, &baseline, &event, &consumed);
    if (parsed != 3 || !consumed || path[consumed] || strlen(boot) != 16 ||
        baseline > UINT32_MAX || event > UINT32_MAX || strcmp(boot, g_bootId) != 0) {
        Reply(fd, 409, "{\"error\":\"boot or event identity mismatch\"}"); return;
    }
    osMutexAcquire(g_lock, osWaitForever);
    BmFrame *latest = g_count ? &g_ring[(g_next + BM_HISTORY_SIZE - 1) % BM_HISTORY_SIZE] : NULL;
    int valid = latest && NowMs() - latest->uptimeMs <= 3000 && BmCrackCanEnd(latest, (uint32_t)baseline, (uint32_t)event);
    if (valid) g_crackEndedEventSeq = (uint32_t)event;
    osMutexRelease(g_lock);
    Reply(fd, valid ? 202 : 409, valid ? "{\"accepted\":true}" : "{\"error\":\"crack event changed or sensor invalid\"}");
}
static void Handle(int fd)
{
    char request[2048] = {0}; size_t used = 0;
    while (used < sizeof(request)-1 && !strstr(request, "\r\n\r\n")) {
        int n = recv(fd, request+used, sizeof(request)-1-used, 0); if (n <= 0) return;
        used += (size_t)n; request[used] = 0;
    }
    if (!strstr(request, "\r\n\r\n")) { Reply(fd, 413, "{\"error\":\"headers too large\"}"); return; }
    char method[8], path[160];
    if (sscanf(request, "%7s %159s", method, path) != 2) { Reply(fd, 400, "{}"); return; }
    if (strcmp(method,"GET") == 0 && (strncmp(path,"/api/v1/telemetry?",18) == 0 || strcmp(path,"/api/v1/telemetry") == 0)) { Telemetry(fd, path); return; }
    if (strcmp(method,"POST") == 0) {
        if (!Authorized(request)) { Reply(fd,401,"{\"error\":\"invalid token\"}"); return; }
        if (strncmp(path,"/api/v1/crack-alarm/end?",24) == 0) { EndCrack(fd, path); return; }
        if (strcmp(path,"/api/v1/calibrate") == 0) {
            osMutexAcquire(g_lock, osWaitForever);
            int stable = g_stable; if (stable >= 3) g_calRequest = 1;
            osMutexRelease(g_lock);
            Reply(fd, stable >= 3 ? 202 : 409, stable >= 3 ? "{\"accepted\":true}" : "{\"error\":\"all sensors must be valid and still for 3 windows\"}"); return;
        }
        if (strcmp(path,"/api/v1/alarm-test") == 0) {
            osMutexAcquire(g_lock, osWaitForever); g_testRequest = 1; osMutexRelease(g_lock);
            Reply(fd,202,"{\"accepted\":true}"); return;
        }
    }
    Reply(fd,404,"{\"error\":\"unknown endpoint\"}");
}
static void HttpTask(void *argument)
{
    (void)argument;
    for (;;) {
        int listener = socket(AF_INET, SOCK_STREAM, 0);
        if (listener < 0) { DelayMs(1000); continue; }
        int yes = 1; setsockopt(listener, SOL_SOCKET, SO_REUSEADDR, &yes, sizeof(yes));
        struct sockaddr_in address = {0}; address.sin_family = AF_INET;
        address.sin_port = htons(BM_HTTP_PORT); address.sin_addr.s_addr = htonl(INADDR_ANY);
        if (bind(listener,(struct sockaddr *)&address,sizeof(address)) < 0 || listen(listener,3) < 0) {
            close(listener); DelayMs(1000); continue;
        }
        for (;;) {
            int client = accept(listener,NULL,NULL);
            if (client < 0) { DelayMs(100); continue; }
            struct timeval timeout = {.tv_sec=2,.tv_usec=0};
            setsockopt(client,SOL_SOCKET,SO_RCVTIMEO,&timeout,sizeof(timeout));
            setsockopt(client,SOL_SOCKET,SO_SNDTIMEO,&timeout,sizeof(timeout));
            Handle(client); close(client);
        }
    }
}
static void BuildingMonitorInit(void)
{
    hi_u32 random[2];
    if (hi_cipher_trng_get_random(&random[0]) != 0 || hi_cipher_trng_get_random(&random[1]) != 0) {
        printf("[BM] TRNG unavailable, cannot establish boot identity\n"); return;
    }
    snprintf(g_bootId,sizeof(g_bootId),"%08lx%08lx",(unsigned long)random[0],(unsigned long)random[1]);
    g_lock = osMutexNew(NULL); if (!g_lock) return;
    osThreadAttr_t sensor = {.name="bm-sensor",.stack_size=6144,.priority=osPriorityAboveNormal};
    osThreadAttr_t wifi = {.name="bm-wifi",.stack_size=6144,.priority=osPriorityNormal};
    osThreadAttr_t http = {.name="bm-http",.stack_size=8192,.priority=osPriorityBelowNormal};
    if (!osThreadNew(SensorTask,NULL,&sensor) || !osThreadNew(WifiTask,NULL,&wifi) || !osThreadNew(HttpTask,NULL,&http))
        printf("[BM] task creation FAILED\n");
}
SYS_RUN(BuildingMonitorInit);

