// Photometric calibration.
//
// The renderer works in a linear scene-referred space where light intensity
// units are lux (directional / hemisphere) and candela (spot lights). LUX maps
// real photometric units onto that space so the sun at 100 000 lux is 2.6.
//
// Exposure then adapts to ambient light like a camera: ~1500 at night (set for
// headlight-illuminated road) down to ~1.15 in full daylight. Emissive lamp
// surfaces are divided by the exposure so lenses stay readable rather than
// saturating to white.

export const LUX = 2.6 / 100000;
export const SUN_LUX = 100000;
/** Night sky glow / twilight floor used for hemisphere fill, in lux. */
export const NIGHT_SKY_LUX = 8;
export const DAY_SKY_LUX = 15000;
export const NIGHT_EXPOSURE = 1500;
export const DAY_EXPOSURE = 1.15;

/** Auto-exposure from the daylight factor (0 = night, 1 = full day). */
export function exposureFor(daylight: number): number {
  const t = Math.pow(Math.max(0, Math.min(1, daylight)), 0.6);
  return NIGHT_EXPOSURE * Math.pow(DAY_EXPOSURE / NIGHT_EXPOSURE, t);
}
