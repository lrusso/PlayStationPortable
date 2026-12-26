  // Core/HW/SasReverb.cpp, Core/HW/SasReverb.h: the reverb of SAS.
  //
  // It really is the reverb of the sound chip of the PSX, with some tweaks. The
  // formula is nocash's: http://problemkaputt.de/psx-spx.htm#spureverbformula
  var SASREVERB_BUFSIZE = 0x20000
  // The 22 kHz wet signal's interpolation filter: taps per side, and the history
  // it keeps between calls (both sides).
  var SASREVERB_UPSAMPLE_HALF_TAPS = 12
  var SASREVERB_UPSAMPLE_HISTORY = 24
  // The most 22 kHz frames one call can produce: half of PSP_SAS_MAX_GRAIN.
  var SASREVERB_MAX_INPUT_FRAMES = 1024

  // The fields of SasReverbData, in the order of the rows below.
  var SASREVERB_FIELDS = [
    "size",
    "dAPF1", "dAPF2", "vIIR", "vCOMB1", "vCOMB2", "vCOMB3", "vCOMB4", "vWALL",
    "vAPF1", "vAPF2", "mLSAME", "mRSAME", "mLCOMB1", "mRCOMB1", "mLCOMB2",
    "mRCOMB2",
    "dLSAME", "dRSAME", "mLDIFF", "mRDIFF", "mLCOMB3", "mRCOMB3", "mLCOMB4",
    "mRCOMB4",
    "dLDIFF", "dRDIFF", "mLAPF1", "mRAPF1", "mLAPF2", "mRAPF2",
  ]

  // The constants are the PSP's own. Echo and Delay are partly computed from
  // sceSasRevParam's delay and feedback: see ApplyParams.
  var sasreverb_presets = [
    [ // Room
      0x26c0,
      0x007d, 0x005b, 0x6d80, 0x54b8, 0xbed0, 0x0000, 0x0000, 0xba80,
      0x5800, 0x5300, 0x04d6, 0x0333, 0x03f0, 0x0227, 0x0374, 0x01ef,
      0x0336, 0x01b7, 0x0335, 0x01b6, 0x0334, 0x01b5, 0x0334, 0x01b5,
      0x0334, 0x01b5, 0x01b4, 0x0136, 0x00b8, 0x005c,
    ],
    [ // Studio Small
      0x1f40,
      0x0033, 0x0025, 0x70f0, 0x4fa8, 0xbce0, 0x4410, 0xc0f0, 0x9c00,
      0x5280, 0x4ec0, 0x03e4, 0x031b, 0x03a4, 0x02af, 0x0372, 0x0266,
      0x031c, 0x025d, 0x025c, 0x018e, 0x022f, 0x0135, 0x01d2, 0x00b7,
      0x018f, 0x00b5, 0x00b4, 0x0080, 0x004c, 0x0026,
    ],
    [ // Studio Medium
      0x4840,
      0x00b1, 0x007f, 0x70f0, 0x4fa8, 0xbce0, 0x4510, 0xbef0, 0xb4c0,
      0x5280, 0x4ec0, 0x0904, 0x076b, 0x0824, 0x065f, 0x07a2, 0x0616,
      0x076c, 0x05ed, 0x05ec, 0x042e, 0x050f, 0x0305, 0x0462, 0x02b7,
      0x042f, 0x0265, 0x0264, 0x01b2, 0x0100, 0x0080,
    ],
    [ // Studio Large
      0x6fe0,
      0x00e3, 0x00a9, 0x6f60, 0x4fa8, 0xbce0, 0x4510, 0xbef0, 0xa680,
      0x5680, 0x52c0, 0x0dfb, 0x0b58, 0x0d09, 0x0a3c, 0x0bd9, 0x0973,
      0x0b59, 0x08da, 0x08d9, 0x05e9, 0x07ec, 0x04b0, 0x06ef, 0x03d2,
      0x05ea, 0x031d, 0x031c, 0x0238, 0x0154, 0x00aa,
    ],
    [ // Hall
      0xade0,
      0x01a5, 0x0139, 0x6000, 0x5000, 0x4c00, 0xb800, 0xbc00, 0xc000,
      0x6000, 0x5c00, 0x15ba, 0x11bb, 0x14c2, 0x10bd, 0x11bc, 0x0dc1,
      0x11c0, 0x0dc3, 0x0dc0, 0x09c1, 0x0bc4, 0x07c1, 0x0a00, 0x06cd,
      0x09c2, 0x05c1, 0x05c0, 0x041a, 0x0274, 0x013a,
    ],
    [ // Space Echo
      0xf6c0,
      0x033d, 0x0231, 0x7e00, 0x5000, 0xb400, 0xb000, 0x4c00, 0xb000,
      0x6000, 0x5400, 0x1ed6, 0x1a31, 0x1d14, 0x183b, 0x1bc2, 0x16b2,
      0x1a32, 0x15ef, 0x15ee, 0x1055, 0x1334, 0x0f2d, 0x11f6, 0x0c5d,
      0x1056, 0x0ae1, 0x0ae0, 0x07a2, 0x0464, 0x0232,
    ],
    [ // Echo (almost infinite)
      0x18040,
      0x0003, 0x0003, 0x7fff, 0x7fff, 0x0000, 0x0000, 0x0000, 0x8100,
      0x0000, 0x0000, 0x1ffd, 0x0ffd, 0x1009, 0x0009, 0x0000, 0x0000,
      0x1009, 0x0009, 0x1fff, 0x1fff, 0x1ffe, 0x1ffe, 0x1ffe, 0x1ffe,
      0x1ffe, 0x1ffe, 0x1008, 0x1004, 0x0008, 0x0004,
    ],
    [ // Delay (one shot echo): only vWALL is not that of Echo
      0x18040,
      0x0003, 0x0003, 0x7fff, 0x7fff, 0x0000, 0x0000, 0x0000, 0x0000,
      0x0000, 0x0000, 0x1ffd, 0x0ffd, 0x1009, 0x0009, 0x0000, 0x0000,
      0x1009, 0x0009, 0x1fff, 0x1fff, 0x1ffe, 0x1ffe, 0x1ffe, 0x1ffe,
      0x1ffe, 0x1ffe, 0x1008, 0x1004, 0x0008, 0x0004,
    ],
    [ // Half Echo
      0x3c00,
      0x0017, 0x0013, 0x70f0, 0x4fa8, 0xbce0, 0x4510, 0xbef0, 0x8500,
      0x5f80, 0x54c0, 0x0371, 0x02af, 0x02e5, 0x01df, 0x02b0, 0x01d7,
      0x0358, 0x026a, 0x01d6, 0x011e, 0x012d, 0x00b1, 0x011f, 0x0059,
      0x01a0, 0x00e3, 0x0058, 0x0040, 0x0028, 0x0014,
    ],
  ]

  // A half-band filter: a Kaiser-windowed sinc (beta 7.25), Q15. The hardware
  // has none, which leaves a mirror image of the wet signal under 22 kHz that
  // eats the headroom of the mix. PPSSPP filters on purpose, by default.
  // JS: always. Its hidden setting ReverbFilter, to turn it off, is left out.
  var sasreverb_coefs = new Int32Array([
    20754, -6625, 3643, -2278, 1478, -958, 605, -367, 209, -109, 50, -18,
  ])

  function sasreverb_s16(v) {
    return (v << 16) >> 16
  }

  function SasReverb() {
    var n = (SASREVERB_UPSAMPLE_HISTORY + SASREVERB_MAX_INPUT_FRAMES) * 2
    var i
    this.workspace_ = new Int16Array(SASREVERB_BUFSIZE)
    this.data_ = {}
    for (i = 0; i < SASREVERB_FIELDS.length; i++) {
      this.data_[SASREVERB_FIELDS[i]] = 0
    }
    this.preset_ = -1
    this.pos_ = 0
    this.delay_ = 0
    this.feedback_ = 0
    // Wet output at 22 kHz after the volume, interleaved stereo: the history of
    // the previous call, then this call's.
    this.wet_ = new Int32Array(n)
    // The send at 44 kHz split in its even and its odd frames.
    this.sendEven_ = new Int32Array(n)
    this.sendOdd_ = new Int32Array(n)
  }

  SasReverb.prototype.GetPreset = function () {
    return this.preset_
  }

  SasReverb.prototype.SetPreset = function (preset) {
    if (preset >= -1 && preset < sasreverb_presets.length) {
      this.preset_ = preset
    }
    if (this.preset_ !== -1) {
      this.pos_ = SASREVERB_BUFSIZE - sasreverb_presets[this.preset_][0]
      fillArray(this.workspace_, 0)
      fillArray(this.wet_, 0, 0, SASREVERB_UPSAMPLE_HISTORY * 2)
      fillArray(this.sendEven_, 0, 0, SASREVERB_UPSAMPLE_HISTORY * 2)
      fillArray(this.sendOdd_, 0, 0, SASREVERB_UPSAMPLE_HISTORY * 2)
    } else {
      this.pos_ = 0
    }
    this.ApplyParams()
  }

  SasReverb.prototype.SetParams = function (delay, feedback) {
    this.delay_ = delay
    this.feedback_ = feedback
    this.ApplyParams()
  }

  // The ME reloads the whole record and then, for Echo and Delay only, computes
  // seven of its fields from the delay and the feedback.
  SasReverb.prototype.ApplyParams = function () {
    var d = this.data_
    var row
    var d16
    var i
    if (this.preset_ === -1) {
      return
    }
    row = sasreverb_presets[this.preset_]
    d.size = row[0]
    for (i = 1; i < row.length; i++) {
      d[SASREVERB_FIELDS[i]] = sasreverb_s16(row[i])
    }
    if (
      this.preset_ !== PSP_SAS_EFFECT_TYPE_ECHO &&
      this.preset_ !== PSP_SAS_EFFECT_TYPE_DELAY
    ) {
      return
    }
    d16 = (this.delay_ + 1) * 16
    d.mLSAME = sasreverb_s16(d16 * 2 - d.dAPF1)
    d.mRSAME = sasreverb_s16(d16 - d.dAPF2)
    d.mLCOMB1 = sasreverb_s16(d.mRCOMB1 + d16)
    d.dLSAME = sasreverb_s16(d.dRSAME + d16)
    d.mLAPF1 = sasreverb_s16(d.mLAPF2 + d16)
    d.mRAPF1 = sasreverb_s16(d16 + (d.mLAPF2 >> 1))
    d.vWALL = sasreverb_s16(-(this.feedback_ << 8))
  }

  function sasreverb_moveHistory(a, count) {
    a.set(a.subarray(count * 2, (count + SASREVERB_UPSAMPLE_HISTORY) * 2))
  }

  // Writes count * 2 frames at 44 kHz from the count newest frames in wet. Even
  // frames are the samples, and odd ones are interpolated from 12 at each side.
  // The sums go past 32 bits, but are exact in a Number.
  function SasReverb_Upsample(out, wet, count) {
    var coefs = sasreverb_coefs
    var i
    var j
    var ch
    var c
    var sum
    for (i = 0; i < count; i++) {
      for (ch = 0; ch < 2; ch++) {
        c = (i + SASREVERB_UPSAMPLE_HALF_TAPS - 1) * 2 + ch
        sum = 0
        for (j = 0; j < SASREVERB_UPSAMPLE_HALF_TAPS; j++) {
          sum += coefs[j] * (wet[c - j * 2] + wet[c + (j + 1) * 2])
        }
        out[i * 4 + ch] = clamp_s16(wet[c])
        sum = Math.floor((sum + 16384) / 32768)
        out[i * 4 + 2 + ch] = sum > 32767 ? 32767 : sum < -32768 ? -32768 : sum
      }
    }
    sasreverb_moveHistory(wet, count)
  }

  // Halves the rate of outputFrames * 2 frames of the send, filtered. The
  // hardware drops a frame of each pair, so all above 11 kHz aliases.
  SasReverb.prototype.DownsampleSend = function (output, input, outputFrames) {
    var coefs = sasreverb_coefs
    var even = this.sendEven_
    var odd = this.sendOdd_
    var h = SASREVERB_UPSAMPLE_HISTORY * 2
    var i
    var j
    var ch
    var c
    var sum
    for (i = 0; i < outputFrames; i++) {
      even[h + i * 2] = input[i * 4]
      even[h + i * 2 + 1] = input[i * 4 + 1]
      odd[h + i * 2] = input[i * 4 + 2]
      odd[h + i * 2 + 1] = input[i * 4 + 3]
    }
    for (i = 0; i < outputFrames; i++) {
      for (ch = 0; ch < 2; ch++) {
        c = (i + SASREVERB_UPSAMPLE_HALF_TAPS) * 2 + ch
        sum = even[c] * 32768
        for (j = 0; j < SASREVERB_UPSAMPLE_HALF_TAPS; j++) {
          sum += coefs[j] * (odd[c - (j + 1) * 2] + odd[c + j * 2])
        }
        sum = Math.floor((sum + 32768) / 65536)
        output[i * 2 + ch] = sum > 32767 ? 32767 : sum < -32768 ? -32768 : sum
      }
    }
    sasreverb_moveHistory(even, outputFrames)
    sasreverb_moveHistory(odd, outputFrames)
  }

  // BufferWrapper: the workspace is a ring at the end of the buffer.
  function sasreverb_wrap(addr, size) {
    if (addr >= SASREVERB_BUFSIZE) {
      addr -= size
    }
    if (addr < SASREVERB_BUFSIZE - size) {
      addr += size
    }
    return addr
  }

  // input is at 22 kHz, and output is written at 44 kHz.
  SasReverb.prototype.ProcessReverb = function (output, input, inputSize, volLeft, volRight) {
    var d = this.data_
    var b = this.workspace_
    var wet = this.wet_
    var multiplier = Volume100ToMultiplier(g_Config.iReverbVolume)
    var size = d.size
    var pos = this.pos_
    var vIIR = d.vIIR
    var vWALL = d.vWALL
    var vAPF1 = d.vAPF1
    var vAPF2 = d.vAPF2
    var i
    var w
    var Lin
    var Rin
    var Lout
    var Rout
    var prev
    var from

    if (this.preset_ === -1 || multiplier <= 0) {
      fillArray(output, 0, 0, inputSize * 4)
      if (this.preset_ !== -1) {
        fillArray(wet, 0, 0, SASREVERB_UPSAMPLE_HISTORY * 2)
      }
      return
    }
    volLeft = (volLeft * multiplier) | 0
    volRight = (volRight * multiplier) | 0

    for (i = 0; i < inputSize; i++) {
      // The ME feeds the reverb at a quarter of the mix level.
      Lin = input[i * 2] >> 2
      Rin = input[i * 2 + 1] >> 2

      // Same side reflection (left to left and right to right)
      prev = b[sasreverb_wrap(pos + d.mLSAME - 1, size)]
      from = b[sasreverb_wrap(pos + d.dLSAME, size)]
      b[sasreverb_wrap(pos + d.mLSAME, size)] = clamp_s16(
        Lin + ((from * vWALL) >> 15) - ((prev * vIIR) >> 15) + prev
      )
      prev = b[sasreverb_wrap(pos + d.mRSAME - 1, size)]
      from = b[sasreverb_wrap(pos + d.dRSAME, size)]
      b[sasreverb_wrap(pos + d.mRSAME, size)] = clamp_s16(
        Rin + ((from * vWALL) >> 15) - ((prev * vIIR) >> 15) + prev
      )
      // Different side reflection (left to right and right to left)
      prev = b[sasreverb_wrap(pos + d.mLDIFF - 1, size)]
      from = b[sasreverb_wrap(pos + d.dRDIFF, size)]
      b[sasreverb_wrap(pos + d.mLDIFF, size)] = clamp_s16(
        Lin + ((from * vWALL) >> 15) - ((prev * vIIR) >> 15) + prev
      )
      prev = b[sasreverb_wrap(pos + d.mRDIFF - 1, size)]
      from = b[sasreverb_wrap(pos + d.dLDIFF, size)]
      b[sasreverb_wrap(pos + d.mRDIFF, size)] = clamp_s16(
        Rin + ((from * vWALL) >> 15) - ((prev * vIIR) >> 15) + prev
      )
      // Early echo (comb filter, with input from the buffer). Four full-scale
      // products can sum past 32 bits: a Number holds them.
      Lout = Math.floor(
        (d.vCOMB1 * b[sasreverb_wrap(pos + d.mLCOMB1, size)] +
          d.vCOMB2 * b[sasreverb_wrap(pos + d.mLCOMB2, size)] +
          d.vCOMB3 * b[sasreverb_wrap(pos + d.mLCOMB3, size)] +
          d.vCOMB4 * b[sasreverb_wrap(pos + d.mLCOMB4, size)]) /
          32768
      )
      Rout = Math.floor(
        (d.vCOMB1 * b[sasreverb_wrap(pos + d.mRCOMB1, size)] +
          d.vCOMB2 * b[sasreverb_wrap(pos + d.mRCOMB2, size)] +
          d.vCOMB3 * b[sasreverb_wrap(pos + d.mRCOMB3, size)] +
          d.vCOMB4 * b[sasreverb_wrap(pos + d.mRCOMB4, size)]) /
          32768
      )
      // Late reverb: all pass filter 1, with input from the comb. The delayed
      // sample is read again after the write, as the two can be the same one.
      w = sasreverb_wrap(pos + d.mLAPF1, size)
      from = sasreverb_wrap(pos + d.mLAPF1 - d.dAPF1, size)
      b[w] = clamp_s16(Lout - ((vAPF1 * b[from]) >> 15))
      Lout = b[from] + ((b[w] * vAPF1) >> 15)
      w = sasreverb_wrap(pos + d.mRAPF1, size)
      from = sasreverb_wrap(pos + d.mRAPF1 - d.dAPF1, size)
      b[w] = clamp_s16(Rout - ((vAPF1 * b[from]) >> 15))
      Rout = b[from] + ((b[w] * vAPF1) >> 15)
      // All pass filter 2, with input from the first
      w = sasreverb_wrap(pos + d.mLAPF2, size)
      from = sasreverb_wrap(pos + d.mLAPF2 - d.dAPF2, size)
      b[w] = clamp_s16(Lout - ((vAPF2 * b[from]) >> 15))
      Lout = b[from] + ((b[w] * vAPF2) >> 15)
      w = sasreverb_wrap(pos + d.mRAPF2, size)
      from = sasreverb_wrap(pos + d.mRAPF2 - d.dAPF2, size)
      b[w] = clamp_s16(Rout - ((vAPF2 * b[from]) >> 15))
      Rout = b[from] + ((b[w] * vAPF2) >> 15)
      // Output to the mixer, not clamped until after the interpolation
      w = (SASREVERB_UPSAMPLE_HISTORY + i) * 2
      wet[w] = Math.floor((Lout * volLeft) / 32768)
      wet[w + 1] = Math.floor((Rout * volRight) / 32768)

      pos++
      if (pos >= SASREVERB_BUFSIZE) {
        pos -= size
      }
    }
    this.pos_ = pos
    SasReverb_Upsample(output, wet, inputSize)
  }
