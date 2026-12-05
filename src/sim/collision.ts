// Car-vs-world collision detection: the car is an oriented box (OBB),
// world obstacles (lamp poles, signs, trees) are circles. Detection returns
// contact normal + penetration so the simulation resolves it as an impulse.

export interface CollisionTarget {
  x: number;
  z: number;
  /** Collision radius in meters (pole + fixture). */
  radius: number;
  /** Optional id for notifications. */
  id?: string;
}

export interface ContactInfo {
  nx: number;
  nz: number;
  penetration: number;
  /** Speed component into the surface at contact (m/s). */
  impactSpeed: number;
  targetId?: string;
}

const EPS = 1e-6;

/**
 * Test an oriented car box against a set of circular targets. Returns the
 * deepest contact (or null). Car pose uses the engine's heading convention
 * (three.js rotation.y): world forward = (sin h, cos h),
 * world right = (cos h, −sin h).
 */
export function collideCarOBB(
  x: number,
  z: number,
  rotY: number,
  halfLength: number,
  halfWidth: number,
  targets: readonly CollisionTarget[],
  vx: number = 0,
  vz: number = 0,
): ContactInfo | null {
  const sin = Math.sin(rotY);
  const cos = Math.cos(rotY);
  let best: ContactInfo | null = null;
  for (const t of targets) {
    const dx = t.x - x;
    const dz = t.z - z;
    // Quick reject: outside bounding circle of the car.
    const reach = Math.hypot(halfLength, halfWidth) + t.radius;
    if (dx * dx + dz * dz > reach * reach) continue;
    // Point in car frame: u along length (forward), v across width (right).
    const u = dx * sin + dz * cos;
    const v = dx * cos - dz * sin;
    const qu = clampAbs(u, halfLength);
    const qv = clampAbs(v, halfWidth);
    let ncu = u - qu;
    let ncv = v - qv;
    let dist = Math.hypot(ncu, ncv);
    if (dist >= t.radius) continue;
    if (dist < EPS) {
      // Center inside the box: push out along the shallowest axis.
      const pushU = halfLength - Math.abs(u);
      const pushV = halfWidth - Math.abs(v);
      if (pushU < pushV) {
        ncu = u >= 0 ? 1 : -1;
        ncv = 0;
        dist = EPS;
      } else {
        ncu = 0;
        ncv = v >= 0 ? 1 : -1;
        dist = EPS;
      }
    }
    const penetration = t.radius - dist;
    // Contact normal (from car toward obstacle) in world space.
    const nuCar = ncu / dist;
    const nvCar = ncv / dist;
    const nx = nuCar * sin + nvCar * cos;
    const nz = nuCar * cos - nvCar * sin;
    // Closing speed along the contact normal (positive = moving into it).
    const impactSpeed = vx * nx + vz * nz;
    if (!best || penetration > best.penetration) {
      best = {
        nx,
        nz,
        penetration,
        impactSpeed: Math.max(0, impactSpeed),
        targetId: t.id,
      };
    }
  }
  return best;
}

function clampAbs(v: number, m: number): number {
  return v > m ? m : v < -m ? -m : v;
}
