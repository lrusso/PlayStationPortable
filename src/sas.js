  // Core/HW/SasAudio.cpp, Core/HW/SasAudio.h, Core/HLE/sceSas.cpp: the software
  // mixer of 32 voices that the PSP runs on the Media Engine.
  // The reverb is in sasreverb.js.
  var PSP_SAS_VOICES_MAX = 32
  var PSP_SAS_VOL_MAX = 0x1000
  var PSP_SAS_MAX_GRAIN = 2048
  var PSP_SAS_PITCH_MIN = 0x0000
  var PSP_SAS_PITCH_BASE = 0x1000
  var PSP_SAS_PITCH_MASK = 0xfff
  var PSP_SAS_PITCH_BASE_SHIFT = 12
  var PSP_SAS_PITCH_MAX = 0x4000
  var PSP_SAS_ENVELOPE_HEIGHT_MAX = 0x40000000

  var PSP_SAS_ADSR_CURVE_MODE_LINEAR_INCREASE = 0
  var PSP_SAS_ADSR_CURVE_MODE_LINEAR_DECREASE = 1
  var PSP_SAS_ADSR_CURVE_MODE_LINEAR_BENT = 2
  var PSP_SAS_ADSR_CURVE_MODE_EXPONENT_DECREASE = 3
  var PSP_SAS_ADSR_CURVE_MODE_EXPONENT_INCREASE = 4
  var PSP_SAS_ADSR_CURVE_MODE_DIRECT = 5

  var PSP_SAS_EFFECT_TYPE_OFF = -1
  var PSP_SAS_EFFECT_TYPE_ECHO = 6
  var PSP_SAS_EFFECT_TYPE_DELAY = 7
  var PSP_SAS_EFFECT_TYPE_MAX = 8

  var PSP_SAS_OUTPUTMODE_MIXED = 0
  var PSP_SAS_OUTPUTMODE_RAW = 1

  var VOICETYPE_OFF = 0
  var VOICETYPE_VAG = 1
  var VOICETYPE_NOISE = 2
  var VOICETYPE_TRIWAVE = 3
  var VOICETYPE_PULSEWAVE = 4
  var VOICETYPE_PCM = 5
  var VOICETYPE_ATRAC3 = 6

  // Past index 4 is the hardware reading off the end of its own table.
  var sas_vagCoef1 = new Int32Array([
    0, 60, 115, 98, 122, 0, 0, 52, 55, 60, 0, 0, 0, 2, 125, 0,
  ])
  var sas_vagCoef2 = new Int32Array([
    0, 0, -52, -55, -60, 0, 0, 0, -2, -125, 0, -91, 0, -216, -6, -151,
  ])

  // VAG is a Sony ADPCM format, which goes back to the PSX: 28 samples of 16 bits
  // in a block of 16 bytes.
  function VagDecoder() {
    this.samples = new Int16Array(28)
    this.curSample = 0
    this.data_ = 0
    this.read_ = 0
    this.curBlock_ = -1
    this.loopStartBlock_ = -1
    this.numBlocks_ = 0
    this.s_1 = 0
    this.s_2 = 0
    this.loopEnabled_ = false
    this.loopAtNextBlock_ = false
    this.end_ = true
  }

  VagDecoder.prototype.Start = function (data, vagSize, loopEnabled) {
    this.loopEnabled_ = loopEnabled
    this.loopAtNextBlock_ = false
    this.loopStartBlock_ = -1
    this.numBlocks_ = vagSize >>> 4
    this.end_ = false
    this.data_ = data
    this.read_ = data
    this.curSample = 28
    this.curBlock_ = -1
    this.s_1 = 0
    this.s_2 = 0
  }

  VagDecoder.prototype.End = function () {
    return this.end_
  }

  // Decodes the block at an index of the heap. Returns the index after it, or the
  // same one at the end.
  VagDecoder.prototype.DecodeBlock = function (readPointer) {
    var samples = this.samples
    var readp = readPointer
    var predictNr
    var shiftFactor
    var flags
    var s1
    var s2
    var coef1
    var coef2
    var d
    var i
    if (this.curBlock_ === this.numBlocks_ - 1) {
      this.end_ = true
      return readPointer
    }
    predictNr = HEAPU8[readp++]
    shiftFactor = predictNr & 0xf
    predictNr >>= 4
    flags = HEAPU8[readp++]
    if (flags === 7) {
      this.end_ = true
      return readPointer
    } else if (flags === 6) {
      this.loopStartBlock_ = this.curBlock_
    } else if (flags === 3) {
      if (this.loopEnabled_) {
        this.loopAtNextBlock_ = true
      }
    }

    s1 = this.s_1
    s2 = this.s_2
    coef1 = sas_vagCoef1[predictNr]
    coef2 = sas_vagCoef2[predictNr]
    for (i = 0; i < 28; i += 2) {
      d = HEAPU8[readp++]
      s2 =
        (((d & 0xf) << 28) >> 16 >> shiftFactor) +
        ((s1 * coef1 + s2 * coef2) >> 6)
      s2 = s2 > 32767 ? 32767 : s2 < -32768 ? -32768 : s2
      s1 =
        (((d & 0xf0) << 24) >> 16 >> shiftFactor) +
        ((s2 * coef1 + s1 * coef2) >> 6)
      s1 = s1 > 32767 ? 32767 : s1 < -32768 ? -32768 : s1
      samples[i] = s2
      samples[i + 1] = s1
    }
    this.s_1 = s1
    this.s_2 = s2
    this.curSample = 0
    this.curBlock_++
    return readp
  }

  VagDecoder.prototype.GetSamples = function (out, outPos, numSamples) {
    var samples = this.samples
    var end = outPos + numSamples
    var cur
    var readp
    var origp
    if (this.end_) {
      fillArray(out, 0, outPos, end)
      return
    }
    if (!Memory_IsValidRange(this.read_, this.numBlocks_ * 16)) {
      WARN_LOG("SasMix", "Bad VAG samples address? %08x / %d", this.read_, this.numBlocks_)
      return
    }
    readp = Memory_Offset(this.read_)
    origp = readp
    cur = this.curSample
    while (outPos < end) {
      if (cur === 28) {
        if (this.loopAtNextBlock_) {
          // data_ starts at curBlock = -1.
          this.read_ = this.data_ + 16 * this.loopStartBlock_ + 16
          readp = Memory_Offset(this.read_)
          origp = readp
          this.curBlock_ = this.loopStartBlock_
          this.loopAtNextBlock_ = false
        }
        this.curSample = 28
        readp = this.DecodeBlock(readp)
        if (this.end_) {
          fillArray(out, 0, outPos, end)
          return
        }
        cur = 0
      }
      while (cur < 28 && outPos < end) {
        out[outPos++] = samples[cur++]
      }
    }
    this.curSample = cur
    this.read_ += readp - origp
  }

  // The voices that play an ATRAC3 context of sceAtrac.
  var SASATRAC3_QUEUE_SIZE = 0x10000 // samples: BufferQueue has 0x20000 bytes

  function SasAtrac3() {
    this.contextAddr_ = 0
    this.atracID_ = -1
    this.end_ = false
    // Made by the first SetContext: BufferQueue, but of samples.
    this.queue_ = null
    this.queueStart_ = 0
    this.queueFilled_ = 0
    this.buf_ = null
    this.result_ = { SamplesNum: 0, finish: 0 }
  }

  // The context pointer is assumed to be valid.
  SasAtrac3.prototype.SetContext = function (contextAddr) {
    this.contextAddr_ = contextAddr
    this.atracID_ = AtracSasBindContextAndGetID(contextAddr)
    if (!this.queue_) {
      this.queue_ = new Int16Array(SASATRAC3_QUEUE_SIZE)
      this.buf_ = new Int16Array(0x800)
    }
    this.queueStart_ = 0
    this.queueFilled_ = 0
    this.end_ = false
    return 0
  }

  SasAtrac3.prototype.GetNextSamples = function (out, outPos, wantedSamples) {
    var mask = SASATRAC3_QUEUE_SIZE - 1
    var queue = this.queue_
    var buf = this.buf_
    var result = this.result_
    var finish = 0
    var n
    var i
    var p
    if (this.atracID_ < 0) {
      this.end_ = true
      return
    }
    if (this.end_) {
      // Once ended, the voice stays ended.
      fillArray(out, 0, outPos, outPos + wantedSamples)
      return
    }
    while (!finish && this.queueFilled_ < wantedSamples) {
      result.SamplesNum = 0
      result.finish = finish
      AtracSasDecodeData(this.atracID_, buf, result)
      finish = result.finish
      n = result.SamplesNum
      if (n <= 0) {
        // Either the end, or a stream waiting for its next buffer: silence.
        break
      }
      if (n <= SASATRAC3_QUEUE_SIZE - this.queueFilled_) {
        p = this.queueStart_ + this.queueFilled_
        for (i = 0; i < n; i++) {
          queue[(p + i) & mask] = buf[i]
        }
        this.queueFilled_ += n
      }
    }
    n = Math.min(wantedSamples, this.queueFilled_)
    p = this.queueStart_
    for (i = 0; i < n; i++) {
      out[outPos + i] = queue[(p + i) & mask]
    }
    this.queueStart_ = (p + n) & mask
    this.queueFilled_ -= n
    fillArray(out, 0, outPos + n, outPos + wantedSamples)
    this.end_ = finish === 1
  }

  SasAtrac3.prototype.Concatenate = function (bufPtr, addbytes) {
    if (this.atracID_ >= 0) {
      return AtracSasAddStreamData(this.atracID_, bufPtr, addbytes)
    }
    return 0
  }

  SasAtrac3.prototype.End = function () {
    return this.end_
  }

  // The rates of sceSasSetSimpleADSR, as jpcsp found them.
  function sas_simpleRate(n) {
    var rate
    n &= 0x7f
    if (n === 0x7f) {
      return 0
    }
    rate = ((7 - (n & 0x3)) << 26) >> (n >> 2)
    return rate === 0 ? 1 : rate
  }

  function sas_exponentRate(n) {
    var rate
    n &= 0x7f
    if (n === 0x7f) {
      return 0
    }
    rate = ((7 - (n & 0x3)) << 24) >> (n >> 2)
    return rate === 0 ? 1 : rate
  }

  function sas_getAttackType(bitfield1) {
    return (bitfield1 & 0x8000) === 0
      ? PSP_SAS_ADSR_CURVE_MODE_LINEAR_INCREASE
      : PSP_SAS_ADSR_CURVE_MODE_LINEAR_BENT
  }

  function sas_getDecayRate(bitfield1) {
    var n = (bitfield1 >> 4) & 0xf
    return n === 0 ? 0x7fffffff : 0x80000000 >>> n
  }

  function sas_getSustainType(bitfield2) {
    return (bitfield2 >> 14) & 3
  }

  function sas_getSustainRate(bitfield2) {
    if (
      sas_getSustainType(bitfield2) === PSP_SAS_ADSR_CURVE_MODE_EXPONENT_DECREASE
    ) {
      return sas_exponentRate(bitfield2 >> 6)
    }
    return sas_simpleRate(bitfield2 >> 6)
  }

  function sas_getReleaseType(bitfield2) {
    return (bitfield2 & 0x20) === 0
      ? PSP_SAS_ADSR_CURVE_MODE_LINEAR_DECREASE
      : PSP_SAS_ADSR_CURVE_MODE_EXPONENT_DECREASE
  }

  function sas_getReleaseRate(bitfield2) {
    var n = bitfield2 & 0x1f
    if (n === 31) {
      return 0
    }
    if (
      sas_getReleaseType(bitfield2) === PSP_SAS_ADSR_CURVE_MODE_LINEAR_DECREASE
    ) {
      if (n === 30) {
        return 0x40000000
      } else if (n === 29) {
        return 1
      }
      return 0x10000000 >> n
    }
    return n === 0 ? 0x7fffffff : 0x80000000 >>> n
  }

  // (x * rate) >> 32 of 64 bits, for 0 <= rate < 2^31 and |x| < 2^32. A Number
  // rounds the product to 53 bits, but imul gives its low word: without it, what
  // is left is a multiple of 2^32, and the rounding can not reach the next one.
  function sas_mulShift32(x, rate) {
    return Math.floor(
      (x * rate - (imul(x, rate) >>> 0)) * 2.3283064365386963e-10 + 0.5
    )
  }

  // Actual PSP values, but for the first.
  var SAS_STATE_KEYON_STEP = -42
  var SAS_STATE_KEYON = -2
  var SAS_STATE_OFF = -1
  var SAS_STATE_ATTACK = 0
  var SAS_STATE_DECAY = 1
  var SAS_STATE_SUSTAIN = 2
  var SAS_STATE_RELEASE = 3

  function ADSREnvelope() {
    this.attackRate = 0
    this.decayRate = 0
    this.sustainRate = 0
    this.sustainLevel = 0
    this.releaseRate = 0
    this.attackType = PSP_SAS_ADSR_CURVE_MODE_LINEAR_INCREASE
    this.decayType = PSP_SAS_ADSR_CURVE_MODE_LINEAR_DECREASE
    this.sustainType = PSP_SAS_ADSR_CURVE_MODE_LINEAR_DECREASE
    this.releaseType = PSP_SAS_ADSR_CURVE_MODE_LINEAR_DECREASE
    this.state_ = SAS_STATE_OFF
    this.height_ = 0 // goes over 32 bits before it is cut
  }

  ADSREnvelope.prototype.fixSustain = function () {
    if (
      g_CompatFlags.RockmanDash2SoundFix &&
      this.sustainType === PSP_SAS_ADSR_CURVE_MODE_LINEAR_INCREASE
    ) {
      this.sustainType = PSP_SAS_ADSR_CURVE_MODE_LINEAR_DECREASE
    }
  }

  ADSREnvelope.prototype.SetEnvelope = function (flag, a, d, s, r) {
    if (flag & 0x1) {
      this.attackType = a
    }
    if (flag & 0x2) {
      this.decayType = d
    }
    if (flag & 0x4) {
      this.sustainType = s
    }
    if (flag & 0x8) {
      this.releaseType = r
    }
    this.fixSustain()
  }

  ADSREnvelope.prototype.SetRate = function (flag, a, d, s, r) {
    if (flag & 0x1) {
      this.attackRate = a
    }
    if (flag & 0x2) {
      this.decayRate = d
    }
    if (flag & 0x4) {
      this.sustainRate = s
    }
    if (flag & 0x8) {
      this.releaseRate = r
    }
  }

  ADSREnvelope.prototype.SetSustainLevel = function (sl) {
    this.sustainLevel = sl
  }

  ADSREnvelope.prototype.SetSimpleEnvelope = function (ADSREnv1, ADSREnv2) {
    this.attackRate = sas_simpleRate(ADSREnv1 >> 8)
    this.attackType = sas_getAttackType(ADSREnv1)
    this.decayRate = sas_getDecayRate(ADSREnv1)
    this.decayType = PSP_SAS_ADSR_CURVE_MODE_EXPONENT_DECREASE
    this.sustainRate = sas_getSustainRate(ADSREnv2)
    this.sustainType = sas_getSustainType(ADSREnv2)
    this.releaseRate = sas_getReleaseRate(ADSREnv2)
    this.releaseType = sas_getReleaseType(ADSREnv2)
    this.sustainLevel = ((ADSREnv1 & 0xf) + 1) << 26
    this.fixSustain()
  }

  ADSREnvelope.prototype.GetHeight = function () {
    return this.height_ > PSP_SAS_ENVELOPE_HEIGHT_MAX
      ? PSP_SAS_ENVELOPE_HEIGHT_MAX
      : this.height_
  }

  ADSREnvelope.prototype.NeedsKeyOn = function () {
    return this.state_ === SAS_STATE_KEYON
  }

  ADSREnvelope.prototype.HasEnded = function () {
    return this.state_ === SAS_STATE_OFF
  }

  ADSREnvelope.prototype.WalkCurve = function (type, rate) {
    var expDelta
    switch (type) {
      case PSP_SAS_ADSR_CURVE_MODE_LINEAR_INCREASE:
        this.height_ += rate
        break
      case PSP_SAS_ADSR_CURVE_MODE_LINEAR_DECREASE:
        this.height_ -= rate
        break
      case PSP_SAS_ADSR_CURVE_MODE_LINEAR_BENT:
        if (this.height_ <= 0x30000000) {
          this.height_ += rate
        } else {
          this.height_ += rate >> 2
        }
        break
      case PSP_SAS_ADSR_CURVE_MODE_EXPONENT_DECREASE:
        expDelta = this.height_ - PSP_SAS_ENVELOPE_HEIGHT_MAX
        expDelta += sas_mulShift32(-expDelta, rate)
        this.height_ =
          expDelta + PSP_SAS_ENVELOPE_HEIGHT_MAX - Math.floor((rate + 3) / 4)
        break
      case PSP_SAS_ADSR_CURVE_MODE_EXPONENT_INCREASE:
        expDelta = this.height_ - PSP_SAS_ENVELOPE_HEIGHT_MAX
        expDelta += sas_mulShift32(-expDelta, rate)
        this.height_ = expDelta + 0x4000 + PSP_SAS_ENVELOPE_HEIGHT_MAX
        break
      case PSP_SAS_ADSR_CURVE_MODE_DIRECT:
        this.height_ = rate
        break
      default:
        break
    }
  }

  ADSREnvelope.prototype.SetState = function (state) {
    if (this.height_ > PSP_SAS_ENVELOPE_HEIGHT_MAX) {
      this.height_ = PSP_SAS_ENVELOPE_HEIGHT_MAX
    }
    this.state_ = state
  }

  ADSREnvelope.prototype.Step = function () {
    switch (this.state_) {
      case SAS_STATE_ATTACK:
        this.WalkCurve(this.attackType, this.attackRate)
        if (this.height_ >= PSP_SAS_ENVELOPE_HEIGHT_MAX || this.height_ < 0) {
          this.SetState(SAS_STATE_DECAY)
        }
        break
      case SAS_STATE_DECAY:
        this.WalkCurve(this.decayType, this.decayRate)
        if (this.height_ < this.sustainLevel) {
          this.SetState(SAS_STATE_SUSTAIN)
        }
        break
      case SAS_STATE_SUSTAIN:
        this.WalkCurve(this.sustainType, this.sustainRate)
        if (this.height_ <= 0) {
          this.height_ = 0
          this.SetState(SAS_STATE_RELEASE)
        }
        break
      case SAS_STATE_RELEASE:
        this.WalkCurve(this.releaseType, this.releaseRate)
        if (this.height_ <= 0) {
          this.height_ = 0
          this.SetState(SAS_STATE_OFF)
        }
        break
      case SAS_STATE_KEYON:
        this.height_ = 0
        this.SetState(SAS_STATE_KEYON_STEP)
        break
      case SAS_STATE_KEYON_STEP:
        // It takes 32 steps at 0 for keyon to kick in, 31 should shift to 0.
        this.height_++
        if (this.height_ >= 31) {
          this.height_ = 0
          this.SetState(SAS_STATE_ATTACK)
        }
        break
      default:
        break
    }
  }

  ADSREnvelope.prototype.KeyOn = function () {
    this.SetState(SAS_STATE_KEYON)
  }

  ADSREnvelope.prototype.KeyOff = function () {
    this.SetState(SAS_STATE_RELEASE)
  }

  ADSREnvelope.prototype.End = function () {
    this.SetState(SAS_STATE_OFF)
    this.height_ = 0
  }

  function SasVoice() {
    this.playing = false
    this.paused = false // a voice can be playing and paused: it does not play
    this.on = false // key-on, key-off
    this.type = VOICETYPE_OFF
    this.vagAddr = 0
    this.vagSize = 0
    this.pcmAddr = 0
    this.pcmSize = 0
    this.pcmIndex = 0
    this.pcmLoopPos = 0
    this.sampleRate = 44100
    this.sampleFrac = 0
    this.pitch = PSP_SAS_PITCH_BASE
    this.loop = false
    this.noiseFreq = 0
    this.volumeLeft = PSP_SAS_VOL_MAX
    this.volumeRight = PSP_SAS_VOL_MAX
    // What goes to the reverb
    this.effectLeft = PSP_SAS_VOL_MAX
    this.effectRight = PSP_SAS_VOL_MAX
    this.resampleHist0 = 0
    this.resampleHist1 = 0
    this.envelope = new ADSREnvelope()
    this.vag = new VagDecoder()
    this.atrac3 = new SasAtrac3()
  }

  SasVoice.prototype.KeyOn = function () {
    this.envelope.KeyOn()
    if (this.type === VOICETYPE_VAG) {
      if (Memory_IsValidAddress(this.vagAddr)) {
        this.vag.Start(this.vagAddr, this.vagSize, this.loop)
      } else {
        ERROR_LOG("SasMix", "Invalid VAG address %08x", this.vagAddr)
        return
      }
    }
    this.playing = true
    this.on = true
    this.paused = false
    this.sampleFrac = 0
  }

  SasVoice.prototype.KeyOff = function () {
    this.on = false
    this.envelope.KeyOff()
  }

  SasVoice.prototype.ReadPCM = function (out, outPos, numSamples) {
    var needed = numSamples
    var size
    var src
    var i
    while (needed > 0) {
      size = Math.min(this.pcmSize - this.pcmIndex, needed)
      if (!this.on) {
        this.pcmIndex = 0
        break
      }
      src = Memory_Offset(this.pcmAddr + this.pcmIndex * 2)
      if (src & 1) {
        for (i = 0; i < size; i++) {
          out[outPos + i] = HEAPU8[src + i * 2] | (HEAPU8[src + i * 2 + 1] << 8)
        }
      } else {
        src >>= 1
        for (i = 0; i < size; i++) {
          out[outPos + i] = HEAP16[src + i]
        }
      }
      this.pcmIndex += size
      needed -= size
      outPos += size
      if (this.pcmIndex >= this.pcmSize) {
        if (!this.loop) {
          // All out, quit. It ends in HaveSamplesEnded().
          break
        }
        this.pcmIndex = this.pcmLoopPos
      }
    }
    if (needed > 0) {
      fillArray(out, 0, outPos, outPos + needed)
    }
  }

  SasVoice.prototype.ReadSamples = function (out, outPos, numSamples) {
    switch (this.type) {
      case VOICETYPE_VAG:
        this.vag.GetSamples(out, outPos, numSamples)
        break
      case VOICETYPE_PCM:
        this.ReadPCM(out, outPos, numSamples)
        break
      case VOICETYPE_ATRAC3:
        this.atrac3.GetNextSamples(out, outPos, numSamples)
        break
      default:
        // Also noise and the waves, that PPSSPP does not make either.
        fillArray(out, 0, outPos, outPos + numSamples)
        break
    }
  }

  SasVoice.prototype.HaveSamplesEnded = function () {
    switch (this.type) {
      case VOICETYPE_VAG:
        return this.vag.End()
      case VOICETYPE_PCM:
        return this.pcmIndex >= this.pcmSize
      case VOICETYPE_ATRAC3:
        return this.atrac3.End()
      default:
        return false
    }
  }

  function SasInstance() {
    var i
    this.maxVoices = PSP_SAS_VOICES_MAX
    this.sampleRate = 44100
    this.outputMode = PSP_SAS_OUTPUTMODE_MIXED
    this.grainSize = 0
    // JS: made once for the biggest grain, not in SetGrainSize.
    this.mixBuffer = new Int32Array(PSP_SAS_MAX_GRAIN * 2)
    this.sendBuffer = new Int32Array(PSP_SAS_MAX_GRAIN * 2)
    this.sendBufferDownsampled = new Int16Array(PSP_SAS_MAX_GRAIN)
    this.sendBufferProcessed = new Int16Array(PSP_SAS_MAX_GRAIN * 2)
    // some extra margin for very high pitches
    this.mixTemp_ = new Int16Array(PSP_SAS_MAX_GRAIN * 4 + 2 + 16)
    this.voices = []
    for (i = 0; i < PSP_SAS_VOICES_MAX; i++) {
      this.voices.push(new SasVoice())
    }
    this.waveformEffect = {
      type: PSP_SAS_EFFECT_TYPE_OFF,
      delay: 0,
      feedback: 0,
      leftVol: 0,
      rightVol: 0,
      isDryOn: true,
      isWetOn: false,
    }
    this.reverb_ = new SasReverb()
  }

  SasInstance.prototype.GetGrainSize = function () {
    return this.grainSize
  }

  SasInstance.prototype.SetGrainSize = function (newGrainSize) {
    this.grainSize = newGrainSize
    fillArray(this.mixBuffer, 0)
    fillArray(this.sendBuffer, 0)
    fillArray(this.sendBufferDownsampled, 0)
    fillArray(this.sendBufferProcessed, 0)
  }

  // How long the Media Engine takes to mix one grain: measured on a PSP by
  // PPSSPP (pspautotests audio/timing/sastiming), in microseconds at 222 MHz.
  SasInstance.prototype.EstimateMixUs = function () {
    var grainSize = this.grainSize
    var us = fround(110 + fround(fround(0.49) * grainSize))
    var perSample
    var pitchRatio
    var voice
    var v
    for (v = 0; v < PSP_SAS_VOICES_MAX; v++) {
      voice = this.voices[v]
      if (!voice.playing || voice.paused) {
        continue
      }
      pitchRatio = fround(fround(0.0675) * (voice.pitch / PSP_SAS_PITCH_BASE))
      switch (voice.type) {
        case VOICETYPE_PCM:
          perSample = fround(fround(0.405) + pitchRatio)
          break
        case VOICETYPE_NOISE:
        case VOICETYPE_TRIWAVE:
        case VOICETYPE_PULSEWAVE:
          perSample = fround(0.41)
          break
        default:
          perSample = fround(fround(0.445) + pitchRatio)
          break
      }
      us = fround(us + fround(perSample * grainSize))
    }
    if (this.waveformEffect.type >= 0 && this.waveformEffect.isWetOn) {
      us = fround(us + fround(fround(0.64) * grainSize))
    }
    return PowerScaleFromDefaultClock(Math.floor(us))
  }

  SasInstance.prototype.MixVoice = function (voice) {
    var envelope = voice.envelope
    var mixTemp = this.mixTemp_
    var mixBuffer = this.mixBuffer
    var sendBuffer = this.sendBuffer
    var grainSize = this.grainSize
    var voicePitch = voice.pitch
    var sampleFrac = voice.sampleFrac
    var volumeLeft = voice.volumeLeft
    var volumeRight = voice.volumeRight
    var effectLeft = voice.effectLeft
    var effectRight = voice.effectRight
    var delay = 0
    var needsKeyOn
    var samplesToRead
    var readPos
    var tempPos
    var needsInterp
    var hasSend
    var height
    var sample
    var s
    var i

    if (voice.type === VOICETYPE_VAG && !voice.vagAddr) {
      return
    }
    if (voice.type === VOICETYPE_PCM && !voice.pcmAddr) {
      return
    }

    // This feels a bit hacky. The first 32 samples after a keyon are 0s.
    needsKeyOn = envelope.NeedsKeyOn()
    if (needsKeyOn) {
      delay =
        voice.type === VOICETYPE_PCM && voicePitch > PSP_SAS_PITCH_BASE
          ? 32
          : (32 * voicePitch) >> PSP_SAS_PITCH_BASE_SHIFT
      // VAG seems to have an extra sample delay (not shared by PCM.)
      if (voice.type === VOICETYPE_VAG) {
        ++delay
      }
    }

    // Two passes: first read, then resample.
    mixTemp[0] = voice.resampleHist0
    mixTemp[1] = voice.resampleHist1
    samplesToRead =
      (sampleFrac + voicePitch * Math.max(0, grainSize - delay)) >>
      PSP_SAS_PITCH_BASE_SHIFT
    if (samplesToRead > mixTemp.length - 2) {
      samplesToRead = mixTemp.length - 2
    }
    readPos = 2
    if (needsKeyOn) {
      readPos = 0
      samplesToRead += 2
    }
    voice.ReadSamples(mixTemp, readPos, samplesToRead)
    tempPos = readPos + samplesToRead

    for (i = 0; i < delay; ++i) {
      // Walk the curve. This means we'll reach ATTACK already, likely.
      envelope.Step()
    }

    needsInterp =
      voicePitch !== PSP_SAS_PITCH_BASE || (sampleFrac & PSP_SAS_PITCH_MASK) !== 0
    hasSend = effectLeft !== 0 || effectRight !== 0
    for (i = delay; i < grainSize; i++) {
      s = sampleFrac >> PSP_SAS_PITCH_BASE_SHIFT
      // Two-tap linear interpolation. The hardware does the same.
      sample = mixTemp[s]
      if (needsInterp) {
        sample -=
          ((sample - mixTemp[s + 1]) * (sampleFrac & PSP_SAS_PITCH_MASK)) >>
          PSP_SAS_PITCH_BASE_SHIFT
      }
      sampleFrac += voicePitch

      // The height goes up to 1 << 30: reduced to 15 bits, rounding. A fast decay
      // can leave it below zero for a sample, which must not invert the wave.
      height = envelope.height_
      if (height > PSP_SAS_ENVELOPE_HEIGHT_MAX) {
        height = PSP_SAS_ENVELOPE_HEIGHT_MAX
      } else if (height < 0) {
        height = 0
      }
      envelope.Step()
      sample = (sample * ((height + 0x4000) >> 15) + 0x4000) >> 15

      mixBuffer[i * 2] += (sample * volumeLeft) >> 12
      mixBuffer[i * 2 + 1] += (sample * volumeRight) >> 12
      if (hasSend) {
        sendBuffer[i * 2] += (sample * effectLeft) >> 12
        sendBuffer[i * 2 + 1] += (sample * effectRight) >> 12
      }
    }

    voice.resampleHist0 = mixTemp[tempPos - 2]
    voice.resampleHist1 = mixTemp[tempPos - 1]
    voice.sampleFrac = sampleFrac - (tempPos - 2) * PSP_SAS_PITCH_BASE

    if (voice.HaveSamplesEnded()) {
      envelope.End()
    }
    if (envelope.HasEnded()) {
      voice.playing = false
      voice.on = false
    }
  }

  SasInstance.prototype.Mix = function (outAddr, inAddr, leftVol, rightVol) {
    var grainSize = this.grainSize
    var mixBuffer = this.mixBuffer
    var sendBuffer = this.sendBuffer
    var outBytes
    var outp
    var inp
    var voice
    var v
    var i
    for (v = 0; v < PSP_SAS_VOICES_MAX; v++) {
      voice = this.voices[v]
      if (voice.playing && !voice.paused) {
        this.MixVoice(voice)
      }
    }

    // Raw mode writes four planes of grainSize samples, mixed mode two
    // interleaved.
    outBytes =
      (this.outputMode === PSP_SAS_OUTPUTMODE_MIXED ? 4 : 8) * grainSize
    inp = -1
    if (inAddr && Memory_IsValidRange(inAddr, 4 * grainSize)) {
      inp = Memory_Offset(inAddr) >> 1
    }
    if (!Memory_IsValidRange(outAddr, outBytes)) {
      WARN_LOG("sceSas", "Bad SAS Mix output address: %08x, grain=%d", outAddr, grainSize)
    } else if (this.outputMode === PSP_SAS_OUTPUTMODE_MIXED) {
      this.WriteMixedOutput(Memory_Offset(outAddr) >> 1, inp, leftVol, rightVol)
    } else {
      outp = Memory_Offset(outAddr) >> 1
      for (i = 0; i < grainSize; i++) {
        HEAP16[outp + i] = clamp_s16(mixBuffer[i * 2])
        HEAP16[outp + grainSize + i] = clamp_s16(mixBuffer[i * 2 + 1])
        HEAP16[outp + grainSize * 2 + i] = clamp_s16(sendBuffer[i * 2])
        HEAP16[outp + grainSize * 3 + i] = clamp_s16(sendBuffer[i * 2 + 1])
      }
    }
    fillArray(mixBuffer, 0, 0, grainSize * 2)
    fillArray(sendBuffer, 0, 0, grainSize * 2)
  }

  // outp and inp are indexes of HEAP16, inp -1 if there is none. leftVol and
  // rightVol scale the content of inp, not that of mixBuffer.
  SasInstance.prototype.WriteMixedOutput = function (outp, inp, leftVol, rightVol) {
    var n = this.grainSize * 2
    var mixBuffer = this.mixBuffer
    var processed = this.sendBufferProcessed
    var dry = this.waveformEffect.isDryOn
    var wet = this.waveformEffect.isWetOn
    var sampleL
    var sampleR
    var i
    if (wet) {
      this.ApplyWaveformEffect()
    }
    for (i = 0; i < n; i += 2) {
      sampleL = 0
      sampleR = 0
      if (inp >= 0) {
        sampleL = imul(HEAP16[inp + i], leftVol) >> 12
        sampleR = imul(HEAP16[inp + i + 1], rightVol) >> 12
      }
      if (dry) {
        sampleL += mixBuffer[i]
        sampleR += mixBuffer[i + 1]
      }
      if (wet) {
        sampleL += processed[i]
        sampleR += processed[i + 1]
      }
      HEAP16[outp + i] = clamp_s16(sampleL)
      HEAP16[outp + i + 1] = clamp_s16(sampleR)
    }
  }

  SasInstance.prototype.SetWaveformEffectType = function (type) {
    if (type !== this.waveformEffect.type) {
      this.waveformEffect.type = type
      this.reverb_.SetPreset(type)
    }
  }

  SasInstance.prototype.SetWaveformEffectParams = function (delay, feedback) {
    this.waveformEffect.delay = delay
    this.waveformEffect.feedback = feedback
    this.reverb_.SetParams(delay, feedback)
  }

  SasInstance.prototype.ApplyWaveformEffect = function () {
    var sendBuffer = this.sendBuffer
    var processed = this.sendBufferProcessed
    // Volume max is 0x1000, while our factor is up to 0x8000.
    var volLeft = (this.waveformEffect.leftVol << 3) & 0xffff
    var volRight = (this.waveformEffect.rightVol << 3) & 0xffff
    var half = this.grainSize >> 1
    var i
    if (this.reverb_.GetPreset() === -1) {
      // With no reverb selected the send goes straight through, at 44.1 kHz.
      for (i = 0; i < this.grainSize * 2; i += 2) {
        processed[i] = (clamp_s16(sendBuffer[i]) * volLeft) >> 15
        processed[i + 1] = (clamp_s16(sendBuffer[i + 1]) * volRight) >> 15
      }
      return
    }
    this.reverb_.DownsampleSend(this.sendBufferDownsampled, sendBuffer, half)
    this.reverb_.ProcessReverb(
      processed,
      this.sendBufferDownsampled,
      half,
      volLeft,
      volRight
    )
  }

  // Core/HLE/sceSas.cpp
  //
  // JS: the mix runs at once, inside the call: there is no SAS thread (it is off
  // by default in PPSSPP). The game still waits what the Media Engine takes.
  var sas = null
  var sasMixEvent = -1

  function sasMixFinish(threadID) {
    if (__KernelGetWaitID(threadID, WAITTYPE_HLEDELAY) === 1) {
      __KernelResumeThreadFromWait(threadID, __KernelGetWaitValue(threadID))
      __KernelReSchedule("woke from sas mix")
    } else {
      WARN_LOG("HLE", "Someone else woke up SAS-blocked thread?")
    }
  }

  function __SasInit() {
    sas = new SasInstance()
    sasMixEvent = CoreTiming_RegisterEvent("SasMix", sasMixFinish)
  }

  function __SasShutdown() {
    sas = null
  }

  function sas_isInvalidVoice(voiceNum) {
    return voiceNum >= PSP_SAS_VOICES_MAX || voiceNum < 0
  }

  function sceSasInit(core, grainSize, maxVoices, outputMode, sampleRate) {
    var i
    if (!Memory_IsValidAddress(core) || (core & 0x3f) !== 0) {
      ERROR_LOG("sceSas", "sceSasInit(%08x): bad core address", core)
      return SCE_SAS_ERROR_BAD_ADDRESS
    }
    if (maxVoices === 0 || maxVoices > PSP_SAS_VOICES_MAX) {
      ERROR_LOG("sceSas", "sceSasInit: bad max voices %d", maxVoices)
      return SCE_SAS_ERROR_INVALID_MAX_VOICES
    }
    if (grainSize < 0x40 || grainSize > 0x800 || (grainSize & 0x1f) !== 0) {
      ERROR_LOG("sceSas", "sceSasInit: bad grain size %d", grainSize)
      return SCE_SAS_ERROR_INVALID_GRAIN
    }
    if (outputMode !== 0 && outputMode !== 1) {
      ERROR_LOG("sceSas", "sceSasInit: bad output mode %d", outputMode)
      return SCE_SAS_ERROR_INVALID_OUTPUT_MODE
    }
    if (sampleRate !== 44100) {
      ERROR_LOG("sceSas", "sceSasInit: bad sample rate %d", sampleRate)
      return SCE_SAS_ERROR_INVALID_SAMPLE_RATE
    }

    sas.SetGrainSize(grainSize)
    // Seems like the maxVoices param is actually ignored.
    sas.maxVoices = PSP_SAS_VOICES_MAX
    sas.outputMode = outputMode
    for (i = 0; i < sas.maxVoices; i++) {
      sas.voices[i].sampleRate = sampleRate
      sas.voices[i].playing = false
      sas.voices[i].loop = false
    }
    return 0
  }

  function sceSasGetEndFlag(core) {
    var endFlag = 0
    var i
    for (i = 0; i < sas.maxVoices; i++) {
      if (!sas.voices[i].playing) {
        endFlag |= 1 << i
      }
    }
    return endFlag
  }

  function delaySasResult(result) {
    // The mix runs on the Media Engine, after anything else it's busy with.
    var usec = MEScheduleJob(sas.EstimateMixUs())
    var thread
    // Nothing can wait in an interrupt handler.
    if (__IsInInterrupt()) {
      return result
    }
    thread = __KernelGetCurThread()
    CoreTiming_ScheduleEvent(usToCycles(usec), sasMixEvent, thread)
    __KernelWaitCurThread(WAITTYPE_HLEDELAY, 1, result, 0, false, "sas core")
    return result
  }

  // Runs the mixer
  function _sceSasCore(core, outAddr) {
    if (!Memory_IsValidAddress(outAddr)) {
      ERROR_LOG("sceSas", "sceSasCore: invalid address %08x", outAddr)
      return SCE_SAS_ERROR_INVALID_PARAMETER
    }
    if (!__KernelIsDispatchEnabled()) {
      return SCE_KERNEL_ERROR_CAN_NOT_WAIT
    }
    sas.Mix(outAddr, 0, 0, 0)
    return delaySasResult(0)
  }

  // Another way of running the mixer: inoutAddr is both input and output.
  function _sceSasCoreWithMix(core, inoutAddr, leftVolume, rightVolume) {
    if (!Memory_IsValidAddress(inoutAddr)) {
      ERROR_LOG("sceSas", "sceSasCoreWithMix: invalid address %08x", inoutAddr)
      return SCE_SAS_ERROR_INVALID_PARAMETER
    }
    if (sas.outputMode === PSP_SAS_OUTPUTMODE_RAW) {
      ERROR_LOG("sceSas", "sceSasCoreWithMix: unsupported outputMode")
      return SCE_KERNEL_ERROR_BAD_ARGUMENT
    }
    if (!__KernelIsDispatchEnabled()) {
      return SCE_KERNEL_ERROR_CAN_NOT_WAIT
    }
    sas.Mix(inoutAddr, inoutAddr, leftVolume, rightVolume)
    return delaySasResult(0)
  }

  function sceSasSetVoice(core, voiceNum, vagAddr, size, loop) {
    var reset = false
    var v
    if (sas_isInvalidVoice(voiceNum)) {
      return SCE_SAS_ERROR_INVALID_VOICE
    }
    if (size === 0 || (size & 0xf) !== 0) {
      return SCE_SAS_ERROR_INVALID_PARAMETER
    }
    if (loop !== 0 && loop !== 1) {
      WARN_LOG("sceSas", "sceSasSetVoice: invalid loop mode %d", loop)
      return SCE_SAS_ERROR_INVALID_LOOP_POS
    }
    if (!Memory_IsValidAddress(vagAddr)) {
      ERROR_LOG("sceSas", "Ignoring invalid VAG audio address %08x", vagAddr)
      return 0
    }

    v = sas.voices[voiceNum]
    if (v.type === VOICETYPE_ATRAC3) {
      return SCE_SAS_ERROR_ATRAC3_ALREADY_SET
    }
    if (size < 0) {
      // Negative sizes return OK, unlike SetVoicePCM, but seem to play nothing.
      size = 0
    }
    loop = loop !== 0
    if (
      v.type !== VOICETYPE_VAG ||
      v.vagAddr !== vagAddr ||
      v.vagSize !== size ||
      v.loop !== loop
    ) {
      v.type = VOICETYPE_VAG
      reset = true
    }
    v.vagAddr = vagAddr // the real VAG header is 0x30 bytes behind
    v.vagSize = size
    v.loop = loop
    if (v.on) {
      v.playing = true
    }
    if (reset) {
      v.vag.Start(vagAddr, size, loop)
    }
    return 0
  }

  function sceSasSetVoicePCM(core, voiceNum, pcmAddr, size, loopPos) {
    var v
    if (sas_isInvalidVoice(voiceNum)) {
      return SCE_SAS_ERROR_INVALID_VOICE
    }
    if (size <= 0 || size > 0x10000) {
      return SCE_SAS_ERROR_INVALID_PCM_SIZE
    }
    if (loopPos >= size) {
      ERROR_LOG("sceSas", "sceSasSetVoicePCM: bad loop pos %d", loopPos)
      return SCE_SAS_ERROR_INVALID_LOOP_POS
    }
    if (!Memory_IsValidAddress(pcmAddr)) {
      ERROR_LOG("sceSas", "Ignoring invalid PCM audio address %08x", pcmAddr)
      return 0
    }

    v = sas.voices[voiceNum]
    if (v.type === VOICETYPE_ATRAC3) {
      return SCE_SAS_ERROR_ATRAC3_ALREADY_SET
    }
    v.type = VOICETYPE_PCM
    v.pcmAddr = pcmAddr
    v.pcmSize = size
    v.pcmIndex = 0
    v.pcmLoopPos = loopPos >= 0 ? loopPos : 0
    v.loop = loopPos >= 0
    v.playing = true
    return 0
  }

  function sceSasGetPauseFlag(core) {
    var pauseFlag = 0
    var i
    for (i = 0; i < sas.maxVoices; i++) {
      if (sas.voices[i].paused) {
        pauseFlag |= 1 << i
      }
    }
    return pauseFlag
  }

  function sceSasSetPause(core, voicebit, pause) {
    var i
    for (i = 0; voicebit !== 0; i++, voicebit >>>= 1) {
      if ((voicebit & 1) !== 0) {
        sas.voices[i].paused = pause !== 0
      }
    }
    return 0
  }

  function sceSasSetVolume(core, voiceNum, leftVol, rightVol, effectLeftVol, effectRightVol) {
    var v
    if (sas_isInvalidVoice(voiceNum)) {
      return SCE_SAS_ERROR_INVALID_VOICE
    }
    if (
      Math.abs(leftVol) > PSP_SAS_VOL_MAX ||
      Math.abs(rightVol) > PSP_SAS_VOL_MAX ||
      Math.abs(effectLeftVol) > PSP_SAS_VOL_MAX ||
      Math.abs(effectRightVol) > PSP_SAS_VOL_MAX
    ) {
      return SCE_SAS_ERROR_INVALID_VOLUME
    }
    v = sas.voices[voiceNum]
    v.volumeLeft = leftVol
    v.volumeRight = rightVol
    v.effectLeft = effectLeftVol
    v.effectRight = effectRightVol
    return 0
  }

  function sceSasSetPitch(core, voiceNum, pitch) {
    if (sas_isInvalidVoice(voiceNum)) {
      return SCE_SAS_ERROR_INVALID_VOICE
    }
    if (pitch < PSP_SAS_PITCH_MIN || pitch > PSP_SAS_PITCH_MAX) {
      return SCE_SAS_ERROR_INVALID_PITCH
    }
    sas.voices[voiceNum].pitch = pitch
    return 0
  }

  function sceSasSetKeyOn(core, voiceNum) {
    var v
    if (sas_isInvalidVoice(voiceNum)) {
      return SCE_SAS_ERROR_INVALID_VOICE
    }
    v = sas.voices[voiceNum]
    if (v.paused || v.on) {
      return SCE_SAS_ERROR_VOICE_PAUSED
    }
    v.KeyOn()
    return 0
  }

  // It can be used to start sounds, that just sound during the release phase!
  function sceSasSetKeyOff(core, voiceNum) {
    var v
    if (sas_isInvalidVoice(voiceNum)) {
      return SCE_SAS_ERROR_INVALID_VOICE
    }
    v = sas.voices[voiceNum]
    if (v.paused || !v.on) {
      return SCE_SAS_ERROR_VOICE_PAUSED // this is ok
    }
    v.KeyOff()
    return 0
  }

  function sceSasSetNoise(core, voiceNum, freq) {
    var v
    if (sas_isInvalidVoice(voiceNum)) {
      return SCE_SAS_ERROR_INVALID_VOICE
    }
    if (freq < 0 || freq >= 64) {
      return SCE_SAS_ERROR_INVALID_NOISE_FREQ
    }
    v = sas.voices[voiceNum]
    v.type = VOICETYPE_NOISE
    v.noiseFreq = freq
    return 0
  }

  function sceSasSetSL(core, voiceNum, level) {
    if (sas_isInvalidVoice(voiceNum)) {
      return SCE_SAS_ERROR_INVALID_VOICE
    }
    sas.voices[voiceNum].envelope.SetSustainLevel(level)
    return 0
  }

  function sceSasSetADSR(core, voiceNum, flag, a, d, s, r) {
    var invalid
    if (sas_isInvalidVoice(voiceNum)) {
      return SCE_SAS_ERROR_INVALID_VOICE
    }
    // Create a mask like flag for the invalid values.
    invalid =
      (a < 0 ? 0x1 : 0) | (d < 0 ? 0x2 : 0) | (s < 0 ? 0x4 : 0) | (r < 0 ? 0x8 : 0)
    if (invalid & flag) {
      WARN_LOG("sceSas", "sceSasSetADSR(%d): invalid value", voiceNum)
      return SCE_SAS_ERROR_INVALID_ADSR_RATE
    }
    sas.voices[voiceNum].envelope.SetRate(flag, a, d, s, r)
    return 0
  }

  function sceSasSetADSRMode(core, voiceNum, flag, a, d, s, r) {
    var invalid = 0
    if (sas_isInvalidVoice(voiceNum)) {
      return SCE_SAS_ERROR_INVALID_VOICE
    }
    // Probably by accident (?), the PSP ignores the top bit of these values.
    a = a & 0x7fffffff
    d = d & 0x7fffffff
    s = s & 0x7fffffff
    r = r & 0x7fffffff
    // This will look like the update flag for the invalid modes.
    if (a > 5 || (a & 1) !== 0) {
      invalid |= 0x1
    }
    if (d > 5 || (d & 1) !== 1) {
      invalid |= 0x2
    }
    if (s > 5) {
      invalid |= 0x4
    }
    if (r > 5 || (r & 1) !== 1) {
      invalid |= 0x8
    }
    if (invalid & flag) {
      return SCE_SAS_ERROR_INVALID_ADSR_CURVE_MODE
    }
    sas.voices[voiceNum].envelope.SetEnvelope(flag, a, d, s, r)
    return 0
  }

  function sceSasSetSimpleADSR(core, voiceNum, ADSREnv1, ADSREnv2) {
    if (sas_isInvalidVoice(voiceNum)) {
      return SCE_SAS_ERROR_INVALID_VOICE
    }
    // This bit gives an error if you try to set it.
    if ((ADSREnv2 >> 13) & 1) {
      return SCE_SAS_ERROR_INVALID_ADSR_CURVE_MODE
    }
    sas.voices[voiceNum].envelope.SetSimpleEnvelope(
      ADSREnv1 & 0xffff,
      ADSREnv2 & 0xffff
    )
    return 0
  }

  function sceSasGetEnvelopeHeight(core, voiceNum) {
    if (sas_isInvalidVoice(voiceNum)) {
      return SCE_SAS_ERROR_INVALID_VOICE
    }
    return sas.voices[voiceNum].envelope.GetHeight()
  }

  function sceSasRevType(core, type) {
    if (type < PSP_SAS_EFFECT_TYPE_OFF || type > PSP_SAS_EFFECT_TYPE_MAX) {
      return SCE_SAS_ERROR_REV_INVALID_TYPE
    }
    sas.SetWaveformEffectType(type)
    return 0
  }

  function sceSasRevParam(core, delay, feedback) {
    if (delay < 0 || delay >= 128) {
      return SCE_SAS_ERROR_REV_INVALID_DELAY
    }
    if (feedback < 0 || feedback >= 128) {
      return SCE_SAS_ERROR_REV_INVALID_FEEDBACK
    }
    sas.SetWaveformEffectParams(delay, feedback)
    return 0
  }

  function sceSasRevEVOL(core, lv, rv) {
    if (lv > 0x1000 || rv > 0x1000) {
      return SCE_SAS_ERROR_REV_INVALID_VOLUME
    }
    sas.waveformEffect.leftVol = lv
    sas.waveformEffect.rightVol = rv
    return 0
  }

  function sceSasRevVON(core, dry, wet) {
    sas.waveformEffect.isDryOn = dry !== 0
    sas.waveformEffect.isWetOn = wet !== 0
    return 0
  }

  function sceSasGetGrain(core) {
    return sas.GetGrainSize()
  }

  function sceSasSetGrain(core, grain) {
    if (grain < 0x40 || grain > 0x800 || (grain & 0x1f) !== 0) {
      ERROR_LOG("sceSas", "sceSasSetGrain: bad grain size %d", grain)
      return SCE_SAS_ERROR_INVALID_GRAIN
    }
    sas.SetGrainSize(grain)
    return 0
  }

  function sceSasGetOutputMode(core) {
    return sas.outputMode
  }

  function sceSasSetOutputMode(core, outputMode) {
    if (outputMode !== 0 && outputMode !== 1) {
      ERROR_LOG("sceSas", "sceSasSetOutputMode: bad output mode %d", outputMode)
      return SCE_SAS_ERROR_INVALID_OUTPUT_MODE
    }
    sas.outputMode = outputMode
    return 0
  }

  function sceSasGetAllEnvelopeHeights(core, heightsAddr) {
    var i
    if (!Memory_IsValidAddress(heightsAddr)) {
      return SCE_SAS_ERROR_INVALID_PARAMETER
    }
    for (i = 0; i < PSP_SAS_VOICES_MAX; i++) {
      Memory_Write_U32(sas.voices[i].envelope.GetHeight(), heightsAddr + i * 4)
    }
    return 0
  }

  // As in PPSSPP, these two waves are accepted and make no sound.
  function sceSasSetTriangularWave(sasCore, voice, unknown) {
    ERROR_LOG("sceSas", "UNIMPL sceSasSetTriangularWave(%d, %d)", voice, unknown)
    return 0
  }

  function sceSasSetSteepWave(sasCore, voice, unknown) {
    ERROR_LOG("sceSas", "UNIMPL sceSasSetSteepWave(%d, %d)", voice, unknown)
    return 0
  }

  function __sceSasSetVoiceATRAC3(core, voiceNum, atrac3Context) {
    var v
    if (sas_isInvalidVoice(voiceNum)) {
      return SCE_SAS_ERROR_INVALID_VOICE
    }
    if ((atrac3Context & 3) !== 0 || !Memory_IsValidRange(atrac3Context, 256)) {
      ERROR_LOG("sceSas", "invalid ATRAC3 context address %08x", atrac3Context)
      return SCE_SAS_ERROR_INVALID_PARAMETER
    }
    v = sas.voices[voiceNum]
    if (v.type === VOICETYPE_ATRAC3) {
      return SCE_SAS_ERROR_ATRAC3_ALREADY_SET
    }
    v.type = VOICETYPE_ATRAC3
    v.loop = false
    v.playing = true
    v.atrac3.SetContext(atrac3Context)
    Memory_Write_U32(atrac3Context, core + 56 * voiceNum + 20)
    return 0
  }

  function __sceSasConcatenateATRAC3(core, voiceNum, atrac3DataAddr, atrac3DataLength) {
    var result
    if (sas_isInvalidVoice(voiceNum)) {
      return SCE_SAS_ERROR_INVALID_VOICE
    }
    result = sas.voices[voiceNum].atrac3.Concatenate(atrac3DataAddr, atrac3DataLength)
    // An error: the voice hasn't asked for more data yet. Some games poll this.
    return (result | 0) < 0 ? result | 0 : 0
  }

  function __sceSasUnsetATRAC3(core, voiceNum) {
    var v
    if (sas_isInvalidVoice(voiceNum)) {
      return SCE_SAS_ERROR_INVALID_VOICE
    }
    v = sas.voices[voiceNum]
    if (v.type !== VOICETYPE_ATRAC3) {
      return SCE_SAS_ERROR_ATRAC3_NOT_SET
    }
    v.type = VOICETYPE_OFF
    v.playing = false
    v.on = false
    // This unpauses. Some games, like Sol Trigger, depend on this.
    v.paused = false
    Memory_Write_U32(0, core + 56 * voiceNum + 20)
    return 0
  }

  function Register_sceSasCore() {
    RegisterHLEModule("sceSasCore", [
      [0x42778a9f, sceSasInit, "__sceSasInit", "x", "xxxxx"],
      [0xa3589d81, _sceSasCore, "__sceSasCore", "x", "xx", HLE_NOT_IN_INTERRUPT],
      [0x50a14dfc, _sceSasCoreWithMix, "__sceSasCoreWithMix", "x", "xxii"],
      [0x68a46b95, sceSasGetEndFlag, "__sceSasGetEndFlag", "x", "x"],
      [0x440ca7d8, sceSasSetVolume, "__sceSasSetVolume", "x", "xiiiii"],
      [0xad84d37f, sceSasSetPitch, "__sceSasSetPitch", "x", "xii"],
      [0x99944089, sceSasSetVoice, "__sceSasSetVoice", "x", "xixii"],
      [0xb7660a23, sceSasSetNoise, "__sceSasSetNoise", "x", "xii"],
      [0x019b25eb, sceSasSetADSR, "__sceSasSetADSR", "x", "xiiiiii"],
      [0x9ec3676a, sceSasSetADSRMode, "__sceSasSetADSRmode", "x", "xiiiiii"],
      [0x5f9529f6, sceSasSetSL, "__sceSasSetSL", "x", "xii"],
      [0x74ae582a, sceSasGetEnvelopeHeight, "__sceSasGetEnvelopeHeight", "x", "xi"],
      [0xcbcd4f79, sceSasSetSimpleADSR, "__sceSasSetSimpleADSR", "x", "xixx"],
      [0xa0cf2fa4, sceSasSetKeyOff, "__sceSasSetKeyOff", "x", "xi"],
      [0x76f01aca, sceSasSetKeyOn, "__sceSasSetKeyOn", "x", "xi"],
      [0xf983b186, sceSasRevVON, "__sceSasRevVON", "x", "xii"],
      [0xd5a229c9, sceSasRevEVOL, "__sceSasRevEVOL", "x", "xxx"],
      [0x33d4ab37, sceSasRevType, "__sceSasRevType", "x", "xi"],
      [0x267a6dd2, sceSasRevParam, "__sceSasRevParam", "x", "xii"],
      [0x2c8e6ab3, sceSasGetPauseFlag, "__sceSasGetPauseFlag", "x", "x"],
      [0x787d04d5, sceSasSetPause, "__sceSasSetPause", "x", "xxi"],
      [0xa232cbe6, sceSasSetTriangularWave, "__sceSasSetTrianglarWave", "x", "xii"],
      [0xd5ebbbcd, sceSasSetSteepWave, "__sceSasSetSteepWave", "x", "xii"],
      [0xbd11b7c2, sceSasGetGrain, "__sceSasGetGrain", "x", "x"],
      [0xd1e0a01e, sceSasSetGrain, "__sceSasSetGrain", "x", "xi"],
      [0xe175ef66, sceSasGetOutputMode, "__sceSasGetOutputmode", "x", "x"],
      [0xe855bf76, sceSasSetOutputMode, "__sceSasSetOutputmode", "x", "xx"],
      [0x07f58c24, sceSasGetAllEnvelopeHeights, "__sceSasGetAllEnvelopeHeights", "x", "xx"],
      [0xe1cd9561, sceSasSetVoicePCM, "__sceSasSetVoicePCM", "x", "xixii"],
      [0x4aa9ead6, __sceSasSetVoiceATRAC3, "__sceSasSetVoiceATRAC3", "x", "xix"],
      [0x7497ea85, __sceSasConcatenateATRAC3, "__sceSasConcatenateATRAC3", "x", "xixi"],
      [0xf6107f00, __sceSasUnsetATRAC3, "__sceSasUnsetATRAC3", "x", "xi"],
    ])
  }
