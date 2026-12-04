# Lumina Drive — Vehicle & Streetlight Lighting Laboratory

A photometric driving simulator: drive detailed vehicle models through a
deterministic procedural road network at any time of day, with physically
modeled headlamps (halogen / Xenon HID / LED / laser), individually aged
streetlight luminaires (LED / HPS / LPS / mercury / fluorescent / incandescent),
live 3D bulb assemblies, ECE/SAE beam patterns, wet-road light reflections and
full maintenance telemetry.

## Run

```bash
npm install
npm run dev        # dev server (binds 0.0.0.0, allows proxied preview hosts)
npm run build      # single-file production build into dist/
npm run preview    # serve the production build
```

## Test

```bash
npm test           # typecheck + headless simulation smoke + jsdom UI smoke
```

- `npm run typecheck` — strict TypeScript check.
- `npm run smoke` — boots the full simulation headlessly (stubbed WebGL) and
  exercises driving, cameras, weather, garage, streetlight editor, maintenance,
  fast-forward and save/load.
- `npm run smoke:ui` — mounts the real React UI in jsdom and drives the lab
  drawer (open/close on desktop + mobile) and all five workspace tabs.

## Controls

- **W / ↑** throttle · **S / ↓ / Space** brake · **A D / ← →** steer
- **L** headlight mode · **G** (hold) flash-to-pass · **F** fog · **I** ignition
- **Q / E / H** turn signals / hazard · **C** camera · **T** 15 m aiming wall
- **R / N / P / B** gears · **X** handbrake · **K** pause · **[ ]** time scale
- Touch devices get an on-screen driving cluster; the Lab drawer opens below
  the top bar and above the touch buttons so nothing is ever covered.

## Layout notes

- The Lab drawer measures the live height of the (wrapping) top bar and anchors
  itself below it — no overlap with the header controls on small screens.
- On phones the drawer is a full-width sheet that starts closed and has its own
  close button, leaving the touch driving cluster fully usable.
- Wet roads stretch realistic light reflections (streetlamps, headlamps and
  taillights) toward the camera; vehicle paint uses a clearcoat BRDF so light
  sources paint moving specular highlights across the bodywork.
