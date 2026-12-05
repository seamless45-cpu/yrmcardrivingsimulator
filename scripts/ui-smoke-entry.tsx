// UI smoke entry: mounts <App/> and drives the lab drawer + tabs.
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import App from "../src/App";

interface UiLog {
  mounted: boolean;
  hasBrand: boolean;
  panelOpenInitially: boolean;
  closedViaButton: boolean;
  reopenedViaButton: boolean;
  closedViaX: boolean;
  tabsClicked: number;
  bulbsRendered: boolean;
  panelTopVar: boolean | null;
}

function buttonByText(text: string): HTMLButtonElement | null {
  const buttons = Array.from(document.querySelectorAll("button"));
  return (buttons.find((b) => (b.textContent ?? "").trim().includes(text)) as HTMLButtonElement) ?? null;
}

async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
}

async function mount(): Promise<{ root: Root; log: UiLog }> {
  const host = document.getElementById("root")!;
  const root = createRoot(host);
  await act(async () => {
    root.render(<App />);
    await new Promise((r) => setTimeout(r, 60));
  });
  // Async phased boot: act defers passive effects to its exit, so the boot
  // only starts there. Drive short act windows until it completes.
  const deadline = Date.now() + 4000;
  while (!host.querySelector("header") && !host.querySelector("[data-fatal]") && Date.now() < deadline) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 60));
    });
  }
  const log: UiLog = {
    mounted: !!host.querySelector("header"),
    hasBrand: (host.textContent ?? "").includes("LUMINA DRIVE"),
    panelOpenInitially: !!host.querySelector("aside"),
    closedViaButton: false,
    reopenedViaButton: false,
    closedViaX: false,
    tabsClicked: 0,
    bulbsRendered: false,
    panelTopVar: null,
  };
  return { root, log };
}

export async function runUiSmoke(): Promise<UiLog> {
  const { root, log } = await mount();
  const aside = document.querySelector("aside");
  if (aside) {
    const v = (aside as HTMLElement).style.getPropertyValue("--panel-top");
    log.panelTopVar = v.includes("px");
  }

  // Close via the header "Hide Lab" button
  const hide = buttonByText("Hide Lab");
  if (hide) {
    await act(async () => {
      hide.click();
      // Exit animation: the drawer unmounts after its transform lands (~210ms).
      await new Promise((r) => setTimeout(r, 320));
    });
    log.closedViaButton = !document.querySelector("aside");
  }
  const open = buttonByText("Open Lab");
  if (open) {
    await act(async () => {
      open.click();
    });
    log.reopenedViaButton = !!document.querySelector("aside");
  }

  // Visit every workspace tab
  for (const label of ["Vehicle", "Lighting", "Cabin", "World", "Bulbs", "Service"]) {
    const btn = buttonByText(label);
    if (!btn) continue;
    await act(async () => {
      btn.click();
    });
    await flush();
    log.tabsClicked++;
    if (label === "Bulbs") {
      log.bulbsRendered = (document.body.textContent ?? "").includes("Cutaway");
    }
  }

  // Close via the in-drawer X button
  const closeX = document.querySelector<HTMLButtonElement>('[aria-label="Close lab panel"]');
  if (closeX) {
    await act(async () => {
      closeX.click();
      await new Promise((r) => setTimeout(r, 320));
    });
    log.closedViaX = !document.querySelector("aside");
  }

  await act(async () => {
    root.unmount();
  });
  return log;
}

export async function runMobileSmoke(): Promise<{ mounted: boolean; panelOpenInitially: boolean; openCloseRoundTrip: boolean }> {
  Object.defineProperty(window, "innerWidth", { value: 390, writable: true, configurable: true });
  const { root, log } = await mount();
  let roundTrip = false;
  const open = buttonByText("Open Lab");
  if (open) {
    await act(async () => {
      open.click();
    });
    const opened = !!document.querySelector("aside");
    const closeX = document.querySelector<HTMLButtonElement>('[aria-label="Close lab panel"]');
    if (closeX) {
      await act(async () => {
        closeX.click();
        await new Promise((r) => setTimeout(r, 320));
      });
    }
    roundTrip = opened && !document.querySelector("aside");
  }
  await act(async () => {
    root.unmount();
  });
  return { mounted: log.mounted, panelOpenInitially: log.panelOpenInitially, openCloseRoundTrip: roundTrip };
}
