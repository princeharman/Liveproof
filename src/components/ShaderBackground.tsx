import { useEffect, useRef } from 'react'
import { ConstellationPanelEffect } from './ConstellationPanelEffect'

const VERTEX_SHADER = `
attribute vec2 a_position;

void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`

const FRAGMENT_SHADER = `
precision mediump float;

uniform vec2 u_resolution;
uniform float u_time;

float hash(vec2 point) {
  point = fract(point * vec2(123.34, 456.21));
  point += dot(point, point + 45.32);
  return fract(point.x * point.y);
}

float noise(vec2 point) {
  vec2 cell = floor(point);
  vec2 local = fract(point);
  local = local * local * (3.0 - 2.0 * local);

  float bottom = mix(
    hash(cell),
    hash(cell + vec2(1.0, 0.0)),
    local.x
  );
  float top = mix(
    hash(cell + vec2(0.0, 1.0)),
    hash(cell + vec2(1.0, 1.0)),
    local.x
  );
  return mix(bottom, top, local.y);
}

float fbm(vec2 point) {
  float value = 0.0;
  float amplitude = 0.5;

  for (int octave = 0; octave < 4; octave++) {
    value += amplitude * noise(point);
    point = point * 2.0 + vec2(17.1, 9.2);
    amplitude *= 0.5;
  }

  return value;
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution;
  vec2 point = (uv - 0.5) * vec2(u_resolution.x / u_resolution.y, 1.0);
  float time = u_time * 0.055;

  vec2 drift = vec2(
    fbm(point * 1.25 + vec2(time, -time * 0.7)),
    fbm(point * 1.45 + vec2(-time * 0.55, time * 0.8))
  );
  float field = fbm(point * 1.6 + drift * 1.7 + vec2(time * 0.35, -time * 0.2));

  vec3 deep = vec3(0.0, 0.071, 0.098);
  vec3 teal = vec3(0.0, 0.373, 0.451);
  vec3 mint = vec3(0.580, 0.824, 0.741);
  vec3 sand = vec3(0.914, 0.847, 0.651);

  vec3 color = mix(deep, teal, smoothstep(0.12, 0.82, field));
  color = mix(color, mint, smoothstep(0.57, 0.91, field) * 0.42);
  color = mix(color, sand, smoothstep(0.82, 0.99, field) * 0.16);

  float vignette = 1.0 - smoothstep(0.35, 1.15, length(point));
  color *= 0.74 + 0.26 * vignette;

  gl_FragColor = vec4(color, 1.0);
}
`

function compileShader(
  gl: WebGLRenderingContext,
  type: number,
  source: string,
): WebGLShader | null {
  const shader = gl.createShader(type)
  if (!shader) {
    console.error('Shader background could not allocate a WebGL shader.')
    return null
  }

  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.error(
      'Shader background failed to compile:',
      gl.getShaderInfoLog(shader),
    )
    gl.deleteShader(shader)
    return null
  }

  return shader
}

export function ShaderBackground() {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    const container = canvas?.parentElement
    const gl = canvas?.getContext('webgl', {
      alpha: false,
      antialias: false,
      powerPreference: 'low-power',
    })

    if (!canvas || !container || !gl) {
      console.warn(
        'WebGL is unavailable; showing the static shader background instead.',
      )
      return
    }
    const activeCanvas = canvas
    const activeContainer = container
    const context = gl

    const vertexShader = compileShader(
      gl,
      gl.VERTEX_SHADER,
      VERTEX_SHADER,
    )
    const fragmentShader = compileShader(
      gl,
      gl.FRAGMENT_SHADER,
      FRAGMENT_SHADER,
    )
    if (!vertexShader || !fragmentShader) {
      if (vertexShader) gl.deleteShader(vertexShader)
      if (fragmentShader) gl.deleteShader(fragmentShader)
      return
    }

    const program = gl.createProgram()
    if (!program) {
      console.error('Shader background could not allocate a WebGL program.')
      gl.deleteShader(vertexShader)
      gl.deleteShader(fragmentShader)
      return
    }

    gl.attachShader(program, vertexShader)
    gl.attachShader(program, fragmentShader)
    gl.linkProgram(program)
    gl.deleteShader(vertexShader)
    gl.deleteShader(fragmentShader)

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.error(
        'Shader background failed to link:',
        gl.getProgramInfoLog(program),
      )
      gl.deleteProgram(program)
      return
    }

    const positionLocation = gl.getAttribLocation(program, 'a_position')
    const resolutionLocation = gl.getUniformLocation(program, 'u_resolution')
    const timeLocation = gl.getUniformLocation(program, 'u_time')
    const buffer = gl.createBuffer()
    if (
      positionLocation < 0 ||
      !resolutionLocation ||
      !timeLocation ||
      !buffer
    ) {
      console.error('Shader background could not initialize its WebGL inputs.')
      gl.deleteBuffer(buffer)
      gl.deleteProgram(program)
      return
    }

    gl.useProgram(program)
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW,
    )
    gl.enableVertexAttribArray(positionLocation)
    gl.vertexAttribPointer(positionLocation, 2, gl.FLOAT, false, 0, 0)

    const reducedMotion = window.matchMedia(
      '(prefers-reduced-motion: reduce)',
    ).matches
    const maxPixels = 1_500_000
    let frameId = 0
    let startTime: number | null = null

    function resizeCanvas() {
      const pixelRatio = Math.min(
        window.devicePixelRatio || 1,
        1.25,
        Math.sqrt(maxPixels / (window.innerWidth * window.innerHeight)),
      )
      const width = Math.max(1, Math.round(window.innerWidth * pixelRatio))
      const height = Math.max(1, Math.round(window.innerHeight * pixelRatio))

      if (activeCanvas.width !== width || activeCanvas.height !== height) {
        activeCanvas.width = width
        activeCanvas.height = height
        context.viewport(0, 0, width, height)
      }
    }

    function render(timestamp: number) {
      if (startTime === null) startTime = timestamp
      resizeCanvas()
      context.uniform2f(
        resolutionLocation,
        activeCanvas.width,
        activeCanvas.height,
      )
      context.uniform1f(
        timeLocation,
        reducedMotion ? 0 : (timestamp - startTime) / 1000,
      )
      context.drawArrays(context.TRIANGLE_STRIP, 0, 4)
      activeContainer.dataset.shaderReady = 'true'
    }

    function animate(timestamp: number) {
      render(timestamp)
      if (!reducedMotion) {
        frameId = window.requestAnimationFrame(animate)
      }
    }

    function handleResize() {
      resizeCanvas()
      if (reducedMotion) render(performance.now())
    }

    window.addEventListener('resize', handleResize, { passive: true })
    frameId = window.requestAnimationFrame(animate)

    return () => {
      window.cancelAnimationFrame(frameId)
      window.removeEventListener('resize', handleResize)
      delete activeContainer.dataset.shaderReady
      context.deleteBuffer(buffer)
      context.deleteProgram(program)
    }
  }, [])

  return (
    <div className="shader-background" aria-hidden="true">
      <canvas ref={canvasRef} className="shader-background__canvas" />
      <ConstellationPanelEffect />
    </div>
  )
}
