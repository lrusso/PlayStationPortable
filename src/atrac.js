  // Core/HLE/sceAtrac.cpp, Core/HLE/AtracCtx2.cpp, Core/HLE/AtracBase.h and
  // Core/Util/AtracTrack.cpp: the ATRAC3 and ATRAC3+ player of the system, which
  // most games use for their music.
  //
  // It decodes from a buffer that the game fills, with one of these states: the
  // whole file is there (ALL_DATA_LOADED), it will be (HALFWAY_BUFFER), or the
  // buffer is smaller than the file and the data goes through it (STREAMED_*).
  // The game asks sceAtracGetStreamDataInfo what to read and where, and says with
  // sceAtracAddStreamData how much it read. A loop with something after it needs
  // a second buffer, with what follows the end of the loop. All the state is in
  // the context, in the memory of the PSP: some games change it.
  //
  // JS: PPSSPP also has an older implementation (AtracCtx.cpp), only for a game
  // that never loaded the library, so has no place for the contexts. Here those
  // go in the kernel's memory, and the implementation is the same.
  var PSP_MAX_ATRAC_IDS = 6
  var ATRAC3_MAX_SAMPLES = 0x400
  var ATRAC3PLUS_MAX_SAMPLES = 0x800

  // AtracStatus
  var ATRAC_STATUS_UNINITIALIZED = 0
  var ATRAC_STATUS_NO_DATA = 1
  var ATRAC_STATUS_ALL_DATA_LOADED = 2
  var ATRAC_STATUS_HALFWAY_BUFFER = 3
  var ATRAC_STATUS_STREAMED_WITHOUT_LOOP = 4
  var ATRAC_STATUS_STREAMED_LOOP_FROM_END = 5
  var ATRAC_STATUS_STREAMED_LOOP_WITH_TRAILER = 6
  var ATRAC_STATUS_LOW_LEVEL = 8
  var ATRAC_STATUS_FOR_SCESAS = 16
  var ATRAC_STATUS_STREAMED_MASK = 4

  var PSP_ATRAC_ALLDATA_IS_ON_MEMORY = -1
  var PSP_ATRAC_NONLOOP_STREAM_DATA_IS_ON_MEMORY = -2
  var PSP_ATRAC_LOOP_STREAM_DATA_IS_ON_MEMORY = -3

  // SceAtracContext: a SceAudiocodecCodec of 128 bytes and a SceAtracIdInfo.
  var ATRAC_CONTEXT_SIZE = 256

  // SceAtracIdInfo, the state of a context, in the memory of the PSP: each field
  // is a property that reads and writes it there.
  function SceAtracIdInfo(addr) {
    this.base = Memory_Offset(addr)
  }

  function atrac_defineField(name, offset, size) {
    var property
    if (size === 4) {
      property = {
        get: function () {
          return HEAP32[(this.base + offset) >> 2]
        },
        set: function (v) {
          HEAP32[(this.base + offset) >> 2] = v
        },
      }
    } else if (size === 2) {
      property = {
        get: function () {
          return HEAPU16[(this.base + offset) >> 1]
        },
        set: function (v) {
          HEAPU16[(this.base + offset) >> 1] = v
        },
      }
    } else {
      property = {
        get: function () {
          return HEAPU8[this.base + offset]
        },
        set: function (v) {
          HEAPU8[this.base + offset] = v
        },
      }
    }
    Object.defineProperty(SceAtracIdInfo.prototype, name, property)
  }

  // Sample of the song that will be decoded next.
  atrac_defineField("decodePos", 0, 4)
  // Last sample of the track.
  atrac_defineField("endSample", 4, 4)
  atrac_defineField("loopStart", 8, 4)
  atrac_defineField("loopEnd", 12, 4)
  // The number of samples skipped at the start.
  atrac_defineField("firstValidSample", 16, 4)
  // Frames to decode and throw away before the next one.
  atrac_defineField("numSkipFrames", 20, 1)
  atrac_defineField("state", 21, 1)
  // 1 for the second buffer, 2 when done with it.
  atrac_defineField("curBuffer", 22, 1)
  atrac_defineField("numChan", 23, 1)
  // Size in bytes of an encoded frame.
  atrac_defineField("sampleSize", 24, 2)
  atrac_defineField("codec", 26, 2)
  // Offset in the file of the first frame.
  atrac_defineField("dataOff", 28, 4)
  // Offset in the file of the next frame to decode.
  atrac_defineField("curFileOff", 32, 4)
  // Size of the file.
  atrac_defineField("fileDataEnd", 36, 4)
  // Loops to go, -1 for ever.
  atrac_defineField("loopNum", 40, 4)
  // Bytes in the buffer still to decode. When it holds the whole file, it isn't
  // decremented.
  atrac_defineField("streamDataByte", 44, 4)
  // When streaming, the offset in the buffer of the next frame.
  atrac_defineField("streamOff", 48, 4)
  // The same, in the second buffer.
  atrac_defineField("secondStreamOff", 52, 4)
  atrac_defineField("buffer", 56, 4)
  atrac_defineField("secondBuffer", 60, 4)
  atrac_defineField("bufferByte", 64, 4)
  atrac_defineField("secondBufferByte", 68, 4)

  SceAtracIdInfo.prototype.SamplesPerFrame = function () {
    return this.codec === PSP_CODEC_AT3PLUS
      ? ATRAC3PLUS_MAX_SAMPLES
      : ATRAC3_MAX_SAMPLES
  }

  SceAtracIdInfo.prototype.SamplesFrameMask = function () {
    return this.SamplesPerFrame() - 1
  }

  // These first samples are skipped, after 0 to 2 whole frames.
  SceAtracIdInfo.prototype.SkipSamples = function () {
    return this.codec === PSP_CODEC_AT3PLUS ? 0x170 : 0x45
  }

  SceAtracIdInfo.prototype.BitRate = function () {
    var bitrate = Math.floor((this.sampleSize * 352800) / 1000)
    if (this.codec === PSP_CODEC_AT3PLUS) {
      return ((bitrate >> 11) + 8) & 0xfffffff0
    }
    return (bitrate + 511) >> 10
  }

  // AtracTrack.cpp. The files are RIFF, or OMA/AA3.
  var RIFF_CHUNK_MAGIC = 0x46464952
  var RIFF_WAVE_MAGIC = 0x45564157
  var FMT_CHUNK_MAGIC = 0x20746d66
  var DATA_CHUNK_MAGIC = 0x61746164
  var SMPL_CHUNK_MAGIC = 0x6c706d73
  var FACT_CHUNK_MAGIC = 0x74636166
  var WAVE_FORMAT_EXTENSIBLE = 0xfffe
  var WAVE_FORMAT_AT3 = 0x270

  // Not aligned.
  function atrac_Read16(a) {
    return HEAPU8[a] | (HEAPU8[a + 1] << 8)
  }

  function atrac_Read32(a) {
    return (
      HEAPU8[a] |
      (HEAPU8[a + 1] << 8) |
      (HEAPU8[a + 2] << 16) |
      (HEAPU8[a + 3] << 24)
    )
  }

  // Track, with what is used of it.
  function AtracTrack() {
    this.codecType = 0
    this.jointStereo = 0
    this.channels = 2
    this.bytesPerFrame = 0
    this.firstSampleOffset = 0
    this.endSample = -1
  }

  AtracTrack.prototype.FirstOffsetExtra = function () {
    return this.codecType === PSP_CODEC_AT3PLUS ? 0x170 : 0x45
  }

  AtracTrack.prototype.SamplesPerFrame = function () {
    return this.codecType === PSP_CODEC_AT3PLUS
      ? ATRAC3PLUS_MAX_SAMPLES
      : ATRAC3_MAX_SAMPLES
  }

  // Checks the RIFF header at an address of the PSP and fills track. Returns 0 or
  // an error.
  function AnalyzeAtracTrack(addr, size, track) {
    var buffer
    var offset = 8
    var chunk
    var chunkMagic
    var chunkSize
    var fileSize
    var maxSize
    var numLoops
    var fmtTag
    var loopStart
    var loopEnd = -1
    var foundData = false
    var dataChunkSize = 0
    var sampleOffsetAdjust = 0
    // 72 is about the size of the minimum required data to even be valid.
    if (size < 72) {
      return SCE_ERROR_ATRAC_SIZE_TOO_SMALL
    }
    if (!Memory_IsValidAddress(addr)) {
      return SCE_KERNEL_ERROR_INVALID_POINTER
    }
    buffer = Memory_Offset(addr)
    if (atrac_Read32(buffer) !== RIFF_CHUNK_MAGIC) {
      ERROR_LOG("ME", "Couldn't find RIFF header")
      return SCE_ERROR_ATRAC_UNKNOWN_FORMAT
    }
    while (atrac_Read32(buffer + offset) !== RIFF_WAVE_MAGIC) {
      // The size is before the magic.
      chunk = atrac_Read32(buffer + offset - 4)
      if (chunk < 0 || offset + chunk + (chunk & 1) + 12 > size) {
        return SCE_ERROR_ATRAC_SIZE_TOO_SMALL
      }
      offset += chunk + (chunk & 1)
      if (atrac_Read32(buffer + offset) !== RIFF_CHUNK_MAGIC) {
        return SCE_ERROR_ATRAC_UNKNOWN_FORMAT
      }
      offset += 8
    }
    offset += 4

    // Even if the RIFF size is too low, it may simply be incorrect. This works on
    // real firmware.
    fileSize = (atrac_Read32(buffer + offset - 8) + 8) >>> 0
    maxSize = Memory_ValidSize(addr, Math.max(fileSize, size))

    while (maxSize >= offset + 8 && !foundData) {
      chunkMagic = atrac_Read32(buffer + offset)
      chunkSize = atrac_Read32(buffer + offset + 4) >>> 0
      chunkSize = (chunkSize + (chunkSize & 1)) >>> 0
      offset += 8
      // The data may be larger than the memory: it will be streamed.
      if (chunkSize > maxSize - offset && chunkMagic !== DATA_CHUNK_MAGIC) {
        break
      }
      switch (chunkMagic) {
        case FMT_CHUNK_MAGIC:
          fmtTag = atrac_Read16(buffer + offset)
          if (
            track.codecType !== 0 ||
            chunkSize < 32 ||
            (fmtTag === WAVE_FORMAT_EXTENSIBLE && chunkSize < 52)
          ) {
            return SCE_ERROR_ATRAC_UNKNOWN_FORMAT
          }
          if (fmtTag === WAVE_FORMAT_AT3) {
            track.codecType = PSP_CODEC_AT3
          } else if (fmtTag === WAVE_FORMAT_EXTENSIBLE) {
            track.codecType = PSP_CODEC_AT3PLUS
          } else {
            return SCE_ERROR_ATRAC_UNKNOWN_FORMAT
          }
          track.channels = atrac_Read16(buffer + offset + 2)
          if (track.channels !== 1 && track.channels !== 2) {
            return SCE_ERROR_ATRAC_UNKNOWN_FORMAT
          }
          if (atrac_Read32(buffer + offset + 4) !== 44100) {
            return SCE_ERROR_ATRAC_UNKNOWN_FORMAT
          }
          track.bytesPerFrame = atrac_Read16(buffer + offset + 12)
          if (track.bytesPerFrame === 0) {
            return SCE_ERROR_ATRAC_UNKNOWN_FORMAT
          }
          if (fmtTag === WAVE_FORMAT_AT3) {
            track.jointStereo = atrac_Read16(buffer + offset + 24)
          }
          break
        case FACT_CHUNK_MAGIC:
          if (chunkSize >= 4) {
            track.endSample = atrac_Read32(buffer + offset)
          }
          if (chunkSize >= 8) {
            track.firstSampleOffset = atrac_Read32(buffer + offset + 4)
          }
          if (chunkSize >= 12) {
            sampleOffsetAdjust =
              track.firstSampleOffset - atrac_Read32(buffer + offset + 8)
          }
          break
        case SMPL_CHUNK_MAGIC:
          if (chunkSize < 32) {
            return SCE_ERROR_ATRAC_UNKNOWN_FORMAT
          }
          numLoops = atrac_Read32(buffer + offset + 28)
          if (numLoops !== 0 && chunkSize < 36 + 20) {
            return SCE_ERROR_ATRAC_UNKNOWN_FORMAT
          }
          if (
            numLoops < 0 ||
            numLoops > (chunkSize >= 36 ? Math.floor((chunkSize - 36) / 24) : 0)
          ) {
            return SCE_ERROR_ATRAC_UNKNOWN_FORMAT
          }
          // The PSP only cares about the first loop.
          if (numLoops > 0) {
            loopStart = atrac_Read32(buffer + offset + 36 + 8)
            loopEnd = atrac_Read32(buffer + offset + 36 + 12)
            if (loopStart >= loopEnd) {
              return SCE_ERROR_ATRAC_BAD_CODEC_PARAMS
            }
          } else {
            loopEnd = -1
          }
          break
        case DATA_CHUNK_MAGIC:
          foundData = true
          dataChunkSize = chunkSize
          break
      }
      offset += chunkSize
    }

    if (track.codecType === 0) {
      return SCE_ERROR_ATRAC_UNKNOWN_FORMAT
    }
    if (!foundData) {
      return SCE_ERROR_ATRAC_SIZE_TOO_SMALL
    }
    if (loopEnd !== -1) {
      loopEnd = (loopEnd + track.FirstOffsetExtra() + sampleOffsetAdjust) | 0
    }
    // Without a correct endSample, try to guess it.
    if (track.endSample <= 0) {
      track.endSample =
        Math.floor(dataChunkSize / track.bytesPerFrame) *
          track.SamplesPerFrame() -
        (track.FirstOffsetExtra() + track.firstSampleOffset)
    }
    track.endSample -= 1
    if (
      loopEnd !== -1 &&
      loopEnd >
        track.endSample + track.FirstOffsetExtra() + track.firstSampleOffset
    ) {
      return SCE_ERROR_ATRAC_BAD_CODEC_PARAMS
    }
    return 0
  }

  function AnalyzeAA3Track(addr, size, fileSize, track) {
    var buffer
    var tagSize
    var codecParams
    if (size < 10) {
      return SCE_ERROR_ATRAC_AA3_SIZE_TOO_SMALL
    }
    if (!Memory_IsValidAddress(addr)) {
      return SCE_KERNEL_ERROR_INVALID_POINTER
    }
    buffer = Memory_Offset(addr)
    // "ea3"
    if ((atrac_Read32(buffer) & 0xffffff) !== 0x336165) {
      return SCE_ERROR_ATRAC_AA3_INVALID_DATA
    }
    // It starts with an id3 header (replaced with ea3). This is the size.
    tagSize =
      HEAPU8[buffer + 9] |
      (HEAPU8[buffer + 8] << 7) |
      (HEAPU8[buffer + 7] << 14) |
      (HEAPU8[buffer + 6] << 21)
    if (size < tagSize + 46) {
      return SCE_ERROR_ATRAC_AA3_SIZE_TOO_SMALL
    }
    // The EA3 header starts at the id3 header (10) + tagSize.
    buffer += 10 + tagSize
    if ((atrac_Read32(buffer) & 0xffffff) !== 0x334145) {
      return SCE_ERROR_ATRAC_AA3_INVALID_DATA
    }
    codecParams = atrac_Read32(buffer + 33) & 0xffffff
    switch (HEAPU8[buffer + 32]) {
      case 0:
        track.codecType = PSP_CODEC_AT3
        track.bytesPerFrame = (codecParams & 0x03ff) * 8
        track.channels = 2
        track.jointStereo = (codecParams >> 17) & 1
        break
      case 1:
        track.codecType = PSP_CODEC_AT3PLUS
        track.bytesPerFrame = (codecParams & 0x03ff) * 8 + 8
        track.channels = (codecParams >> 10) & 7
        break
      default:
        return SCE_ERROR_ATRAC_AA3_INVALID_DATA
    }
    return 0
  }

  // struct TrackInfo
  function TrackInfo() {
    this.numChans = 0
    this.blockAlign = 0
    this.sampleSizeMaybe = 0
    this.tailFlag = 0
    this.dataOff = 0
    this.endSample = 0
    this.waveDataSize = 0
    this.firstSampleOffset = 0
    this.loopStart = 0
    this.loopEnd = 0
  }

  var g_atrac3Checkbytes = [
    0xbf, 0xaa, 0x23, 0xe9, 0x58, 0xcb, 0x71, 0x44, 0xa1, 0x19, 0xff, 0xfa, 0x01,
    0xe4, 0xce, 0x62,
  ]

  // data is an index of HEAPU8. Returns the codec or an error.
  function ParseWaveAT3(data, dataLength, track) {
    var retval = SCE_ERROR_ATRAC_UNKNOWN_FORMAT
    var offset = 0 // always even
    var blockID
    var blockSize
    var waveID
    var chunkID
    var chunkSize
    var nextOffset
    var modifiedSampleOffset = false
    var i
    track.loopStart = -1
    track.loopEnd = -1
    track.firstSampleOffset = 0
    track.endSample = 0
    track.waveDataSize = 0

    // Scan RIFF chunks for the WAVE header. Normally it's the first one.
    while (true) {
      if (offset + 0xc >= dataLength) {
        return SCE_ERROR_ATRAC_SIZE_TOO_SMALL
      }
      blockID = atrac_Read32(data + offset)
      if (blockID !== RIFF_CHUNK_MAGIC) {
        return SCE_ERROR_ATRAC_UNKNOWN_FORMAT
      }
      blockSize = ((atrac_Read32(data + offset + 4) + 1) & ~1) >>> 0
      waveID = atrac_Read32(data + offset + 8)
      offset += 12
      if (waveID === RIFF_WAVE_MAGIC) {
        break
      }
      if (blockSize < 4 || offset + blockSize - 4 > dataLength) {
        return SCE_ERROR_ATRAC_SIZE_TOO_SMALL
      }
      offset += blockSize - 4
    }

    // Now the rest of the chunks.
    while (true) {
      if (offset + 8 >= dataLength) {
        return SCE_ERROR_ATRAC_SIZE_TOO_SMALL
      }
      chunkID = atrac_Read32(data + offset)
      chunkSize = (atrac_Read32(data + offset + 4) + 1) & ~1
      offset += 8
      // A negative size would point back here, looping forever.
      if (chunkSize < 0) {
        return SCE_ERROR_ATRAC_SIZE_TOO_SMALL
      }
      nextOffset = offset + chunkSize
      // The data chunk may be bigger than what has been read.
      if (nextOffset > dataLength && chunkID !== DATA_CHUNK_MAGIC) {
        return SCE_ERROR_ATRAC_SIZE_TOO_SMALL
      }
      switch (chunkID) {
        case DATA_CHUNK_MAGIC:
          // The last chunk: it goes to the end of the file.
          track.waveDataSize = chunkSize
          track.dataOff = offset
          if (!track.firstSampleOffset) {
            track.firstSampleOffset = retval === PSP_CODEC_AT3 ? 0x400 : 0x800
          }
          if (modifiedSampleOffset && retval === PSP_CODEC_AT3PLUS) {
            track.firstSampleOffset -= 0xb8
            if (track.loopEnd !== -1) {
              track.loopEnd -= 0xb8
              track.loopStart -= 0xb8
            }
          }
          return retval
        case FMT_CHUNK_MAGIC:
          // Two of them are not valid.
          if (retval !== SCE_ERROR_ATRAC_UNKNOWN_FORMAT || chunkSize < 0x20) {
            return SCE_ERROR_ATRAC_UNKNOWN_FORMAT
          }
          track.numChans = atrac_Read16(data + offset + 2)
          if (track.numChans !== 1 && track.numChans !== 2) {
            return SCE_ERROR_ATRAC_UNKNOWN_FORMAT
          }
          if (atrac_Read32(data + offset + 4) !== 44100) {
            return SCE_ERROR_ATRAC_UNKNOWN_FORMAT
          }
          track.blockAlign = atrac_Read16(data + offset + 12)
          if (track.blockAlign === 0) {
            return SCE_ERROR_ATRAC_UNKNOWN_FORMAT
          }
          switch (atrac_Read16(data + offset)) {
            case WAVE_FORMAT_AT3:
              if (atrac_Read16(data + offset + 18) !== 1) {
                return SCE_ERROR_ATRAC_UNKNOWN_FORMAT
              }
              track.sampleSizeMaybe = HEAPU8[data + offset + 24]
              track.tailFlag = HEAPU8[data + offset + 25]
              if (
                atrac_Read16(data + offset + 24) !==
                  atrac_Read16(data + offset + 26) ||
                atrac_Read32(data + offset + 28) !== 1
              ) {
                return SCE_ERROR_ATRAC_UNKNOWN_FORMAT
              }
              retval = PSP_CODEC_AT3
              break
            case WAVE_FORMAT_EXTENSIBLE:
              if (chunkSize < 0x34) {
                return SCE_ERROR_ATRAC_UNKNOWN_FORMAT
              }
              for (i = 0; i < 16; i++) {
                if (HEAPU8[data + offset + 24 + i] !== g_atrac3Checkbytes[i]) {
                  return SCE_ERROR_ATRAC_UNKNOWN_FORMAT
                }
              }
              track.sampleSizeMaybe = HEAPU8[data + offset + 42]
              track.tailFlag = HEAPU8[data + offset + 43]
              if ((track.sampleSizeMaybe << 27) >> 29 !== track.numChans) {
                return SCE_ERROR_ATRAC_UNKNOWN_FORMAT
              }
              retval = PSP_CODEC_AT3PLUS
              break
            default:
              return SCE_ERROR_ATRAC_UNKNOWN_FORMAT
          }
          break
        case SMPL_CHUNK_MAGIC:
          if (track.loopStart < 0) {
            if (chunkSize < 0x20) {
              return SCE_ERROR_ATRAC_UNKNOWN_FORMAT
            }
            if (atrac_Read32(data + offset + 0x1c) !== 0) {
              if (chunkSize < 0x34) {
                return SCE_ERROR_ATRAC_SIZE_TOO_SMALL
              }
              track.loopStart = atrac_Read32(data + offset + 0x2c)
              track.loopEnd = atrac_Read32(data + offset + 0x30)
              if (track.loopEnd >>> 0 <= track.loopStart >>> 0) {
                return SCE_ERROR_ATRAC_BAD_CODEC_PARAMS
              }
            }
          }
          break
        case FACT_CHUNK_MAGIC:
          if (chunkSize < 4) {
            return SCE_ERROR_ATRAC_UNKNOWN_FORMAT
          }
          track.endSample = atrac_Read32(data + offset)
          if (chunkSize === 8) {
            track.firstSampleOffset = atrac_Read32(data + offset + 4)
          } else if (chunkSize >= 12) {
            // Extended FACT format.
            track.firstSampleOffset = atrac_Read32(data + offset + 8)
            modifiedSampleOffset = true
          }
          break
      }
      offset = nextOffset
    }
  }

  function atrac_Read32BE(a) {
    return (
      (HEAPU8[a] << 24) |
      (HEAPU8[a + 1] << 16) |
      (HEAPU8[a + 2] << 8) |
      HEAPU8[a + 3]
    )
  }

  // ParseAA3Headers and ConvertAA3InfoToTrackInfo.
  function ParseAA3(data, readSize, fileSize, track) {
    var offset = 0
    var dataOff = 0
    var codecType
    var codecParams
    var id
    if (readSize < 10) {
      return SCE_ERROR_ATRAC_AA3_SIZE_TOO_SMALL
    }
    id = atrac_Read32BE(data) >>> 8
    if (id === 0x656133 || id === 0x494433) {
      // "ea3" or "ID3"
      if (HEAPU8[data + 3] !== 3 || HEAPU8[data + 4] !== 0) {
        return SCE_ERROR_ATRAC_AA3_OTHER_FAILURE
      }
      offset =
        10 +
        (((HEAPU8[data + 6] & 0x7f) << 21) |
          ((HEAPU8[data + 7] & 0x7f) << 14) |
          ((HEAPU8[data + 8] & 0x7f) << 7) |
          (HEAPU8[data + 9] & 0x7f))
      if (offset >= readSize) {
        return SCE_ERROR_ATRAC_AA3_SIZE_TOO_SMALL
      }
      if (HEAPU8[data + offset] === 0) {
        offset += 0x10
      }
      dataOff = offset
    }
    // Otherwise the file might just start with the EA3 header, which is read up
    // to here:
    if (offset + 0x24 > readSize) {
      return SCE_ERROR_ATRAC_AA3_SIZE_TOO_SMALL
    }
    if (
      atrac_Read32BE(data + offset) >>> 8 !== 0x454133 ||
      atrac_Read16(data + offset + 6) !== 0xffff
    ) {
      return SCE_ERROR_ATRAC_AA3_INVALID_DATA
    }
    codecType = HEAPU8[data + offset + 32]
    if (codecType > 1) {
      return SCE_ERROR_ATRAC_AA3_INVALID_DATA
    }
    codecParams = atrac_Read32BE(data + offset + 32)
    dataOff += (HEAPU8[data + offset + 4] << 8) | HEAPU8[data + offset + 5]

    track.loopEnd = -1
    track.loopStart = -1
    track.waveDataSize = (fileSize - dataOff) | 0
    track.dataOff = dataOff
    track.numChans = 2
    track.endSample = 0
    if ((codecParams & 0xe000) !== 0x2000) {
      return SCE_ERROR_ATRAC_AA3_BAD_CODEC_PARAMS
    }
    if (codecType === 0) {
      track.firstSampleOffset = 0x400
      track.blockAlign = (codecParams & 0x3ff) << 3
      track.sampleSizeMaybe = (codecParams & 0x20000) === 0 ? 0 : 1
      track.tailFlag = 0
      return PSP_CODEC_AT3
    }
    if ((codecParams & 0x1c00) !== 0x800) {
      return SCE_ERROR_ATRAC_AA3_BAD_CODEC_PARAMS
    }
    track.firstSampleOffset = 0x800
    track.blockAlign = (codecParams & 0x3ff) * 8 + 8
    track.sampleSizeMaybe = ((codecParams >> 8) & 0x3) | 0x28
    track.tailFlag = codecParams & 0xff
    return PSP_CODEC_AT3PLUS
  }

  // AtracCtx2.cpp. The parameter of the hardware codec by frame size and joint
  // stereo: size, joint stereo, data byte.
  var g_at3BitrateMeta = [
    [0x180, 0, 0x04],
    [0x130, 0, 0x06],
    [0x0c0, 1, 0x0b],
    [0x0c0, 0, 0x0e],
    [0x098, 0, 0x0f],
  ]

  function RoundDownToMultiple(size, grain) {
    return size - (size % grain)
  }

  function RoundDownToMultipleWithOffset(offset, size, grain) {
    if (size > offset) {
      return Math.floor((size - offset) / grain) * grain + offset
    }
    return size
  }

  function atrac_ComputeSkipFrames(info, seekPos) {
    // No idea why this is the rule, but this is the rule.
    return (seekPos & info.SamplesFrameMask()) < info.SkipSamples() ? 2 : 1
  }

  function atrac_ComputeFileOffset(info, seekPos) {
    var sampleSize = info.sampleSize
    var frameOffset =
      (((seekPos / info.SamplesPerFrame()) | 0) - 1) * sampleSize
    if (
      (seekPos & info.SamplesFrameMask()) < info.SkipSamples() &&
      frameOffset !== 0
    ) {
      frameOffset -= sampleSize
    }
    return frameOffset + info.dataOff
  }

  // Unlike the above, this one needs to be inclusive.
  function atrac_ComputeLoopEndFileOffset(info, seekPos) {
    return (
      (((seekPos / info.SamplesPerFrame()) | 0) + 1) * info.sampleSize +
      info.dataOff
    )
  }

  function atrac_ComputeSpaceUsed(info) {
    var space
    // The odd case: streaming from the second buffer, and past the loop end.
    if (info.decodePos > info.loopEnd && info.curBuffer === 1) {
      space = info.secondBufferByte
      if (info.secondStreamOff < space) {
        space = RoundDownToMultipleWithOffset(
          info.secondStreamOff,
          info.secondBufferByte,
          info.sampleSize
        )
      }
      if (
        info.secondStreamOff <= space &&
        space - info.secondStreamOff < info.streamDataByte
      ) {
        return info.streamDataByte - (space - info.secondStreamOff)
      }
      return 0
    }
    return info.streamDataByte
  }

  function atrac_ComputeRemainFrameStream(info) {
    if (info.streamDataByte >= info.fileDataEnd - info.curFileOff) {
      return PSP_ATRAC_NONLOOP_STREAM_DATA_IS_ON_MEMORY
    }
    // What's valid in the buffer.
    return Math.max(
      0,
      ((info.streamDataByte / info.sampleSize) | 0) - info.numSkipFrames
    )
  }

  // This got so complicated!
  function atrac_ComputeRemainFrameLooped(info) {
    var sampleSize = info.sampleSize
    var loopStartFileOffset = atrac_ComputeFileOffset(info, info.loopStart)
    var loopEndFileOffset = atrac_ComputeLoopEndFileOffset(info, info.loopEnd)
    var writeFileOff = info.curFileOff + info.streamDataByte
    var leftToRead = writeFileOff - loopEndFileOffset
    var remainFrames
    var skipFramesAtLoopStart
    var firstPartLength
    var secondPartLength
    var numBufferedLoops
    if (writeFileOff <= loopEndFileOffset) {
      remainFrames = (info.streamDataByte / sampleSize) | 0
    } else {
      // The parts (the buffered, the space remaining before the loop point and
      // the space after it), each divided by the size of a frame, without the
      // skipped frames.
      skipFramesAtLoopStart = atrac_ComputeSkipFrames(info, info.loopStart)
      firstPartLength = loopEndFileOffset - loopStartFileOffset
      secondPartLength = leftToRead % firstPartLength
      remainFrames =
        (((loopEndFileOffset - info.curFileOff) / sampleSize) | 0) +
        ((leftToRead / firstPartLength) | 0) *
          (((firstPartLength / sampleSize) | 0) - skipFramesAtLoopStart)
      if (secondPartLength > skipFramesAtLoopStart * sampleSize) {
        remainFrames +=
          ((secondPartLength / sampleSize) | 0) - skipFramesAtLoopStart
      }
    }
    remainFrames = Math.max(0, remainFrames - info.numSkipFrames)
    if (info.loopNum < 0) {
      // Looping for ever, the reading never ends.
      return remainFrames
    }
    if (writeFileOff >= loopEndFileOffset) {
      numBufferedLoops =
        ((writeFileOff - loopEndFileOffset) /
          (loopEndFileOffset - loopStartFileOffset)) |
        0
      if (info.loopNum <= numBufferedLoops) {
        return PSP_ATRAC_LOOP_STREAM_DATA_IS_ON_MEMORY
      }
    }
    return remainFrames
  }

  function atrac_InitLengthAndLoop(info, track) {
    var off = info.SkipSamples()
    var blockShift = 0x100b - info.codec
    var firstValidSample = track.firstSampleOffset + off
    var numSamplesInFile
    if (track.endSample === 0) {
      numSamplesInFile =
        ((track.waveDataSize / info.sampleSize) | 0) << blockShift
    } else {
      numSamplesInFile = track.endSample + firstValidSample
    }
    info.decodePos = firstValidSample
    info.loopNum = 0
    info.endSample = numSamplesInFile - 1
    info.numSkipFrames = firstValidSample >> blockShift
    if (track.loopStart > -1) {
      info.loopEnd = track.loopEnd + off
      info.loopStart = track.loopStart + off
    } else {
      info.loopEnd = 0
      info.loopStart = 0
    }
  }

  function atrac_ComputeStateAndInitSecondBuffer(info, readSize, bufferSize) {
    var loopEnd = info.loopEnd
    if (bufferSize >>> 0 < info.fileDataEnd >>> 0) {
      if (info.streamDataByte < info.sampleSize * 2) {
        // 3 would be more accurate, but the custom music of GTA LCS needs this.
        return SCE_ERROR_ATRAC_SIZE_TOO_SMALL
      }
      if (loopEnd === 0) {
        info.state = ATRAC_STATUS_STREAMED_WITHOUT_LOOP
      } else if (loopEnd === info.endSample) {
        info.state = ATRAC_STATUS_STREAMED_LOOP_FROM_END
      } else {
        info.state = ATRAC_STATUS_STREAMED_LOOP_WITH_TRAILER
        loopEnd =
          atrac_ComputeLoopEndFileOffset(info, loopEnd) - info.dataOff + 1
        if (loopEnd < info.streamDataByte) {
          info.streamDataByte = loopEnd
        }
        info.secondStreamOff = 0
        info.secondBuffer = 0
        info.secondBufferByte = 0
      }
    } else {
      info.state =
        readSize >>> 0 >= info.fileDataEnd >>> 0
          ? ATRAC_STATUS_ALL_DATA_LOADED
          : ATRAC_STATUS_HALFWAY_BUFFER
    }
    return 0
  }

  function atrac_InitContextFromTrackInfo(
    context,
    info,
    track,
    bufferAddr,
    readSize,
    bufferSize
  ) {
    var numChunks
    var retval
    var i
    // The frame size comes from the file, and it's divided by below.
    if (track.blockAlign <= 0) {
      return SCE_ERROR_ATRAC_BAD_CODEC_PARAMS
    }
    info.numChan = track.numChans
    info.firstValidSample = info.SkipSamples() + track.firstSampleOffset
    info.sampleSize = track.blockAlign
    atrac_InitLengthAndLoop(info, track)
    info.streamDataByte = readSize - track.dataOff
    info.buffer = bufferAddr
    info.curFileOff = track.dataOff
    info.dataOff = track.dataOff
    info.fileDataEnd = track.waveDataSize + track.dataOff
    info.curBuffer = 0
    info.bufferByte = bufferSize
    info.streamOff = track.dataOff
    if (
      info.sampleSize > bufferSize >>> 0 ||
      info.loopEnd > info.endSample
    ) {
      return SCE_ERROR_ATRAC_BAD_CODEC_PARAMS
    }
    numChunks = info.endSample >> (0x100b - info.codec)
    if (imul(numChunks, info.sampleSize) >>> 0 >= track.waveDataSize >>> 0) {
      return SCE_ERROR_ATRAC_BAD_CODEC_PARAMS
    }
    retval = atrac_ComputeStateAndInitSecondBuffer(info, readSize, bufferSize)
    if (retval < 0) {
      return retval
    }
    if (info.codec !== PSP_CODEC_AT3) {
      Memory_Write_U8(track.sampleSizeMaybe, context + AUDIOCODEC_AT3P_formatByte1)
      Memory_Write_U32(0, context + AUDIOCODEC_AT3P_at3Related)
      Memory_Write_U8(track.tailFlag, context + AUDIOCODEC_AT3P_formatByte2)
      return 0
    }
    // The parameter of the hardware codec, as SetData of libatrac3plus.prx does.
    // The decoder here doesn't use it, but it's what the game sees.
    for (i = 4; i >= 0; i--) {
      if (
        g_at3BitrateMeta[i][0] === info.sampleSize &&
        g_at3BitrateMeta[i][1] === track.sampleSizeMaybe
      ) {
        Memory_Write_U32(g_at3BitrateMeta[i][2], context + AUDIOCODEC_AT3_param)
        break
      }
    }
    return 0
  }

  // What the methods below return besides their result.
  var atrac_SamplesNum = 0
  var atrac_finish = 0
  var atrac_remains = 0
  var atrac_skipCount = 0
  var atrac_writePtr = 0
  var atrac_bytesToWrite = 0
  var atrac_readFileOffset = 0
  // AtracResetBufferInfo: writePosPtr, writableBytes, minWriteBytes and filePos
  // of the first buffer and of the second one.
  var atrac_bufferInfo = new Int32Array(8)

  // Just the current decoded frame, to cut off the first part of it. Big enough
  // for any frame, in any channel count.
  var atrac_decodeTemp = new Int16Array(ATRAC3PLUS_MAX_SAMPLES * 2)
  var atrac_assembly = new Uint8Array(0x1000)

  function Atrac2(contextAddr, codecType) {
    // The rest is initialized in SetData.
    this.context_ = contextAddr
    this.info = new SceAtracIdInfo(contextAddr + 128)
    this.info.codec = codecType
    this.info.state = ATRAC_STATUS_NO_DATA
    this.info.curBuffer = 0
    this.outputChannels_ = 2
    this.setDataSkippedFrames_ = 0
    this.decoder_ = null
    // AtracSasStreamState. It is hidden state of sceSas, really.
    this.sas_bufPtr = [0, 0]
    this.sas_bufSize = [0, 0]
    this.sas_streamOffset = 0
    this.sas_curBuffer = 0
    this.sas_isStreaming = false
  }

  // From AtracBase, in AtracCtx.cpp. jointStereo only matters for ATRAC3.
  Atrac2.prototype.CreateDecoder = function (
    codecType,
    bytesPerFrame,
    channels,
    jointStereo
  ) {
    if (codecType === PSP_CODEC_AT3) {
      // The layout comes from the frame size and the joint stereo flag, as on
      // hardware. A mono decoder still fills both channels when the track says
      // stereo.
      this.decoder_ = CreateAtrac3Audio(
        Atrac3DecoderChannels(bytesPerFrame, jointStereo) || channels,
        bytesPerFrame,
        jointStereo
      )
    } else {
      this.decoder_ = CreateAtrac3PlusAudio(channels, bytesPerFrame)
    }
  }

  Atrac2.prototype.GetOutputChannels = function () {
    return this.outputChannels_
  }

  Atrac2.prototype.BufferState = function () {
    return this.info.state
  }

  Atrac2.prototype.RemainingFrames = function () {
    var info = this.info
    var writeFileOff
    switch (info.state) {
      case ATRAC_STATUS_UNINITIALIZED:
      case ATRAC_STATUS_NO_DATA:
        return 0
      case ATRAC_STATUS_ALL_DATA_LOADED:
        return PSP_ATRAC_ALLDATA_IS_ON_MEMORY
      case ATRAC_STATUS_HALFWAY_BUFFER:
        writeFileOff = info.dataOff + info.streamDataByte
        if (info.curFileOff < writeFileOff) {
          return Math.max(
            0,
            (((writeFileOff - info.curFileOff) / info.sampleSize) | 0) -
              info.numSkipFrames
          )
        }
        return 0
      case ATRAC_STATUS_STREAMED_WITHOUT_LOOP:
        return atrac_ComputeRemainFrameStream(info)
      case ATRAC_STATUS_STREAMED_LOOP_FROM_END:
        return atrac_ComputeRemainFrameLooped(info)
      case ATRAC_STATUS_STREAMED_LOOP_WITH_TRAILER:
        // Before the tail it is as if looped, and there as if not.
        return info.decodePos <= info.loopEnd
          ? atrac_ComputeRemainFrameLooped(info)
          : atrac_ComputeRemainFrameStream(info)
      default:
        return SCE_ERROR_ATRAC_BAD_ATRACID
    }
  }

  Atrac2.prototype.ResetPlayPosition = function (
    seekPos,
    bytesWrittenFirstBuf,
    bytesWrittenSecondBuf
  ) {
    var info = this.info
    var result
    atrac_skipCount = 0
    if (
      info.state === ATRAC_STATUS_STREAMED_LOOP_WITH_TRAILER &&
      info.secondBufferByte === 0
    ) {
      return SCE_ERROR_ATRAC_SECOND_BUFFER_NEEDED
    }
    seekPos = (seekPos + info.firstValidSample) | 0
    if (seekPos >>> 0 > info.endSample >>> 0) {
      return SCE_ERROR_ATRAC_BAD_SAMPLE
    }
    result = this.ResetPlayPositionInternal(
      seekPos,
      bytesWrittenFirstBuf,
      bytesWrittenSecondBuf
    )
    return result >= 0 ? this.SkipFrames() : result
  }

  Atrac2.prototype.ResetPlayPositionInternal = function (
    seekPos,
    bytesWrittenFirstBuf,
    bytesWrittenSecondBuf
  ) {
    var info = this.info
    var bufferInfo = atrac_bufferInfo
    var loopEndFileOffset
    var secondBufferSizeRounded
    // The same calculation as before, to check the input.
    this.GetResetBufferInfoInternal(seekPos)
    if (
      bytesWrittenFirstBuf >>> 0 < bufferInfo[2] >>> 0 ||
      bytesWrittenFirstBuf >>> 0 > bufferInfo[1] >>> 0
    ) {
      return SCE_ERROR_ATRAC_BAD_FIRST_RESET_SIZE
    }
    if (
      bytesWrittenSecondBuf >>> 0 < bufferInfo[6] >>> 0 ||
      bytesWrittenSecondBuf >>> 0 > bufferInfo[5] >>> 0
    ) {
      return SCE_ERROR_ATRAC_BAD_SECOND_RESET_SIZE
    }

    info.decodePos = seekPos
    info.numSkipFrames = atrac_ComputeSkipFrames(info, seekPos)
    info.loopNum = 0
    info.curFileOff = atrac_ComputeFileOffset(info, seekPos)
    // Testing shows it.
    Memory_Write_U32(0x20b, this.context_ + AUDIOCODEC_err)

    switch (info.state) {
      case ATRAC_STATUS_HALFWAY_BUFFER:
        info.streamDataByte += bytesWrittenFirstBuf
        if (info.dataOff + info.streamDataByte >= info.fileDataEnd) {
          info.state = ATRAC_STATUS_ALL_DATA_LOADED
        }
        break
      case ATRAC_STATUS_STREAMED_WITHOUT_LOOP:
      case ATRAC_STATUS_STREAMED_LOOP_FROM_END:
        // The bytes that were written are the stream data, no math needed.
        info.streamDataByte = bytesWrittenFirstBuf
        info.curBuffer = 0
        info.streamOff = 0
        break
      case ATRAC_STATUS_STREAMED_LOOP_WITH_TRAILER:
        loopEndFileOffset = atrac_ComputeLoopEndFileOffset(info, info.loopEnd)
        secondBufferSizeRounded = RoundDownToMultiple(
          info.secondBufferByte,
          info.sampleSize
        )
        if (info.curFileOff < loopEndFileOffset) {
          info.streamDataByte = bytesWrittenFirstBuf
          info.curBuffer = 0
          info.streamOff = 0
        } else if (
          info.curFileOff <
          loopEndFileOffset + secondBufferSizeRounded
        ) {
          info.streamDataByte =
            loopEndFileOffset +
            secondBufferSizeRounded -
            info.curFileOff +
            bytesWrittenFirstBuf
          info.curBuffer = 1
          info.secondStreamOff = info.curFileOff - loopEndFileOffset
        } else {
          info.streamDataByte = bytesWrittenFirstBuf
          info.curBuffer = 2 // It will switch back to 0 at once.
          info.streamOff = 0
        }
        break
    }
    return 0
  }

  // This is basically sceAtracGetBufferInfoForResetting. The result is in
  // atrac_bufferInfo, undefined if there is no result.
  Atrac2.prototype.GetBufferInfoForResetting = function (seekPos, bufferInfoAddr) {
    var info = this.info
    var i
    atrac_skipCount = 0
    if (
      info.state === ATRAC_STATUS_STREAMED_LOOP_WITH_TRAILER &&
      info.secondBufferByte === 0
    ) {
      return SCE_ERROR_ATRAC_SECOND_BUFFER_NEEDED
    }
    seekPos = (seekPos + info.firstValidSample) | 0
    if (seekPos >>> 0 > info.endSample >>> 0) {
      return SCE_ERROR_ATRAC_BAD_SAMPLE
    }
    this.GetResetBufferInfoInternal(seekPos)
    for (i = 0; i < 8; i++) {
      Memory_Write_U32(atrac_bufferInfo[i], bufferInfoAddr + i * 4)
    }
    // Yes, this happens here! If there are any frames to skip, they get skipped,
    // even though this looks like a function that shouldn't change the state.
    return this.SkipFrames()
  }

  Atrac2.prototype.GetResetBufferInfoInternal = function (seekPos) {
    var info = this.info
    var bufferInfo = atrac_bufferInfo
    var sampleSize = info.sampleSize
    var writableBytes = 0
    var minWriteBytes = 0
    var filePos = 0
    var writePosPtr = info.buffer
    var bufferEnd = 0
    var streamPos
    var loopEndFileOffset
    var skipBytes
    var secondBufferEnd
    var remaining
    var endOffset

    switch (info.state) {
      case ATRAC_STATUS_HALFWAY_BUFFER:
        // The missing part of the buffer.
        streamPos = info.dataOff + info.streamDataByte
        writePosPtr += streamPos
        writableBytes = info.fileDataEnd - streamPos
        filePos = streamPos
        minWriteBytes = Math.max(
          0,
          info.dataOff +
            (((seekPos / info.SamplesPerFrame()) | 0) + 1) * sampleSize -
            streamPos
        )
        break
      case ATRAC_STATUS_STREAMED_WITHOUT_LOOP:
      case ATRAC_STATUS_STREAMED_LOOP_FROM_END:
        filePos = atrac_ComputeFileOffset(info, seekPos)
        bufferEnd = RoundDownToMultiple(info.bufferByte >>> 0, sampleSize)
        writableBytes = Math.min(info.fileDataEnd - filePos, bufferEnd)
        minWriteBytes = (atrac_ComputeSkipFrames(info, seekPos) + 1) * sampleSize
        break
      case ATRAC_STATUS_STREAMED_LOOP_WITH_TRAILER:
        // As usual, with the second buffer things get complicated.
        filePos = atrac_ComputeFileOffset(info, seekPos)
        loopEndFileOffset =
          atrac_ComputeLoopEndFileOffset(info, info.loopEnd) - 1
        bufferEnd = RoundDownToMultiple(info.bufferByte >>> 0, sampleSize)
        skipBytes = (atrac_ComputeSkipFrames(info, seekPos) + 1) * sampleSize
        secondBufferEnd = RoundDownToMultiple(
          info.secondBufferByte >>> 0,
          sampleSize
        )
        if (filePos < loopEndFileOffset) {
          remaining = loopEndFileOffset - filePos + 1
          writableBytes = Math.min(bufferEnd, remaining)
          minWriteBytes = Math.min(skipBytes, remaining)
        } else if (loopEndFileOffset + secondBufferEnd <= filePos) {
          writableBytes = Math.min(info.fileDataEnd - filePos, bufferEnd)
          minWriteBytes = skipBytes
        } else if (
          loopEndFileOffset + info.secondBufferByte + 1 <
          info.fileDataEnd
        ) {
          endOffset = loopEndFileOffset + secondBufferEnd + 1
          writableBytes = Math.min(info.fileDataEnd - endOffset, bufferEnd)
          minWriteBytes = Math.max(0, filePos + skipBytes - endOffset)
          filePos = endOffset
        } else {
          filePos = 0
        }
        break
    }
    bufferInfo[0] = writePosPtr
    bufferInfo[1] = writableBytes
    bufferInfo[2] = minWriteBytes
    bufferInfo[3] = filePos
    // Reset never needs a write in the second buffer, since the loop is in a
    // fixed place. Its writePosPtr is that of the first one, weirdly.
    bufferInfo[4] = info.buffer
    bufferInfo[5] = 0
    bufferInfo[6] = 0
    bufferInfo[7] = 0
  }

  Atrac2.prototype.SetLoopNum = function (loopNum) {
    if (this.info.loopEnd <= 0) {
      return SCE_ERROR_ATRAC_NO_LOOP_INFORMATION
    }
    this.info.loopNum = loopNum
    return 0
  }

  Atrac2.prototype.LoopStatus = function () {
    var info = this.info
    if (info.loopEnd === 0) {
      return 0
    }
    if (info.loopNum !== 0) {
      return 1
    }
    return info.decodePos <= info.loopEnd ? 1 : 0
  }

  Atrac2.prototype.GetNextSamples = function () {
    var info = this.info
    var mask = info.SamplesFrameMask()
    var remainder = Math.max(0, (info.decodePos | mask) - info.endSample)
    return Math.max(
      0,
      info.SamplesPerFrame() - ((info.decodePos & mask) + remainder)
    )
  }

  Atrac2.prototype.AddStreamData = function (bytesToAdd) {
    var info = this.info
    var newFileOffset
    // bytesToAdd might not be a whole number of frames.
    if (info.state === ATRAC_STATUS_HALFWAY_BUFFER) {
      newFileOffset = (info.streamDataByte + info.dataOff + bytesToAdd) | 0
      if (newFileOffset === info.fileDataEnd) {
        info.state = ATRAC_STATUS_ALL_DATA_LOADED
      } else if (newFileOffset > info.fileDataEnd) {
        return SCE_ERROR_ATRAC_ADD_DATA_IS_TOO_BIG
      }
    }
    info.streamDataByte += bytesToAdd
    return 0
  }

  function atrac_ComputeLoopedStreamWritableBytes(
    info,
    loopStartFileOffset,
    loopEndFileOffset
  ) {
    var writeOffset = info.curFileOff + info.streamDataByte
    var loopLength
    if (writeOffset >= loopEndFileOffset) {
      loopLength = loopEndFileOffset - loopStartFileOffset
      return loopLength - ((writeOffset - loopEndFileOffset) % loopLength)
    }
    return loopEndFileOffset - writeOffset
  }

  function atrac_IncrementAndLoop(curOffset, increment, loopStart, loopEnd) {
    var sum = curOffset + increment
    if (sum >= loopEnd) {
      return loopStart + ((sum - loopEnd) % (loopEnd - loopStart))
    }
    return sum
  }

  function atrac_WrapAroundRoundedBufferSize(
    offset,
    bufferSize,
    addend,
    grainSize
  ) {
    var sum = offset + addend
    bufferSize = RoundDownToMultipleWithOffset(offset, bufferSize, grainSize)
    return bufferSize <= sum ? sum - bufferSize : sum
  }

  // Streaming data info. This really is the core logic of sceAtrac.
  function atrac_ComputeStreamBufferDataInfo(info) {
    var sampleSize = info.sampleSize
    var streamOff = info.curBuffer !== 1 ? info.streamOff : 0
    var spaceUsed = atrac_ComputeSpaceUsed(info)
    var spaceLeftAfterStreamOff = RoundDownToMultipleWithOffset(
      streamOff,
      info.bufferByte,
      sampleSize
    )
    var streamPos = streamOff + spaceUsed
    var streamFileOff = info.curFileOff + info.streamDataByte
    var spaceLeftInBuffer
    var loopStartFileOffset
    var loopEndFileOffset
    if (streamPos >= spaceLeftAfterStreamOff) {
      spaceLeftInBuffer = spaceLeftAfterStreamOff - spaceUsed
    } else {
      spaceLeftInBuffer = spaceLeftAfterStreamOff - streamPos
    }
    // Most likely, the file was truncated.
    spaceLeftInBuffer = Math.max(0, spaceLeftInBuffer)

    if (
      info.state === ATRAC_STATUS_STREAMED_LOOP_FROM_END ||
      (info.state === ATRAC_STATUS_STREAMED_LOOP_WITH_TRAILER &&
        info.decodePos <= info.loopEnd)
    ) {
      loopStartFileOffset = atrac_ComputeFileOffset(info, info.loopStart)
      loopEndFileOffset = atrac_ComputeLoopEndFileOffset(info, info.loopEnd)
      atrac_bytesToWrite = Math.min(
        atrac_ComputeLoopedStreamWritableBytes(
          info,
          loopStartFileOffset,
          loopEndFileOffset
        ),
        spaceLeftInBuffer
      )
      atrac_readFileOffset = atrac_IncrementAndLoop(
        info.curFileOff,
        info.streamDataByte,
        loopStartFileOffset,
        loopEndFileOffset
      )
    } else {
      atrac_bytesToWrite = Math.min(
        Math.max(info.fileDataEnd - streamFileOff, 0),
        spaceLeftInBuffer
      )
      if (streamFileOff < info.fileDataEnd) {
        atrac_readFileOffset = streamFileOff
      } else {
        atrac_readFileOffset = 0
        if (info.state === ATRAC_STATUS_STREAMED_WITHOUT_LOOP) {
          atrac_writePtr = info.buffer
          return
        }
      }
      if (
        info.state === ATRAC_STATUS_STREAMED_LOOP_WITH_TRAILER &&
        info.curBuffer === 1
      ) {
        atrac_writePtr =
          info.buffer +
          atrac_WrapAroundRoundedBufferSize(
            0,
            info.bufferByte,
            spaceUsed,
            sampleSize
          )
        return
      }
    }
    atrac_writePtr =
      info.buffer +
      atrac_WrapAroundRoundedBufferSize(
        info.streamOff,
        info.bufferByte,
        info.streamDataByte,
        sampleSize
      )
  }

  // The result is in atrac_writePtr, atrac_bytesToWrite and atrac_readFileOffset.
  Atrac2.prototype.GetStreamDataInfo = function () {
    var info = this.info
    var fileOffset
    switch (info.state) {
      case ATRAC_STATUS_ALL_DATA_LOADED:
        atrac_writePtr = info.buffer
        atrac_bytesToWrite = 0
        atrac_readFileOffset = 0
        break
      case ATRAC_STATUS_HALFWAY_BUFFER:
        // Just ask for the rest of the data: the file is at the start of the
        // buffer.
        fileOffset = info.dataOff + info.streamDataByte
        atrac_writePtr = info.buffer + fileOffset
        atrac_bytesToWrite = info.fileDataEnd - fileOffset
        atrac_readFileOffset = fileOffset
        break
      default:
        atrac_ComputeStreamBufferDataInfo(info)
    }
  }

  // outbuf is an Int16Array, or null to skip the data. The result is also in
  // atrac_SamplesNum, atrac_finish and atrac_remains.
  Atrac2.prototype.DecodeData = function (outbuf, outbufAddr) {
    var tries = this.info.numSkipFrames + 1
    var result
    var i
    for (i = 0; i < tries; i++) {
      result = this.DecodeInternal(outbuf, outbufAddr)
      if (result !== 0) {
        atrac_SamplesNum = 0
        return result
      }
    }
    atrac_remains = this.RemainingFrames()
    return 0
  }

  Atrac2.prototype.DecodeInternal = function (outbuf, outbufAddr) {
    var info = this.info
    var sampleSize = info.sampleSize
    var streaming = (info.state & ATRAC_STATUS_STREAMED_MASK) !== 0
    var channels = this.outputChannels_
    var samplesToDecode = this.GetNextSamples()
    var nextFileOff = info.curFileOff + sampleSize
    var secondBuffer
    var inAddr
    var outPtr
    var start
    var count
    var i

    if (nextFileOff > info.fileDataEnd || info.decodePos > info.endSample) {
      atrac_finish = 1
      return SCE_ERROR_ATRAC_ALL_DATA_DECODED
    }
    if (
      (streaming && info.streamDataByte < sampleSize) ||
      (info.state === ATRAC_STATUS_HALFWAY_BUFFER &&
        info.dataOff + info.streamDataByte < nextFileOff)
    ) {
      atrac_finish = 0
      return SCE_ERROR_ATRAC_BUFFER_IS_EMPTY
    }

    if (!streaming) {
      inAddr = info.buffer + info.curFileOff
    } else {
      secondBuffer = (info.curBuffer & 1) !== 0
      inAddr = secondBuffer
        ? info.secondBuffer + info.secondStreamOff
        : info.buffer + info.streamOff
    }

    // The codec of the context can be changed after SetData, so what counts is
    // what the decoder writes.
    count =
      this.decoder_.GetAudioType() === PSP_CODEC_AT3PLUS
        ? ATRAC3PLUS_MAX_SAMPLES
        : ATRAC3_MAX_SAMPLES
    outPtr = samplesToDecode !== count ? atrac_decodeTemp : outbuf

    Memory_Write_U32(inAddr, this.context_ + AUDIOCODEC_inBuf)
    Memory_Write_U32(outbufAddr, this.context_ + AUDIOCODEC_outBuf)

    if (sampleSize === 0 || !Memory_IsValidRange(inAddr, sampleSize)) {
      ERROR_LOG("Atrac", "DecodeInternal: Bad inAddr %08x", inAddr)
      return SCE_ERROR_ATRAC_API_FAIL
    }

    if (
      !this.decoder_.Decode(
        HEAPU8,
        Memory_Offset(inAddr),
        sampleSize,
        channels,
        outPtr,
        0
      )
    ) {
      atrac_finish = 0
      // It varies with the problem, but the right values are not known.
      Memory_Write_U32(0x20b, this.context_ + AUDIOCODEC_err)
      return SCE_ERROR_ATRAC_API_FAIL
    }
    Memory_Write_U32(0, this.context_ + AUDIOCODEC_err)

    info.curFileOff += sampleSize

    if (info.numSkipFrames === 0) {
      atrac_SamplesNum = samplesToDecode
      if (info.endSample < info.decodePos + samplesToDecode) {
        atrac_finish = info.loopNum === 0 ? 1 : 0
      } else {
        atrac_finish = 0
      }
      if (outPtr === atrac_decodeTemp && samplesToDecode !== 0 && outbuf) {
        // The decoded frame starts at the frame boundary: after a seek or loop to
        // the middle of a frame, go ahead to decodePos.
        start = info.decodePos & info.SamplesFrameMask()
        count =
          Math.min(samplesToDecode, ATRAC3PLUS_MAX_SAMPLES - start) * channels
        start *= channels
        for (i = 0; i < count; i++) {
          outbuf[i] = atrac_decodeTemp[start + i]
        }
      }
      info.decodePos += samplesToDecode
      if (
        info.loopEnd !== 0 &&
        info.loopNum !== 0 &&
        info.decodePos > info.loopEnd
      ) {
        info.curFileOff = atrac_ComputeFileOffset(info, info.loopStart)
        info.numSkipFrames = atrac_ComputeSkipFrames(info, info.loopStart)
        info.decodePos = info.loopStart
        if (info.loopNum > 0) {
          info.loopNum--
        }
      }
    } else {
      info.numSkipFrames--
    }

    if (streaming) {
      this.AdvanceStream(info, sampleSize)
    }
    return 0
  }

  // JS: the end of DecodeInternal, what is special of the streaming.
  Atrac2.prototype.AdvanceStream = function (info, sampleSize) {
    var nextStreamOff
    var copyLen
    var copySrc
    info.streamDataByte -= sampleSize
    if (info.curBuffer === 1) {
      nextStreamOff = info.secondStreamOff + sampleSize
      if (info.secondBufferByte < nextStreamOff + sampleSize) {
        // The second buffer ran out.
        info.streamOff = 0
        info.secondStreamOff = 0
        info.curBuffer = 2
      } else {
        info.secondStreamOff = nextStreamOff
      }
      return
    }
    // The main buffer, which wraps around the end.
    nextStreamOff = info.streamOff + sampleSize
    info.streamOff =
      nextStreamOff + sampleSize > info.bufferByte ? 0 : nextStreamOff
    // Done with the final loop, and at the loop point: on to the second buffer.
    if (
      info.state === ATRAC_STATUS_STREAMED_LOOP_WITH_TRAILER &&
      info.curBuffer === 0 &&
      (info.loopEnd === 0 ||
        (info.loopNum === 0 && info.loopEnd < info.decodePos)) &&
      info.curFileOff >= atrac_ComputeLoopEndFileOffset(info, info.loopEnd)
    ) {
      info.curBuffer = 1
      info.streamDataByte = info.secondBufferByte
      info.secondStreamOff = 0
      // The last partial packet of the second buffer goes back to the start of
      // the main one.
      copyLen = (info.secondBufferByte >>> 0) % sampleSize
      copySrc = info.secondBuffer + info.secondBufferByte - copyLen
      copyLen = Math.min(copyLen, info.bufferByte >>> 0)
      if (
        Memory_IsValidRange(info.buffer, copyLen) &&
        Memory_IsValidRange(copySrc, copyLen)
      ) {
        Memory_Memcpy(info.buffer, copySrc, copyLen)
      }
    }
  }

  Atrac2.prototype.SetData = function (
    track,
    bufferAddr,
    readSize,
    bufferSize,
    fileSize,
    outputChannels,
    isAA3
  ) {
    var info = this.info
    var trackInfo = new TrackInfo()
    var jointStereo = track.jointStereo !== 0
    var retval
    if (Memory_IsValidAddress(bufferAddr)) {
      // Games can abuse bufferSize, so it can't be checked.
      readSize = Memory_ValidSize(bufferAddr, readSize)
      retval = isAA3
        ? ParseAA3(Memory_Offset(bufferAddr), readSize, fileSize, trackInfo)
        : ParseWaveAT3(Memory_Offset(bufferAddr), readSize, trackInfo)
      if (retval < 0) {
        ERROR_LOG("Atrac", "Atrac2::SetData: bad header: %08x", retval)
        return retval
      }
    }
    retval = atrac_InitContextFromTrackInfo(
      this.context_,
      info,
      trackInfo,
      bufferAddr,
      readSize,
      bufferSize
    )
    if (retval < 0) {
      ERROR_LOG("Atrac", "Atrac2::SetData: bad track: %08x", retval)
      return retval
    }
    this.CreateDecoder(info.codec, info.sampleSize, info.numChan, jointStereo)
    this.outputChannels_ = outputChannels
    INFO_LOG(
      "Atrac",
      "SetData: codec %04x, %d channels, %d bytes per frame, state %d",
      info.codec,
      info.numChan,
      info.sampleSize,
      info.state
    )
    retval = this.SkipFrames()
    this.setDataSkippedFrames_ = atrac_skipCount
    this.WrapLastPacket()
    return retval
  }

  // When streaming, the partial packet at the end of the buffer goes to its start.
  Atrac2.prototype.WrapLastPacket = function () {
    var info = this.info
    var distanceToEnd
    var copyStart
    if ((info.state & ATRAC_STATUS_STREAMED_MASK) === 0) {
      return
    }
    distanceToEnd = RoundDownToMultiple(
      info.bufferByte - info.streamOff,
      info.sampleSize
    )
    if (info.streamDataByte < distanceToEnd) {
      // There's space left without wrapping. Something zeroes some bytes, though.
      Memory_Memset(info.buffer, 0, 128)
    } else {
      copyStart = info.streamOff + distanceToEnd
      Memory_Memcpy(
        info.buffer,
        info.buffer + copyStart,
        info.bufferByte - copyStart
      )
    }
  }

  // The number of frames it decoded is in atrac_skipCount.
  Atrac2.prototype.SkipFrames = function () {
    var retval
    atrac_skipCount = 0
    while (this.info.numSkipFrames !== 0) {
      retval = this.DecodeInternal(null, 0)
      if (retval !== 0) {
        if (retval === SCE_ERROR_ATRAC_API_FAIL) {
          WARN_LOG("Atrac", "Failed during skip-frame, ignoring")
          atrac_skipCount++
        }
        return retval
      }
      atrac_skipCount++
    }
    return 0
  }

  Atrac2.prototype.SetSecondBuffer = function (secondBuffer, secondBufferSize) {
    var info = this.info
    secondBufferSize = secondBufferSize | 0
    if (
      info.sampleSize * 3 > secondBufferSize &&
      info.fileDataEnd - atrac_ComputeLoopEndFileOffset(info, info.loopEnd) >
        secondBufferSize
    ) {
      return SCE_ERROR_ATRAC_SIZE_TOO_SMALL
    }
    if (info.state !== ATRAC_STATUS_STREAMED_LOOP_WITH_TRAILER) {
      return SCE_ERROR_ATRAC_SECOND_BUFFER_NOT_NEEDED
    }
    info.secondBuffer = secondBuffer
    info.secondBufferByte = secondBufferSize
    info.secondStreamOff = 0
    return 0
  }

  Atrac2.prototype.InitLowLevel = function (
    encodedChannels,
    outputChannels,
    bytesPerFrame,
    codecType
  ) {
    var info = this.info
    info.codec = codecType
    info.numChan = encodedChannels
    this.outputChannels_ = outputChannels
    info.sampleSize = bytesPerFrame
    info.dataOff = 0
    info.decodePos = 0
    info.state = ATRAC_STATUS_LOW_LEVEL
    // There's no track header here, so go by the bitrate.
    this.CreateDecoder(
      codecType,
      info.sampleSize,
      info.numChan,
      IsAtrac3StreamJointStereo(codecType, info.sampleSize, info.numChan)
    )
  }

  Atrac2.prototype.CheckForSas = function () {
    var info = this.info
    this.sas_isStreaming = info.fileDataEnd > info.bufferByte
  }

  Atrac2.prototype.EnqueueForSas = function (address, size) {
    var info = this.info
    // The new buffer is for the next decode that needs more data. It has to be
    // asking for one.
    if (info.secondBuffer !== -1) {
      return SCE_SAS_ERROR_ATRAC3_ALREADY_QUEUED
    }
    // A zero address marks the end of the stream.
    info.secondBuffer = address
    info.secondBufferByte = size
    return 0
  }

  // Completely different streaming setup! dstData is an Int16Array: one channel.
  // Returns the samples written, and atrac_finish is 1 at the end.
  Atrac2.prototype.DecodeForSas = function (dstData) {
    var info = this.info
    var decoder = this.decoder_
    var sampleSize = info.sampleSize
    var cur = this.sas_curBuffer
    var skip = 0
    var samplesPerFrame
    var srcAddr
    var samples
    var part1Size
    var part2Size
    var result
    var i

    if (info.buffer !== 0) {
      // The first frame: the buffer is the current one of the stream.
      skip = info.firstValidSample
      cur = 0
      this.sas_curBuffer = 0
      this.sas_bufPtr[0] = info.buffer
      this.sas_bufSize[0] = info.bufferByte - info.streamOff
      this.sas_streamOffset = 0
      info.buffer = 0 // yes, this happens.
    }

    if (this.sas_streamOffset + sampleSize <= this.sas_bufSize[cur]) {
      srcAddr = Memory_Offset(this.sas_bufPtr[cur] + this.sas_streamOffset)
      result = true
      // The ME decodes the first frame once more for every whole frame in
      // firstValidSample, then drops the remaining samples from the output.
      samplesPerFrame = info.SamplesPerFrame()
      while (result && skip > samplesPerFrame) {
        result = decoder.Decode(HEAPU8, srcAddr, sampleSize, 1, dstData, 0)
        skip -= samplesPerFrame
      }
      if (result) {
        result = decoder.Decode(HEAPU8, srcAddr, sampleSize, 1, dstData, 0)
      }
      this.sas_streamOffset += decoder.inbytesConsumed
      if (!result) {
        // The ME ends the voice on a frame it can't decode.
        atrac_finish = 1
        return 0
      }
      samples = decoder.outSamples
      if (skip > 0) {
        skip = Math.min(skip, samples)
        samples -= skip
        for (i = 0; i < samples; i++) {
          dstData[i] = dstData[i + skip]
        }
      }
      return samples
    }

    if (!this.sas_isStreaming || sampleSize > 1000) {
      atrac_finish = 1
      return 0
    }

    // The packet spans two buffers, and is put together. The game can shrink the
    // buffer, so keep both parts in bounds.
    part1Size = Math.min(
      Math.max(this.sas_bufSize[cur] - this.sas_streamOffset, 0),
      sampleSize
    )
    part2Size = sampleSize - part1Size
    if (part1Size > 0) {
      srcAddr = this.sas_bufPtr[cur] + this.sas_streamOffset
      if (!Memory_IsValidRange(srcAddr, part1Size)) {
        atrac_finish = 1
        return 0
      }
      atrac_assembly.set(Memory_GetBytes(srcAddr, part1Size))
    }

    // The ME doesn't look at fileDataEnd. The game ends the stream by
    // concatenating (0, 0), and until it queues something the voice outputs
    // silence and waits.
    if (info.secondBuffer === 0) {
      atrac_finish = 1
      return 0
    }
    if (info.secondBuffer < 0) {
      return 0
    }
    if (
      info.secondBufferByte < part2Size ||
      info.secondBuffer === this.sas_bufPtr[cur]
    ) {
      atrac_finish = 1
      return 0
    }

    // Switch to the other buffer, and ask for the next one.
    cur ^= 1
    this.sas_curBuffer = cur
    this.sas_bufPtr[cur] = info.secondBuffer
    this.sas_bufSize[cur] = info.secondBufferByte
    this.sas_streamOffset = part2Size
    info.secondBuffer = -1

    atrac_assembly.set(
      Memory_GetBytes(this.sas_bufPtr[cur], part2Size),
      part1Size
    )
    if (!decoder.Decode(atrac_assembly, 0, sampleSize, 1, dstData, 0)) {
      atrac_finish = 1
      return 0
    }
    return decoder.outSamples
  }

  // sceAtrac.cpp
  function AtracFrameUs(atrac) {
    var info = atrac.info
    return AudioCodecDecodeUs(info.codec, info.numChan, info.sampleSize)
  }

  // The Media Engine decodes while the caller waits. Setting data decodes the
  // frames before the first sample, so it costs a decoder setup and those frames.
  function AtracSetDataDelay(atrac) {
    return MEScheduleJob(
      PowerScaleFromDefaultClock(
        AudioCodecInitUs(atrac.info.codec, atrac.info.numChan === 1) +
          atrac.setDataSkippedFrames_ * AtracFrameUs(atrac)
      )
    )
  }

  // SetData fails with API_FAIL when the first frame doesn't decode. Unlike the
  // other errors, that comes after trying the frame on the ME.
  function AtracSetDataError(ret, track) {
    if (ret !== SCE_ERROR_ATRAC_API_FAIL) {
      return ret
    }
    return hleDelayResult(
      ret,
      "atrac set data",
      MEScheduleJob(
        PowerScaleFromDefaultClock(
          AudioCodecInitUs(track.codecType, track.channels === 1) +
            (track.codecType === PSP_CODEC_AT3PLUS ? 214 : 169)
        )
      )
    )
  }

  function AtracDecodeDelay(atrac) {
    return MEScheduleJob(PowerScaleFromDefaultClock(AtracFrameUs(atrac)))
  }

  var atracInited = true
  var atracContexts = [null, null, null, null, null, null]
  var atracContextTypes = [0, 0, 0, 0, 0, 0]
  var g_atracMaxContexts = 6
  var g_atracBSS = 0

  // On a PSP the samples land in the output buffer when sceAtracDecodeData
  // returns, a frame decode later, and a game can still be playing out of that
  // memory in the meantime (Fired Up). So they are written just before the thread
  // wakes. { id, addr, data, count }: count is in 16 bit samples.
  var g_pendingOutput = []
  var g_pendingOutputFree = []
  var g_pendingOutputId = 0
  var g_atracOutputEvent = -1

  function AtracOutputEvent(userdata) {
    var pending
    var i
    for (i = 0; i < g_pendingOutput.length; i++) {
      pending = g_pendingOutput[i]
      if (pending.id === userdata) {
        if (Memory_IsValidRange(pending.addr, pending.count * 2)) {
          HEAP16.set(
            pending.data.subarray(0, pending.count),
            Memory_Offset(pending.addr) >> 1
          )
        }
        g_pendingOutput.splice(i, 1)
        g_pendingOutputFree.push(pending)
        return
      }
    }
  }

  function __AtracInit() {
    var i
    g_atracMaxContexts = 6
    g_atracBSS = 0
    atracInited = true
    for (i = 0; i < PSP_MAX_ATRAC_IDS; i++) {
      atracContexts[i] = null
    }
    g_pendingOutput = []
    g_atracOutputEvent = CoreTiming_RegisterEvent(
      "AtracOutput",
      AtracOutputEvent
    )
    // Start with 2 of each in this order.
    atracContextTypes = [
      PSP_CODEC_AT3PLUS,
      PSP_CODEC_AT3PLUS,
      PSP_CODEC_AT3,
      PSP_CODEC_AT3,
      0,
      0,
    ]
  }

  function __AtracShutdown() {
    var i
    g_pendingOutput = []
    for (i = 0; i < PSP_MAX_ATRAC_IDS; i++) {
      atracContexts[i] = null
    }
  }

  function __AtracNotifyLoadModule(version, crc, bssAddr, bssSize) {
    INFO_LOG(
      "Atrac",
      "Atrac module loaded: version %x, crc %x, bss: %x (%x bytes)",
      version,
      crc,
      bssAddr,
      bssSize
    )
    g_atracBSS = bssAddr
    g_atracMaxContexts = version <= 0x101 ? 4 : 6
    if (g_atracBSS) {
      Memory_Memset(g_atracBSS, 0, g_atracMaxContexts * ATRAC_CONTEXT_SIZE)
    }
  }

  function __AtracNotifyUnloadModule() {
    g_atracBSS = 0
    g_atracMaxContexts = 6
  }

  function getAtrac(atracID) {
    if (atracID < 0 || atracID >= PSP_MAX_ATRAC_IDS) {
      return null
    }
    return atracContexts[atracID]
  }

  function AllocAndRegisterAtrac(codecType) {
    var i
    if (g_atracBSS === 0) {
      i = kernelMemory.Alloc(
        PSP_MAX_ATRAC_IDS * ATRAC_CONTEXT_SIZE,
        false,
        "AtracCtx"
      )
      if (i === -1) {
        return SCE_ERROR_ATRAC_NO_ATRACID
      }
      g_atracBSS = i
      Memory_Memset(i, 0, PSP_MAX_ATRAC_IDS * ATRAC_CONTEXT_SIZE)
    }
    for (i = 0; i < g_atracMaxContexts; ++i) {
      if (atracContextTypes[i] === codecType && atracContexts[i] === null) {
        atracContexts[i] = new Atrac2(
          g_atracBSS + i * ATRAC_CONTEXT_SIZE,
          codecType
        )
        return i
      }
    }
    return SCE_ERROR_ATRAC_NO_ATRACID
  }

  function UnregisterAndDeleteAtrac(atracID) {
    if (getAtrac(atracID)) {
      atracContexts[atracID] = null
      return 0
    }
    return SCE_ERROR_ATRAC_BAD_ATRACID
  }

  // Really, allocate an Atrac context of a specific codec type. Useful to
  // initialize a context for low level decode.
  function sceAtracGetAtracID(codecType) {
    if (codecType !== PSP_CODEC_AT3 && codecType !== PSP_CODEC_AT3PLUS) {
      return SCE_ERROR_ATRAC_INVALID_CODECTYPE
    }
    return AllocAndRegisterAtrac(codecType)
  }

  function AtracValidateData(atrac) {
    if (!atrac) {
      return SCE_ERROR_ATRAC_BAD_ATRACID
    }
    return atrac.BufferState() === ATRAC_STATUS_NO_DATA
      ? SCE_ERROR_ATRAC_NO_DATA
      : 0
  }

  function AtracValidateManaged(atrac) {
    var err = AtracValidateData(atrac)
    if (err === 0) {
      if (atrac.BufferState() === ATRAC_STATUS_LOW_LEVEL) {
        return SCE_ERROR_ATRAC_IS_LOW_LEVEL
      }
      if (atrac.BufferState() === ATRAC_STATUS_FOR_SCESAS) {
        return SCE_ERROR_ATRAC_IS_FOR_SCESAS
      }
    }
    return err
  }

  function atrac_WriteIfValid(value, addr) {
    if (Memory_IsValidAddress(addr)) {
      Memory_Write_U32(value, addr)
    }
  }

  // More data is (or will be very soon) in the buffer, in the position that
  // sceAtracGetStreamDataInfo would indicate.
  function sceAtracAddStreamData(atracID, bytesToAdd) {
    var atrac = getAtrac(atracID)
    var err = AtracValidateManaged(atrac)
    if (err !== 0) {
      return err
    }
    if (atrac.BufferState() === ATRAC_STATUS_ALL_DATA_LOADED) {
      return SCE_ERROR_ATRAC_ALL_DATA_LOADED
    }
    return atrac.AddStreamData(bytesToAdd)
  }

  // outAddr being null is completely valid here, used to skip data.
  function sceAtracDecodeData(
    atracID,
    outAddr,
    numSamplesAddr,
    finishFlagAddr,
    remainAddr
  ) {
    var atrac = getAtrac(atracID)
    var err = AtracValidateData(atrac)
    var pending = null
    var ret
    var delay
    if (err !== 0) {
      return err
    }
    if (outAddr & 1) {
      return SCE_ERROR_ATRAC_BAD_ALIGNMENT
    }
    // A whole frame is written.
    if (
      outAddr !== 0 &&
      !Memory_IsValidRange(
        outAddr,
        atrac.GetOutputChannels() * 2 * atrac.info.SamplesPerFrame()
      )
    ) {
      return SCE_ERROR_ATRAC_SIZE_TOO_SMALL
    }
    if (outAddr !== 0) {
      pending = g_pendingOutputFree.pop() || {
        id: 0,
        addr: 0,
        data: new Int16Array(ATRAC3PLUS_MAX_SAMPLES * 2),
        count: 0,
      }
    }
    atrac_SamplesNum = 0
    atrac_finish = 0
    atrac_remains = 0
    ret = atrac.DecodeData(pending && pending.data, outAddr)
    if (
      ret !== SCE_ERROR_ATRAC_BAD_ATRACID &&
      ret !== SCE_ERROR_ATRAC_NO_DATA
    ) {
      atrac_WriteIfValid(atrac_SamplesNum, numSamplesAddr)
      atrac_WriteIfValid(atrac_finish, finishFlagAddr)
      // On error, no remaining frame value is written.
      if (ret === 0) {
        atrac_WriteIfValid(atrac_remains, remainAddr)
      }
    }
    if (ret !== 0 && ret !== SCE_ERROR_ATRAC_API_FAIL) {
      if (pending) {
        g_pendingOutputFree.push(pending)
      }
      return ret
    }
    delay = AtracDecodeDelay(atrac)
    if (pending) {
      if (atrac_SamplesNum !== 0) {
        pending.id = ++g_pendingOutputId
        pending.addr = outAddr
        pending.count = atrac.GetOutputChannels() * atrac_SamplesNum
        g_pendingOutput.push(pending)
        // Just ahead of the thread waking up.
        CoreTiming_ScheduleEvent(
          usToCycles(delay) - 1,
          g_atracOutputEvent,
          pending.id
        )
      } else {
        g_pendingOutputFree.push(pending)
      }
    }
    return hleDelayResult(ret, "atrac decode data", delay)
  }

  function sceAtracReleaseResources() {
    // This just calls sceAudioCodecReleaseEDRAM if any has been allocated.
    return 0
  }

  // What needs to be in the buffer to seek (or "reset"): games call it right
  // before sceAtracResetPlayPosition.
  function sceAtracGetBufferInfoForResetting(atracID, sample, bufferInfoAddr) {
    var atrac = getAtrac(atracID)
    var err = AtracValidateManaged(atrac)
    var ret
    if (err !== 0) {
      return err
    }
    if (!Memory_IsValidAddress(bufferInfoAddr)) {
      return SCE_KERNEL_ERROR_ILLEGAL_ADDR
    }
    ret = atrac.GetBufferInfoForResetting(sample, bufferInfoAddr)
    if (atrac_skipCount > 0) {
      return hleDelayResult(ret, "getreset_frameskip", 300)
    }
    return ret
  }

  // JS: the functions that only write a value of the context.
  function atrac_Get(atracID, addr, get) {
    var atrac = getAtrac(atracID)
    var err = AtracValidateData(atrac)
    if (err === 0) {
      atrac_WriteIfValid(get(atrac), addr)
    }
    return err
  }

  function sceAtracGetBitrate(atracID, outBitrateAddr) {
    return atrac_Get(atracID, outBitrateAddr, function (atrac) {
      return atrac.info.BitRate()
    })
  }

  function sceAtracGetChannel(atracID, channelAddr) {
    return atrac_Get(atracID, channelAddr, function (atrac) {
      return atrac.info.numChan
    })
  }

  function sceAtracGetLoopStatus(atracID, loopNumAddr, statusAddr) {
    atrac_Get(atracID, loopNumAddr, function (atrac) {
      return atrac.info.loopNum
    })
    return atrac_Get(atracID, statusAddr, function (atrac) {
      return atrac.LoopStatus()
    })
  }

  function sceAtracGetInternalErrorInfo(atracID, errorAddr) {
    return atrac_Get(atracID, errorAddr, function (atrac) {
      return Memory_Read_U32(atrac.context_ + AUDIOCODEC_err)
    })
  }

  function sceAtracGetMaxSample(atracID, maxSamplesAddr) {
    return atrac_Get(atracID, maxSamplesAddr, function (atrac) {
      return atrac.info.SamplesPerFrame()
    })
  }

  function sceAtracGetNextDecodePosition(atracID, outposAddr) {
    var atrac = getAtrac(atracID)
    var err = AtracValidateData(atrac)
    var info
    if (err !== 0) {
      return err
    }
    if (!Memory_IsValidAddress(outposAddr)) {
      return 0
    }
    info = atrac.info
    if (
      info.decodePos > info.endSample ||
      info.fileDataEnd - info.curFileOff < info.sampleSize
    ) {
      return SCE_ERROR_ATRAC_ALL_DATA_DECODED
    }
    Memory_Write_U32(info.decodePos - info.firstValidSample, outposAddr)
    return 0
  }

  function sceAtracGetNextSample(atracID, outNAddr) {
    return atrac_Get(atracID, outNAddr, function (atrac) {
      return atrac.GetNextSamples()
    })
  }

  // The number of frames in the buffer which can be decoded, or a negative number
  // when no more data is needed.
  function sceAtracGetRemainFrame(atracID, remainAddr) {
    var atrac = getAtrac(atracID)
    var err = AtracValidateManaged(atrac)
    if (err !== 0) {
      return err
    }
    if (!Memory_IsValidAddress(remainAddr)) {
      return SCE_KERNEL_ERROR_ILLEGAL_ADDR
    }
    Memory_Write_U32(atrac.RemainingFrames(), remainAddr)
    return 0
  }

  function sceAtracGetSecondBufferInfo(atracID, fileOffsetAddr, desiredSizeAddr) {
    var atrac = getAtrac(atracID)
    var err = AtracValidateManaged(atrac)
    var info
    var loopEndFileOffset
    if (err !== 0) {
      return err
    }
    if (
      !Memory_IsValidAddress(fileOffsetAddr) ||
      !Memory_IsValidAddress(desiredSizeAddr)
    ) {
      return SCE_KERNEL_ERROR_ILLEGAL_ADDR
    }
    info = atrac.info
    if (info.state !== ATRAC_STATUS_STREAMED_LOOP_WITH_TRAILER) {
      Memory_Write_U32(0, fileOffsetAddr)
      Memory_Write_U32(0, desiredSizeAddr)
      return SCE_ERROR_ATRAC_SECOND_BUFFER_NOT_NEEDED
    }
    loopEndFileOffset = atrac_ComputeLoopEndFileOffset(info, info.loopEnd)
    Memory_Write_U32(loopEndFileOffset, fileOffsetAddr)
    Memory_Write_U32(info.fileDataEnd - loopEndFileOffset, desiredSizeAddr)
    return 0
  }

  function sceAtracGetSoundSample(
    atracID,
    outEndSampleAddr,
    outLoopStartSampleAddr,
    outLoopEndSampleAddr
  ) {
    var atrac = getAtrac(atracID)
    var err = AtracValidateManaged(atrac)
    var info
    var first
    if (err !== 0) {
      return err
    }
    info = atrac.info
    first = info.firstValidSample
    atrac_WriteIfValid(info.endSample - first, outEndSampleAddr)
    atrac_WriteIfValid(
      info.loopEnd === 0 ? -1 : info.loopStart - first,
      outLoopStartSampleAddr
    )
    atrac_WriteIfValid(
      info.loopEnd === 0 ? -1 : info.loopEnd - first,
      outLoopEndSampleAddr
    )
    return 0
  }

  // Where the next data of the stream is read from, where it goes, and how many
  // bytes fit.
  function sceAtracGetStreamDataInfo(
    atracID,
    writePtrAddr,
    writableBytesAddr,
    readOffsetAddr
  ) {
    var atrac = getAtrac(atracID)
    var err = AtracValidateManaged(atrac)
    if (err !== 0) {
      return err
    }
    atrac.GetStreamDataInfo()
    atrac_WriteIfValid(atrac_writePtr, writePtrAddr)
    atrac_WriteIfValid(atrac_bytesToWrite, writableBytesAddr)
    atrac_WriteIfValid(atrac_readFileOffset, readOffsetAddr)
    return 0
  }

  function sceAtracReleaseAtracID(atracID) {
    var atrac = getAtrac(atracID)
    if (atrac && atrac.BufferState() === ATRAC_STATUS_FOR_SCESAS) {
      // Games set the state back before releasing an ID they used with SAS.
      return SCE_ERROR_ATRAC_BAD_ATRACID
    }
    return UnregisterAndDeleteAtrac(atracID)
  }

  // To seek (or "reset") to a position. The game must have added enough packets
  // to the buffer.
  function sceAtracResetPlayPosition(
    atracID,
    sample,
    bytesWrittenFirstBuf,
    bytesWrittenSecondBuf
  ) {
    var atrac = getAtrac(atracID)
    var err = AtracValidateManaged(atrac)
    var res
    if (err !== 0) {
      return err
    }
    res = atrac.ResetPlayPosition(
      sample,
      bytesWrittenFirstBuf,
      bytesWrittenSecondBuf
    )
    if (res < 0) {
      if (atrac_skipCount > 0) {
        return hleDelayResult(res, "reset play pos", 200)
      }
      return res
    }
    return hleDelayResult(res, "reset play pos", 3000)
  }

  // The track parsers read up to the size they're given, which the game picks.
  // It is limited by what's mapped, except for invalid pointers, so that those
  // are still reported as such.
  function GuestReadableSize(addr, size) {
    return Memory_IsValidAddress(addr)
      ? Memory_ValidSize(addr, size)
      : size >>> 0
  }

  // JS: the functions below that set data are all this one. channels is 1 for the
  // MOut functions, fileSize is only for AA3 (null otherwise).
  function atrac_SetData(
    atrac,
    atracID,
    track,
    buffer,
    readSize,
    bufferSize,
    channels,
    fileSize,
    reason
  ) {
    var getID = !atrac
    var ret
    if (getID) {
      atracID = AllocAndRegisterAtrac(track.codecType)
      if (atracID < 0) {
        return atracID
      }
      atrac = atracContexts[atracID]
    }
    ret = atrac.SetData(
      track,
      buffer,
      readSize,
      bufferSize,
      fileSize || 0,
      channels,
      fileSize !== null
    )
    if (ret < 0) {
      if (getID) {
        UnregisterAndDeleteAtrac(atracID)
      }
      return AtracSetDataError(ret, track)
    }
    return hleDelayResult(
      getID ? atracID : ret,
      reason,
      AtracSetDataDelay(atrac)
    )
  }

  function sceAtracSetHalfwayBuffer(atracID, buffer, readSize, bufferSize) {
    var atrac = getAtrac(atracID)
    var track = new AtracTrack()
    var ret
    if (!atrac) {
      return SCE_ERROR_ATRAC_BAD_ATRACID
    }
    if (readSize > bufferSize) {
      return SCE_ERROR_ATRAC_INCORRECT_READ_SIZE
    }
    ret = AnalyzeAtracTrack(buffer, GuestReadableSize(buffer, readSize), track)
    if (ret < 0) {
      return ret
    }
    if (track.codecType !== atracContextTypes[atracID]) {
      return SCE_ERROR_ATRAC_WRONG_CODECTYPE
    }
    return atrac_SetData(
      atrac,
      atracID,
      track,
      buffer,
      readSize,
      bufferSize,
      2,
      null,
      "atrac set data"
    )
  }

  function sceAtracSetSecondBuffer(atracID, secondBuffer, secondBufferSize) {
    var atrac = getAtrac(atracID)
    var err = AtracValidateManaged(atrac)
    if (err !== 0) {
      return err
    }
    return atrac.SetSecondBuffer(secondBuffer, secondBufferSize)
  }

  function sceAtracSetData(atracID, buffer, bufferSize) {
    return sceAtracSetHalfwayBuffer(atracID, buffer, bufferSize, bufferSize)
  }

  function sceAtracSetDataAndGetID(buffer, bufferSize) {
    // A large value happens in Tales of VS. It's impossible for it to be that big
    // anyway, so cap it.
    if ((bufferSize | 0) < 0) {
      bufferSize = 0x10000000
    }
    return sceAtracSetHalfwayBufferAndGetID(buffer, bufferSize, bufferSize)
  }

  function sceAtracSetHalfwayBufferAndGetID(buffer, readSize, bufferSize) {
    var track = new AtracTrack()
    var ret
    if (readSize > bufferSize) {
      return SCE_ERROR_ATRAC_INCORRECT_READ_SIZE
    }
    ret = AnalyzeAtracTrack(buffer, GuestReadableSize(buffer, readSize), track)
    if (ret < 0) {
      return ret
    }
    return atrac_SetData(
      null,
      -1,
      track,
      buffer,
      readSize,
      bufferSize,
      2,
      null,
      "atrac set data"
    )
  }

  function sceAtracStartEntry() {
    ERROR_LOG("Atrac", "UNIMPL sceAtracStartEntry()")
    return 0
  }

  function sceAtracSetLoopNum(atracID, loopNum) {
    var atrac = getAtrac(atracID)
    var err = AtracValidateData(atrac)
    return err !== 0 ? err : atrac.SetLoopNum(loopNum)
  }

  function sceAtracReinit(at3Count, at3plusCount) {
    var next = 0
    var space = g_atracMaxContexts
    var wasInited = atracInited
    var result
    var i
    for (i = 0; i < PSP_MAX_ATRAC_IDS; ++i) {
      if (atracContexts[i] !== null) {
        return SCE_KERNEL_ERROR_BUSY
      }
    }
    // Setting up the codec fails in an interrupt handler, while deinit still
    // works.
    if (!atracInited && (at3Count > 0 || at3plusCount > 0) && __IsInInterrupt()) {
      return SCE_AVCODEC_ERROR_INVALID_DATA
    }
    atracContextTypes = [0, 0, 0, 0, 0, 0]
    if (at3Count === 0 && at3plusCount === 0) {
      atracInited = false
      return hleDelayResult(0, "atrac reinit", 200)
    }
    // First, ATRAC3+. These IDs seem to cost double. Intentionally signed: 9999
    // tries to allocate, -1 does not.
    for (i = 0; i < at3plusCount; ++i) {
      space -= 2
      if (space >= 0) {
        atracContextTypes[next++] = PSP_CODEC_AT3PLUS
      }
    }
    for (i = 0; i < at3Count; ++i) {
      space -= 1
      if (space >= 0) {
        atracContextTypes[next++] = PSP_CODEC_AT3
      }
    }
    // Without enough space, it still initializes some, but returns an error.
    result = space >= 0 ? 0 : SCE_KERNEL_ERROR_OUT_OF_MEMORY
    atracInited = true
    if (wasInited || next === 0) {
      return result
    }
    return hleDelayResult(result, "atrac reinit", 400)
  }

  function sceAtracGetOutputChannel(atracID, outputChanPtr) {
    return atrac_Get(atracID, outputChanPtr, function (atrac) {
      return atrac.GetOutputChannels()
    })
  }

  function sceAtracIsSecondBufferNeeded(atracID) {
    var atrac = getAtrac(atracID)
    var err = AtracValidateManaged(atrac)
    if (err !== 0) {
      return err
    }
    // True whether the buffer is already set or not.
    return atrac.BufferState() === ATRAC_STATUS_STREAMED_LOOP_WITH_TRAILER
      ? 1
      : 0
  }

  function sceAtracSetMOutHalfwayBuffer(atracID, buffer, readSize, bufferSize) {
    var atrac = getAtrac(atracID)
    var track = new AtracTrack()
    var ret
    if (!atrac) {
      return SCE_ERROR_ATRAC_BAD_ATRACID
    }
    if (readSize > bufferSize) {
      return SCE_ERROR_ATRAC_INCORRECT_READ_SIZE
    }
    ret = AnalyzeAtracTrack(buffer, GuestReadableSize(buffer, readSize), track)
    if (ret < 0) {
      return ret
    }
    return atrac_SetData(
      atrac,
      atracID,
      track,
      buffer,
      readSize,
      bufferSize,
      1,
      null,
      "atrac set data mono"
    )
  }

  function sceAtracSetMOutData(atracID, buffer, bufferSize) {
    return sceAtracSetMOutHalfwayBuffer(atracID, buffer, bufferSize, bufferSize)
  }

  function sceAtracSetMOutDataAndGetID(buffer, bufferSize) {
    return sceAtracSetMOutHalfwayBufferAndGetID(buffer, bufferSize, bufferSize)
  }

  function sceAtracSetMOutHalfwayBufferAndGetID(buffer, readSize, bufferSize) {
    var track = new AtracTrack()
    var ret
    if (readSize > bufferSize) {
      return SCE_ERROR_ATRAC_INCORRECT_READ_SIZE
    }
    ret = AnalyzeAtracTrack(buffer, GuestReadableSize(buffer, readSize), track)
    if (ret < 0) {
      return ret
    }
    if (track.channels !== 1) {
      return SCE_ERROR_ATRAC_NOT_MONO
    }
    return atrac_SetData(
      null,
      -1,
      track,
      buffer,
      readSize,
      bufferSize,
      1,
      null,
      "atrac set data"
    )
  }

  function sceAtracSetAA3DataAndGetID(buffer, bufferSize, fileSize) {
    return sceAtracSetAA3HalfwayBufferAndGetID(
      buffer,
      bufferSize,
      bufferSize,
      fileSize
    )
  }

  function sceAtracSetAA3HalfwayBufferAndGetID(
    buffer,
    readSize,
    bufferSize,
    fileSize
  ) {
    var track = new AtracTrack()
    var ret
    if (readSize > bufferSize) {
      return SCE_ERROR_ATRAC_INCORRECT_READ_SIZE
    }
    ret = AnalyzeAA3Track(
      buffer,
      GuestReadableSize(buffer, readSize),
      fileSize,
      track
    )
    if (ret < 0) {
      return ret
    }
    return atrac_SetData(
      null,
      -1,
      track,
      buffer,
      readSize,
      bufferSize,
      2,
      fileSize,
      "atrac set aa3 data"
    )
  }

  function _sceAtracGetContextAddress(atracID) {
    var atrac = getAtrac(atracID)
    return atrac ? atrac.context_ : 0
  }

  function sceAtracLowLevelInitDecoder(atracID, paramsAddr) {
    var atrac = getAtrac(atracID)
    if (!atrac) {
      return SCE_ERROR_ATRAC_BAD_ATRACID
    }
    if (!Memory_IsValidRange(paramsAddr, 12)) {
      return 0
    }
    atrac.InitLowLevel(
      Memory_Read_U32(paramsAddr),
      Memory_Read_U32(paramsAddr + 4),
      Memory_Read_U32(paramsAddr + 8),
      atracContextTypes[atracID]
    )
    return 0
  }

  // This decodes a stream packet by packet, without any other state.
  function sceAtracLowLevelDecode(
    atracID,
    sourceAddr,
    sourceBytesConsumedAddr,
    samplesAddr,
    sampleBytesAddr
  ) {
    var atrac = getAtrac(atracID)
    var channels
    if (!atrac) {
      return SCE_ERROR_ATRAC_BAD_ATRACID
    }
    if (
      !Memory_IsValidAddress(sourceAddr) ||
      !Memory_IsValidAddress(sourceBytesConsumedAddr) ||
      !Memory_IsValidAddress(samplesAddr) ||
      !Memory_IsValidAddress(sampleBytesAddr) ||
      !atrac.decoder_
    ) {
      return 0
    }
    channels = atrac.GetOutputChannels()
    // A bad frame counts as decoded, as the hardware does.
    atrac.decoder_.Decode(
      HEAPU8,
      Memory_Offset(sourceAddr),
      atrac.info.sampleSize,
      channels,
      HEAP16,
      Memory_Offset(samplesAddr) >> 1
    )
    Memory_Write_U32(atrac.decoder_.inbytesConsumed, sourceBytesConsumedAddr)
    Memory_Write_U32(atrac.decoder_.outSamples * channels * 2, sampleBytesAddr)
    return hleDelayResult(
      0,
      "low level atrac decode data",
      AtracDecodeDelay(atrac)
    )
  }

  // The external interface used by sceSas. This one is
  // __sceSasConcatenateATRAC3.
  function AtracSasAddStreamData(atracID, bufPtr, bytesToAdd) {
    var atrac = getAtrac(atracID)
    return atrac ? atrac.EnqueueForSas(bufPtr, bytesToAdd) : 0
  }

  // result is { SamplesNum, finish }. When streaming, the context gets 0xFFFFFFFF
  // in secondBuffer when close to running out of data: it then expects
  // __sceSasConcatenateATRAC3 with a new buffer.
  function AtracSasDecodeData(atracID, outbuf, result) {
    var atrac = getAtrac(atracID)
    if (!atrac) {
      result.SamplesNum = 0
      result.finish = 1
      return
    }
    atrac_finish = result.finish
    result.SamplesNum = atrac.DecodeForSas(outbuf)
    result.finish = atrac_finish
  }

  function AtracSasBindContextAndGetID(contextAddr) {
    var i
    for (i = 0; i < PSP_MAX_ATRAC_IDS; i++) {
      if (
        atracContexts[i] &&
        atracContexts[i].context_ >>> 0 === contextAddr >>> 0
      ) {
        atracContexts[i].CheckForSas()
        return i
      }
    }
    // The SAS voice treats a negative ID as no data.
    return -1
  }

  function Register_sceAtrac3plus() {
    var sceAtrac3plus = [
      [0x7db31251, sceAtracAddStreamData, "sceAtracAddStreamData", "x", "ix"],
      [0x6a8c3cd5, sceAtracDecodeData, "sceAtracDecodeData", "x", "ixppp"],
      [
        0xd5c28cc0,
        sceAtracReleaseResources,
        "sceAtracReleaseResources",
        "x",
        "",
      ],
      [0x780f88d1, sceAtracGetAtracID, "sceAtracGetAtracID", "i", "x"],
      [
        0xca3ca3d2,
        sceAtracGetBufferInfoForResetting,
        "sceAtracGetBufferInfoForReseting",
        "x",
        "iix",
      ],
      [0xa554a158, sceAtracGetBitrate, "sceAtracGetBitrate", "x", "ip"],
      [0x31668baa, sceAtracGetChannel, "sceAtracGetChannel", "x", "ip"],
      [0xfaa4f89b, sceAtracGetLoopStatus, "sceAtracGetLoopStatus", "x", "ipp"],
      [
        0xe88f759b,
        sceAtracGetInternalErrorInfo,
        "sceAtracGetInternalErrorInfo",
        "x",
        "ip",
      ],
      [0xd6a5f2f7, sceAtracGetMaxSample, "sceAtracGetMaxSample", "x", "ip"],
      [
        0xe23e3a35,
        sceAtracGetNextDecodePosition,
        "sceAtracGetNextDecodePosition",
        "x",
        "ip",
      ],
      [0x36faabfb, sceAtracGetNextSample, "sceAtracGetNextSample", "x", "ip"],
      [0x9ae849a7, sceAtracGetRemainFrame, "sceAtracGetRemainFrame", "x", "ip"],
      [
        0x83e85ea0,
        sceAtracGetSecondBufferInfo,
        "sceAtracGetSecondBufferInfo",
        "x",
        "ipp",
      ],
      [0xa2bba8be, sceAtracGetSoundSample, "sceAtracGetSoundSample", "x", "ippp"],
      [
        0x5d268707,
        sceAtracGetStreamDataInfo,
        "sceAtracGetStreamDataInfo",
        "x",
        "ippp",
      ],
      [0x61eb33f5, sceAtracReleaseAtracID, "sceAtracReleaseAtracID", "x", "i"],
      [
        0x644e5607,
        sceAtracResetPlayPosition,
        "sceAtracResetPlayPosition",
        "x",
        "iiii",
      ],
      [
        0x3f6e26b5,
        sceAtracSetHalfwayBuffer,
        "sceAtracSetHalfwayBuffer",
        "x",
        "ixxx",
      ],
      [
        0x83bf7afd,
        sceAtracSetSecondBuffer,
        "sceAtracSetSecondBuffer",
        "x",
        "ixx",
      ],
      [0x0e2a73ab, sceAtracSetData, "sceAtracSetData", "x", "ixx"],
      [
        0x7a20e7af,
        sceAtracSetDataAndGetID,
        "sceAtracSetDataAndGetID",
        "i",
        "xx",
      ],
      [0xd1f59fdb, sceAtracStartEntry, "sceAtracStartEntry", "x", ""],
      [0x868120b5, sceAtracSetLoopNum, "sceAtracSetLoopNum", "x", "ii"],
      [0x132f1eca, sceAtracReinit, "sceAtracReinit", "x", "ii"],
      [
        0xeca32a99,
        sceAtracIsSecondBufferNeeded,
        "sceAtracIsSecondBufferNeeded",
        "i",
        "i",
      ],
      [
        0x0fae370e,
        sceAtracSetHalfwayBufferAndGetID,
        "sceAtracSetHalfwayBufferAndGetID",
        "i",
        "xxx",
      ],
      [
        0x2dd3e298,
        sceAtracGetBufferInfoForResetting,
        "sceAtracGetBufferInfoForResetting",
        "x",
        "iix",
      ],
      [
        0x5cf9d852,
        sceAtracSetMOutHalfwayBuffer,
        "sceAtracSetMOutHalfwayBuffer",
        "x",
        "ixxx",
      ],
      [0xf6837a1a, sceAtracSetMOutData, "sceAtracSetMOutData", "x", "ixx"],
      [
        0x472e3825,
        sceAtracSetMOutDataAndGetID,
        "sceAtracSetMOutDataAndGetID",
        "i",
        "xx",
      ],
      [
        0x9cd7de03,
        sceAtracSetMOutHalfwayBufferAndGetID,
        "sceAtracSetMOutHalfwayBufferAndGetID",
        "i",
        "xxx",
      ],
      [
        0xb3b5d042,
        sceAtracGetOutputChannel,
        "sceAtracGetOutputChannel",
        "x",
        "ip",
      ],
      [
        0x5622b7c1,
        sceAtracSetAA3DataAndGetID,
        "sceAtracSetAA3DataAndGetID",
        "i",
        "xxxp",
      ],
      [
        0x5dd66588,
        sceAtracSetAA3HalfwayBufferAndGetID,
        "sceAtracSetAA3HalfwayBufferAndGetID",
        "i",
        "xxxx",
      ],
      [
        0x231fc6b7,
        _sceAtracGetContextAddress,
        "_sceAtracGetContextAddress",
        "x",
        "i",
      ],
      [
        0x1575d64b,
        sceAtracLowLevelInitDecoder,
        "sceAtracLowLevelInitDecoder",
        "x",
        "ix",
      ],
      [
        0x0c116e1b,
        sceAtracLowLevelDecode,
        "sceAtracLowLevelDecode",
        "x",
        "ixpxp",
      ],
    ]
    // Two names
    RegisterHLEModule("sceATRAC3plus_Library", sceAtrac3plus)
    RegisterHLEModule("sceAtrac3plus", sceAtrac3plus)
  }
