import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App, { ErrorBoundary } from "./App";

const boot = (window as unknown as { __luminaBoot?: { stage: string } }).__luminaBoot;
if (boot) boot.stage = "react-rendering";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
