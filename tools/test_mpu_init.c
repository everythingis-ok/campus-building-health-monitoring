#include <assert.h>
#include <stdio.h>
#include <string.h>
#include "bm_mpu_init.h"

static uint8_t regs[256], busAddress, chipId;
static int failRead, failWriteReg, ignoreRangeWrite, dlpfWrites, writes;
static int FakeRead(uint8_t address, uint8_t reg, uint8_t *data, unsigned int size)
{
    assert(address == busAddress && size == 1);
    if (failRead) return 0;
    data[0] = reg == 0x75 ? chipId : regs[reg];
    return 1;
}
static int FakeWrite(uint8_t address, uint8_t reg, uint8_t value)
{
    assert(address == busAddress);
    ++writes;
    if (reg == failWriteReg) return 0;
    if (reg == 0x1D) ++dlpfWrites;
    if (!(ignoreRangeWrite && reg == 0x1C)) regs[reg] = value;
    return 1;
}
static void Reset(uint8_t identity, uint8_t address)
{
    memset(regs, 0, sizeof(regs)); chipId = identity; busAddress = address;
    failRead = ignoreRangeWrite = dlpfWrites = writes = 0; failWriteReg = -1;
}
int main(void)
{
    int who = -1;
    for (int address = 0x68; address <= 0x69; ++address) {
        Reset(0x68, (uint8_t)address);
        assert(BmMpuInitRegisters(busAddress, FakeRead, FakeWrite, &who) == 3);
        assert(who == 0x68 && regs[0x1C] == 8 && regs[0x19] == 9 && dlpfWrites == 0);
        Reset(0x70, (uint8_t)address);
        assert(BmMpuInitRegisters(busAddress, FakeRead, FakeWrite, &who) == 3);
        assert(who == 0x70 && regs[0x1C] == 8 && regs[0x1D] == 3 && dlpfWrites == 1);
    }
    Reset(0x71, 0x68);
    assert(BmMpuInitRegisters(busAddress, FakeRead, FakeWrite, &who) == 1 && writes == 0);
    Reset(0x70, 0x68); failRead = 1;
    assert(BmMpuInitRegisters(busAddress, FakeRead, FakeWrite, &who) == 0 && who == -1 && writes == 0);
    Reset(0x70, 0x68); failWriteReg = 0x1D;
    assert(BmMpuInitRegisters(busAddress, FakeRead, FakeWrite, &who) == 2);
    Reset(0x68, 0x68); ignoreRangeWrite = 1;
    assert(BmMpuInitRegisters(busAddress, FakeRead, FakeWrite, &who) == 2);
    puts("PASS: MPU6050 and MPU6500 at both bus addresses; model-specific DLPF; unknown IDs rejected; transfer and range verification failures rejected");
    return 0;
}
