  // Core/HW/Atrac3Standalone.cpp, Core/HW/SimpleAudioDec.cpp and
  // Core/HLE/sceAudiocodec.cpp: the audio decoders, packet by packet, and the
  // system functions that use them directly.
  //
  // A decoder comes from CreateAudioDecoder(audioType, sampleRateHz, channels,
  // blockAlign, extraData), and has the methods of AudioDecoder:
  //
  //   Decode(inbuf, inPos, inbytes, outputChannels, outbuf, outPos)
  //
  // inbuf is a Uint8Array (HEAPU8 for example) and outbuf an Int16Array (HEAP16)
  // or null; the positions are indexes. It returns false if the frame is bad,
  // and leaves in the decoder what the C++ returns by pointer: inbytesConsumed,
  // and outSamples (per channel). Then GetAudioType(), IsOK(), LastError(),
  // SetChannels(n) and FlushBuffers().

  // audioType (sceAudiocodec.h)
  var PSP_CODEC_AT3PLUS = 0x1000
  var PSP_CODEC_AT3 = 0x1001
  var PSP_CODEC_MP3 = 0x1002
  var PSP_CODEC_AAC = 0x1003

  function clamp16(f) {
    if (f >= 1) {
      return 32767
    }
    if (f <= -1) {
      return -32767
    }
    return (f * 32767) | 0
  }

  // Atrac3Standalone.cpp. ATRAC3 and ATRAC3+. jointStereo is all that counts in
  // the extra data of an ATRAC3 stream.
  function Atrac3Audio(audioType, channels, blockAlign, jointStereo) {
    this.audioType_ = audioType
    this.channels_ = channels < 1 ? 1 : channels > 2 ? 2 : channels
    this.blockAlign_ = blockAlign
    this.at3Ctx_ = null
    this.at3pCtx_ = null
    this.codecOpen_ = false
    this.codecFailed_ = false
    this.lastError_ = 0
    this.inbytesConsumed = 0
    this.outSamples = 0
    if (audioType === PSP_CODEC_AT3) {
      this.at3Ctx_ = atrac3_alloc(this.channels_, blockAlign, jointStereo)
      if (this.at3Ctx_) {
        this.codecOpen_ = true
      } else {
        ERROR_LOG(
          "ME",
          "Failed to open atrac3 context! (channels=%d blockAlign=%d)",
          channels,
          blockAlign
        )
        this.codecFailed_ = true
      }
    }
    this.buffers_ = [new Float32Array(4096), new Float32Array(4096)]
  }

  Atrac3Audio.prototype.IsOK = function () {
    return this.codecOpen_
  }

  // The decoder's own code for why the last Decode failed, or 0.
  Atrac3Audio.prototype.LastError = function () {
    return this.lastError_
  }

  Atrac3Audio.prototype.FlushBuffers = function () {
    if (this.at3Ctx_) {
      atrac3_flush_buffers(this.at3Ctx_)
    }
    if (this.at3pCtx_) {
      atrac3p_flush_buffers(this.at3pCtx_)
    }
  }

  Atrac3Audio.prototype.Decode = function (
    inbuf,
    inPos,
    inbytes,
    outputChannels,
    outbuf,
    outPos
  ) {
    var result
    var nb_samples
    var left
    var right
    var i
    this.outSamples = 0
    this.inbytesConsumed = 0
    if (!this.codecOpen_) {
      // The opening waits for the first frame, so that the SetChannels of the
      // media engine is in time. Not with ATRAC3, just ATRAC3+.
      if (this.codecFailed_) {
        return false
      }
      if (this.audioType_ === PSP_CODEC_AT3PLUS) {
        this.at3pCtx_ = atrac3p_alloc(this.channels_, this.blockAlign_)
        if (this.at3pCtx_) {
          this.codecOpen_ = true
        } else {
          ERROR_LOG(
            "ME",
            "Failed to open atrac3+ context! (channels=%d blockAlign=%d)",
            this.channels_,
            this.blockAlign_
          )
          this.codecFailed_ = true
        }
      }
      if (!this.codecOpen_) {
        return false
      }
    }
    if (this.audioType_ === PSP_CODEC_AT3PLUS) {
      result = atrac3p_decode_frame(
        this.at3pCtx_,
        this.buffers_,
        inbuf,
        inPos,
        inbytes
      )
      nb_samples = this.at3pCtx_.nb_samples
    } else {
      result = atrac3_decode_frame(
        this.at3Ctx_,
        this.buffers_,
        inbuf,
        inPos,
        inbytes
      )
      nb_samples = this.at3Ctx_.nb_samples
    }
    this.lastError_ = result < 0 ? result : 0
    this.outSamples = nb_samples
    if (result < 0) {
      // To go on after a single bad packet, it counts as a whole one. Otherwise
      // the same packet might be decoded over and over.
      this.inbytesConsumed = inbytes
      return false
    }
    this.inbytesConsumed = result
    if (nb_samples > 0 && outbuf) {
      left = this.buffers_[0]
      if (outputChannels === 2) {
        right = this.channels_ === 2 ? this.buffers_[1] : left
        for (i = 0; i < nb_samples; i++) {
          outbuf[outPos + i * 2] = clamp16(left[i])
          outbuf[outPos + i * 2 + 1] = clamp16(right[i])
        }
      } else {
        // Mono output, just the left channel.
        for (i = 0; i < nb_samples; i++) {
          outbuf[outPos + i] = clamp16(left[i])
        }
      }
    }
    return true
  }

  // This comes with every packet: it only counts before the codec is open.
  Atrac3Audio.prototype.SetChannels = function () {
    if (this.audioType_ === PSP_CODEC_AT3PLUS && !this.at3pCtx_) {
      this.channels_ = 1
    }
  }

  Atrac3Audio.prototype.GetAudioType = function () {
    return this.audioType_
  }

  function CreateAtrac3Audio(channels, blockAlign, jointStereo) {
    return new Atrac3Audio(PSP_CODEC_AT3, channels, blockAlign, jointStereo)
  }

  function CreateAtrac3PlusAudio(channels, blockAlign) {
    return new Atrac3Audio(PSP_CODEC_AT3PLUS, channels, blockAlign, false)
  }

  // SimpleAudioDec.cpp. AAC is what PPSSPP does in a build without FFmpeg: every
  // frame is right, and has no samples.
  function NullAudioDecoder(audioType) {
    this.audioType = audioType
    this.inbytesConsumed = 0
    this.outSamples = 0
  }

  NullAudioDecoder.prototype.IsOK = function () {
    return false
  }

  NullAudioDecoder.prototype.LastError = function () {
    return 0
  }

  NullAudioDecoder.prototype.FlushBuffers = function () {}

  NullAudioDecoder.prototype.SetChannels = function () {}

  NullAudioDecoder.prototype.GetAudioType = function () {
    return this.audioType
  }

  NullAudioDecoder.prototype.Decode = function () {
    this.inbytesConsumed = 0
    this.outSamples = 0
    return true
  }

  // JS: jointStereo, a boolean, stands for the extra data of ATRAC3.
  function CreateAudioDecoder(
    audioType,
    sampleRateHz,
    channels,
    blockAlign,
    jointStereo
  ) {
    channels = channels === undefined ? 2 : channels
    switch (audioType) {
      case PSP_CODEC_AT3:
        return CreateAtrac3Audio(channels, blockAlign || 0, !!jointStereo)
      case PSP_CODEC_AT3PLUS:
        return CreateAtrac3PlusAudio(channels, blockAlign || 0)
      case PSP_CODEC_MP3:
        return new Mp3Audio()
      default:
        return new NullAudioDecoder(audioType)
    }
  }

  function GetCodecName(codec) {
    if (codec >= PSP_CODEC_AT3PLUS && codec <= PSP_CODEC_AAC) {
      return ["AT3+", "AT3", "MP3", "AAC"][codec - PSP_CODEC_AT3PLUS]
    }
    return "(unk)"
  }

  function IsValidCodec(codec) {
    return codec >= PSP_CODEC_AT3PLUS && codec <= PSP_CODEC_AAC
  }

  // The sceAu part of SimpleAudioDec.cpp: a stream of MP3 (sceMp3) or AAC
  // (sceAac) that the game feeds through a buffer.
  function AuCtx() {
    this.startPos = 0
    this.endPos = 0
    this.AuBuf = 0
    this.AuBufSize = 0
    this.PCMBuf = 0
    this.PCMBufSize = 0
    this.freq = -1
    this.BitRate = 0
    this.SamplingRate = -1
    this.Channels = 0
    this.Version = -1
    this.SumDecodedSamples = 0
    this.LoopNum = -1
    this.MaxOutputSample = 0
    this.FrameNum = 0
    this.decoder = null
    // The data still to decode: from sourceStart to sourceEnd of sourcebuff.
    this.sourcebuff = new Uint8Array(0x4000)
    this.sourceStart = 0
    this.sourceEnd = 0
    this.AuBufAvailable = 0
    this.readPos = 0
    this.nextOutputHalf = 0
  }

  AuCtx.prototype.SetReadPos = function (pos) {
    this.readPos = pos | 0
  }

  AuCtx.prototype.ReadPos = function () {
    return this.readPos
  }

  AuCtx.prototype.EatSourceBuff = function (amount) {
    if (amount > this.sourceEnd - this.sourceStart) {
      amount = this.sourceEnd - this.sourceStart
    }
    if (amount > 0) {
      this.sourceStart += amount
    }
    this.AuBufAvailable -= amount
  }

  AuCtx.prototype.AddSourceBuff = function (addr, size) {
    var used = this.sourceEnd - this.sourceStart
    var old = this.sourcebuff
    if (this.sourceEnd + size > old.length) {
      if (used + size > old.length) {
        this.sourcebuff = new Uint8Array((used + size) * 2)
      }
      this.sourcebuff.set(old.subarray(this.sourceStart, this.sourceEnd))
      this.sourceStart = 0
      this.sourceEnd = used
    }
    this.sourcebuff.set(Memory_GetBytes(addr, size), this.sourceEnd)
    this.sourceEnd += size
  }

  AuCtx.prototype.FindNextMp3Sync = function () {
    var buf = this.sourcebuff
    var i
    for (i = this.sourceStart; i < this.sourceEnd - 2; ++i) {
      if (buf[i] === 0xff && (buf[i + 1] & 0xc0) === 0xc0) {
        return i - this.sourceStart
      }
    }
    return 0
  }

  // Returns the size of the PCM, in bytes.
  AuCtx.prototype.AuDecode = function (pcmAddr) {
    var half = this.PCMBufSize >>> 1
    var outptr = (this.PCMBuf + this.nextOutputHalf * half) >>> 0
    var valid = Memory_IsValidRange(outptr, half)
    var outpcmbufsize = 0
    var nextSync = 0
    var srcPos
    var end
    if (pcmAddr) {
      Memory_Write_U32(outptr, pcmAddr)
    }
    // The stream is over once the decoder has consumed up to endPos, whatever
    // is still in the buffer: a game can hand us more than the file had, and
    // the hardware doesn't decode that tail. A stream with loops left was
    // rewound below, so this only stops for good.
    end = this.readPos - this.AuBufAvailable >= this.endPos

    // Decode a single frame of sourcebuff into PCMBuf.
    if (!end && this.sourceEnd > this.sourceStart) {
      if (this.decoder.GetAudioType() === PSP_CODEC_MP3) {
        nextSync = this.FindNextMp3Sync()
      }
      this.decoder.Decode(
        this.sourcebuff,
        this.sourceStart + nextSync,
        this.sourceEnd - this.sourceStart - nextSync,
        2,
        valid ? HEAP16 : null,
        Memory_Offset(outptr) >> 1
      )
      outpcmbufsize = this.decoder.outSamples * 4
      if (outpcmbufsize === 0) {
        // Nothing was output, hopefully we're at the end of the stream.
        this.AuBufAvailable = 0
        this.sourceStart = 0
        this.sourceEnd = 0
      } else {
        this.SumDecodedSamples += this.decoder.outSamples
        // Remove the consumed source.
        srcPos = this.decoder.inbytesConsumed + nextSync
        if (srcPos > 0) {
          this.sourceStart = Math.min(this.sourceStart + srcPos, this.sourceEnd)
        }
        this.AuBufAvailable -= srcPos
      }
    }

    // Again, now that the decode has consumed more: the hardware rewinds in the
    // same call that decodes the last frame.
    end = this.readPos - this.AuBufAvailable >= this.endPos
    if (end && this.LoopNum !== 0) {
      this.SumDecodedSamples = 0
      this.readPos = this.startPos | 0
      if (this.LoopNum > 0) {
        this.LoopNum--
      }
    }

    if (outpcmbufsize === 0 && !end) {
      // Nothing decoded: this half of the buffer is silence.
      outpcmbufsize = half
      if (valid) {
        Memory_Memset(outptr, 0, half)
      }
    } else if (outpcmbufsize < half && valid) {
      Memory_Memset(outptr + outpcmbufsize, 0, half - outpcmbufsize)
    }

    this.nextOutputHalf ^= 1
    return outpcmbufsize
  }

  // 1 to read more data of the stream.
  AuCtx.prototype.AuCheckStreamDataNeeded = function () {
    return this.AuStreamBytesNeeded() > 0 ? 1 : 0
  }

  AuCtx.prototype.AuStreamBytesNeeded = function () {
    var type = this.decoder.GetAudioType()
    var half
    var written
    var consumed
    if (type === PSP_CODEC_MP3 || type === PSP_CODEC_AAC) {
      // endPos and readPos only count when all has been read.
      if (this.readPos >= this.endPos) {
        return 0
      }
      // The area after the workarea is double buffered: the game may write up to
      // the end of the half that follows the one the decoder is reading, so a
      // half only opens up once the decoder is past its end. Beats sleeps 50 ms
      // each time that sceMp3CheckStreamDataNeeded says it's behind, so handing
      // back the bytes of each frame made it stutter.
      half = this.AuStreamHalfSize()
      if (half <= 0) {
        return 0
      }
      written = this.readPos - this.startPos
      consumed = written - this.AuBufAvailable
      // Not limited to the size of the buffer: the hardware reports 6721 bytes
      // for an 8192 byte buffer after notifying a size of -1.
      return Math.max(0, (Math.floor(consumed / half) + 2) * half - written)
    }
    return Math.min(
      this.AuBufSize - this.AuBufAvailable,
      this.endPos - this.readPos
    )
  }

  AuCtx.prototype.AuStreamWorkareaSize = function () {
    // 31 bytes more than the largest layer 3 frame.
    if (this.decoder.GetAudioType() === PSP_CODEC_MP3) {
      return 0x05c0
    }
    // libaac.prx, sceAacInit: the halves start 0x640 into the buffer.
    if (this.decoder.GetAudioType() === PSP_CODEC_AAC) {
      return 0x0640
    }
    return 0
  }

  // The size of each half of the stream buffer, after the workarea.
  AuCtx.prototype.AuStreamHalfSize = function () {
    return (((this.AuBufSize | 0) - this.AuStreamWorkareaSize()) / 2) | 0
  }

  // Where the next bytes go, past the workarea. It walks the two halves in turn:
  // it doesn't follow the decoder.
  AuCtx.prototype.AuStreamWriteOffset = function () {
    var size = this.AuStreamHalfSize() * 2
    var pos
    if (size <= 0) {
      return 0
    }
    pos = (this.readPos - this.startPos) % size
    return pos < 0 ? pos + size : pos
  }

  AuCtx.prototype.AuNotifyAddStreamData = function (size) {
    var offset = this.AuStreamWorkareaSize()
    // Where AuGetInfoToAddStreamData sent the game: before readPos moves on.
    var writeOffset = this.AuStreamWriteOffset()
    size = size | 0
    // libaac.prx only takes the bytes up to endPos. Keeping the rest put garbage
    // before the looped stream in Fortix.
    if (
      this.decoder.GetAudioType() === PSP_CODEC_AAC &&
      size > 0 &&
      this.readPos + size > this.endPos
    ) {
      size = Math.max(0, this.endPos - this.readPos)
    }
    this.readPos = (this.readPos + size) | 0
    this.AuBufAvailable = (this.AuBufAvailable + size) | 0
    if (
      size > 0 &&
      offset + writeOffset + size <= this.AuBufSize &&
      Memory_IsValidRange(this.AuBuf + offset + writeOffset, size)
    ) {
      this.AddSourceBuff(this.AuBuf + offset + writeOffset, size)
    }
    return 0
  }

  AuCtx.prototype.AuGetInfoToAddStreamData = function (
    bufPtr,
    sizePtr,
    srcPosPtr
  ) {
    var readsize = this.AuStreamBytesNeeded()
    var offset = this.AuStreamWorkareaSize()
    // Never past the end of the buffer. Not for MP3, where the hardware does
    // give more than fits after a negative notify.
    if (
      this.decoder.GetAudioType() === PSP_CODEC_AAC &&
      this.AuStreamHalfSize() > 0
    ) {
      readsize = Math.min(
        readsize,
        this.AuStreamHalfSize() * 2 - this.AuStreamWriteOffset()
      )
    }
    if (Memory_IsValidAddress(bufPtr)) {
      Memory_Write_U32(
        readsize !== 0 ? this.AuBuf + offset + this.AuStreamWriteOffset() : 0,
        bufPtr
      )
    }
    if (Memory_IsValidAddress(sizePtr)) {
      Memory_Write_U32(readsize, sizePtr)
    }
    if (Memory_IsValidAddress(srcPosPtr)) {
      Memory_Write_U32(readsize !== 0 ? this.readPos : 0, srcPosPtr)
    }
    return 0
  }

  AuCtx.prototype.AuResetPlayPositionByFrame = function (frame) {
    // The padding and the size of the slots don't count, on the PSP either.
    var bytesPerSecond = ((this.MaxOutputSample >>> 3) * this.BitRate * 1000) >>> 0
    this.readPos =
      (this.startPos +
        Math.floor((imul(frame, bytesPerSecond) >>> 0) / this.SamplingRate)) |
      0
    // Not sure why, but it seems to always seek 1 before.
    if (frame !== 0) {
      this.readPos -= 1
    }
    this.SumDecodedSamples = frame * this.MaxOutputSample
    this.AuBufAvailable = 0
    this.sourceStart = 0
    this.sourceEnd = 0
    return 0
  }

  AuCtx.prototype.AuResetPlayPosition = function () {
    this.readPos = this.startPos | 0
    this.SumDecodedSamples = 0
    this.AuBufAvailable = 0
    this.sourceStart = 0
    this.sourceEnd = 0
    return 0
  }

  // sceAudiocodec.cpp. SceAudiocodecCodec, 128 bytes that the game allocates and
  // the Media Engine works on: these are its offsets. From 0x28 to 0x67 they
  // depend on the codec.
  var AUDIOCODEC_magic = 0x00
  var AUDIOCODEC_err = 0x08
  var AUDIOCODEC_edramAddr = 0x0c // in ME memory. ReleaseEDRAM clears it.
  var AUDIOCODEC_neededMem = 0x10 // from CheckNeedMem
  var AUDIOCODEC_inited = 0x14 // Init of ATRAC3+ fails unless this is 1
  var AUDIOCODEC_inBuf = 0x18 // the frame to decode
  var AUDIOCODEC_srcBytesRead = 0x1c // written by the decoder
  var AUDIOCODEC_outBuf = 0x20
  var AUDIOCODEC_dstBytesWritten = 0x24 // written by the decoder
  var AUDIOCODEC_allocMem = 0x68
  // ATRAC3+. The two format bytes are a big endian word: bits 13-15 are the
  // sample rate (0 = 32000, 1 = 44100, 2 = 48000), 10-12 the channels and 0-9 the
  // size of a frame / 8 - 1.
  var AUDIOCODEC_AT3P_formatByte1 = 0x28
  var AUDIOCODEC_AT3P_formatByte2 = 0x29
  // The frames start with a header of 8 bytes (0F D0 and the format) when set.
  var AUDIOCODEC_AT3P_at3Related = 0x30
  var AUDIOCODEC_AT3P_sampleRate = 0x34
  var AUDIOCODEC_AT3P_channels = 0x3c
  var AUDIOCODEC_AT3P_frameBytes = 0x40
  var AUDIOCODEC_AT3P_bitrateKbps = 0x44
  var AUDIOCODEC_AT3P_outputChannels = 0x48 // read at every decode
  // ATRAC3. The caller writes the parameter, an index of meAtrac3Layouts.
  var AUDIOCODEC_AT3_param = 0x28
  var AUDIOCODEC_AT3_sampleRate = 0x2c
  var AUDIOCODEC_AT3_channelBytes = 0x30
  var AUDIOCODEC_AT3_outputChannels = 0x34 // of the mono layouts
  // MP3: the fields of the header of the frame, from 0x38 to 0x64.
  var AUDIOCODEC_MP3_maxFrameBytes = 0x28 // libmp3.prx writes 0x5A1
  var AUDIOCODEC_MP3_unk2c = 0x2c
  var AUDIOCODEC_MP3_channels = 0x30
  var AUDIOCODEC_MP3_granules = 0x34
  var AUDIOCODEC_MP3_version = 0x38 // 0 = MPEG2, 1 = MPEG1, 2 = MPEG2.5, or 9999
  var AUDIOCODEC_MP3_layer = 0x3c
  var AUDIOCODEC_MP3_crc = 0x40
  var AUDIOCODEC_MP3_bitrateIndex = 0x44
  var AUDIOCODEC_MP3_sampleRateIndex = 0x48
  var AUDIOCODEC_MP3_padding = 0x4c
  var AUDIOCODEC_MP3_privateBit = 0x50
  var AUDIOCODEC_MP3_channelConfig = 0x54 // 3 is mono
  var AUDIOCODEC_MP3_modeExtension = 0x58
  var AUDIOCODEC_MP3_copyright = 0x5c
  var AUDIOCODEC_MP3_original = 0x60
  var AUDIOCODEC_MP3_emphasis = 0x64
  // AAC
  var AUDIOCODEC_AAC_sampleRate = 0x28
  var AUDIOCODEC_AAC_flag2c = 0x2c
  var AUDIOCODEC_AAC_flag2d = 0x2d

  // By address of the context: { decoder, frameBytes, primingFrames }.
  // frameBytes is the size of the ATRAC3+ frames the decoder was made for:
  // sceMpeg doesn't put it in the context, so it's only known with the first
  // frame. primingFrames, how many more good frames will give no output: one for
  // ATRAC3+, two for AAC.
  var g_audioDecoderContexts = {}
  // What sceMeBootStart booted the ME for. Games get mode 2, the VSH mode 3.
  var g_meBootMode = 2

  // What the two format bytes say, for the function below and the decode.
  var audiocodec_inputBytes = 0
  var audiocodec_channels = 0
  var audiocodec_headerBytes = 0
  var audiocodec_jointStereo = false

  function At3PlusFormat(formatByte1, formatByte2) {
    audiocodec_channels = (formatByte1 >> 2) & 7
    audiocodec_inputBytes = (((formatByte1 & 3) << 8) | formatByte2) * 8 + 8
  }

  // ME command 0x63, which CheckNeedMem and Init send. Writes what it finds to
  // the context (the channels always, the rest only for a known rate), and
  // returns the sample rate, 0 if it is unknown.
  function At3PlusParseFormat(ctx) {
    var rate =
      [32000, 44100, 48000][
        Memory_Read_U8(ctx + AUDIOCODEC_AT3P_formatByte1) >> 5
      ] || 0
    At3PlusFormat(
      Memory_Read_U8(ctx + AUDIOCODEC_AT3P_formatByte1),
      Memory_Read_U8(ctx + AUDIOCODEC_AT3P_formatByte2)
    )
    Memory_Write_U32(audiocodec_channels, ctx + AUDIOCODEC_AT3P_channels)
    if (rate) {
      Memory_Write_U32(rate, ctx + AUDIOCODEC_AT3P_sampleRate)
      Memory_Write_U32(audiocodec_inputBytes, ctx + AUDIOCODEC_AT3P_frameBytes)
    }
    return rate
  }

  // For a decode it also handles the header of the frame, and returns the error
  // code of the ME for a frame that doesn't match the context, or 0.
  function CalculateInputBytesAndChannelsAt3Plus(ctx, decoding) {
    var frame
    var channels
    At3PlusFormat(
      Memory_Read_U8(ctx + AUDIOCODEC_AT3P_formatByte1),
      Memory_Read_U8(ctx + AUDIOCODEC_AT3P_formatByte2)
    )
    audiocodec_headerBytes = 0
    if (!decoding || Memory_Read_U32(ctx + AUDIOCODEC_AT3P_at3Related) === 0) {
      return 0
    }
    frame = Memory_Read_U32(ctx + AUDIOCODEC_inBuf)
    if (
      !Memory_IsValidRange(frame, 8) ||
      Memory_Read_U8(frame) !== 0x0f ||
      Memory_Read_U8(frame + 1) !== 0xd0
    ) {
      return 0x211
    }
    channels = audiocodec_channels
    At3PlusFormat(Memory_Read_U8(frame + 2), Memory_Read_U8(frame + 3))
    if (audiocodec_channels !== channels) {
      return 0x213
    }
    audiocodec_headerBytes = 8
    return 0
  }

  // libmp3.prx reads the channel configuration this way.
  function Mp3ChannelsFromContext(ctx) {
    return Memory_Read_U32(ctx + AUDIOCODEC_MP3_channelConfig) === 3 ? 1 : 2
  }

  // What the ME reads off the header of an MP3 frame into the context, in
  // GetInfo and in every decode. Returns false if there's no header at inBuf.
  function Mp3ReadHeader(ctx, decoding) {
    var addr = Memory_Read_U32(ctx + AUDIOCODEC_inBuf)
    var h
    var version
    if (!Memory_IsValidRange(addr, 4)) {
      return false
    }
    h = Memory_GetBytes(addr, 4)
    // The header has 0 = MPEG2.5, 2 = MPEG2 and 3 = MPEG1.
    version = [2, -1, 0, 1][(h[1] >> 3) & 3]
    if (
      h[0] !== 0xff ||
      (h[1] & 0xe0) !== 0xe0 ||
      version < 0 ||
      ((h[1] >> 1) & 3) === 0
    ) {
      return false
    }
    Memory_Write_U32(version, ctx + AUDIOCODEC_MP3_version)
    Memory_Write_U32(4 - ((h[1] >> 1) & 3), ctx + AUDIOCODEC_MP3_layer)
    Memory_Write_U32((h[1] & 1) ^ 1, ctx + AUDIOCODEC_MP3_crc)
    Memory_Write_U32(h[2] >> 4, ctx + AUDIOCODEC_MP3_bitrateIndex)
    Memory_Write_U32((h[2] >> 2) & 3, ctx + AUDIOCODEC_MP3_sampleRateIndex)
    Memory_Write_U32((h[2] >> 1) & 1, ctx + AUDIOCODEC_MP3_padding)
    Memory_Write_U32(h[2] & 1, ctx + AUDIOCODEC_MP3_privateBit)
    Memory_Write_U32(h[3] >> 6, ctx + AUDIOCODEC_MP3_channelConfig)
    Memory_Write_U32((h[3] >> 4) & 3, ctx + AUDIOCODEC_MP3_modeExtension)
    Memory_Write_U32((h[3] >> 3) & 1, ctx + AUDIOCODEC_MP3_copyright)
    Memory_Write_U32((h[3] >> 2) & 1, ctx + AUDIOCODEC_MP3_original)
    Memory_Write_U32(h[3] & 3, ctx + AUDIOCODEC_MP3_emphasis)
    if (decoding) {
      Memory_Write_U32(0, ctx + AUDIOCODEC_MP3_unk2c)
      Memory_Write_U32(Mp3ChannelsFromContext(ctx), ctx + AUDIOCODEC_MP3_channels)
      Memory_Write_U32(version === 1 ? 2 : 1, ctx + AUDIOCODEC_MP3_granules)
    }
    return true
  }

  function removeDecoder(ctxPtr) {
    if (g_audioDecoderContexts[ctxPtr]) {
      delete g_audioDecoderContexts[ctxPtr]
      return true
    }
    return false
  }

  function __AudioCodecInit() {
    g_audioDecoderContexts = {}
    g_meBootMode = 2
  }

  function __AudioCodecShutdown() {
    g_audioDecoderContexts = {}
  }

  // What reaches the ME blocks the caller while it answers. The times are those
  // measured at 222 MHz (pspautotests audio/audiocodec/timing).
  function MECall(result, us) {
    return hleDelayResult(
      result,
      "audiocodec",
      MEScheduleJob(PowerScaleFromDefaultClock(us))
    )
  }

  function AudioCodecInitUs(codec, monoAt3Plus) {
    switch (codec) {
      case PSP_CODEC_AT3PLUS:
        return monoAt3Plus ? 524 : 646
      case PSP_CODEC_AT3:
        return 210
      case PSP_CODEC_MP3:
        return 517
      default:
        return 230
    }
  }

  function audiocodec_InitUs(codec, ctx) {
    return AudioCodecInitUs(
      codec,
      codec === PSP_CODEC_AT3PLUS &&
        ((Memory_Read_U8(ctx + AUDIOCODEC_AT3P_formatByte1) >> 2) & 7) === 1
    )
  }

  // libmp4.prx puts the sample rate here. 0 if not valid.
  function AacSampleRateFromContext(ctx) {
    // me_wrapper.prx's list, which leaves out 12000 and 7350.
    var rates = [
      96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 11025, 8000,
    ]
    var rate = Memory_Read_U32(ctx + AUDIOCODEC_AAC_sampleRate)
    return rates.indexOf(rate) >= 0 ? rate : 0
  }

  // Makes the decoder of a context from what the context holds.
  function CreateDecoderForContext(ctx, audioType) {
    var sampleRate = 44100
    audiocodec_inputBytes = 0
    audiocodec_channels = 2
    audiocodec_jointStereo = false
    if (audioType === PSP_CODEC_AT3PLUS) {
      CalculateInputBytesAndChannelsAt3Plus(ctx, false)
    } else if (audioType === PSP_CODEC_AT3) {
      Atrac3LayoutFromContext(ctx)
    } else if (audioType === PSP_CODEC_AAC) {
      sampleRate = AacSampleRateFromContext(ctx) || sampleRate
    }
    INFO_LOG(
      "ME",
      "sceAudioDecoder: Creating codec with %04x frame size and %d channels, codec %04x",
      audiocodec_inputBytes,
      audiocodec_channels,
      audioType
    )
    g_audioDecoderContexts[ctx] = {
      decoder: CreateAudioDecoder(
        audioType,
        sampleRate,
        audiocodec_channels,
        audiocodec_inputBytes,
        audiocodec_jointStereo
      ),
      frameBytes: audiocodec_inputBytes,
      primingFrames: 0,
    }
  }

  // The checks of Init that fail after asking the ME.
  function audiocodec_InitError(ctx, codec, err, result) {
    ERROR_LOG("ME", "sceAudiocodecInit(%08x, %x) failed: %x", ctx, codec, err)
    if (err) {
      Memory_Write_U32(err, ctx + AUDIOCODEC_err)
    }
    return MECall(result, audiocodec_InitUs(codec, ctx))
  }

  // InitMono only takes mono streams, and only differs in the output channels
  // that it writes to the context. It isn't available for MP3 or AAC.
  function __AudioCodecInitCommon(ctx, codec, mono) {
    var primingFrames = 0
    var sampleRate
    var frameBytes
    var channels
    if (!IsValidCodec(codec)) {
      return SCE_KERNEL_ERROR_OUT_OF_RANGE
    }

    // A context that still has a decoder is normal: mpeg.prx sizes the
    // allocation through a scratch context, and only releases that one.
    removeDecoder(ctx)

    Memory_Write_U32(0x5100601, ctx + AUDIOCODEC_magic)
    Memory_Write_U32(0, ctx + AUDIOCODEC_err)

    if (mono && codec !== PSP_CODEC_AT3 && codec !== PSP_CODEC_AT3PLUS) {
      // Hardware still marks an MP3 version unknown before the ME refuses.
      if (codec === PSP_CODEC_MP3) {
        Memory_Write_U32(9999, ctx + AUDIOCODEC_MP3_version)
      }
      return SCE_AVCODEC_ERROR_UNSUPPORTED
    }

    switch (codec) {
      case PSP_CODEC_MP3:
        Memory_Write_U32(9999, ctx + AUDIOCODEC_MP3_version)
        break
      case PSP_CODEC_AAC:
        if (!AacSampleRateFromContext(ctx)) {
          // Refused before it gets to the ME.
          return SCE_AVCODEC_ERROR_UNSUPPORTED
        }
        // Either flag makes Init send another ME command, and both fail with the
        // ME booted for games.
        if (
          (Memory_Read_U8(ctx + AUDIOCODEC_AAC_flag2c) ||
            Memory_Read_U8(ctx + AUDIOCODEC_AAC_flag2d)) &&
          g_meBootMode !== 3
        ) {
          return audiocodec_InitError(
            ctx,
            codec,
            0,
            SCE_AVCODEC_ERROR_UNSUPPORTED
          )
        }
        primingFrames = 2
        break
      case PSP_CODEC_AT3PLUS:
        // As me_wrapper.prx does it, in this order.
        sampleRate = At3PlusParseFormat(ctx)
        channels = audiocodec_channels
        frameBytes = audiocodec_inputBytes
        if (!sampleRate) {
          return audiocodec_InitError(
            ctx,
            codec,
            0,
            SCE_AVCODEC_ERROR_INVALID_DATA
          )
        }
        if (channels === 0) {
          return audiocodec_InitError(
            ctx,
            codec,
            0x202,
            SCE_AVCODEC_ERROR_INVALID_DATA
          )
        }
        if (mono && channels !== 1) {
          // After the ME has parsed the format.
          return MECall(SCE_AVCODEC_ERROR_UNSUPPORTED, 56)
        }
        Memory_Write_U32(
          mono ? 1 : [0, 2, 2, 3, 4, 6, 7, 8][channels],
          ctx + AUDIOCODEC_AT3P_outputChannels
        )
        // ME command 0x67 sets up the decoder, and checks these.
        if (sampleRate !== 44100 && sampleRate !== 48000) {
          return audiocodec_InitError(
            ctx,
            codec,
            0x201,
            SCE_AVCODEC_ERROR_INVALID_DATA
          )
        }
        if (frameBytes > 0x1000) {
          return audiocodec_InitError(
            ctx,
            codec,
            0x203,
            SCE_AVCODEC_ERROR_INVALID_DATA
          )
        }
        Memory_Write_U32(
          Math.floor(Math.floor((frameBytes * 8 * sampleRate) / 2048) / 1000),
          ctx + AUDIOCODEC_AT3P_bitrateKbps
        )
        // ME command 0x68.
        if (Memory_Read_U32(ctx + AUDIOCODEC_inited) !== 1) {
          return audiocodec_InitError(
            ctx,
            codec,
            0x8001,
            SCE_AVCODEC_ERROR_INVALID_DATA
          )
        }
        primingFrames = 1
        break
      case PSP_CODEC_AT3:
        if (!Atrac3LayoutFromContext(ctx)) {
          return audiocodec_InitError(
            ctx,
            codec,
            0x186,
            SCE_AVCODEC_ERROR_INVALID_DATA
          )
        }
        channels = audiocodec_channels
        // InitMono only takes the mono layouts (0x0E, 0x0F).
        if (mono && channels !== 1) {
          return SCE_AVCODEC_ERROR_UNSUPPORTED
        }
        Memory_Write_U32(44100, ctx + AUDIOCODEC_AT3_sampleRate)
        Memory_Write_U32(
          audiocodec_inputBytes / channels,
          ctx + AUDIOCODEC_AT3_channelBytes
        )
        if (channels === 1) {
          Memory_Write_U32(mono ? 1 : 2, ctx + AUDIOCODEC_AT3_outputChannels)
        }
        break
    }

    CreateDecoderForContext(ctx, codec)
    g_audioDecoderContexts[ctx].primingFrames = primingFrames
    return MECall(0, audiocodec_InitUs(codec, ctx))
  }

  // How long the ME takes over one frame, in microseconds at 222 MHz. Fitted to
  // sceAudiocodecDecode timed on a PSP.
  function EstimateDecodeUs(codec, channels, frameBytes, ctx) {
    switch (codec) {
      case PSP_CODEC_AT3PLUS:
        return channels === 1
          ? 1500 + Math.floor((frameBytes * 84) / 100)
          : 1815 + Math.floor((frameBytes * 158) / 100)
      case PSP_CODEC_AT3:
        return channels === 1 ? 685 : 970 + Math.floor((frameBytes * 44) / 100)
      case PSP_CODEC_MP3:
        return Memory_Read_U32(ctx + AUDIOCODEC_MP3_version) === 1
          ? 2492 + Math.floor(frameBytes / 5)
          : 1358 + Math.floor(frameBytes / 2)
      case PSP_CODEC_AAC:
        return 1400 + Math.floor((Math.min(frameBytes, 400) * 16) / 10)
      default:
        return 0
    }
  }

  function AudioCodecDecodeUs(codec, channels, frameBytes) {
    return EstimateDecodeUs(codec, channels, frameBytes, 0)
  }

  function sceAudiocodecInit(ctxPtr, codec) {
    return __AudioCodecInitCommon(ctxPtr, codec, false)
  }

  function sceAudiocodecInitMono(ctxPtr, codec) {
    return __AudioCodecInitCommon(ctxPtr, codec, true)
  }

  function audiocodec_DecodeError(ctx, err) {
    Memory_Write_U32(err, ctx + AUDIOCODEC_err)
    Memory_Write_U32(0, ctx + AUDIOCODEC_srcBytesRead)
    Memory_Write_U32(0, ctx + AUDIOCODEC_dstBytesWritten)
  }

  function sceAudiocodecDecode(ctx, codec) {
    var bytesPerFrame = 0
    var channels = 2
    var headerBytes = 0
    var outputChannels = 2
    var entry
    var decoder
    var inAddr
    var outBuf
    var maxFrameSamples
    var err
    var result
    var outSamples
    if (!ctx) {
      return -1
    }
    if (!IsValidCodec(codec)) {
      return 0
    }

    switch (codec) {
      case PSP_CODEC_AT3PLUS:
        err = CalculateInputBytesAndChannelsAt3Plus(ctx, true)
        if (err) {
          audiocodec_DecodeError(ctx, err)
          return MECall(SCE_AVCODEC_ERROR_INVALID_DATA, 142)
        }
        bytesPerFrame = audiocodec_inputBytes
        channels = audiocodec_channels
        headerBytes = audiocodec_headerBytes
        break
      case PSP_CODEC_MP3:
        // An upper bound: the decoder reads the header of the frame itself.
        bytesPerFrame = Memory_Read_U32(ctx + AUDIOCODEC_MP3_maxFrameBytes)
        if (bytesPerFrame <= 0) {
          bytesPerFrame = Memory_Read_U32(ctx + AUDIOCODEC_srcBytesRead)
        }
        channels = Mp3ChannelsFromContext(ctx)
        break
      case PSP_CODEC_AAC:
        bytesPerFrame = Memory_Read_U8(ctx + AUDIOCODEC_AAC_flag2c)
          ? 0x609
          : 0x600
        break
      case PSP_CODEC_AT3:
        Atrac3LayoutFromContext(ctx)
        bytesPerFrame = audiocodec_inputBytes
        channels = audiocodec_channels
        break
    }

    entry = g_audioDecoderContexts[ctx]
    if (!entry) {
      return 0
    }
    if (
      codec === PSP_CODEC_AT3PLUS &&
      bytesPerFrame > 0 &&
      entry.frameBytes !== bytesPerFrame
    ) {
      // The context had no frame size at Init: mpeg.prx. The hardware has one
      // decoder throughout, so this doesn't restart the priming.
      entry.decoder = CreateAudioDecoder(codec, 44100, channels, bytesPerFrame)
      entry.frameBytes = bytesPerFrame
    }
    decoder = entry.decoder

    inAddr = (Memory_Read_U32(ctx + AUDIOCODEC_inBuf) + headerBytes) >>> 0
    if (bytesPerFrame <= 0 || !Memory_IsValidRange(inAddr, bytesPerFrame)) {
      Memory_Write_U32(0x20b, ctx + AUDIOCODEC_err)
      return 0
    }

    // The output channels are read from the context at every decode. Setting an
    // ATRAC3+ context to 1 on a stereo stream makes the hardware write some
    // mixdown that isn't known: the left channel is written here.
    if (
      (codec === PSP_CODEC_AT3 &&
        channels === 1 &&
        Memory_Read_U32(ctx + AUDIOCODEC_AT3_outputChannels) !== 2) ||
      (codec === PSP_CODEC_AT3PLUS &&
        Memory_Read_U32(ctx + AUDIOCODEC_AT3P_outputChannels) === 1)
    ) {
      outputChannels = 1
    }
    outBuf = Memory_Read_U32(ctx + AUDIOCODEC_outBuf)
    maxFrameSamples =
      codec === PSP_CODEC_AT3PLUS ? 2048 : codec === PSP_CODEC_MP3 ? 1152 : 1024
    if (!Memory_IsValidRange(outBuf, maxFrameSamples * outputChannels * 2)) {
      Memory_Write_U32(0x20b, ctx + AUDIOCODEC_err)
      return 0
    }
    result = decoder.Decode(
      HEAPU8,
      Memory_Offset(inAddr),
      bytesPerFrame,
      outputChannels,
      HEAP16,
      Memory_Offset(outBuf) >> 1
    )
    outSamples = decoder.outSamples
    if (!result && codec !== PSP_CODEC_MP3) {
      // For ATRAC3, 0x183 is a joint stereo frame whose second part lacks its
      // marker, and 0x182 anything else. For ATRAC3+ it could also be 0x208.
      if (codec === PSP_CODEC_AT3PLUS) {
        err = 0x20a
      } else {
        err =
          decoder.LastError() === ATRAC3_ERROR_JOINT_STEREO_MARKER
            ? 0x183
            : 0x182
      }
      audiocodec_DecodeError(ctx, err)
      return MECall(
        SCE_AVCODEC_ERROR_INVALID_DATA,
        codec === PSP_CODEC_AT3PLUS ? 214 : 169
      )
    }
    if (!result) {
      Memory_Write_U32(0x20b, ctx + AUDIOCODEC_err)
    } else {
      Memory_Write_U32(0, ctx + AUDIOCODEC_err)
      if (codec === PSP_CODEC_MP3) {
        Mp3ReadHeader(ctx, true)
      }
      if (entry.primingFrames > 0) {
        entry.primingFrames--
        outSamples = 0
      }
    }
    Memory_Write_U32(
      decoder.inbytesConsumed + headerBytes,
      ctx + AUDIOCODEC_srcBytesRead
    )
    // In bytes, not samples.
    Memory_Write_U32(
      outSamples * outputChannels * 2,
      ctx + AUDIOCODEC_dstBytesWritten
    )

    return hleDelayResult(
      0,
      "audiocodec decode",
      MEScheduleJob(
        PowerScaleFromDefaultClock(
          EstimateDecodeUs(codec, channels, decoder.inbytesConsumed, ctx)
        )
      )
    )
  }

  // This is used by sceMp3, in Beats.
  function sceAudiocodecGetInfo(ctx, codec) {
    var field
    if (codec < 0x1000 || codec >= 0x1006) {
      return SCE_KERNEL_ERROR_BAD_ARGUMENT
    }
    if (codec === PSP_CODEC_MP3 && !Mp3ReadHeader(ctx, false)) {
      // What the hardware does without a frame to read.
      WARN_LOG("ME", "sceAudiocodecGetInfo: no MP3 frame at inBuf")
      Memory_Write_U32(-1, ctx + AUDIOCODEC_MP3_unk2c)
      for (
        field = AUDIOCODEC_MP3_version;
        field <= AUDIOCODEC_MP3_emphasis;
        field += 4
      ) {
        Memory_Write_U32(-1, ctx + field)
      }
      Memory_Write_U32(-2, ctx + AUDIOCODEC_err)
      return MECall(SCE_AVCODEC_ERROR_INVALID_DATA, 82)
    }
    if (codec === PSP_CODEC_MP3 || codec === PSP_CODEC_AT3PLUS) {
      return MECall(0, 82)
    }
    return 0
  }

  function sceAudiocodecCheckNeedMem(ctx, codec) {
    var needed
    if (codec < 0x1000 || codec >= 0x1006) {
      return SCE_KERNEL_ERROR_BAD_ARGUMENT
    }
    if (!Memory_IsValidRange(ctx, 128)) {
      return 0
    }
    // Set before anything can fail.
    Memory_Write_U32(0x5100601, ctx + AUDIOCODEC_magic)

    // The sizes are fixed per codec, except for ATRAC3+, where they go by the
    // channel count.
    switch (codec) {
      case 0x1000:
        if (!At3PlusParseFormat(ctx)) {
          return MECall(SCE_AVCODEC_ERROR_INVALID_DATA, 147)
        }
        if (audiocodec_channels === 0) {
          Memory_Write_U32(0x20f, ctx + AUDIOCODEC_err)
          return MECall(SCE_AVCODEC_ERROR_INVALID_DATA, 147)
        }
        needed =
          0xc0 +
          0xa00 * [0, 1, 1, 2, 3, 4, 5, 5][audiocodec_channels] +
          0x3880 * [0, 1, 2, 3, 4, 6, 7, 8][audiocodec_channels]
        break
      case 0x1001:
        needed = 0x3de0
        break
      case 0x1002:
        needed = 0x3b68
        break
      case 0x1003:
        // Kosmodrones uses sceAudiocodec directly.
        needed = 0x658c
        break
      case 0x1004:
        return SCE_AVCODEC_ERROR_UNSUPPORTED
      case 0x1005:
        // What the hardware does, without asking the ME. Looks like an error
        // code in the size field.
        Memory_Write_U32(0x80000003, ctx + AUDIOCODEC_neededMem)
        Memory_Write_U32(0, ctx + AUDIOCODEC_err)
        return 0
    }
    Memory_Write_U32(needed, ctx + AUDIOCODEC_neededMem)
    Memory_Write_U32(0, ctx + AUDIOCODEC_err)
    return MECall(0, [147, 80, 79, 57][codec - 0x1000])
  }

  function sceAudiocodecGetEDRAM(ctx) {
    // What the ME's allocator gave every codec on hardware, with nothing else
    // allocated, and rounded up to 64 bytes.
    Memory_Write_U32(0x0018ea90, ctx + AUDIOCODEC_allocMem)
    Memory_Write_U32((0x0018ea90 + 0x3f) & ~0x3f, ctx + AUDIOCODEC_edramAddr)
    return MECall(0, 56)
  }

  // Without a decoder it is normal too: mpeg.prx only makes one if the stream
  // turns out to need it.
  function sceAudiocodecReleaseEDRAM(ctx) {
    if (Memory_IsValidRange(ctx, 128)) {
      Memory_Write_U32(0, ctx + AUDIOCODEC_edramAddr)
      Memory_Write_U32(0, ctx + AUDIOCODEC_allocMem)
    }
    removeDecoder(ctx)
    return MECall(0, 56)
  }

  function sceAudiocodecGetOutputBytes(ctx, codec, outBytesAddr) {
    var bytes = 0
    if (!Memory_IsValid4AlignedAddress(outBytesAddr)) {
      return SCE_MP3_ERROR_BAD_ADDR
    }
    if (!Memory_IsValidRange(ctx, 128)) {
      return SCE_AVCODEC_ERROR_INVALID_DATA
    }
    // As GetOutputSizeInBytes of avcodec.prx.
    switch (codec) {
      case PSP_CODEC_AT3PLUS:
        bytes = Memory_Read_U32(ctx + AUDIOCODEC_AT3P_outputChannels) << 12
        break
      case PSP_CODEC_AT3:
        bytes = 0x1000
        break
      case PSP_CODEC_MP3:
        // Before GetInfo has filled the version in, this does it.
        if (
          Memory_Read_U32(ctx + AUDIOCODEC_MP3_version) === 9999 &&
          !Mp3ReadHeader(ctx, false)
        ) {
          Memory_Write_U32(-0x15, ctx + AUDIOCODEC_err)
          return MECall(SCE_AVCODEC_ERROR_INVALID_DATA, 82)
        }
        bytes =
          Memory_Read_U32(ctx + AUDIOCODEC_MP3_version) === 1 ? 0x1200 : 0x900
        break
      case PSP_CODEC_AAC:
        bytes = Memory_Read_U8(ctx + AUDIOCODEC_AAC_flag2d) ? 0x2000 : 0x1000
        break
      default:
        WARN_LOG("ME", "Block size query not implemented for codec %04x", codec)
        return 0
    }
    Memory_Write_U32(bytes, outBytesAddr)
    return 0
  }

  // The ATRAC3 parameter, as the table of libatrac3plus.prx maps it from the
  // frame size and joint stereo: parameter, bytes, channels, joint stereo.
  var at3Params = [
    [0x04, 0x0180, 2, false],
    [0x06, 0x0130, 2, false],
    [0x0b, 0x00c0, 2, true],
    [0x0e, 0x00c0, 1, false],
    [0x0f, 0x0098, 1, false],
  ]

  // What the ME does with each ATRAC3 parameter: coding mode (0 stereo, 1 joint
  // stereo, 2 mono) and the frame size of one channel.
  var meAtrac3Layouts = [
    [0, 0x100], [1, 0x100], [0, 0xd4], [1, 0xd4], [0, 0xc0], [1, 0xc0],
    [0, 0x98], [1, 0x98], [0, 0x88], [1, 0x88], [0, 0x60], [1, 0x60],
    [1, 0x44], [1, 0x30], [2, 0xc0], [2, 0x98],
  ]

  // Fills the audiocodec_* above. Returns false for a parameter that the
  // hardware rejects.
  function Atrac3LayoutFromContext(ctx) {
    var param = Memory_Read_U32(ctx + AUDIOCODEC_AT3_param) >>> 0
    var layout = meAtrac3Layouts[param]
    if (!layout) {
      audiocodec_inputBytes = 0x180
      audiocodec_channels = 2
      audiocodec_jointStereo = false
      return false
    }
    audiocodec_channels = layout[0] === 2 ? 1 : 2
    audiocodec_jointStereo = layout[0] === 1
    audiocodec_inputBytes = layout[1] * audiocodec_channels
    return true
  }

  // libatrac3plus.prx's SetData picks the parameter by frame size and the joint
  // stereo flag of the header, from the last entry, and the channel count plays
  // no part: LocoRoco 2 writes 2 channels into every header, and its 0xC0 MuiMui
  // house track is mono. Returns the channels, 0 if there is no match.
  function Atrac3DecoderChannels(bytesPerFrame, jointStereo) {
    var i
    for (i = at3Params.length - 1; i >= 0; i--) {
      if (at3Params[i][1] === bytesPerFrame && at3Params[i][3] === jointStereo) {
        return at3Params[i][2]
      }
    }
    return 0
  }

  function IsAtrac3StreamJointStereo(codecType, bytesPerFrame, channels) {
    var i
    if (codecType !== PSP_CODEC_AT3) {
      return false
    }
    for (i = 0; i < at3Params.length; i++) {
      if (at3Params[i][1] === bytesPerFrame && at3Params[i][2] === channels) {
        return at3Params[i][3]
      }
    }
    return false
  }

  function Register_sceAudiocodec() {
    RegisterHLEModule("sceAudiocodec", [
      [0x70a703f8, sceAudiocodecDecode, "sceAudiocodecDecode", "i", "xx"],
      [0x5b37eb1d, sceAudiocodecInit, "sceAudiocodecInit", "i", "xx"],
      [0x8aca11d5, sceAudiocodecGetInfo, "sceAudiocodecGetInfo", "i", "xx"],
      [0x3a20a200, sceAudiocodecGetEDRAM, "sceAudiocodecGetEDRAM", "i", "xx"],
      [
        0x29681260,
        sceAudiocodecReleaseEDRAM,
        "sceAudiocodecReleaseEDRAM",
        "i",
        "x",
      ],
      [
        0x9d3f790c,
        sceAudiocodecCheckNeedMem,
        "sceAudiocodecCheckNeedMem",
        "i",
        "xx",
      ],
      [
        0x59176a0f,
        sceAudiocodecGetOutputBytes,
        "sceAudiocodecGetOutputBytes",
        "i",
        "xxp",
      ],
      [0x3dd7ee1a, sceAudiocodecInitMono, "sceAudiocodecInitMono", "i", "xx"],
    ])
  }

  // Reboots the ME with the firmware image for a mode, 1-4. Games run with 2, and
  // the VSH asks for 3. From the PSP-2000 on, every mode but 2 is taken as 3.
  function sceMeBootStart(mode) {
    if (mode < 1 || mode > 4) {
      return SCE_KERNEL_ERROR_INVALID_INDEX
    }
    if (g_PSPModel !== PSP_MODEL_FAT && mode !== 2) {
      mode = 3
    }
    g_meBootMode = mode
    return 0
  }

  function Register_sceMeCore_driver() {
    RegisterHLEModule("sceMeCore_driver", [
      // The NIDs of other firmware versions are aliased to this one.
      [
        0x5dff5c50,
        sceMeBootStart,
        "sceMeBootStart",
        "i",
        "i",
        HLE_KERNEL_SYSCALL,
      ],
    ])
  }
