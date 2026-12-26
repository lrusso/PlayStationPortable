  // Core/HLE/sceCtrl.cpp: the buttons and the analog stick.
  //
  // input.js tells what is held with __CtrlUpdateButtons and
  // __CtrlSetAnalogXY; the game sees it at the next sample.
  //
  // JS: left out are the rapid fire and the timed presses of the interface and
  // the debugger, the vibration (which no PSP has) and the replays.
  var CTRL_STICK_LEFT = 0
  var CTRL_STICK_RIGHT = 1

  var CTRL_SQUARE = 0x8000
  var CTRL_TRIANGLE = 0x1000
  var CTRL_CIRCLE = 0x2000
  var CTRL_CROSS = 0x4000
  var CTRL_UP = 0x0010
  var CTRL_DOWN = 0x0040
  var CTRL_LEFT = 0x0080
  var CTRL_RIGHT = 0x0020
  var CTRL_START = 0x0008
  var CTRL_SELECT = 0x0001
  var CTRL_LTRIGGER = 0x0100
  var CTRL_RTRIGGER = 0x0200

  // Buttons of the system, not used by games in general.
  var CTRL_HOME = 0x00010000
  var CTRL_HOLD = 0x00020000
  var CTRL_WLAN = 0x00040000
  var CTRL_REMOTE_HOLD = 0x00080000
  var CTRL_VOL_UP = 0x00100000
  var CTRL_VOL_DOWN = 0x00200000
  var CTRL_SCREEN = 0x00400000
  var CTRL_NOTE = 0x00800000
  var CTRL_DISC = 0x01000000
  var CTRL_MEMSTICK = 0x02000000
  var CTRL_FORWARD = 0x10000000
  var CTRL_BACK = 0x20000000
  var CTRL_PLAYPAUSE = 0x40000000

  // Never mapped to hardware, but some debug menus read them.
  var CTRL_L3 = 0x0002
  var CTRL_R3 = 0x0004
  var CTRL_L2 = 0x0400
  var CTRL_R2 = 0x0800

  var CTRL_MASK_DPAD = CTRL_UP | CTRL_DOWN | CTRL_LEFT | CTRL_RIGHT
  var CTRL_MASK_ACTION = CTRL_SQUARE | CTRL_TRIANGLE | CTRL_CIRCLE | CTRL_CROSS
  var CTRL_MASK_TRIGGER = CTRL_LTRIGGER | CTRL_RTRIGGER
  var CTRL_MASK_USER =
    CTRL_MASK_DPAD | CTRL_MASK_ACTION | CTRL_START | CTRL_SELECT |
    CTRL_MASK_TRIGGER | CTRL_HOME | CTRL_HOLD | CTRL_WLAN | CTRL_REMOTE_HOLD |
    CTRL_VOL_UP | CTRL_VOL_DOWN | CTRL_SCREEN | CTRL_NOTE | CTRL_L2 | CTRL_L3 |
    CTRL_R2 | CTRL_R3

  var CTRL_ANALOG_CENTER = 128
  var CTRL_MODE_DIGITAL = 0
  var CTRL_MODE_ANALOG = 1
  var NUM_CTRL_BUFFERS = 64
  var CTRL_WAIT_POSITIVE = 1
  var CTRL_WAIT_NEGATIVE = 2
  var CTRL_DATA_SIZE = 16

  var ctrl_analogEnabled = false
  var ctrl_latchBufs = 0
  var ctrl_oldButtons = 0

  // CtrlData: the time, the buttons and the two sticks (x, y, x, y) of each
  // sample, and what is held now.
  var ctrl_bufFrame = new Int32Array(NUM_CTRL_BUFFERS)
  var ctrl_bufButtons = new Int32Array(NUM_CTRL_BUFFERS)
  var ctrl_bufAnalog = new Uint8Array(NUM_CTRL_BUFFERS * 4)
  var ctrl_currentButtons = 0
  var ctrl_currentAnalog = new Uint8Array(4)
  var ctrl_buf = 0
  var ctrl_bufRead = 0

  var ctrl_latchMake = 0
  var ctrl_latchBreak = 0
  var ctrl_latchPress = 0
  var ctrl_latchRelease = 0
  var ctrl_dialogBtnMake = 0

  var ctrl_idleReset = -1
  var ctrl_idleBack = -1
  var ctrl_cycle = 0
  var ctrl_waitingThreads = []
  var ctrl_timer = -1

  // Buttons pressed since the last sample. A press and release that both land
  // between two samples would never be seen by the game otherwise.
  var ctrl_unsampledPresses = 0

  function ctrl_clampU8(v) {
    return v < 0 ? 0 : v > 255 ? 255 : v
  }

  // For the compatibility flag of Daxter, which rotates the analog input.
  function ctrl_rotateAnalog(o) {
    var angle = (15 / 360) * (2 * Math.PI)
    var x = ctrl_bufAnalog[o] - 128
    var y = ctrl_bufAnalog[o + 1] - 128
    ctrl_bufAnalog[o] = ctrl_clampU8(
      x * Math.cos(angle) - y * Math.sin(angle) + 128
    )
    ctrl_bufAnalog[o + 1] = ctrl_clampU8(
      x * Math.sin(angle) + y * Math.cos(angle) + 128
    )
  }

  function __CtrlUpdateLatch() {
    var buttons = ctrl_currentButtons | ctrl_unsampledPresses
    var changed = buttons ^ ctrl_oldButtons
    var o = ctrl_buf * 4
    var i

    ctrl_unsampledPresses = 0
    for (i = 0; i < 4; i++) {
      ctrl_bufAnalog[o + i] = ctrl_analogEnabled
        ? ctrl_currentAnalog[i]
        : CTRL_ANALOG_CENTER
    }
    if (ctrl_analogEnabled && g_CompatFlags.DaxterRotatedAnalogStick) {
      ctrl_rotateAnalog(o)
    }
    ctrl_bufButtons[ctrl_buf] = buttons
    ctrl_bufFrame[ctrl_buf] = lo32(CoreTiming_GetGlobalTimeUs())

    ctrl_latchMake |= buttons & changed
    ctrl_latchBreak |= ctrl_oldButtons & changed
    ctrl_latchPress |= buttons
    ctrl_latchRelease |= ~buttons
    ctrl_dialogBtnMake |= buttons & changed
    ctrl_latchBufs++
    ctrl_oldButtons = buttons

    ctrl_buf = (ctrl_buf + 1) % NUM_CTRL_BUFFERS
    // If it wrapped around, push the read head forward.
    if (ctrl_bufRead === ctrl_buf) {
      ctrl_bufRead = (ctrl_bufRead + 1) % NUM_CTRL_BUFFERS
    }
  }

  function __CtrlResetLatch() {
    var oldBufs = ctrl_latchBufs
    ctrl_latchMake = 0
    ctrl_latchBreak = 0
    ctrl_latchPress = 0
    ctrl_latchRelease = 0
    ctrl_latchBufs = 0
    return oldBufs
  }

  // What is held now, for the dialogs of the system.
  function __CtrlPeekButtons() {
    return ctrl_currentButtons
  }

  // [x, y] from -1 to 1, y up.
  function __CtrlPeekAnalog(stick) {
    return [
      (ctrl_currentAnalog[stick * 2] - 127.5) / 127.5,
      -(ctrl_currentAnalog[stick * 2 + 1] - 127.5) / 127.5,
    ]
  }

  // The buttons pressed since the last call, for the dialogs of the system.
  function __CtrlReadLatch() {
    var ret = ctrl_dialogBtnMake
    ctrl_dialogBtnMake = 0
    return ret
  }

  // Clearing happens first.
  function __CtrlUpdateButtons(bitsToSet, bitsToClear) {
    bitsToClear &= CTRL_MASK_USER
    bitsToSet &= CTRL_MASK_USER
    ctrl_unsampledPresses |= bitsToSet & ~ctrl_currentButtons
    ctrl_currentButtons = (ctrl_currentButtons & ~bitsToClear) | bitsToSet
  }

  // x and y from -1 to 1 in a square, y up.
  function __CtrlSetAnalogXY(stick, x, y) {
    ctrl_currentAnalog[stick * 2] = ctrl_clampU8(Math.ceil(x * 127.5 + 127.5))
    ctrl_currentAnalog[stick * 2 + 1] = ctrl_clampU8(
      Math.ceil(-y * 127.5 + 127.5)
    )
  }

  function __CtrlReadSingleBuffer(data, negative) {
    var buttons
    var i
    if (!Memory_IsValidRange(data, CTRL_DATA_SIZE)) {
      return 0
    }
    // Without the buttons that games may not see.
    buttons = ctrl_bufButtons[ctrl_bufRead] & CTRL_MASK_USER
    Memory_Write_U32(ctrl_bufFrame[ctrl_bufRead], data)
    Memory_Write_U32(negative ? ~buttons : buttons, data + 4)
    for (i = 0; i < 4; i++) {
      Memory_Write_U8(ctrl_bufAnalog[ctrl_bufRead * 4 + i], data + 8 + i)
    }
    Memory_Write_U32(0, data + 12)
    ctrl_bufRead = (ctrl_bufRead + 1) % NUM_CTRL_BUFFERS
    return 1
  }

  function __CtrlReadBuffer(ctrlDataPtr, nBufs, negative, peek) {
    var resetRead = ctrl_bufRead
    var availBufs = nBufs
    var done = 0
    var i
    if (nBufs > NUM_CTRL_BUFFERS) {
      return SCE_KERNEL_ERROR_INVALID_SIZE
    }
    if (!peek && !__KernelIsDispatchEnabled()) {
      return SCE_KERNEL_ERROR_CAN_NOT_WAIT
    }
    if (!peek && __IsInInterrupt()) {
      return SCE_KERNEL_ERROR_ILLEGAL_CONTEXT
    }
    // Peeks always work: they just go that many samples back from now.
    if (!peek) {
      availBufs = Math.min(
        nBufs,
        (ctrl_buf - ctrl_bufRead + NUM_CTRL_BUFFERS) % NUM_CTRL_BUFFERS
      )
    }
    ctrl_bufRead =
      (ctrl_buf - availBufs + NUM_CTRL_BUFFERS) % NUM_CTRL_BUFFERS
    for (i = 0; i < availBufs; i++) {
      done += __CtrlReadSingleBuffer(ctrlDataPtr + i * CTRL_DATA_SIZE, negative)
    }
    if (peek) {
      ctrl_bufRead = resetRead
    }
    return done
  }

  function __CtrlDoSample() {
    var threadID
    var wVal
    // Samples into the buffers and updates the latch.
    __CtrlUpdateLatch()

    // Wakes up a single thread that was waiting for the buffer.
    while (ctrl_waitingThreads.length && ctrl_buf !== ctrl_bufRead) {
      threadID = ctrl_waitingThreads.shift()
      wVal = __KernelGetWaitID(threadID, WAITTYPE_CTRL)
      // It may have been woken by something else.
      if (wVal) {
        __KernelResumeThreadFromWait(
          threadID,
          __CtrlReadSingleBuffer(
            __KernelGetWaitValue(threadID),
            wVal === CTRL_WAIT_NEGATIVE
          )
        )
        __KernelReSchedule("ctrl buffers updated")
        return
      }
    }
  }

  function __CtrlVblank() {
    // This always runs, so it makes sure that it is in vblank mode.
    if (ctrl_cycle === 0) {
      __CtrlDoSample()
    }
  }

  function __CtrlTimerUpdate(userdata, cyclesLate) {
    // This only runs in timer mode (ctrl_cycle > 0).
    CoreTiming_ScheduleEvent(
      usToCycles(ctrl_cycle) - cyclesLate,
      ctrl_timer,
      0
    )
    __CtrlDoSample()
  }

  function __CtrlInit() {
    ctrl_timer = CoreTiming_RegisterEvent("CtrlSampleTimer", __CtrlTimerUpdate)
    ctrl_idleReset = -1
    ctrl_idleBack = -1
    ctrl_cycle = 0
    ctrl_buf = 1
    ctrl_bufRead = 0
    ctrl_oldButtons = 0
    ctrl_dialogBtnMake = 0
    __CtrlResetLatch()
    // It starts with everything released.
    ctrl_latchRelease = -1
    ctrl_unsampledPresses = 0
    ctrl_currentButtons = 0
    ctrl_analogEnabled = false
    ctrl_waitingThreads = []
    fillArray(ctrl_currentAnalog, CTRL_ANALOG_CENTER)
    fillArray(ctrl_bufAnalog, CTRL_ANALOG_CENTER)
    fillArray(ctrl_bufButtons, 0)
    fillArray(ctrl_bufFrame, 0)
  }

  function __CtrlShutdown() {
    ctrl_waitingThreads = []
  }

  function sceCtrlSetSamplingCycle(cycle) {
    var prev = ctrl_cycle
    if ((cycle > 0 && cycle < 5555) || cycle > 20000) {
      return SCE_KERNEL_ERROR_INVALID_VALUE
    }
    ctrl_cycle = cycle
    if (prev > 0) {
      CoreTiming_UnscheduleEvent(ctrl_timer, 0)
    }
    if (cycle > 0) {
      CoreTiming_ScheduleEvent(usToCycles(ctrl_cycle), ctrl_timer, 0)
    }
    return prev
  }

  function sceCtrlGetSamplingCycle(cyclePtr) {
    if (Memory_IsValidAddress(cyclePtr)) {
      Memory_Write_U32(ctrl_cycle, cyclePtr)
    }
    return 0
  }

  function sceCtrlSetSamplingMode(mode) {
    var retVal = ctrl_analogEnabled ? CTRL_MODE_ANALOG : CTRL_MODE_DIGITAL
    if (mode > 1) {
      return SCE_KERNEL_ERROR_INVALID_MODE
    }
    ctrl_analogEnabled = mode === CTRL_MODE_ANALOG
    return retVal
  }

  function sceCtrlGetSamplingMode(modePtr) {
    if (Memory_IsValidAddress(modePtr)) {
      Memory_Write_U32(
        ctrl_analogEnabled ? CTRL_MODE_ANALOG : CTRL_MODE_DIGITAL,
        modePtr
      )
    }
    return 0
  }

  // Hides buttons from the programs in user mode, which do not get those here.
  function sceCtrlSetButtonIntercept() {
    return 0
  }

  function sceCtrlSetIdleCancelThreshold(idleReset, idleBack) {
    if (idleReset < -1 || idleBack < -1 || idleReset > 128 || idleBack > 128) {
      return SCE_KERNEL_ERROR_INVALID_VALUE
    }
    ctrl_idleReset = idleReset
    ctrl_idleBack = idleBack
    return 0
  }

  function sceCtrlGetIdleCancelThreshold(idleResetPtr, idleBackPtr) {
    if (idleResetPtr && !Memory_IsValid4AlignedAddress(idleResetPtr)) {
      return SCE_KERNEL_ERROR_PRIV_REQUIRED
    }
    if (idleBackPtr && !Memory_IsValid4AlignedAddress(idleBackPtr)) {
      return SCE_KERNEL_ERROR_PRIV_REQUIRED
    }
    if (idleResetPtr) {
      Memory_Write_U32(ctrl_idleReset, idleResetPtr)
    }
    if (idleBackPtr) {
      Memory_Write_U32(ctrl_idleBack, idleBackPtr)
    }
    return 0
  }

  function ctrl_readBuffer(ctrlDataPtr, nBufs, negative) {
    var done = __CtrlReadBuffer(ctrlDataPtr, nBufs, negative, false)
    hleEatCycles(330)
    if (done === 0) {
      ctrl_waitingThreads.push(__KernelGetCurThread())
      __KernelWaitCurThread(
        WAITTYPE_CTRL,
        negative ? CTRL_WAIT_NEGATIVE : CTRL_WAIT_POSITIVE,
        ctrlDataPtr,
        0,
        false,
        "ctrl buffer waited"
      )
    }
    return done
  }

  function sceCtrlReadBufferPositive(ctrlDataPtr, nBufs) {
    return ctrl_readBuffer(ctrlDataPtr, nBufs, false)
  }

  function sceCtrlReadBufferNegative(ctrlDataPtr, nBufs) {
    return ctrl_readBuffer(ctrlDataPtr, nBufs, true)
  }

  function ctrl_peekBuffer(ctrlDataPtr, nBufs, negative) {
    var done = __CtrlReadBuffer(ctrlDataPtr, nBufs, negative, true)
    // 0.2 us more for each sample copied: 15 us for 64 on hardware.
    hleEatCycles(330 + 45 * Math.max(done, 0))
    return done
  }

  function sceCtrlPeekBufferPositive(ctrlDataPtr, nBufs) {
    return ctrl_peekBuffer(ctrlDataPtr, nBufs, false)
  }

  function sceCtrlPeekBufferNegative(ctrlDataPtr, nBufs) {
    return ctrl_peekBuffer(ctrlDataPtr, nBufs, true)
  }

  function __CtrlWriteUserLatch(userLatch) {
    if (!Memory_IsValidRange(userLatch, 16)) {
      return
    }
    Memory_Write_U32(ctrl_latchMake & CTRL_MASK_USER, userLatch)
    Memory_Write_U32(ctrl_latchBreak & CTRL_MASK_USER, userLatch + 4)
    Memory_Write_U32(ctrl_latchPress & CTRL_MASK_USER, userLatch + 8)
    Memory_Write_U32(
      ctrl_latchBufs > 0
        ? ctrl_latchRelease | ~CTRL_MASK_USER
        : ctrl_latchRelease,
      userLatch + 12
    )
  }

  function sceCtrlPeekLatch(latchDataPtr) {
    __CtrlWriteUserLatch(latchDataPtr)
    return ctrl_latchBufs
  }

  function sceCtrlReadLatch(latchDataPtr) {
    __CtrlWriteUserLatch(latchDataPtr)
    return __CtrlResetLatch()
  }

  function ctrl_table() {
    return [
      [0x3e65a0ea, null, "sceCtrlInit", "", ""],
      [0x1f4011e6, sceCtrlSetSamplingMode, "sceCtrlSetSamplingMode", "x", "x"],
      [0x6a2774f3, sceCtrlSetSamplingCycle, "sceCtrlSetSamplingCycle", "x", "x"],
      [0x02baad91, sceCtrlGetSamplingCycle, "sceCtrlGetSamplingCycle", "i", "x"],
      [0xda6b76a1, sceCtrlGetSamplingMode, "sceCtrlGetSamplingMode", "i", "x"],
      [0x1f803938, sceCtrlReadBufferPositive, "sceCtrlReadBufferPositive", "i", "xx"],
      [0x3a622550, sceCtrlPeekBufferPositive, "sceCtrlPeekBufferPositive", "i", "xx"],
      [0xc152080a, sceCtrlPeekBufferNegative, "sceCtrlPeekBufferNegative", "i", "xx"],
      [0x60b81f86, sceCtrlReadBufferNegative, "sceCtrlReadBufferNegative", "i", "xx"],
      [0xb1d0e5cd, sceCtrlPeekLatch, "sceCtrlPeekLatch", "i", "x"],
      [0x0b588501, sceCtrlReadLatch, "sceCtrlReadLatch", "i", "x"],
      [0x348d99d4, null, "sceCtrlSetSuspendingExtraSamples", "", ""],
      [0xaf5960f3, null, "sceCtrlGetSuspendingExtraSamples", "", ""],
      [0xa68fd260, null, "sceCtrlClearRapidFire", "", ""],
      [0x6841be1a, null, "sceCtrlSetRapidFire", "", ""],
      [0xa7144800, sceCtrlSetIdleCancelThreshold, "sceCtrlSetIdleCancelThreshold", "i", "ii"],
      [0x687660fa, sceCtrlGetIdleCancelThreshold, "sceCtrlGetIdleCancelThreshold", "i", "xx"],
      // These take a port first: (int port, data, int count).
      [0x5a36b1c2, null, "sceCtrlPeekBufferPositive2", "", ""],
      [0x239a6ba7, null, "sceCtrlPeekBufferNegative2", "", ""],
      [0x1098030b, null, "sceCtrlReadBufferPositive2", "", ""],
      [0x7c3675ab, null, "sceCtrlReadBufferNegative2", "", ""],
      // The driver of 3.71 and later.
      [0xc4aad55f, sceCtrlPeekBufferPositive, "sceCtrlPeekBufferPositive", "i", "xx"],
      [0x454455ac, sceCtrlReadBufferPositive, "sceCtrlReadBufferPositive", "i", "xx"],
      [0x7ca723dc, sceCtrlSetButtonIntercept, "sceCtrlSetButtonIntercept", "i", "xi"],
      [0x28e71a16, sceCtrlSetSamplingMode, "sceCtrlSetSamplingMode", "x", "x"],
      [0x6d74bf08, sceCtrlSetSamplingCycle, "sceCtrlSetSamplingCycle", "x", "x"],
    ]
  }

  function Register_sceCtrl() {
    RegisterHLEModule("sceCtrl", ctrl_table())
  }

  function Register_sceCtrl_driver() {
    RegisterHLEModule("sceCtrl_driver", ctrl_table())
  }
