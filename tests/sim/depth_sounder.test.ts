import { describe, expect, it } from 'vitest';
import {
  DepthSounderModel,
  resolveSounderScaleFt,
} from '@shipsim/sim-core/sim/nav/DepthSounderModel';
import { DepthField, type BathymetryManifest } from '@shipsim/sim-core/sim/bathymetry/DepthField';
import { Geo } from '@shipsim/sim-core/sim/world/Geo';
import { FOOT } from '@shipsim/sim-core/shared/units';

function makeShoalDepthField(originLat: number, originLon: number): DepthField {
  // 20x20 grid centered around origin, ~100 m cell spacing (dLat ≈ 0.0009 deg)
  const rows = 20;
  const cols = 20;
  const dLat = 0.0009;
  const dLon = 0.0012;
  const ulLat = originLat + ((rows - 1) / 2) * dLat;
  const ulLon = originLon - ((cols - 1) / 2) * dLon;
  const manifest: BathymetryManifest = {
    lake: 'testshoal',
    datum: 'IGLD85',
    ulLat,
    ulLon,
    dLat,
    dLon,
    rows,
    cols,
    tileSize: 20,
    tileRows: 1,
    tileCols: 1,
    elevationScale: 0.1,
    nodata: -32768,
    minElevation: -25,
    maxElevation: 5,
  };
  const data = new Int16Array(rows * cols);
  // South half (rows >= 10) is deep (-20.0 m -> 20 m depth).
  // Going north (smaller row index): rises to shoal (-6.0 m -> 6 m depth at row 7..8), dry land (+2.0 m at row <= 6).
  for (let r = 0; r < rows; r++) {
    let elevTenths = -200;
    if (r <= 6) {
      elevTenths = 20; // dry land (+2.0 m)
    } else if (r <= 8) {
      elevTenths = -60; // 6.0 m depth shoal
    } else if (r === 9) {
      elevTenths = -120; // 12.0 m transition
    }
    for (let c = 0; c < cols; c++) {
      data[r * cols + c] = elevTenths;
    }
  }
  const df = new DepthField(manifest);
  df.setTile(0, 0, data);
  return df;
}

describe('DepthSounderModel', () => {
  it('records samples on 1.0 s simTime cadence across 1x and 16x, caps at 180, and clears on rewind', () => {
    const model = new DepthSounderModel();

    // 1x cadence: 0.0, 0.4, 0.9 do not add beyond initial sample; 1.0 adds second
    let snap = model.update({ simTime: 0, depthM: 18, draftM: 6, squatM: 0.2, ukcM: 11.8, isGrounded: false });
    expect(snap.samples).toHaveLength(1);
    snap = model.update({ simTime: 0.4, depthM: 17.5, draftM: 6, squatM: 0.2, ukcM: 11.3, isGrounded: false });
    expect(snap.samples).toHaveLength(1);
    snap = model.update({ simTime: 0.99, depthM: 17, draftM: 6, squatM: 0.2, ukcM: 10.8, isGrounded: false });
    expect(snap.samples).toHaveLength(1);
    snap = model.update({ simTime: 1.0, depthM: 16.5, draftM: 6, squatM: 0.2, ukcM: 10.3, isGrounded: false });
    expect(snap.samples).toHaveLength(2);

    // 16x jump adds one sample per update call meeting >= 1.0 s interval and caps at 180
    for (let i = 1; i <= 200; i++) {
      snap = model.update({
        simTime: 1.0 + i * 1.5,
        depthM: 15,
        draftM: 6,
        squatM: 0.2,
        ukcM: 8.8,
        isGrounded: false,
      });
    }
    expect(snap.samples).toHaveLength(180);
    expect(snap.samples[0]!.simTime).toBeCloseTo(32.5, 4);
    expect(snap.samples[179]!.simTime).toBeCloseTo(301.0, 4);

    // Rewind auto-clear
    snap = model.update({ simTime: 0.2, depthM: 20, draftM: 6, squatM: 0, ukcM: 14, isGrounded: false });
    expect(snap.samples).toHaveLength(1);
    expect(snap.samples[0]!.simTime).toBeCloseTo(0.2, 4);
  });

  it('auto-ranges across 30/60/120/300 ft scales with downward hysteresis and manual override', () => {
    expect(resolveSounderScaleFt('auto', 20, 60)).toBe(30);
    expect(resolveSounderScaleFt('auto', 28, 30)).toBe(60);
    expect(resolveSounderScaleFt('auto', 55, 60)).toBe(120);
    expect(resolveSounderScaleFt('auto', 110, 120)).toBe(300);
    expect(resolveSounderScaleFt('auto', 290, 300)).toBe(300);

    // Downward hysteresis holds previous scale when depth is still >= 72% of prev scale
    expect(resolveSounderScaleFt('auto', 44, 60)).toBe(60);
    expect(resolveSounderScaleFt('auto', 90, 120)).toBe(120);

    // Manual override bypasses auto logic
    expect(resolveSounderScaleFt(30, 180, 300)).toBe(30);
    expect(resolveSounderScaleFt(300, 15, 30)).toBe(300);

    const model = new DepthSounderModel();
    expect(model.cycleRangeMode()).toBe(30);
    expect(model.cycleRangeMode()).toBe(60);
    expect(model.cycleRangeMode()).toBe(120);
    expect(model.cycleRangeMode()).toBe(300);
    expect(model.cycleRangeMode()).toBe('auto');
  });

  it('drives UKC alarm FSM with +0.35 m hysteresis, ack silencing, re-arming, and grounded state', () => {
    const model = new DepthSounderModel();
    model.setAlarmThresholdFt(3); // 0.9144 m
    const threshM = 3 * FOOT;

    // Clear in deep water
    let s = model.update({ simTime: 0, depthM: 12, draftM: 6, squatM: 0, ukcM: 6, isGrounded: false });
    expect(s.alarmState).toBe('clear');
    expect(s.unackedAlarm).toBe(false);
    expect(s.alarmJustTriggered).toBe(false);

    // Caution band (<= 1.75 * threshM)
    s = model.update({ simTime: 1, depthM: 7.4, draftM: 6, squatM: 0, ukcM: threshM * 1.4, isGrounded: false });
    expect(s.alarmState).toBe('caution');
    expect(s.unackedAlarm).toBe(false);

    // Drop into alarm
    s = model.update({ simTime: 2, depthM: 6.8, draftM: 6, squatM: 0, ukcM: threshM - 0.1, isGrounded: false });
    expect(s.alarmState).toBe('alarm');
    expect(s.unackedAlarm).toBe(true);
    expect(s.alarmJustTriggered).toBe(true);

    // Staying in alarm does not re-fire alarmJustTriggered
    s = model.update({ simTime: 3, depthM: 6.8, draftM: 6, squatM: 0, ukcM: threshM - 0.1, isGrounded: false });
    expect(s.alarmJustTriggered).toBe(false);
    expect(s.unackedAlarm).toBe(true);

    // Hysteresis keeps alarm active until ukc > threshM + 0.35 m
    s = model.update({ simTime: 4, depthM: 7.1, draftM: 6, squatM: 0, ukcM: threshM + 0.25, isGrounded: false });
    expect(s.alarmState).toBe('alarm');

    // Ack silences while remaining in alarm
    model.ackAlarm();
    s = model.update({ simTime: 5, depthM: 7.1, draftM: 6, squatM: 0, ukcM: threshM + 0.25, isGrounded: false });
    expect(s.alarmState).toBe('alarm');
    expect(s.alarmAcked).toBe(true);
    expect(s.unackedAlarm).toBe(false);

    // Exiting hysteresis clears and re-arms alarm
    s = model.update({ simTime: 6, depthM: 12, draftM: 6, squatM: 0, ukcM: 6, isGrounded: false });
    expect(s.alarmState).toBe('clear');
    expect(s.alarmAcked).toBe(false);

    // Grounded triggers fresh alarm edge
    s = model.update({ simTime: 7, depthM: 5.5, draftM: 6, squatM: 0.2, ukcM: -0.7, isGrounded: true });
    expect(s.alarmState).toBe('grounded');
    expect(s.unackedAlarm).toBe(true);
    expect(s.alarmJustTriggered).toBe(true);

    // Step alarm threshold presets
    expect(model.stepAlarmThreshold(1)).toBe(5);
    expect(model.stepAlarmThreshold(1)).toBe(8);
    expect(model.stepAlarmThreshold(-1)).toBe(5);
  });

  it('samples forward-looking DepthField profile ahead of bow, clamps dry land to 0, and raises caution', () => {
    const origin = { lat: 46.8, lon: -84.6 };
    const geo = new Geo(origin);
    const df = makeShoalDepthField(origin.lat, origin.lon);
    const model = new DepthSounderModel();
    model.setAlarmThresholdFt(3);

    // Vessel is in row ~11 (deep water, 20 m depth) heading due North (headingRad = 0)
    // With lengthM = 150, bow is at +75 m north; ahead profile extends max(200, 150*1.6)=240 m to +315 m north.
    // Rows 8..6 are ~200..400 m north of origin, so starting at east=0, north=-50 hits the 6 m shoal and dry land!
    const snap = model.update({
      simTime: 10,
      depthM: 20,
      draftM: 6.5,
      squatM: 0.3,
      ukcM: 13.2,
      isGrounded: false,
      east: 0,
      north: -50,
      headingRad: 0,
      lengthM: 150,
      waterLevelM: 0,
      depthField: df,
      geo,
    });

    expect(snap.forwardProfile).toHaveLength(8);
    expect(snap.minAheadDepthM).not.toBeNull();
    expect(snap.minAheadDepthM!).toBeLessThan(snap.keelM + 3 * FOOT);
    expect(snap.forwardProfile.every((p) => p.depthM === null || p.depthM >= 0)).toBe(true);
    expect(snap.alarmState).toBe('caution');
  });
});
