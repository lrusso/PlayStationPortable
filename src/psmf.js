  // Core/HLE/scePsmf.cpp: scePsmf (the header of a PMF file) and scePsmfPlayer (a
  // player of whole files), over the MediaEngine of mpeg.js.
  var PSMF_AVC_STREAM = 0
  var PSMF_ATRAC_STREAM = 1
  var PSMF_PCM_STREAM = 2
  var PSMF_AUDIO_STREAM = 15
  var PSMF_PLAYER_VERSION_FULL = 0
  var PSMF_PLAYER_VERSION_BASIC = 1
  var PSMF_PLAYER_CONFIG_LOOP = 0
  var PSMF_PLAYER_CONFIG_NO_LOOP = 1
  var PSMF_PLAYER_CONFIG_MODE_LOOP = 0
  var PSMF_PLAYER_CONFIG_MODE_PIXEL_TYPE = 1

  var PSMF_PLAYER_WARMUP_FRAMES = 3

  var PSMF_VIDEO_FRAME_DURATION_TS = 3003

  var psmf_audioSamples = 2048
  var psmf_audioSamplesBytes = psmf_audioSamples * 4
  var psmf_videoPixelMode = 3 // GE_CMODE_32BIT_ABGR8888
  var psmf_videoLoopStatus = PSMF_PLAYER_CONFIG_NO_LOOP
  var psmfPlayerLibVersion = 0
  var psmfPlayerLibcrc = 0

  var eventPsmfPlayerStatusChange = -1

  // PsmfPlayerStatus
  var PSMF_PLAYER_STATUS_NONE = 0x0
  var PSMF_PLAYER_STATUS_INIT = 0x1
  var PSMF_PLAYER_STATUS_STANDBY = 0x2
  var PSMF_PLAYER_STATUS_PLAYING = 0x4
  var PSMF_PLAYER_STATUS_PLAYING_FINISHED = 0x200

  // PsmfPlayerMode
  var PSMF_PLAYER_MODE_PLAY = 0
  var PSMF_PLAYER_MODE_PAUSE = 3
  var PSMF_PLAYER_MODE_FORWARD = 4
  var PSMF_PLAYER_MODE_REWIND = 5

  // struct PsmfData
  var PSMF_DATA_version = 0
  var PSMF_DATA_headerSize = 4
  var PSMF_DATA_headerOffset = 8
  var PSMF_DATA_streamSize = 12
  var PSMF_DATA_streamNum = 20
  var PSMF_DATA_SIZE = 32

  // struct PsmfPlayerCreateData
  var PSMF_CREATE_buffer = 0
  var PSMF_CREATE_bufferSize = 4
  var PSMF_CREATE_threadPriority = 8
  var PSMF_CREATE_SIZE = 12

  // struct PsmfPlayerData
  var PSMF_PLAY_videoCodec = 0
  var PSMF_PLAY_videoStreamNum = 4
  var PSMF_PLAY_audioCodec = 8
  var PSMF_PLAY_audioStreamNum = 12
  var PSMF_PLAY_playMode = 16
  var PSMF_PLAY_playSpeed = 20
  var PSMF_PLAY_SIZE = 24

  // struct PsmfInfo
  var PSMF_INFO_lastFrameTS = 0
  var PSMF_INFO_numVideoStreams = 4
  var PSMF_INFO_numAudioStreams = 8
  var PSMF_INFO_numPCMStreams = 12
  var PSMF_INFO_playerVersion = 16
  var PSMF_INFO_SIZE = 20

  // struct PsmfVideoData
  var PSMF_VIDEO_frameWidth = 0
  var PSMF_VIDEO_displaybuf = 4
  var PSMF_VIDEO_displaypts = 8
  var PSMF_VIDEO_SIZE = 12

  var PSMF_ENTRY_SIZE = 16
  var PSMF_TEMPBUF_SIZE = 0x10000

  var PSMF_STREAM_INVALID = -1

  function PsmfStream(type, channel) {
    this.type_ = type
    this.channel_ = channel
    this.videoWidth_ = PSMF_STREAM_INVALID
    this.videoHeight_ = PSMF_STREAM_INVALID
    this.audioChannels_ = PSMF_STREAM_INVALID
    this.audioFrequency_ = PSMF_STREAM_INVALID
  }

  // data is the header, addr the offset of the stream's entry in it.
  PsmfStream.prototype.readMPEGVideoStreamParams = function (addr, data, psmf) {
    var EP_MAP_STRIDE = 1 + 1 + 4 + 4
    var epMapBytes
    var epMapAddr
    var available
    var i
    var at
    // two unknowns here
    psmf.EPMapOffset = psmf_ReadU32BE(data, addr + 4) >>> 0
    psmf.EPMapEntriesNum = psmf_ReadU32BE(data, addr + 8) >>> 0
    this.videoWidth_ = data[addr + 12] * 16
    this.videoHeight_ = data[addr + 13] * 16

    epMapBytes = EP_MAP_STRIDE * psmf.EPMapEntriesNum
    if (psmf.headerOffset !== 0) {
      // The entries are read from data + EPMapOffset, so the map has to start
      // inside the address space and be mapped.
      epMapAddr = psmf.headerOffset + psmf.EPMapOffset
      if (epMapAddr > 0xffffffff || !Memory_IsValidAddress(epMapAddr)) {
        ERROR_LOG("ME", "Invalid PSMF EP map offset: %08x", psmf.EPMapOffset)
        psmf.EPMapEntriesNum = 0
      } else if (
        epMapBytes > 0xffffffff - psmf.EPMapOffset ||
        !Memory_IsValidRange(psmf.headerOffset, psmf.EPMapOffset + epMapBytes)
      ) {
        ERROR_LOG(
          "ME",
          "Invalid PSMF EP map entry count: %d",
          psmf.EPMapEntriesNum
        )
        psmf.EPMapEntriesNum = Math.floor(
          Memory_ValidSize(epMapAddr, epMapBytes >>> 0) / EP_MAP_STRIDE
        )
      }
    } else {
      // No guest address to validate against (player tempbuf path, where the
      // buffer is 64KB): cap so the reads below stay in bounds.
      available =
        psmf.EPMapOffset < PSMF_TEMPBUF_SIZE
          ? PSMF_TEMPBUF_SIZE - psmf.EPMapOffset
          : 0
      if (epMapBytes > available) {
        psmf.EPMapEntriesNum = Math.floor(available / EP_MAP_STRIDE)
      }
    }

    psmf.EPMap = []
    for (i = 0; i < psmf.EPMapEntriesNum; i++) {
      at = psmf.EPMapOffset + EP_MAP_STRIDE * i
      psmf.EPMap.push({
        EPIndex: data[at],
        EPPicOffset: data[at + 1],
        EPPts: psmf_ReadU32BE(data, at + 2) | 0,
        EPOffset: psmf_ReadU32BE(data, at + 6) | 0,
      })
    }
  }

  PsmfStream.prototype.readPrivateAudioStreamParams = function (addr, data) {
    this.audioChannels_ = data[addr + 14]
    // Note: "frequency" is usually 2.  But that's what scePsmfGetAudioInfo()
    // writes too.
    this.audioFrequency_ = data[addr + 15]
    // two unknowns here
  }

  PsmfStream.prototype.matchesType = function (ty) {
    if (ty === PSMF_AUDIO_STREAM) {
      return (
        this.type_ === PSMF_ATRAC_STREAM || this.type_ === PSMF_PCM_STREAM
      )
    }
    return this.type_ === ty
  }

  // This does NOT match the raw structure. Due to endianness etc, we read it
  // manually. ptr is a Uint8Array with the file from its start, data its address,
  // or 0 for the buffer of the player.
  function Psmf(ptr, data) {
    var i
    var stream
    var at
    var streamId
    var privateStreamId
    var type
    this.headerOffset = data
    this.magic = psmf_ReadU32LE(ptr, 0) | 0
    this.version = psmf_ReadU32LE(ptr, 4) | 0
    this.streamOffset = psmf_ReadU32BE(ptr, 8) | 0
    this.streamSize = psmf_ReadU32BE(ptr, 12) | 0
    this.presentationStartTime = getMpegTimeStamp(
      ptr,
      PSMF_FIRST_TIMESTAMP_OFFSET
    )
    this.presentationEndTime = getMpegTimeStamp(ptr, PSMF_LAST_TIMESTAMP_OFFSET)
    this.numStreams = psmf_ReadU16BE(ptr, 0x80)
    this.headerSize = 0x800
    this.currentStreamNum = -1
    this.currentStreamType = -1
    this.currentStreamChannel = -1
    this.EPMapOffset = 0
    this.EPMapEntriesNum = 0
    this.EPMap = []
    this.streams = []

    if (
      data !== 0 &&
      !Memory_IsValidRange(data, 0x82 + this.numStreams * 16)
    ) {
      ERROR_LOG("ME", "Invalid PSMF stream count: %d", this.numStreams)
      this.numStreams =
        Memory_ValidSize(data + 0x82, this.numStreams * 16) >> 4
    } else if (data === 0 && 0x82 + this.numStreams * 16 > PSMF_TEMPBUF_SIZE) {
      // The player's 64KB tempbuf.
      ERROR_LOG("ME", "Invalid PSMF stream count: %d", this.numStreams)
      this.numStreams = (PSMF_TEMPBUF_SIZE - 0x82) >> 4
    }

    for (i = 0; i < this.numStreams; i++) {
      stream = null
      at = 0x82 + i * 16
      streamId = ptr[at]
      if ((streamId & PSMF_VIDEO_STREAM_ID) === PSMF_VIDEO_STREAM_ID) {
        stream = new PsmfStream(PSMF_AVC_STREAM, streamId & 0x0f)
        stream.readMPEGVideoStreamParams(at, ptr, this)
      } else if ((streamId & PSMF_AUDIO_STREAM_ID) === PSMF_AUDIO_STREAM_ID) {
        type = PSMF_ATRAC_STREAM
        privateStreamId = ptr[at + 1]
        if ((privateStreamId & 0xf0) !== 0) {
          WARN_LOG(
            "ME",
            "Unknown private stream type, assuming PCM: %02x",
            privateStreamId
          )
          type = PSMF_PCM_STREAM
        }
        stream = new PsmfStream(type, privateStreamId & 0x0f)
        stream.readPrivateAudioStreamParams(at, ptr)
      }
      if (stream) {
        this.streams.push(stream)
      }
    }

    // Default to the first stream.
    this.currentStreamNum = 0
  }

  Psmf.prototype.isValidCurrentStreamNumber = function () {
    return (
      this.currentStreamNum >= 0 && this.currentStreamNum < this.streams.length
    )
  }

  // keepCached: one of the functions can set this to invalid without invalidating
  // the type and the channel.
  Psmf.prototype.setStreamNum = function (psmfStruct, num, keepCached) {
    this.currentStreamNum = num
    Memory_Write_U32(num, psmfStruct + PSMF_DATA_streamNum)

    if (!keepCached) {
      this.currentStreamType = -1
      this.currentStreamChannel = -1
    }
    if (!this.isValidCurrentStreamNumber()) {
      return false
    }

    // This information seems to only be for the scePsmf lookups.
    this.currentStreamType = this.streams[num].type_
    this.currentStreamChannel = this.streams[num].channel_
    return true
  }

  Psmf.prototype.setStreamWithType = function (psmfStruct, type, channel) {
    var i
    for (i = 0; i < this.streams.length; i++) {
      // Note: this does NOT support PSMF_AUDIO_STREAM.
      if (
        this.streams[i].type_ === type &&
        this.streams[i].channel_ === channel
      ) {
        return this.setStreamNum(psmfStruct, i)
      }
    }
    return false
  }

  Psmf.prototype.setStreamWithTypeNumber = function (psmfStruct, type, n) {
    var i
    for (i = 0; i < this.streams.length; i++) {
      if (this.streams[i].matchesType(type)) {
        if (n === 0) {
          // Okay, this is the one.
          return this.setStreamNum(psmfStruct, i)
        }
        // Keep counting...
        n--
      }
    }
    return false
  }

  Psmf.prototype.FindEPWithTimestamp = function (pts) {
    var best = -1
    var bestPts = 0
    var matchPts
    var i
    for (i = 0; i < this.EPMap.length; ++i) {
      matchPts = this.EPMap[i].EPPts
      if (matchPts === pts) {
        // Exact match, take it.
        return i
      }
      if (matchPts < pts && matchPts >= bestPts) {
        best = i
        bestPts = matchPts
      }
    }
    return best
  }

  // data is the address of a PsmfPlayerCreateData.
  function PsmfPlayer(data) {
    this.videoCodec = -1
    this.videoStreamNum = -1
    this.audioCodec = -1
    this.audioStreamNum = -1
    this.playMode = 0
    this.playSpeed = 1
    this.totalDurationTimestamp = 0
    this.status = PSMF_PLAYER_STATUS_INIT
    this.mediaengine = new MediaEngine()
    this.finishThread = null
    this.filehandle = 0
    this.fileoffset = 0
    this.readSize = 0
    this.streamSize = 0
    this.tempbuf = new Uint8Array(PSMF_TEMPBUF_SIZE)
    this.videoStep = 0
    this.warmUp = 0
    this.seekDestTimeStamp = 0
    this.totalVideoStreams = 0
    this.totalAudioStreams = 0
    this.playerVersion = 0
    this.videoWidth = 480
    this.videoHeight = 272

    this.psmfPlayerAvcAu_pts = -1

    this.displayBuffer = Memory_Read_U32(data + PSMF_CREATE_buffer)
    this.displayBufferSize = Memory_Read_U32(data + PSMF_CREATE_bufferSize)
    this.playbackThreadPriority = Memory_Read_U32(
      data + PSMF_CREATE_threadPriority
    )
  }

  PsmfPlayer.prototype.Delete = function () {
    this.AbortFinish()
    this.mediaengine.closeMedia()
    pspFileSystem_CloseFile(this.filehandle)
  }

  PsmfPlayer.prototype.ScheduleFinish = function (handle) {
    if (!this.finishThread) {
      this.finishThread = new HLEHelperThread(
        "scePsmfPlayer",
        "scePsmfPlayer",
        "__PsmfPlayerFinish",
        this.playbackThreadPriority,
        0x200
      )
      this.finishThread.Start(handle, 0)
    }
  }

  PsmfPlayer.prototype.AbortFinish = function () {
    if (this.finishThread) {
      this.finishThread.Delete()
      this.finishThread = null
    }
  }

  PsmfPlayer.prototype.HasReachedEnd = function () {
    // The pts are ignored - the end is when we're out of data.
    return (
      this.mediaengine.IsVideoEnd() &&
      (this.mediaengine.IsNoAudioData() ||
        !this.mediaengine.IsActuallyPlayingAudio())
    )
  }

  var psmfMap = {} // by the address of the header
  var psmfPlayerMap = {} // by the address of the handle

  function getPsmf(psmf) {
    var found
    if (!Memory_IsValidRange(psmf, PSMF_DATA_SIZE)) {
      return null
    }
    found = psmfMap[Memory_Read_U32(psmf + PSMF_DATA_headerOffset) >>> 0]
    if (!found) {
      return null
    }
    // Each instance can have its own selected stream.  This is important.
    found.currentStreamNum = Memory_Read_U32(psmf + PSMF_DATA_streamNum) | 0
    return found
  }

  function getPsmfPlayer(psmfplayer) {
    if (!Memory_IsValidAddress(psmfplayer)) {
      return null
    }
    return psmfPlayerMap[Memory_Read_U32(psmfplayer) >>> 0] || null
  }

  // JS: the address and the status do not fit in the 53 bits of a Number the way
  // the C++ packs them (32 bits each), so the status takes 12.
  function __PsmfPlayerStatusChange(userdata) {
    var player = getPsmfPlayer(Math.floor(userdata / 0x1000))
    if (player) {
      player.status = userdata % 0x1000
    }
  }

  function __PsmfInit() {
    psmf_videoPixelMode = GE_CMODE_32BIT_ABGR8888
    psmf_videoLoopStatus = PSMF_PLAYER_CONFIG_NO_LOOP
    psmfPlayerLibVersion = 0
    psmfPlayerLibcrc = 0
    psmfMap = {}
    psmfPlayerMap = {}
    eventPsmfPlayerStatusChange = CoreTiming_RegisterEvent(
      "PsmfPlayerStatusChange",
      __PsmfPlayerStatusChange
    )
  }

  function __PsmfPlayerLoadModule(devkitVersion, crc) {
    psmfPlayerLibVersion = devkitVersion
    psmfPlayerLibcrc = crc
  }

  function __PsmfShutdown() {
    var k
    for (k in psmfPlayerMap) {
      // Don't bother freeing, may already be freed.
      if (psmfPlayerMap[k].finishThread) {
        psmfPlayerMap[k].finishThread.Forget()
        psmfPlayerMap[k].finishThread = null
      }
      psmfPlayerMap[k].Delete()
    }
    psmfMap = {}
    psmfPlayerMap = {}
  }

  function DelayPsmfStateChange(psmfPlayer, newState, delayUs) {
    CoreTiming_ScheduleEvent(
      usToCycles(delayUs),
      eventPsmfPlayerStatusChange,
      (psmfPlayer >>> 0) * 0x1000 + newState
    )
  }

  function scePsmfSetPsmf(psmfStruct, psmfData) {
    var psmf
    // The header fields Psmf reads go up to 0x82.
    if (
      !Memory_IsValidAddress(psmfStruct) ||
      !Memory_IsValidRange(psmfData, 0x82)
    ) {
      // Crashes on a PSP.
      ERROR_LOG("ME", "scePsmfSetPsmf: bad address")
      return SCE_KERNEL_ERROR_ILLEGAL_ADDRESS
    }

    psmf = new Psmf(
      Memory_GetBytes(psmfData, Memory_ValidSize(psmfData, 0x10000000)),
      psmfData
    )
    if (psmf.magic !== PSMF_MAGIC) {
      ERROR_LOG("ME", "scePsmfSetPsmf: invalid psmf data")
      return SCE_PSMF_ERROR_INVALID_PSMF
    }
    // Note: devkit 00000000 supports only '0012'(0F), '0013'(1F), and '0014'(2F).
    // 03000310+ supports '0015'(3F.)
    if (psmf.version === 0) {
      ERROR_LOG("ME", "scePsmfSetPsmf: invalid psmf version")
      return SCE_PSMF_ERROR_BAD_VERSION
    }
    if (psmf.streamOffset === 0) {
      ERROR_LOG("ME", "scePsmfSetPsmf: invalid stream offset")
      return SCE_PSMF_ERROR_INVALID_VALUE
    }

    // Note: this structure changes between versions. These values are not right,
    // but games probably don't read them.
    Memory_Memset(psmfStruct, 0, PSMF_DATA_SIZE)
    Memory_Write_U32(psmf.version, psmfStruct + PSMF_DATA_version)
    Memory_Write_U32(0x800, psmfStruct + PSMF_DATA_headerSize)
    Memory_Write_U32(psmf.streamSize, psmfStruct + PSMF_DATA_streamSize)
    // This should be and needs to be the current stream.
    Memory_Write_U32(psmf.currentStreamNum, psmfStruct + PSMF_DATA_streamNum)
    Memory_Write_U32(psmf.headerOffset, psmfStruct + PSMF_DATA_headerOffset)

    // Because the Psmf struct is sometimes copied, we use a value inside as an
    // id.
    psmfMap[psmf.headerOffset] = psmf
    return 0
  }

  function scePsmfGetNumberOfStreams(psmfStruct) {
    var psmf = getPsmf(psmfStruct)
    if (!psmf) {
      return SCE_PSMF_ERROR_NOT_INITIALIZED
    }
    return psmf.numStreams
  }

  function scePsmfGetNumberOfSpecificStreams(psmfStruct, streamType) {
    var psmf = getPsmf(psmfStruct)
    var streamNum = 0
    var i
    if (!psmf) {
      return SCE_PSMF_ERROR_NOT_INITIALIZED
    }
    for (i = 0; i < psmf.streams.length; i++) {
      if (psmf.streams[i].matchesType(streamType)) {
        streamNum++
      }
    }
    return streamNum
  }

  function scePsmfSpecifyStreamWithStreamType(psmfStruct, streamType, channel) {
    var psmf = getPsmf(psmfStruct)
    if (!psmf) {
      return SCE_PSMF_ERROR_NOT_INITIALIZED
    }
    if (!psmf.setStreamWithType(psmfStruct, streamType, channel)) {
      // An invalid type seems to make the stream number invalid, but retain the
      // old type/channel.
      psmf.setStreamNum(psmfStruct, SCE_PSMF_ERROR_INVALID_ID, true)
      // Also, returns 0 even when no stream found.
    }
    return 0
  }

  function scePsmfSpecifyStreamWithStreamTypeNumber(
    psmfStruct,
    streamType,
    typeNum
  ) {
    var psmf = getPsmf(psmfStruct)
    if (!psmf) {
      return SCE_PSMF_ERROR_NOT_INITIALIZED
    }
    if (!psmf.setStreamWithTypeNumber(psmfStruct, streamType, typeNum)) {
      // Don't update stream, just bail out.
      return SCE_PSMF_ERROR_INVALID_ID
    }
    return 0
  }

  function scePsmfSpecifyStream(psmfStruct, streamNum) {
    var psmf = getPsmf(psmfStruct)
    if (!psmf) {
      return SCE_PSMF_ERROR_NOT_INITIALIZED
    }
    if (!psmf.setStreamNum(psmfStruct, streamNum)) {
      psmf.setStreamNum(psmfStruct, SCE_PSMF_ERROR_NOT_INITIALIZED)
      return SCE_PSMF_ERROR_INVALID_ID
    }
    return 0
  }

  function scePsmfGetVideoInfo(psmfStruct, videoInfoAddr) {
    var psmf = getPsmf(psmfStruct)
    var info
    if (!psmf || !psmf.isValidCurrentStreamNumber()) {
      return SCE_PSMF_ERROR_NOT_INITIALIZED
    }
    if (!Memory_IsValidRange(videoInfoAddr, 8)) {
      // Would crash.
      return SCE_KERNEL_ERROR_ILLEGAL_ADDRESS
    }
    info = psmf.streams[psmf.currentStreamNum]
    if (info.videoWidth_ === PSMF_STREAM_INVALID) {
      return SCE_PSMF_ERROR_INVALID_ID
    }
    Memory_Write_U32(info.videoWidth_, videoInfoAddr)
    Memory_Write_U32(info.videoHeight_, videoInfoAddr + 4)
    return 0
  }

  function scePsmfGetAudioInfo(psmfStruct, audioInfoAddr) {
    var psmf = getPsmf(psmfStruct)
    var info
    if (!psmf || !psmf.isValidCurrentStreamNumber()) {
      return SCE_PSMF_ERROR_NOT_INITIALIZED
    }
    if (!Memory_IsValidRange(audioInfoAddr, 8)) {
      // Would crash.
      return SCE_KERNEL_ERROR_ILLEGAL_ADDRESS
    }
    info = psmf.streams[psmf.currentStreamNum]
    if (info.audioChannels_ === PSMF_STREAM_INVALID) {
      return SCE_PSMF_ERROR_INVALID_ID
    }
    Memory_Write_U32(info.audioChannels_, audioInfoAddr)
    Memory_Write_U32(info.audioFrequency_, audioInfoAddr + 4)
    return 0
  }

  function scePsmfGetCurrentStreamType(psmfStruct, typeAddr, channelAddr) {
    var psmf = getPsmf(psmfStruct)
    if (!psmf || psmf.currentStreamNum === SCE_PSMF_ERROR_NOT_INITIALIZED) {
      return SCE_PSMF_ERROR_NOT_INITIALIZED
    }
    if (
      !Memory_IsValidAddress(typeAddr) ||
      !Memory_IsValidAddress(channelAddr)
    ) {
      return SCE_KERNEL_ERROR_ILLEGAL_ADDRESS
    }
    if (psmf.currentStreamType !== -1) {
      Memory_Write_U32(psmf.currentStreamType, typeAddr)
      Memory_Write_U32(psmf.currentStreamChannel, channelAddr)
    }
    return 0
  }

  function scePsmfGetStreamSize(psmfStruct, sizeAddr) {
    var psmf = getPsmf(psmfStruct)
    if (!psmf) {
      return SCE_PSMF_ERROR_NOT_FOUND
    }
    if (Memory_IsValidAddress(sizeAddr)) {
      Memory_Write_U32(psmf.streamSize, sizeAddr)
    }
    return 0
  }

  function psmf_QueryHeader(bufferAddr, offset, outAddr) {
    if (Memory_IsValidAddress(outAddr) && Memory_IsValidRange(bufferAddr, 12)) {
      Memory_Write_U32(
        psmf_ReadU32BE(Memory_GetBytes(bufferAddr + offset, 4), 0),
        outAddr
      )
    }
    return 0
  }

  function scePsmfQueryStreamOffset(bufferAddr, offsetAddr) {
    return psmf_QueryHeader(bufferAddr, PSMF_STREAM_OFFSET_OFFSET, offsetAddr)
  }

  function scePsmfQueryStreamSize(bufferAddr, sizeAddr) {
    return psmf_QueryHeader(bufferAddr, PSMF_STREAM_SIZE_OFFSET, sizeAddr)
  }

  function scePsmfGetHeaderSize(psmfStruct, sizeAddr) {
    var psmf = getPsmf(psmfStruct)
    if (!psmf) {
      return SCE_PSMF_ERROR_NOT_FOUND
    }
    if (Memory_IsValidAddress(sizeAddr)) {
      Memory_Write_U32(psmf.headerSize, sizeAddr)
    }
    return 0
  }

  function scePsmfGetPsmfVersion(psmfStruct) {
    var psmf = getPsmf(psmfStruct)
    if (!psmf) {
      return SCE_PSMF_ERROR_NOT_FOUND
    }
    return psmf.version
  }

  function scePsmfVerifyPsmf(psmfAddr) {
    if (!Memory_IsValid4AlignedRange(psmfAddr, 12)) {
      return SCE_PSMF_ERROR_NOT_FOUND
    }
    if ((Memory_Read_U32(psmfAddr) | 0) !== PSMF_MAGIC) {
      ERROR_LOG("ME", "scePsmfVerifyPsmf: bad magic")
      return SCE_PSMF_ERROR_NOT_FOUND
    }
    if ((Memory_Read_U32(psmfAddr + PSMF_STREAM_VERSION_OFFSET) | 0) < 0) {
      ERROR_LOG("ME", "scePsmfVerifyPsmf: bad version")
      return SCE_PSMF_ERROR_NOT_FOUND
    }
    // Kurohyou 2 (at least the demo) uses an uninitialized value that happens to
    // be zero on the PSP. It appears to be written by scePsmfVerifyPsmf(), so we
    // write some bytes into the stack here.
    Memory_Memset(R[MIPS_REG_SP] - 0x20, 0, 0x20)
    return 0
  }

  function scePsmfGetNumberOfEPentries(psmfStruct) {
    var psmf = getPsmf(psmfStruct)
    if (!psmf) {
      return SCE_PSMF_ERROR_NOT_FOUND
    }
    return psmf.EPMapEntriesNum
  }

  function scePsmfGetPresentationStartTime(psmfStruct, startTimeAddr) {
    var psmf = getPsmf(psmfStruct)
    if (!psmf) {
      return SCE_PSMF_ERROR_NOT_FOUND
    }
    if (Memory_IsValid4AlignedAddress(startTimeAddr)) {
      Memory_Write_U32(psmf.presentationStartTime, startTimeAddr)
    }
    return 0
  }

  function scePsmfGetPresentationEndTime(psmfStruct, endTimeAddr) {
    var psmf = getPsmf(psmfStruct)
    if (!psmf) {
      return SCE_PSMF_ERROR_NOT_FOUND
    }
    if (Memory_IsValid4AlignedAddress(endTimeAddr)) {
      Memory_Write_U32(psmf.presentationEndTime, endTimeAddr)
    }
    return 0
  }

  function scePsmfGetCurrentStreamNumber(psmfStruct) {
    var psmf = getPsmf(psmfStruct)
    if (!psmf) {
      return SCE_PSMF_ERROR_NOT_INITIALIZED
    }
    return psmf.currentStreamNum
  }

  function scePsmfCheckEPMap(psmfStruct) {
    var psmf = getPsmf(psmfStruct)
    if (!psmf) {
      return SCE_PSMF_ERROR_NOT_FOUND
    }
    return psmf.EPMap.length === 0 ? SCE_PSMF_ERROR_NOT_FOUND : 0
  }

  // struct PsmfEntry
  function psmf_WriteEntry(entry, entryAddr) {
    if (Memory_IsValidRange(entryAddr, PSMF_ENTRY_SIZE)) {
      Memory_Write_U32(entry.EPPts, entryAddr)
      Memory_Write_U32(entry.EPOffset, entryAddr + 4)
      Memory_Write_U32(entry.EPIndex, entryAddr + 8)
      Memory_Write_U32(entry.EPPicOffset, entryAddr + 12)
    }
  }

  function scePsmfGetEPWithId(psmfStruct, epid, entryAddr) {
    var psmf = getPsmf(psmfStruct)
    if (!psmf) {
      return SCE_PSMF_ERROR_NOT_INITIALIZED
    }
    if (epid < 0 || epid >= psmf.EPMap.length) {
      return SCE_PSMF_ERROR_NOT_FOUND
    }
    psmf_WriteEntry(psmf.EPMap[epid], entryAddr)
    return 0
  }

  function scePsmfGetEPWithTimestamp(psmfStruct, ts, entryAddr) {
    var psmf = getPsmf(psmfStruct)
    var epid
    if (!psmf) {
      return SCE_PSMF_ERROR_NOT_INITIALIZED
    }
    if (ts >>> 0 < psmf.presentationStartTime) {
      return SCE_PSMF_ERROR_NOT_FOUND
    }
    epid = psmf.FindEPWithTimestamp(ts | 0)
    if (epid < 0) {
      return SCE_PSMF_ERROR_NOT_FOUND
    }
    psmf_WriteEntry(psmf.EPMap[epid], entryAddr)
    return 0
  }

  function scePsmfGetEPidWithTimestamp(psmfStruct, ts) {
    var psmf = getPsmf(psmfStruct)
    var epid
    if (!psmf || psmf.EPMap.length === 0) {
      return SCE_PSMF_ERROR_NOT_FOUND
    }
    if (ts >>> 0 < psmf.presentationStartTime) {
      return SCE_PSMF_ERROR_INVALID_TIMESTAMP
    }
    epid = psmf.FindEPWithTimestamp(ts | 0)
    if (epid < 0) {
      return SCE_PSMF_ERROR_INVALID_ID
    }
    return epid
  }

  function scePsmfPlayerCreate(psmfPlayer, dataPtr) {
    var delayUs = 20000
    var buffer
    var priority
    var k
    if (
      !Memory_IsValidRange(psmfPlayer, 4) ||
      !Memory_IsValidRange(dataPtr, PSMF_CREATE_SIZE)
    ) {
      // Crashes on a PSP.
      ERROR_LOG("ME", "scePsmfPlayerCreate: bad pointers")
      return SCE_KERNEL_ERROR_ILLEGAL_ADDRESS
    }
    buffer = Memory_Read_U32(dataPtr + PSMF_CREATE_buffer)
    if (!Memory_IsValidRange(buffer, 1)) {
      // Also crashes on a PSP.
      Memory_Write_U32(0, psmfPlayer)
      ERROR_LOG("ME", "scePsmfPlayerCreate: invalid buffer address %08x", buffer)
      return SCE_KERNEL_ERROR_ILLEGAL_ADDRESS
    }
    if (
      Memory_Read_U32(dataPtr + PSMF_CREATE_bufferSize) >>> 0 <
      0x00285800
    ) {
      Memory_Write_U32(0, psmfPlayer)
      ERROR_LOG("ME", "scePsmfPlayerCreate: buffer too small")
      return SCE_PSMFPLAYER_ERROR_BUFFER_SIZE
    }
    priority = Memory_Read_U32(dataPtr + PSMF_CREATE_threadPriority) | 0
    if (priority < 0x10 || priority >= 0x6e) {
      Memory_Write_U32(0, psmfPlayer)
      ERROR_LOG("ME", "scePsmfPlayerCreate: bad thread priority %02x", priority)
      return SCE_PSMFPLAYER_ERROR_INVALID_PARAM
    }
    for (k in psmfPlayerMap) {
      Memory_Write_U32(0, psmfPlayer)
      ERROR_LOG("ME", "scePsmfPlayerCreate: already have an active player")
      return SCE_MPEG_ERROR_ALREADY_INIT
    }

    psmfPlayerMap[psmfPlayer >>> 0] = new PsmfPlayer(dataPtr)
    // Write something there to identify it with.
    Memory_Write_U32(psmfPlayer, psmfPlayer)

    // These really shouldn't be globals.  But, you can only have one psmfplayer
    // anyway.
    psmf_videoPixelMode = GE_CMODE_32BIT_ABGR8888
    psmf_videoLoopStatus = PSMF_PLAYER_CONFIG_NO_LOOP

    DelayPsmfStateChange(psmfPlayer, PSMF_PLAYER_STATUS_INIT, delayUs)
    return hleDelayResult(0, "player create", delayUs)
  }

  function scePsmfPlayerStop(psmfPlayer) {
    var psmfplayer = getPsmfPlayer(psmfPlayer)
    var delayUs = 3000
    if (!psmfplayer || psmfplayer.status < PSMF_PLAYER_STATUS_PLAYING) {
      return SCE_PSMFPLAYER_ERROR_INVALID_STATUS
    }
    psmfplayer.AbortFinish()

    DelayPsmfStateChange(psmfPlayer, PSMF_PLAYER_STATUS_STANDBY, delayUs)
    return hleDelayResult(0, "psmfplayer stop", delayUs)
  }

  function scePsmfPlayerBreak(psmfPlayer) {
    var psmfplayer = getPsmfPlayer(psmfPlayer)
    if (!psmfplayer) {
      return SCE_PSMFPLAYER_ERROR_INVALID_STATUS
    }
    psmfplayer.AbortFinish()
    return 0
  }

  function _PsmfPlayerFillRingbuffer(psmfplayer) {
    var buf = psmfplayer.tempbuf
    var engine = psmfplayer.mediaengine
    // Let's not burn a bunch of time adding data all at once.
    var addMax = Math.max(2048 * 100, PSMF_TEMPBUF_SIZE)
    var size
    if (psmfplayer.filehandle <= 0) {
      return -1
    }
    do {
      size = Math.min(
        engine.getRemainSize(),
        PSMF_TEMPBUF_SIZE,
        engine.getAudioRemainSize(),
        psmfplayer.streamSize - psmfplayer.readSize
      )
      if (size <= 0) {
        break
      }
      size = pspFileSystem_ReadFile(psmfplayer.filehandle, buf, size)
      psmfplayer.readSize += size
      engine.addStreamData(buf, size)
      addMax -= size
      if (addMax <= 0) {
        break
      }
    } while (size > 0)

    if (
      psmfplayer.readSize >= psmfplayer.streamSize &&
      psmf_videoLoopStatus === PSMF_PLAYER_CONFIG_LOOP
    ) {
      // Start looping, but only if we've finished.
      if (psmfplayer.HasReachedEnd()) {
        psmfplayer.readSize = 0
        pspFileSystem_SeekFile(
          psmfplayer.filehandle,
          psmfplayer.fileoffset,
          FILEMOVE_BEGIN
        )
        engine.reloadStream()
      }
    }
    return 0
  }

  function _PsmfPlayerSetPsmfOffset(psmfPlayer, filename, offset) {
    var psmfplayer = getPsmfPlayer(psmfPlayer)
    var delayUs = 1100
    var buf
    var size
    var numStreams
    var i
    var at
    var streamId
    var mpegoffset
    if (!psmfplayer || psmfplayer.status !== PSMF_PLAYER_STATUS_INIT) {
      return SCE_PSMFPLAYER_ERROR_INVALID_STATUS
    }
    if (filename === null) {
      return SCE_PSMFPLAYER_ERROR_INVALID_PARAM
    }

    psmfplayer.filehandle = pspFileSystem_OpenFile(filename, FILEACCESS_READ)
    if (psmfplayer.filehandle < 0 || offset < 0) {
      ERROR_LOG("ME", "scePsmfPlayerSetPsmf*: %s does not exist", filename)
      return hleDelayResult(
        SCE_KERNEL_ERROR_ILLEGAL_ARGUMENT,
        "psmfplayer set",
        delayUs
      )
    }

    pspFileSystem_SeekFile(psmfplayer.filehandle, offset, FILEMOVE_BEGIN)

    buf = psmfplayer.tempbuf
    size = pspFileSystem_ReadFile(psmfplayer.filehandle, buf, 2048)
    delayUs += 2000

    if ((psmf_ReadU32LE(buf, 0) | 0) !== PSMF_MAGIC) {
      ERROR_LOG("ME", "scePsmfPlayerSetPsmf*: incorrect PSMF magic, bad data")
    }

    numStreams = psmf_ReadU16BE(buf, 0x80)
    if (numStreams > 128) {
      ERROR_LOG("ME", "scePsmfPlayerSetPsmf*: too many streams, bogus data")
      return hleDelayResult(
        SCE_KERNEL_ERROR_ILLEGAL_ARGUMENT,
        "psmfplayer set",
        delayUs
      )
    }

    psmfplayer.totalVideoStreams = 0
    psmfplayer.totalAudioStreams = 0
    psmfplayer.videoWidth = buf[142] * 16
    psmfplayer.videoHeight = buf[143] * 16

    psmfplayer.playerVersion = PSMF_PLAYER_VERSION_FULL
    for (i = 0; i < numStreams; i++) {
      at = 0x82 + i * 16
      streamId = buf[at]
      if ((streamId & PSMF_VIDEO_STREAM_ID) === PSMF_VIDEO_STREAM_ID) {
        ++psmfplayer.totalVideoStreams
        // If we don't have EP info for /any/ video stream, revert to BASIC.
        if (
          psmf_ReadU32BE(buf, at + 4) === 0 ||
          psmf_ReadU32BE(buf, at + 8) === 0
        ) {
          psmfplayer.playerVersion = PSMF_PLAYER_VERSION_BASIC
        }
      } else if ((streamId & PSMF_AUDIO_STREAM_ID) === PSMF_AUDIO_STREAM_ID) {
        ++psmfplayer.totalAudioStreams
      } else {
        WARN_LOG(
          "ME",
          "scePsmfPlayerSetPsmf*: unexpected streamID %x",
          streamId
        )
      }
    }

    mpegoffset = psmf_ReadU32BE(buf, PSMF_STREAM_OFFSET_OFFSET) | 0
    psmfplayer.readSize = size - mpegoffset
    if (psmfPlayerLibVersion >= 0x05050010) {
      psmfplayer.streamSize = psmf_ReadU32BE(buf, PSMF_STREAM_SIZE_OFFSET) | 0
    } else {
      // Older versions just read until the end of the file.
      psmfplayer.streamSize =
        pspFileSystem_GetFileInfo(filename).size - offset - mpegoffset
    }
    psmfplayer.fileoffset = offset + mpegoffset
    psmfplayer.mediaengine.loadStream(
      buf,
      2048,
      Math.max(2048 * 500, PSMF_TEMPBUF_SIZE)
    )
    _PsmfPlayerFillRingbuffer(psmfplayer)
    psmfplayer.totalDurationTimestamp = psmfplayer.mediaengine.getLastTimeStamp()

    DelayPsmfStateChange(psmfPlayer, PSMF_PLAYER_STATUS_STANDBY, delayUs)
    return hleDelayResult(0, "psmfplayer set", delayUs)
  }

  function scePsmfPlayerSetPsmf(psmfPlayer, filename) {
    return _PsmfPlayerSetPsmfOffset(psmfPlayer, filename, 0)
  }

  function scePsmfPlayerSetPsmfCB(psmfPlayer, filename) {
    return _PsmfPlayerSetPsmfOffset(psmfPlayer, filename, 0)
  }

  function scePsmfPlayerSetPsmfOffset(psmfPlayer, filename, offset) {
    return _PsmfPlayerSetPsmfOffset(psmfPlayer, filename, offset)
  }

  function scePsmfPlayerSetPsmfOffsetCB(psmfPlayer, filename, offset) {
    return _PsmfPlayerSetPsmfOffset(psmfPlayer, filename, offset)
  }

  function scePsmfPlayerGetAudioOutSize(psmfPlayer) {
    if (!getPsmfPlayer(psmfPlayer)) {
      return SCE_PSMFPLAYER_ERROR_INVALID_STATUS
    }
    return psmf_audioSamplesBytes
  }

  function __PsmfPlayerContinueSeek(psmfplayer) {
    var tries = 50
    if (psmfplayer.seekDestTimeStamp <= 0) {
      return true
    }

    while (
      !psmfplayer.mediaengine.seekTo(
        psmfplayer.seekDestTimeStamp,
        psmf_videoPixelMode
      )
    ) {
      if (--tries <= 0) {
        return false
      }
      _PsmfPlayerFillRingbuffer(psmfplayer)
      if (psmfplayer.mediaengine.IsVideoEnd()) {
        break
      }
    }

    // Seek is done, so forget about it.
    psmfplayer.seekDestTimeStamp = 0
    return true
  }

  function scePsmfPlayerStart(psmfPlayer, psmfPlayerData, initPts) {
    var psmfplayer = getPsmfPlayer(psmfPlayer)
    var engine
    var playMode
    var videoCodec
    var videoStreamNum
    var audioCodec
    var audioStreamNum
    var delayUs
    var dist
    var buf
    var size
    var psmf
    var lastOffset
    var i
    if (!psmfplayer || psmfplayer.status === PSMF_PLAYER_STATUS_INIT) {
      return SCE_PSMFPLAYER_ERROR_INVALID_STATUS
    }
    engine = psmfplayer.mediaengine

    if (!Memory_IsValidRange(psmfPlayerData, PSMF_PLAY_SIZE)) {
      // Crashes on a PSP.
      return SCE_KERNEL_ERROR_ILLEGAL_ADDRESS
    }
    playMode = Memory_Read_U32(psmfPlayerData + PSMF_PLAY_playMode) | 0
    videoCodec = Memory_Read_U32(psmfPlayerData + PSMF_PLAY_videoCodec) | 0
    videoStreamNum =
      Memory_Read_U32(psmfPlayerData + PSMF_PLAY_videoStreamNum) | 0
    audioCodec = Memory_Read_U32(psmfPlayerData + PSMF_PLAY_audioCodec) | 0
    audioStreamNum =
      Memory_Read_U32(psmfPlayerData + PSMF_PLAY_audioStreamNum) | 0
    if (playMode < 0 || playMode > PSMF_PLAYER_MODE_REWIND) {
      return SCE_PSMFPLAYER_ERROR_INVALID_PARAM
    }
    if (initPts >= engine.getLastTimeStamp()) {
      // pts is outside video
      return SCE_PSMFPLAYER_ERROR_INVALID_PARAM
    }

    if (psmfplayer.totalAudioStreams > 0) {
      if (audioCodec !== 0x0f && audioCodec !== 0x01) {
        ERROR_LOG(
          "ME",
          "scePsmfPlayerStart: invalid audio codec %02x",
          audioCodec
        )
        return SCE_PSMFPLAYER_ERROR_INVALID_STREAM
      }
      if (audioStreamNum >= psmfplayer.totalAudioStreams) {
        ERROR_LOG(
          "ME",
          "scePsmfPlayerStart: unable to change audio stream to %d",
          audioStreamNum
        )
        return SCE_PSMFPLAYER_ERROR_INVALID_CONFIG
      }
    }
    if (videoCodec !== 0x0e && videoCodec !== 0x00) {
      ERROR_LOG(
        "ME",
        "scePsmfPlayerStart: invalid video codec %02x",
        videoCodec
      )
      return SCE_PSMFPLAYER_ERROR_INVALID_STREAM
    }
    if (videoStreamNum < 0 || videoStreamNum >= psmfplayer.totalVideoStreams) {
      ERROR_LOG(
        "ME",
        "scePsmfPlayerStart: unable to change video stream to %d",
        videoStreamNum
      )
      return SCE_PSMFPLAYER_ERROR_INVALID_CONFIG
    }

    if (
      playMode === PSMF_PLAYER_MODE_FORWARD ||
      playMode === PSMF_PLAYER_MODE_REWIND
    ) {
      if (psmfplayer.playerVersion === PSMF_PLAYER_VERSION_BASIC) {
        WARN_LOG("ME", "scePsmfPlayerStart: no EP data for FORWARD/REWIND")
        return SCE_PSMFPLAYER_ERROR_INVALID_PARAM
      }
    }
    if (
      playMode !== PSMF_PLAYER_MODE_PLAY &&
      playMode !== PSMF_PLAYER_MODE_PAUSE
    ) {
      WARN_LOG("ME", "scePsmfPlayerStart: unsupported playMode %d", playMode)
    }

    if (
      psmfplayer.playerVersion === PSMF_PLAYER_VERSION_BASIC &&
      initPts !== 0
    ) {
      ERROR_LOG("ME", "scePsmfPlayerStart: unable to seek without EPmap")
      return SCE_PSMFPLAYER_ERROR_INVALID_PARAM
    }

    psmfplayer.AbortFinish()
    engine.setVideoStream(videoStreamNum)
    psmfplayer.videoCodec = videoCodec
    psmfplayer.videoStreamNum = videoStreamNum
    if (psmfplayer.totalAudioStreams > 0) {
      engine.setAudioStream(audioStreamNum)
      psmfplayer.audioCodec = audioCodec
      psmfplayer.audioStreamNum = audioStreamNum
    }
    psmfplayer.playMode = playMode
    psmfplayer.playSpeed =
      Memory_Read_U32(psmfPlayerData + PSMF_PLAY_playSpeed) | 0

    // Does not alter current pts, it just catches up when Update()/etc. get
    // there.

    delayUs = psmfplayer.status === PSMF_PLAYER_STATUS_PLAYING ? 3000 : 0
    if (delayUs === 0) {
      psmfplayer.status = PSMF_PLAYER_STATUS_PLAYING
    } else {
      DelayPsmfStateChange(psmfPlayer, PSMF_PLAYER_STATUS_PLAYING, delayUs)
    }
    psmfplayer.warmUp = 0

    engine.openContext()

    dist = initPts - engine.getVideoTimeStamp()
    if (dist < 0 || dist > PSMF_VIDEO_FRAME_DURATION_TS * 60) {
      // When seeking backwards, we just start populating the stream from the
      // start.
      pspFileSystem_SeekFile(psmfplayer.filehandle, 0, FILEMOVE_BEGIN)

      buf = psmfplayer.tempbuf
      size = pspFileSystem_ReadFile(
        psmfplayer.filehandle,
        buf,
        PSMF_TEMPBUF_SIZE
      )
      engine.loadStream(buf, size, Math.max(2048 * 500, PSMF_TEMPBUF_SIZE))

      psmf = new Psmf(psmfplayer.tempbuf, 0)

      lastOffset = 0
      for (i = 0; i < psmf.EPMap.length; i++) {
        if (initPts <= psmf.EPMap[i].EPPts - psmf.presentationStartTime) {
          break
        }
        lastOffset = psmf.EPMap[i].EPOffset
      }

      psmfplayer.readSize = lastOffset * 2048
      pspFileSystem_SeekFile(
        psmfplayer.filehandle,
        psmfplayer.fileoffset + psmfplayer.readSize,
        FILEMOVE_BEGIN
      )

      _PsmfPlayerFillRingbuffer(psmfplayer)
    }

    psmfplayer.seekDestTimeStamp = initPts
    __PsmfPlayerContinueSeek(psmfplayer)
    return delayUs === 0 ? 0 : hleDelayResult(0, "psmfplayer start", delayUs)
  }

  function scePsmfPlayerDelete(psmfPlayer) {
    var psmfplayer = getPsmfPlayer(psmfPlayer)
    if (!psmfplayer) {
      return SCE_PSMFPLAYER_ERROR_INVALID_STATUS
    }

    psmfplayer.Delete()

    delete psmfPlayerMap[Memory_Read_U32(psmfPlayer) >>> 0]
    Memory_Write_U32(0, psmfPlayer)

    return hleDelayResult(0, "psmfplayer deleted", 20000)
  }

  function scePsmfPlayerUpdate(psmfPlayer) {
    var psmfplayer = getPsmfPlayer(psmfPlayer)
    if (!psmfplayer || psmfplayer.status < PSMF_PLAYER_STATUS_PLAYING) {
      return SCE_PSMFPLAYER_ERROR_INVALID_STATUS
    }

    if (psmfplayer.HasReachedEnd()) {
      if (
        psmf_videoLoopStatus === PSMF_PLAYER_CONFIG_NO_LOOP &&
        psmfplayer.videoStep >= 1
      ) {
        if (psmfplayer.status !== PSMF_PLAYER_STATUS_PLAYING_FINISHED) {
          psmfplayer.ScheduleFinish(psmfPlayer)
        }
      }
    }
    psmfplayer.videoStep++
    return 0
  }

  function scePsmfPlayerReleasePsmf(psmfPlayer) {
    var psmfplayer = getPsmfPlayer(psmfPlayer)
    if (!psmfplayer || psmfplayer.status < PSMF_PLAYER_STATUS_STANDBY) {
      return SCE_PSMFPLAYER_ERROR_INVALID_STATUS
    }
    psmfplayer.status = PSMF_PLAYER_STATUS_INIT
    return 0
  }

  function __PsmfUpdatePts(psmfplayer, videoData) {
    // getVideoTimestamp() includes the frame duration, remove it for this frame's
    // pts.
    psmfplayer.psmfPlayerAvcAu_pts =
      psmfplayer.mediaengine.getVideoTimeStamp() - PSMF_VIDEO_FRAME_DURATION_TS
    Memory_Write_U32(
      psmfplayer.psmfPlayerAvcAu_pts,
      videoData + PSMF_VIDEO_displaypts
    )
  }

  function scePsmfPlayerGetVideoData(psmfPlayer, videoDataAddr) {
    var psmfplayer = getPsmfPlayer(psmfPlayer)
    var engine
    var frameWidth
    var displaybuf
    var doVideoStep = true
    var deltapts
    var bufw
    var mode
    if (!psmfplayer || psmfplayer.status < PSMF_PLAYER_STATUS_PLAYING) {
      return SCE_PSMFPLAYER_ERROR_INVALID_STATUS
    }
    engine = psmfplayer.mediaengine
    if (!Memory_IsValidRange(videoDataAddr, PSMF_VIDEO_SIZE)) {
      // Technically just crashes if videoData is not valid.
      return SCE_KERNEL_ERROR_INVALID_POINTER
    }
    frameWidth = Memory_Read_U32(videoDataAddr + PSMF_VIDEO_frameWidth) | 0
    if (frameWidth < 0) {
      return SCE_KERNEL_ERROR_PRIV_REQUIRED
    }
    if (frameWidth !== 0 && frameWidth < engine.VideoWidth()) {
      return SCE_KERNEL_ERROR_INVALID_VALUE
    }

    hleEatCycles(20000)

    if (!__PsmfPlayerContinueSeek(psmfplayer)) {
      return SCE_PSMFPLAYER_ERROR_NO_MORE_DATA
    }

    // On a real PSP, this takes a potentially variable amount of time.
    // Normally a minimum of 3 without audio, 5 with.  But if you don't delay
    // sufficiently between, hundreds. It should be okay if we start videos
    // quicker, but some games expect the first couple to fail.
    if (psmfplayer.warmUp < PSMF_PLAYER_WARMUP_FRAMES) {
      ++psmfplayer.warmUp
      return SCE_PSMFPLAYER_ERROR_NO_MORE_DATA
    }
    psmfplayer.warmUp = 10000

    // It's fine to pass an invalid value here if it's still warming up, but after
    // that it's not okay.
    displaybuf = Memory_Read_U32(videoDataAddr + PSMF_VIDEO_displaybuf)
    if (!Memory_IsValidAddress(displaybuf)) {
      return SCE_KERNEL_ERROR_INVALID_POINTER
    }

    if (psmfplayer.playMode === PSMF_PLAYER_MODE_PAUSE) {
      doVideoStep = false
    } else if (!engine.IsNoAudioData() && engine.IsActuallyPlayingAudio()) {
      deltapts = engine.getVideoTimeStamp() - engine.getAudioTimeStamp()
      // Don't skip the very first frame, sometimes audio starts with an early
      // timestamp.
      if (deltapts > 0 && engine.getVideoTimeStamp() > 0) {
        // Don't advance, just return the same frame again.
        doVideoStep = false
      } else {
        // This is an approximation, it should allow a certain amount ahead before
        // skipping frames.
        while (
          !engine.IsVideoEnd() &&
          deltapts <= -(PSMF_VIDEO_FRAME_DURATION_TS * 5)
        ) {
          engine.stepVideo(psmf_videoPixelMode, true)
          deltapts = engine.getVideoTimeStamp() - engine.getAudioTimeStamp()
        }
      }
    } else {
      // No audio, based on Update() calls.  playSpeed doesn't seem to matter?
      if (psmfplayer.videoStep <= 1 && engine.getVideoTimeStamp() > 0) {
        doVideoStep = false
      } else {
        psmfplayer.videoStep = 0
      }
    }

    if (doVideoStep) {
      engine.stepVideo(psmf_videoPixelMode)
    }

    // It seems the frameWidth is rounded down to even values, and defaults to
    // 512.
    bufw = frameWidth === 0 ? 512 : frameWidth & ~1
    // Always write the video frame, even after the video has ended.
    mode = psmf_videoPixelMode
    engine.writeVideoImage(displaybuf, bufw, mode, function (displaybufSize) {
      gpu_PerformWriteFormattedFromMemory(
        displaybuf,
        displaybufSize,
        bufw,
        mode,
        0
      )
    })
    __PsmfUpdatePts(psmfplayer, videoDataAddr)

    _PsmfPlayerFillRingbuffer(psmfplayer)

    return hleDelayResult(0, "psmfPlayer video decode", 3000)
  }

  function scePsmfPlayerGetAudioData(psmfPlayer, audioDataAddr) {
    var psmfplayer = getPsmfPlayer(psmfPlayer)
    var ret = 0
    if (!psmfplayer || psmfplayer.status < PSMF_PLAYER_STATUS_PLAYING) {
      return SCE_PSMFPLAYER_ERROR_INVALID_STATUS
    }
    if (!Memory_IsValidAddress(audioDataAddr)) {
      return SCE_KERNEL_ERROR_INVALID_POINTER
    }

    // Don't return audio frames before we would return video frames.
    if (psmfplayer.warmUp < PSMF_PLAYER_WARMUP_FRAMES) {
      return SCE_PSMFPLAYER_ERROR_NO_MORE_DATA
    }

    if (psmfplayer.playMode === PSMF_PLAYER_MODE_PAUSE) {
      return SCE_PSMFPLAYER_ERROR_NO_MORE_DATA
    }

    if (psmfplayer.mediaengine.getAudioSamples(audioDataAddr) === 0) {
      if (
        psmfplayer.totalAudioStreams > 0 &&
        psmfplayer.psmfPlayerAvcAu_pts <
          psmfplayer.totalDurationTimestamp - PSMF_VIDEO_FRAME_DURATION_TS
      ) {
        // Write zeros for any missing trailing frames so it syncs with the video.
        Memory_Memset(audioDataAddr, 0, psmf_audioSamplesBytes)
      } else {
        ret = SCE_PSMFPLAYER_ERROR_NO_MORE_DATA
      }
    }

    hleEatCycles(ret !== 0 ? 10000 : 30000)
    hleReSchedule("psmfplayer audio decode")
    return ret
  }

  function scePsmfPlayerGetCurrentStatus(psmfPlayer) {
    var psmfplayer = getPsmfPlayer(psmfPlayer)
    if (!psmfplayer || psmfplayer.status === PSMF_PLAYER_STATUS_NONE) {
      return SCE_PSMFPLAYER_ERROR_INVALID_STATUS
    }
    return psmfplayer.status
  }

  function scePsmfPlayerGetCurrentPts(psmfPlayer, currentPtsAddr) {
    var psmfplayer = getPsmfPlayer(psmfPlayer)
    if (!psmfplayer || psmfplayer.status < PSMF_PLAYER_STATUS_STANDBY) {
      return SCE_PSMFPLAYER_ERROR_INVALID_STATUS
    }
    if (psmfplayer.psmfPlayerAvcAu_pts < 0) {
      return SCE_PSMFPLAYER_ERROR_NO_MORE_DATA
    }
    if (Memory_IsValidAddress(currentPtsAddr)) {
      Memory_Write_U32(psmfplayer.psmfPlayerAvcAu_pts, currentPtsAddr)
    }
    return 0
  }

  function scePsmfPlayerGetPsmfInfo(
    psmfPlayer,
    psmfInfoAddr,
    widthAddr,
    heightAddr
  ) {
    var psmfplayer
    if (
      !Memory_IsValidAddress(psmfPlayer) ||
      !Memory_IsValidRange(psmfInfoAddr, PSMF_INFO_SIZE)
    ) {
      // PSP would crash.
      return SCE_KERNEL_ERROR_ILLEGAL_ADDRESS
    }

    psmfplayer = getPsmfPlayer(psmfPlayer)
    if (!psmfplayer || psmfplayer.status < PSMF_PLAYER_STATUS_STANDBY) {
      return SCE_PSMFPLAYER_ERROR_INVALID_STATUS
    }

    // The first frame is at 0, so subtract one frame's duration to get the last
    // frame's timestamp.
    Memory_Write_U32(
      psmfplayer.totalDurationTimestamp - PSMF_VIDEO_FRAME_DURATION_TS,
      psmfInfoAddr + PSMF_INFO_lastFrameTS
    )
    Memory_Write_U32(
      psmfplayer.totalVideoStreams,
      psmfInfoAddr + PSMF_INFO_numVideoStreams
    )
    Memory_Write_U32(
      psmfplayer.totalAudioStreams,
      psmfInfoAddr + PSMF_INFO_numAudioStreams
    )
    // pcm stream num?
    Memory_Write_U32(0, psmfInfoAddr + PSMF_INFO_numPCMStreams)
    Memory_Write_U32(
      psmfplayer.playerVersion,
      psmfInfoAddr + PSMF_INFO_playerVersion
    )

    if (psmfPlayerLibVersion === 0x03090510) {
      // LocoRoco 2 depends on these for sizing its video output. Without this,
      // its height is zero and nothing is drawn. Can't ask mediaengine for
      // width/height here, it's too early, so we grabbed it from the header in
      // scePsmfPlayerSetPsmf.
      if (Memory_IsValidAddress(widthAddr) && psmfplayer.videoWidth) {
        Memory_Write_U32(psmfplayer.videoWidth, widthAddr)
      }
      if (Memory_IsValidAddress(heightAddr) && psmfplayer.videoHeight) {
        Memory_Write_U32(psmfplayer.videoHeight, heightAddr)
      }
    }
    return 0
  }

  function scePsmfPlayerGetCurrentPlayMode(
    psmfPlayer,
    playModeAddr,
    playSpeedAddr
  ) {
    var psmfplayer = getPsmfPlayer(psmfPlayer)
    if (!psmfplayer) {
      return SCE_PSMFPLAYER_ERROR_INVALID_STATUS
    }
    if (Memory_IsValidAddress(playModeAddr)) {
      Memory_Write_U32(psmfplayer.playMode, playModeAddr)
    }
    if (Memory_IsValidAddress(playSpeedAddr)) {
      Memory_Write_U32(psmfplayer.playSpeed, playSpeedAddr)
    }
    return 0
  }

  function scePsmfPlayerGetCurrentVideoStream(
    psmfPlayer,
    videoCodecAddr,
    videoStreamNumAddr
  ) {
    var psmfplayer = getPsmfPlayer(psmfPlayer)
    if (!psmfplayer || psmfplayer.status === PSMF_PLAYER_STATUS_INIT) {
      return SCE_PSMFPLAYER_ERROR_INVALID_STATUS
    }
    if (Memory_IsValidAddress(videoCodecAddr)) {
      Memory_Write_U32(
        psmfplayer.videoCodec === 0x0e ? 0 : psmfplayer.videoCodec,
        videoCodecAddr
      )
    }
    if (Memory_IsValidAddress(videoStreamNumAddr)) {
      Memory_Write_U32(psmfplayer.videoStreamNum, videoStreamNumAddr)
    }
    return 0
  }

  function scePsmfPlayerGetCurrentAudioStream(
    psmfPlayer,
    audioCodecAddr,
    audioStreamNumAddr
  ) {
    var psmfplayer = getPsmfPlayer(psmfPlayer)
    if (!psmfplayer || psmfplayer.status === PSMF_PLAYER_STATUS_INIT) {
      return SCE_PSMFPLAYER_ERROR_INVALID_STATUS
    }
    if (Memory_IsValidAddress(audioCodecAddr)) {
      Memory_Write_U32(
        psmfplayer.audioCodec === 0x0f ? 1 : psmfplayer.audioCodec,
        audioCodecAddr
      )
    }
    if (Memory_IsValidAddress(audioStreamNumAddr)) {
      Memory_Write_U32(psmfplayer.audioStreamNum, audioStreamNumAddr)
    }
    return 0
  }

  // The buffer is not used: the player reads through its own.
  function scePsmfPlayerSetTempBuf(psmfPlayer, tempBufAddr, tempBufSize) {
    var psmfplayer = getPsmfPlayer(psmfPlayer)
    if (!psmfplayer || psmfplayer.status !== PSMF_PLAYER_STATUS_INIT) {
      return SCE_PSMFPLAYER_ERROR_INVALID_STATUS
    }
    if (tempBufSize >>> 0 < 0x00010000) {
      return SCE_PSMFPLAYER_ERROR_INVALID_PARAM
    }
    return 0
  }

  function scePsmfPlayerChangePlayMode(psmfPlayer, playMode, playSpeed) {
    var psmfplayer = getPsmfPlayer(psmfPlayer)
    if (!psmfplayer || psmfplayer.status < PSMF_PLAYER_STATUS_PLAYING) {
      return SCE_PSMFPLAYER_ERROR_INVALID_STATUS
    }
    if (playMode < 0 || playMode > PSMF_PLAYER_MODE_REWIND) {
      return SCE_PSMFPLAYER_ERROR_INVALID_CONFIG
    }

    if (
      playMode === PSMF_PLAYER_MODE_FORWARD ||
      playMode === PSMF_PLAYER_MODE_REWIND
    ) {
      if (psmfplayer.playerVersion === PSMF_PLAYER_VERSION_BASIC) {
        ERROR_LOG(
          "ME",
          "scePsmfPlayerChangePlayMode: no EP data for FORWARD/REWIND"
        )
        return SCE_PSMFPLAYER_ERROR_INVALID_STREAM
      }
      psmfplayer.playSpeed = playSpeed
      WARN_LOG(
        "ME",
        "scePsmfPlayerChangePlayMode: unsupported playMode %d",
        playMode
      )
    } else if (psmfplayer.playSpeed !== playSpeed) {
      WARN_LOG("ME", "scePsmfPlayerChangePlayMode: play speed not changed")
    }

    psmfplayer.playMode = playMode
    return 0
  }

  function scePsmfPlayerSelectAudio(psmfPlayer) {
    var psmfplayer = getPsmfPlayer(psmfPlayer)
    var next
    if (!psmfplayer || psmfplayer.status !== PSMF_PLAYER_STATUS_PLAYING) {
      return SCE_PSMFPLAYER_ERROR_INVALID_STATUS
    }
    next = psmfplayer.audioStreamNum + 1
    if (next >= psmfplayer.totalAudioStreams) {
      next = 0
    }
    if (
      next === psmfplayer.audioStreamNum ||
      !psmfplayer.mediaengine.setAudioStream(next)
    ) {
      ERROR_LOG("ME", "scePsmfPlayerSelectAudio: no stream to switch to")
      return SCE_PSMFPLAYER_ERROR_INVALID_STREAM
    }
    psmfplayer.audioStreamNum = next
    return 0
  }

  function scePsmfPlayerSelectVideo(psmfPlayer) {
    var psmfplayer = getPsmfPlayer(psmfPlayer)
    var next
    if (!psmfplayer || psmfplayer.status !== PSMF_PLAYER_STATUS_PLAYING) {
      return SCE_PSMFPLAYER_ERROR_INVALID_STATUS
    }
    next = psmfplayer.videoStreamNum + 1
    if (next >= psmfplayer.totalVideoStreams) {
      next = 0
    }
    if (
      next === psmfplayer.videoStreamNum ||
      !psmfplayer.mediaengine.setVideoStream(next)
    ) {
      ERROR_LOG("ME", "scePsmfPlayerSelectVideo: no stream to switch to")
      return SCE_PSMFPLAYER_ERROR_INVALID_STREAM
    }
    psmfplayer.videoStreamNum = next
    return 0
  }

  function scePsmfPlayerSelectSpecificVideo(
    psmfPlayer,
    videoCodec,
    videoStreamNum
  ) {
    var psmfplayer = getPsmfPlayer(psmfPlayer)
    var delay
    if (!psmfplayer || psmfplayer.status !== PSMF_PLAYER_STATUS_PLAYING) {
      return SCE_PSMFPLAYER_ERROR_INVALID_STATUS
    }
    if (psmfplayer.totalVideoStreams < 2) {
      return SCE_PSMFPLAYER_ERROR_INVALID_STREAM
    }
    if (videoStreamNum < 0 || videoStreamNum >= psmfplayer.totalVideoStreams) {
      return SCE_PSMFPLAYER_ERROR_INVALID_CONFIG
    }
    if (videoCodec !== 0x0e && videoCodec !== 0x00) {
      return SCE_PSMFPLAYER_ERROR_INVALID_STREAM
    }
    if (!psmfplayer.mediaengine.setVideoStream(videoStreamNum)) {
      return SCE_PSMFPLAYER_ERROR_INVALID_STREAM
    }

    delay = psmfplayer.videoStreamNum !== videoStreamNum
    psmfplayer.videoCodec = videoCodec
    psmfplayer.videoStreamNum = videoStreamNum
    return delay ? hleDelayResult(0, "psmf select video", 100) : 0
  }

  // WARNING: This function appears to be buggy in most libraries.
  function scePsmfPlayerSelectSpecificAudio(
    psmfPlayer,
    audioCodec,
    audioStreamNum
  ) {
    var psmfplayer = getPsmfPlayer(psmfPlayer)
    var delay
    if (!psmfplayer || psmfplayer.status !== PSMF_PLAYER_STATUS_PLAYING) {
      return SCE_PSMFPLAYER_ERROR_INVALID_STATUS
    }
    if (psmfplayer.totalAudioStreams < 2) {
      return SCE_PSMFPLAYER_ERROR_INVALID_STREAM
    }
    if (audioStreamNum < 0 || audioStreamNum >= psmfplayer.totalAudioStreams) {
      return SCE_PSMFPLAYER_ERROR_INVALID_CONFIG
    }
    if (audioCodec !== 0x0f && audioCodec !== 0x01) {
      return SCE_PSMFPLAYER_ERROR_INVALID_STREAM
    }
    if (!psmfplayer.mediaengine.setAudioStream(audioStreamNum)) {
      return SCE_PSMFPLAYER_ERROR_INVALID_STREAM
    }

    delay = psmfplayer.audioStreamNum !== audioStreamNum
    psmfplayer.audioCodec = audioCodec
    psmfplayer.audioStreamNum = audioStreamNum
    return delay ? hleDelayResult(0, "psmf select audio", 100) : 0
  }

  function scePsmfPlayerConfigPlayer(psmfPlayer, configMode, configAttr) {
    if (!getPsmfPlayer(psmfPlayer)) {
      return SCE_PSMFPLAYER_ERROR_INVALID_STATUS
    }
    // This one works in any status as long as it's created.

    if (configMode === PSMF_PLAYER_CONFIG_MODE_LOOP) {
      if (configAttr !== 0 && configAttr !== 1) {
        return SCE_PSMFPLAYER_ERROR_INVALID_PARAM
      }
      psmf_videoLoopStatus = configAttr
    } else if (configMode === PSMF_PLAYER_CONFIG_MODE_PIXEL_TYPE) {
      if (configAttr < -1 || configAttr > 3) {
        return SCE_PSMFPLAYER_ERROR_INVALID_PARAM
      }
      // Does -1 mean default or something? At least for one video, this was the
      // same as 8888.
      psmf_videoPixelMode =
        configAttr !== -1 ? configAttr : GE_CMODE_32BIT_ABGR8888
    } else {
      return SCE_PSMFPLAYER_ERROR_INVALID_CONFIG
    }
    return 0
  }

  function __PsmfPlayerFinish(psmfPlayer) {
    var psmfplayer = getPsmfPlayer(psmfPlayer)
    if (!psmfplayer || psmfplayer.status !== PSMF_PLAYER_STATUS_PLAYING) {
      return SCE_PSMFPLAYER_ERROR_INVALID_STATUS
    }
    psmfplayer.status = PSMF_PLAYER_STATUS_PLAYING_FINISHED
    return 0
  }

  function Register_scePsmf() {
    RegisterHLEModule("scePsmf", [
      [
        0xc22c8327,
        scePsmfSetPsmf,
        "scePsmfSetPsmf",
        "x",
        "xx",
        HLE_CLEAR_STACK_BYTES,
        0x50,
      ],
      [
        0xc7db3a5b,
        scePsmfGetCurrentStreamType,
        "scePsmfGetCurrentStreamType",
        "i",
        "xpp",
        HLE_CLEAR_STACK_BYTES,
        0x50,
      ],
      [
        0x28240568,
        scePsmfGetCurrentStreamNumber,
        "scePsmfGetCurrentStreamNumber",
        "i",
        "x",
      ],
      [
        0x1e6d9013,
        scePsmfSpecifyStreamWithStreamType,
        "scePsmfSpecifyStreamWithStreamType",
        "i",
        "xii",
        HLE_CLEAR_STACK_BYTES,
        0x20,
      ],
      [
        0x0c120e1d,
        scePsmfSpecifyStreamWithStreamTypeNumber,
        "scePsmfSpecifyStreamWithStreamTypeNumber",
        "i",
        "xii",
      ],
      [
        0x4bc9bde0,
        scePsmfSpecifyStream,
        "scePsmfSpecifyStream",
        "i",
        "xi",
        HLE_CLEAR_STACK_BYTES,
        0x40,
      ],
      [
        0x76d3aeba,
        scePsmfGetPresentationStartTime,
        "scePsmfGetPresentationStartTime",
        "x",
        "xx",
        HLE_CLEAR_STACK_BYTES,
        0x10,
      ],
      [
        0xbd8ae0d8,
        scePsmfGetPresentationEndTime,
        "scePsmfGetPresentationEndTime",
        "x",
        "xx",
        HLE_CLEAR_STACK_BYTES,
        0x10,
      ],
      [
        0xeaed89cd,
        scePsmfGetNumberOfStreams,
        "scePsmfGetNumberOfStreams",
        "i",
        "x",
        HLE_CLEAR_STACK_BYTES,
        0x10,
      ],
      [
        0x7491c438,
        scePsmfGetNumberOfEPentries,
        "scePsmfGetNumberOfEPentries",
        "x",
        "x",
        HLE_CLEAR_STACK_BYTES,
        0x10,
      ],
      [
        0x0ba514e5,
        scePsmfGetVideoInfo,
        "scePsmfGetVideoInfo",
        "i",
        "xp",
        HLE_CLEAR_STACK_BYTES,
        0x20,
      ],
      [
        0xa83f7113,
        scePsmfGetAudioInfo,
        "scePsmfGetAudioInfo",
        "i",
        "xp",
        HLE_CLEAR_STACK_BYTES,
        0x20,
      ],
      [
        0x971a3a90,
        scePsmfCheckEPMap,
        "scePsmfCheckEPmap",
        "x",
        "x",
        HLE_CLEAR_STACK_BYTES,
        0x10,
      ],
      [
        0x68d42328,
        scePsmfGetNumberOfSpecificStreams,
        "scePsmfGetNumberOfSpecificStreams",
        "i",
        "xi",
        HLE_CLEAR_STACK_BYTES,
        0x20,
      ],
      [
        0x5b70fcc1,
        scePsmfQueryStreamOffset,
        "scePsmfQueryStreamOffset",
        "x",
        "xx",
      ],
      [0x9553cc91, scePsmfQueryStreamSize, "scePsmfQueryStreamSize", "x", "xx"],
      [0xb78eb9e9, scePsmfGetHeaderSize, "scePsmfGetHeaderSize", "x", "xx"],
      [0xa5ebfe81, scePsmfGetStreamSize, "scePsmfGetStreamSize", "x", "xx"],
      [0xe1283895, scePsmfGetPsmfVersion, "scePsmfGetPsmfVersion", "x", "x"],
      [
        0x2673646b,
        scePsmfVerifyPsmf,
        "scePsmfVerifyPsmf",
        "x",
        "x",
        HLE_CLEAR_STACK_BYTES,
        0x100,
      ],
      [
        0x4e624a34,
        scePsmfGetEPWithId,
        "scePsmfGetEPWithId",
        "x",
        "xix",
        HLE_CLEAR_STACK_BYTES,
        0x10,
      ],
      [
        0x7c0e7ac3,
        scePsmfGetEPWithTimestamp,
        "scePsmfGetEPWithTimestamp",
        "x",
        "xxx",
        HLE_CLEAR_STACK_BYTES,
        0x10,
      ],
      [
        0x5f457515,
        scePsmfGetEPidWithTimestamp,
        "scePsmfGetEPidWithTimestamp",
        "x",
        "xx",
        HLE_CLEAR_STACK_BYTES,
        0x20,
      ],
      [0x43ac7dbb, null, "scePsmfGetPsmfMark", "?", ""],
      [0xde78e9fc, null, "scePsmfGetNumberOfPsmfMarks", "?", ""],
    ])
  }

  function Register_scePsmfPlayer() {
    RegisterHLEModule("scePsmfPlayer", [
      [0x235d8787, scePsmfPlayerCreate, "scePsmfPlayerCreate", "i", "xx"],
      [0x1078c008, scePsmfPlayerStop, "scePsmfPlayerStop", "i", "x"],
      [
        0x1e57a8e7,
        scePsmfPlayerConfigPlayer,
        "scePsmfPlayerConfigPlayer",
        "x",
        "xii",
      ],
      [0x2beb1569, scePsmfPlayerBreak, "scePsmfPlayerBreak", "i", "x"],
      [0x3d6d25a9, scePsmfPlayerSetPsmf, "scePsmfPlayerSetPsmf", "i", "xs"],
      [0x58b83577, scePsmfPlayerSetPsmfCB, "scePsmfPlayerSetPsmfCB", "i", "xs"],
      [
        0x3ea82a4b,
        scePsmfPlayerGetAudioOutSize,
        "scePsmfPlayerGetAudioOutSize",
        "i",
        "x",
      ],
      [
        0x3ed62233,
        scePsmfPlayerGetCurrentPts,
        "scePsmfPlayerGetCurrentPts",
        "x",
        "xx",
      ],
      [
        0x46f61f8b,
        scePsmfPlayerGetVideoData,
        "scePsmfPlayerGetVideoData",
        "i",
        "xx",
      ],
      [
        0x68f07175,
        scePsmfPlayerGetCurrentAudioStream,
        "scePsmfPlayerGetCurrentAudioStream",
        "x",
        "xxx",
      ],
      [
        0x75f03fa2,
        scePsmfPlayerSelectSpecificVideo,
        "scePsmfPlayerSelectSpecificVideo",
        "x",
        "xii",
      ],
      [
        0x85461eff,
        scePsmfPlayerSelectSpecificAudio,
        "scePsmfPlayerSelectSpecificAudio",
        "x",
        "xii",
      ],
      [
        0x8a9ebdcd,
        scePsmfPlayerSelectVideo,
        "scePsmfPlayerSelectVideo",
        "x",
        "x",
      ],
      [0x95a84ee5, scePsmfPlayerStart, "scePsmfPlayerStart", "i", "xxi"],
      [0x9b71a274, scePsmfPlayerDelete, "scePsmfPlayerDelete", "i", "x"],
      [
        0x9ff2b2e7,
        scePsmfPlayerGetCurrentVideoStream,
        "scePsmfPlayerGetCurrentVideoStream",
        "x",
        "xxx",
      ],
      [0xa0b8ca55, scePsmfPlayerUpdate, "scePsmfPlayerUpdate", "i", "x"],
      [
        0xa3d81169,
        scePsmfPlayerChangePlayMode,
        "scePsmfPlayerChangePlayMode",
        "x",
        "xii",
      ],
      [
        0xb8d10c56,
        scePsmfPlayerSelectAudio,
        "scePsmfPlayerSelectAudio",
        "x",
        "x",
      ],
      [
        0xb9848a74,
        scePsmfPlayerGetAudioData,
        "scePsmfPlayerGetAudioData",
        "i",
        "xx",
      ],
      [
        0xdf089680,
        scePsmfPlayerGetPsmfInfo,
        "scePsmfPlayerGetPsmfInfo",
        "x",
        "xxxx",
      ],
      [
        0xe792cd94,
        scePsmfPlayerReleasePsmf,
        "scePsmfPlayerReleasePsmf",
        "i",
        "x",
      ],
      [
        0xf3efaa91,
        scePsmfPlayerGetCurrentPlayMode,
        "scePsmfPlayerGetCurrentPlayMode",
        "x",
        "xxx",
      ],
      [
        0xf8ef08a6,
        scePsmfPlayerGetCurrentStatus,
        "scePsmfPlayerGetCurrentStatus",
        "i",
        "x",
      ],
      [
        0x2d0e4e0a,
        scePsmfPlayerSetTempBuf,
        "scePsmfPlayerSetTempBuf",
        "i",
        "xxx",
      ],
      [
        0x76c0f4ae,
        scePsmfPlayerSetPsmfOffset,
        "scePsmfPlayerSetPsmfOffset",
        "i",
        "xsi",
      ],
      [
        0xa72db4f9,
        scePsmfPlayerSetPsmfOffsetCB,
        "scePsmfPlayerSetPsmfOffsetCB",
        "i",
        "xsi",
      ],
      [0x340c12cb, null, "scePsmfPlayer_340C12CB", "?", ""],
      // Fake function for PPSSPP's use.
      [0x05b193b7, __PsmfPlayerFinish, "__PsmfPlayerFinish", "i", "x"],
    ])
  }
