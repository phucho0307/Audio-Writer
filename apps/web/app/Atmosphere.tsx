'use client';

import { useEffect, useRef, useState } from 'react';
import { calm, lowPower, markWeak, MOTION_EVENT } from '@/lib/motion';
import { isNarrating, onNarrating } from '@/lib/ambience';

/**
 * The fog the whole site sits in.
 *
 * Horror and infidelity are the two genres this platform is actually for, and
 * a flat black page is not atmospheric, it is just unlit. This is one
 * full-screen quad running a noise shader: smoke drifting at two speeds, a
 * single warm source bleeding in from above, and a vignette pulling the
 * corners down.
 *
 * It is drawn once per frame at a capped resolution and nothing else is in the
 * scene, so the cost is a single fragment pass rather than a 3D world. It
 * stops entirely when the tab is hidden, when the page is scrolled past it,
 * and for anyone who has asked for reduced motion - in which case the CSS
 * gradient underneath is the whole effect and the canvas never mounts.
 */

const VERT = `
  attribute vec2 position;
  varying vec2 vUv;
  void main() {
    vUv = position * 0.5 + 0.5;
    gl_Position = vec4(position, 0.0, 1.0);
  }
`;

const FRAG = `
  precision highp float;

  varying vec2 vUv;
  uniform float uTime;
  uniform vec2  uRes;
  uniform vec3  uGround;
  uniform vec3  uMist;
  uniform vec3  uAccent;
  uniform float uFade;
  uniform float uLive;

  // Value noise. Cheaper than simplex and indistinguishable once it has been
  // through five octaves of fbm and dimmed to a tenth of its strength.
  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 5; i++) {
      v += a * noise(p);
      p *= 2.02;
      a *= 0.5;
    }
    return v;
  }

  void main() {
    // Corrected for the viewport's shape, so the smoke does not stretch into
    // streaks on a wide monitor.
    vec2 uv = vUv;
    vec2 p = vec2(uv.x * (uRes.x / uRes.y), uv.y);

    // While a story is being read aloud the smoke moves a little more.
    float t = uTime * 0.02;

    // Two layers moving at different speeds and directions. One layer reads as
    // a texture; two read as depth.
    float near = fbm(p * 2.6 + vec2(t * 1.6, -t * 0.9));
    float far  = fbm(p * 1.3 + vec2(-t * 0.7, t * 0.45) + near * 0.35);

    float fog = smoothstep(0.25, 0.95, far * 0.65 + near * 0.35);

    // Heaviest low and to the sides, thin where the text sits.
    fog *= mix(0.35, 1.0, 1.0 - smoothstep(0.0, 0.75, uv.y));
    fog *= mix(0.55, 1.0, smoothstep(0.42, 0.0, abs(uv.x - 0.5)) * 0.4 + 0.6);

    vec3 col = mix(uGround, uMist, fog * 0.16);

    // The one warm source, up and slightly behind, breathing on a long
    // irrational period so it never visibly loops.
    vec2 lamp = vec2(0.5, 1.04);
    float d = distance(vec2(uv.x * (uRes.x / uRes.y), uv.y),
                       vec2(lamp.x * (uRes.x / uRes.y), lamp.y));
    float glow = exp(-d * 2.35);
    float flicker = 0.88
      + 0.12 * sin(uTime * 0.9)
      + 0.05 * sin(uTime * 2.3 + 1.7)
      // A slower swell on top while narration plays, so the room reads as
      // listening rather than as a brightness setting that got turned up.
      + uLive * 0.10 * sin(uTime * 0.55);
    col += uAccent * glow * (0.3 + uLive * 0.16) * flicker;

    // Corners pulled down, so the page has an edge it fades into.
    float vig = smoothstep(1.15, 0.25, distance(uv, vec2(0.5)));
    col *= mix(0.72, 1.0, vig);

    gl_FragColor = vec4(col, uFade);
  }
`;

/** `#rrggbb` or a computed `rgb(r, g, b)` to linear-ish 0..1, for the shader. */
function toRgb(value: string): [number, number, number] {
  const hex = value.trim().match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  const rgb = value.match(/(\d+(?:\.\d+)?)/g);
  if (rgb && rgb.length >= 3) {
    return [+rgb[0] / 255, +rgb[1] / 255, +rgb[2] / 255];
  }
  return [0, 0, 0];
}

export default function Atmosphere() {
  const host = useRef<HTMLDivElement>(null);
  // Bumped when the reader changes their mind about motion, which tears the
  // renderer down or builds it back up without a page load.
  const [epoch, setEpoch] = useState(0);

  useEffect(() => {
    const bump = () => setEpoch((n) => n + 1);
    window.addEventListener(MOTION_EVENT, bump);
    return () => window.removeEventListener(MOTION_EVENT, bump);
  }, []);

  useEffect(() => {
    if (calm()) return;

    let stop = false;
    let dispose: (() => void) | undefined;

    // Plain WebGL: one rectangle and one shader do not need a 3D library, and
    // the one that was here cost every page 190 KB.
    const begin = () => {
      const el = host.current;
      if (stop || !el) return;
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl', {
        alpha: true,
        antialias: false,
        depth: false,
        stencil: false,
        powerPreference: 'low-power',
      });
      if (!gl) return;

      const program = gl.createProgram()!;
      for (const [type, code] of [
        [gl.VERTEX_SHADER, VERT],
        [gl.FRAGMENT_SHADER, FRAG],
      ] as const) {
        const shader = gl.createShader(type)!;
        gl.shaderSource(shader, code);
        gl.compileShader(shader);
        gl.attachShader(program, shader);
      }
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;
      gl.useProgram(program);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      // One triangle that covers the screen.
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const position = gl.getAttribLocation(program, 'position');
      gl.enableVertexAttribArray(position);
      gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
      // The colour is not multiplied by its alpha, so the blend does it.
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      const at = (name: string) => gl.getUniformLocation(program, name);
      const uTime = at('uTime');
      const uRes = at('uRes');
      const uFade = at('uFade');
      const uLive = at('uLive');
      el.appendChild(canvas);

      // Capped: this is a background wash, and a 4K pass of five-octave fbm
      // every frame is a laptop fan for something nobody is looking at.
      //
      // On a phone, far lower still: the fog is soft by design, so half a
      // pixel per CSS pixel looks the same once stretched, and it is a
      // quarter of the fragment work on a GPU that also has to scroll the page.
      const phone = lowPower();
      const ratio = phone ? 0.5 : Math.min(window.devicePixelRatio, 1.5);
      const size = () => {
        canvas.width = Math.floor(window.innerWidth * ratio);
        canvas.height = Math.floor(window.innerHeight * ratio);
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.uniform2f(uRes, window.innerWidth, window.innerHeight);
      };
      size();

      // Mobile browsers fire `resize` throughout a scroll as the address bar
      // slides in and out. Reallocating the drawing buffer on each of those
      // was a stutter on every scroll; the canvas is stretched by CSS anyway,
      // so a change of height alone is ignored on a phone.
      let sizedWidth = window.innerWidth;
      const onResize = () => {
        if (phone && window.innerWidth === sizedWidth) return;
        sizedWidth = window.innerWidth;
        size();
      };
      window.addEventListener('resize', onResize);

      // Re-read the palette when the reader switches night and day, so the fog
      // belongs to the theme it is sitting under.
      const palette = () => {
        const css = getComputedStyle(document.documentElement);
        const set = (uniform: string, name: string, fallback: string) =>
          gl.uniform3f(at(uniform), ...toRgb(css.getPropertyValue(name).trim() || fallback));
        set('uGround', '--color-ground', '#07080a');
        set('uMist', '--color-mist', '#6f8a86');
        set('uAccent', '--color-accent', '#c8a24e');
      };
      palette();
      const themes = new MutationObserver(palette);
      themes.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-theme'],
      });

      // Eased towards its target rather than set, so starting and stopping
      // playback is a change in the weather and not a light switch.
      let liveTarget = isNarrating() ? 1 : 0;
      const stopListening = onNarrating((live) => {
        liveTarget = live ? 1 : 0;
      });

      let raf = 0;
      let last = performance.now();
      const start = last;
      let time = 0;
      let live = 0;
      // A phone draws the fog at 30 frames a second: it drifts slowly enough
      // that nobody can tell, and it halves the GPU time taken from scrolling.
      const minGap = phone ? 1000 / 30 - 2 : 0;
      let drawn = 0;
      // How fast this machine really draws it, judged over three seconds once
      // the page has settled.
      let frames = 0;
      let judgedFrom = 0;

      const frame = (now: number) => {
        raf = requestAnimationFrame(frame);
        if (now - drawn < minGap) return;
        drawn = now;

        // Nothing to draw when the tab is in the background or the reader has
        // scrolled the fog off screen.
        if (document.hidden || window.scrollY > window.innerHeight * 1.4) {
          last = now;
          judgedFrom = 0;
          return;
        }

        // Time advances by elapsed seconds rather than frame count, so the
        // drift is the same speed on a 60Hz panel and a 144Hz one.
        const dt = Math.min((now - last) / 1000, 0.05);
        time += dt * (1 + live * 0.35);
        live += (liveTarget - live) * Math.min(dt * 1.2, 1);
        last = now;

        gl.uniform1f(uTime, time);
        gl.uniform1f(uLive, live);
        // Faded in over the first second: appearing at full strength in frame
        // one looks like a bug, drifting up out of black looks intended.
        gl.uniform1f(uFade, Math.min(1, (now - start) / 1000));
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        if (judgedFrom < 0 || now - start < 3000) return;
        if (!judgedFrom) {
          judgedFrom = now;
          frames = 0;
        } else {
          frames++;
          if (now - judgedFrom >= 3000) {
            const fps = frames / ((now - judgedFrom) / 1000);
            judgedFrom = -1;
            // Below 15 the page itself is struggling: stop, here and on the
            // next visit. The header toggle brings it back.
            if (fps < 15) markWeak();
          }
        }
      };
      raf = requestAnimationFrame(frame);

      dispose = () => {
        cancelAnimationFrame(raf);
        stopListening();
        window.removeEventListener('resize', onResize);
        themes.disconnect();
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        canvas.remove();
      };
    };

    // After the page has shown: the fog is never what someone is waiting for.
    let later: ReturnType<typeof setTimeout> | undefined;
    const soon = () => {
      later = setTimeout(begin, 600);
    };
    if (document.readyState === 'complete') soon();
    else window.addEventListener('load', soon, { once: true });

    return () => {
      stop = true;
      clearTimeout(later);
      window.removeEventListener('load', soon);
      dispose?.();
    };
  }, [epoch]);

  return (
    <div
      ref={host}
      aria-hidden
      className="pointer-events-none fixed inset-0 z-0 [&>canvas]:h-full [&>canvas]:w-full"
    />
  );
}
