#include <assert.h>
#include <math.h>
#include <stdio.h>
#include <string.h>
#include "monitor_core.h"

static BmFrame normal(uint32_t seq)
{
    BmFrame f = {0}; f.seq=seq; f.validMask=31; f.displacementMm=20;
    f.tiltPitchDeg=2; f.tiltRollDeg=179; f.temperatureC=25; f.humidityPct=50;
    return f;
}
static void eval(BmCore *c, BmFrame *f, uint32_t seq, float delta)
{
    *f=normal(seq); f->displacementMm+=delta; BmEvaluate(c,f);
}
int main(void)
{
    BmCore c; BmFrame f; BmInit(&c); f=normal(1);
    f.validMask=15; assert(BmCalibrate(&c,&f)==-1);
    f=normal(1); f.vibrationRmsG=.1f; assert(BmCalibrate(&c,&f)==-1);
    f=normal(1); assert(BmCalibrate(&c,&f)==0);
    eval(&c,&f,2,-.6f); assert(f.levels[0]==0);
    eval(&c,&f,3,-1.1f); assert(f.levels[0]==0);
    eval(&c,&f,4,-.6f); assert(f.levels[0]==1); assert(f.eventSeq[0]==4);
    eval(&c,&f,5,2.2f); eval(&c,&f,6,2.2f); eval(&c,&f,7,2.2f);
    assert(f.levels[0]==3 && f.eventSeq[0]==7);
    for (int i=8;i<12;i++) eval(&c,&f,i,0);
    assert(f.levels[0]==3); eval(&c,&f,12,0); assert(f.levels[0]==0);
    /* Loss of a sensor must never count as structural recovery. */
    for (int i=13;i<16;i++) eval(&c,&f,i,2.2f);
    for (int i=16;i<25;i++) { f=normal(i); f.validMask=30; BmEvaluate(&c,&f); }
    assert(f.levels[0]==3 && f.levels[6]==1);
    /* A missing sample interrupts consecutive threshold confirmation. */
    f=normal(25); assert(BmCalibrate(&c,&f)==0);
    eval(&c,&f,26,1.1f); eval(&c,&f,27,1.1f);
    f=normal(28); f.validMask=30; BmEvaluate(&c,&f);
    eval(&c,&f,29,1.1f); assert(f.levels[0]==0);
    eval(&c,&f,30,1.1f); assert(f.levels[0]==0);
    eval(&c,&f,31,1.1f); assert(f.levels[0]==2);
    /* Composite alert requires structural + environmental variation. */
    for (int i=32;i<35;i++) { f=normal(i); f.displacementMm+=1.1f; f.temperatureC+=5.1f; BmEvaluate(&c,&f); }
    assert(f.levels[5]==2 && f.levels[3]==2);
    f=normal(35); f.tiltRollDeg=-179; BmEvaluate(&c,&f); assert(fabsf(f.tiltRollDeg-2)<.001f);
    assert(fabsf(BmDisplacement(1.65f,0,3.3f,100)-50)<.0001f);
    assert(isnan(BmDisplacement(1,1,1,100)));
    assert(fabsf(BmAtan2(1,0)-1.570796327f)<1e-6f);
    assert(fabsf(BmAtan2(-1,-1)+2.35619449f)<1e-6f);
    uint8_t sample[2]={0x68,0x3A}; assert(BmShtCrc(sample,2)==0x7C);
    /* End exactly one crack event, preserving real levels and all other alarms. */
    BmInit(&c); f=normal(1); assert(BmCalibrate(&c,&f)==0);
    for (int i=2;i<=4;i++) eval(&c,&f,i,1.2f);
    f.calibrationId=1;
    uint32_t ended=f.eventSeq[0];
    assert(BmCrackCanEnd(&f,1,ended));
    assert(!BmCrackCanEnd(&f,2,ended));
    assert(!BmCrackCanEnd(&f,1,ended+1));
    assert(BmAudibleLevel(&f,ended)==0 && f.levels[0]==2);
    f.levels[1]=3; assert(BmAudibleLevel(&f,ended)==3); f.levels[1]=0;
    for (int i=5;i<=7;i++) eval(&c,&f,i,2.2f);
    assert(f.eventSeq[0]!=ended && BmAudibleLevel(&f,ended)==3);
    for (int i=8;i<=12;i++) eval(&c,&f,i,0);
    assert(f.levels[0]==0);
    for (int i=13;i<=15;i++) eval(&c,&f,i,1.2f);
    assert(f.eventSeq[0]!=ended && BmAudibleLevel(&f,ended)==2);
    f.validMask=30; assert(!BmCrackCanEnd(&f,0,f.eventSeq[0]));
    puts("PASS: core thresholds, recovery, sensor loss, CRC, fusion, event-scoped crack end, independent alarms, escalation and recurrence");
    return 0;
}
