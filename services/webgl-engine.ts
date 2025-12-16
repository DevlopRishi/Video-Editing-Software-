import { ColorGrade, Transform3D, BlendMode, Effect } from '../types';

const vsSource = `
  attribute vec2 a_position;
  attribute vec2 a_texCoord;
  
  uniform vec2 u_resolution;
  uniform float u_time;
  
  // Transform 3D
  uniform vec3 u_translation;
  uniform vec2 u_scale;
  uniform vec3 u_rotation; // x, y, z(2d rot)
  
  varying vec2 v_texCoord;

  void main() {
    // 1. Scale
    vec2 pos = a_position * u_scale;
    
    // 2. 3D Rotation Simulation (Pseudo-3D)
    // Rotate Z
    float c = cos(u_rotation.z);
    float s = sin(u_rotation.z);
    mat2 rotZ = mat2(c, -s, s, c);
    pos = rotZ * pos;
    
    // Fake Perspective for Tilt (X/Y axis rotation)
    // We modify the coordinate based on "depth" simulation
    float perspective = 1.0 + (pos.y * u_rotation.x * 0.002) + (pos.x * u_rotation.y * 0.002);
    pos *= perspective;

    // 3. Translation
    pos += u_translation.xy;

    // 4. Clip Space
    vec2 zeroToOne = pos / u_resolution;
    vec2 zeroToTwo = zeroToOne * 2.0;
    vec2 clipSpace = zeroToTwo - 1.0;

    gl_Position = vec4(clipSpace * vec2(1, -1), 0, 1);
    v_texCoord = a_texCoord;
  }
`;

const fsSource = `
  precision mediump float;
  varying vec2 v_texCoord;
  uniform sampler2D u_image;
  uniform float u_time;
  
  // Configs
  uniform int u_blendMode;
  uniform float u_opacity;
  
  // Color Grade
  uniform float u_brightness;
  uniform float u_contrast;
  uniform float u_saturation;
  uniform float u_exposure;
  
  // Effects Intensity
  uniform float u_crt;
  uniform float u_vhs;
  uniform float u_grain;
  uniform float u_pixelate;

  // --- HELPERS ---
  float rand(vec2 co) {
    return fract(sin(dot(co.xy ,vec2(12.9898,78.233))) * 43758.5453);
  }

  vec3 rgb2hsv(vec3 c) {
    vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
    vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
    vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
    float d = q.x - min(q.w, q.y);
    float e = 1.0e-10;
    return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x);
  }

  vec3 hsv2rgb(vec3 c) {
    vec4 K = vec4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
    vec3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);
    return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);
  }

  void main() {
    vec2 uv = v_texCoord;

    // 1. Pixelate
    if (u_pixelate > 0.0) {
       float pixels = 500.0 - (u_pixelate * 450.0);
       float dx = 1.0 / pixels;
       float dy = 1.0 / pixels;
       uv = vec2(dx * floor(uv.x / dx), dy * floor(uv.y / dy));
    }

    // 2. VHS Chromatic Aberration
    vec4 texColor;
    if (u_vhs > 0.0) {
       float shift = u_vhs * 0.01;
       float r = texture2D(u_image, uv + vec2(shift, 0.0)).r;
       float g = texture2D(u_image, uv).g;
       float b = texture2D(u_image, uv - vec2(shift, 0.0)).b;
       texColor = vec4(r, g, b, 1.0);
       
       // Scanline noise
       float scanline = sin(uv.y * 800.0 + u_time * 10.0) * 0.1 * u_vhs;
       texColor.rgb -= scanline;
    } else {
       texColor = texture2D(u_image, uv);
    }

    vec3 color = texColor.rgb;

    // 3. Color Grading
    color = color * (1.0 + u_exposure); // Exposure
    color = color + u_brightness;       // Brightness
    color = (color - 0.5) * (1.0 + u_contrast * 0.5) + 0.5; // Contrast

    // Saturation
    float gray = dot(color, vec3(0.299, 0.587, 0.114));
    color = mix(vec3(gray), color, u_saturation);

    // 4. CRT Effect (Vignette + Curvature approximation via vignette)
    if (u_crt > 0.0) {
        float dist = distance(uv, vec2(0.5));
        color *= smoothstep(0.8, 0.2, dist * (0.5 + u_crt));
        color.g *= 1.0 + u_crt * 0.2; // Green tint
    }

    // 5. Film Grain
    if (u_grain > 0.0) {
        float noise = rand(uv + u_time);
        color += (noise - 0.5) * u_grain;
    }

    // 6. Blend Mode Simulation (Against white/black background implied, usually needs separate pass)
    // In a single shader pass without a backdrop texture, we assume standard Alpha blending output.
    // However, we can simulate how the color is prepared for the buffer.
    
    // NOTE: True blend modes (Multiply, Screen against background) requires reading the Framebuffer 
    // which isn't standard in WebGL1 without copyTexImage2D. 
    // We will rely on gl.blendFunc for the heavy lifting in render(), but we can prep color here.
    
    // 7. Output
    gl_FragColor = vec4(color, texColor.a * u_opacity);
  }
`;

export class WebGLRenderer {
  private gl: WebGLRenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private positionBuffer: WebGLBuffer | null = null;
  private texCoordBuffer: WebGLBuffer | null = null;
  private texture: WebGLTexture | null = null;

  init(canvas: HTMLCanvasElement) {
    this.gl = canvas.getContext('webgl', { preserveDrawingBuffer: true, alpha: true });
    if (!this.gl) return;

    const vertexShader = this.createShader(this.gl, this.gl.VERTEX_SHADER, vsSource);
    const fragmentShader = this.createShader(this.gl, this.gl.FRAGMENT_SHADER, fsSource);
    if (!vertexShader || !fragmentShader) return;

    this.program = this.createProgram(this.gl, vertexShader, fragmentShader);
    if (!this.program) return;

    // Buffers
    this.positionBuffer = this.gl.createBuffer();
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.positionBuffer);
    this.gl.bufferData(this.gl.ARRAY_BUFFER, new Float32Array([
       0, 0, 1, 0, 0, 1, 
       0, 1, 1, 0, 1, 1,
    ]), this.gl.STATIC_DRAW);

    this.texCoordBuffer = this.gl.createBuffer();
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.texCoordBuffer);
    this.gl.bufferData(this.gl.ARRAY_BUFFER, new Float32Array([
      0.0, 0.0, 1.0, 0.0, 0.0, 1.0,
      0.0, 1.0, 1.0, 0.0, 1.0, 1.0,
    ]), this.gl.STATIC_DRAW);

    // Texture
    this.texture = this.gl.createTexture();
    this.gl.bindTexture(this.gl.TEXTURE_2D, this.texture);
    this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_WRAP_S, this.gl.CLAMP_TO_EDGE);
    this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_WRAP_T, this.gl.CLAMP_TO_EDGE);
    this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_MIN_FILTER, this.gl.LINEAR);
  }

  render(
    imageSource: TexImageSource, 
    clip: any, // Typed as Clip in main app, effectively passing props
    canvasWidth: number, 
    canvasHeight: number,
    time: number
  ) {
    if (!this.gl || !this.program || !this.texture) return;

    const { color, transform, effects, blendMode } = clip;

    this.gl.viewport(0, 0, canvasWidth, canvasHeight);
    this.gl.useProgram(this.program);

    // --- BLEND MODES via WebGL API ---
    this.gl.enable(this.gl.BLEND);
    
    // Reset to normal first
    this.gl.blendEquation(this.gl.FUNC_ADD);
    
    switch(blendMode) {
        case BlendMode.MULTIPLY:
            this.gl.blendFunc(this.gl.DST_COLOR, this.gl.ONE_MINUS_SRC_ALPHA);
            break;
        case BlendMode.SCREEN:
            this.gl.blendFunc(this.gl.ONE, this.gl.ONE_MINUS_SRC_COLOR);
            break;
        case BlendMode.ADD:
            this.gl.blendFunc(this.gl.SRC_ALPHA, this.gl.ONE);
            break;
        case BlendMode.DIFFERENCE:
            this.gl.blendFunc(this.gl.ONE_MINUS_DST_COLOR, this.gl.ONE_MINUS_SRC_COLOR); // Exclusion
            break;
        default: // Normal & Overlay(complex) use standard
            this.gl.blendFunc(this.gl.SRC_ALPHA, this.gl.ONE_MINUS_SRC_ALPHA);
            break;
    }

    // Bind Texture
    this.gl.bindTexture(this.gl.TEXTURE_2D, this.texture);
    this.gl.texImage2D(this.gl.TEXTURE_2D, 0, this.gl.RGBA, this.gl.RGBA, this.gl.UNSIGNED_BYTE, imageSource);

    // --- GEOMETRY UNIFORMS ---
    this.setUniform('u_resolution', [canvasWidth, canvasHeight]);
    this.setUniform1f('u_time', time);
    
    // Calculate aspect corrected scale
    let aspect = 1;
    if(imageSource instanceof HTMLVideoElement) aspect = imageSource.videoWidth / imageSource.videoHeight;
    else if(imageSource instanceof HTMLImageElement) aspect = imageSource.naturalWidth / imageSource.naturalHeight;

    const imgHeight = canvasHeight; // base size
    const imgWidth = imgHeight * aspect;
    
    this.setUniform('u_scale', [imgWidth * transform.scale, imgHeight * transform.scale]);
    this.setUniform('u_translation', [
        (canvasWidth/2) + transform.positionX, 
        (canvasHeight/2) + transform.positionY, 
        transform.positionZ
    ]);
    // x = tilt, y = pan, z = rotation
    this.setUniform('u_rotation', [
        transform.rotationX * (Math.PI/180), 
        transform.rotationY * (Math.PI/180), 
        transform.rotation * (Math.PI/180)
    ]);

    // --- COLOR & EFFECT UNIFORMS ---
    this.setUniform1f('u_opacity', transform.opacity);
    this.setUniform1f('u_brightness', color.brightness);
    this.setUniform1f('u_contrast', color.contrast);
    this.setUniform1f('u_saturation', color.saturation);
    this.setUniform1f('u_exposure', color.exposure);
    this.setUniform1i('u_blendMode', blendMode);

    // Extract effect intensities
    const getEff = (t: string) => effects?.find((e: any) => e.type === t)?.intensity || 0;
    this.setUniform1f('u_crt', getEff('CRT'));
    this.setUniform1f('u_vhs', getEff('VHS'));
    this.setUniform1f('u_grain', getEff('FILM_GRAIN'));
    this.setUniform1f('u_pixelate', getEff('PIXELATE'));

    // --- DRAW ---
    const posLoc = this.gl.getAttribLocation(this.program, "a_position");
    this.gl.enableVertexAttribArray(posLoc);
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.positionBuffer);
    this.gl.vertexAttribPointer(posLoc, 2, this.gl.FLOAT, false, 0, 0);

    const texLoc = this.gl.getAttribLocation(this.program, "a_texCoord");
    this.gl.enableVertexAttribArray(texLoc);
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.texCoordBuffer);
    this.gl.vertexAttribPointer(texLoc, 2, this.gl.FLOAT, false, 0, 0);

    this.gl.drawArrays(this.gl.TRIANGLES, 0, 6);
  }

  clear() {
    if(!this.gl) return;
    this.gl.clearColor(0.05, 0.05, 0.05, 1);
    this.gl.clear(this.gl.COLOR_BUFFER_BIT);
  }

  // --- UTILS ---
  private createShader(gl: WebGLRenderingContext, type: number, source: string) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.error(gl.getShaderInfoLog(shader));
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  }

  private createProgram(gl: WebGLRenderingContext, vs: WebGLShader, fs: WebGLShader) {
    const program = gl.createProgram();
    if (!program) return null;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    return program;
  }

  private setUniform(name: string, val: number[]) {
    if (!this.gl || !this.program) return;
    const loc = this.gl.getUniformLocation(this.program, name);
    if (val.length === 2) this.gl.uniform2fv(loc, val);
    else if (val.length === 3) this.gl.uniform3fv(loc, val);
  }

  private setUniform1f(name: string, val: number) {
    if (!this.gl || !this.program) return;
    const loc = this.gl.getUniformLocation(this.program, name);
    this.gl.uniform1f(loc, val);
  }
  
  private setUniform1i(name: string, val: number) {
    if (!this.gl || !this.program) return;
    const loc = this.gl.getUniformLocation(this.program, name);
    this.gl.uniform1i(loc, val);
  }
}