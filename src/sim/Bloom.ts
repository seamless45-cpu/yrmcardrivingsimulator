// Lightweight post-process bloom, core THREE only (headless-test safe).
//
// Pipeline: scene → bright-pass (soft-knee threshold) at half resolution →
// two separable gaussian blur iterations at quarter-ish resolution →
// additive composite over the scene render. Total: 4 small fullscreen draws,
// cheap enough for phone GPUs, and it makes the lighting work (beams, lamp
// glares, emissives) read through the tone-mapped image.
import * as THREE from "three";

const QUAD_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const BRIGHT_FRAG = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform float threshold;
  uniform float knee;
  varying vec2 vUv;
  void main() {
    vec3 c = texture2D(tDiffuse, vUv).rgb;
    float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
    float soft = clamp((luma - threshold + knee) / (2.0 * knee + 0.0001), 0.0, 1.0);
    float weight = max(soft * soft, step(threshold + knee, luma));
    gl_FragColor = vec4(c * weight, 1.0);
  }
`;

const BLUR_FRAG = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform vec2 direction;
  varying vec2 vUv;
  void main() {
    vec3 sum = texture2D(tDiffuse, vUv).rgb * 0.227027;
    vec2 o1 = direction * 1.3846153846;
    vec2 o2 = direction * 3.2307692308;
    sum += texture2D(tDiffuse, vUv + o1).rgb * 0.3162162162;
    sum += texture2D(tDiffuse, vUv - o1).rgb * 0.3162162162;
    sum += texture2D(tDiffuse, vUv + o2).rgb * 0.0702702703;
    sum += texture2D(tDiffuse, vUv - o2).rgb * 0.0702702703;
    gl_FragColor = vec4(sum, 1.0);
  }
`;

const COMPOSITE_FRAG = /* glsl */ `
  uniform sampler2D tScene;
  uniform sampler2D tBloom;
  uniform float strength;
  varying vec2 vUv;
  void main() {
    vec3 base = texture2D(tScene, vUv).rgb;
    vec3 glow = texture2D(tBloom, vUv).rgb;
    gl_FragColor = vec4(base + glow * strength, 1.0);
  }
`;

export class BloomComposer {
  enabled = true;
  strength = 0.85;

  private renderer: THREE.WebGLRenderer;
  private sceneRT: THREE.WebGLRenderTarget;
  private rtA: THREE.WebGLRenderTarget;
  private rtB: THREE.WebGLRenderTarget;
  private quadScene = new THREE.Scene();
  private quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private quad: THREE.Mesh;
  private brightMat: THREE.ShaderMaterial;
  private blurMat: THREE.ShaderMaterial;
  private compMat: THREE.ShaderMaterial;
  private width = 2;
  private height = 2;

  constructor(renderer: THREE.WebGLRenderer, strength = 0.85) {
    this.renderer = renderer;
    this.strength = strength;

    const rtOpts = {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      depthBuffer: true,
      stencilBuffer: false,
    };
    this.sceneRT = new THREE.WebGLRenderTarget(2, 2, rtOpts);
    const halfOpts = { ...rtOpts, depthBuffer: false };
    this.rtA = new THREE.WebGLRenderTarget(2, 2, halfOpts);
    this.rtB = new THREE.WebGLRenderTarget(2, 2, halfOpts);

    this.brightMat = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: this.sceneRT.texture },
        threshold: { value: 0.62 },
        knee: { value: 0.22 },
      },
      vertexShader: QUAD_VERT,
      fragmentShader: BRIGHT_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    this.blurMat = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        direction: { value: new THREE.Vector2(1, 0) },
      },
      vertexShader: QUAD_VERT,
      fragmentShader: BLUR_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    this.compMat = new THREE.ShaderMaterial({
      uniforms: {
        tScene: { value: this.sceneRT.texture },
        tBloom: { value: this.rtA.texture },
        strength: { value: this.strength },
      },
      vertexShader: QUAD_VERT,
      fragmentShader: COMPOSITE_FRAG,
      depthTest: false,
      depthWrite: false,
    });

    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.brightMat);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
  }

  setSize(width: number, height: number): void {
    this.width = Math.max(2, Math.floor(width));
    this.height = Math.max(2, Math.floor(height));
    this.sceneRT.setSize(this.width, this.height);
    const hw = Math.max(2, Math.floor(this.width / 2));
    const hh = Math.max(2, Math.floor(this.height / 2));
    this.rtA.setSize(hw, hh);
    this.rtB.setSize(hw, hh);
  }

  /** Render scene → bloom → screen. Falls back to a plain render when off. */
  render(scene: THREE.Scene, camera: THREE.Camera): void {
    if (!this.enabled) {
      this.renderer.setRenderTarget(null);
      this.renderer.render(scene, camera);
      return;
    }
    const r = this.renderer;

    // 1. Scene into the full-res target (render() auto-clears).
    r.setRenderTarget(this.sceneRT);
    r.render(scene, camera);

    // 2. Bright pass into rtA (half res).
    this.quad.material = this.brightMat;
    this.brightMat.uniforms.tDiffuse.value = this.sceneRT.texture;
    r.setRenderTarget(this.rtA);
    r.render(this.quadScene, this.quadCam);

    // 3. Two separable blur iterations rtA ↔ rtB.
    for (let i = 0; i < 2; i++) {
      const spread = 1 + i * 1.15;
      this.quad.material = this.blurMat;
      this.blurMat.uniforms.tDiffuse.value = this.rtA.texture;
      (this.blurMat.uniforms.direction.value as THREE.Vector2).set(spread / this.rtA.width, 0);
      r.setRenderTarget(this.rtB);
      r.render(this.quadScene, this.quadCam);

      this.blurMat.uniforms.tDiffuse.value = this.rtB.texture;
      (this.blurMat.uniforms.direction.value as THREE.Vector2).set(0, spread / this.rtA.height);
      r.setRenderTarget(this.rtA);
      r.render(this.quadScene, this.quadCam);
    }

    // 4. Composite to screen.
    this.quad.material = this.compMat;
    this.compMat.uniforms.tScene.value = this.sceneRT.texture;
    this.compMat.uniforms.tBloom.value = this.rtA.texture;
    (this.compMat.uniforms.strength.value as number) = this.strength;
    r.setRenderTarget(null);
    r.render(this.quadScene, this.quadCam);
  }

  dispose(): void {
    this.sceneRT.dispose();
    this.rtA.dispose();
    this.rtB.dispose();
    (this.quad.geometry as THREE.BufferGeometry).dispose();
    this.brightMat.dispose();
    this.blurMat.dispose();
    this.compMat.dispose();
  }
}
