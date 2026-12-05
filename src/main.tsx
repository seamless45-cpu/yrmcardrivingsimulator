import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App, { ErrorBoundary } from "./App";

const boot = (window as unknown as { __luminaBoot?: { stage: string } }).__luminaBoot;
if (boot) boot.stage = "react-rendering";

// PWA: register the app-shell service worker (relative path so it works at
// the GitHub Pages sub-path, in dev and in preview alike). Never fatal.
try {
  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
    window.addEventListener("load", () => {
      void navigator.serviceWorker.register("./sw.js").catch(() => undefined);
    });
  }
} catch {
  // PWA is a garnish — never fatal.
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
