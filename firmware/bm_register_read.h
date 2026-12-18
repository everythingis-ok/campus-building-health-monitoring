#ifndef BM_REGISTER_READ_H
#define BM_REGISTER_READ_H

#include <stdint.h>
#include <string.h>

typedef int (*BmRegisterTransfer)(uint8_t address, uint8_t *data, unsigned int size);

/* MPU6050/ADS1115 retain the register pointer across STOP. The bundled
 * Hi3861 SDK's writeread wrapper discards the bus transfer error; separate
 * write/read operations propagate their real status instead. */
static inline int BmReadRegister(uint8_t address, uint8_t reg, uint8_t *data,
    unsigned int size, BmRegisterTransfer write, BmRegisterTransfer read)
{
    memset(data, 0, size);
    if (!write(address, &reg, 1)) return 0;
    if (read(address, data, size)) return 1;
    memset(data, 0, size);
    return 0;
}

#endif
