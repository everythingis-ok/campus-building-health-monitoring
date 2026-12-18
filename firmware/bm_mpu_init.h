#ifndef BM_MPU_INIT_H
#define BM_MPU_INIT_H

#include <stdint.h>

typedef int (*BmMpuReadReg)(uint8_t address, uint8_t reg, uint8_t *data, unsigned int size);
typedef int (*BmMpuWriteReg)(uint8_t address, uint8_t reg, uint8_t value);

/* MPU6050 WHO_AM_I=0x68; MPU6500 WHO_AM_I=0x70. Both can occupy
 * bus address 0x68 or 0x69. Keep unknown identities rejected.
 * Returns 0=read failure, 1=unknown ID, 2=config failure, 3=ready.
 * Caller waits at least 30ms for accelerometer startup before sampling. */
static inline int BmMpuInitRegisters(uint8_t address, BmMpuReadReg read,
    BmMpuWriteReg write, int *identity)
{
    uint8_t who = 0, value = 0;
    *identity = -1;
    if (!read(address, 0x75, &who, 1)) return 0;
    *identity = who;
    if (who != 0x68 && who != 0x70) return 1;
    if (!write(address, 0x6B, 0x01) || !write(address, 0x6C, 0x00) ||
        !write(address, 0x1C, 0x08) || !write(address, 0x1A, 0x03) ||
        !write(address, 0x19, 9)) return 2;
    /* MPU6500 has a separate accelerometer DLPF register. Use filter3
     * with FCHOICE_B=0 and the same +/-4g scale (8192 LSB/g). */
    if (who == 0x70 && !write(address, 0x1D, 0x03)) return 2;
    if (!read(address, 0x1C, &value, 1) || (value & 0x18) != 0x08) return 2;
    if (who == 0x70 && (!read(address, 0x1D, &value, 1) || (value & 0x0F) != 0x03)) return 2;
    return 3;
}

#endif
