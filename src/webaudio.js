  // JS only: the sound card. It takes the place of Core/HW/StereoResampler.cpp,
  // Core/HW/GranularMixer.cpp and the audio drivers.
  //
  // __AudioUpdate pushes 64 frames at a time in a ring, and they go out in blocks
  // of 512, each an AudioBuffer that starts exactly where the one before ends.
  // Only the page's thread schedules them, when the emulator pushes: what is
  // scheduled keeps playing while the emulator is busy.
  //
  // The emulator never makes exactly the sound that the card plays. PPSSPP has
  // two ways: StereoResampler changes the pitch a bit and drops the excess with a
  // crossfade, and GranularMixer repeats short granules when there is too little.
  // Here one thing does it all: when what is scheduled gets too short the sound
  // jumps some milliseconds back, and when it gets too long, some forward. The
  // jump is a crossfade, at the distance where the waves look most alike, so the
  // pitch stays and the joint is not heard. At full speed there is one every
  // many seconds; a slow computer gets slow sound without holes.
  //
  // Each block also carries 128 more frames that fade out, and the next one fades
  // in over them: together they are the sound itself. When the next one comes too
  // late, the sound ends without a click.
  var WA_RATE = 44100
  var WA_RING = 16384 // frames, a power of two
  var WA_BLOCK = 512 // frames of the context, more if its rate is high
  var WA_FADE = 128
  var WA_JOINT = 256 // frames of the crossfade of a jump
  var WA_JUMP = 440 // frames of a normal jump, give or take WA_SEARCH
  var WA_SEARCH = 240
  var WA_BUFFERS = 48 // more than what can be scheduled at once
  // Milliseconds scheduled: under the first the sound is stretched (at least: see
  // webaudio_low), and over low + WA_ROOM_MS it is shortened. So is it when it
  // never went under low + WA_EXCESS_MS in a second: that is delay for nothing.
  var WA_LOW_MS = 30
  var WA_ROOM_MS = 90
  var WA_EXCESS_MS = 40
  var WA_START_MS = 60
  var WA_MAX_MS = 250

  var webaudio_ctx = null
  var webaudio_gain = null
  var webaudio_enabled = true
  var webaudio_failed = false
  var webaudio_ring = new Int16Array(WA_RING * 2)
  var webaudio_write = 0 // frames written and read since the start
  var webaudio_read = 0
  var webaudio_frac = 0 // of a frame, when the context has another rate
  var webaudio_block = WA_BLOCK
  var webaudio_next = 0 // the frame of the context where the next block goes
  var webaudio_started = false // blocks are following one another
  var webaudio_low = WA_LOW_MS
  var webaudio_gap = 0 // the longest time lately without a push, in ms
  var webaudio_lastTime = 0
  var webaudio_rested = true // the block before had no jump
  var webaudio_least = Infinity // the shortest it was in this second, in ms
  var webaudio_leastEnd = 0
  var webaudio_excess = 0 // frames to drop
  var webaudio_buffers = []
  var webaudio_bufferIndex = 0
  var webaudio_in = null // Float32Array: the frames of a block, L and R apart
  var webaudio_inR = null
  var webaudio_a = new Float32Array(WA_JOINT)
  var webaudio_b = new Float32Array(WA_JOINT + WA_SEARCH * 2)
  var webaudio_stats = { blocks: 0, back: 0, forward: 0, underruns: 0 }

  function webaudio_ignore() {
    // a refused resume() or close() is not an error
  }

  // The Promises of the newer browsers must not be left with a rejection.
  function webaudio_settle(promise) {
    if (promise && typeof promise["then"] === "function") {
      promise["then"](null, webaudio_ignore)
    }
  }

  function webaudio_create() {
    var Context
    var rate
    var i
    var n
    if (webaudio_ctx || webaudio_failed || !globals.window) {
      return
    }
    Context = window["AudioContext"] || window["webkitAudioContext"]
    if (!Context) {
      webaudio_failed = true
      return
    }
    try {
      // The rate of the PSP, and the browser converts it well. Older ones ignore
      // the option, or refuse it: then the conversion is that of webaudio_render.
      webaudio_ctx = new Context({ sampleRate: WA_RATE })
    } catch (e) {
      webaudio_ctx = null
    }
    try {
      webaudio_ctx = webaudio_ctx || new Context()
      webaudio_gain = webaudio_ctx.createGain()
      webaudio_gain.gain.value = webaudio_enabled ? 1 : 0
      webaudio_gain.connect(webaudio_ctx.destination)
      rate = webaudio_ctx.sampleRate
      webaudio_block = WA_BLOCK * Math.max(1, Math.round(rate / 48000))
      webaudio_buffers = []
      for (i = 0; i < WA_BUFFERS; i++) {
        webaudio_buffers.push(
          webaudio_ctx.createBuffer(2, webaudio_block + WA_FADE, rate)
        )
      }
    } catch (e) {
      // no sound in this browser, but the game runs
      webaudio_failed = true
      webaudio_ctx = null
      return
    }
    n = Math.ceil(((webaudio_block + WA_FADE) * WA_RATE) / rate) + 8
    webaudio_in = new Float32Array(n)
    webaudio_inR = new Float32Array(n)
    webaudio_next = 0
    WebAudio_Clear()
  }

  // A context made before the user touches the page starts suspended, and the
  // browser complains in the console. So it is only made here if the page was
  // touched already (choosing the game does), and otherwise in WebAudio_Resume.
  function webaudio_isAllowed() {
    var activation = globals.window ? navigator["userActivation"] : null
    return !activation || activation["hasBeenActive"]
  }

  function WebAudio_Init() {
    if (webaudio_isAllowed()) {
      webaudio_create()
    }
  }

  // Inside a gesture of the user. It costs nothing once the sound is running.
  function WebAudio_Resume() {
    if (!webaudio_isAllowed()) {
      return
    }
    webaudio_create()
    if (
      webaudio_ctx &&
      webaudio_ctx.resume &&
      webaudio_ctx.state !== "running" &&
      webaudio_ctx.state !== "closed"
    ) {
      try {
        webaudio_settle(webaudio_ctx.resume())
      } catch (e) {
        // the next gesture tries again
      }
    }
  }

  function webaudio_isRunning() {
    // The first ones have no state.
    return (
      webaudio_ctx !== null &&
      (webaudio_ctx.state === undefined || webaudio_ctx.state === "running")
    )
  }

  // Silence (by the page, or while the game is paused). The emulation goes on.
  function WebAudio_SetEnabled(on) {
    var now
    on = !!on
    if (on === webaudio_enabled) {
      return
    }
    webaudio_enabled = on
    if (webaudio_ctx) {
      now = webaudio_ctx.currentTime
      webaudio_gain.gain.cancelScheduledValues(now)
      webaudio_gain.gain.setTargetAtTime(on ? 1 : 0, now, 0.005)
    }
    WebAudio_Clear()
  }

  // Forgets what is not scheduled yet.
  function WebAudio_Clear() {
    webaudio_read = webaudio_write
    webaudio_frac = 0
    webaudio_started = false
    webaudio_low = WA_LOW_MS
    webaudio_gap = 0
    webaudio_lastTime = 0
    webaudio_rested = true
    webaudio_least = Infinity
    webaudio_leastEnd = 0
    webaudio_excess = 0
  }

  function WebAudio_Shutdown() {
    var ctx = webaudio_ctx
    webaudio_ctx = null
    webaudio_gain = null
    webaudio_buffers = []
    WebAudio_Clear()
    if (ctx && ctx.close) {
      try {
        webaudio_settle(ctx.close())
      } catch (e) {
        // closed already
      }
    }
  }

  // The sound that is waiting to be heard, or -1 when there is no sound card
  // running to tell the time.
  function WebAudio_GetBufferedMs() {
    var ahead
    if (!webaudio_isRunning() || !webaudio_enabled) {
      return -1
    }
    ahead = webaudio_next / webaudio_ctx.sampleRate - webaudio_ctx.currentTime
    return (
      ((webaudio_write - webaudio_read) / WA_RATE + Math.max(0, ahead)) * 1000
    )
  }

  // data is an Int16Array of interleaved stereo at 44100 Hz.
  function WebAudio_Push(data, frames) {
    var ring = webaudio_ring
    var p
    var i
    if (!webaudio_enabled || !webaudio_isRunning()) {
      return
    }
    if (webaudio_write - webaudio_read + frames > WA_RING - 2048) {
      // Nothing takes it out: the card stopped. 2048 frames of the past stay, for
      // the jumps back.
      WebAudio_Clear()
    }
    p = (webaudio_write & (WA_RING - 1)) * 2
    for (i = 0; i < frames * 2; i++) {
      ring[p] = data[i]
      p = (p + 1) & (WA_RING * 2 - 1)
    }
    webaudio_write += frames
    webaudio_schedule()
  }

  // Where to go on from instead of from the frame at: the place around
  // at + distance whose sound is most like that at at.
  function webaudio_findJump(at, distance) {
    var ring = webaudio_ring
    var a = webaudio_a
    var b = webaudio_b
    var first = at + distance - WA_SEARCH
    var best = WA_SEARCH
    var bestScore = 0
    var energy = 0
    var sum
    var score
    var p
    var i
    var j
    for (i = 0; i < WA_JOINT; i++) {
      p = ((at + i) & (WA_RING - 1)) * 2
      a[i] = ring[p] + ring[p + 1]
    }
    for (i = 0; i < b.length; i++) {
      p = ((first + i) & (WA_RING - 1)) * 2
      b[i] = ring[p] + ring[p + 1]
    }
    for (i = 0; i < WA_JOINT; i += 2) {
      energy += b[i] * b[i]
    }
    // Every second frame and distance is enough to find it.
    for (i = 0; i < WA_SEARCH * 2; i += 2) {
      sum = 0
      for (j = 0; j < WA_JOINT; j += 2) {
        sum += a[j] * b[i + j]
      }
      if (sum > 0) {
        score = (sum * sum) / (energy + 1)
        if (score > bestScore) {
          bestScore = score
          best = i
        }
      }
      energy += b[i + WA_JOINT] * b[i + WA_JOINT] - b[i] * b[i]
    }
    return first + best
  }

  // Schedules all the blocks that there is sound for.
  function webaudio_schedule() {
    var ctx = webaudio_ctx
    var rate = ctx.sampleRate
    var now = ctx.currentTime
    var step = WA_RATE / rate
    // The frames of the ring that a block reads, with those of its fade.
    var need = Math.ceil((webaudio_block + WA_FADE) * step) + 4
    var available = webaudio_write - webaudio_read
    var lead
    var jump
    var gap

    if (available < need) {
      return
    }

    // A slow computer pushes the sound of a frame every 30 or 50 ms: what is
    // scheduled must last more than that.
    if (webaudio_lastTime) {
      gap = Math.min(100, (now - webaudio_lastTime) * 1000)
      webaudio_gap =
        gap > webaudio_gap ? gap : webaudio_gap * 0.99 + gap * 0.01
      webaudio_low = Math.max(
        WA_LOW_MS,
        webaudio_gap * 1.3 + 10 + (ctx["baseLatency"] || 0) * 1000
      )
    }
    webaudio_lastTime = now

    webaudio_least = Math.min(
      webaudio_least,
      (webaudio_next / rate - now) * 1000
    )
    if (now >= webaudio_leastEnd) {
      if (webaudio_least > webaudio_low + WA_EXCESS_MS && webaudio_leastEnd) {
        webaudio_excess = Math.floor(
          ((webaudio_least - webaudio_low - WA_EXCESS_MS / 2) * WA_RATE) / 1000
        )
      }
      webaudio_least = Infinity
      webaudio_leastEnd = now + 1
    }

    while (available >= need) {
      lead = (webaudio_next / rate - now) * 1000
      if (!webaudio_started || lead < 5) {
        // The first block, or there was a hole.
        if (webaudio_started) {
          webaudio_stats.underruns++
        }
        webaudio_started = true
        webaudio_next = Math.max(
          webaudio_next,
          Math.ceil((now + Math.max(WA_START_MS, webaudio_low) / 1000) * rate)
        )
        lead = (webaudio_next / rate - now) * 1000
      }
      if (lead > WA_MAX_MS) {
        return
      }
      jump = 0
      if (lead < webaudio_low) {
        // Every other block. In all of them, and farther, if it gets serious.
        webaudio_excess = 0
        if (webaudio_read > 2048) {
          if (lead < webaudio_low - 15) {
            jump = -WA_JUMP - 180
          } else if (webaudio_rested) {
            jump = -WA_JUMP
          }
        }
        if (jump) {
          jump = webaudio_findJump(webaudio_read, jump) - webaudio_read
          webaudio_stats.back++
        }
      } else if (webaudio_excess || lead > webaudio_low + WA_ROOM_MS) {
        // If there is not enough yet to jump over, there is time to wait for it.
        jump = available - need - WA_SEARCH - WA_JOINT
        if (jump < Math.max(WA_JUMP, webaudio_excess)) {
          return
        }
        jump = webaudio_findJump(webaudio_read, jump) - webaudio_read
        webaudio_excess = 0
        webaudio_least = Infinity
        webaudio_leastEnd = now + 1
        webaudio_stats.forward++
      }
      webaudio_rested = jump === 0
      webaudio_render(jump, step, need)
      available = webaudio_write - webaudio_read
    }
  }

  // Makes and schedules the block at webaudio_read, after a jump of some frames.
  function webaudio_render(jump, step, need) {
    var ring = webaudio_ring
    var mask = WA_RING - 1
    var inL = webaudio_in
    var inR = webaudio_inR
    var buffer = webaudio_buffers[webaudio_bufferIndex]
    var outL = buffer.getChannelData(0)
    var outR = buffer.getChannelData(1)
    var from = webaudio_read
    var block = webaudio_block
    var total = block + WA_FADE
    var scale = 1 / 32768
    var source
    var pos
    var w
    var p
    var q
    var i

    // The first frame is the one before, for the interpolation.
    if (jump) {
      for (i = 0; i < WA_JOINT; i++) {
        p = ((from - 1 + i) & mask) * 2
        q = ((from - 1 + jump + i) & mask) * 2
        w = i / WA_JOINT
        inL[i] = (ring[p] + (ring[q] - ring[p]) * w) * scale
        inR[i] = (ring[p + 1] + (ring[q + 1] - ring[p + 1]) * w) * scale
      }
      from += jump
      i = WA_JOINT
    } else {
      i = 0
    }
    for (; i < need; i++) {
      p = ((from - 1 + i) & mask) * 2
      inL[i] = ring[p] * scale
      inR[i] = ring[p + 1] * scale
    }

    if (step === 1) {
      for (i = 0; i < total; i++) {
        outL[i] = inL[i + 1]
        outR[i] = inR[i + 1]
      }
      webaudio_read = from + block
    } else {
      pos = webaudio_frac
      for (i = 0; i < total; i++) {
        p = Math.floor(pos)
        outL[i] = webaudio_hermite(inL, p, pos - p)
        outR[i] = webaudio_hermite(inR, p, pos - p)
        pos += step
      }
      pos = webaudio_frac + block * step
      p = Math.floor(pos)
      webaudio_read = from + p
      webaudio_frac = pos - p
    }

    for (i = 0; i < WA_FADE; i++) {
      w = (i + 0.5) / WA_FADE
      outL[i] *= w
      outR[i] *= w
      outL[block + i] *= 1 - w
      outR[block + i] *= 1 - w
    }

    source = webaudio_ctx.createBufferSource()
    source.buffer = buffer
    source.connect(webaudio_gain)
    source.start(webaudio_next / webaudio_ctx.sampleRate)
    webaudio_next += block
    webaudio_bufferIndex = (webaudio_bufferIndex + 1) % WA_BUFFERS
    webaudio_stats.blocks++
  }

  // Between the samples p + 1 and p + 2 of a: 4 points, 3rd order.
  function webaudio_hermite(a, p, t) {
    var y0 = a[p]
    var y1 = a[p + 1]
    var y2 = a[p + 2]
    var y3 = a[p + 3]
    var c1 = 0.5 * (y2 - y0)
    var c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3
    var c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2)
    return ((c3 * t + c2) * t + c1) * t + y1
  }
