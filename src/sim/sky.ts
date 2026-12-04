// Physical sky dome (Preetham atmospheric scattering) and a neutral PMREM
// environment for paint / wet-road reflections.
import * as THREE from "three";
import { Sky } from "three/addons/objects/Sky.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

export class SkyEnvironment {
  readonly sky: Sky;
  private envTarget: THREE.WebGLRenderTarget;
  private pmrem: THREE.PMREMGenerator;

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
    this.sky = new Sky();
    this.sky.scale.setScalar(4500);
    this.sky.frustumCulled = false;
    const u = this.sky.material.uniforms;
    u.turbidity.value = 6;
    u.rayleigh.value = 1.6;
    u.mieCoefficient.value = 0.005;
    u.mieDirectionalG.value = 0.8;
    u.nightDim = { value: 1 };
    // The Preetham night ambient term is ~0.004 radiance. Night driving
    // exposure (1500) would tone-map that to white, so the sky is divided by
    // the camera exposure to keep it a dark night sky. This is exposure
    // management, not an artistic brightness control.
    this.sky.material.fragmentShader = this.sky.material.fragmentShader
      .replace("varying vec3 vWorldPosition;", "varying vec3 vWorldPosition;\n\t\tuniform float nightDim;")
      .replace("gl_FragColor = vec4( texColor, 1.0 );", "gl_FragColor = vec4( texColor * nightDim, 1.0 );");
    this.sky.material.needsUpdate = true;
    scene.add(this.sky);

    this.pmrem = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    this.envTarget = this.pmrem.fromScene(room, 0.04);
    room.dispose();
    scene.environment = this.envTarget.texture;
    scene.environmentIntensity = 0.25;
  }

  update(scene: THREE.Scene, sunDir: THREE.Vector3, daylight: number, weather: string, exposure: number): void {
    const u = this.sky.material.uniforms;
    u.sunPosition.value.copy(sunDir);
    const targetTurbidity = weather === "fog" ? 8 : weather === "rain" ? 5.5 : weather === "cloudy" ? 4 : 2.4;
    u.turbidity.value = targetTurbidity;
    // Lower Rayleigh contribution at night keeps the dome deep black rather
    // than leaving a bright atmospheric residual.
    u.rayleigh.value = 0.08 + daylight * 0.95;
    u.mieCoefficient.value = weather === "fog" ? 0.02 : weather === "rain" ? 0.012 : 0.005;
    u.nightDim.value = 0.16 / Math.max(0.001, exposure);
    u.cloudCoverage.value = weather === "rain" ? 0.9 : weather === "cloudy" ? 0.7 : weather === "fog" ? 0.15 : 0;
    u.cloudDensity.value = weather === "rain" ? 0.75 : 0.45;
    u.time.value = (u.time.value + 1 / 60) % 3600;
    // Environment radiance is scene-referred: divide by the camera exposure
    // so metallic reflections do not blow out under night auto-exposure.
    scene.environmentIntensity = (0.03 + daylight * 0.32) / Math.max(0.001, exposure);
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(this.sky);
    this.sky.geometry.dispose();
    this.sky.material.dispose();
    this.envTarget.dispose();
    this.pmrem.dispose();
    scene.environment = null;
  }
}
