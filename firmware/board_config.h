#ifndef BM_BOARD_CONFIG_H
#define BM_BOARD_CONFIG_H

/* FS-Hi3861 complete baseboard. All I2C addresses below are 7-bit. */
#define BM_DEVICE_ID "BM-001"
#define BM_WIFI_SSID "YOUR_WIFI_SSID"
#define BM_WIFI_PASSWORD "YOUR_WIFI_PASSWORD"
#define BM_HTTP_PORT 8080
/* Change this for each demonstration network; same value in the app. */
#define BM_CONTROL_TOKEN "CHANGE_ME_BOARD_CONTROL_TOKEN"
#define BM_HISTORY_SIZE 60

/* ------------------------------------------------------------------ *
 * External sensors.  The FS-Hi3861 baseboard does NOT carry the
 * MPU6050 or ADS1115 -- they must be wired in externally.  Keep each
 * switch at 0 until the sensor is physically connected: the matching
 * metric is then skipped and is not treated as a fault.
 * ------------------------------------------------------------------ */
#ifndef BM_ENABLE_CRACK
#define BM_ENABLE_CRACK 0    /* ADS1115 A0 crack displacement pot  */
#endif
#ifndef BM_ENABLE_TILT
#define BM_ENABLE_TILT  0    /* MPU6050 tilt sensor @0x68          */
#endif
#ifndef BM_ENABLE_VIB
#define BM_ENABLE_VIB   0    /* MPU6050 vibration sensor @0x69     */
#endif
#define BM_BATTERY_ENABLED 0 /* ADS1115 A1 battery divider         */

#define BM_HAS_MPU (BM_ENABLE_TILT || BM_ENABLE_VIB)
#define BM_HAS_ADS (BM_ENABLE_CRACK || BM_BATTERY_ENABLED)

#define BM_MPU_TILT_ADDR 0x68
#define BM_MPU_VIB_ADDR  0x69
#define BM_ADS_ADDR      0x48
#define BM_SHT_ADDR      0x40
#define BM_PCF_ADDR      0x21
/* SDK BSP v4.2: P1/P2 active LOW; some older boards use active HIGH P1. */
#define BM_BUZZER_ACTIVE_LOW 1

/* validMask bits: crack=1, tilt=2, vibration=4, temperature=8, humidity=16. */
#define BM_VALID_CRACK  (BM_ENABLE_CRACK ? 0x01 : 0)
#define BM_VALID_TILT   (BM_ENABLE_TILT  ? 0x02 : 0)
#define BM_VALID_VIB    (BM_ENABLE_VIB   ? 0x04 : 0)
#define BM_VALID_TEMP   0x08
#define BM_VALID_HUM    0x10
/* Every sensor this build expects valid (for "all OK" / calibration). */
#define BM_VALID_ALL    (BM_VALID_CRACK | BM_VALID_TILT | BM_VALID_VIB | BM_VALID_TEMP | BM_VALID_HUM)
/* Fusion needs crack + tilt + temperature + humidity (vibration optional). */
#define BM_VALID_FUSION (BM_VALID_CRACK | BM_VALID_TILT | BM_VALID_TEMP | BM_VALID_HUM)

/* Potentiometer endpoints: measure A0 voltage and actual stroke before use. */
#define BM_CRACK_V0 0.0f
#define BM_CRACK_V1 3.3f
#define BM_STROKE_MM 100.0f
/* Crack gauge/ruler reading at the installation baseline. */
#define BM_INITIAL_CRACK_MM 0.0f
/* +1 if voltage rises when the crack opens, otherwise -1. */
#define BM_CRACK_DIRECTION 1.0f
/* ADS A1 battery sensing is disabled until a divider is physically installed. */
#define BM_BATTERY_DIVIDER 2.0f
#define BM_BATTERY_EMPTY_MV 3300
#define BM_BATTERY_FULL_MV 4200

#endif
