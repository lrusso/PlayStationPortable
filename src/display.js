  // Core/HLE/sceDisplay.cpp, Core/HW/Display.cpp, Core/FrameTiming.cpp: the
  // vblank, the framebuffer on the screen, the flip and the frame skipping.
  //
  // JS: every vblank sets CORE_NEXTFRAME, so that Core_RunFrame returns once per
  // vblank: embed.js counts them to keep the pace against the real clock.
  // PPSSPP sleeps here instead (DoFrameTiming, DoFrameIdleTiming, lag sync) and
  // only returns when there is something new to show; here __DisplayTakePicture
  // tells it to core.js, which ends the frame of the page.
  var PSP_DISPLAY_MODE_LCD = 0
  var PSP_DISPLAY_SETBUF_IMMEDIATE = 0
  var PSP_DISPLAY_SETBUF_NEXTFRAME = 1

  // The vblank ends about 818 us after its interrupt, early in line 14.
  var DISPLAY_VBLANK_MS = 0.818
  // These are guesses of PPSSPP based on tests.
  var DISPLAY_VSYNC_START_MS = 0.5925
  var DISPLAY_VSYNC_END_MS = 0.7265
  // 1001 for the 59.94 Hz that the PSP has.
  var DISPLAY_FRAMERATE = 60
  var DISPLAY_FRAME_MS = 1001 / DISPLAY_FRAMERATE
  var DISPLAY_TIME_PER_VBLANK = 1.001 / DISPLAY_FRAMERATE
  var DISPLAY_HCOUNT_PER_VBLANK = 286

  // What the vblank interrupt costs the CPU: with no handler, and around the
  // handlers when there are some.
  var VBLANK_NO_HANDLER_US = 66
  var VBLANK_HANDLER_ENTRY_US = 29
  var VBLANK_HANDLER_EXIT_US = 40

  // For the automatic frame skipping, in vblanks. JS: PPSSPP waits for the real
  // clock where it measures the lag, so that a frame in time is always early.
  // Here embed.js waits: a vblank in time can come one or two late, since those
  // of one picture of the screen run together. Hence the margin. And embed.js
  // forgets the time that it can not make up for (three frames), so the old lag
  // fades here too, or it would skip for ever after one slow moment.
  var DISPLAY_LAG_SKIP = 2
  var DISPLAY_LAG_MAX = 3
  var DISPLAY_LAG_FADE = 0.01 // each vblank
  var DISPLAY_LAG_PAUSE_S = 0.25 // longer is a pause, not lag

  // How far past a vblank a paced frame is done.
  var DISPLAY_PACE_MARGIN_MS = 1

  var display_framebuf = { topaddr: 0x04000000, fmt: 3, stride: 512 }
  var display_latched = { topaddr: 0x04000000, fmt: 3, stride: 512 }
  var display_isLatched = false

  var display_enterVblankEvent = -1
  var display_leaveVblankEvent = -1
  var display_afterFlipEvent = -1

  var display_numSkippedFrames = 0
  var display_hasSetMode = false
  var display_resumeMode = 0
  var display_holdMode = 0
  var display_brightnessLevel = 84
  var display_mode = 0
  var display_width = 480
  var display_height = 272
  var display_wasPaused = false
  var display_flippedThisFrame = false
  var display_present = false // the flip has a new picture for the page
  var display_lastVblankTime = 0 // of the real clock, in seconds
  var display_lag = 0
  var display_numVBlanksSinceFlip = 0

  // [{ threadID, vcountUnblock }]: how many vblanks each one still waits
  var display_waitingThreads = []
  // The callback id, or the thread id with no callback: the vcount to wait for.
  var display_pausedWaits = {}

  // For ForceMax60FPS.
  var display_lastFlipsTooFrequent = 0
  var display_lastFlipCycles = 0
  var display_nextFlipCycles = 0

  // For limiting the frame rate to 30 fps.
  var display_lastVblankTicks = 0
  var display_pacedFrameDoneTicks = 0
  var display_flippedSincePacedFrame = false

  // Core/HW/Display.cpp
  var display_frameStartTicks = 0
  var display_numVBlanks = 0
  var display_vCount = 0
  var display_hCountBase = 0
  var display_isVblank = false

  // Frames per second, for the tools: vblanks, flips and pictures shown.
  var display_numFlips = 0
  var display_actualFlips = 0
  var display_lastFpsTime = 0
  var display_lastFpsFrame = 0
  var display_lastNumFlips = 0
  var display_lastActualFlips = 0
  var display_fps = { vps: 0, fps: 0, actualFps: 0 }

  // Seconds of the real clock.
  function time_now_d() {
    if (typeof performance !== "undefined" && performance.now) {
      return performance.now() / 1000
    }
    return new Date().getTime() / 1000
  }

  // ------------------------------------------------------ Core/HW/Display.cpp

  function display_calculateFPS() {
    var now = time_now_d()
    var frames
    if (now >= display_lastFpsTime + 1) {
      frames = display_numVBlanks - display_lastFpsFrame
      display_fps.actualFps = display_actualFlips - display_lastActualFlips
      display_fps.vps = frames / (now - display_lastFpsTime)
      display_fps.fps =
        (DISPLAY_FRAMERATE * (display_numFlips - display_lastNumFlips)) / frames
      display_lastFpsFrame = display_numVBlanks
      display_lastNumFlips = display_numFlips
      display_lastActualFlips = display_actualFlips
      display_lastFpsTime = now
    }
  }

  // { vps, fps, actualFps } of the last second.
  function __DisplayGetFPS() {
    return display_fps
  }

  function __DisplayGetFlipCount() {
    return display_actualFlips
  }

  function __DisplayGetNumVblanks() {
    return display_numVBlanks
  }

  function __DisplayGetVCount() {
    return display_vCount
  }

  function DisplayIsVblank() {
    return display_isVblank
  }

  function DisplayFrameStartTicks() {
    return display_frameStartTicks
  }

  function __DisplayGetCurrentHcount() {
    var ticksIntoFrame = CoreTiming_GetTicks() - display_frameStartTicks
    // Lines 0 to 285 fill a frame of 1001/60 ms. Line 0 starts at the vblank.
    var ticksPerFrame = Math.floor(
      (CoreTiming_GetClockFrequencyHz() * 1001) / 60000
    )
    return Math.floor(
      (ticksIntoFrame * DISPLAY_HCOUNT_PER_VBLANK) / ticksPerFrame
    )
  }

  function __DisplayGetAccumulatedHcount() {
    // Always a positive int: it wraps from 0x7fffffff to 0.
    return (display_hCountBase + __DisplayGetCurrentHcount()) & 0x7fffffff
  }

  function DisplayAdjustAccumulatedHcount(diff) {
    display_hCountBase = (display_hCountBase + diff) >>> 0
  }

  function DisplayFireVblankStart() {
    display_frameStartTicks = CoreTiming_GetTicks()
    display_numVBlanks++
    display_isVblank = true
    display_vCount++
    display_hCountBase += DISPLAY_HCOUNT_PER_VBLANK
    if (display_hCountBase > 0x7fffffff) {
      display_hCountBase -= 0x80000000
    }
  }

  function DisplayFireVblankEnd() {
    display_isVblank = false
    __IoVblank()
    __CtrlVblank()
  }

  function DisplayHWInit() {
    display_frameStartTicks = 0
    display_numVBlanks = 0
    display_isVblank = false
    display_vCount = 0
    display_hCountBase = 0
    display_numFlips = 0
    display_actualFlips = 0
    display_lastFpsTime = 0
    display_lastFpsFrame = 0
    display_lastNumFlips = 0
    display_lastActualFlips = 0
    display_fps = { vps: 0, fps: 0, actualFps: 0 }
  }

  // ------------------------------------------------- Core/HLE/sceDisplay.cpp

  // wakeUs: the extra exit cost of the threads this vblank released.
  function display_setVblankHandlerCosts(wakeUs) {
    __SetIntrHandlerCosts(
      PSP_VBLANK_INTR,
      usToCycles(VBLANK_HANDLER_ENTRY_US),
      usToCycles(VBLANK_HANDLER_EXIT_US + wakeUs)
    )
  }

  function __DisplayInit() {
    DisplayHWInit()
    display_setVblankHandlerCosts(0)
    display_hasSetMode = false
    display_mode = 0
    display_resumeMode = 0
    display_holdMode = 0
    display_brightnessLevel = 84
    display_width = 480
    display_height = 272
    display_numSkippedFrames = 0
    display_numVBlanksSinceFlip = 0
    display_flippedThisFrame = false
    display_present = false
    display_isLatched = false
    display_framebuf = {
      topaddr: 0x04000000,
      fmt: GE_FORMAT_8888,
      stride: 512,
    }
    display_latched = display_framebuf
    display_lastFlipsTooFrequent = 0
    display_lastFlipCycles = 0
    display_nextFlipCycles = 0
    display_lastVblankTicks = 0
    display_pacedFrameDoneTicks = 0
    display_flippedSincePacedFrame = false
    display_wasPaused = false
    display_lastVblankTime = 0
    display_lag = 0
    display_waitingThreads = []
    display_pausedWaits = {}

    display_enterVblankEvent = CoreTiming_RegisterEvent(
      "EnterVBlank",
      hleEnterVblank
    )
    display_leaveVblankEvent = CoreTiming_RegisterEvent(
      "LeaveVBlank",
      hleLeaveVblank
    )
    display_afterFlipEvent = CoreTiming_RegisterEvent("AfterFlip", hleAfterFlip)
    CoreTiming_ScheduleEvent(
      msToCycles(DISPLAY_FRAME_MS - DISPLAY_VBLANK_MS),
      display_enterVblankEvent,
      0
    )
    __KernelRegisterWaitTypeFuncs(
      WAITTYPE_VBLANK,
      __DisplayVblankBeginCallback,
      __DisplayVblankEndCallback
    )
  }

  function __DisplayShutdown() {
    display_waitingThreads = []
    display_pausedWaits = {}
  }

  function __DisplayVblankBeginCallback(threadID, prevCallbackId) {
    var pauseKey = prevCallbackId === 0 ? threadID : prevCallbackId
    var i
    // Each nesting level pauses under its own key.
    if (display_pausedWaits.hasOwnProperty(pauseKey)) {
      return
    }
    for (i = 0; i < display_waitingThreads.length; i++) {
      if (display_waitingThreads[i].threadID === threadID) {
        display_pausedWaits[pauseKey] =
          display_vCount + display_waitingThreads[i].vcountUnblock
        display_waitingThreads.splice(i, 1)
        return
      }
    }
    WARN_LOG(
      "sceDisplay",
      "sceDisplayWaitVblankCB: could not find waiting thread info."
    )
  }

  function __DisplayVblankEndCallback(threadID, prevCallbackId) {
    var pauseKey = prevCallbackId === 0 ? threadID : prevCallbackId
    var vcountUnblock
    if (!display_pausedWaits.hasOwnProperty(pauseKey)) {
      __KernelResumeThreadFromWait(threadID, 0)
      return
    }
    vcountUnblock = display_pausedWaits[pauseKey]
    delete display_pausedWaits[pauseKey]
    if (vcountUnblock <= display_vCount) {
      __KernelResumeThreadFromWait(threadID, 0)
      return
    }
    // Still has to wait a bit longer.
    display_waitingThreads.push({
      threadID: __KernelGetCurThread(),
      vcountUnblock: vcountUnblock - display_vCount,
    })
  }

  // The time passed while the emulation stood still is not lag.
  function __DisplaySetWasPaused() {
    display_wasPaused = true
  }

  // Every vblank: how many it is behind the real clock, from 0 to
  // DISPLAY_LAG_MAX.
  function display_measureLag() {
    var now = time_now_d()
    var elapsed = now - display_lastVblankTime
    if (display_wasPaused || display_lastVblankTime === 0) {
      display_lag = 0
    } else if (elapsed < DISPLAY_LAG_PAUSE_S) {
      display_lag = Math.max(
        0,
        Math.min(
          DISPLAY_LAG_MAX,
          display_lag +
            elapsed / DISPLAY_TIME_PER_VBLANK -
            1 -
            DISPLAY_LAG_FADE
        )
      )
    }
    display_lastVblankTime = now
    display_wasPaused = false
  }

  // Whether to skip the drawing of the next frame. The waits of DoFrameTiming
  // are in embed.js.
  function display_doFrameTiming() {
    if (g_Config.bAutoFrameSkip && !g_Config.bSkipBufferEffects) {
      // Falling behind: skips a frame, to see if it catches up.
      return display_lag > DISPLAY_LAG_SKIP
    }
    // Fixed: that many skipped for each one drawn.
    return (
      g_Config.iFrameSkip >= 1 && display_numSkippedFrames < g_Config.iFrameSkip
    )
  }

  function hleEnterVblank(vbCount, cyclesLate) {
    var released = 0
    var i
    var threadID
    var wakeUs
    var taken
    var handlers

    display_lastVblankTicks = CoreTiming_GetTicks() - cyclesLate
    display_measureLag()

    __PowerCheckLockedClock()
    DisplayFireVblankStart()

    CoreTiming_ScheduleEvent(
      msToCycles(DISPLAY_VBLANK_MS) - cyclesLate,
      display_leaveVblankEvent,
      vbCount + 1
    )

    // The interrupt takes about 66 us of CPU, or 78 us with a handler, which
    // runs 29 us in. It also releases the threads waiting for this vblank,
    // after the handlers: a lone waiter gets the CPU about 81 us after the
    // interrupt, or 91 us with a handler, and each extra waiter holds the first
    // back 3 us more. Which vblank a wait is for is decided here, so a thread
    // that starts waiting in between waits a whole frame.
    for (i = 0; i < display_waitingThreads.length; i++) {
      if (--display_waitingThreads[i].vcountUnblock === 0) {
        threadID = display_waitingThreads[i].threadID
        display_waitingThreads.splice(i--, 1)
        if (__KernelGetWaitID(threadID, WAITTYPE_VBLANK) === 1) {
          __KernelResumeThreadFromWait(
            threadID,
            __KernelGetWaitValue(threadID)
          )
          released++
        }
      }
    }
    wakeUs = released > 0 ? 7 + 3 * (released - 1) : 0
    display_setVblankHandlerCosts(wakeUs)

    taken = __InterruptsEnabled() && !__IsInInterrupt()
    handlers = __TriggerInterrupt(
      PSP_INTR_IMMEDIATE | PSP_INTR_ONLY_IF_ENABLED | PSP_INTR_ALWAYS_RESCHED,
      PSP_VBLANK_INTR,
      PSP_INTR_SUB_ALL
    )
    if (taken && handlers === 0) {
      downcount[0] -= usToCycles(VBLANK_NO_HANDLER_US + wakeUs)
    } else if (released && !taken) {
      // No interrupt to return from, so nothing else will hand them the CPU.
      __KernelReSchedule("vblank waiters released")
    }

    display_numVBlanksSinceFlip++

    if (display_isLatched) {
      display_framebuf = display_latched
      display_isLatched = false
      gpu_SetDisplayFramebuffer(
        display_framebuf.topaddr,
        display_framebuf.stride,
        display_framebuf.fmt
      )
      __DisplayFlip(cyclesLate)
    } else if (!display_flippedThisFrame) {
      // It has to flip even if sceDisplaySetFrameBuf was not called.
      __DisplayFlip(cyclesLate)
    }

    Core_NextFrame()
  }

  function __DisplayFlip(cyclesLate) {
    var noRecentFlip
    var fbDirty
    var fbReallyDirty
    var skipFrame

    display_flippedThisFrame = true
    // It only flips if the framebuffer was drawn to: this takes away the
    // flicker of the games that draw on what is shown. But at least once every
    // 10 vblanks.
    noRecentFlip =
      !g_Config.bSkipBufferEffects && display_numVBlanksSinceFlip >= 10
    fbDirty = gpu_FramebufferDirty()
    if (!fbDirty && !noRecentFlip) {
      return
    }

    display_calculateFPS()

    fbReallyDirty = gpu_FramebufferReallyDirty()
    if (fbReallyDirty || noRecentFlip) {
      display_present = true
      gpu_SetCurFramebufferDirty(fbReallyDirty)
      if (fbReallyDirty) {
        display_actualFlips++
      }
    }
    if (fbDirty) {
      display_numFlips++
    }

    skipFrame = display_doFrameTiming()
    // 4 means 1 drawn and 4 skipped. JS: the automatic one, with no number,
    // skips every other frame at most (PPSSPP needs both settings).
    if (display_numSkippedFrames >= (g_Config.iFrameSkip || 1)) {
      skipFrame = false
    }
    if (skipFrame) {
      // The GPU skips the next frame.
      gstate_c.skipDrawReason |= SKIPDRAW_SKIPFRAME
      display_numSkippedFrames++
    } else {
      gstate_c.skipDrawReason &= ~SKIPDRAW_SKIPFRAME
      display_numSkippedFrames = 0
    }

    CoreTiming_ScheduleEvent(0 - cyclesLate, display_afterFlipEvent, 0)
    display_numVBlanksSinceFlip = 0
  }

  function hleAfterFlip() {
    gpu_PSPFrame()
    PPGeNotifyFrame()
  }

  // Whether there is a new picture since the last call. Core_RunFrame shows it
  // only then: a frame that was skipped leaves an old one in the framebuffer.
  function __DisplayTakePicture() {
    var present = display_present
    display_present = false
    return present
  }

  function hleLeaveVblank(vbCount, cyclesLate) {
    display_flippedThisFrame = false
    CoreTiming_ScheduleEvent(
      msToCycles(DISPLAY_FRAME_MS - DISPLAY_VBLANK_MS) - cyclesLate,
      display_enterVblankEvent,
      vbCount
    )
    DisplayFireVblankEnd()
  }

  function sceDisplayIsVblank() {
    return display_isVblank ? 1 : 0
  }

  function __DisplayWaitForVblanks(reason, vblanks, callbacks, returnValue) {
    var ticksIntoFrame
    // Nothing can wait in an interrupt handler or with dispatch disabled, and
    // sceDisplaySetMode then returns 0 without waiting.
    if (__IsInInterrupt() || !__KernelIsDispatchEnabled()) {
      return
    }
    ticksIntoFrame = CoreTiming_GetTicks() - display_frameStartTicks
    // These calls take about 115 us: with the next vblank before that, a wait
    // is for the one after it.
    if (msToCycles(DISPLAY_FRAME_MS) - ticksIntoFrame <= usToCycles(115)) {
      vblanks++
    }
    display_waitingThreads.push({
      threadID: __KernelGetCurThread(),
      vcountUnblock: vblanks,
    })
    // Threads that wait again straight after a vblank take turns 12 us apart.
    hleEatMicro(6)
    __KernelWaitCurThread(
      WAITTYPE_VBLANK,
      1,
      returnValue || 0,
      0,
      !!callbacks,
      reason
    )
  }

  function sceDisplaySetMode(displayMode, displayWidth, displayHeight) {
    if (displayMode !== PSP_DISPLAY_MODE_LCD) {
      return SCE_KERNEL_ERROR_INVALID_MODE
    }
    if (displayWidth !== 480 || displayHeight !== 272) {
      return SCE_KERNEL_ERROR_INVALID_SIZE
    }
    display_hasSetMode = true
    display_mode = displayMode
    display_width = displayWidth
    display_height = displayHeight
    // On success, this implicitly waits for a vblank start.
    __DisplayWaitForVblanks("display mode", 1)
    return 0
  }

  function __DisplaySetFramebuf(topaddr, linesize, pixelFormat, sync) {
    var fbstate = { topaddr: topaddr, fmt: pixelFormat, stride: linesize }
    if (sync === PSP_DISPLAY_SETBUF_IMMEDIATE) {
      // Also the latched one, for any sceDisplayGetFrameBuf after this.
      display_framebuf = fbstate
      display_latched = fbstate
      gpu_SetDisplayFramebuffer(topaddr, linesize, pixelFormat)
      // The buffer is fine already, so it can flip now.
      if (!display_flippedThisFrame && !g_Config.bSkipBufferEffects) {
        __DisplayFlip(0)
      }
    } else {
      // The address waits for the vblank; the format and the stride are of the
      // current one immediately.
      display_latched = fbstate
      display_isLatched = true
      display_framebuf = {
        topaddr: display_framebuf.topaddr,
        fmt: pixelFormat,
        stride: linesize,
      }
    }
  }

  // For the compatibility flag ForceMax60FPS: how long to delay a thread that
  // flips more than once per vblank.
  function display_flipDelay(topaddr) {
    var delayCycles = 0
    var now
    var cyclesAhead
    if (
      topaddr === 0 ||
      display_framebuf.topaddr === 0 ||
      !g_CompatFlags.ForceMax60FPS ||
      (topaddr === display_framebuf.topaddr &&
        !g_CompatFlags.SplitFramebufferMargin)
    ) {
      return 0
    }
    now = CoreTiming_GetTicks()
    cyclesAhead = display_nextFlipCycles - now
    // Only when it is more than 1 ms, 30 times in a row: some games call this
    // too much in spurts.
    if (cyclesAhead > usToCycles(1000)) {
      if (display_lastFlipsTooFrequent >= 30) {
        delayCycles = cyclesAhead
      } else {
        ++display_lastFlipsTooFrequent
      }
    } else if (-display_lastFlipsTooFrequent < 30) {
      --display_lastFlipsTooFrequent
    }
    // A little less than a frame, or one mistake would leave it always ahead.
    display_lastFlipCycles = now
    display_nextFlipCycles =
      Math.max(display_lastFlipCycles, display_nextFlipCycles) +
      Math.floor(msToCycles(1001) / DISPLAY_FRAMERATE) -
      usToCycles(10)
    return delayCycles
  }

  function sceDisplaySetFramebuf(topaddr, linesize, pixelformat, sync) {
    var delayCycles
    if (
      sync !== PSP_DISPLAY_SETBUF_IMMEDIATE &&
      sync !== PSP_DISPLAY_SETBUF_NEXTFRAME
    ) {
      return SCE_KERNEL_ERROR_INVALID_MODE
    }
    if (
      topaddr !== 0 &&
      !Memory_IsRAMAddress(topaddr) &&
      !Memory_IsVRAMAddress(topaddr)
    ) {
      return SCE_KERNEL_ERROR_INVALID_POINTER
    }
    if ((topaddr & 0xf) !== 0) {
      return SCE_KERNEL_ERROR_INVALID_POINTER
    }
    if ((linesize & 0x3f) !== 0 || (linesize === 0 && topaddr !== 0)) {
      return SCE_KERNEL_ERROR_INVALID_SIZE
    }
    if (pixelformat < 0 || pixelformat > GE_FORMAT_8888) {
      return SCE_KERNEL_ERROR_INVALID_FORMAT
    }
    if (
      sync === PSP_DISPLAY_SETBUF_IMMEDIATE &&
      (pixelformat !== display_latched.fmt ||
        linesize !== display_latched.stride)
    ) {
      // It must change the latched one first.
      return SCE_KERNEL_ERROR_INVALID_MODE
    }

    hleEatCycles(290)

    delayCycles = display_flipDelay(topaddr)
    __DisplaySetFramebuf(topaddr, linesize, pixelformat, sync)
    if (topaddr !== 0) {
      display_flippedSincePacedFrame = true
    }
    // Not in an interrupt: the idle threads would starve.
    if (delayCycles > 0 && !__IsInInterrupt()) {
      return hleDelayResult(0, "set framebuf", cyclesToUs(delayCycles))
    }
    return 0
  }

  // The start of the vblank that ticks falls in. It can be in the future, for a
  // list the GE is not done with.
  function display_vblankAtOrBefore(ticks, frameCycles) {
    return (
      display_lastVblankTicks +
      Math.floor((ticks - display_lastVblankTicks) / frameCycles) * frameCycles
    )
  }

  function __DisplayLimitTo30FPS() {
    return !!g_CompatFlags.LimitFrameRateTo30
  }

  // For the games limited to 30 fps: when the GE is done with a frame.
  function __DisplayPaceFrameEnd(listStartTicks, doneTicks) {
    var frameCycles
    var endTicks = doneTicks
    if (display_lastVblankTicks === 0) {
      return doneTicks
    }
    frameCycles = msToCycles(DISPLAY_FRAME_MS)
    if (display_pacedFrameDoneTicks !== 0) {
      // The first list after a flip starts a new frame, and so does one that
      // starts after a vblank. The others are of the frame before.
      if (
        !display_flippedSincePacedFrame &&
        listStartTicks <
          display_vblankAtOrBefore(display_pacedFrameDoneTicks, frameCycles) +
            frameCycles
      ) {
        return doneTicks
      }
      // Just after the vblank two on from the one the frame before was done in.
      endTicks = Math.max(
        endTicks,
        display_vblankAtOrBefore(display_pacedFrameDoneTicks, frameCycles) +
          2 * frameCycles +
          msToCycles(DISPLAY_PACE_MARGIN_MS)
      )
    }
    display_pacedFrameDoneTicks = endTicks
    display_flippedSincePacedFrame = false
    return endTicks
  }

  // { topaddr, fmt, stride }. latchedMode: the one of the next vblank.
  function __DisplayGetFramebuf(latchedMode) {
    return latchedMode === PSP_DISPLAY_SETBUF_NEXTFRAME
      ? display_latched
      : display_framebuf
  }

  function display_writeOut(value, address) {
    if (Memory_IsValid4AlignedAddress(address)) {
      Memory_Write_U32(value, address)
    }
  }

  function sceDisplayGetFramebuf(
    topaddrPtr,
    linesizePtr,
    pixelFormatPtr,
    latchedMode
  ) {
    var fbState = __DisplayGetFramebuf(latchedMode)
    display_writeOut(fbState.topaddr, topaddrPtr)
    display_writeOut(fbState.stride, linesizePtr)
    display_writeOut(fbState.fmt, pixelFormatPtr)
    return 0
  }

  function sceDisplayWaitVblankStart() {
    __DisplayWaitForVblanks("vblank start waited", 1)
    return 0
  }

  function sceDisplayWaitVblankStartCB() {
    __DisplayWaitForVblanks("vblank start waited", 1, true)
    return 0
  }

  function display_waitVblank(callbacks) {
    if (!display_isVblank) {
      __DisplayWaitForVblanks("vblank waited", 1, callbacks)
      return 0
    }
    hleEatCycles(1110)
    hleReSchedule("vblank wait skipped")
    return 1
  }

  function sceDisplayWaitVblank() {
    return display_waitVblank(false)
  }

  function sceDisplayWaitVblankCB() {
    return display_waitVblank(true)
  }

  function display_waitVblankStartMulti(vblanks, callbacks) {
    if (vblanks <= 0) {
      return SCE_KERNEL_ERROR_INVALID_VALUE
    }
    if (!__KernelIsDispatchEnabled()) {
      return SCE_KERNEL_ERROR_CAN_NOT_WAIT
    }
    if (__IsInInterrupt()) {
      return SCE_KERNEL_ERROR_ILLEGAL_CONTEXT
    }
    __DisplayWaitForVblanks("vblank start multi waited", vblanks, callbacks)
    return 0
  }

  function sceDisplayWaitVblankStartMulti(vblanks) {
    return display_waitVblankStartMulti(vblanks, false)
  }

  function sceDisplayWaitVblankStartMultiCB(vblanks) {
    return display_waitVblankStartMulti(vblanks, true)
  }

  function sceDisplayGetVcount() {
    hleEatCycles(150)
    hleReSchedule("get vcount")
    return display_vCount
  }

  function sceDisplayGetCurrentHcount() {
    hleEatCycles(275)
    return __DisplayGetCurrentHcount()
  }

  function sceDisplayAdjustAccumulatedHcount(value) {
    if (value < 0) {
      return SCE_KERNEL_ERROR_INVALID_VALUE
    }
    // Since it includes the current hcount, the base changes by the difference.
    DisplayAdjustAccumulatedHcount(value - __DisplayGetAccumulatedHcount())
    return 0
  }

  function sceDisplayGetAccumulatedHcount() {
    var accumHCount = __DisplayGetAccumulatedHcount()
    hleEatCycles(235)
    return accumHCount
  }

  function sceDisplayGetFramePerSec() {
    return 59.9400599 // (9 MHz * 1) / (525 * 286)
  }

  function sceDisplayIsForeground() {
    return display_hasSetMode && display_framebuf.topaddr !== 0 ? 1 : 0
  }

  function sceDisplayGetMode(modeAddr, widthAddr, heightAddr) {
    display_writeOut(display_mode, modeAddr)
    display_writeOut(display_width, widthAddr)
    display_writeOut(display_height, heightAddr)
    return 0
  }

  function sceDisplayIsVsync() {
    var now = CoreTiming_GetTicks() - display_frameStartTicks
    return now >= msToCycles(DISPLAY_VSYNC_START_MS) &&
      now <= msToCycles(DISPLAY_VSYNC_END_MS)
      ? 1
      : 0
  }

  function sceDisplayGetResumeMode(resumeModeAddr) {
    display_writeOut(display_resumeMode, resumeModeAddr)
    return 0
  }

  function sceDisplaySetResumeMode(rMode) {
    // It seems to do nothing in the tests and accept all values.
    display_resumeMode = rMode
    return 0
  }

  function sceDisplayGetBrightness(levelAddr, otherAddr) {
    // The levels of a PSP: 44, 60, 72, 84 (with the charger only)
    display_writeOut(display_brightnessLevel, levelAddr)
    display_writeOut(0, otherAddr)
    return 0
  }

  function sceDisplaySetBrightness(level) {
    display_brightnessLevel = level
    return 0
  }

  function sceDisplaySetHoldMode(hMode) {
    // It seems to do nothing in the tests and accept all values.
    display_holdMode = hMode
    return 0
  }

  // From the type of the LCD panel, in the driver of 6.61.
  function sceDisplay_driver_996881D2() {
    return 0x0103000b
  }

  function display_table() {
    var noWait = HLE_NOT_DISPATCH_SUSPENDED
    var noIntr = HLE_NOT_IN_INTERRUPT | HLE_NOT_DISPATCH_SUSPENDED
    return [
      [0x0e20f177, sceDisplaySetMode, "sceDisplaySetMode", "x", "iii"],
      [0x289d82fe, sceDisplaySetFramebuf, "sceDisplaySetFrameBuf", "i", "xiii"],
      [0xeeda2e54, sceDisplayGetFramebuf, "sceDisplayGetFrameBuf", "x", "pppi"],
      [0x36cdfade, sceDisplayWaitVblank, "sceDisplayWaitVblank", "i", "", noWait],
      [0x984c27e7, sceDisplayWaitVblankStart, "sceDisplayWaitVblankStart", "i", "", noIntr],
      [0x40f1469c, sceDisplayWaitVblankStartMulti, "sceDisplayWaitVblankStartMulti", "i", "i"],
      [0x8eb9ec49, sceDisplayWaitVblankCB, "sceDisplayWaitVblankCB", "i", "", noWait],
      [0x46f186c3, sceDisplayWaitVblankStartCB, "sceDisplayWaitVblankStartCB", "i", "", noIntr],
      [0x77ed8b3a, sceDisplayWaitVblankStartMultiCB, "sceDisplayWaitVblankStartMultiCB", "i", "i"],
      [0xdba6c4c4, sceDisplayGetFramePerSec, "sceDisplayGetFramePerSec", "f", ""],
      [0x773dd3a3, sceDisplayGetCurrentHcount, "sceDisplayGetCurrentHcount", "i", ""],
      [0x210eab3a, sceDisplayGetAccumulatedHcount, "sceDisplayGetAccumulatedHcount", "i", ""],
      [0xa83ef139, sceDisplayAdjustAccumulatedHcount, "sceDisplayAdjustAccumulatedHcount", "i", "i"],
      [0x9c6eaad7, sceDisplayGetVcount, "sceDisplayGetVcount", "i", ""],
      [0xdea197d4, sceDisplayGetMode, "sceDisplayGetMode", "x", "ppp"],
      [0x7ed59bc4, sceDisplaySetHoldMode, "sceDisplaySetHoldMode", "x", "x"],
      [0xa544c486, sceDisplaySetResumeMode, "sceDisplaySetResumeMode", "x", "x"],
      [0xbf79f646, sceDisplayGetResumeMode, "sceDisplayGetResumeMode", "x", "p"],
      [0xb4f378fa, sceDisplayIsForeground, "sceDisplayIsForeground", "x", ""],
      [0x31c4baa8, sceDisplayGetBrightness, "sceDisplayGetBrightness", "x", "pp"],
      [0x9e3c6dc6, sceDisplaySetBrightness, "sceDisplaySetBrightness", "x", "ii"],
      [0x4d4e10ec, sceDisplayIsVblank, "sceDisplayIsVblank", "x", ""],
      [0x21038913, sceDisplayIsVsync, "sceDisplayIsVsync", "x", ""],
      [0x996881d2, sceDisplay_driver_996881D2, "sceDisplay_driver_996881D2", "x", ""],
    ]
  }

  function Register_sceDisplay() {
    RegisterHLEModule("sceDisplay", display_table())
  }

  function Register_sceDisplay_driver() {
    RegisterHLEModule("sceDisplay_driver", display_table())
  }
