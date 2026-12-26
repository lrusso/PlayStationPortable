  // Core/CoreTiming.cpp: the events of the emulated clock. Times are Numbers.
  var CPU_HZ = 222000000
  var MAX_SLICE_LENGTH = 100000000
  var INITIAL_SLICE_LENGTH = 20000

  // What is left of the slice. The CPU takes the cycles of each block from it
  // and comes back to CoreTiming_Advance when it goes below 0. In a typed array
  // so that compiled code reaches it: downcount[0].
  var downcount = new Int32Array(1)

  var ct_slicelength = INITIAL_SLICE_LENGTH
  var ct_globalTimer = 0
  var ct_idledCycles = 0
  var ct_lastGlobalTimeTicks = 0
  var ct_lastGlobalTimeUs = 0
  var ct_first = null
  var ct_types = [] // { name, callback }
  var ct_depth = 0

  function msToCycles(ms) {
    return Math.floor((CPU_HZ * ms) / 1000)
  }

  // The whole MHz and the rest separately, so that the product is exact.
  function usToCycles(us) {
    var rest = CPU_HZ % 1000000
    var cycles = ((CPU_HZ - rest) / 1000000) * us
    if (rest !== 0) {
      cycles += (rest * us) / 1000000
    }
    return cycles < 0 ? Math.ceil(cycles) : Math.floor(cycles)
  }

  function cyclesToUs(cycles) {
    var seconds = Math.floor(cycles / CPU_HZ)
    return (
      seconds * 1000000 +
      Math.floor(((cycles - seconds * CPU_HZ) * 1000000) / CPU_HZ)
    )
  }

  function CoreTiming_Init() {
    CPU_HZ = 222000000
    downcount[0] = INITIAL_SLICE_LENGTH
    ct_slicelength = INITIAL_SLICE_LENGTH
    ct_globalTimer = 0
    ct_idledCycles = 0
    ct_lastGlobalTimeTicks = 0
    ct_lastGlobalTimeUs = 0
    ct_first = null
    ct_types = []
    ct_depth = 0
  }

  function CoreTiming_ClearPendingEvents() {
    ct_first = null
  }

  function CoreTiming_UnregisterAllEvents() {
    ct_types = []
  }

  function CoreTiming_Shutdown() {
    CoreTiming_ClearPendingEvents()
    CoreTiming_UnregisterAllEvents()
  }

  function CoreTiming_GetTicks() {
    return ct_globalTimer + ct_slicelength - downcount[0]
  }

  function CoreTiming_GetIdleTicks() {
    return ct_idledCycles
  }

  function CoreTiming_GetGlobalTimeUs() {
    var ticks = CoreTiming_GetTicks() - ct_lastGlobalTimeTicks
    var seconds
    if (ticks > 4294967295) {
      // By whole seconds, so that nothing is rounded.
      seconds = Math.floor(ticks / CPU_HZ)
      ct_lastGlobalTimeUs += seconds * 1000000
      ct_lastGlobalTimeTicks += seconds * CPU_HZ
      ticks -= seconds * CPU_HZ
    }
    return ct_lastGlobalTimeUs + Math.floor((ticks * 1000000) / CPU_HZ)
  }

  function CoreTiming_GetGlobalTimeUsScaled() {
    return CoreTiming_GetGlobalTimeUs()
  }

  // Returns whether it changed.
  function CoreTiming_SetClockFrequencyHz(hz) {
    if (hz <= 0) {
      return true
    }
    if (hz === CPU_HZ) {
      return false
    }
    // The microseconds so far were at the old frequency.
    ct_lastGlobalTimeUs = CoreTiming_GetGlobalTimeUs()
    ct_lastGlobalTimeTicks = CoreTiming_GetTicks()
    CPU_HZ = hz
    __AudioCPUMHzChange()
    return true
  }

  function CoreTiming_GetClockFrequencyHz() {
    return CPU_HZ
  }

  // callback(userdata, cyclesLate). userdata is any value, compared with ===.
  function CoreTiming_RegisterEvent(name, callback) {
    ct_types.push({ name: name, callback: callback })
    return ct_types.length - 1
  }

  function CoreTiming_ScheduleEvent(cyclesIntoFuture, type, userdata) {
    var ne = {
      time: CoreTiming_GetTicks() + cyclesIntoFuture,
      type: type,
      userdata: userdata === undefined ? 0 : userdata,
      next: null,
    }
    var prev = null
    var cur = ct_first
    var diff
    while (cur && ne.time >= cur.time) {
      prev = cur
      cur = cur.next
    }
    ne.next = cur
    if (prev) {
      prev.next = ne
    } else {
      ct_first = ne
    }
    if (cyclesIntoFuture < downcount[0]) {
      diff = Math.max(cyclesIntoFuture, 0) - downcount[0]
      ct_slicelength += diff
      downcount[0] += diff
    }
  }

  // Takes out the events of the type with that userdata. Returns the cycles
  // left of the last one, 0 if there was none.
  function CoreTiming_UnscheduleEvent(type, userdata) {
    var result = 0
    var prev = null
    var cur = ct_first
    while (cur) {
      if (cur.type === type && cur.userdata === userdata) {
        result = cur.time - CoreTiming_GetTicks()
        if (prev) {
          prev.next = cur.next
        } else {
          ct_first = cur.next
        }
      } else {
        prev = cur
      }
      cur = cur.next
    }
    return result
  }

  function CoreTiming_RemoveEvent(type) {
    var prev = null
    var cur = ct_first
    while (cur) {
      if (cur.type === type) {
        if (prev) {
          prev.next = cur.next
        } else {
          ct_first = cur.next
        }
      } else {
        prev = cur
      }
      cur = cur.next
    }
  }

  function CoreTiming_IsScheduled(type) {
    var cur = ct_first
    while (cur) {
      if (cur.type === type) {
        return true
      }
      cur = cur.next
    }
    return false
  }

  function ct_processEvents() {
    var evt
    if (ct_depth >= 8) {
      return
    }
    ct_depth++
    while (ct_first && ct_first.time <= CoreTiming_GetTicks()) {
      evt = ct_first
      ct_first = evt.next
      ct_types[evt.type].callback(
        evt.userdata,
        CoreTiming_GetTicks() - evt.time
      )
    }
    ct_depth--
  }

  function CoreTiming_ForceCheck() {
    ct_globalTimer += ct_slicelength - downcount[0]
    downcount[0] = -1
    ct_slicelength = -1
  }

  function CoreTiming_Advance() {
    var target
    var diff
    ct_globalTimer += ct_slicelength - downcount[0]
    downcount[0] = ct_slicelength
    ct_processEvents()
    if (!ct_first) {
      if (ct_slicelength < 10000) {
        ct_slicelength += 10000
        downcount[0] += 10000
      }
      return
    }
    target = Math.min(ct_first.time - ct_globalTimer, MAX_SLICE_LENGTH)
    diff = target - ct_slicelength
    ct_slicelength += diff
    downcount[0] += diff
  }

  function CoreTiming_Idle(maxIdle) {
    var down = downcount[0]
    var executed
    var next
    if (maxIdle && down > maxIdle) {
      down = maxIdle
    }
    if (ct_first && down > 0) {
      executed = ct_slicelength - downcount[0]
      next = ct_first.time - ct_globalTimer
      if (next < executed + down) {
        down = next - executed
      }
    }
    if (down < 0) {
      down = 0
    }
    ct_idledCycles += down
    downcount[0] -= down
    if (downcount[0] === 0) {
      downcount[0] = -1
    }
  }
