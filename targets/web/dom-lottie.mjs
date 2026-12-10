// <Lottie> for the DOM target: replays a compiled draw program (lottie-format.md in @geastack/core) on a canvas.
// The returned canvas is also the handle `lottieRef` receives, as `ref` receives an element.
import { bind, reactiveClassName, reactiveStyle } from '@geajs/core/compiler-runtime'

const MAGIC = 0x544f4c47
const programs = new Map()
let styled = false

/** Reads a v1 program. Paths stay command and point arrays, so this runs without a canvas. */
export function decodeLottie(bytes) {
  if (bytes instanceof ArrayBuffer) bytes = new Uint8Array(bytes)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u8 = (at) => view.getUint8(at)
  const u16 = (at) => view.getUint16(at, true)
  const u32 = (at) => view.getUint32(at, true)
  const f32 = (at) => view.getFloat32(at, true)
  if (bytes.byteLength < 48 || u32(0) !== MAGIC) throw new Error('Not a compiled Lottie program')
  if (u16(4) !== 1) throw new Error(`Unsupported Lottie program version ${u16(4)}`)

  const paths = []
  for (let i = 0; i < u16(16); i++) {
    const at = u32(u32(24) + i * 4)
    const commands = Array.from(bytes.subarray(at + 4, at + 4 + u16(at)))
    const pointsAt = at + ((4 + commands.length + 3) & ~3)
    const points = Array.from({ length: u16(at + 2) * 2 }, (_, k) => f32(pointsAt + k * 4))
    paths.push({ commands, points })
  }

  const paints = []
  for (let i = 0; i < u16(18); i++) {
    const at = u32(28) + i * 16
    paints.push({
      stroke: u8(at) === 1,
      mode: u8(at + 1),
      join: u8(at + 2),
      color: `rgba(${u8(at + 4)}, ${u8(at + 5)}, ${u8(at + 6)}, ${u8(at + 7) / 255})`,
      width: f32(at + 8),
      miter: f32(at + 12),
    })
  }

  const matrices = []
  for (let i = 0; i < u16(20); i++) matrices.push([0, 1, 2, 3, 4, 5].map((k) => f32(u32(32) + i * 24 + k * 4)))

  const frames = []
  for (let f = 0; f < u16(6); f++) {
    const at = u32(u32(36) + f * 4)
    const count = u16(at)
    if (count === 0xffff) {
      frames.push(frames[f - 1] ?? [])
      continue
    }
    const ops = []
    for (let k = 0; k < count; k++) {
      const op = at + 12 + k * 8
      ops.push([u16(op), u16(op + 2), u16(op + 4), u8(op + 6)])
    }
    frames.push(ops)
  }

  const markers = []
  for (let i = 0; i < u16(22); i++) {
    const at = u32(40) + i * 32
    const name = new TextDecoder().decode(bytes.subarray(at + 4, at + 32)).replace(/\0.*$/s, '')
    markers.push({ from: u16(at), to: u16(at + 2), name })
  }

  return { width: u16(12), height: u16(14), fps: f32(8), frameCount: frames.length, paths, paints, matrices, frames, markers }
}

function toPath2D({ commands, points }) {
  const path = new Path2D()
  let at = 0
  const next = (count) => points.slice(at, (at += count * 2))
  for (const command of commands) {
    if (command === 0) path.moveTo(...next(1))
    else if (command === 1) path.lineTo(...next(1))
    else if (command === 2) path.bezierCurveTo(...next(3))
    else path.closePath()
  }
  return path
}

function loadProgram(src) {
  if (src instanceof ArrayBuffer || ArrayBuffer.isView(src)) return Promise.resolve(src).then(prepare)
  if (typeof src !== 'string') return Promise.reject(new Error('Lottie src must be a compiled program URL or its bytes'))
  if (!programs.has(src)) {
    const program = fetch(src)
      .then((response) => {
        if (!response.ok) throw new Error(`${src}: HTTP ${response.status}`)
        return response.arrayBuffer()
      })
      .then(prepare)
    programs.set(src, program)
  }
  return programs.get(src)
}

function prepare(bytes) {
  const program = decodeLottie(bytes)
  program.paths = program.paths.map(toPath2D)
  return program
}

function draw(canvas, context, program, frame) {
  // Fit the composition inside the canvas and centre it, as lottie-web does.
  const scale = Math.min(canvas.width / program.width, canvas.height / program.height)
  const x = (canvas.width - program.width * scale) / 2
  const y = (canvas.height - program.height * scale) / 2
  context.setTransform(1, 0, 0, 1, 0, 0)
  context.clearRect(0, 0, canvas.width, canvas.height)
  for (const [path, paintIndex, matrix, alpha] of program.frames[frame]) {
    const paint = program.paints[paintIndex]
    context.setTransform(scale, 0, 0, scale, x, y)
    context.transform(...program.matrices[matrix])
    context.globalAlpha = alpha / 255
    if (!paint.stroke) {
      context.fillStyle = paint.color
      context.fill(program.paths[path], paint.mode ? 'evenodd' : 'nonzero')
      continue
    }
    context.strokeStyle = paint.color
    context.lineWidth = paint.width
    context.lineCap = ['butt', 'round', 'square'][paint.mode]
    context.lineJoin = ['miter', 'round', 'bevel'][paint.join]
    context.miterLimit = paint.miter
    context.stroke(program.paths[path])
  }
}

export function Lottie(props, disposer) {
  // An unsized canvas lays out at its backing-store size, which the resize observer would keep multiplying by
  // devicePixelRatio. By default it fills the width at the composition's aspect ratio; any author CSS beats :where().
  if (!styled) {
    styled = true
    const style = document.createElement('style')
    style.textContent = ':where(canvas[data-lottie]) { display: block; width: 100%; }'
    document.head.append(style)
  }
  const canvas = document.createElement('canvas')
  canvas.dataset.lottie = ''
  const context = canvas.getContext('2d')
  let program = null
  let state = 'loading'
  let segment = null
  let queue = []
  let time = 0 // frames played into the segment
  let played = 0
  let frame = -1
  let speed = 1
  let direction = 'forward'
  let loop = false
  let request = 0
  let last = 0
  let disposed = false

  const emit = (name, payload) => props.subscriptions?.[name]?.(payload)
  // Segment and marker ends are exclusive, like lottie-web's playSegments.
  const bounds = () => segment ?? [0, program.frameCount]
  const length = () => bounds()[1] - bounds()[0]
  const frameAt = (t) => (direction === 'reverse' ? bounds()[1] - 1 - Math.floor(t) : bounds()[0] + Math.floor(t))
  const timeAt = (f) => (direction === 'reverse' ? bounds()[1] - 1 - f : f - bounds()[0])
  const inside = (marker, f) => f >= marker.from && f < marker.to

  function paint() {
    if (program && canvas.width && canvas.height) draw(canvas, context, program, frame)
  }

  function show(f) {
    if (f === frame) return
    frame = f
    paint()
    emit('frame', { currentFrame: f })
  }

  function tick() {
    const now = performance.now()
    time += ((now - last) / 1000) * program.fps * speed
    last = now
    while (time >= length()) {
      time -= length()
      if (queue.length) {
        segment = queue.shift()
        continue
      }
      played++
      // A numeric loop counts repeats after the first play, as in lottie-web.
      if (loop === true || played <= Number(loop)) {
        emit('loopCompleted')
        continue
      }
      return complete()
    }
    const previous = frame
    show(frameAt(time))
    for (const marker of program.markers) if (inside(marker, frame) && !inside(marker, previous)) emit('marker', marker.name)
    // A subscription may have paused, stopped or seeked.
    if (state === 'playing') request = requestAnimationFrame(tick)
  }

  function complete() {
    state = 'completed'
    played = 0
    show(frameAt(length() - 1))
    emit('complete')
  }

  function play() {
    if (state === 'playing') return
    if (state === 'completed') time = 0
    state = 'playing'
    last = performance.now()
    request = requestAnimationFrame(tick)
    emit('play')
  }

  function pause() {
    if (state !== 'playing') return
    cancelAnimationFrame(request)
    state = 'paused'
    emit('pause')
  }

  function stop() {
    cancelAnimationFrame(request)
    state = 'stopped'
    time = 0
    played = 0
    show(frameAt(0))
    emit('stop')
  }

  // Jumps and stops, like lottie-web's goToAndStop: the frame counts from the start of the current segment.
  function seek(target) {
    const f =
      typeof target === 'number'
        ? target
        : typeof target === 'string'
          ? program.markers.find((marker) => marker.name === target)?.from
          : Math.round(target.seconds * program.fps)
    if (f === undefined) return

    pause()
    state = 'paused'
    const [from, to] = bounds()
    const clamped = Math.min(to - 1, Math.max(from, from + Math.round(f)))
    time = timeAt(clamped)
    show(clamped)
  }

  // A queued segment waits for the one playing; with nothing playing it starts now.
  function playSegments(segments, { queue: append = false } = {}) {
    const list = typeof segments[0] === 'number' ? [segments] : [...segments]
    if (append && state === 'playing') {
      queue.push(...list)
      return
    }

    segment = list.shift()
    queue = list
    time = 0
    played = 0
    show(frameAt(0))
    play()
  }

  function setDirection(next) {
    direction = next
    if (program) time = timeAt(frame)
  }

  Object.defineProperties(canvas, {
    play: { value: play },
    pause: { value: pause },
    stop: { value: stop },
    seek: { value: seek },
    playSegments: { value: playSegments },
    setSpeed: { value: (next) => (speed = next) },
    setDirection: { value: setDirection },
    setLoop: { value: (next) => (loop = next) },
    state: { get: () => state },
    playableFrames: { get: () => (program ? length() : 0) },
    playableDuration: { get: () => (program ? length() / program.fps : 0) },
  })

  if ('class' in props) reactiveClassName(canvas, disposer, props, () => props.class)
  if ('style' in props) reactiveStyle(canvas, disposer, props, () => props.style)
  bind(
    disposer,
    props,
    () => props.speed ?? 1,
    (next) => (speed = next),
  )
  bind(
    disposer,
    props,
    () => props.loop ?? false,
    (next) => (loop = next),
  )
  bind(disposer, props, () => props.direction ?? 'forward', setDirection)

  // The backing store follows the CSS size at device resolution; resizing clears it.
  const observer = new ResizeObserver(() => {
    canvas.width = Math.round(canvas.clientWidth * devicePixelRatio)
    canvas.height = Math.round(canvas.clientHeight * devicePixelRatio)
    paint()
  })
  observer.observe(canvas)

  disposer.add(() => {
    disposed = true
    cancelAnimationFrame(request)
    observer.disconnect()
  })

  loadProgram(props.src).then(
    (loaded) => {
      if (disposed) return

      program = loaded
      canvas.style.aspectRatio = `${program.width} / ${program.height}`
      segment = props.segment ?? null
      state = 'stopped'
      show(frameAt(0))
      if (typeof props.lottieRef === 'function') props.lottieRef(canvas)
      emit('ready')
      if (props.autoplay && !matchMedia('(prefers-reduced-motion: reduce)').matches) play()
    },
    (error) => {
      if (disposed) return

      state = 'error'
      emit('error', error.message)
    },
  )

  return canvas
}
