// Exercises the Simulation controller end-to-end with headless renderer stubs.
import { Simulation } from "../src/sim/Simulation";
import { VEHICLES } from "../src/sim/vehicles";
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
