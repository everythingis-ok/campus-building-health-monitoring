#include <assert.h>
#include <stdio.h>
#include "bm_register_read.h"

static int writeOk, readOk, writes, reads;
static int FakeWrite(uint8_t address, uint8_t *data, unsigned int size)
{
    ++writes;
    assert(address == 0x68 && size == 1 && data[0] == 0x75);
    return writeOk;
}
static int FakeRead(uint8_t address, uint8_t *data, unsigned int size)
{
    ++reads;
    assert(address == 0x68 && size == 1);
    data[0] = 0x68; /* A driver may modify its buffer before reporting failure. */
    return readOk;
}
int main(void)
{
    uint8_t who = 0x68;
    writeOk = 0; readOk = 1;
    assert(!BmReadRegister(0x68, 0x75, &who, 1, FakeWrite, FakeRead));
    assert(writes == 1 && reads == 0 && who == 0);
    writeOk = 1; readOk = 0;
    assert(!BmReadRegister(0x68, 0x75, &who, 1, FakeWrite, FakeRead));
    assert(writes == 2 && reads == 1 && who == 0);
    readOk = 1;
    assert(BmReadRegister(0x68, 0x75, &who, 1, FakeWrite, FakeRead));
    assert(writes == 3 && reads == 2 && who == 0x68);
    puts("PASS: register-pointer write errors skip reads; read errors invalidate data; success preserves chip identity");
    return 0;
}
