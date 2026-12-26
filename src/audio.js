  // Core/HLE/sceAudio.cpp, Core/HLE/__sceAudio.cpp, Core/HLE/sceVaudio.cpp,
  // Core/HLE/sceAudioRouting.cpp: the sound output of the PSP.
  //
  // Channels 0 to 7 go through a mixer that reads 64 samples at a time straight
  // out of the memory of the game. Channel 8 is one with three names (Output2,
  // SRC and Vaudio), holds two buffers and is resampled. The blocking calls are
  // no queue: a second thread that finds a channel full is told it is busy. See
  // docs/sceAudio.md of PPSSPP. The result goes to webaudio.js.
  var PSP_AUDIO_FORMAT_STEREO = 0
  var PSP_AUDIO_FORMAT_MONO = 0x10
  var PSP_AUDIO_CHANNEL_MAX = 8
  // Mixer channels wait on their own index plus one.
  var PSP_AUDIO_SRC_WAIT_ID = PSP_AUDIO_CHANNEL_MAX + 1
  var PSP_AUDIO_SAMPLE_MAX = 65536 - 64
  var PSP_AUDIO_ERROR_SRC_FORMAT_4 = -2147483645 // 0x80000003

  // AudioPrefetch: how many samples of a buffer the hardware reads ahead.
  var AUDIO_PREFETCH_MIXER_SAMPLES = 64
  var AUDIO_PREFETCH_SRC_SAMPLES = 8

  var AUDIO_HW_SAMPLE_RATE = 44100
  var AUDIO_HW_BLOCK_SIZE = 64

  // Core/Util/AudioFormat.h
  function clamp_s16(i) {
    return i > 32767 ? 32767 : i < -32768 ? -32768 : i
  }

  // Core/Config.cpp
  function Volume100ToMultiplier(volume) {
    // Switch to linear above the 1.0 point.
    if (volume > 100) {
      return volume / 100
    }
    return fround(Math.pow(fround(volume * fround(0.01)), 1.75))
  }

  // The start of the buffer a channel is playing, read out of memory when it
  // became the current one: the hardware reads ahead of what is heard, so a game
  // can write over it. Stereo pairs, mono duplicated.
  function AudioPrefetch() {
    this.samples = new Int16Array(AUDIO_PREFETCH_MIXER_SAMPLES * 2)
    this.count = 0
  }

  AudioPrefetch.prototype.Latch = function (address, numSamples, maxSamples, mono) {
    var n = Math.min(numSamples, maxSamples, AUDIO_PREFETCH_MIXER_SAMPLES)
    var src
    var s
    this.count = 0
    if (address === 0 || !Memory_IsValidRange(address, n * (mono ? 2 : 4))) {
      return
    }
    src = Memory_Offset(address) >> 1
    for (s = 0; s < n; s++) {
      this.samples[s * 2] = HEAP16[mono ? src + s : src + s * 2]
      this.samples[s * 2 + 1] = HEAP16[mono ? src + s : src + s * 2 + 1]
    }
    this.count = n
  }

  // A channel the software mixer walks. It holds one buffer, and has room for
  // one parked thread.
  function AudioChannel(index) {
    this.index = index
    this.prefetch = new AudioPrefetch()
    this.clear()
  }

  AudioChannel.prototype.clear = function () {
    this.reserved = false
    this.leftVolume = 0
    this.rightVolume = 0
    this.format = 0
    this.sampleCount = 0 // buffer size agreed at reserve time
    // It walks forward as the mixer consumes the buffer, and drops back to zero
    // when remainingSamples runs out. An output with a null pointer sets only
    // remainingSamples.
    this.sampleAddress = 0
    this.remainingSamples = 0
    this.bufferAddress = 0
    this.prefetch.count = 0
    // What the parked thread wanted to hand over
    this.waitingThread = 0
    this.waitingAddress = 0
    this.waitingLeftVolume = 0
    this.waitingRightVolume = 0
  }

  // Channel 8: its two DMA descriptors point straight at the game's buffers.
  function AudioSRCChannel() {
    this.prefetch = new AudioPrefetch() // of the first buffer
    this.bufferAddress = new Uint32Array(2)
    this.bufferSamples = new Int32Array(2)
    this.waitingThreads = []
    this.clear()
  }

  AudioSRCChannel.prototype.clear = function () {
    this.reserved = false
    this.leftVolume = 0
    this.rightVolume = 0
    this.format = 0
    this.sampleCount = 0
    this.bufferCount = 0
    this.playedSamples = 0 // consumed from the first buffer
    this.frac = 0 // 16.16 position between two input samples
    this.prefetch.count = 0
    // A finished buffer that nobody waited for yet: the next call takes it. It
    // is why the first output after an idle period does not block.
    this.completion = false
    this.waitingThreads.length = 0
    this.bufferAddress[0] = 0
    this.bufferAddress[1] = 0
    this.bufferSamples[0] = 0
    this.bufferSamples[1] = 0
  }

  AudioSRCChannel.prototype.reset = function () {
    __AudioWakeThreads(this, SCE_ERROR_AUDIO_CHANNEL_NOT_RESERVED)
    this.clear()
  }

  AudioSRCChannel.prototype.Full = function () {
    return this.bufferCount >= 2
  }

  var g_audioChans = []
  var g_audioSRC = null

  var eventAudioUpdate = -1
  var mixFrequency = 44100
  var srcFrequency = 0
  var audioIntervalCycles = 0
  var audio_mixBuffer = new Int32Array(AUDIO_HW_BLOCK_SIZE * 2)
  var audio_outBuffer = new Int16Array(AUDIO_HW_BLOCK_SIZE * 2)
  var audio_volume = -1
  var audio_multiplier = 1

  // Both read 0 at boot on a PSP.
  var defaultRoutingMode = 0
  var defaultRoutingVolMode = 0
  // sceAudioInput fails until sceAudioInputInit.
  var audioInputInited = false

  // The mixer's DMA is still playing the last block it was handed, which had
  // samples in it: a buffer arriving then waits for the next block.
  var mixerDMABusy = false
  // Set while __AudioUpdate runs, so a buffer accepted from inside it does not
  // try to start the DMA again.
  var audioMixing = false
  // Set while that mixing happens underneath a syscall.
  var audioMixingInSyscall = false

  function hleAudioUpdate(userdata, cyclesLate) {
    // Schedule the next cycle first. __AudioUpdate() may consume cycles.
    CoreTiming_ScheduleEvent(audioIntervalCycles - cyclesLate, eventAudioUpdate, 0)
    __AudioUpdate()
  }

  // JS: the event AudioUpdateHost, that does nothing in PPSSPP, is left out.
  function __AudioCPUMHzChange() {
    audioIntervalCycles = Math.floor(
      (usToCycles(1000000) * AUDIO_HW_BLOCK_SIZE) / AUDIO_HW_SAMPLE_RATE
    )
  }

  function __AudioInit() {
    var i
    mixerDMABusy = false
    audioMixing = false
    audioMixingInSyscall = false
    mixFrequency = 44100
    srcFrequency = 0
    __AudioCPUMHzChange()
    eventAudioUpdate = CoreTiming_RegisterEvent("AudioUpdate", hleAudioUpdate)
    CoreTiming_ScheduleEvent(audioIntervalCycles, eventAudioUpdate, 0)
    g_audioChans = []
    for (i = 0; i < PSP_AUDIO_CHANNEL_MAX; i++) {
      g_audioChans.push(new AudioChannel(i))
    }
    g_audioSRC = new AudioSRCChannel()
    __AudioRoutingInit()
    audioInputInited = false
    fillArray(audio_mixBuffer, 0)
    WebAudio_Clear()
  }

  function __AudioShutdown() {
    var i
    for (i = 0; i < g_audioChans.length; i++) {
      g_audioChans[i].clear()
    }
    if (g_audioSRC) {
      g_audioSRC.clear()
    }
    WebAudio_Clear()
  }

  // Switching threads is fine from the timing event, but not from inside an
  // output call, whose result is not written yet: there it is left for the end
  // of the syscall.
  function __AudioReScheduleAfterWake() {
    if (audioMixingInSyscall) {
      hleReSchedule("audio drain")
    } else {
      __KernelReSchedule("audio drain")
    }
  }

  // Only channels 0-7: the SRC channel is on its own DMA.
  function __AudioAnyChannelPlaying() {
    var i
    for (i = 0; i < PSP_AUDIO_CHANNEL_MAX; i++) {
      if (g_audioChans[i].sampleAddress !== 0) {
        return true
      }
    }
    return false
  }

  // The driver starts the mixer's DMA the moment the first buffer arrives, and
  // its thread, which outranks whoever called, fills a block at once. So the
  // first 64 samples are gone before the output call returns. Moving the phase of
  // the mix event to the arrival of the buffer reproduces that.
  function __AudioStartMixerDMA() {
    if (audioMixing) {
      return
    }
    // Bringing the DMA and the codec up costs over 100us on hardware.
    hleEatCycles(25000)
    CoreTiming_UnscheduleEvent(eventAudioUpdate, 0)
    audioMixingInSyscall = true
    __AudioUpdate()
    audioMixingInSyscall = false
    CoreTiming_ScheduleEvent(audioIntervalCycles, eventAudioUpdate, 0)
  }

  // The SRC channel's DMA also starts when its first buffer arrives, but nothing
  // is read early: only the phase moves. Not while a mixer channel is playing,
  // since the two share one event here.
  function __AudioStartSRCDMA() {
    if (audioMixing || __AudioAnyChannelPlaying()) {
      return
    }
    CoreTiming_UnscheduleEvent(eventAudioUpdate, 0)
    CoreTiming_ScheduleEvent(audioIntervalCycles, eventAudioUpdate, 0)
  }

  // A buffer handed over while the DMA is idle has its first block mixed before
  // the caller runs again: that block is read now. Otherwise it is read from
  // memory as it is at the next DMA completion.
  function __AudioLatchFirstBlock(prefetch, samplePtr, numSamples, mono, startsDMA) {
    if (startsDMA) {
      prefetch.Latch(samplePtr, numSamples, AUDIO_PREFETCH_MIXER_SAMPLES, mono)
    } else {
      prefetch.count = 0
    }
  }

  // The single way in for channels 0-7. Returns the reserved sample count, or
  // busy when a buffer is already there. A negative volume means "leave it".
  function __AudioEnqueue(chan, samplePtr, leftVol, rightVol) {
    var startsDMA
    if (!chan.reserved) {
      return SCE_ERROR_AUDIO_CHANNEL_NOT_INIT
    }
    if (chan.sampleAddress !== 0) {
      return SCE_ERROR_AUDIO_CHANNEL_BUSY
    }

    chan.remainingSamples = chan.sampleCount
    if (leftVol >= 0) {
      chan.leftVolume = leftVol
    }
    if (rightVol >= 0) {
      chan.rightVolume = rightVol
    }
    startsDMA = samplePtr !== 0 && !__AudioAnyChannelPlaying() && !mixerDMABusy
    // A null pointer is accepted and leaves the channel idle, but still counts as
    // a buffer's worth of remaining samples.
    chan.sampleAddress = samplePtr
    chan.bufferAddress = samplePtr
    __AudioLatchFirstBlock(
      chan.prefetch,
      samplePtr,
      chan.sampleCount,
      chan.format === PSP_AUDIO_FORMAT_MONO,
      startsDMA
    )
    if (startsDMA) {
      __AudioStartMixerDMA()
    }
    return chan.sampleCount
  }

  // No reservation and no busy check: a second buffer replaces the first.
  // sampleCount stays zero on the channel, so it is free again after the buffer.
  function __AudioEnqueueOneshot(chan, samplePtr, sampleCount, format, leftVol, rightVol) {
    var startsDMA
    chan.format = format
    chan.leftVolume = leftVol
    chan.rightVolume = rightVol
    chan.remainingSamples = sampleCount
    startsDMA = samplePtr !== 0 && !__AudioAnyChannelPlaying() && !mixerDMABusy
    chan.sampleAddress = samplePtr
    chan.bufferAddress = samplePtr
    __AudioLatchFirstBlock(
      chan.prefetch,
      samplePtr,
      sampleCount,
      format === PSP_AUDIO_FORMAT_MONO,
      startsDMA
    )
    if (startsDMA) {
      __AudioStartMixerDMA()
    }
  }

  // The same as __AudioEnqueue, but parks the calling thread until the channel
  // frees up. Only one can be parked.
  function __AudioEnqueueBlocking(chan, samplePtr, leftVol, rightVol) {
    var result = __AudioEnqueue(chan, samplePtr, leftVol, rightVol)
    if (result !== SCE_ERROR_AUDIO_CHANNEL_BUSY) {
      return result
    }
    if (chan.waitingThread !== 0) {
      return SCE_ERROR_AUDIO_CHANNEL_BUSY
    }
    // The driver leaves the channel busy for good here. PPSSPP does not.
    if (__IsInInterrupt()) {
      return SCE_KERNEL_ERROR_ILLEGAL_CONTEXT
    }
    if (!__KernelIsDispatchEnabled()) {
      return SCE_KERNEL_ERROR_CAN_NOT_WAIT
    }

    chan.waitingThread = __KernelGetCurThread()
    chan.waitingAddress = samplePtr
    chan.waitingLeftVolume = leftVol
    chan.waitingRightVolume = rightVol
    // __AudioChannelFinished retries the enqueue and gives the real result.
    __KernelWaitCurThread(
      WAITTYPE_AUDIOCHANNEL,
      chan.index + 1,
      chan.sampleCount,
      0,
      false,
      "blocking audio"
    )
    return chan.sampleCount
  }

  // The buffer ran out. Returns whether it woke a thread.
  function __AudioChannelFinished(chan) {
    var threadID = chan.waitingThread
    chan.sampleAddress = 0
    chan.remainingSamples = 0
    if (threadID === 0) {
      return false
    }
    chan.waitingThread = 0
    if (!__KernelGetWaitID(threadID, WAITTYPE_AUDIOCHANNEL)) {
      // It stopped waiting on its own: deleted, or the wait was cancelled.
      return false
    }
    __KernelResumeThreadFromWait(
      threadID,
      __AudioEnqueue(
        chan,
        chan.waitingAddress,
        chan.waitingLeftVolume,
        chan.waitingRightVolume
      )
    )
    return true
  }

  // Measured on hardware: every SRC output queries the codec, over 100us, but for
  // a channel with both descriptors already armed.
  function __AudioSRCCallCycles(chan) {
    return chan.Full() ? 10000 : 25000
  }

  // The SRC DMA is ahead of the audio being heard, so when a game is woken for
  // the next buffer the start of the one now playing is already out of memory.
  function __AudioSRCPrefetch(chan) {
    if (chan.bufferCount === 0) {
      chan.prefetch.count = 0
      return
    }
    chan.prefetch.Latch(
      chan.bufferAddress[0],
      chan.bufferSamples[0],
      AUDIO_PREFETCH_SRC_SAMPLES,
      chan.format === PSP_AUDIO_FORMAT_MONO
    )
  }

  var audio_sampleL = 0
  var audio_sampleR = 0

  // Reads one sample of a pending buffer in audio_sampleL and audio_sampleR.
  function __AudioSRCReadSample(chan, bufIndex, index) {
    var base = chan.bufferAddress[bufIndex]
    var mono
    var addr
    if (bufIndex === 0 && index < chan.prefetch.count) {
      audio_sampleL = chan.prefetch.samples[index * 2]
      audio_sampleR = chan.prefetch.samples[index * 2 + 1]
      return true
    }
    mono = chan.format === PSP_AUDIO_FORMAT_MONO
    addr = base + index * (mono ? 2 : 4)
    if (base === 0 || !Memory_IsValidRange(addr, mono ? 2 : 4)) {
      return false
    }
    addr = Memory_Offset(addr) >> 1
    audio_sampleL = HEAP16[addr]
    audio_sampleR = mono ? audio_sampleL : HEAP16[addr + 1]
    return true
  }

  function __AudioSRCEnqueueBlocking(chan, samplePtr, vol) {
    var result = 0
    var wasIdle
    if (!chan.reserved) {
      return SCE_ERROR_AUDIO_CHANNEL_NOT_RESERVED
    }
    // Two buffers fit. The third caller does not get to wait for a slot.
    if (chan.Full()) {
      return SCE_ERROR_AUDIO_CHANNEL_BUSY
    }

    if (samplePtr !== 0) {
      // The volume rides along with a buffer. A negative one leaves it alone.
      if (vol >= 0) {
        chan.leftVolume = vol
        chan.rightVolume = vol
      }
      wasIdle = chan.bufferCount === 0
      if (wasIdle) {
        // Starting the DMA signals a completion by itself.
        chan.completion = true
        chan.playedSamples = 0
        chan.frac = 0
      }
      chan.bufferAddress[chan.bufferCount] = samplePtr
      chan.bufferSamples[chan.bufferCount] = chan.sampleCount
      chan.bufferCount++
      result = chan.sampleCount
      if (wasIdle) {
        __AudioSRCPrefetch(chan)
        __AudioStartSRCDMA()
      }
    } else if (chan.bufferCount === 0) {
      // Nothing playing and nothing handed over: no completion to wait for.
      return 0
    }

    // The wait refuses before looking at the flag, so a completion that is
    // already there is not taken, and the buffer stays armed.
    if (__IsInInterrupt()) {
      return SCE_KERNEL_ERROR_ILLEGAL_CONTEXT
    }
    if (!__KernelIsDispatchEnabled()) {
      return SCE_KERNEL_ERROR_CAN_NOT_WAIT
    }
    if (chan.completion) {
      chan.completion = false
      return result
    }

    chan.waitingThreads.push(__KernelGetCurThread())
    __KernelWaitCurThread(
      WAITTYPE_AUDIOCHANNEL,
      PSP_AUDIO_SRC_WAIT_ID,
      result,
      0,
      false,
      "blocking audio"
    )
    return result
  }

  // Hands the channel a completion that the next caller takes without waiting.
  function __AudioSRCSignal(chan) {
    chan.completion = true
  }

  // One of the two SRC buffers finished playing.
  function __AudioSRCCompleted(chan) {
    var threadID
    // Threads that gave up on their own are dropped, not counted as woken.
    while (chan.waitingThreads.length) {
      threadID = chan.waitingThreads.shift()
      if (__KernelGetWaitID(threadID, WAITTYPE_AUDIOCHANNEL)) {
        __KernelResumeThreadFromWait(threadID, __KernelGetWaitValue(threadID))
        return true
      }
    }
    chan.completion = true
    return false
  }

  // Wakes everyone parked on the SRC channel with an error. Only ever called from
  // one of the release calls, so always inside a syscall.
  function __AudioWakeThreads(chan, result) {
    var woke = false
    var i
    for (i = 0; i < chan.waitingThreads.length; i++) {
      if (__KernelGetWaitID(chan.waitingThreads[i], WAITTYPE_AUDIOCHANNEL)) {
        __KernelResumeThreadFromWait(chan.waitingThreads[i], result)
        woke = true
      }
    }
    chan.waitingThreads.length = 0
    if (woke) {
      hleReSchedule("audio drain")
    }
  }

  function __AudioSetOutputFrequency(freq) {
    mixFrequency = freq
  }

  function __AudioSetSRCFrequency(freq) {
    srcFrequency = freq
  }

  // Mixes one block from a mixer channel, reading straight out of the game's
  // buffer. Unity gain is 0x8000: the products fit in 32 bits, and the sum is
  // clamped once at the end. Returns whether it woke a thread.
  function __AudioMixChannel(chan) {
    var mixBuffer = audio_mixBuffer
    var prefetch = chan.prefetch
    var leftVol = chan.leftVolume
    var rightVol = chan.rightVolume
    var count
    var stride
    var played
    var src
    var s
    if (chan.sampleAddress === 0) {
      // Idle, or holding the remaining count from a null-pointer output.
      return false
    }
    if (chan.remainingSamples === 0) {
      return __AudioChannelFinished(chan)
    }

    count = Math.min(chan.remainingSamples, AUDIO_HW_BLOCK_SIZE)
    stride = chan.format === PSP_AUDIO_FORMAT_MONO ? 2 : 4
    if (Memory_IsValidRange(chan.sampleAddress, count * stride)) {
      src = Memory_Offset(chan.sampleAddress) >> 1
      s = 0
      if (prefetch.count) {
        // The start of the buffer was read when it became current.
        played = (chan.sampleAddress - chan.bufferAddress) / stride
        for (; s < count && played + s < prefetch.count; s++) {
          mixBuffer[s * 2] += (prefetch.samples[(played + s) * 2] * leftVol) >> 15
          mixBuffer[s * 2 + 1] +=
            (prefetch.samples[(played + s) * 2 + 1] * rightVol) >> 15
        }
      }
      if (stride === 2) {
        for (; s < count; s++) {
          mixBuffer[s * 2] += (HEAP16[src + s] * leftVol) >> 15
          mixBuffer[s * 2 + 1] += (HEAP16[src + s] * rightVol) >> 15
        }
      } else {
        for (; s < count; s++) {
          mixBuffer[s * 2] += (HEAP16[src + s * 2] * leftVol) >> 15
          mixBuffer[s * 2 + 1] += (HEAP16[src + s * 2 + 1] * rightVol) >> 15
        }
      }
    }

    chan.sampleAddress += count * stride
    chan.remainingSamples -= count
    if (chan.remainingSamples === 0) {
      return __AudioChannelFinished(chan)
    }
    return false
  }

  // Channel 8 never reaches the mixer on hardware: the codec reads the pending
  // buffers and resamples them. Its volume goes up to 0xFFFFF, so the products
  // pass 32 bits. Returns whether it woke a thread.
  function __AudioMixSRC(chan) {
    var mixBuffer = audio_mixBuffer
    var leftVol = chan.leftVolume
    var rightVol = chan.rightVolume
    var woke = false
    var ratio
    var resampling
    var out
    var l0
    var r0
    var frac
    var step
    var take
    if (chan.bufferCount === 0) {
      return false
    }

    // Zero means "whatever the output is running at".
    ratio = Math.floor(((srcFrequency || mixFrequency) * 65536) / mixFrequency)
    resampling = ratio !== 0x10000
    for (out = 0; out < AUDIO_HW_BLOCK_SIZE; out++) {
      if (chan.bufferCount === 0) {
        // Underrun: the rest of the block stays silent.
        break
      }
      if (__AudioSRCReadSample(chan, 0, chan.playedSamples)) {
        l0 = audio_sampleL
        r0 = audio_sampleR
        if (resampling) {
          // Interpolate against the sample after this one. At the end of a buffer
          // that is the start of the next.
          if (chan.playedSamples + 1 < chan.bufferSamples[0]) {
            __AudioSRCReadSample(chan, 0, chan.playedSamples + 1)
          } else if (chan.bufferCount > 1) {
            __AudioSRCReadSample(chan, 1, 0)
          }
          frac = chan.frac >> 1
          l0 += ((audio_sampleL - l0) * frac) >> 15
          r0 += ((audio_sampleR - r0) * frac) >> 15
        }
        mixBuffer[out * 2] += Math.floor((l0 * leftVol) / 32768)
        mixBuffer[out * 2 + 1] += Math.floor((r0 * rightVol) / 32768)
      }

      chan.frac += ratio
      step = chan.frac >>> 16
      chan.frac &= 0xffff
      while (step > 0 && chan.bufferCount > 0) {
        take = Math.min(step, chan.bufferSamples[0] - chan.playedSamples)
        chan.playedSamples += take
        step -= take
        if (chan.playedSamples >= chan.bufferSamples[0]) {
          chan.bufferAddress[0] = chan.bufferAddress[1]
          chan.bufferSamples[0] = chan.bufferSamples[1]
          chan.bufferCount--
          chan.playedSamples = 0
          __AudioSRCPrefetch(chan)
          woke = __AudioSRCCompleted(chan) || woke
        }
      }
    }
    return woke
  }

  // Clamps the mix to 16 bits with the volume of the settings, and sends it out.
  function audio_push() {
    var out = audio_outBuffer
    var multiplier
    var v
    var i
    if (g_Config.iGameVolume !== audio_volume) {
      audio_volume = g_Config.iGameVolume
      audio_multiplier = Volume100ToMultiplier(
        Math.max(0, Math.min(100, audio_volume))
      )
    }
    multiplier = audio_multiplier
    for (i = 0; i < AUDIO_HW_BLOCK_SIZE * 2; i++) {
      v = audio_mixBuffer[i] * multiplier
      out[i] = v > 32767 ? 32767 : v < -32768 ? -32768 : v
    }
    WebAudio_Push(out, AUDIO_HW_BLOCK_SIZE)
  }

  // Mixes 64 samples of all the channels: every 1.45 emulated ms.
  // JS: what the Media Engine plays by itself (the PS1 emulator) is left out.
  function __AudioUpdate() {
    var woke = false
    var i
    fillArray(audio_mixBuffer, 0)

    audioMixing = true
    mixerDMABusy = __AudioAnyChannelPlaying()
    for (i = 0; i < PSP_AUDIO_CHANNEL_MAX; i++) {
      // Not gated on reserved: a buffer already in flight keeps playing out.
      woke = __AudioMixChannel(g_audioChans[i]) || woke
    }
    woke = __AudioMixSRC(g_audioSRC) || woke
    audioMixing = false

    if (g_Config.bEnableSound) {
      audio_push()
    }

    // Only once the block is out: rescheduling runs any due events, and the next
    // of these can be one of them.
    if (woke) {
      __AudioReScheduleAfterWake()
    }
  }

  // Core/HLE/sceAudio.cpp

  function sceAudioOutputBlocking(chan, vol, samplePtr) {
    if (vol > 0xffff) {
      return SCE_ERROR_AUDIO_INVALID_VOLUME
    } else if (chan >= PSP_AUDIO_CHANNEL_MAX) {
      return SCE_ERROR_AUDIO_INVALID_CHANNEL
    }
    return __AudioEnqueueBlocking(g_audioChans[chan], samplePtr, vol, vol)
  }

  function sceAudioOutputPannedBlocking(chan, leftvol, rightvol, samplePtr) {
    // This one ORs the two volumes together before comparing, so unlike in the
    // others a negative volume fails.
    if ((leftvol | rightvol) >>> 0 > 0xffff) {
      return SCE_ERROR_AUDIO_INVALID_VOLUME
    } else if (chan >= PSP_AUDIO_CHANNEL_MAX) {
      return SCE_ERROR_AUDIO_INVALID_CHANNEL
    }
    return __AudioEnqueueBlocking(g_audioChans[chan], samplePtr, leftvol, rightvol)
  }

  function sceAudioOutput(chan, vol, samplePtr) {
    if (vol > 0xffff) {
      return SCE_ERROR_AUDIO_INVALID_VOLUME
    } else if (chan >= PSP_AUDIO_CHANNEL_MAX) {
      return SCE_ERROR_AUDIO_INVALID_CHANNEL
    }
    return __AudioEnqueue(g_audioChans[chan], samplePtr, vol, vol)
  }

  function sceAudioOutputPanned(chan, leftvol, rightvol, samplePtr) {
    if (leftvol > 0xffff || rightvol > 0xffff) {
      return SCE_ERROR_AUDIO_INVALID_VOLUME
    } else if (chan >= PSP_AUDIO_CHANNEL_MAX) {
      return SCE_ERROR_AUDIO_INVALID_CHANNEL
    }
    return __AudioEnqueue(g_audioChans[chan], samplePtr, leftvol, rightvol)
  }

  // A thread parked in a blocking output call counts as a whole extra buffer.
  function sceAudioGetChannelRestLen(chan) {
    var c
    if (chan >= PSP_AUDIO_CHANNEL_MAX) {
      return SCE_ERROR_AUDIO_INVALID_CHANNEL
    }
    c = g_audioChans[chan]
    return c.remainingSamples + (c.waitingThread !== 0 ? c.sampleCount : 0)
  }

  // Unlike the other this one checks that a buffer is really playing first.
  function sceAudioGetChannelRestLength(chan) {
    var c
    if (chan >= PSP_AUDIO_CHANNEL_MAX) {
      return SCE_ERROR_AUDIO_INVALID_CHANNEL
    }
    c = g_audioChans[chan]
    return (
      (c.sampleAddress !== 0 ? c.remainingSamples : 0) +
      (c.waitingThread !== 0 ? c.sampleCount : 0)
    )
  }

  // The search runs downwards, and a channel is only free once it was released
  // and finished playing what it still held.
  function audio_getFreeChannel() {
    var i
    for (i = PSP_AUDIO_CHANNEL_MAX - 1; i >= 0; --i) {
      if (g_audioChans[i].sampleCount === 0 && g_audioChans[i].sampleAddress === 0) {
        return i
      }
    }
    return -1
  }

  function audio_isBadSampleCount(sampleCount) {
    return (
      (sampleCount & 63) !== 0 ||
      sampleCount === 0 ||
      sampleCount > PSP_AUDIO_SAMPLE_MAX
    )
  }

  function sceAudioChReserve(chan, sampleCount, format) {
    var c
    if (chan < 0) {
      chan = audio_getFreeChannel()
      if (chan < 0) {
        ERROR_LOG("sceAudio", "sceAudioChReserve: no channels remaining")
        return SCE_ERROR_AUDIO_NO_CHANNELS_AVAILABLE
      }
    }
    if (chan >= PSP_AUDIO_CHANNEL_MAX) {
      ERROR_LOG("sceAudio", "sceAudioChReserve: bad channel %d", chan)
      return SCE_ERROR_AUDIO_INVALID_CHANNEL
    }
    c = g_audioChans[chan]
    if (c.reserved) {
      ERROR_LOG("sceAudio", "sceAudioChReserve: channel %d reserved", chan)
      return SCE_ERROR_AUDIO_INVALID_CHANNEL
    }
    if (audio_isBadSampleCount(sampleCount)) {
      return SCE_ERROR_AUDIO_OUTPUT_SAMPLE_DATA_SIZE_NOT_ALIGNED
    }
    if (format !== PSP_AUDIO_FORMAT_MONO && format !== PSP_AUDIO_FORMAT_STEREO) {
      return SCE_ERROR_AUDIO_INVALID_FORMAT
    }
    c.sampleCount = sampleCount
    c.format = format
    c.reserved = true
    c.leftVolume = 0
    c.rightVolume = 0
    return chan
  }

  function sceAudioChRelease(chan) {
    if (chan >= PSP_AUDIO_CHANNEL_MAX) {
      return SCE_ERROR_AUDIO_INVALID_CHANNEL
    } else if (!g_audioChans[chan].reserved) {
      return SCE_ERROR_AUDIO_CHANNEL_NOT_RESERVED
    } else if (g_audioChans[chan].waitingThread !== 0) {
      return SCE_ERROR_AUDIO_CHANNEL_BUSY
    }
    // Only the reservation goes away. A buffer already handed over keeps playing.
    g_audioChans[chan].reserved = false
    g_audioChans[chan].sampleCount = 0
    return 0
  }

  function sceAudioSetChannelDataLen(chan, len) {
    if (chan >= PSP_AUDIO_CHANNEL_MAX) {
      return SCE_ERROR_AUDIO_INVALID_CHANNEL
    } else if (audio_isBadSampleCount(len)) {
      // Checked before the reservation, unlike most of the others.
      return SCE_ERROR_AUDIO_OUTPUT_SAMPLE_DATA_SIZE_NOT_ALIGNED
    } else if (g_audioChans[chan].waitingThread !== 0) {
      return SCE_ERROR_AUDIO_CHANNEL_BUSY
    } else if (!g_audioChans[chan].reserved) {
      return SCE_ERROR_AUDIO_CHANNEL_NOT_INIT
    }
    g_audioChans[chan].sampleCount = len
    return 0
  }

  function sceAudioChangeChannelConfig(chan, format) {
    if (chan >= PSP_AUDIO_CHANNEL_MAX) {
      return SCE_ERROR_AUDIO_INVALID_CHANNEL
    } else if (
      g_audioChans[chan].waitingThread !== 0 ||
      g_audioChans[chan].sampleAddress !== 0
    ) {
      return SCE_ERROR_AUDIO_CHANNEL_BUSY
    } else if (!g_audioChans[chan].reserved) {
      return SCE_ERROR_AUDIO_CHANNEL_NOT_RESERVED
    } else if (
      format !== PSP_AUDIO_FORMAT_MONO &&
      format !== PSP_AUDIO_FORMAT_STEREO
    ) {
      return SCE_ERROR_AUDIO_INVALID_FORMAT
    }
    g_audioChans[chan].format = format
    return 0
  }

  // Plays one buffer on a channel without reserving it. Any positive sample count
  // goes, aligned or not, and a negative volume is an error.
  function sceAudioOneshotOutput(chan, sampleCount, format, leftvol, rightvol, samplePtr) {
    if (leftvol >>> 0 > 0xffff || rightvol >>> 0 > 0xffff) {
      return SCE_ERROR_AUDIO_INVALID_VOLUME
    }
    if (chan < 0) {
      chan = audio_getFreeChannel()
      if (chan < 0) {
        return SCE_ERROR_AUDIO_NO_CHANNELS_AVAILABLE
      }
    } else if (chan >= PSP_AUDIO_CHANNEL_MAX || g_audioChans[chan].reserved) {
      return SCE_ERROR_AUDIO_INVALID_CHANNEL
    }
    if (sampleCount <= 0) {
      return SCE_ERROR_AUDIO_OUTPUT_SAMPLE_DATA_SIZE_NOT_ALIGNED
    }
    if (format !== PSP_AUDIO_FORMAT_MONO && format !== PSP_AUDIO_FORMAT_STEREO) {
      return SCE_ERROR_AUDIO_INVALID_FORMAT
    }
    __AudioEnqueueOneshot(
      g_audioChans[chan],
      samplePtr,
      sampleCount,
      format,
      leftvol,
      rightvol
    )
    return chan
  }

  function sceAudioChangeChannelVolume(chan, leftvol, rightvol) {
    if (leftvol > 0xffff || rightvol > 0xffff) {
      return SCE_ERROR_AUDIO_INVALID_VOLUME
    } else if (chan >= PSP_AUDIO_CHANNEL_MAX) {
      return SCE_ERROR_AUDIO_INVALID_CHANNEL
    }
    // There is no reservation check here.
    if (leftvol >= 0) {
      g_audioChans[chan].leftVolume = leftvol
    }
    if (rightvol >= 0) {
      g_audioChans[chan].rightVolume = rightvol
    }
    return 0
  }

  function sceAudioInit() {
    return 0
  }

  function sceAudioEnd() {
    return 0
  }

  function sceAudioOutput2Reserve(sampleCount) {
    var chan = g_audioSRC
    // This seems to ignore the MSB, for some reason.
    sampleCount &= 0x7fffffff
    if (sampleCount < 17 || sampleCount > 4111) {
      return SCE_KERNEL_ERROR_INVALID_SIZE
    } else if (chan.reserved) {
      return SCE_ERROR_AUDIO_CHANNEL_ALREADY_RESERVED
    }
    chan.clear()
    chan.sampleCount = sampleCount
    chan.format = PSP_AUDIO_FORMAT_STEREO
    chan.reserved = true
    __AudioSetSRCFrequency(0)
    return 0
  }

  function sceAudioOutput2OutputBlocking(vol, dataPtr) {
    // Note: 0xFFFFF, not 0xFFFF!
    if (vol > 0xfffff) {
      return SCE_ERROR_AUDIO_INVALID_VOLUME
    }
    hleEatCycles(__AudioSRCCallCycles(g_audioSRC))
    return __AudioSRCEnqueueBlocking(g_audioSRC, dataPtr, vol)
  }

  function sceAudioOutput2ChangeLength(sampleCount) {
    if ((sampleCount - 17) >>> 0 >= 0xfff) {
      return SCE_ERROR_AUDIO_OUTPUT_SAMPLE_DATA_SIZE_NOT_ALIGNED
    }
    if (!g_audioSRC.reserved) {
      return SCE_ERROR_AUDIO_CHANNEL_NOT_RESERVED
    }
    // Buffers already handed over keep their original length.
    g_audioSRC.sampleCount = sampleCount
    return 0
  }

  function sceAudioOutput2GetRestSample() {
    if (!g_audioSRC.reserved) {
      return SCE_ERROR_AUDIO_CHANNEL_NOT_RESERVED
    }
    // Counts armed DMA descriptors, in units of the current length.
    return g_audioSRC.bufferCount * g_audioSRC.sampleCount
  }

  function sceAudioOutput2Release() {
    if (!g_audioSRC.reserved) {
      return SCE_ERROR_AUDIO_CHANNEL_NOT_RESERVED
    }
    if (g_audioSRC.bufferCount !== 0) {
      return SCE_ERROR_AUDIO_CHANNEL_ALREADY_RESERVED
    }
    g_audioSRC.reset()
    // Releasing signals a completion, for the next caller after a new reserve.
    __AudioSRCSignal(g_audioSRC)
    return 0
  }

  function sceAudioSetFrequency(freq) {
    if (freq === 44100 || freq === 48000) {
      __AudioSetOutputFrequency(freq)
      return 0
    }
    ERROR_LOG("sceAudio", "sceAudioSetFrequency: invalid frequency %d", freq)
    return SCE_ERROR_AUDIO_INVALID_FREQUENCY
  }

  function sceAudioSetVolumeOffset() {
    ERROR_LOG("sceAudio", "UNIMPL sceAudioSetVolumeOffset()")
    return 0
  }

  function SRCFrequencyAllowed(freq) {
    return (
      freq === 44100 ||
      freq === 22050 ||
      freq === 11025 ||
      freq === 48000 ||
      freq === 32000 ||
      freq === 24000 ||
      freq === 16000 ||
      freq === 12000 ||
      freq === 8000
    )
  }

  function sceAudioSRCChReserve(sampleCount, freq, format) {
    var chan = g_audioSRC
    // This seems to ignore the MSB, for some reason.
    sampleCount &= 0x7fffffff
    if (format === 4) {
      return PSP_AUDIO_ERROR_SRC_FORMAT_4
    } else if (format !== 2) {
      return SCE_KERNEL_ERROR_INVALID_SIZE
    } else if (sampleCount < 17 || sampleCount > 4111) {
      return SCE_KERNEL_ERROR_INVALID_SIZE
    } else if (freq !== 0 && !SRCFrequencyAllowed(freq)) {
      return SCE_ERROR_AUDIO_INVALID_FREQUENCY
    } else if (chan.reserved) {
      return SCE_ERROR_AUDIO_CHANNEL_ALREADY_RESERVED
    }
    chan.clear()
    chan.reserved = true
    chan.sampleCount = sampleCount
    chan.format = PSP_AUDIO_FORMAT_STEREO
    // Zero means default to 44.1kHz.
    __AudioSetSRCFrequency(freq)
    return 0
  }

  function sceAudioSRCChRelease() {
    return sceAudioOutput2Release()
  }

  function sceAudioSRCOutputBlocking(vol, buf) {
    return sceAudioOutput2OutputBlocking(vol, buf)
  }

  // The size is checked first.
  function audio_inputCheck(maxSamples, sampleRate) {
    if (!audioInputInited) {
      return SCE_KERNEL_ERROR_NOT_INITIALIZED
    }
    if (maxSamples === 0 || (maxSamples & 63) !== 0 || maxSamples >= 0x80000000) {
      return SCE_ERROR_AUDIO_OUTPUT_SAMPLE_DATA_SIZE_NOT_ALIGNED
    }
    if (sampleRate !== 44100 && sampleRate !== 22050 && sampleRate !== 11025) {
      return SCE_ERROR_AUDIO_INVALID_FREQUENCY
    }
    return 0
  }

  function sceAudioInputBlocking(maxSamples, sampleRate, bufAddr) {
    var error = audio_inputCheck(maxSamples, sampleRate)
    if (error !== 0) {
      return error
    }
    if (!Memory_IsValidAddress(bufAddr)) {
      return -1
    }
    return __MicInput(maxSamples, sampleRate, bufAddr, AUDIOINPUT, true)
  }

  function sceAudioInput(maxSamples, sampleRate, bufAddr) {
    var error = audio_inputCheck(maxSamples, sampleRate)
    if (error !== 0) {
      return error
    }
    if (bufAddr === 0) {
      return 0
    }
    if (!Memory_IsValidAddress(bufAddr)) {
      return -1
    }
    return __MicInput(maxSamples, sampleRate, bufAddr, AUDIOINPUT, false)
  }

  function sceAudioInputInit(unknown1, gain, unknown2) {
    audioInputInited = true
    // Takes about 3ms on a PSP.
    return hleDelayResult(0, "audio input init", 3000)
  }

  function sceAudioInputInitEx(paramAddr) {
    ERROR_LOG("HLE", "UNIMPL sceAudioInputInitEx: paramAddr: %08x", paramAddr)
    audioInputInited = true
    return 0
  }

  function sceAudioPollInputEnd() {
    return __MicPollInputEnd()
  }

  function sceAudioWaitInputEnd() {
    __MicWaitInputEnd(0)
    return 0
  }

  function sceAudioGetInputLength() {
    return Microphone_getReadMicDataLength() >> 1
  }

  function __AudioRoutingInit() {
    defaultRoutingMode = 0
    defaultRoutingVolMode = 0
  }

  // Also exported as sceAudioRouting.
  function sceAudioRoutingSetMode(mode) {
    var previousMode = defaultRoutingMode
    if (mode < 0 || mode > 3) {
      return SCE_ERROR_AUDIO_ROUTING_INVALID_MODE
    }
    defaultRoutingMode = mode
    return previousMode
  }

  function sceAudioRoutingGetMode() {
    return defaultRoutingMode
  }

  // Unlike SetMode, this returns 0 rather than the previous mode.
  function sceAudioRoutingSetVolumeMode(mode) {
    if (mode < 0 || mode > 1) {
      return SCE_ERROR_AUDIO_ROUTING_INVALID_MODE
    }
    defaultRoutingVolMode = mode
    return 0
  }

  function sceAudioRoutingGetVolumeMode() {
    return defaultRoutingVolMode
  }

  function Register_sceAudio() {
    RegisterHLEModule("sceAudio", [
      // Newer simplified single channel audio output
      [0x01562ba3, sceAudioOutput2Reserve, "sceAudioOutput2Reserve", "x", "x"],
      [0x2d53f36e, sceAudioOutput2OutputBlocking, "sceAudioOutput2OutputBlocking", "x", "xx"],
      [0x63f2889c, sceAudioOutput2ChangeLength, "sceAudioOutput2ChangeLength", "x", "x"],
      [0x647cef33, sceAudioOutput2GetRestSample, "sceAudioOutput2GetRestSample", "i", ""],
      [0x43196845, sceAudioOutput2Release, "sceAudioOutput2Release", "x", ""],

      // "Traditional" audio channel interface
      [0x80f1f7e0, sceAudioInit, "sceAudioInit", "x", ""],
      [0x210567f7, sceAudioEnd, "sceAudioEnd", "x", ""],
      [0xa2beaa6c, sceAudioSetFrequency, "sceAudioSetFrequency", "x", "x"],
      [0x927ac32b, sceAudioSetVolumeOffset, "sceAudioSetVolumeOffset", "x", ""],
      [0x8c1009b2, sceAudioOutput, "sceAudioOutput", "x", "xix"],
      [0x136caf51, sceAudioOutputBlocking, "sceAudioOutputBlocking", "x", "xix"],
      [0xe2d56b2d, sceAudioOutputPanned, "sceAudioOutputPanned", "x", "xiix"],
      [0x13f592bc, sceAudioOutputPannedBlocking, "sceAudioOutputPannedBlocking", "x", "xiix"],
      [0x5ec81c55, sceAudioChReserve, "sceAudioChReserve", "x", "ixx"],
      [0x6fc46853, sceAudioChRelease, "sceAudioChRelease", "x", "x"],
      [0xe9d97901, sceAudioGetChannelRestLen, "sceAudioGetChannelRestLen", "i", "x"],
      [0xb011922f, sceAudioGetChannelRestLength, "sceAudioGetChannelRestLength", "i", "x"],
      [0xcb2e439e, sceAudioSetChannelDataLen, "sceAudioSetChannelDataLen", "x", "xx"],
      [0x95fd0c2d, sceAudioChangeChannelConfig, "sceAudioChangeChannelConfig", "x", "xx"],
      [0xb7e1d8e7, sceAudioChangeChannelVolume, "sceAudioChangeChannelVolume", "x", "xii"],

      // Like Output2, but with ability to do sample rate conversion.
      [0x38553111, sceAudioSRCChReserve, "sceAudioSRCChReserve", "x", "xxx"],
      [0x5c37c0ae, sceAudioSRCChRelease, "sceAudioSRCChRelease", "x", ""],
      [0xe0727056, sceAudioSRCOutputBlocking, "sceAudioSRCOutputBlocking", "x", "xx"],

      [0x41efade7, sceAudioOneshotOutput, "sceAudioOneshotOutput", "x", "iiiiix"],

      // Never seen this used
      [0xb61595c0, null, "sceAudioLoopbackTest", "x", ""],

      // Microphone interface
      [0x7de61688, sceAudioInputInit, "sceAudioInputInit", "i", "iii"],
      [0xe926d3fb, sceAudioInputInitEx, "sceAudioInputInitEx", "i", "x"],
      [0x6d4bec68, sceAudioInput, "sceAudioInput", "i", "xxx"],
      [0x086e5895, sceAudioInputBlocking, "sceAudioInputBlocking", "i", "xxx"],
      [0xa708c6a6, sceAudioGetInputLength, "sceAudioGetInputLength", "i", ""],
      [0xa633048e, sceAudioPollInputEnd, "sceAudioPollInputEnd", "i", ""],
      [0x87b2e651, sceAudioWaitInputEnd, "sceAudioWaitInputEnd", "i", ""],

      [0x36fd8aa9, sceAudioRoutingSetMode, "sceAudioRoutingSetMode", "i", "i"],
      [0x39240e7d, sceAudioRoutingGetMode, "sceAudioRoutingGetMode", "i", ""],
      [0xbb548475, sceAudioRoutingSetVolumeMode, "sceAudioRoutingSetVolumeMode", "i", "i"],
      [0x28235c56, sceAudioRoutingGetVolumeMode, "sceAudioRoutingGetVolumeMode", "i", ""],
    ])
  }

  function Register_sceAudioRouting() {
    RegisterHLEModule("sceAudioRouting", [
      [0x39240e7d, sceAudioRoutingGetMode, "sceAudioRoutingGetMode", "i", ""],
      [0x28235c56, sceAudioRoutingGetVolumeMode, "sceAudioRoutingGetVolumeMode", "i", ""],
      [0x36fd8aa9, sceAudioRoutingSetMode, "sceAudioRoutingSetMode", "i", "i"],
      [0xbb548475, sceAudioRoutingSetVolumeMode, "sceAudioRoutingSetVolumeMode", "i", "i"],
    ])
  }

  // Core/HLE/sceVaudio.cpp: another name for the SRC channel.
  var vaudioReserved = false
  // For a channel reserved with sceVaudio_E8E78DC8, the parameter vaudio.prx
  // hands the ME with each buffer. -1 otherwise.
  var vaudioMeParam = -1

  function __VaudioInit() {
    vaudioReserved = false
    vaudioMeParam = -1
  }

  function sceVaudioChReserve(sampleCount, freq, format) {
    // Pickier than the normal channels: 576 and 1152 are the sizes of MP3 frames.
    if (
      sampleCount !== 256 &&
      sampleCount !== 576 &&
      sampleCount !== 1024 &&
      sampleCount !== 1152 &&
      sampleCount !== 2048
    ) {
      ERROR_LOG("sceAudio", "sceVaudioChReserve: invalid sample count %d", sampleCount)
      return SCE_KERNEL_ERROR_INVALID_SIZE
    }
    if (format !== 2) {
      ERROR_LOG("sceAudio", "sceVaudioChReserve: unexpected format %d", format)
      return SCE_KERNEL_ERROR_INVALID_FORMAT
    }
    if (vaudioReserved) {
      ERROR_LOG("sceAudio", "sceVaudioChReserve: already reserved")
      return SCE_KERNEL_ERROR_BUSY
    }

    // The module marks itself reserved before the real reserve, and does not undo
    // that when it fails. From here on the call waits about 250us.
    vaudioReserved = true
    if (freq !== 0 && !SRCFrequencyAllowed(freq)) {
      ERROR_LOG("sceAudio", "sceVaudioChReserve: invalid frequency %d", freq)
      return hleDelayResult(SCE_ERROR_AUDIO_INVALID_FREQUENCY, "vaudio reserve", 250)
    }
    if (g_audioSRC.reserved) {
      ERROR_LOG("sceAudio", "sceVaudioChReserve: channel already reserved")
      return hleDelayResult(
        SCE_ERROR_AUDIO_CHANNEL_ALREADY_RESERVED,
        "vaudio reserve",
        250
      )
    }
    g_audioSRC.clear()
    g_audioSRC.reserved = true
    g_audioSRC.sampleCount = sampleCount
    g_audioSRC.format = PSP_AUDIO_FORMAT_STEREO
    __AudioSetSRCFrequency(freq)
    return hleDelayResult(0, "vaudio reserve", 250)
  }

  function sceVaudioChRelease() {
    // Not gated on vaudio's own flag: it will release a reservation of Output2.
    vaudioReserved = false
    vaudioMeParam = -1
    if (!g_audioSRC.reserved) {
      return SCE_ERROR_AUDIO_CHANNEL_NOT_RESERVED
    }
    // It hands the channel a null pointer first, which parks the caller until a
    // buffer finishes.
    __AudioSRCEnqueueBlocking(g_audioSRC, 0, -1)
    if (g_audioSRC.Full()) {
      return SCE_ERROR_AUDIO_CHANNEL_ALREADY_RESERVED
    }
    // The reservation goes now rather than when the drain finishes: the mixer
    // does not look at it.
    g_audioSRC.reserved = false
    g_audioSRC.sampleCount = 0
    __AudioSRCSignal(g_audioSRC)
    return 0
  }

  function sceVaudioOutputBlocking(vol, buffer) {
    return __AudioSRCEnqueueBlocking(g_audioSRC, buffer, vol)
  }

  function sceVaudioSetEffectType(effectType, vol) {
    if (effectType >>> 0 >= 5) {
      return SCE_KERNEL_ERROR_INVALID_INDEX
    }
    if (effectType !== 0) {
      ERROR_LOG("sceAudio", "UNIMPL sceVaudioSetEffectType(%d, %d)", effectType, vol)
    }
    return 0
  }

  // Automatic level control, on the ME. As in PPSSPP it changes nothing.
  function sceVaudioSetAlcMode(alcMode) {
    if (alcMode >>> 0 >= 2) {
      return SCE_KERNEL_ERROR_INVALID_INDEX
    }
    return 0
  }

  function sceVaudioChReserveBuffering(sampleCount, freq, format) {
    return sceVaudioChReserve(sampleCount, freq, format)
  }

  function sceVaudio_E8E78DC8(sampleCount, freq, format) {
    var result = sceVaudioChReserve(sampleCount, freq, format)
    if (result === 0) {
      vaudioMeParam = 0x800
    }
    return result
  }

  function sceVaudio_504E4745(param) {
    if (vaudioMeParam < 0) {
      return -2147483647 // 0x80000001
    }
    if (param < 0x400 || param > 0x1000) {
      return SCE_KERNEL_ERROR_INVALID_VALUE
    }
    vaudioMeParam = param
    return 0
  }

  function audio_vaudioTable() {
    return [
      [0x8986295e, sceVaudioOutputBlocking, "sceVaudioOutputBlocking", "x", "ix"],
      [0x03b6807d, sceVaudioChReserve, "sceVaudioChReserve", "x", "iii"],
      [0x67585dfd, sceVaudioChRelease, "sceVaudioChRelease", "x", ""],
      [0x346fbe94, sceVaudioSetEffectType, "sceVaudioSetEffectType", "x", "ii"],
      [0xcbd4ac51, sceVaudioSetAlcMode, "sceVaudioSetAlcMode", "x", "i"],
      [0x504e4745, sceVaudio_504E4745, "sceVaudio_504E4745", "x", "i"],
      [0x27acc20b, sceVaudioChReserveBuffering, "sceVaudioChReserveBuffering", "x", "iii"],
      [0xe8e78dc8, sceVaudio_E8E78DC8, "sceVaudio_E8E78DC8", "x", "iii"],
    ]
  }

  function Register_sceVaudio() {
    RegisterHLEModule("sceVaudio", audio_vaudioTable())
  }

  function Register_sceVaudio_driver() {
    RegisterHLEModule("sceVaudio_driver", audio_vaudioTable())
  }
