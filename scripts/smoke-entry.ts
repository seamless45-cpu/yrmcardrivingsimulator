// Exercises the Simulation controller end-to-end with headless renderer stubs.
import { Simulation } from "../src/sim/Simulation";
import { VEHICLES, getVehicle } from "../src/sim/vehicles";
import { STREET_LAMP_SPECS } from "../src/sim/lamps";
import type { Weather } from "../src/sim/Simulation";

export async function runSmoke(): Promise<boolean> {
  let failures = 0;
  const errors: string[] = [];
  const step = (name: string, fn: () => void) => {
    try {
      fn();
      console.log(`  ok   ${name}`);
    } catch (err) {
      failures++;
      errors.push(`${name}: ${(err as Error).stack ?? err}`);
      console.log(`  FAIL ${name}: ${(err as Error).message}`);
    }
  };

  const container = {
    clientWidth: 1280,
    clientHeight: 720,
    appendChild() {},
    style: {},
  } as unknown as HTMLElement;

  let sim!: Simulation;
  step("construct Simulation", () => {
    sim = new Simulation(container);
  });

  step("start + generate world", () => {
    sim.start();
  });

  const frame = (sim.renderer as unknown as { __loop: ((t: number) => void) | null }).__loop;
  if (!frame) {
    console.log("FAIL animation loop was not registered");
    return false;
  }

  let t = 1000;
  step("run 120 frames (drive + look + lamp stepping)", () => {
    for (let i = 0; i < 120; i++) {
      t += 16;
      frame(t);
    }
  });

  const key = (code: string) =>
    (sim as unknown as { onKeyDown: (e: unknown) => void }).onKeyDown({
      code,
      target: { tagName: "CANVAS" },
      preventDefault() {},
    });
  const keyUp = (code: string) =>
    (sim as unknown as { onKeyUp: (e: unknown) => void }).onKeyUp({ code });

  step("keyboard: throttle/steer + hotkeys", () => {
    key("KeyW");
    key("KeyD");
    for (let i = 0; i < 30; i++) {
      t += 16;
      frame(t);
    }
    keyUp("KeyW");
    keyUp("KeyD");
    key("KeyL");
    key("KeyL");
    key("KeyG");
    keyUp("KeyG");
    key("KeyF");
    key("KeyQ");
    key("KeyE");
    key("KeyH");
    key("KeyC");
    key("KeyV");
    key("KeyI");
    key("KeyX");
    key("KeyK");
    key("KeyK");
    key("BracketRight");
    key("BracketLeft");
  });

  step("time scales & fast-forward", () => {
    sim.setTimeScale(600);
    for (let i = 0; i < 30; i++) {
      t += 16;
      frame(t);
    }
    sim.setTimeScale(1);
    sim.stepMinutes(15);
    sim.advanceHours(3);
    sim.advanceDays(30);
  });

  step("weather modes", () => {
    for (const w of ["clear", "cloudy", "rain", "fog"] as Weather[]) {
      sim.setWeather(w);
      for (let i = 0; i < 10; i++) {
        t += 16;
        frame(t);
      }
    }
    sim.setWeather("clear");
  });

  step("garage: cycle all vehicles", () => {
    for (const v of VEHICLES) {
      sim.setVehicle(v.id);
      for (let i = 0; i < 6; i++) {
        t += 16;
        frame(t);
      }
    }
    sim.setVehicle("ev-2020");
  });

  step("camera views", () => {
    for (let i = 0; i < 6; i++) sim.cycleCamera();
    for (let i = 0; i < 6; i++) {
      t += 16;
      frame(t);
    }
  });

  step("aiming wall teleport + respawn", () => {
    sim.toggleAimingWall();
    for (let i = 0; i < 10; i++) {
      t += 16;
      frame(t);
    }
    sim.toggleAimingWall();
    sim.respawnOnRoad();
  });

  step("streetlight editor: place / select / rotate / move / duplicate / remove", () => {
    sim.setPlacementMode(STREET_LAMP_SPECS.length ? "led" : "hps", "single-long");
    sim.placeStreetlight(20, 20);
    const id = sim.selectedLampId!;
    sim.selectLamp(id);
    sim.rotateSelected(0.4);
    sim.startMoveSelected();
    sim.startMoveSelected();
    sim.duplicateSelected();
    sim.driveToSelectedLamp();
    sim.removeSelected();
    sim.setPlacementMode(null);
  });

  step("schedules & groups", () => {
    const groups = sim.getLampGroups();
    if (groups.length) sim.setGroupSchedule(groups[0], { mode: "always", onTime: "18:00", offTime: "06:00", manualOn: true });
    sim.setGroupSchedule("*", { mode: "dusk_dawn", onTime: "18:00", offTime: "06:00", manualOn: false });
  });

  step("maintenance rows + service actions", () => {
    const rows = sim.maintenanceRows("all");
    if (rows.length === 0) throw new Error("expected maintenance rows");
    sim.replaceLamp(rows[0], "lamp");
    if (rows[1]) sim.replaceLamp(rows[1], "electronics");
    if (rows[2]) sim.replaceLamp(rows[2], "assembly");
    sim.replaceAllFailed();
    sim.lampCounts();
  });

  step("gears & drive controls", () => {
    sim.trySetGear("R");
    sim.trySetGear("P");
    sim.setHandbrake(true);
    sim.setAutoReverse(false);
    sim.setTouchControl("throttle", 1);
    for (let i = 0; i < 20; i++) {
      t += 16;
      frame(t);
    }
    sim.setTouchControl("throttle", 0);
    sim.setTouchControl("steerLeft", 1);
    sim.setTouchControl("steerLeft", 0);
    sim.setEngineRunning(false);
    sim.setEngineRunning(true);
  });

  step("physics rework: powertrain & tyres", () => {
    sim.setHandbrake(false);
    sim.trySetGear("N");
    sim.setEngineRunning(true);
    sim.setTouchControl("throttle", 1);
    for (let i = 0; i < 20; i++) {
      t += 16;
      frame(t);
    }
    sim.setTouchControl("throttle", 0);
    const rev = sim.getSnapshot();
    if (rev.rpm <= 850) throw new Error(`engine did not free-rev in N (rpm ${rev.rpm})`);
    sim.trySetGear("D");
    sim.setTouchControl("throttle", 1);
    for (let i = 0; i < 260; i++) {
      t += 16;
      frame(t);
    }
    sim.setTouchControl("throttle", 0);
    const drive = sim.getSnapshot();
    if (drive.speedKmh <= 5) throw new Error(`car did not accelerate under throttle (${drive.speedKmh} km/h)`);
    if (drive.gearIndex < 1) throw new Error("gearbox never engaged a forward gear");
    sim.setTouchControl("brake", 1);
    for (let i = 0; i < 120; i++) {
      t += 16;
      frame(t);
    }
    sim.setTouchControl("brake", 0);
    const stopped = sim.getSnapshot();
    if (stopped.speedKmh >= drive.speedKmh) throw new Error("brakes did not slow the car");
  });

  step("horn: press + release", () => {
    sim.setHorn(true);
    if (!sim.getSnapshot().hornOn) throw new Error("horn did not engage");
    sim.setHorn(false);
    if (sim.getSnapshot().hornOn) throw new Error("horn did not release");
  });

  step("horn wear accumulates + service restores", () => {
    sim.setHorn(true);
    for (let i = 0; i < 40; i++) {
      t += 16;
      frame(t);
    }
    const worn = sim.getSnapshot().hornWear;
    if (!(worn > 0)) throw new Error("horn wear did not accumulate");
    sim.setHorn(false);
    sim.serviceHorn();
    if (sim.getSnapshot().hornWear !== 0) throw new Error("serviceHorn did not restore");
  });

  step("fleet: 28 factory models, unique horn sets", () => {
    if (VEHICLES.length !== 28) throw new Error(`expected 28 vehicles, got ${VEHICLES.length}`);
    const ids = new Set(VEHICLES.map((v) => v.id));
    if (ids.size !== 28) throw new Error("duplicate vehicle ids");
    const labels = new Set(
      VEHICLES.map((v) => {
        const units = getVehicle(v.id).horn?.units ?? [];
        return units.map((u) => `${u.kind}${Math.round(u.toneHz)}`).join("+");
      }),
    );
    if (labels.size < 24) throw new Error(`horn sets not distinctive (${labels.size} unique)`);
  });

  step("collision detection: pole impact resolves", () => {
    const lights = sim.world?.streetlights ?? [];
    if (!lights.length) throw new Error("no streetlights");
    const pole = lights[0];
    const v = sim.vehicle;
    if (!v) throw new Error("no vehicle");
    v.setSpawn(pole.x, pole.z - 8, 0, sim.world!.heightAt(pole.x, pole.z - 8));
    sim.trySetGear("D");
    sim.setTouchControl("throttle", 1);
    let hit = false;
    for (let i = 0; i < 240 && !hit; i++) {
      t += 16;
      frame(t);
      hit = sim.getSnapshot().impactG > 0.02;
    }
    sim.setTouchControl("throttle", 0);
    if (!hit) throw new Error(`no impact detected driving into pole (vx=${v.physics.vx.toFixed(1)})`);
    const dist = Math.hypot(v.position.x - pole.x, v.position.z - pole.z);
    if (!Number.isFinite(dist) || dist < 0.2) throw new Error(`push-out failed (dist=${dist.toFixed(2)})`);
    sim.trySetGear("P");
    sim.setVehicle("ev-2020");
  });

  step("cabin lights: 2 switches + tech swap", () => {
    sim.setCabinLight(0, true);
    sim.setCabinLightTech(1, "led");
    sim.setCabinLight(1, true);
    const s = sim.getSnapshot();
    if (!s.cabinLights[0].on) throw new Error("cabin light 1 switch failed");
    if (s.cabinLights[1].tech !== "led" || !s.cabinLights[1].on) throw new Error("cabin light 2 tech/switch failed");
    sim.setCabinLight(0, false);
    if (sim.getSnapshot().cabinLights[0].on) throw new Error("cabin light 1 off failed");
  });

  step("dashboard: placement + design swap", () => {
    sim.setDashPlacement("center-stack");
    sim.setDashDesign("sport");
    const s = sim.getSnapshot();
    if (s.dashPlacement !== "center-stack" || s.dashDesign !== "sport") throw new Error("dash state wrong");
    sim.setDashPlacement("dual-pods");
    sim.setDashDesign("retro");
    sim.setDashPlacement("cluster");
    sim.setDashDesign("ice");
  });

  step("matrix LED: relief controller toggle", () => {
    const hasMatrix = VEHICLES.some((v) => v.low.tech === "matrix-led" || v.high.tech === "matrix-led");
    if (!hasMatrix) throw new Error("no matrix-led vehicle in fleet");
    sim.setVehicle("hyper-2023");
    for (let i = 0; i < 8; i++) {
      t += 16;
      frame(t);
    }
    if (!sim.getSnapshot().matrixLed) throw new Error("matrixLed not flagged");
    sim.setMatrixRelief(false);
    if (sim.getSnapshot().matrixReliefOn) throw new Error("relief toggle failed");
    sim.setMatrixRelief(true);
    sim.setVehicle("ev-2020");
  });

  step("cabin media: load + EQ routing", () => {
    sim.loadCabinMedia({ name: "test-track.mp3" } as unknown as File);
    const media = sim.cabinMediaState();
    if (!media.loaded || media.track !== "test-track.mp3") throw new Error("media load failed");
    sim.setCabinBassBoost(9);
    sim.setCabinBandGain("sub", 4);
    sim.setCabinBandGain("tweeter", -2);
    sim.setCabinCrossover(120, 3200);
    sim.setCabinMediaPlaying(false);
    if (sim.cabinMediaState().playing) throw new Error("media stop failed");
  });

  step("windshield wipers: modes, sweep + rain auto", () => {
    sim.setWiperMode("fast");
    if (sim.getSnapshot().wiperMode !== "fast") throw new Error("wiper mode set failed");
    for (let i = 0; i < 30; i++) {
      t += 16;
      frame(t);
    }
    sim.setWiperMode("intermittent");
    sim.setWiperMode("slow");
    for (let i = 0; i < 12; i++) {
      t += 16;
      frame(t);
    }
    sim.setWiperMode("off");
    // Rain turns the wipers on automatically.
    sim.setWeather("rain");
    if (sim.getSnapshot().wiperMode !== "intermittent") throw new Error("rain auto-wiper failed");
    sim.setWeather("clear");
    sim.setWiperMode("off");
  });

  step("vehicle swap keeps rolling speed", () => {
    const v = sim.vehicle;
    if (!v) throw new Error("no vehicle");
    v.physics.vx = 9;
    sim.setVehicle("laser-gt-2022");
    const w = sim.vehicle;
    if (!w) throw new Error("vehicle missing after swap");
    if (Math.abs(w.physics.vx - 9) > 0.01) throw new Error(`speed lost on swap (vx=${w.physics.vx.toFixed(2)})`);
    w.physics.vx = 0;
    sim.setVehicle("ev-2020");
  });

  step("suspension dynamics: dive, squat, roll + ABS", () => {
    const lights = sim.world?.streetlights ?? [];
    const v = sim.vehicle;
    if (!v) throw new Error("no vehicle");
    // Clear straight stretch: park well south of the first pole and drive north.
    const anchor = lights[0] ?? { x: v.position.x, z: v.position.z };
    v.setSpawn(anchor.x, anchor.z - 45, 0, sim.world!.heightAt(anchor.x, anchor.z - 45));
    v.physics.vx = 0;
    const ph = v.physics;
    sim.setTouchControl("brake", 0);
    sim.setTouchControl("handbrake", 0);
    sim.setTouchControl("steerLeft", 0);
    sim.setTouchControl("steerRight", 0);
    sim.trySetGear("D");
    sim.setTouchControl("throttle", 1);
    let maxPitch = 0;
    for (let i = 0; i < 140; i++) {
      t += 16;
      frame(t);
      if (ph.suspPitch > maxPitch) maxPitch = ph.suspPitch;
    }
    sim.setTouchControl("throttle", 0);
    const sprintSpeed = ph.vx;
    if (maxPitch <= 0.0015) throw new Error(`no accel squat (maxPitch=${maxPitch.toFixed(4)} vx=${ph.vx.toFixed(2)} ax=${ph.ax.toFixed(2)})`);
    sim.setTouchControl("brake", 1);
    let absSeen = false;
    let minPitch = 0;
    for (let i = 0; i < 60; i++) {
      t += 16;
      frame(t);
      if (ph.absActive) absSeen = true;
      if (ph.suspPitch < minPitch) minPitch = ph.suspPitch;
    }
    sim.setTouchControl("brake", 0);
    if (minPitch >= -0.0015) throw new Error(`no brake dive (minPitch=${minPitch.toFixed(5)} vx0=${sprintSpeed.toFixed(2)})`);
    if (!absSeen) throw new Error(`ABS never engaged (sprint vx=${sprintSpeed.toFixed(2)} m/s)`);
    // Cornering lean: steady steer at speed should roll the body.
    sim.setTouchControl("throttle", 0.5);
    sim.setTouchControl("steerRight", 1);
    let rolled = false;
    for (let i = 0; i < 70; i++) {
      t += 16;
      frame(t);
      if (Math.abs(ph.suspRoll) > 0.004) rolled = true;
    }
    sim.setTouchControl("steerRight", 0);
    sim.setTouchControl("throttle", 0);
    sim.trySetGear("P");
    if (!rolled) throw new Error("no cornering roll detected");
  });

  step("settings: traffic side, density, render mode", () => {
    sim.setTrafficSide("left");
    sim.setEnvironmentDensity(0.5);
    sim.setRenderMode("performance");
    sim.setRenderMode("quality");
    sim.setRenderMode("auto");
  });

  step("save + load round trip", () => {
    const json = sim.save();
    if (!json) throw new Error("empty save");
    if (!sim.load(json)) throw new Error("load failed");
  });

  step("snapshot build", () => {
    const snap = sim.getSnapshot();
    if (snap.lampTotal <= 0) throw new Error("no streetlights in snapshot");
    if (typeof snap.speedKmh !== "number") throw new Error("bad snapshot");
  });

  step("dispose", () => {
    sim.dispose();
  });

  if (errors.length) {
    console.log("\n--- failures ---");
    for (const e of errors) console.log(e);
  }
  console.log(failures === 0 ? "\nSMOKE PASS" : `\nSMOKE FAIL (${failures})`);
  return failures === 0;
}
