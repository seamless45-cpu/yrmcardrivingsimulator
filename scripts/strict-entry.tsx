// Mounts <App/> under <StrictMode> (double effect mount) and pumps the
// animation loop to surface boot/runtime crashes.
import { createRoot, type Root } from "react-dom/client";
import { StrictMode, act } from "react";
import App from "../src/App";

interface StrictLog {
  mounted: boolean;
  hasBrand: boolean;
  framesPumped: number;
  reinitOk: boolean;
  error: string | null;
}

export async function runStrictSmoke(): Promise<StrictLog> {
  const log: StrictLog = { mounted: false, hasBrand: false, framesPumped: 0, reinitOk: false, error: null };
  const host = document.getElementById("root")!;
  console.error("[strict] mounting…");
  let root: Root | null = null;
  try {
    await act(async () => {
      root = createRoot(host);
      root.render(
        <StrictMode>
          <App />
        </StrictMode>,
      );
      await new Promise((r) => setTimeout(r, 60));
    });
    // Async phased boot: act defers passive effects to its exit, so the boot
    // only starts there. Drive short act windows until it settles (StrictMode
    // runs the boot twice; the second run is the live one).
    const deadline = Date.now() + 5000;
    while (!host.querySelector("header") && Date.now() < deadline) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 60));
      });
    }
    console.error("[strict] mounted");
    log.mounted = !!host.querySelector("header");
    log.hasBrand = (host.textContent ?? "").includes("LUMINA DRIVE");

    // Pump the real animation loop (~2 s of frames) inside act so any frame
    // crash surfaces as an act error.
    const canvas = host.querySelector("canvas") as (HTMLCanvasElement & { __renderer?: { __loop: ((t: number) => void) | null } }) | null;
    const loop = canvas?.__renderer?.__loop ?? null;
    if (!loop) {
      log.error = "animation loop hook missing (Simulation did not start)";
      return log;
    }
    console.error("[strict] pumping frames…");
    let t = performance.now();
    for (let i = 0; i < 120; i++) {
      t += 16;
      await act(async () => {
        loop(t);
      });
    }
    log.framesPumped = 120;
    console.error("[strict] frames done");

    // Force the StrictMode dispose + re-create cycle to complete.
    log.reinitOk = !!host.querySelector("header") && (host.textContent ?? "").includes("LUMINA DRIVE");
  } catch (err) {
    log.error = (err as Error).stack ?? String(err);
  } finally {
    try {
      await act(async () => {
        root?.unmount();
      });
    } catch (err) {
      log.error = log.error ?? `unmount: ${(err as Error).message}`;
    }
  }
  return log;
}

