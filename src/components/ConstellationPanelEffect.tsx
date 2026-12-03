import { useEffect, useRef } from 'react'

interface Node {
  x: number
  y: number
  vx: number
  vy: number
  baseX: number
  baseY: number
  radius: number
  label: string
  pulse: number
}

interface Edge {
  start: number
  end: number
}

export function ConstellationPanelEffect() {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context) return

    const mouse = {
      x: -1000,
      y: -1000,
      previousX: -1000,
      previousY: -1000,
      speed: 0,
      radius: 220,
      active: false,
    }
    const reducedMotion = window.matchMedia(
      '(prefers-reduced-motion: reduce)',
    ).matches
    let nodes: Node[] = []
    let edges: Edge[] = []
    let width = 0
    let height = 0
    let rowCount = 0
    let frameId = 0
    let lastFrameTime = performance.now()

    const initializeNodes = () => {
      nodes = []
      edges = []

      const spacing = 58
      const columnCount = Math.ceil(width / spacing) + 1
      rowCount = Math.ceil(height / spacing) + 1

      for (let column = 0; column < columnCount; column += 1) {
        for (let row = 0; row < rowCount; row += 1) {
          const x = column * spacing
          const y = row * spacing
          nodes.push({
            x,
            y,
            vx: 0,
            vy: 0,
            baseX: x,
            baseY: y,
            radius: Math.random() * 0.8 + 1,
            label: `${(column * 7).toString(16).toUpperCase()}:${(row * 11).toString(16).toUpperCase()}`,
            pulse: Math.random() * Math.PI * 2,
          })
        }
      }

      for (let column = 0; column < columnCount; column += 1) {
        for (let row = 0; row < rowCount; row += 1) {
          const index = column * rowCount + row
          if (row + 1 < rowCount) edges.push({ start: index, end: index + 1 })

          if (column + 1 < columnCount) {
            const rightIndex = (column + 1) * rowCount + row
            edges.push({ start: index, end: rightIndex })
            if (row + 1 < rowCount) {
              edges.push({ start: index, end: rightIndex + 1 })
            }
            if (row > 0) {
              edges.push({ start: index, end: rightIndex - 1 })
            }
          }
        }
      }
    }

    const draw = () => {
      context.clearRect(0, 0, width, height)
      const backgroundSegments: number[] = []
      const activeSegments: number[] = []
      const maxConnectionDistance = 82
      const maxConnectionDistanceSquared =
        maxConnectionDistance * maxConnectionDistance

      for (const edge of edges) {
        const start = nodes[edge.start]
        const end = nodes[edge.end]
        const dx = start.x - end.x
        const dy = start.y - end.y
        if (dx * dx + dy * dy > maxConnectionDistanceSquared) continue

        const centerX = (start.x + end.x) / 2
        const centerY = (start.y + end.y) / 2
        const nearCursor =
          mouse.active &&
          Math.hypot(mouse.x - centerX, mouse.y - centerY) < mouse.radius
        const segments = nearCursor ? activeSegments : backgroundSegments
        segments.push(start.x, start.y, end.x, end.y)
      }

      const drawSegments = (
        segments: number[],
        color: string,
        lineWidth: number,
      ) => {
        if (segments.length === 0) return
        context.beginPath()
        for (let index = 0; index < segments.length; index += 4) {
          context.moveTo(segments[index], segments[index + 1])
          context.lineTo(segments[index + 2], segments[index + 3])
        }
        context.strokeStyle = color
        context.lineWidth = lineWidth
        context.stroke()
      }

      drawSegments(backgroundSegments, 'rgba(255, 255, 255, 0.16)', 0.65)
      drawSegments(activeSegments, 'rgba(56, 189, 248, 0.55)', 0.9)

      for (const node of nodes) {
        const distance = mouse.active
          ? Math.hypot(mouse.x - node.x, mouse.y - node.y)
          : Number.POSITIVE_INFINITY
        const isNear = distance < mouse.radius
        const alpha = isNear ? 0.95 : 0.28 + Math.sin(node.pulse) * 0.1
        const radius = isNear
          ? node.radius * 2.1
          : node.radius + Math.sin(node.pulse) * 0.25

        context.beginPath()
        context.arc(node.x, node.y, Math.max(0.5, radius), 0, Math.PI * 2)
        context.fillStyle = isNear
          ? `rgba(56, 189, 248, ${alpha})`
          : `rgba(255, 255, 255, ${alpha})`
        context.fill()

        if (distance < 90) {
          const ringRadius = ((node.pulse * 10) % 26) + 4
          context.beginPath()
          context.arc(node.x, node.y, ringRadius, 0, Math.PI * 2)
          context.strokeStyle = `rgba(56, 189, 248, ${(1 - ringRadius / 34) * 0.45})`
          context.lineWidth = 0.8
          context.stroke()

          if (distance < 54 && node.pulse % 2 < 0.4) {
            context.font = '8px ui-monospace, SFMono-Regular, Consolas, monospace'
            context.fillStyle = 'rgba(125, 211, 252, 0.88)'
            context.fillText(node.label, node.x + 10, node.y - 9)
          }
        }
      }
    }

    const resize = () => {
      const bounds = canvas.getBoundingClientRect()
      const pixelRatio = Math.min(window.devicePixelRatio || 1, 2)
      width = bounds.width
      height = bounds.height
      canvas.width = Math.round(width * pixelRatio)
      canvas.height = Math.round(height * pixelRatio)
      context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0)
      initializeNodes()
      draw()
    }

    const handleMouseMove = (event: MouseEvent) => {
      const bounds = canvas.getBoundingClientRect()
      const inside =
        event.clientX >= bounds.left &&
        event.clientX <= bounds.right &&
        event.clientY >= bounds.top &&
        event.clientY <= bounds.bottom

      mouse.active = inside
      if (inside) {
        mouse.x = event.clientX - bounds.left
        mouse.y = event.clientY - bounds.top
      }
    }

    const handleMouseLeave = () => {
      mouse.active = false
    }

    const render = (time: number) => {
      const deltaSeconds = Math.min((time - lastFrameTime) / 1000, 0.05)
      lastFrameTime = time
      mouse.speed = mouse.active
        ? Math.hypot(
            mouse.x - mouse.previousX,
            mouse.y - mouse.previousY,
          ) / Math.max(deltaSeconds, 0.001)
        : 0
      mouse.previousX = mouse.x
      mouse.previousY = mouse.y

      if (!reducedMotion) {
        const damping = Math.pow(0.82, deltaSeconds * 60)
        for (const node of nodes) {
          node.pulse += deltaSeconds * 3
          let accelerationX = (node.baseX - node.x) * 18
          let accelerationY = (node.baseY - node.y) * 18
          const dx = node.x - mouse.x
          const dy = node.y - mouse.y
          const distance = Math.hypot(dx, dy)

          if (mouse.active && distance < mouse.radius && distance > 0) {
            const power = 1 - distance / mouse.radius
            const force = power * (1500 + Math.min(mouse.speed, 2400) * 0.35)
            accelerationX += (dx / distance) * force
            accelerationY += (dy / distance) * force
          }

          node.vx = (node.vx + accelerationX * deltaSeconds) * damping
          node.vy = (node.vy + accelerationY * deltaSeconds) * damping
          node.x += node.vx * deltaSeconds
          node.y += node.vy * deltaSeconds
        }
      }

      draw()
      if (!reducedMotion) frameId = window.requestAnimationFrame(render)
    }

    const resizeObserver = new ResizeObserver(resize)
    resizeObserver.observe(canvas)
    window.addEventListener('resize', resize)
    window.addEventListener('mousemove', handleMouseMove)
    window.addEventListener('mouseleave', handleMouseLeave)
    window.addEventListener('blur', handleMouseLeave)
    resize()
    if (!reducedMotion) frameId = window.requestAnimationFrame(render)

    return () => {
      resizeObserver.disconnect()
      window.cancelAnimationFrame(frameId)
      window.removeEventListener('resize', resize)
      window.removeEventListener('mousemove', handleMouseMove)
      window.removeEventListener('mouseleave', handleMouseLeave)
      window.removeEventListener('blur', handleMouseLeave)
    }
  }, [])

  return <canvas ref={canvasRef} className="constellation-panel-effect" aria-hidden="true" />
}
