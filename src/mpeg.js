  // Core/HW/MediaEngine.cpp, Core/HLE/sceMpeg.cpp, Core/HLE/sceMpegbase.cpp and
  // Core/HLE/sceVideocodec.cpp: the videos of the PSP.
  //
  // There are two ways in. A game whose disc has mpeg.prx runs it, and that
  // module calls sceVideocodec (which decodes) and sceMpegbase (which converts
  // the colors). Otherwise sceMpeg is ours, on top of MediaEngine.
  //
  // JS: the pixels of a picture may not be there when the C++ writes them. The
  // functions that write them to memory do it in picture.WhenReady: the
  // emulation stands still until then (see videodecoder.js), so the game never
  // sees the difference.

  // --- Core/HLE/sceMpegbase.cpp: the conversion of colors ---
  //
  // From YCbCr as the DMACPLUS does it: limited range, BT.601, and the alpha is
  // zero, not opaque (Sword Art Online depends on it, because it does not clear
  // the alpha in the buffer it hands over).

  var csc_clamp = (function () {
    var t = new Uint8Array(1024)
    var i
    for (i = 0; i < 1024; i++) {
      t[i] = Math.max(0, Math.min(255, i - 384))
    }
    return t
  })()

  // Where something is converted before it goes to its place.
  var csc_scratch = null
  var csc_row = null

  function csc_Views(size) {
    var bytes = new Uint8Array(alignUp(size, 16))
    return {
      bytes: bytes,
      words: new Int32Array(bytes.buffer),
      halves: new Uint16Array(bytes.buffer),
    }
  }

  function csc_GetScratch(size) {
    if (!csc_scratch || csc_scratch.bytes.length < size) {
      csc_scratch = csc_Views(size)
    } else {
      fillArray(csc_scratch.words, 0, 0, (size + 3) >> 2)
    }
    return csc_scratch
  }

  // The planes of a picture, as AvcPicture has them.
  function csc_Planes(data, width, height) {
    var luma = width * height
    var width2 = width >> 1
    return {
      data: data,
      yOffset: 0,
      yStride: width,
      cbOffset: luma,
      crOffset: luma + width2 * (height >> 1),
      cStride: width2,
      cStep: 1,
    }
  }

  // Converts a rectangle, which lands at the origin of dest: an address, or the
  // start of scratch if there is one. destStride is in pixels.
  function MpegCscRange(
    dest,
    destStride,
    pixelMode,
    planes,
    rangeX,
    rangeY,
    rangeWidth,
    rangeHeight,
    scratch
  ) {
    var bpp = pixelMode === GE_CMODE_32BIT_ABGR8888 ? 4 : 2
    var views = scratch || { words: HEAP32, halves: HEAPU16 }
    var y
    var addr
    var out
    var o
    for (y = 0; y < rangeHeight; y++) {
      addr = y * destStride * bpp
      if (!scratch) {
        addr = Memory_Offset(dest + addr)
      }
      out = views
      o = addr
      if (addr & (bpp - 1)) {
        if (!csc_row || csc_row.bytes.length < rangeWidth * bpp) {
          csc_row = csc_Views(rangeWidth * bpp)
        }
        out = csc_row
        o = 0
      }
      if (bpp === 4) {
        csc_Row32(out.words, o >> 2, planes, rangeX, rangeY + y, rangeWidth)
      } else {
        csc_Row16(
          out.halves,
          o >> 1,
          pixelMode,
          planes,
          rangeX,
          rangeY + y,
          rangeWidth
        )
      }
      if (out === csc_row) {
        HEAPU8.set(csc_row.bytes.subarray(0, rangeWidth * bpp), addr)
      }
    }
  }

  function csc_Row32(out, o, planes, x, y, width) {
    var clamp = csc_clamp
    var data = planes.data
    var luma = planes.yOffset + y * planes.yStride
    var chroma = (y >> 1) * planes.cStride
    var cb = planes.cbOffset + chroma
    var cr = planes.crOffset + chroma
    var step = planes.cStep
    var end = x + width
    var r = 0
    var g = 0
    var b = 0
    var c
    var d
    var e
    var at
    var fresh = true
    for (; x < end; x++) {
      if (fresh || (x & 1) === 0) {
        at = (x >> 1) * step
        d = data[cb + at] - 128
        e = data[cr + at] - 128
        r = 409 * e + 98432 // 128 for the rounding, 384 * 256 for the table
        g = 98432 - 100 * d - 208 * e
        b = 516 * d + 98432
        fresh = false
      }
      c = 298 * (data[luma + x] - 16)
      out[o++] =
        clamp[(c + r) >> 8] |
        (clamp[(c + g) >> 8] << 8) |
        (clamp[(c + b) >> 8] << 16)
    }
  }

  function csc_Row16(out, o, pixelMode, planes, x, y, width) {
    var clamp = csc_clamp
    var data = planes.data
    var luma = planes.yOffset + y * planes.yStride
    var chroma = (y >> 1) * planes.cStride
    var cb = planes.cbOffset + chroma
    var cr = planes.crOffset + chroma
    var step = planes.cStep
    var end = x + width
    var r
    var g
    var b
    var c
    var d
    var e
    var at
    for (; x < end; x++) {
      at = (x >> 1) * step
      d = data[cb + at] - 128
      e = data[cr + at] - 128
      c = 298 * (data[luma + x] - 16) + 98432
      r = clamp[(c + 409 * e) >> 8]
      g = clamp[(c - 100 * d - 208 * e) >> 8]
      b = clamp[(c + 516 * d) >> 8]
      if (pixelMode === GE_CMODE_16BIT_BGR5650) {
        out[o++] = ((b >> 3) << 11) | ((g >> 2) << 5) | (r >> 3)
      } else if (pixelMode === GE_CMODE_16BIT_ABGR5551) {
        out[o++] = ((b >> 3) << 10) | ((g >> 3) << 5) | (r >> 3)
      } else {
        out[o++] = ((b >> 4) << 8) | ((g >> 4) << 4) | (r >> 4)
      }
    }
  }

  // DoSwizzleTex16 of GPU/Common/TextureDecoder.cpp. src are words, texptr an
  // address, pitch in bytes.
  function DoSwizzleTex16(src, texptr, bxc, byc, pitch) {
    var pitchBy32 = pitch >> 2
    var o = Memory_Offset(texptr) >> 2
    var by
    var bx
    var n
    var s
    for (by = 0; by < byc; by++) {
      for (bx = 0; bx < bxc; bx++) {
        s = by * 8 * pitchBy32 + bx * 4
        for (n = 0; n < 8; n++) {
          HEAP32[o] = src[s]
          HEAP32[o + 1] = src[s + 1]
          HEAP32[o + 2] = src[s + 2]
          HEAP32[o + 3] = src[s + 3]
          o += 4
          s += pitchBy32
        }
      }
    }
  }

  // --- Core/HW/MediaEngine.cpp ---

  var MediaEngine_MAX_RINGBUFFER_SIZE = 64 * 1024 * 1024

  // Access units that go to the browser before the game asks for them.
  var MEDIAENGINE_AHEAD = 6
  var MEDIAENGINE_FRAME = 3003

  function MediaEngine() {
    this.m_pCodecCtxs = {} // AvcDecoder, by the place of the stream
    this.m_streamIds = [] // those of the video streams, when it is open
    this.m_open = false
    this.m_pFrame = null // the last picture
    // The C++ allocates this with the first picture.
    this.m_buffer = false
    this.m_desWidth = 0
    this.m_desHeight = 0
    this.m_bufSize = 0x2000
    this.m_videopts = 0
    this.m_firstTimeStamp = 0
    this.m_lastTimeStamp = 0
    this.m_isVideoEnd = false
    this.m_videoStream = -1
    this.m_expectedVideoStreams = 0
    this.m_audioStream = -1
    this.m_decodingsize = 0
    this.m_pdata = null
    this.m_lastPts = -1
    this.m_demux = null
    this.m_audioContext = null
    this.m_audiopts = 0
    // In a movie, only AT3+ audio.
    this.m_audioType = PSP_CODEC_AT3PLUS
    this.m_ringbuffersize = 0
    this.m_mpegheader = new Uint8Array(0x10000)
    this.m_mpegheaderSize = 0x10000
    // JS: in place of the demuxer of FFmpeg.
    this.m_video = null
    this.m_readPos = 0 // how much of the stream it would have read
    this.m_pushed = 0
    this.m_waiting = [] // decoded, until it is their turn
    this.m_ptsBase = null
    this.m_maxPts = 0
  }

  // JS: the destructor.
  MediaEngine.prototype.closeMedia = function () {
    this.closeContext()
    this.m_pdata = null
    this.m_demux = null
    this.m_audioContext = null
    this.m_isVideoEnd = false
  }

  MediaEngine.prototype.SetupStreams = function () {
    var header = this.m_mpegheader
    var numStreams = psmf_ReadU16BE(header, 0x80)
    var videoStreamNum = -1
    var i
    var streamId
    if (psmf_ReadU32LE(header, 0) !== PSMF_MAGIC) {
      WARN_LOG("ME", "Could not setup streams, bad magic")
      return false
    }
    if (numStreams <= 0 || numStreams > 8) {
      // Looks crazy.
      WARN_LOG(
        "ME",
        "Could not setup streams, unexpected stream count: %d",
        numStreams
      )
      return false
    }
    // Looking good. Let's add those streams.
    for (i = 0; i < numStreams; i++) {
      streamId = header[0x82 + i * 16]
      // We only set video streams. We demux the audio stream separately.
      if ((streamId & PSMF_VIDEO_STREAM_ID) === PSMF_VIDEO_STREAM_ID) {
        ++videoStreamNum
        this.addVideoStream(videoStreamNum, streamId)
      }
    }
    // Add the streams to meet the expectation.
    for (i = videoStreamNum + 1; i < this.m_expectedVideoStreams; i++) {
      this.addVideoStream(i, -1)
    }
    return true
  }

  MediaEngine.prototype.openContext = function () {
    if (this.m_open || !this.m_pdata) {
      return false
    }
    this.m_decodingsize = 0
    this.m_bufSize = Math.max(this.m_bufSize, this.m_mpegheaderSize)
    this.m_open = true
    this.m_streamIds = []
    this.m_video = new PsmfVideoDemux()
    this.m_readPos = 0
    this.m_pushed = 0
    this.m_waiting = []
    this.m_ptsBase = null
    this.m_maxPts = 0
    // JS: FFmpeg finds the streams by itself when the header does not tell them.
    if (!this.SetupStreams()) {
      this.addVideoStream(0, -1)
    }
    if (this.m_videoStream >= this.m_streamIds.length) {
      WARN_LOG("ME", "Bad video stream %d", this.m_videoStream)
      this.m_videoStream = -1
    }
    if (this.m_videoStream === -1) {
      if (!this.m_streamIds.length) {
        return false
      }
      this.m_videoStream = 0
    }
    if (!this.setVideoStream(this.m_videoStream, true)) {
      return false
    }
    this.m_audioContext = CreateAudioDecoder(this.m_audioType)
    this.m_isVideoEnd = false
    return true
  }

  MediaEngine.prototype.closeContext = function () {
    var k
    for (k in this.m_pCodecCtxs) {
      this.m_pCodecCtxs[k].Close()
    }
    this.m_pCodecCtxs = {}
    this.m_buffer = false
    this.m_pFrame = null
    this.m_open = false
    this.m_video = null
    this.m_waiting = []
  }

  MediaEngine.prototype.loadStream = function (
    buffer,
    readSize,
    RingbufferSize
  ) {
    this.closeMedia()
    this.m_videopts = 0
    this.m_lastPts = -1
    this.m_audiopts = 0
    this.m_ringbuffersize = RingbufferSize
    this.m_pdata = new BufferQueue(RingbufferSize + 2048)
    this.m_pdata.push(buffer, 0, readSize, 0)
    this.m_firstTimeStamp = getMpegTimeStamp(
      buffer,
      PSMF_FIRST_TIMESTAMP_OFFSET
    )
    this.m_lastTimeStamp = getMpegTimeStamp(buffer, PSMF_LAST_TIMESTAMP_OFFSET)
    this.m_demux = new MpegDemux(
      RingbufferSize + 2048,
      psmf_ReadU32BE(buffer, 8) | 0
    )
    this.m_demux.addStreamData(buffer, 0, readSize)
    return true
  }

  MediaEngine.prototype.reloadStream = function () {
    return this.loadStream(this.m_mpegheader, 2048, this.m_ringbuffersize)
  }

  MediaEngine.prototype.addVideoStream = function (streamNum, streamId) {
    if (this.m_open) {
      // no need to add an existing stream.
      if (streamNum >>> 0 < this.m_streamIds.length) {
        return true
      }
      if (streamId === undefined || streamId === -1) {
        streamId = PSMF_VIDEO_STREAM_ID | streamNum
      }
      this.m_streamIds.push(streamId)
      if (streamNum >= this.m_expectedVideoStreams) {
        ++this.m_expectedVideoStreams
      }
      return true
    }
    if (streamNum >= this.m_expectedVideoStreams) {
      ++this.m_expectedVideoStreams
    }
    return false
  }

  // buffer is a Uint8Array, or null.
  MediaEngine.prototype.addStreamData = function (buffer, addSize) {
    var size = addSize
    var header = this.m_mpegheader
    var streamOffset
    var rest
    if (size > 0 && this.m_pdata) {
      if (!this.m_pdata.push(buffer, 0, size, 0)) {
        size = 0
      }
      if (this.m_demux) {
        this.m_demux.addStreamData(buffer, 0, addSize)
      }
      if (!this.m_open && this.m_pdata.getQueueSize() >= 2048) {
        this.m_mpegheaderSize = this.m_pdata.get_front(header, header.length)
        streamOffset = psmf_ReadU32BE(header, 8) | 0
        if (streamOffset >= 0 && streamOffset <= this.m_mpegheaderSize) {
          this.m_mpegheaderSize = streamOffset
          this.m_pdata.pop_front(null, this.m_mpegheaderSize)
          this.openContext()
          if (this.m_open) {
            rest = new Uint8Array(this.m_pdata.getQueueSize())
            this.m_pdata.get_front(rest, rest.length)
            this.pushVideo(rest)
          }
        }
      } else if (this.m_open && size > 0) {
        this.pushVideo(buffer.subarray(0, size))
      }
      // We added data, so... not the end anymore?
      this.m_isVideoEnd = false
    }
    return size
  }

  MediaEngine.prototype.pushVideo = function (bytes) {
    this.m_video.push(bytes)
    this.m_pushed += bytes.length
    this.decodeAhead()
  }

  MediaEngine.prototype.currentStream = function () {
    return this.m_video.getStream(this.m_streamIds[this.m_videoStream] & 15)
  }

  MediaEngine.prototype.decodeUnit = function (codec, au) {
    if (!au.fed) {
      au.fed = true
      codec.Feed(au.data, codec.nextIndex++)
      codec.decoded = []
      au.pic = codec.fed
      au.data = null
    }
  }

  MediaEngine.prototype.decodeAhead = function () {
    var codec = this.m_pCodecCtxs[this.m_videoStream]
    var aus = codec ? this.currentStream().aus : []
    var i
    for (i = 0; i < aus.length && i < MEDIAENGINE_AHEAD; i++) {
      this.decodeUnit(codec, aus[i])
    }
  }

  // av_read_frame, for the video stream: the next access unit, or null. It takes
  // from m_pdata what FFmpeg would have read to get to it.
  MediaEngine.prototype.readUnit = function () {
    var stream = this.currentStream()
    var streamSize = psmf_ReadU32BE(this.m_mpegheader, PSMF_STREAM_SIZE_OFFSET)
    var au
    var got
    var k
    var other
    // JS: the last unit only ends with the stream. FFmpeg also cuts it, and
    // decodes it broken, when the game is late with the data.
    if (
      !stream.aus.length &&
      (this.m_video.ended || (streamSize > 0 && this.m_pushed >= streamSize))
    ) {
      stream.flush(this.m_pushed)
    }
    au = stream.aus.length ? stream.aus.shift() : null
    while (!au || this.m_readPos < au.endPos) {
      got = this.m_pdata.pop_front(null, this.m_bufSize)
      if (got <= 0) {
        break
      }
      this.m_readPos += got
      this.m_decodingsize = got
    }
    // The other streams go by.
    for (k in this.m_video.streams) {
      other = this.m_video.streams[k]
      while (
        other !== stream &&
        other.aus.length &&
        other.aus[0].endPos <= this.m_readPos
      ) {
        other.aus.shift()
      }
    }
    return au
  }

  // The time of a picture, -1 if there is no way to know it. Only some access
  // units say it: the others follow by the order of showing.
  MediaEngine.prototype.unitPts = function (au) {
    var pic = au.pic
    var order = (pic.poc + 1) >> 1
    var base = this.m_ptsBase
    var pts
    if (au.pts >= 0) {
      base = { pts: au.pts, order: order, sequence: pic.sequence }
    } else if (base && base.sequence !== pic.sequence) {
      base = {
        pts: this.m_maxPts + MEDIAENGINE_FRAME,
        order: 0,
        sequence: pic.sequence,
      }
    }
    this.m_ptsBase = base
    if (!base) {
      return -1
    }
    pts = base.pts + (order - base.order) * MEDIAENGINE_FRAME
    this.m_maxPts = Math.max(this.m_maxPts, pts)
    return pts
  }

  MediaEngine.prototype.seekTo = function (timestamp, videoPixelMode) {
    var timeout = 1000
    if (timestamp <= 0) {
      return true
    }
    // Just doing it the not so great way to be sure audio is in sync.
    while (this.getVideoTimeStamp() < timestamp - 3003) {
      if (this.getAudioTimeStamp() < this.getVideoTimeStamp() - 4180 * 2) {
        this.getNextAudioFrame()
      }
      if (!this.stepVideo(videoPixelMode, true)) {
        return false
      }
      if (--timeout <= 0) {
        return true
      }
    }
    while (this.getAudioTimeStamp() < this.getVideoTimeStamp() - 4180 * 2) {
      if (this.getNextAudioFrame() === 0) {
        return false
      }
      if (--timeout <= 0) {
        return true
      }
    }
    return true
  }

  MediaEngine.prototype.setVideoStream = function (streamNum, force) {
    if (this.m_videoStream === streamNum && !force) {
      // Yay, nothing to do.
      return true
    }
    if (this.m_open && !this.m_pCodecCtxs[streamNum]) {
      if (streamNum >>> 0 >= this.m_streamIds.length) {
        return false
      }
      this.m_pCodecCtxs[streamNum] = new AvcDecoder()
    }
    this.m_videoStream = streamNum
    return true
  }

  MediaEngine.prototype.setAudioStream = function (streamNum) {
    if (this.m_audioStream === streamNum) {
      return true
    }
    this.m_audioStream = streamNum
    if (this.m_demux) {
      this.m_demux.setAudioChannel(streamNum)
    }
    return true
  }

  MediaEngine.prototype.stepVideo = function (videoPixelMode, skipFrame) {
    var codec = this.m_pCodecCtxs[this.m_videoStream]
    var picture = null
    var au
    var i
    if (!this.m_open || !codec) {
      return false
    }
    while (!picture) {
      au = this.readUnit()
      if (au) {
        this.decodeUnit(codec, au)
        if (au.pic) {
          au.pic.pts = this.unitPts(au)
          i = this.m_waiting.length
          while (i > 0 && this.m_waiting[i - 1].order > au.pic.order) {
            i--
          }
          this.m_waiting.splice(i, 0, au.pic)
        }
      }
      // Even if we've read all frames, some may have been re-ordered frames at
      // the end.
      if (this.m_waiting.length > (au ? codec.Delay() : 0)) {
        picture = this.m_waiting.shift()
      } else if (!au) {
        this.m_isVideoEnd = this.m_pdata.getQueueSize() === 0
        if (this.m_isVideoEnd) {
          this.m_decodingsize = 0
        }
        break
      }
    }
    this.decodeAhead()
    if (!picture) {
      return false
    }
    if (!this.m_buffer) {
      // setVideoDim: the size is that of the first picture.
      this.m_desWidth = picture.width
      this.m_desHeight = picture.height
      this.m_buffer = true
    }
    if (!skipFrame) {
      this.m_pFrame = picture
    }
    // JS: always one frame more than the timestamp. FFmpeg does not know how long
    // the first 15 pictures or so last, and with it they count a frame less.
    if (picture.pts >= 0) {
      this.m_videopts = picture.pts + MEDIAENGINE_FRAME - this.m_firstTimeStamp
    } else {
      this.m_videopts += MEDIAENGINE_FRAME
    }
    this.m_lastPts = this.m_videopts
    return true
  }

  // Returns -1 if the size is unreasonable. Swizzling writes whole 8-row tiles,
  // at least one.
  function VideoImageSize(videoLineSize, height, swizzle) {
    var size
    if (videoLineSize < 0 || height < 0) {
      return -1
    }
    if (swizzle) {
      height = Math.max(8, (height + 7) & ~7)
    }
    size = videoLineSize * height
    return size > 0x10000000 ? -1 : size
  }

  function mediaengine_IsSwizzled(bufferPtr) {
    return (
      Memory_IsVRAMAddress(bufferPtr) && (bufferPtr & 0x00200000) === 0x00200000
    )
  }

  // JS: done, if any, is a function to call when the pixels are in memory, with
  // the result of this one.
  MediaEngine.prototype.writeVideoImage = function (
    bufferPtr,
    frameWidth,
    videoPixelMode,
    done
  ) {
    return this.writePixels(
      bufferPtr,
      frameWidth,
      videoPixelMode,
      0,
      0,
      this.m_desWidth,
      this.m_desHeight,
      done
    )
  }

  MediaEngine.prototype.writeVideoImageWithRange = function (
    bufferPtr,
    frameWidth,
    videoPixelMode,
    xpos,
    ypos,
    width,
    height,
    done
  ) {
    return this.writePixels(
      bufferPtr,
      frameWidth,
      videoPixelMode,
      xpos,
      ypos,
      width,
      height,
      done
    )
  }

  MediaEngine.prototype.writePixels = function (
    bufferPtr,
    frameWidth,
    videoPixelMode,
    xpos,
    ypos,
    width,
    height,
    done
  ) {
    var bpp = BufferFormatBytesPerPixel(videoPixelMode)
    var videoLineSize = frameWidth * bpp
    var swizzle = mediaengine_IsSwizzled(bufferPtr)
    var videoImageSize = VideoImageSize(videoLineSize, height, swizzle)
    if (
      frameWidth <= 0 ||
      frameWidth > 2048 ||
      videoImageSize < 0 ||
      !Memory_IsValidRange(bufferPtr, videoImageSize)
    ) {
      // Clearly invalid values. Let's just not.
      ERROR_LOG(
        "ME",
        "Ignoring invalid video decode address %08x/%x",
        bufferPtr,
        frameWidth
      )
      return 0
    }
    if (!this.m_pFrame) {
      return 0
    }
    // Rows can't be wider than the stride, or they'd overlap and the last would
    // run past the end.
    width = Math.min(width, this.m_desWidth - xpos, frameWidth)
    height = Math.min(height, this.m_desHeight - ypos)
    // A range starting outside the frame clamps to nothing (or less).
    if (xpos < 0 || ypos < 0 || width <= 0 || height <= 0) {
      return 0
    }
    this.m_pFrame.WhenReady(function (picture) {
      var scratch = null
      width = Math.min(width, picture.width - xpos)
      height = Math.min(height, picture.height - ypos)
      if (swizzle) {
        // Zeroed, since the padding past width (and the rows of the last tile)
        // gets copied to the guest too.
        scratch = csc_GetScratch(videoImageSize)
      }
      MpegCscRange(
        bufferPtr,
        frameWidth,
        videoPixelMode,
        picture,
        xpos,
        ypos,
        width,
        height,
        scratch
      )
      if (swizzle) {
        // The texture cache reads a texture in these mirrors as swizzled.
        DoSwizzleTex16(
          scratch.words,
          bufferPtr,
          videoLineSize >> 4,
          (videoImageSize / videoLineSize) >> 3,
          videoLineSize
        )
      }
      if (done) {
        done(videoImageSize)
      }
    })
    return videoImageSize
  }

  MediaEngine.prototype.getRemainSize = function () {
    if (!this.m_pdata) {
      return 0
    }
    return Math.max(
      this.m_pdata.getRemainSize() - this.m_decodingsize - 2048,
      0
    )
  }

  MediaEngine.prototype.getAudioRemainSize = function () {
    if (!this.m_demux) {
      // No audio, so it can't be full, return video instead.
      return this.getRemainSize()
    }
    return this.m_demux.getRemainSize()
  }

  // The frame is left in m_demux.
  MediaEngine.prototype.getNextAudioFrame = function () {
    var result
    // When getting a frame, increment pts
    this.m_audiopts += 4180
    // Demux now (rather than on add data) so that we select the right stream.
    this.m_demux.demux(this.m_audioStream)
    result = this.m_demux.getNextAudioFrame()
    if (result && this.m_demux.pts !== 0) {
      // m_audiopts is supposed to be after the returned frame.
      this.m_audiopts = this.m_demux.pts - this.m_firstTimeStamp + 4180
    }
    return result
  }

  MediaEngine.prototype.getAudioSamples = function (bufferPtr) {
    var valid = Memory_IsValidRange(bufferPtr, 8192)
    var frameSize
    if (!valid) {
      ERROR_LOG(
        "ME",
        "Ignoring bad audio decode address %08x during video playback",
        bufferPtr
      )
    }
    if (!this.m_demux) {
      return 0
    }
    frameSize = this.getNextAudioFrame()
    if (frameSize === 0) {
      return 0
    }
    if (this.m_audioContext) {
      if (this.m_demux.headerCode1 === 0x24) {
        // This means mono audio - tell the decoder to expect it before the first
        // frame. Note that it will always send us back stereo audio.
        this.m_audioContext.SetChannels(1)
      }
      if (
        !this.m_audioContext.Decode(
          this.m_demux.m_audioFrame,
          8,
          frameSize,
          2,
          valid ? HEAP16 : null,
          Memory_Offset(bufferPtr) >> 1
        )
      ) {
        ERROR_LOG(
          "ME",
          "Audio (%s) decode failed during video playback",
          GetCodecName(this.m_audioType)
        )
      }
    }
    return 0x2000
  }

  MediaEngine.prototype.IsNoAudioData = function () {
    if (!this.m_demux) {
      return true
    }
    // Let's double check. Here should be a safe enough place to demux.
    this.m_demux.demux(this.m_audioStream)
    return !this.m_demux.hasNextAudioFrame()
  }

  MediaEngine.prototype.IsActuallyPlayingAudio = function () {
    return this.getAudioTimeStamp() >= 0
  }

  MediaEngine.prototype.IsVideoEnd = function () {
    return this.m_isVideoEnd
  }

  MediaEngine.prototype.VideoWidth = function () {
    return this.m_desWidth
  }

  MediaEngine.prototype.VideoHeight = function () {
    return this.m_desHeight
  }

  MediaEngine.prototype.getVideoTimeStamp = function () {
    return this.m_videopts
  }

  MediaEngine.prototype.getAudioTimeStamp = function () {
    return this.m_demux ? this.m_audiopts - 4180 : -1
  }

  MediaEngine.prototype.getLastTimeStamp = function () {
    if (!this.m_pdata) {
      return 0
    }
    return this.m_lastTimeStamp - this.m_firstTimeStamp
  }

  // --- Core/HLE/sceMpeg.cpp ---

  // MPEG AVC elementary stream.
  var MPEG_AVC_ES_SIZE = 2048 // MPEG packet size.
  // MPEG ATRAC elementary stream.
  var MPEG_ATRAC_ES_SIZE = 2112
  var MPEG_ATRAC_ES_OUTPUT_SIZE = 8192
  // MPEG PCM elementary stream.
  var MPEG_PCM_ES_SIZE = 320
  var MPEG_PCM_ES_OUTPUT_SIZE = 320
  // MPEG Userdata elementary stream.
  var MPEG_DATA_ES_SIZE = 0xa0000
  var MPEG_DATA_ES_OUTPUT_SIZE = 0xa0000
  var MPEG_AVC_RESOURCE_FLAG = 4

  // MPEG streams.
  var MPEG_AVC_STREAM = 0
  var MPEG_ATRAC_STREAM = 1
  var MPEG_PCM_STREAM = 2
  var MPEG_DATA_STREAM = 3 // Arbitrary user defined type.
  var MPEG_AUDIO_STREAM = 15
  var MPEG_AU_MODE_DECODE = 0
  var MPEG_AU_MODE_SKIP = 1
  var MPEG_MEMSIZE_0104 = 0x0b3db
  var MPEG_MEMSIZE_0105 = 0x10000 // 64k.
  var MPEG_AVC_DECODE_SUCCESS = 1 // Internal value.
  var MPEG_DATA_ES_BUFFERS = 2

  var mpeg_atracDecodeDelayMs = 3000
  var mpeg_avcFirstDelayMs = 3600
  var mpeg_avcCscDelayMs = 4000
  var mpeg_avcDecodeDelayMs = 5400 // Varies between 4700 and 6000.
  var mpeg_avcEmptyDelayMs = 320
  var mpeg_decodeErrorDelayMs = 100
  // Value based on pmfplayer (mpegTimestampPerSecond / 29.970 (fps)).
  var videoTimestampStep = 3003
  var MPEG_UNKNOWN_TIMESTAMP = -1

  // Fields of SceMpegRingBuffer
  var MPEG_RING_packets = 0
  var MPEG_RING_packetsRead = 4
  var MPEG_RING_packetsWritePos = 8
  var MPEG_RING_packetsAvail = 12
  var MPEG_RING_packetSize = 16
  var MPEG_RING_data = 20
  var MPEG_RING_callback_addr = 24
  var MPEG_RING_callback_args = 28
  var MPEG_RING_dataUpperBound = 32
  var MPEG_RING_semaID = 36
  var MPEG_RING_mpeg = 40
  var MPEG_RING_gp = 44
  var MPEG_RING_SIZE = 48

  // For PMP media
  var pmp_videoSource = 0 // pointer to the video source (SceMpegLLi structure)
  var pmp_nBlocks = 0 // blocks of the last sceMpegBasePESpacketCopy call
  var pmp_queue = [] // pmp video frames that were decoded and will be played
  var pmp_ContextList = [] // pmp media contexts

  // The total packets added to the ringbuffer by one sceMpegRingbufferPut().
  var ringbufferPutPacketsAdded = 0

  function MpegSetPmpVideoSource(addr, blocks) {
    pmp_videoSource = addr
    pmp_nBlocks = blocks
  }

  // The two halves of each timestamp are the other way around in memory.
  function SceMpegAu(addr) {
    this.pts = s64(Memory_Read_U32(addr + 4), Memory_Read_U32(addr))
    this.dts = s64(Memory_Read_U32(addr + 12), Memory_Read_U32(addr + 8))
    this.esBuffer = Memory_Read_U32(addr + 16)
    this.esSize = Memory_Read_U32(addr + 20)
  }

  SceMpegAu.prototype.write = function (addr) {
    Memory_Write_U32(hi32(this.pts), addr)
    Memory_Write_U32(lo32(this.pts), addr + 4)
    Memory_Write_U32(hi32(this.dts), addr + 8)
    Memory_Write_U32(lo32(this.dts), addr + 12)
    Memory_Write_U32(this.esBuffer, addr + 16)
    Memory_Write_U32(this.esSize, addr + 20)
  }

  // The header of a movie of no more than its first bytes: the rest is 0.
  var defaultMpegheader = [
    0x50, 0x53, 0x4d, 0x46, 0x30, 0x30, 0x31, 0x35, 0x00, 0x00, 0x08, 0x00,
    0x00, 0x10, 0xc8,
  ]
  // From byte 80 on.
  var defaultMpegheader80 = [
    0x00, 0x00, 0x00, 0x4e, 0x00, 0x00, 0x00, 0x01, 0x5f, 0x90, 0x00, 0x00,
    0x00, 0x0d, 0xbe, 0xca, 0x00, 0x00, 0x61, 0xa8, 0x00, 0x01, 0x5f, 0x90,
    0x02, 0x01, 0x00, 0x00, 0x00, 0x34, 0x00, 0x00, 0x00, 0x01, 0x5f, 0x90,
    0x00, 0x00, 0x00, 0x0d, 0xbe, 0xca, 0x00, 0x01, 0x00, 0x00, 0x00, 0x22,
    0x00, 0x02, 0xe0, 0x00, 0x20, 0xfb, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x1e, 0x11, 0x00, 0x00, 0xbd, 0x00, 0x20, 0x04, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x02, 0x02,
  ]

  var isMpegInit = false
  var mpegLibVersion = 0
  var mpegLibCrc = 0
  var mpeg_streamIdGen = 1
  var g_mpegCtxs = {} // by the address of the handle

  // MPEG AVC Resource Management
  var sceMpegAvcResourceAddr = 0
  var sceMpegAvcResourceDataAddr = 0
  var sceMpegAvcResourceFlags = 0

  function MpegContext() {
    this.mpegheader = new Uint8Array(2048)
    this.mpegheader.set(defaultMpegheader, 0)
    this.mpegheader.set(defaultMpegheader80, 80)
    this.defaultFrameWidth = 0
    this.videoFrameCount = 0
    this.audioFrameCount = 0
    this.endOfAudioReached = false
    this.endOfVideoReached = false
    this.videoPixelMode = 0
    this.mpegMagic = 0
    this.mpegVersion = 0
    this.mpegRawVersion = 0
    this.mpegOffset = 0
    this.mpegStreamSize = 0
    this.mpegFirstTimestamp = 0
    this.mpegLastTimestamp = 0
    this.mpegRingbufferAddr = 0
    this.mpegwarmUp = 0
    this.esBuffers = [false, false]
    this.avcDetailFrameWidth = 0
    this.avcDetailFrameHeight = 0
    this.avcDecodeResult = 0
    this.avcFrameStatus = 0
    this.avcRegistered = false
    this.atracRegistered = false
    this.pcmRegistered = false
    this.dataRegistered = false
    this.isAnalyzed = false
    this.streamMap = {} // by uid: { type, num, sid, needsReset }
    this.streamIgnoreMap = {}
    this.mediaengine = null
  }

  function mpeg_DeleteContext(ctx) {
    if (ctx.mediaengine) {
      ctx.mediaengine.closeMedia()
      ctx.mediaengine = null
    }
  }

  function getMpegCtx(mpegAddr) {
    if (!Memory_IsValidAddress(mpegAddr)) {
      return null
    }
    return g_mpegCtxs[Memory_Read_U32(mpegAddr) >>> 0] || null
  }

  function __MpegGetContexts() {
    return g_mpegCtxs
  }

  function getMpegVersion(mpegRawVersion) {
    switch (mpegRawVersion) {
      case 0x32313030:
        return 0
      case 0x33313030:
        return 1
      case 0x34313030:
        return 2
      case 0x35313030:
        return 3
      default:
        return -1
    }
  }

  // Whether an address of a SceMpegRingBuffer is good.
  function mpeg_IsRing(addr) {
    return Memory_IsValidRange(addr, MPEG_RING_SIZE)
  }

  // The game controls both fields.
  function RingbufferStreamSize(ring) {
    var size =
      Memory_Read_U32(ring + MPEG_RING_packets) *
      Memory_Read_U32(ring + MPEG_RING_packetSize)
    return Math.max(0, Math.min(size, MediaEngine_MAX_RINGBUFFER_SIZE))
  }

  function AnalyzeMpeg(buffer, validSize, ctx) {
    ctx.mpegMagic = psmf_ReadU32LE(buffer, 0)
    ctx.mpegRawVersion = psmf_ReadU32LE(buffer, PSMF_STREAM_VERSION_OFFSET)
    ctx.mpegVersion = getMpegVersion(ctx.mpegRawVersion)
    ctx.mpegOffset = psmf_ReadU32BE(buffer, PSMF_STREAM_OFFSET_OFFSET)
    ctx.mpegStreamSize = psmf_ReadU32BE(buffer, PSMF_STREAM_SIZE_OFFSET)
    ctx.mpegFirstTimestamp = getMpegTimeStamp(
      buffer,
      PSMF_FIRST_TIMESTAMP_OFFSET
    )
    ctx.mpegLastTimestamp = getMpegTimeStamp(buffer, PSMF_LAST_TIMESTAMP_OFFSET)
    ctx.mpegwarmUp = 0
    ctx.avcDetailFrameWidth = buffer[142] * 0x10
    ctx.avcDetailFrameHeight = buffer[143] * 0x10
    ctx.avcDecodeResult = MPEG_AVC_DECODE_SUCCESS
    ctx.avcFrameStatus = 0
    ctx.videoFrameCount = 0
    ctx.audioFrameCount = 0
    ctx.endOfAudioReached = false
    ctx.endOfVideoReached = false

    // Sanity Check ctx->mpegFirstTimestamp
    if (ctx.mpegFirstTimestamp !== 90000) {
      WARN_LOG(
        "Mpeg",
        "Unexpected mpeg first timestamp: %d",
        ctx.mpegFirstTimestamp
      )
    }

    if (
      ctx.mpegMagic !== PSMF_MAGIC ||
      ctx.mpegVersion < 0 ||
      (ctx.mpegOffset & 2047) !== 0 ||
      ctx.mpegOffset === 0
    ) {
      // mpeg header is invalid!
      return
    }

    if (
      !ctx.isAnalyzed &&
      ctx.mediaengine &&
      ctx.mpegStreamSize > 0 &&
      validSize >= ctx.mpegOffset
    ) {
      // init mediaEngine
      ctx.mediaengine.loadStream(
        buffer,
        ctx.mpegOffset,
        mpeg_IsRing(ctx.mpegRingbufferAddr)
          ? RingbufferStreamSize(ctx.mpegRingbufferAddr)
          : 0
      )
      // When used with scePsmf, some applications attempt to use
      // sceMpegQueryStreamOffset and sceMpegQueryStreamSize, which forces a
      // packet overwrite in the Media Engine and in the MPEG ringbuffer. Mark
      // the current MPEG as analyzed to filter this, and restore it at
      // sceMpegFinish.
      ctx.isAnalyzed = true
    }

    // copy header struct to mpeg header.
    ctx.mpegheader.set(buffer.subarray(0, Math.min(validSize, 2048)), 0)
    ctx.mpegheader[PSMF_STREAM_OFFSET_OFFSET] = 0
    ctx.mpegheader[PSMF_STREAM_OFFSET_OFFSET + 1] = 0
    ctx.mpegheader[PSMF_STREAM_OFFSET_OFFSET + 2] = 8
    ctx.mpegheader[PSMF_STREAM_OFFSET_OFFSET + 3] = 0

    INFO_LOG(
      "Mpeg",
      "Stream offset: %d, Stream size: 0x%X",
      ctx.mpegOffset,
      ctx.mpegStreamSize
    )
    INFO_LOG(
      "Mpeg",
      "First timestamp: %d, Last timestamp: %d",
      ctx.mpegFirstTimestamp,
      ctx.mpegLastTimestamp
    )
  }

  function ClearMpegContexts() {
    var k
    for (k in g_mpegCtxs) {
      mpeg_DeleteContext(g_mpegCtxs[k])
    }
    g_mpegCtxs = {}
  }

  function __MpegInit() {
    // getMpegCtx keys on a handle read out of game memory, so don't leave
    // contexts from a previous game around for the next one to find.
    ClearMpegContexts()
    isMpegInit = false
    mpegLibVersion = 0x010a
    mpeg_streamIdGen = 1
    ringbufferPutPacketsAdded = 0
    sceMpegAvcResourceAddr = 0
    sceMpegAvcResourceDataAddr = 0
    sceMpegAvcResourceFlags = 0
  }

  function __MpegShutdown() {
    ClearMpegContexts()
  }

  function __MpegLoadModule(version, crc) {
    mpegLibVersion = version
    mpegLibCrc = crc
  }

  function sceMpegInit() {
    if (isMpegInit) {
      WARN_LOG("Mpeg", "sceMpegInit(): already initialized")
      // TODO: Need to properly hook module load/unload for this to work right.
      //return SCE_MPEG_ERROR_ALREADY_INIT;
    } else {
      INFO_LOG(
        "Mpeg",
        "sceMpegInit(), mpegLibVersion 0x%x, mpegLibcrc %x",
        mpegLibVersion,
        mpegLibCrc
      )
    }
    isMpegInit = true
    return hleDelayResult(0, "mpeg init", 750)
  }

  function __MpegRingbufferQueryMemSize(packets) {
    return imul(packets, 104 + 2048) >>> 0
  }

  function sceMpegRingbufferQueryMemSize(packets) {
    return __MpegRingbufferQueryMemSize(packets)
  }

  function sceMpegRingbufferConstruct(
    ringbufferAddr,
    numPackets,
    data,
    size,
    callbackAddr,
    callbackArg
  ) {
    var ring = ringbufferAddr
    if (!Memory_IsValidAddress(ringbufferAddr)) {
      ERROR_LOG(
        "Mpeg",
        "sceMpegRingbufferConstruct(%08x): bad ringbuffer, should crash",
        ringbufferAddr
      )
      return SCE_KERNEL_ERROR_ILLEGAL_ADDRESS
    }
    if ((size | 0) < 0) {
      ERROR_LOG("Mpeg", "sceMpegRingbufferConstruct: invalid size")
      return SCE_MPEG_ERROR_NO_MEMORY
    }
    if (__MpegRingbufferQueryMemSize(numPackets) > size) {
      ERROR_LOG(
        "Mpeg",
        "sceMpegRingbufferConstruct: too many packets for buffer"
      )
      // The PSP's firmware allows some cases here, due to a bug in its
      // validation.
      if (numPackets < 0x00100000) {
        return SCE_MPEG_ERROR_NO_MEMORY
      }
    }
    Memory_Write_U32(numPackets, ring + MPEG_RING_packets)
    Memory_Write_U32(0, ring + MPEG_RING_packetsRead)
    Memory_Write_U32(0, ring + MPEG_RING_packetsWritePos)
    Memory_Write_U32(0, ring + MPEG_RING_packetsAvail)
    Memory_Write_U32(2048, ring + MPEG_RING_packetSize)
    Memory_Write_U32(data, ring + MPEG_RING_data)
    Memory_Write_U32(callbackAddr, ring + MPEG_RING_callback_addr)
    Memory_Write_U32(callbackArg, ring + MPEG_RING_callback_args)
    Memory_Write_U32(
      data + imul(numPackets, 2048),
      ring + MPEG_RING_dataUpperBound
    )
    if (Memory_Read_U32(ring + MPEG_RING_semaID) !== 0) {
      // I'm starting to think this is just padding or something.
      // It's not written by this function.
      WARN_LOG("Mpeg", "Detected 'semaID' (might not be)")
    }
    Memory_Write_U32(0, ring + MPEG_RING_mpeg)
    // This isn't in ver 0104, but it is in 0105.
    if (mpegLibVersion >= 0x0105) {
      Memory_Write_U32(
        __KernelGetModuleGP(__KernelGetCurThreadModuleId()),
        ring + MPEG_RING_gp
      )
    }
    return 0
  }

  function MpegRequiredMem() {
    return mpegLibVersion < 0x0105 ? MPEG_MEMSIZE_0104 : MPEG_MEMSIZE_0105
  }

  function mpeg_ForgetPmp(mpegAddr) {
    pmp_ContextList = pmp_ContextList.filter(function (a) {
      return a !== mpegAddr
    })
  }

  // ddrTop is currently ignored.
  function sceMpegCreate(
    mpegAddr,
    dataPtr,
    size,
    ringbufferAddr,
    frameWidth
  ) {
    var ring = ringbufferAddr
    var hasRing
    var packetSize
    var mpegHandle
    var ctx
    // pspautotests intr/delays.
    if (__IsInInterrupt()) {
      return SCE_MPEG_ERROR_IN_INTERRUPT
    }
    // The handle written below starts at dataPtr + 0x30 and is 24 bytes.
    if (
      !Memory_IsValidRange(mpegAddr, 4) ||
      !Memory_IsValidRange(dataPtr, 0x30 + 24)
    ) {
      WARN_LOG("Mpeg", "sceMpegCreate: invalid addresses")
      return -1
    }
    if (size < MpegRequiredMem()) {
      WARN_LOG("Mpeg", "sceMpegCreate: size too small")
      return SCE_MPEG_ERROR_NO_MEMORY
    }
    hasRing = mpeg_IsRing(ring)
    if (hasRing) {
      packetSize = Memory_Read_U32(ring + MPEG_RING_packetSize) >>> 0
      if (packetSize === 0) {
        Memory_Write_U32(0, ring + MPEG_RING_packetsAvail)
      } else {
        Memory_Write_U32(
          Memory_Read_U32(ring + MPEG_RING_packets) -
            Math.floor(
              ((Memory_Read_U32(ring + MPEG_RING_dataUpperBound) -
                Memory_Read_U32(ring + MPEG_RING_data)) >>>
                0) /
                packetSize
            ),
          ring + MPEG_RING_packetsAvail
        )
      }
      Memory_Write_U32(mpegAddr, ring + MPEG_RING_mpeg)
    }

    // Generate, and write mpeg handle into mpeg data, for some reason
    mpegHandle = dataPtr + 0x30
    Memory_Write_U32(mpegHandle, mpegAddr)

    // Initialize fake mpeg struct.
    Memory_WriteString(mpegHandle, "LIBMPEG", 8)
    Memory_WriteString(mpegHandle + 8, "001", 4)
    Memory_Write_U32(-1, mpegHandle + 12)
    if (hasRing) {
      Memory_Write_U32(ringbufferAddr, mpegHandle + 16)
      Memory_Write_U32(
        Memory_Read_U32(ring + MPEG_RING_dataUpperBound),
        mpegHandle + 20
      )
    }
    ctx = new MpegContext()
    if (g_mpegCtxs[mpegHandle]) {
      WARN_LOG("HLE", "Replacing existing mpeg context at %08x", mpegAddr)
      // Otherwise, it would leak.
      mpeg_DeleteContext(g_mpegCtxs[mpegHandle])
    }
    g_mpegCtxs[mpegHandle] = ctx
    // The new context has no PMP decoder yet.
    mpeg_ForgetPmp(mpegAddr)

    // Initialize mpeg values.
    ctx.mpegRingbufferAddr = ringbufferAddr
    ctx.videoPixelMode = GE_CMODE_32BIT_ABGR8888
    ctx.defaultFrameWidth = frameWidth
    // Detailed "analysis" is done later in Query* for some reason.
    ctx.mediaengine = new MediaEngine()
    return hleDelayResult(0, "mpeg create", 29000)
  }

  function sceMpegDelete(mpeg) {
    var ctx = getMpegCtx(mpeg)
    if (!ctx) {
      WARN_LOG("Mpeg", "sceMpegDelete: bad mpeg handle")
      return -1
    }
    mpeg_DeleteContext(ctx)
    delete g_mpegCtxs[Memory_Read_U32(mpeg) >>> 0]
    // A new context at the same address needs its PMP codec set up again.
    mpeg_ForgetPmp(mpeg)
    return hleDelayResult(0, "mpeg delete", 40000)
  }

  function sceMpegAvcDecodeMode(mpeg, modeAddr) {
    var ctx
    var pixelMode
    if (!Memory_IsValidRange(modeAddr, 8)) {
      return -1
    }
    ctx = getMpegCtx(mpeg)
    if (!ctx) {
      return -1
    }
    pixelMode = Memory_Read_U32(modeAddr + 4)
    if (
      pixelMode >= GE_CMODE_16BIT_BGR5650 &&
      pixelMode <= GE_CMODE_32BIT_ABGR8888
    ) {
      ctx.videoPixelMode = pixelMode
    } else {
      ERROR_LOG(
        "Mpeg",
        "sceMpegAvcDecodeMode: unknown pixelMode %d",
        pixelMode
      )
    }
    return 0
  }

  function sceMpegQueryStreamOffset(mpeg, bufferAddr, offsetAddr) {
    var ctx
    var result = 0
    if (
      !Memory_IsValidAddress(bufferAddr) ||
      !Memory_IsValidAddress(offsetAddr)
    ) {
      return -1
    }
    ctx = getMpegCtx(mpeg)
    if (!ctx) {
      return -1
    }
    // Kinda destructive, no? Shouldn't this just do what sceMpegQueryStreamSize
    // does?
    AnalyzeMpeg(
      Memory_GetBytes(bufferAddr, 32768),
      Memory_ValidSize(bufferAddr, 32768),
      ctx
    )
    if (ctx.mpegMagic !== PSMF_MAGIC) {
      ERROR_LOG("Mpeg", "sceMpegQueryStreamOffset: bad PSMF magic")
      result = SCE_MPEG_ERROR_INVALID_VALUE
    } else if (ctx.mpegVersion < 0) {
      ERROR_LOG("Mpeg", "sceMpegQueryStreamOffset: bad version")
      result = SCE_MPEG_ERROR_BAD_VERSION
    } else if ((ctx.mpegOffset & 2047) !== 0 || ctx.mpegOffset === 0) {
      ERROR_LOG("Mpeg", "sceMpegQueryStreamOffset: bad offset")
      result = SCE_MPEG_ERROR_INVALID_VALUE
    }
    Memory_Write_U32(result === 0 ? ctx.mpegOffset : 0, offsetAddr)
    return result
  }

  function sceMpegQueryStreamSize(bufferAddr, sizeAddr) {
    var ctx
    if (
      !Memory_IsValidAddress(bufferAddr) ||
      !Memory_IsValidAddress(sizeAddr)
    ) {
      return -1
    }
    // Without a media engine, so that the stream is not loaded.
    ctx = new MpegContext()
    AnalyzeMpeg(
      Memory_GetBytes(bufferAddr, 32768),
      Memory_ValidSize(bufferAddr, 32768),
      ctx
    )
    if (ctx.mpegMagic !== PSMF_MAGIC || (ctx.mpegOffset & 2047) !== 0) {
      ERROR_LOG("Mpeg", "sceMpegQueryStreamSize: bad PSMF magic or offset")
      Memory_Write_U32(0, sizeAddr)
      return SCE_MPEG_ERROR_INVALID_VALUE
    }
    Memory_Write_U32(ctx.mpegStreamSize, sizeAddr)
    return 0
  }

  function sceMpegRegistStream(mpeg, streamType, streamNum) {
    var ctx = getMpegCtx(mpeg)
    var sid
    if (!ctx) {
      return -1
    }
    streamNum = streamNum | 0
    switch (streamType) {
      case MPEG_AVC_STREAM:
        ctx.avcRegistered = true
        ctx.mediaengine.addVideoStream(streamNum)
        // TODO: Probably incorrect?
        ctx.mediaengine.setVideoStream(streamNum)
        break
      case MPEG_AUDIO_STREAM:
      case MPEG_ATRAC_STREAM:
        ctx.atracRegistered = true
        // TODO: Probably incorrect?
        ctx.mediaengine.setAudioStream(streamNum)
        break
      case MPEG_PCM_STREAM:
        ctx.pcmRegistered = true
        break
      case MPEG_DATA_STREAM:
        ctx.dataRegistered = true
        break
      default:
        DEBUG_LOG(
          "Mpeg",
          "sceMpegRegistStream(%i) : unknown stream type",
          streamType
        )
        break
    }
    sid = mpeg_streamIdGen++
    ctx.streamMap[sid] = {
      type: streamType,
      num: streamNum,
      sid: sid,
      needsReset: true,
    }
    ctx.streamIgnoreMap[sid] = false
    return sid
  }

  function sceMpegMallocAvcEsBuf(mpeg) {
    var ctx = getMpegCtx(mpeg)
    var i
    if (!ctx) {
      return -1
    }
    // Doesn't actually malloc, just keeps track of a couple of flags
    for (i = 0; i < MPEG_DATA_ES_BUFFERS; i++) {
      if (!ctx.esBuffers[i]) {
        ctx.esBuffers[i] = true
        return i + 1
      }
    }
    // No es buffer
    return 0
  }

  function sceMpegFreeAvcEsBuf(mpeg, esBuf) {
    var ctx = getMpegCtx(mpeg)
    if (!ctx) {
      return -1
    }
    if (esBuf === 0) {
      return SCE_MPEG_ERROR_INVALID_VALUE
    }
    if (esBuf >= 1 && esBuf <= MPEG_DATA_ES_BUFFERS) {
      // TODO: Check if it's already been free'd?
      ctx.esBuffers[esBuf - 1] = false
    }
    return 0
  }

  // Initialize Pmp video parameters and decoder.
  function InitPmp(ctx) {
    var mediaengine = ctx.mediaengine
    mediaengine.m_isVideoEnd = false
    mediaengine.m_firstTimeStamp = 0
    mediaengine.m_lastTimeStamp = 0
    ctx.mpegFirstTimestamp = 0
    ctx.mpegLastTimestamp = 0
    // each pmp video context is corresponding to one pmp video codec
    mediaengine.m_pCodecCtxs[0] = new AvcDecoder()
    // set pmp video size. Better to get from pmp file directly if possible.
    mediaengine.m_desHeight = 272
    mediaengine.m_desWidth = 480
    mediaengine.m_buffer = true
    return true
  }

  // Decodes the blocks of the last sceMpegBasePESpacketCopy. Returns false if
  // the current video is not pmp.
  function decodePmpVideo(ring, pmpctxAddr) {
    var ctx
    var mediaengine
    var codec
    var blocks = []
    var i
    var src
    var size
    // the current video is pmp iff pmp_videoSource is a valid addresse
    if (!Memory_IsValidAddress(pmp_videoSource)) {
      return false
    }
    ctx = getMpegCtx(pmpctxAddr)
    // We should initialize pmp codec for each pmp context
    if (pmp_ContextList.indexOf(pmpctxAddr) < 0) {
      InitPmp(ctx)
      pmp_ContextList.unshift(pmpctxAddr)
    }
    Memory_Write_U32(pmp_nBlocks, ring + MPEG_RING_packetsRead)
    mediaengine = ctx.mediaengine
    codec = mediaengine.m_pCodecCtxs[0]

    // joint all blocks: small pieces of frames into one
    for (i = 0; i < pmp_nBlocks; i++) {
      // Each block descriptor is in game memory, after the first.
      if (!Memory_IsValidRange(pmp_videoSource, 16)) {
        break
      }
      src = Memory_Read_U32(pmp_videoSource)
      size = Memory_Read_U32(pmp_videoSource + 12)
      if (size > 0 && Memory_IsValidRange(src, size)) {
        blocks.push(Memory_GetBytes(src, size))
      }
      pmp_videoSource += 16
    }
    if (codec.Decode(mp4_Concat(blocks))) {
      // The output buffer was allocated for the size set in InitPmp.
      if (
        codec.frame.width !== mediaengine.m_desWidth ||
        codec.frame.height !== mediaengine.m_desHeight
      ) {
        ERROR_LOG(
          "Mpeg",
          "Unexpected PMP video size %dx%d",
          codec.frame.width,
          codec.frame.height
        )
        return false
      }
      // push the decoded frame into pmp_queue
      pmp_queue.push(codec.frame)
    }
    // must reset pmp_VideoSource address to zero after decoding.
    pmp_videoSource = 0
    return true
  }

  function __VideoPmpInit() {
    pmp_videoSource = 0
    pmp_nBlocks = 0
    pmp_queue = []
    pmp_ContextList = []
  }

  function __VideoPmpShutdown() {
    pmp_queue = []
    pmp_ContextList = []
  }

  // What sceMpegAvcDecode and sceMpegAvcDecodeYCbCr do to the ring buffer after
  // a decode.
  function mpeg_UpdateAvail(ctx, ring, beforeAvail) {
    var packets = Memory_Read_U32(ring + MPEG_RING_packets)
    var afterAvail =
      packets - Math.floor(ctx.mediaengine.getRemainSize() / 2048)
    if (beforeAvail === null) {
      return afterAvail
    }
    // Don't actually reset avail, we only change it by what was decoded.
    // Garbage frames can cause this to be incorrect, but some games expect that.
    Memory_Write_U32(
      mpegLibVersion <= 0x0103
        ? Memory_Read_U32(ring + MPEG_RING_packetsAvail) +
            afterAvail -
            beforeAvail
        : afterAvail,
      ring + MPEG_RING_packetsAvail
    )
    return afterAvail
  }

  function mpeg_WriteFrame(ctx, buffer, frameWidth) {
    var mode = ctx.videoPixelMode
    ctx.mediaengine.writeVideoImage(buffer, frameWidth, mode, function (size) {
      gpu_PerformWriteFormattedFromMemory(buffer, size, frameWidth, mode, 0)
    })
    ctx.avcFrameStatus = 1
    ctx.videoFrameCount++
  }

  function sceMpegAvcDecode(mpeg, auAddr, frameWidth, bufferAddr, initAddr) {
    var ctx = getMpegCtx(mpeg)
    var avcAu
    var ring
    var buffer
    var ispmp
    var beforeAvail
    var accumDelay = 0
    if (!ctx) {
      WARN_LOG("Mpeg", "sceMpegAvcDecode: bad mpeg handle")
      return -1
    }
    if (frameWidth === 0) {
      // wtf, go sudoku passes in 0xcccccccc
      frameWidth = ctx.defaultFrameWidth || ctx.avcDetailFrameWidth
    }
    frameWidth = frameWidth | 0
    avcAu = new SceMpegAu(auAddr)
    ring = ctx.mpegRingbufferAddr
    if (!mpeg_IsRing(ring)) {
      ERROR_LOG("Mpeg", "sceMpegAvcDecode: bogus mpegringbufferaddr")
      return -1
    }
    if (
      !Memory_IsValidRange(bufferAddr, 4) ||
      !Memory_IsValidRange(initAddr, 4)
    ) {
      ERROR_LOG("Mpeg", "sceMpegAvcDecode: invalid addresses")
      return -1
    }
    buffer = Memory_Read_U32(bufferAddr) >>> 0

    // check and decode pmp video
    ispmp = decodePmpVideo(ring, mpeg)
    if (
      Memory_Read_U32(ring + MPEG_RING_packetsRead) === 0 ||
      ctx.mediaengine.IsVideoEnd()
    ) {
      return hleDelayResult(
        SCE_MPEG_ERROR_AVC_DECODE_FATAL,
        "mpeg buffer empty",
        mpeg_avcEmptyDelayMs
      )
    }
    beforeAvail = mpeg_UpdateAvail(ctx, ring, null)

    // We stored the video stream id here in sceMpegGetAvcAu().
    ctx.mediaengine.setVideoStream(avcAu.esBuffer)

    if (ispmp) {
      while (pmp_queue.length !== 0) {
        // playing all pmp_queue frames
        ctx.mediaengine.m_pFrame = pmp_queue.shift()
        mpeg_WriteFrame(ctx, buffer, frameWidth)
        accumDelay += 30
      }
    } else if (ctx.mediaengine.stepVideo(ctx.videoPixelMode)) {
      mpeg_WriteFrame(ctx, buffer, frameWidth)
    } else {
      ctx.avcFrameStatus = 0
    }
    mpeg_UpdateAvail(ctx, ring, beforeAvail)

    avcAu.pts = ctx.mediaengine.getVideoTimeStamp() + ctx.mpegFirstTimestamp
    // Flush structs back to memory
    avcAu.write(auAddr)

    if (mpegLibVersion >= 0x0105 && mpegLibVersion < 0x010a) {
      //Killzone - Liberation expect , issue #16727
      Memory_Write_U32(1, initAddr)
    } else {
      // Save the current frame's status to initAddr
      Memory_Write_U32(ctx.avcFrameStatus, initAddr)
    }
    ctx.avcDecodeResult = MPEG_AVC_DECODE_SUCCESS
    return hleDelayResult(
      0,
      "mpeg decode",
      accumDelay +
        (ctx.videoFrameCount <= 1
          ? mpeg_avcFirstDelayMs
          : mpeg_avcDecodeDelayMs)
    )
  }

  function sceMpegAvcDecodeStop(mpeg, frameWidth, bufferAddr, statusAddr) {
    if (
      !Memory_IsValidAddress(bufferAddr) ||
      !Memory_IsValidAddress(statusAddr) ||
      !getMpegCtx(mpeg)
    ) {
      return -1
    }
    // No last frame generated
    Memory_Write_U32(0, statusAddr)
    return 0
  }

  function sceMpegUnRegistStream(mpeg, streamUid) {
    var ctx = getMpegCtx(mpeg)
    if (!ctx) {
      return -1
    }
    // As the C++, which looks at the type of an empty StreamInfo.
    ctx.avcRegistered = false
    ctx.streamMap[streamUid] = { type: 0, num: 0, sid: 0, needsReset: false }
    ctx.isAnalyzed = false
    return 0
  }

  function sceMpegAvcDecodeDetail(mpeg, detailAddr) {
    var ctx
    if (!Memory_IsValidRange(detailAddr, 36)) {
      return -1
    }
    ctx = getMpegCtx(mpeg)
    if (!ctx) {
      return -1
    }
    Memory_Write_U32(ctx.avcDecodeResult, detailAddr)
    Memory_Write_U32(ctx.videoFrameCount, detailAddr + 4)
    Memory_Write_U32(ctx.avcDetailFrameWidth, detailAddr + 8)
    Memory_Write_U32(ctx.avcDetailFrameHeight, detailAddr + 12)
    Memory_Write_U32(0, detailAddr + 16)
    Memory_Write_U32(0, detailAddr + 20)
    Memory_Write_U32(0, detailAddr + 24)
    Memory_Write_U32(0, detailAddr + 28)
    Memory_Write_U32(ctx.avcFrameStatus, detailAddr + 32)
    return 0
  }

  function sceMpegAvcDecodeStopYCbCr(mpeg, bufferAddr, statusAddr) {
    if (
      !Memory_IsValidAddress(bufferAddr) ||
      !Memory_IsValid4AlignedAddress(statusAddr) ||
      !getMpegCtx(mpeg)
    ) {
      return -1
    }
    ERROR_LOG("Mpeg", "UNIMPL sceMpegAvcDecodeStopYCbCr")
    Memory_Write_U32(0, statusAddr)
    return 0
  }

  function sceMpegAvcDecodeYCbCr(mpeg, auAddr, bufferAddr, initAddr) {
    var ctx = getMpegCtx(mpeg)
    var avcAu
    var ring
    var beforeAvail
    if (!ctx) {
      return -1
    }
    avcAu = new SceMpegAu(auAddr)
    ring = ctx.mpegRingbufferAddr
    if (!mpeg_IsRing(ring)) {
      ERROR_LOG("Mpeg", "sceMpegAvcDecodeYCbCr: bogus mpegringbufferaddr")
      return -1
    }
    if (
      Memory_Read_U32(ring + MPEG_RING_packetsRead) === 0 ||
      ctx.mediaengine.IsVideoEnd()
    ) {
      return hleDelayResult(
        SCE_MPEG_ERROR_AVC_DECODE_FATAL,
        "mpeg buffer empty",
        mpeg_avcEmptyDelayMs
      )
    }
    beforeAvail = mpeg_UpdateAvail(ctx, ring, null)

    // We stored the video stream id here in sceMpegGetAvcAu().
    ctx.mediaengine.setVideoStream(avcAu.esBuffer)
    if (
      !Memory_IsValidRange(bufferAddr, 4) ||
      !Memory_IsValidRange(initAddr, 4)
    ) {
      return -1
    }
    if (ctx.mediaengine.stepVideo(ctx.videoPixelMode)) {
      // Don't draw here, we'll draw in the Csc func.
      ctx.avcFrameStatus = 1
      ctx.videoFrameCount++
    } else {
      ctx.avcFrameStatus = 0
    }
    mpeg_UpdateAvail(ctx, ring, beforeAvail)

    avcAu.pts = ctx.mediaengine.getVideoTimeStamp() + ctx.mpegFirstTimestamp
    // Flush structs back to memory
    avcAu.write(auAddr)

    // Sunday Vs Magazine Shuuketsu! Choujou Daikessen expect, issue #11060
    Memory_Write_U32(
      mpegLibVersion >= 0x010a ? 1 : ctx.avcFrameStatus,
      initAddr
    )
    ctx.avcDecodeResult = MPEG_AVC_DECODE_SUCCESS
    return hleDelayResult(
      0,
      "mpeg decode",
      ctx.videoFrameCount <= 1 ? mpeg_avcFirstDelayMs : mpeg_avcDecodeDelayMs
    )
  }

  function sceMpegAvcDecodeFlush(mpeg) {
    WARN_LOG("Mpeg", "UNIMPL sceMpegAvcDecodeFlush")
    return getMpegCtx(mpeg) ? 0 : -1
  }

  function sceMpegInitAu(mpeg, bufferAddr, auPointer) {
    var ctx = getMpegCtx(mpeg)
    var sceAu
    if (!ctx) {
      return -1
    }
    sceAu = new SceMpegAu(auPointer)
    // Default to 0, since we stuff the stream id in here. Technically, we
    // shouldn't.
    sceAu.esBuffer = 0
    sceAu.pts = 0
    if (
      bufferAddr >= 1 &&
      bufferAddr <= MPEG_DATA_ES_BUFFERS &&
      ctx.esBuffers[bufferAddr - 1]
    ) {
      // This esbuffer has been allocated for Avc.
      sceAu.esSize = MPEG_AVC_ES_SIZE
      sceAu.dts = 0
    } else {
      // This esbuffer has been left as Atrac.
      sceAu.esSize = MPEG_ATRAC_ES_SIZE
      sceAu.dts = MPEG_UNKNOWN_TIMESTAMP
    }
    sceAu.write(auPointer)
    return 0
  }

  // The body of the functions that tell the sizes of a kind of stream.
  function mpeg_QueryEsSize(mpeg, esSizeAddr, outSizeAddr, esSize, outSize) {
    if (
      !Memory_IsValid4AlignedAddress(esSizeAddr) ||
      !Memory_IsValid4AlignedAddress(outSizeAddr) ||
      !getMpegCtx(mpeg)
    ) {
      return -1
    }
    Memory_Write_U32(esSize, esSizeAddr)
    Memory_Write_U32(outSize, outSizeAddr)
    return 0
  }

  function sceMpegQueryAtracEsSize(mpeg, esSizeAddr, outSizeAddr) {
    return mpeg_QueryEsSize(
      mpeg,
      esSizeAddr,
      outSizeAddr,
      MPEG_ATRAC_ES_SIZE,
      MPEG_ATRAC_ES_OUTPUT_SIZE
    )
  }

  function sceMpegRingbufferAvailableSize(ringbufferAddr) {
    var ctx
    var packets
    if (!mpeg_IsRing(ringbufferAddr)) {
      ERROR_LOG("Mpeg", "invalid ringbuffer, should crash")
      return SCE_KERNEL_ERROR_ILLEGAL_ADDRESS
    }
    ctx = getMpegCtx(Memory_Read_U32(ringbufferAddr + MPEG_RING_mpeg) >>> 0)
    if (!ctx) {
      ERROR_LOG("Mpeg", "sceMpegRingbufferAvailableSize: bad mpeg handle")
      return SCE_MPEG_ERROR_NOT_YET_INIT
    }
    ctx.mpegRingbufferAddr = ringbufferAddr

    // PPSSPP doesn't have a fully asynchronous Media Engine thread to constantly
    // drain the buffer. Games like Ridge Racer 2 rely on this function to
    // implicitly update the available size. However, we must NOT overwrite
    // packetsAvail if the stream hasn't been initialized/analyzed yet. This
    // protects manual struct modifications (like in the 'avail' test) prior to
    // stream playback.
    if (ctx.mediaengine && ctx.isAnalyzed) {
      Memory_Write_U32(
        mpeg_UpdateAvail(ctx, ringbufferAddr, null),
        ringbufferAddr + MPEG_RING_packetsAvail
      )
    }
    hleEatCycles(2020)
    hleReSchedule("mpeg ringbuffer avail")
    packets = Memory_Read_U32(ringbufferAddr + MPEG_RING_packets)
    return (
      (packets - Memory_Read_U32(ringbufferAddr + MPEG_RING_packetsAvail)) | 0
    )
  }

  // Calls the callback of the ring buffer to get more packets.
  function mpeg_EnqueuePut(ring, desired, remaining) {
    var packets = Memory_Read_U32(ring + MPEG_RING_packets)
    var writeOffset = Memory_Read_U32(ring + MPEG_RING_packetsWritePos) % packets
    // min(How many avail, how many will fit)
    var desiredPacketsThisRound = Math.min(desired, packets - writeOffset)
    hleEnqueueCall(
      Memory_Read_U32(ring + MPEG_RING_callback_addr),
      [
        (Memory_Read_U32(ring + MPEG_RING_data) + writeOffset * 2048) | 0,
        desiredPacketsThisRound,
        Memory_Read_U32(ring + MPEG_RING_callback_args),
      ],
      new PostPutAction(ring, remaining - desiredPacketsThisRound)
    )
  }

  function PostPutAction(ringAddr, remainingPackets) {
    this.ringAddr_ = ringAddr
    this.remainingPackets_ = remainingPackets
  }

  PostPutAction.prototype.run = function (call) {
    var ring = this.ringAddr_
    var ctx
    var packets
    var writeOffset
    var packetsAddedThisRound
    var avail
    var addr
    var dataSize
    var demuxer
    var invalid
    var i
    function add(field, n) {
      Memory_Write_U32(Memory_Read_U32(ring + field) + n, ring + field)
    }
    // The callback could have changed it.
    if (!mpeg_IsRing(ring) || Memory_Read_U32(ring + MPEG_RING_packets) <= 0) {
      ERROR_LOG("Mpeg", "sceMpegRingbufferPut: bad ringbuffer %08x", ring)
      call.savedV0 = SCE_MPEG_ERROR_INVALID_VALUE
      return
    }
    packets = Memory_Read_U32(ring + MPEG_RING_packets)
    ctx = getMpegCtx(Memory_Read_U32(ring + MPEG_RING_mpeg) >>> 0)
    writeOffset = Memory_Read_U32(ring + MPEG_RING_packetsWritePos) % packets

    packetsAddedThisRound = R[2] | 0
    if (packetsAddedThisRound > 0) {
      ringbufferPutPacketsAdded += packetsAddedThisRound
    }
    if (!ctx) {
      ERROR_LOG("Mpeg", "sceMpegRingbufferPut: bad mpeg handle")
      return
    }

    // The count comes from the game's callback, so clamp it before using it for
    // sizes.
    avail = Memory_Read_U32(ring + MPEG_RING_packetsAvail)
    if (packetsAddedThisRound > packets - avail) {
      WARN_LOG(
        "Mpeg",
        "sceMpegRingbufferPut clamping packetsAdded old=%i new=%i",
        packetsAddedThisRound,
        packets - avail
      )
      packetsAddedThisRound = packets - avail
    }

    // It seems validation is done only by older mpeg libs.
    if (mpegLibVersion < 0x0105 && packetsAddedThisRound > 0) {
      addr =
        Memory_Read_U32(ring + MPEG_RING_data) +
        (Memory_Read_U32(ring + MPEG_RING_packetsRead) % packets) * 2048
      dataSize = Memory_ValidSize(addr, packetsAddedThisRound * 2048)
      demuxer = new MpegDemux(Math.max(dataSize, 2048), 0)
      invalid = false
      for (i = 0; i < Math.floor(dataSize / 2048); ++i) {
        demuxer.addStreamData(
          Memory_GetBytes(addr + i * 2048, 2048),
          0,
          2048
        )
        if (!demuxer.demux(0xffff)) {
          invalid = true
        }
      }
      if (invalid) {
        // Bail out early - don't accept any of the packets, even the good ones.
        // This happens during legit playback at the Burnout Legends menu!
        ERROR_LOG("Mpeg", "sceMpegRingbufferPut(): invalid mpeg data")
        call.savedV0 = SCE_MPEG_ERROR_INVALID_VALUE
        if (mpegLibVersion <= 0x0103) {
          // Act like they were actually added, but don't increment read pos.
          add(MPEG_RING_packetsWritePos, packetsAddedThisRound)
          add(MPEG_RING_packetsAvail, packetsAddedThisRound)
        }
        return
      }
    }

    if (
      Memory_Read_U32(ring + MPEG_RING_packetsRead) === 0 &&
      ctx.mediaengine &&
      packetsAddedThisRound > 0
    ) {
      // init mediaEngine
      AnalyzeMpeg(ctx.mpegheader, 2048, ctx)
      ctx.mediaengine.loadStream(
        ctx.mpegheader,
        2048,
        RingbufferStreamSize(ring)
      )
    }
    if (packetsAddedThisRound > 0) {
      addr = Memory_Read_U32(ring + MPEG_RING_data) + writeOffset * 2048
      dataSize = Memory_ValidSize(addr, packetsAddedThisRound * 2048)
      i =
        Math.floor(
          ctx.mediaengine.addStreamData(
            Memory_GetBytes(addr, dataSize),
            dataSize
          ) / 2048
        ) || 0
      if (i !== packetsAddedThisRound) {
        WARN_LOG(
          "Mpeg",
          "sceMpegRingbufferPut(): unable to enqueue all added packets, going to overwrite some frames (%d != %d)",
          i,
          packetsAddedThisRound
        )
      }
      add(MPEG_RING_packetsRead, packetsAddedThisRound)
      add(MPEG_RING_packetsWritePos, packetsAddedThisRound)
      add(MPEG_RING_packetsAvail, packetsAddedThisRound)

      if (
        this.remainingPackets_ > 0 &&
        packetsAddedThisRound < this.remainingPackets_
      ) {
        // Call the callback again to get more packets.
        mpeg_EnqueuePut(ring, this.remainingPackets_, this.remainingPackets_)
      }
    }
    // Returns an error, or the total.
    call.savedV0 =
      packetsAddedThisRound < 0 && ringbufferPutPacketsAdded === 0
        ? packetsAddedThisRound
        : ringbufferPutPacketsAdded
  }

  // Program signals that it has written data to the ringbuffer and gets a
  // callback ?
  function sceMpegRingbufferPut(ringbufferAddr, numPackets, available) {
    var packets
    if (!mpeg_IsRing(ringbufferAddr)) {
      // Would have crashed before, TODO test behavior.
      return -1
    }
    packets = Memory_Read_U32(ringbufferAddr + MPEG_RING_packets)
    if (packets <= 0) {
      return SCE_MPEG_ERROR_INVALID_VALUE
    }
    numPackets = Math.min(numPackets | 0, available | 0)
    // Generally, program will call sceMpegRingbufferAvailableSize() before this
    // func. Seems still need to check actual available, Patapon 3 for example.
    numPackets = Math.min(
      numPackets,
      packets - Memory_Read_U32(ringbufferAddr + MPEG_RING_packetsAvail)
    )
    if (numPackets <= 0) {
      return 0
    }
    if (!getMpegCtx(Memory_Read_U32(ringbufferAddr + MPEG_RING_mpeg) >>> 0)) {
      WARN_LOG("Mpeg", "sceMpegRingbufferPut: bad mpeg handle")
      return -1
    }
    ringbufferPutPacketsAdded = 0
    // Execute callback function as a direct MipsCall, no blocking here so no
    // messing around with wait states etc
    if (Memory_Read_U32(ringbufferAddr + MPEG_RING_callback_addr) !== 0) {
      // Call this multiple times until we get numPackets. Normally this would be
      // if it did not read enough, but also if available > packets. Should
      // ultimately return the TOTAL number of returned packets.
      mpeg_EnqueuePut(ringbufferAddr, numPackets, numPackets)
    } else {
      ERROR_LOG("Mpeg", "sceMpegRingbufferPut: callback_addr zero")
    }
    return 0
  }

  function sceMpegGetAvcAu(mpeg, streamId, auAddr, attrAddr) {
    var ctx = getMpegCtx(mpeg)
    var ring
    var avcAu
    var streamInfo
    var result = 0
    if (!ctx) {
      ERROR_LOG("Mpeg", "sceMpegGetAvcAu: bad mpeg handle")
      return -1
    }
    ring = ctx.mpegRingbufferAddr
    if (!mpeg_IsRing(ring)) {
      // Would have crashed before, TODO test behavior.
      ERROR_LOG("Mpeg", "sceMpegGetAvcAu: invalid ringbuffer address")
      return -1
    }
    if (g_CompatFlags.MpegAvcWarmUp && ctx.mpegwarmUp === 0) {
      ctx.mpegwarmUp++
      return SCE_MPEG_ERROR_NO_DATA
    }
    avcAu = new SceMpegAu(auAddr)
    if (
      Memory_Read_U32(ring + MPEG_RING_packetsRead) === 0 ||
      Memory_Read_U32(ring + MPEG_RING_packetsAvail) === 0
    ) {
      avcAu.pts = 0
      avcAu.dts = 0
      avcAu.write(auAddr)
      // TODO: Does this really reschedule?
      return hleDelayResult(SCE_MPEG_ERROR_NO_DATA, "mpeg get avc", 2000)
    }
    streamInfo = ctx.streamMap[streamId]
    if (!streamInfo) {
      WARN_LOG("Mpeg", "sceMpegGetAvcAu: invalid video stream %08x", streamId)
      return -1
    }
    // esBuffer is the memory where this au data goes. We don't write the data to
    // memory. Instead, let's abuse it to keep track of the stream number.
    avcAu.esBuffer = streamInfo.num
    avcAu.pts = ctx.mediaengine.getVideoTimeStamp() + ctx.mpegFirstTimestamp
    avcAu.dts = avcAu.pts - videoTimestampStep
    if (ctx.streamIgnoreMap[streamId]) {
      avcAu.write(auAddr)
      if (Memory_IsValid4AlignedAddress(attrAddr)) {
        Memory_Write_U32(1, attrAddr)
      }
      return hleDelayResult(0, "mpeg get avc ignore", 100)
    }
    streamInfo.needsReset = false
    if (ctx.mediaengine.IsVideoEnd()) {
      INFO_LOG(
        "Mpeg",
        "video end reach. pts: %i dts: %i",
        avcAu.pts,
        ctx.mediaengine.getLastTimeStamp()
      )
      avcAu.dts = -1
      result = SCE_MPEG_ERROR_NO_DATA
    }
    // The avcau struct may have been modified by mediaengine, write it back.
    avcAu.write(auAddr)
    if (result === 0) {
      // Jeanne d'Arc return 00000000 as attrAddr here
      if (Memory_IsValidAddress(attrAddr)) {
        Memory_Write_U32(1, attrAddr)
      }
    }
    // TODO: sceMpegGetAvcAu seems to modify esSize, and delay when it's > 1000
    // or something. There's definitely more to it, but ultimately it seems games
    // should expect it to delay randomly.
    return hleDelayResult(result, "mpeg get avc", 100)
  }

  function sceMpegFinish() {
    if (!isMpegInit) {
      WARN_LOG("Mpeg", "sceMpegFinish(...): not initialized")
      // TODO: Need to properly hook module load/unload for this to work right.
      //return SCE_MPEG_ERROR_NOT_YET_INIT;
    } else {
      __VideoPmpShutdown()
    }
    isMpegInit = false
    return hleDelayResult(0, "mpeg finish", 250)
  }

  function sceMpegQueryMemSize() {
    return MpegRequiredMem()
  }

  function sceMpegGetAtracAu(mpeg, streamId, auAddr, attrAddr) {
    var ctx = getMpegCtx(mpeg)
    var ring
    var atracAu
    var streamInfo
    var noData
    var result = 0
    if (!ctx) {
      return -1
    }
    ring = ctx.mpegRingbufferAddr
    if (!mpeg_IsRing(ring)) {
      // Would have crashed before, TODO test behavior.
      return -1
    }
    atracAu = new SceMpegAu(auAddr)
    streamInfo = ctx.streamMap[streamId]
    if (streamInfo) {
      if (streamInfo.needsReset) {
        atracAu.pts = 0
        streamInfo.needsReset = false
      }
    } else {
      WARN_LOG("Mpeg", "sceMpegGetAtracAu: invalid audio stream %08x", streamId)
      // TODO: Why was this changed to not return an error?
    }
    if (streamInfo && ctx.streamIgnoreMap[streamId]) {
      atracAu.pts = ctx.mediaengine.getAudioTimeStamp() + ctx.mpegFirstTimestamp
      atracAu.dts = atracAu.pts
      atracAu.esBuffer = streamInfo.num
      atracAu.write(auAddr)
      if (Memory_IsValid4AlignedAddress(attrAddr)) {
        Memory_Write_U32(0, attrAddr)
      }
      return hleDelayResult(0, "mpeg get atrac ignore", 100)
    }
    // The audio can end earlier than the video does.
    if (Memory_Read_U32(ring + MPEG_RING_packetsAvail) === 0) {
      atracAu.pts = 0
      atracAu.dts = 0
      atracAu.write(auAddr)
      // TODO: Does this really delay?
      return hleDelayResult(
        SCE_MPEG_ERROR_NO_DATA,
        "mpeg get atrac",
        mpeg_decodeErrorDelayMs
      )
    }
    // esBuffer is the memory where this au data goes. We don't write the data to
    // memory. Instead, let's abuse it to keep track of the stream number.
    if (streamInfo) {
      atracAu.esBuffer = streamInfo.num
      ctx.mediaengine.setAudioStream(streamInfo.num)
    }
    atracAu.pts = ctx.mediaengine.getAudioTimeStamp() + ctx.mpegFirstTimestamp
    atracAu.dts = atracAu.pts
    noData = ctx.mediaengine.IsNoAudioData()
    if (noData) {
      atracAu.dts = -1
      result = SCE_MPEG_ERROR_NO_DATA
    }
    if (ctx.atracRegistered && noData && !ctx.endOfAudioReached) {
      WARN_LOG(
        "Mpeg",
        "Audio end reach. pts: %i dts: %i",
        atracAu.pts,
        ctx.mediaengine.getLastTimeStamp()
      )
      ctx.endOfAudioReached = true
    }
    atracAu.write(auAddr)
    if (result === 0) {
      // 3rd birthday return 00000000 as attrAddr here
      if (Memory_IsValid4AlignedAddress(attrAddr)) {
        Memory_Write_U32(0, attrAddr)
      }
    }
    // TODO: Not clear on exactly when this delays.
    return hleDelayResult(result, "mpeg get atrac", 100)
  }

  function sceMpegQueryPcmEsSize(mpeg, esSizeAddr, outSizeAddr) {
    return mpeg_QueryEsSize(
      mpeg,
      esSizeAddr,
      outSizeAddr,
      MPEG_PCM_ES_SIZE,
      MPEG_PCM_ES_OUTPUT_SIZE
    )
  }

  function sceMpegChangeGetAuMode(mpeg, streamUid, mode) {
    var ctx = getMpegCtx(mpeg)
    if (!ctx || (mode !== MPEG_AU_MODE_DECODE && mode !== MPEG_AU_MODE_SKIP)) {
      return SCE_MPEG_ERROR_INVALID_VALUE
    }
    if (!ctx.streamMap[streamUid]) {
      ERROR_LOG("Mpeg", "sceMpegChangeGetAuMode: unknown streamID")
      return SCE_MPEG_ERROR_INVALID_VALUE
    }
    ctx.streamIgnoreMap[streamUid] = mode === MPEG_AU_MODE_SKIP
    return 0
  }

  function sceMpegChangeGetAvcAuMode(mpeg, stream_addr) {
    if (!Memory_IsValidAddress(stream_addr) || !getMpegCtx(mpeg)) {
      return -1
    }
    ERROR_LOG("Mpeg", "UNIMPL sceMpegChangeGetAvcAuMode")
    return 0
  }

  function sceMpegGetPcmAu(mpeg, streamUid, auAddr, attrAddr) {
    var ctx = getMpegCtx(mpeg)
    var atracAu
    if (!ctx || !mpeg_IsRing(ctx.mpegRingbufferAddr)) {
      return -1
    }
    if (!Memory_IsValidAddress(streamUid)) {
      return SCE_MPEG_ERROR_INVALID_ADDR
    }
    atracAu = new SceMpegAu(auAddr)
    if (!ctx.streamMap[streamUid]) {
      return -1
    }
    atracAu.write(auAddr)
    // Sampling rate (1 = 44.1kHz) and number of channels (2 - STEREO).
    if (Memory_IsValidAddress(attrAddr)) {
      Memory_Write_U32((1 << 7) | 2, attrAddr)
    }
    ERROR_LOG("Mpeg", "UNIMPL sceMpegGetPcmAu")
    return 0
  }

  function __MpegRingbufferQueryPackNum(memorySize) {
    return Math.floor(memorySize / (2048 + 104))
  }

  function sceMpegRingbufferQueryPackNum(memorySize) {
    return __MpegRingbufferQueryPackNum(memorySize)
  }

  function sceMpegFlushAllStream(mpeg) {
    var ctx = getMpegCtx(mpeg)
    var ring
    if (!ctx) {
      return -1
    }
    ctx.isAnalyzed = false
    ring = ctx.mpegRingbufferAddr
    if (mpeg_IsRing(ring)) {
      Memory_Write_U32(0, ring + MPEG_RING_packetsAvail)
      Memory_Write_U32(0, ring + MPEG_RING_packetsRead)
      Memory_Write_U32(0, ring + MPEG_RING_packetsWritePos)
    }
    return 0
  }

  function sceMpegFlushStream(mpeg, stream_addr) {
    if (!Memory_IsValidAddress(stream_addr) || !getMpegCtx(mpeg)) {
      return -1
    }
    ERROR_LOG("Mpeg", "UNIMPL sceMpegFlushStream")
    return 0
  }

  function sceMpegAvcCopyYCbCr(mpeg, sourceAddr, YCbCrAddr) {
    if (
      !Memory_IsValidAddress(sourceAddr) ||
      !Memory_IsValidAddress(YCbCrAddr) ||
      !getMpegCtx(mpeg)
    ) {
      return -1
    }
    // This is very common.
    DEBUG_LOG("Mpeg", "UNIMPL sceMpegAvcCopyYCbCr")
    return 0
  }

  function sceMpegAtracDecode(mpeg, auAddr, bufferAddr) {
    var ctx = getMpegCtx(mpeg)
    var atracAu
    var ring
    if (!ctx || !Memory_IsValidAddress(bufferAddr)) {
      return -1
    }
    atracAu = new SceMpegAu(auAddr)
    // We kept track of the stream number here in sceMpegGetAtracAu().
    ctx.mediaengine.setAudioStream(atracAu.esBuffer)

    Memory_Memset(bufferAddr, 0, MPEG_ATRAC_ES_OUTPUT_SIZE)
    ctx.mediaengine.getAudioSamples(bufferAddr)
    atracAu.pts = ctx.mediaengine.getAudioTimeStamp() + ctx.mpegFirstTimestamp
    atracAu.write(auAddr)

    ring = ctx.mpegRingbufferAddr
    if (mpeg_IsRing(ring)) {
      Memory_Write_U32(
        mpeg_UpdateAvail(ctx, ring, null),
        ring + MPEG_RING_packetsAvail
      )
    }
    return hleDelayResult(0, "mpeg atrac decode", mpeg_atracDecodeDelayMs)
  }

  // YCbCr -> RGB color space conversion
  function sceMpegAvcCsc(mpeg, sourceAddr, rangeAddr, frameWidth, destAddr) {
    var ctx
    var x
    var y
    var width
    var height
    var format
    var rectWidth
    var rectHeight
    if (
      !Memory_IsValidAddress(sourceAddr) ||
      !Memory_IsValidRange(rangeAddr, 16) ||
      !Memory_IsValidAddress(destAddr)
    ) {
      ERROR_LOG("Mpeg", "sceMpegAvcCsc: invalid addresses")
      return -1
    }
    ctx = getMpegCtx(mpeg)
    if (!ctx) {
      return -1
    }
    if (frameWidth === 0) {
      frameWidth = ctx.defaultFrameWidth || ctx.avcDetailFrameWidth
    }
    x = Memory_Read_U32(rangeAddr)
    y = Memory_Read_U32(rangeAddr + 4)
    width = Memory_Read_U32(rangeAddr + 8)
    height = Memory_Read_U32(rangeAddr + 12)
    if (x < 0 || y < 0 || width < 0 || height < 0) {
      WARN_LOG("Mpeg", "sceMpegAvcCsc: returning ERROR_INVALID_VALUE")
      return SCE_KERNEL_ERROR_INVALID_VALUE
    }
    format = ctx.videoPixelMode
    rectWidth = Math.min(width, frameWidth, ctx.mediaengine.VideoWidth() - x)
    rectHeight = Math.min(height, ctx.mediaengine.VideoHeight() - y)
    ctx.mediaengine.writeVideoImageWithRange(
      destAddr,
      frameWidth,
      format,
      x,
      y,
      width,
      height,
      function (destSize) {
        var swizzled = mediaengine_IsSwizzled(destAddr)
        gpu_PerformWriteFormattedFromMemory(
          destAddr,
          swizzled
            ? destSize
            : rectHeight * frameWidth * BufferFormatBytesPerPixel(format),
          frameWidth,
          format,
          swizzled ? 0 : rectWidth
        )
      }
    )
    // Do not use avcDecodeDelayMs 's value
    // Will cause video 's screen dislocation in Bleach heat of soul 6
    // https://github.com/hrydgard/ppsspp/issues/5535
    // If do not use DelayResult,Wil cause flickering in Dengeki no Pilot:
    // Tenkuu no Kizuna, https://github.com/hrydgard/ppsspp/issues/7549
    return hleDelayResult(0, "mpeg avc csc", mpeg_avcCscDelayMs)
  }

  function sceMpegRingbufferDestruct() {
    // Apparently, does nothing.
    return 0
  }

  function sceMpegAvcInitYCbCr(mpeg, mode, width, height, ycbcr_addr) {
    if (!Memory_IsValidAddress(ycbcr_addr) || !getMpegCtx(mpeg)) {
      return -1
    }
    WARN_LOG("Mpeg", "UNIMPL sceMpegAvcInitYCbCr")
    return 0
  }

  function sceMpegAvcQueryYCbCrSize(mpeg, mode, width, height, resultAddr) {
    if (
      (width & 15) !== 0 ||
      (height & 15) !== 0 ||
      height > 272 ||
      width > 480
    ) {
      ERROR_LOG(
        "Mpeg",
        "sceMpegAvcQueryYCbCrSize: bad w/h %i x %i",
        width,
        height
      )
      return SCE_MPEG_ERROR_INVALID_VALUE
    }
    if (Memory_IsValidAddress(resultAddr)) {
      Memory_Write_U32((width / 2) * (height / 2) * 6 + 128, resultAddr)
    }
    return 0
  }

  function sceMpegQueryUserdataEsSize(mpeg, esSizeAddr, outSizeAddr) {
    if (
      !Memory_IsValidAddress(esSizeAddr) ||
      !Memory_IsValidAddress(outSizeAddr) ||
      !getMpegCtx(mpeg)
    ) {
      return -1
    }
    Memory_Write_U32(MPEG_DATA_ES_SIZE, esSizeAddr)
    Memory_Write_U32(MPEG_DATA_ES_OUTPUT_SIZE, outSizeAddr)
    return 0
  }

  function sceMpegAvcResourceGetAvcDecTopAddr() {
    if ((sceMpegAvcResourceFlags & MPEG_AVC_RESOURCE_FLAG) === 0) {
      return 0
    }
    return (sceMpegAvcResourceDataAddr & 0xffc00000) >>> 0
  }

  function sceMpegAvcResourceFinish() {
    return 0
  }

  function sceMpegAvcResourceGetAvcEsBuf() {
    if ((sceMpegAvcResourceFlags & MPEG_AVC_RESOURCE_FLAG) === 0) {
      return 0
    }
    return sceMpegAvcResourceDataAddr
  }

  function sceMpegAvcResourceInit(mpeg) {
    if (mpeg !== 1) {
      return SCE_MPEG_ERROR_INVALID_VALUE
    }
    if ((sceMpegAvcResourceFlags & MPEG_AVC_RESOURCE_FLAG) !== 0) {
      return SCE_MPEG_ERROR_ALREADY_INIT
    }
    // In a real implementation, this would use sceKernelCreateFpl and
    // sceKernelAllocateFpl. For PPSSPP, we'll simulate the allocation
    sceMpegAvcResourceAddr = 0x10000000
    sceMpegAvcResourceDataAddr = sceMpegAvcResourceAddr + 8
    sceMpegAvcResourceFlags |= MPEG_AVC_RESOURCE_FLAG
    return 0
  }

  // See http://en.wikipedia.org/wiki/Yuv#Y.27UV444_to_RGB888_conversion for more
  // information.
  function convertABGRToYCbCr(abgr) {
    var r = abgr & 0xff
    var g = (abgr >> 8) & 0xff
    var b = (abgr >> 16) & 0xff
    var y = (0.299 * r + 0.587 * g + 0.114 * b) | 0
    var cb = (-0.169 * r - 0.331 * g + 0.499 * b + 128) | 0
    var cr = (0.499 * r - 0.418 * g - 0.0813 * b + 128) | 0
    // clamp values before packing.
    y = Math.max(0, Math.min(255, y))
    cb = Math.max(0, Math.min(255, cb))
    cr = Math.max(0, Math.min(255, cr))
    return (y << 16) | (cb << 8) | cr
  }

  // The words of the picture in RGBA, as MediaEngine::getFrameImage has them.
  function __MpegAvcConvertToYuv420(imageBuffer, outAddr, width, height) {
    var out = Memory_Offset(outAddr)
    var sizeY = width * height
    var sizeCb = sizeY >> 2
    var x
    var y
    var c
    if (!Memory_IsValidRange(outAddr, sizeY + sizeCb * 2)) {
      ERROR_LOG("Mpeg", "Bad output buffer pointer for yuv conv: %08x", outAddr)
      return
    }
    for (y = 0; y < height; y++) {
      for (x = 0; x < width; x++) {
        c = convertABGRToYCbCr(imageBuffer[width * y + x])
        HEAPU8[out + width * y + x] = c >> 16
        if (((x | y) & 1) === 0) {
          HEAPU8[out + sizeY + (width >> 1) * (y >> 1) + (x >> 1)] = c >> 8
          HEAPU8[out + sizeY + sizeCb + (width >> 1) * (y >> 1) + (x >> 1)] = c
        }
      }
    }
  }

  function sceMpegAvcConvertToYuv420(mpeg, bufferOutputAddr) {
    var ctx
    var width
    var height
    if (!Memory_IsValidAddress(bufferOutputAddr)) {
      return SCE_MPEG_ERROR_INVALID_VALUE
    }
    ctx = getMpegCtx(mpeg)
    if (!ctx) {
      return -1
    }
    if (!ctx.mediaengine.m_buffer) {
      WARN_LOG("Mpeg", "sceMpegAvcConvertToYuv420: m_buffer is zero")
      return SCE_MPEG_ERROR_AVC_INVALID_VALUE
    }
    width = ctx.mediaengine.m_desWidth
    height = ctx.mediaengine.m_desHeight
    if (ctx.mediaengine.m_pFrame) {
      ctx.mediaengine.m_pFrame.WhenReady(function (picture) {
        var scratch = csc_GetScratch(width * height * 4)
        MpegCscRange(
          0,
          width,
          GE_CMODE_32BIT_ABGR8888,
          picture,
          0,
          0,
          Math.min(width, picture.width),
          Math.min(height, picture.height),
          scratch
        )
        __MpegAvcConvertToYuv420(
          scratch.words,
          bufferOutputAddr,
          width,
          height
        )
      })
    }
    return (width << 16) | height
  }

  function sceMpegGetUserdataAu(mpeg, streamUid, auAddr, resultAddr) {
    if (!getMpegCtx(mpeg)) {
      return -1
    }
    if (Memory_IsValidRange(resultAddr, 8)) {
      // TODO: Are these at all right?  Seen in Phantasy Star Portable 2.
      Memory_Write_U32(0, resultAddr)
      Memory_Write_U32(0, resultAddr + 4)
    }
    // We currently can't demux userdata so this seems like the best thing to
    // return in the meantime.. Then we probably shouldn't do the above writes?
    // but it works...
    return SCE_MPEG_ERROR_NO_DATA
  }

  // The body of those that PPSSPP does not do either.
  function mpeg_Unimpl(mpeg, name) {
    if (!getMpegCtx(mpeg)) {
      return -1
    }
    ERROR_LOG("Mpeg", "UNIMPL %s(%08x)", name, mpeg)
    return 0
  }

  function sceMpegNextAvcRpAu(mpeg) {
    return mpeg_Unimpl(mpeg, "sceMpegNextAvcRpAu")
  }

  function sceMpegGetAvcNalAu(mpeg) {
    return mpeg_Unimpl(mpeg, "sceMpegGetAvcNalAu")
  }

  function sceMpegAvcDecodeDetailIndex(mpeg) {
    return mpeg_Unimpl(mpeg, "sceMpegAvcDecodeDetailIndex")
  }

  function sceMpegAvcDecodeDetail2(mpeg) {
    return mpeg_Unimpl(mpeg, "sceMpegAvcDecodeDetail2")
  }

  function sceMpegGetAvcEsAu(mpeg) {
    return mpeg_Unimpl(mpeg, "sceMpegGetAvcEsAu")
  }

  function sceMpegAvcCscInfo(mpeg) {
    return mpeg_Unimpl(mpeg, "sceMpegAvcCscInfo")
  }

  function sceMpegAvcCscMode(mpeg) {
    return mpeg_Unimpl(mpeg, "sceMpegAvcCscMode")
  }

  function sceMpegFlushAu(mpeg) {
    return mpeg_Unimpl(mpeg, "sceMpegFlushAu")
  }

  function Register_sceMpeg() {
    RegisterHLEModule("sceMpeg", [
      [0xe1ce83a7, sceMpegGetAtracAu, "sceMpegGetAtracAu", "i", "xxxx"],
      [0xfe246728, sceMpegGetAvcAu, "sceMpegGetAvcAu", "i", "xxxx"],
      [
        0xd8c5f121,
        sceMpegCreate,
        "sceMpegCreate",
        "x",
        "xxxxxxx",
        HLE_CLEAR_STACK_BYTES,
        0xA8,
      ],
      [
        0xf8dcb679,
        sceMpegQueryAtracEsSize,
        "sceMpegQueryAtracEsSize",
        "i",
        "xxx",
      ],
      [
        0xc132e22f,
        sceMpegQueryMemSize,
        "sceMpegQueryMemSize",
        "x",
        "",
        HLE_CLEAR_STACK_BYTES,
        0x18,
      ],
      [
        0x21ff80e4,
        sceMpegQueryStreamOffset,
        "sceMpegQueryStreamOffset",
        "i",
        "xxx",
        HLE_CLEAR_STACK_BYTES,
        0x18,
      ],
      [
        0x611e9e11,
        sceMpegQueryStreamSize,
        "sceMpegQueryStreamSize",
        "x",
        "xx",
        HLE_CLEAR_STACK_BYTES,
        0x8,
      ],
      [
        0x42560f23,
        sceMpegRegistStream,
        "sceMpegRegistStream",
        "i",
        "xxx",
        HLE_CLEAR_STACK_BYTES,
        0x48,
      ],
      [
        0x591a4aa2,
        sceMpegUnRegistStream,
        "sceMpegUnRegistStream",
        "x",
        "xi",
        HLE_CLEAR_STACK_BYTES,
        0x18,
      ],
      [0x707b7629, sceMpegFlushAllStream, "sceMpegFlushAllStream", "x", "x"],
      [0x500f0429, sceMpegFlushStream, "sceMpegFlushStream", "x", "xi"],
      [0xa780cf7e, sceMpegMallocAvcEsBuf, "sceMpegMallocAvcEsBuf", "i", "x"],
      [0xceb870b1, sceMpegFreeAvcEsBuf, "sceMpegFreeAvcEsBuf", "i", "xi"],
      [0x167afd9e, sceMpegInitAu, "sceMpegInitAu", "i", "xxx"],
      [
        0x682a619b,
        sceMpegInit,
        "sceMpegInit",
        "x",
        "",
        HLE_CLEAR_STACK_BYTES,
        0x48,
      ],
      [
        0x606a4649,
        sceMpegDelete,
        "sceMpegDelete",
        "i",
        "x",
        HLE_CLEAR_STACK_BYTES,
        0x18,
      ],
      [
        0x874624d6,
        sceMpegFinish,
        "sceMpegFinish",
        "x",
        "",
        HLE_CLEAR_STACK_BYTES,
        0x18,
      ],
      [0x800c44df, sceMpegAtracDecode, "sceMpegAtracDecode", "x", "xxxi"],
      [0x0e3c2e9d, sceMpegAvcDecode, "sceMpegAvcDecode", "x", "xxxxx"],
      [0x740fccd1, sceMpegAvcDecodeStop, "sceMpegAvcDecodeStop", "x", "xxxx"],
      [0x4571cc64, sceMpegAvcDecodeFlush, "sceMpegAvcDecodeFlush", "x", "x"],
      [0x0f6c18d7, sceMpegAvcDecodeDetail, "sceMpegAvcDecodeDetail", "i", "xx"],
      [0xa11c7026, sceMpegAvcDecodeMode, "sceMpegAvcDecodeMode", "i", "xx"],
      [
        0x37295ed8,
        sceMpegRingbufferConstruct,
        "sceMpegRingbufferConstruct",
        "x",
        "xxxxxx",
      ],
      [
        0x13407f13,
        sceMpegRingbufferDestruct,
        "sceMpegRingbufferDestruct",
        "x",
        "x",
      ],
      [0xb240a59e, sceMpegRingbufferPut, "sceMpegRingbufferPut", "x", "xxx"],
      [
        0xb5f6dc87,
        sceMpegRingbufferAvailableSize,
        "sceMpegRingbufferAvailableSize",
        "i",
        "x",
      ],
      [
        0xd7a29f46,
        sceMpegRingbufferQueryMemSize,
        "sceMpegRingbufferQueryMemSize",
        "x",
        "i",
      ],
      [
        0x769bebb6,
        sceMpegRingbufferQueryPackNum,
        "sceMpegRingbufferQueryPackNum",
        "i",
        "x",
      ],
      [
        0x211a057c,
        sceMpegAvcQueryYCbCrSize,
        "sceMpegAvcQueryYCbCrSize",
        "i",
        "xxxxx",
      ],
      [0xf0eb1125, sceMpegAvcDecodeYCbCr, "sceMpegAvcDecodeYCbCr", "i", "xxxx"],
      [
        0xf2930c9c,
        sceMpegAvcDecodeStopYCbCr,
        "sceMpegAvcDecodeStopYCbCr",
        "x",
        "xxx",
      ],
      [0x67179b1b, sceMpegAvcInitYCbCr, "sceMpegAvcInitYCbCr", "x", "xiiix"],
      [0x0558b075, sceMpegAvcCopyYCbCr, "sceMpegAvcCopyYCbCr", "x", "xxx"],
      [0x31bd0272, sceMpegAvcCsc, "sceMpegAvcCsc", "x", "xxxix"],
      [
        0x9dcfb7ea,
        sceMpegChangeGetAuMode,
        "sceMpegChangeGetAuMode",
        "x",
        "xii",
      ],
      [0x8c1e027d, sceMpegGetPcmAu, "sceMpegGetPcmAu", "x", "xixx"],
      [0xc02cf6b5, sceMpegQueryPcmEsSize, "sceMpegQueryPcmEsSize", "i", "xxx"],
      [
        0xc45c99cc,
        sceMpegQueryUserdataEsSize,
        "sceMpegQueryUserdataEsSize",
        "x",
        "xxx",
      ],
      [
        0x234586ae,
        sceMpegChangeGetAvcAuMode,
        "sceMpegChangeGetAvcAuMode",
        "x",
        "xxi",
      ],
      [
        0x63b9536a,
        sceMpegAvcResourceGetAvcDecTopAddr,
        "sceMpegAvcResourceGetAvcDecTopAddr",
        "x",
        "x",
      ],
      [
        0x8160a2fe,
        sceMpegAvcResourceFinish,
        "sceMpegAvcResourceFinish",
        "x",
        "x",
      ],
      [
        0xaf26bb01,
        sceMpegAvcResourceGetAvcEsBuf,
        "sceMpegAvcResourceGetAvcEsBuf",
        "x",
        "x",
      ],
      [0xfcbdb5ad, sceMpegAvcResourceInit, "sceMpegAvcResourceInit", "x", "x"],
      [
        0xf5e7ea31,
        sceMpegAvcConvertToYuv420,
        "sceMpegAvcConvertToYuv420",
        "x",
        "xxxi",
      ],
      [0x01977054, sceMpegGetUserdataAu, "sceMpegGetUserdataAu", "i", "xxxx"],
      [0x3c37a7a6, sceMpegNextAvcRpAu, "sceMpegNextAvcRpAu", "x", "xx"],
      [0x11f95cf1, sceMpegGetAvcNalAu, "sceMpegGetAvcNalAu", "x", "x"],
      [
        0xab0e9556,
        sceMpegAvcDecodeDetailIndex,
        "sceMpegAvcDecodeDetailIndex",
        "x",
        "x",
      ],
      [
        0xcf3547a2,
        sceMpegAvcDecodeDetail2,
        "sceMpegAvcDecodeDetail2",
        "x",
        "x",
      ],
      [0x921fcccf, sceMpegGetAvcEsAu, "sceMpegGetAvcEsAu", "x", "x"],
      [0xe95838f6, sceMpegAvcCscInfo, "sceMpegAvcCscInfo", "x", "x"],
      [0xd1ce4950, sceMpegAvcCscMode, "sceMpegAvcCscMode", "x", "x"],
      [0xdbb60658, sceMpegFlushAu, "sceMpegFlushAu", "x", "x"],
      [0xd4dd6e75, null, "sceMpeg_D4DD6E75", "x", ""],
      [0x11cab459, null, "sceMpeg_11CAB459", "x", ""],
      [0xc345ded2, null, "sceMpeg_C345DED2", "x", ""],
      [0xb27711a8, null, "sceMpeg_B27711A8", "x", ""],
      [0x988e9e12, null, "sceMpeg_988E9E12", "x", ""],
    ])
  }

  // --- Core/HLE/sceVideocodec.cpp ---
  //
  // The H.264 decoding interface the Media Engine exposes, for mpeg.prx to run
  // in place of our sceMpeg HLE.

  // The context the caller hands us is 96 bytes. The offsets below are what
  // mpeg.prx actually reads and writes.
  var VIDEOCODEC_CTX_MAGIC = 0 // 0x05100601, same marker as sceAudiocodec's
  var VIDEOCODEC_CTX_VERSION = 4 // GetVersion writes 0x78 here
  var VIDEOCODEC_CTX_STATUS = 8
  var VIDEOCODEC_CTX_MEM = 12
  var VIDEOCODEC_CTX_OUT_INFO = 16 // pointer to the 108-byte result descriptor
  var VIDEOCODEC_CTX_EDRAM = 20
  var VIDEOCODEC_CTX_EDRAM_SIZE = 24
  var VIDEOCODEC_CTX_AU_DATA = 36 // the access unit to decode
  var VIDEOCODEC_CTX_AU_SIZE = 40
  // type 0: pointer to the eight output buffers
  var VIDEOCODEC_CTX_YUV_STRUCT = 44
  // 0x64 bytes the ME fills from the stream's parameter sets
  var VIDEOCODEC_CTX_SEQUENCE_INFO = 48
  // optional 0x540 bytes for per-picture records (mpeg_vsh.prx's modes 3-6)
  var VIDEOCODEC_CTX_PICTURE_INFO = 56
  var VIDEOCODEC_CTX_SEI = 80 // where sceVideocodecGetSEI writes
  var VIDEOCODEC_CTX_EDRAM_RAW = 92

  // Fields of the descriptor at CTX_OUT_INFO that mpeg.prx reads back.
  var VIDEOCODEC_OUT_DATA = 0
  var VIDEOCODEC_OUT_SIZE = 4
  var VIDEOCODEC_OUT_UNK12 = 12
  var VIDEOCODEC_OUT_CONSUMED = 44
  var VIDEOCODEC_OUT_WIDTH = 48
  var VIDEOCODEC_OUT_HEIGHT = 52
  // 2 when a frame came out, 1 when it didn't
  var VIDEOCODEC_OUT_FRAME_READY = 60
  var VIDEOCODEC_OUT_UNK64 = 64
  var VIDEOCODEC_OUT_UNK72 = 72
  var VIDEOCODEC_OUT_TIMESTAMP = 76
  var VIDEOCODEC_OUT_FPS = 80
  var VIDEOCODEC_OUT_WIDTH_Y = 96
  var VIDEOCODEC_OUT_WIDTH_CR = 100
  var VIDEOCODEC_OUT_WIDTH_CB = 104

  // A game can have more than one of these open at once - Silent Hill Origins
  // runs two, one that owns the EDRAM and one that does the decoding - so
  // everything here is per context.
  function VideocodecCtx() {
    this.decoder = null
    this.type = 0
    this.frameCount = 0
    // What sceVideocodecGetEDRAM handed out, as an address in g_meRam.
    this.edram = 0
    // The frame buffers the ME reported back, also in g_meRam - see
    // PublishFrameBuffers.
    this.frameBuffers = 0
    this.frameBuffersSize = 0
    this.frameBufferWidth = 0
    this.frameBufferHeight = 0
    // Which of the MAX_PICTURES frame stores the next picture goes into.
    this.nextFrameStore = 0
  }

  var g_videocodecCtxs = {}

  // The Media Engine's own memory, modelled as an address space rather than a
  // pool of blocks.
  //
  // mpeg.prx bounds-checks the ones it uses against 0x3FFFFF (4MB), and we use
  // all of that. A real PSP's ME has less, but the frame buffers we hand out here
  // are bigger than the decoder's own: four 720x480 pictures (UMD Video) take
  // 2MB. DMA:s can arrive in multiple pieces so this has to be a "real" separate
  // address space, so a subsequent larger read will work.
  var ME_MEM_SIZE = 4 * 1024 * 1024
  // What we hand out ourselves lives above the first megabyte, out of the way of
  // the addresses mpeg.prx picks for itself, which have all been well down in it.
  var ME_ALLOC_BASE = 1024 * 1024
  var g_meRam = null
  var g_meAlloc = null

  // When the Media Engine finishes the last job it was given.
  var g_meBusyUntilUs = 0

  // Only committed once something asks for a piece of it, so a game that never
  // plays a video pays nothing for this.
  function MEEnsureRam() {
    if (!g_meRam) {
      g_meRam = new Uint8Array(ME_MEM_SIZE)
      g_meAlloc = new BlockAllocator(64)
      g_meAlloc.Init(ME_ALLOC_BASE, ME_MEM_SIZE - ME_ALLOC_BASE, false)
    }
  }

  // The address of a new block, or 0.
  function videocodec_Alloc(size, tag) {
    var addr
    MEEnsureRam()
    addr = g_meAlloc.Alloc(size, false, tag)
    return addr >>> 0 === 0xffffffff ? 0 : addr
  }

  // Runs a job of the given length on the Media Engine, after whatever it's
  // already busy with - video decode, audio decode and SAS mixing all share it.
  // Returns how long the caller waits for it to finish, in microseconds.
  function MEScheduleJob(us) {
    var now = CoreTiming_GetGlobalTimeUs()
    g_meBusyUntilUs = Math.max(now, g_meBusyUntilUs) + us
    return Math.floor(g_meBusyUntilUs - now)
  }

  function MEIsValidRange(addr, size) {
    addr = addr >>> 0
    return (
      g_meRam !== null &&
      addr < ME_MEM_SIZE &&
      size >>> 0 <= ME_MEM_SIZE - addr
    )
  }

  // A view of a piece of that memory, or null.
  function MEGetPointerRange(addr, size) {
    addr = addr >>> 0
    return MEIsValidRange(addr, size) ? g_meRam.subarray(addr, addr + size) : null
  }

  function videocodec_FreeContext(ctx) {
    if (ctx.decoder) {
      ctx.decoder.Close()
      ctx.decoder = null
    }
    if (ctx.edram) {
      g_meAlloc.Free(ctx.edram)
      ctx.edram = 0
    }
    if (ctx.frameBuffers) {
      g_meAlloc.Free(ctx.frameBuffers)
      ctx.frameBuffers = 0
    }
  }

  function videocodec_ClearContexts() {
    var k
    for (k in g_videocodecCtxs) {
      videocodec_FreeContext(g_videocodecCtxs[k])
    }
    g_videocodecCtxs = {}
  }

  // The context at an address, made if there is none.
  function videocodec_GetContext(ctxAddr) {
    if (!g_videocodecCtxs[ctxAddr]) {
      g_videocodecCtxs[ctxAddr] = new VideocodecCtx()
    }
    return g_videocodecCtxs[ctxAddr]
  }

  function __VideocodecInit() {
    videocodec_ClearContexts()
    g_meBusyUntilUs = 0
    g_meRam = null
    g_meAlloc = null
  }

  function __VideocodecShutdown() {
    videocodec_ClearContexts()
    AvcDecoder_Shutdown()
  }

  // How the eight buffers a frame is delivered in are sized and laid out, in the
  // order the descriptor lists them: four luma (left/right half of a 32-pixel
  // band, even/odd rows) then four chroma. offsets is each buffer's start within
  // a single allocation, 64-byte aligned; either array may be null. Returns the
  // total allocation size.
  function VideocodecFrameBufferLayout(width, height, sizes, offsets) {
    // buffer0/2 take the odd band out when the width isn't a multiple of 32.
    var lumaLeft = ((width + 16) >> 5) * (height >> 1) * 16
    var lumaRight = (width >> 5) * (height >> 1) * 16
    var total = 0
    var i
    var size
    for (i = 0; i < 8; i++) {
      // Chroma is paired like luma (left/right of a band, then even/odd rows),
      // which is what sceMpegBaseYCrCbCopy's flags assume: bit 0 selects buffers
      // 0,1,4,5 and bit 1 selects 2,3,6,7.
      size = (i & 1 ? lumaRight : lumaLeft) >> (i >> 2)
      if (sizes) {
        sizes[i] = size
      }
      if (offsets) {
        offsets[i] = total
      }
      total += (size + 63) & ~63
    }
    return total
  }

  // How many pictures one call can hand back. The decoder holds three back at
  // most, so a call can complete them and its own; mpeg.prx reads one descriptor
  // per picture, 0x2C bytes apart.
  var VIDEOCODEC_MAX_PICTURES = 4
  var VIDEOCODEC_PICTURE_DESCRIPTOR_SIZE = 0x2c

  // The descriptor mpeg.prx passes in is empty: on hardware the ME owns the frame
  // buffers and reports where it put them. So allocate them here and fill in the
  // eight buffer addresses, for the slot'th picture of the call. Returns them, or
  // null.
  function PublishFrameBuffers(vctx, structAddr, width, height, slot) {
    var offsets = []
    var buffers = []
    var total = VideocodecFrameBufferLayout(width, height, null, offsets)
    var i
    if (total === 0 || slot < 0 || slot >= VIDEOCODEC_MAX_PICTURES) {
      return null
    }
    if (
      vctx.frameBuffers &&
      (width !== vctx.frameBufferWidth || height !== vctx.frameBufferHeight)
    ) {
      g_meAlloc.Free(vctx.frameBuffers)
      vctx.frameBuffers = 0
    }
    if (!vctx.frameBuffers) {
      vctx.frameBuffers = videocodec_Alloc(
        total * VIDEOCODEC_MAX_PICTURES,
        "VideocodecFrame"
      )
      if (!vctx.frameBuffers) {
        ERROR_LOG(
          "ME",
          "sceVideocodec: no room in ME memory for %d bytes of frame buffers",
          total * VIDEOCODEC_MAX_PICTURES
        )
        return null
      }
      vctx.frameBuffersSize = total * VIDEOCODEC_MAX_PICTURES
      vctx.frameBufferWidth = width
      vctx.frameBufferHeight = height
    }
    for (i = 0; i < 8; i++) {
      buffers.push(
        vctx.frameBuffers + vctx.nextFrameStore * total + offsets[i]
      )
    }
    structAddr += slot * VIDEOCODEC_PICTURE_DESCRIPTOR_SIZE
    // mpeg.prx reads eight buffer addresses off the front of this structure and
    // takes the frame dimensions from its own context. So write only the
    // addresses; anything else at the front lands in slots 0 and 1, which
    // sceMpegBaseYCrCbCopy then DMAs to.
    if (!Memory_IsValidRange(structAddr, 8 * 4)) {
      return null
    }
    for (i = 0; i < 8; i++) {
      Memory_Write_U32(buffers[i], structAddr + i * 4)
    }
    return buffers
  }

  // The ME's SEI record (0xA4 bytes), which sceVideocodecGetSEI hands back for
  // the last access unit decoded and the picture records below carry for each
  // picture as it comes out (pspautotests video/mpeg/avcdetail). Read off that
  // test's stream: +0x18 counts up by 2 per access unit from each buffering
  // period and +0x1C stays 2, which is cpb_removal_delay and dpb_output_delay;
  // +0x00 is 7 for the stream's IDR picture and 2 for the rest; a buffering
  // period sets +0x64 and puts 90000 (its initial_cpb_removal_delay?) at +0x08
  // and +0x10. +0x20 is 0 for the test's frames, and the UMD Video player reads
  // it as the pic_struct. +0x21, +0x24 and +0x28 are copied from the test.
  var VIDEOCODEC_SEI_RECORD_SIZE = 0xa4

  function WriteSeiRecord(addr, timing) {
    Memory_Memset(addr, 0, VIDEOCODEC_SEI_RECORD_SIZE)
    if (!timing.picTiming) {
      return
    }
    Memory_Write_U32(timing.keyFrame ? 7 : 2, addr)
    Memory_Write_U32(timing.cpbRemovalDelay, addr + 0x18)
    Memory_Write_U32(timing.dpbOutputDelay, addr + 0x1c)
    Memory_Write_U32(0x100 | (timing.picStruct & 0xff), addr + 0x20)
    Memory_Write_U32(0x00030100, addr + 0x24)
    Memory_Write_U32(1, addr + 0x28)
    Memory_Write_U32(timing.bufferingPeriod ? 1 : 0, addr + 0x64)
  }

  // Per-picture records, which the VSH's UMD Video player reads and games'
  // mpeg.prx doesn't. Given a buffer at CTX_PICTURE_INFO, the ME points a picture
  // descriptor's +0x24 and +0x28 at two 0xA4-byte records for it, 0x148 bytes per
  // picture; without one both stay 0 (pspautotests video/mpeg/avcdetail). The
  // first is the picture's SEI record; the second stayed zero there, for a stream
  // of frames. A picture coded as two fields gets one record per field, the top
  // field's first (inferred from the player, not tested on hardware).
  function PublishPictureInfo(ctxAddr, yuvStructAddr, slot, pic) {
    var size = VIDEOCODEC_SEI_RECORD_SIZE
    var descAddr = yuvStructAddr + slot * VIDEOCODEC_PICTURE_DESCRIPTOR_SIZE
    var records = Memory_Read_U32(ctxAddr + VIDEOCODEC_CTX_PICTURE_INFO)
    var record = records + slot * 2 * size
    var topFirst
    if (
      records === 0 ||
      !Memory_IsValidRange(record, 2 * size) ||
      !Memory_IsValidRange(descAddr, VIDEOCODEC_PICTURE_DESCRIPTOR_SIZE)
    ) {
      return
    }
    if (pic.fieldPair) {
      topFirst = pic.timing.picStruct === 1
      WriteSeiRecord(record, topFirst ? pic.timing : pic.secondField)
      WriteSeiRecord(record + size, topFirst ? pic.secondField : pic.timing)
    } else {
      WriteSeiRecord(record, pic.timing)
      Memory_Memset(record + size, 0, size)
    }
    Memory_Write_U32(record, descAddr + 0x24)
    Memory_Write_U32(record + size, descAddr + 0x28)
  }

  // The ME fills this from the stream's parameter sets. Only the VUI timing is
  // filled in here: the PSP's streams count time at 240000 ticks a second, so
  // num_units_in_tick is 4004 for 29.97 fps (pspautotests video/mpeg/avcdetail)
  // and 5005 for 23.976, which the UMD Video player checks for.
  function PublishSequenceInfo(vctx, ctxAddr) {
    var info = Memory_Read_U32(ctxAddr + VIDEOCODEC_CTX_SEQUENCE_INFO)
    var timeScale = 240000
    var num = vctx.decoder.framerateNum
    if (info === 0 || !Memory_IsValidRange(info, 0x64) || !num) {
      return
    }
    Memory_Write_U32(
      Math.floor((timeScale * vctx.decoder.framerateDen) / (2 * num)),
      info + 0x20
    )
    Memory_Write_U32(timeScale, info + 0x24)
  }

  // Writes the decoded frame into the eight buffers the hardware uses. The image
  // is in 32-pixel vertical bands split into two 16-pixel halves, and which
  // buffer a row lands in depends on whether it is even or odd. This is the exact
  // inverse of ReadTiledYCbCr, see there.
  function WriteTiledYCbCr(buffers, pic) {
    var width = pic.width
    var height = pic.height
    var width2 = width >> 1
    var height2 = height >> 1
    var data = pic.data
    var cStep = pic.cStep
    var sizes = []
    var b
    var dst
    var bandX
    var row
    var run
    var j
    var k
    var from
    var fromCr
    VideocodecFrameBufferLayout(width, height, sizes, null)
    for (b = 0; b < 4; b++) {
      dst = sizes[b] > 0 ? MEGetPointerRange(buffers[b], sizes[b]) : null
      j = 0
      for (bandX = b & 1 ? 16 : 0; dst && bandX < width; bandX += 32) {
        run = Math.min(16, width - bandX)
        for (row = b >> 1; row < height; row += 2, j += 16) {
          from = pic.yOffset + row * pic.yStride + bandX
          for (k = 0; k < run; k++) {
            dst[j + k] = data[from + k]
          }
        }
      }
    }
    for (b = 0; b < 4; b++) {
      dst =
        sizes[4 + b] > 0 ? MEGetPointerRange(buffers[4 + b], sizes[4 + b]) : null
      j = 0
      for (bandX = b & 1 ? 8 : 0; dst && bandX < width2; bandX += 16) {
        run = Math.min(8, width2 - bandX)
        for (row = b >> 1; row < height2; row += 2, j += 16) {
          from = row * pic.cStride + bandX * cStep
          fromCr = pic.crOffset + from
          from += pic.cbOffset
          for (k = 0; k < run; k++) {
            dst[j + k * 2] = data[from + k * cStep]
            dst[j + k * 2 + 1] = data[fromCr + k * cStep]
          }
        }
      }
    }
  }

  // Every call here that reaches the ME blocks while it answers. Measured at
  // 222MHz in pspautotests video/mp4/mp4timing: Open, GetEDRAM, GetVersion and
  // ReleaseEDRAM called directly, the rest through mpeg.prx's thin wrappers.
  var videocodec_openUs = 96
  var videocodec_getEdramUs = 146
  var videocodec_getVersionUs = 94
  var videocodec_releaseEdramUs = 66
  var videocodec_initUs = 26600
  var videocodec_stopUs = 132
  var videocodec_deleteUs = 21000

  function videocodec_MECall(result, reason, us) {
    return hleDelayResult(
      result,
      reason,
      MEScheduleJob(PowerScaleFromDefaultClock(us))
    )
  }

  // Init and Delete take tens of milliseconds for the caller, but they don't hold
  // the ME for that long: queueing them there stalled the SAS mix behind them,
  // and with it Jak and Daxter's sound threads.
  function videocodec_CallerWait(result, reason, us) {
    return hleDelayResult(result, reason, PowerScaleFromDefaultClock(us))
  }

  function sceVideocodecOpen(ctxAddr, type) {
    if (!Memory_IsValidRange(ctxAddr, 96)) {
      return -1
    }
    Memory_Write_U32(0x05100601, ctxAddr + VIDEOCODEC_CTX_MAGIC)
    videocodec_GetContext(ctxAddr).type = type
    if (type === 0) {
      // The EDRAM the decoder needs, which mpeg.prx reads back and passes to
      // GetEDRAM.
      Memory_Write_U32(0x3c2c, ctxAddr + VIDEOCODEC_CTX_EDRAM_SIZE)
    }
    return videocodec_MECall(0, "videocodec open", videocodec_openUs)
  }

  function sceVideocodecInit(ctxAddr, type) {
    var vctx
    if (!Memory_IsValidRange(ctxAddr, 96)) {
      return -1
    }
    Memory_Write_U32(
      Memory_Read_U32(ctxAddr + VIDEOCODEC_CTX_EDRAM) + 8,
      ctxAddr + VIDEOCODEC_CTX_MEM
    )
    vctx = videocodec_GetContext(ctxAddr)
    if (vctx.decoder) {
      vctx.decoder.Close()
    }
    vctx.decoder = new AvcDecoder()
    vctx.frameCount = 0
    vctx.type = type
    return videocodec_CallerWait(0, "videocodec init", videocodec_initUs)
  }

  // See g_meRam for why this doesn't come out of the game's memory.
  function sceVideocodecGetEDRAM(ctxAddr) {
    var size
    var addr
    if (!Memory_IsValidRange(ctxAddr, 96)) {
      return -1
    }
    // The firmware refuses rather than replacing one it already handed out, and a
    // game that asks twice would otherwise leave the first block with nothing
    // pointing at it.
    if (Memory_Read_U32(ctxAddr + VIDEOCODEC_CTX_EDRAM_RAW) !== 0) {
      ERROR_LOG("ME", "sceVideocodecGetEDRAM: context already has EDRAM")
      return SCE_MPEG_ERROR_AVC_INVALID_VALUE
    }
    // Rounding as the firmware does it - the OR really is an OR, so every size
    // ends in 0x3F.
    size =
      ((Memory_Read_U32(ctxAddr + VIDEOCODEC_CTX_EDRAM_SIZE) + 63) | 0x3f) >>> 0
    addr = videocodec_Alloc(size, "VideocodecEDRAM")
    if (!addr) {
      ERROR_LOG("ME", "no room in ME memory for %u bytes", size)
      return SCE_MPEG_ERROR_AVC_INVALID_VALUE
    }
    videocodec_GetContext(ctxAddr).edram = addr
    // Both fields as hardware fills them: the raw value and the 64-byte-aligned
    // one. The allocator works in 64-byte grains, so the two only differ in what
    // they mean, not in value.
    Memory_Write_U32(addr, ctxAddr + VIDEOCODEC_CTX_EDRAM)
    Memory_Write_U32(addr, ctxAddr + VIDEOCODEC_CTX_EDRAM_RAW)
    return videocodec_MECall(0, "videocodec getedram", videocodec_getEdramUs)
  }

  function sceVideocodecReleaseEDRAM(ctxAddr) {
    var vctx = g_videocodecCtxs[ctxAddr]
    if (!Memory_IsValidRange(ctxAddr, 96)) {
      return -1
    }
    // Whether this context has one is recorded in the context struct, as on
    // hardware.
    if (!Memory_Read_U32(ctxAddr + VIDEOCODEC_CTX_EDRAM_RAW)) {
      ERROR_LOG("ME", "sceVideocodecReleaseEDRAM: context has no EDRAM")
      return SCE_MPEG_ERROR_AVC_INVALID_VALUE
    }
    if (vctx && vctx.edram) {
      g_meAlloc.Free(vctx.edram)
      vctx.edram = 0
    }
    Memory_Write_U32(0, ctxAddr + VIDEOCODEC_CTX_EDRAM)
    Memory_Write_U32(0, ctxAddr + VIDEOCODEC_CTX_EDRAM_RAW)
    return videocodec_MECall(
      0,
      "videocodec releaseedram",
      videocodec_releaseEdramUs
    )
  }

  // Type 0: copies the pictures the decoder handed back into the frame buffers
  // the ME reports, and says how many in the output descriptor. mpeg.prx converts
  // the first one in sceMpegAvcDecode, and all of them in sceMpegAvcDecodeStop
  // (08805130 in 6.61's mpeg.prx reads a descriptor per picture, 0x2C bytes
  // apart). Returns the number published.
  function PublishPictures(vctx, ctxAddr, outAddr) {
    var pictures = vctx.decoder.pictures
    var yuvStructAddr = Memory_Read_U32(ctxAddr + VIDEOCODEC_CTX_YUV_STRUCT)
    var published = 0
    var i
    function publish(pic) {
      var buffers =
        published < VIDEOCODEC_MAX_PICTURES
          ? PublishFrameBuffers(
              vctx,
              yuvStructAddr,
              pic.width,
              pic.height,
              published
            )
          : null
      if (!buffers) {
        return false
      }
      // Each picture gets the next frame store, as the ME rotates through its
      // own. A caller can still be reading the last one: the VSH's UMD Video
      // player converts a picture in strips spread over its next few frames.
      vctx.nextFrameStore = (vctx.nextFrameStore + 1) % VIDEOCODEC_MAX_PICTURES
      pic.WhenReady(function (ready) {
        WriteTiledYCbCr(buffers, ready)
      })
      // 1 for a picture decoding can start from (the stream's IDR in pspautotests
      // video/mpeg/avcdetail), which mpeg.prx passes back from
      // sceMpegAvcDecodeDetail. The UMD Video player drops pictures after
      // starting or seeking until it sees one.
      Memory_Write_U32(
        pic.timing.keyFrame ? 1 : 0,
        yuvStructAddr + published * VIDEOCODEC_PICTURE_DESCRIPTOR_SIZE + 0x20
      )
      PublishPictureInfo(ctxAddr, yuvStructAddr, published, pic)
      published++
      return true
    }
    if (pictures.length && !Memory_IsValidRange(yuvStructAddr, 8 * 4)) {
      WARN_LOG("ME", "sceVideocodec: type 0 without a usable buffer list")
    } else {
      for (i = 0; i < pictures.length; i++) {
        if (!publish(pictures[i])) {
          break
        }
      }
    }
    if (published > 0) {
      PublishSequenceInfo(vctx, ctxAddr)
      Memory_Write_U32(pictures[0].width, outAddr + 8)
      Memory_Write_U32(pictures[0].height, outAddr + 12)
      Memory_Write_U32(1, outAddr + 28)
    }
    // The count of images - mpeg.prx won't convert without it.
    Memory_Write_U32(published, outAddr + 32)
    Memory_Write_U32(published ? 0 : 1, outAddr + 36)
    vctx.frameCount += published
    return published
  }

  // The decode takes real time on the ME: about 3.4ms for a 480x272 frame on a
  // PSP, measured as sceMpegAvcDecode (5.8ms) less sceMpegAvcCsc alone (2.4ms),
  // in pspautotests video/mpeg/playertiming. Movie players that present every
  // decoded frame after a single vblank wait rely on decode, colour conversion
  // and blit adding up to more than a vblank. It takes as long when the decoder
  // holds the picture back. Until a picture has told us the size, assume full
  // screen.
  function VideocodecDecodeResult(vctx, auBytes) {
    var delayUs = 0
    var w
    var h
    if (auBytes > 0) {
      w = vctx.frameBufferWidth || vctx.decoder.width
      h = vctx.frameBufferHeight || vctx.decoder.height
      if (w <= 0 || h <= 0) {
        w = 480
        h = 272
      }
      delayUs = MEScheduleJob(
        PowerScaleFromDefaultClock(Math.floor((3400 * w * h) / (480 * 272)))
      )
    }
    if (delayUs > 0) {
      return hleDelayResult(0, "videocodec decode", delayUs)
    }
    return 0
  }

  function sceVideocodecDecode(ctxAddr, type) {
    var vctx
    var auAddr
    var auSize
    var outAddr
    var au = null
    var auBytes = 0
    var width = 0
    var height = 0
    var gotFrame = false
    if (!Memory_IsValidRange(ctxAddr, 96) || (type !== 0 && type !== 1)) {
      ERROR_LOG("ME", "sceVideocodecDecode: bad context or type %d", type)
      return -1
    }
    // Only Open and Init create contexts. Keying off whatever address Decode is
    // handed would let a game that never opens one accumulate decoders that
    // nothing ever deletes.
    vctx = g_videocodecCtxs[ctxAddr]
    if (!vctx) {
      ERROR_LOG("ME", "decode on a context that was never opened")
      return -1
    }
    if (!vctx.decoder) {
      vctx.decoder = new AvcDecoder()
    }
    auAddr = Memory_Read_U32(ctxAddr + VIDEOCODEC_CTX_AU_DATA)
    auSize = Memory_Read_U32(ctxAddr + VIDEOCODEC_CTX_AU_SIZE)
    outAddr = Memory_Read_U32(ctxAddr + VIDEOCODEC_CTX_OUT_INFO)
    Memory_Write_U32(0, ctxAddr + VIDEOCODEC_CTX_STATUS)
    if (!Memory_IsValidRange(outAddr, 108)) {
      ERROR_LOG("ME", "sceVideocodecDecode: bad output descriptor")
      return -1
    }

    // The access unit mpeg.prx points at is normally in Media Engine memory,
    // which the DMA in sceMpegBasePESpacketCopy has already filled in, so read it
    // straight from there - auSize is the length it says it wrote. A caller
    // pointing at main memory instead is served from there.
    if (auSize > 0) {
      au = MpegBaseFramePointer(auAddr, auSize)
      auBytes = au ? auSize : 0
      if (!au) {
        WARN_LOG(
          "ME",
          "sceVideocodecDecode: %d bytes at %08x is neither game nor ME memory",
          auSize,
          auAddr
        )
      }
    }

    if (type === 0) {
      // Pictures come out when the PSP's decoder would hand them back - see
      // AvcDecoder. Only the type 1 path fills the rest of the descriptor in: for
      // type 0 the YCbCr descriptor sits just 0x40 bytes after this one -
      // mpeg.prx allocates them adjacently - so writing the type 1 fields here
      // scribbles over the buffer addresses the colour conversion is about to
      // read.
      if (auSize <= 0) {
        // An empty access unit is an error, and the stream carries on normally
        // after it (pspautotests video/mpeg/decoderepeat). sceMpegAvcDecode
        // passes one when called again on a unit it already decoded, which some
        // movie players do until a picture comes back. The error is what ends
        // their loop.
        return SCE_MPEG_ERROR_AVC_DECODE_FATAL
      }
      if (au) {
        if (vctx.decoder.DecodePictures(au) < 0) {
          // The PSP refuses streams with more than three reference frames, and
          // mpeg.prx passes this on from sceMpegAvcDecode (pspautotests
          // video/mp4/avchold).
          return SCE_MPEG_ERROR_AVC_DECODE_FATAL
        }
        PublishPictures(vctx, ctxAddr, outAddr)
      } else {
        Memory_Write_U32(0, outAddr + 32)
        Memory_Write_U32(1, outAddr + 36)
      }
      return VideocodecDecodeResult(vctx, auBytes)
    }

    if (au) {
      gotFrame = vctx.decoder.Decode(au)
    }
    if (gotFrame) {
      width = vctx.decoder.frame.width
      height = vctx.decoder.frame.height
    }
    Memory_Write_U32(auAddr, outAddr + VIDEOCODEC_OUT_DATA)
    Memory_Write_U32(auSize, outAddr + VIDEOCODEC_OUT_SIZE)
    Memory_Write_U32(0x40, outAddr + VIDEOCODEC_OUT_UNK12)
    Memory_Write_U32(auSize, outAddr + VIDEOCODEC_OUT_CONSUMED)
    Memory_Write_U32(width, outAddr + VIDEOCODEC_OUT_WIDTH)
    Memory_Write_U32(height, outAddr + VIDEOCODEC_OUT_HEIGHT)
    Memory_Write_U32(gotFrame ? 2 : 1, outAddr + VIDEOCODEC_OUT_FRAME_READY)
    Memory_Write_U32(1, outAddr + VIDEOCODEC_OUT_UNK64)
    Memory_Write_U32(-1, outAddr + VIDEOCODEC_OUT_UNK72)
    Memory_Write_U32(
      vctx.frameCount * 0x64,
      outAddr + VIDEOCODEC_OUT_TIMESTAMP
    )
    Memory_Write_U32(2997, outAddr + VIDEOCODEC_OUT_FPS)
    if (gotFrame) {
      vctx.frameCount++
      // Type 1 hands back plain planar YUV, whose addresses the C++ does not give
      // either.
      Memory_Write_U32(width, outAddr + VIDEOCODEC_OUT_WIDTH_Y)
      Memory_Write_U32(width >> 1, outAddr + VIDEOCODEC_OUT_WIDTH_CR)
      Memory_Write_U32(width >> 1, outAddr + VIDEOCODEC_OUT_WIDTH_CB)
    }
    return VideocodecDecodeResult(vctx, auBytes)
  }

  // Returning immediately from Stop or Delete is not correct, because a game can
  // be relying on a thread of its own getting to run once more before it tears
  // things down (Jak and Daxter).

  // Stopping hands back the pictures the decoder was holding, once: on a PSP the
  // first sceMpegAvcDecodeStop after a stream reports them, all at once, and the
  // next ones none (pspautotests video/mpeg/decodeend, video/mp4/avchold).
  function sceVideocodecStop(ctxAddr, type) {
    var vctx = g_videocodecCtxs[ctxAddr]
    var outAddr
    if (vctx && vctx.decoder) {
      outAddr = Memory_IsValidRange(ctxAddr, 96)
        ? Memory_Read_U32(ctxAddr + VIDEOCODEC_CTX_OUT_INFO)
        : 0
      if (type === 0 && Memory_IsValidRange(outAddr, 108)) {
        vctx.decoder.StopPictures()
        PublishPictures(vctx, ctxAddr, outAddr)
      }
      vctx.decoder.Flush()
    }
    return videocodec_MECall(0, "videocodec stop", videocodec_stopUs)
  }

  function sceVideocodecDelete(ctxAddr) {
    if (g_videocodecCtxs[ctxAddr]) {
      videocodec_FreeContext(g_videocodecCtxs[ctxAddr])
      delete g_videocodecCtxs[ctxAddr]
    }
    return videocodec_CallerWait(0, "videocodec delete", videocodec_deleteUs)
  }

  function sceVideocodecGetVersion(ctxAddr) {
    if (!Memory_IsValidRange(ctxAddr, 96)) {
      return -1
    }
    // The value a real PSP returns, read with JpcspTrace.
    Memory_Write_U32(0x78, ctxAddr + VIDEOCODEC_CTX_VERSION)
    return videocodec_MECall(0, "videocodec getversion", videocodec_getVersionUs)
  }

  // Writes the SEI record of the last access unit decoded to the buffer at
  // CTX_SEI. mpeg_vsh.prx's sceMpeg_6F314410 asks for it, and the UMD Video
  // player times pictures from its +0x1C.
  function sceVideocodecGetSEI(ctxAddr) {
    var vctx = g_videocodecCtxs[ctxAddr]
    var sei
    if (!Memory_IsValidRange(ctxAddr, 96)) {
      return -1
    }
    sei = Memory_Read_U32(ctxAddr + VIDEOCODEC_CTX_SEI)
    if (!Memory_IsValidRange(sei, VIDEOCODEC_SEI_RECORD_SIZE)) {
      ERROR_LOG("ME", "sceVideocodecGetSEI: bad SEI buffer %08x", sei)
      return -1
    }
    WriteSeiRecord(
      sei,
      vctx && vctx.decoder ? vctx.decoder.lastTiming : new AvcTiming()
    )
    return 0
  }

  function sceVideocodecScanHeader() {
    WARN_LOG("ME", "UNIMPL sceVideocodecScanHeader")
    return 0
  }

  function sceVideocodecGetFrameCrop() {
    WARN_LOG("ME", "UNIMPL sceVideocodecGetFrameCrop")
    return 0
  }

  function sceVideocodecSetMemory() {
    return 0
  }

  // 0x893B32B1. mpeg.prx runs this from sceMpegCreate, only in mode 1 (the path
  // where the game reads raw YCbCr out rather than letting sceMpegbase convert to
  // RGB). On hardware it writes back the 0x28-byte output descriptor at ctx+0x10
  // and issues ME video op 0x6D68B223 to configure the codec. Nothing PPSSPP runs
  // reaches it, so it stays a stub.
  function sceVideocodecSetMode() {
    WARN_LOG("ME", "UNIMPL sceVideocodecSetMode")
    return 0
  }

  // 0xD95C24D5. Hands a decoded frame back to the caller as three planes, which
  // is what sceMpegAvcCopyYCbCr is built on - the videocodec-level counterpart of
  // sceMpegBaseYCrCbCopy. Games that want the raw YCbCr rather than letting
  // sceMpegbase convert to RGB use this and nothing else (Monster Hunter Portable
  // 3rd calls it once per decoded frame and never calls a Csc).
  //
  // mpeg.prx builds the descriptor on its own stack (AvcCopyDeeper in mpeg.prx
  // 2.60) and avcodec.prx reads it back at 0x800015c4:
  //
  //   0x00  width in pixels        0x04  height in pixels
  //   0x0c  the eight frame buffers, but ordered 0,2,4,6 then 1,3,5,7
  //   0x2c  destination Y, then Cb at +width*height and Cr a further
  //         width*height/4 on, so the caller gets ordinary planar YUV420.
  function sceVideocodecCopyYCbCr(ctxAddr) {
    var fromDescriptor = [0, 2, 4, 6, 1, 3, 5, 7]
    var buffers = []
    var width
    var height
    var planes
    var starts
    var luma
    var i
    var dst
    var size
    if (!Memory_IsValidRange(ctxAddr, 0x38)) {
      return -1
    }
    width = Memory_Read_U32(ctxAddr)
    height = Memory_Read_U32(ctxAddr + 4)
    if (width <= 0 || height <= 0 || width > 1024 || height > 1024) {
      ERROR_LOG("ME", "unreasonable frame size %dx%d", width, height)
      return -1
    }
    // Back into the order the rest of our code uses: four luma, then four chroma.
    for (i = 0; i < 8; i++) {
      buffers[fromDescriptor[i]] = Memory_Read_U32(ctxAddr + 0x0c + i * 4)
    }
    planes = ReadTiledYCbCr(buffers, width, height, false)
    if (!planes) {
      ERROR_LOG("ME", "sceVideocodecCopyYCbCr: YCbCr buffers not readable")
      return -1
    }
    luma = width * height
    starts = [0, planes.cbOffset, planes.crOffset]
    for (i = 0; i < 3; i++) {
      dst = Memory_Read_U32(ctxAddr + 0x2c + i * 4)
      size = i === 0 ? luma : (width >> 1) * (height >> 1)
      if (!Memory_IsValidRange(dst, size)) {
        ERROR_LOG("ME", "plane %d (%08x) not writable", i, dst)
        return -1
      }
      Memory_MemcpyFrom(dst, planes.data.subarray(starts[i], starts[i] + size))
    }
    return 0
  }

  function Register_sceVideocodec() {
    RegisterHLEModule("sceVideocodec", [
      [0xc01ec829, sceVideocodecOpen, "sceVideocodecOpen", "i", "xi"],
      [0x2d31f5b1, sceVideocodecGetEDRAM, "sceVideocodecGetEDRAM", "i", "xi"],
      [0x17099f0a, sceVideocodecInit, "sceVideocodecInit", "i", "xi"],
      [0xdba273fa, sceVideocodecDecode, "sceVideocodecDecode", "i", "xi"],
      [
        0x4f160bf4,
        sceVideocodecReleaseEDRAM,
        "sceVideocodecReleaseEDRAM",
        "i",
        "x",
      ],
      [0x745a7b7a, sceVideocodecSetMemory, "sceVideocodecSetMemory", "i", "xi"],
      [
        0x2f385e7f,
        sceVideocodecScanHeader,
        "sceVideocodecScanHeader",
        "i",
        "xi",
      ],
      [0x307e6e1c, sceVideocodecDelete, "sceVideocodecDelete", "i", "xi"],
      [0xa2f0564e, sceVideocodecStop, "sceVideocodecStop", "i", "xi"],
      [
        0x17cf7d2c,
        sceVideocodecGetFrameCrop,
        "sceVideocodecGetFrameCrop",
        "i",
        "xi",
      ],
      [
        0x26927d19,
        sceVideocodecGetVersion,
        "sceVideocodecGetVersion",
        "i",
        "xi",
      ],
      [0x627b7d42, sceVideocodecGetSEI, "sceVideocodecGetSEI", "i", "xi"],
      [0x893b32b1, sceVideocodecSetMode, "sceVideocodecSetMode", "i", "xi"],
      [0xd95c24d5, sceVideocodecCopyYCbCr, "sceVideocodecCopyYCbCr", "i", "xi"],
    ])
  }

  // --- Core/HLE/sceMpegbase.cpp ---
  //
  // The Media Engine's colour space conversion, and the DMA that feeds it.
  // mpeg.prx drives these directly.

  // Set by sceMpegBaseCscInit / sceMpegBaseCscSetPixelMode, and used when the
  // caller passes 0.
  var g_mpegBaseBufferWidth = 512
  var g_mpegBasePixelMode = 3 // GE_CMODE_32BIT_ABGR8888

  // Scratch for the planes the de-tiling produces. Reused between calls: a movie
  // converts one of these every frame.
  var g_untileScratch = null

  function __MpegBaseInit() {
    // None of this survives a boot on hardware.
    g_untileScratch = null
    csc_scratch = null
    csc_row = null
    g_mpegBaseBufferWidth = 512
    g_mpegBasePixelMode = GE_CMODE_32BIT_ABGR8888
  }

  function __MpegBaseShutdown() {
    // The scratch is a few hundred kilobytes, and a game that played one video
    // early on has no use for it afterwards.
    g_untileScratch = null
    csc_scratch = null
  }

  function mpegbase_Scratch(size) {
    if (!g_untileScratch || g_untileScratch.length < size) {
      g_untileScratch = new Uint8Array(size)
    }
    return g_untileScratch
  }

  // Fields of SceMpegLLI, one block of the list of sceMpegBasePESpacketCopy.
  var MPEG_LLI_pSrc = 0
  var MPEG_LLI_pDst = 4
  var MPEG_LLI_Next = 8
  var MPEG_LLI_iSize = 12
  var MPEG_LLI_SIZE = 16

  // p pointing to a SceMpegLLI structure consists of video frame blocks.
  function sceMpegBasePESpacketCopy(p) {
    var nBlocks = 0
    var lli = p
    var i
    var src
    var dst
    var size
    var me
    while (Memory_IsValidRange(lli, MPEG_LLI_SIZE)) {
      nBlocks++
      if (Memory_Read_U32(lli + MPEG_LLI_Next) === 0) {
        // Last block
        break
      }
      lli += MPEG_LLI_SIZE
    }
    MpegSetPmpVideoSource(p, nBlocks)

    // The DMA copy. Each block specifies where in ME memory it lands. In some
    // games that use very small reads, multiple of these blocks will form one
    // video frame packet - so we can't just keep track of block addresses, we
    // have to copy them to a simulated ME memory.
    lli = p
    for (i = 0; i < nBlocks; i++) {
      src = Memory_Read_U32(lli + MPEG_LLI_pSrc)
      dst = Memory_Read_U32(lli + MPEG_LLI_pDst)
      size = Memory_Read_U32(lli + MPEG_LLI_iSize)
      // The list is game-supplied, so check the span validity before taking a
      // pointer to it.
      if (size > 0 && Memory_IsValidRange(src, size)) {
        me = MEGetPointerRange(dst, size)
        if (me) {
          me.set(Memory_GetBytes(src, size))
        } else if (Memory_IsValidRange(dst, size)) {
          Memory_Memcpy(dst, src, size)
        } else {
          // Padding? Not sure what this is about. Doesn't seem to have any ill
          // effects though. Seen in the Kosmodrones homebrew.
          WARN_LOG(
            "Mpeg",
            "sceMpegBasePESpacketCopy: %d bytes to %08x went nowhere",
            size,
            dst
          )
        }
      }
      lli += MPEG_LLI_SIZE
    }
    return 0
  }

  // mpeg.prx hands the ME's decoded output to these to be converted to RGB. The
  // descriptor it passes is 48 bytes (SceMp4AvcCscStruct):
  //
  //   0x00  height and 0x04 width, in macroblocks
  //   0x08  1: the field in buffers 0/1 and 4/5 only (see MpegBaseCscRange)
  //   0x10  the eight buffers: four luma, then four chroma
  //
  // The buffers live either in Media Engine memory (a freshly decoded frame) or
  // in the game's memory (once sceMpegBaseYCrCbCopy has moved one out).
  var MPEG_CSC_height = 0
  var MPEG_CSC_width = 4
  var MPEG_CSC_unk08 = 8
  var MPEG_CSC_buffer = 16
  var MPEG_CSC_SIZE = 48

  // Addresses in these descriptors are in Media Engine space. The exception is a
  // frame that sceMpegBaseYCrCbCopy has moved into game's memory, which is why
  // there is a second look. Returns a Uint8Array, or null.
  function MpegBaseFramePointer(addr, size) {
    var me = MEGetPointerRange(addr, size)
    if (me) {
      return me
    }
    return Memory_IsValidRange(addr, size) ? Memory_GetBytes(addr, size) : null
  }

  // The ME doesn't write plain planar YCbCr. The layout below was established by
  // analysing sceMpegBaseYCrCbCopy output on a real PSP (documented in JPCSP's
  // sceVideocodec), and it uses all eight buffers in the descriptor:
  //
  //   The image is divided into vertical bands 32 pixels wide, each split into
  //   two 16-pixel halves. Luma is one byte per pixel, and which buffer a row
  //   lands in depends on whether it is even or odd:
  //     buffer0: left half,  even rows        buffer1: right half, even rows
  //     buffer2: left half,  odd rows         buffer3: right half, odd rows
  //   Within a buffer, rows are stored 16 bytes at a time, band by band, top to
  //   bottom.
  //
  //   Chroma is one (Cb,Cr) byte pair per 2x2 pixel square, so in chroma
  //   coordinates the bands are 16 wide with 8-pixel halves, and the same
  //   even/odd split applies:
  //     buffer4: left half,  even chroma rows  buffer5: right half, even rows
  //     buffer6: left half,  odd chroma rows   buffer7: right half, odd rows
  //
  // src is the eight buffers (null: left alone), planes where they go.
  function UntileYCbCr(planes, src, width, height) {
    var data = planes.data
    var width2 = width >> 1
    var height2 = height >> 1
    var b
    var from
    var bandX
    var row
    var run
    var j
    var k
    var to
    var toCr
    for (b = 0; b < 4; b++) {
      from = src[b]
      j = 0
      for (bandX = b & 1 ? 16 : 0; from && bandX < width; bandX += 32) {
        run = Math.min(16, width - bandX)
        for (row = b >> 1; row < height; row += 2, j += 16) {
          to = row * width + bandX
          for (k = 0; k < run; k++) {
            data[to + k] = from[j + k]
          }
        }
      }
    }
    for (b = 0; b < 4; b++) {
      from = src[b + 4]
      j = 0
      for (bandX = b & 1 ? 8 : 0; from && bandX < width2; bandX += 16) {
        run = Math.min(8, width2 - bandX)
        for (row = b >> 1; row < height2; row += 2, j += 16) {
          to = row * width2 + bandX
          toCr = planes.crOffset + to
          to += planes.cbOffset
          for (k = 0; k < run; k++) {
            data[to + k] = from[j + k * 2]
            data[toCr + k] = from[j + k * 2 + 1]
          }
        }
      }
    }
  }

  // Un-tiles a decoded frame from the eight buffers the Media Engine lays it out
  // in into three planes. They are in scratch that is reused by the next call, so
  // read them before calling again. With evenRowsOnly, the odd rows (buffers 2,
  // 3, 6 and 7) are neither read nor written. Returns null if it can not.
  function ReadTiledYCbCr(buffers, width, height, evenRowsOnly) {
    var sizes = []
    var src = []
    var planes
    var i
    VideocodecFrameBufferLayout(width, height, sizes, null)
    for (i = 0; i < 8; i++) {
      src.push(null)
      // Buffers 2/3 and 6/7 are the odd rows.
      if (sizes[i] > 0 && !(evenRowsOnly && i & 2)) {
        src[i] = MpegBaseFramePointer(buffers[i], sizes[i])
        if (!src[i]) {
          return null
        }
      }
    }
    planes = csc_Planes(
      mpegbase_Scratch(width * height + (width >> 1) * (height >> 1) * 2),
      width,
      height
    )
    UntileYCbCr(planes, src, width, height)
    return planes
  }

  // The layout sceMpegBaseCscVme takes: the two fields as plain planes, luma in
  // buffers 0 and 1 and each field's Cb and Cr in 2 and 3, and 4 and 5
  // (pspautotests video/mpeg/cscvme). Woven back into a frame here, with each
  // field's chroma on its own rows, as MpegBaseCscFields expects.
  function ReadVmeFields(buffers, width, height) {
    var width2 = width >> 1
    var fieldHeight = height >> 1
    var fieldChromaHeight = fieldHeight >> 1
    var src = []
    var planes
    var data
    var parity
    var y
    var i
    for (i = 0; i < 6; i++) {
      src.push(
        MpegBaseFramePointer(
          buffers[i],
          i < 2 ? width * fieldHeight : width2 * fieldChromaHeight
        )
      )
      if (!src[i]) {
        return null
      }
    }
    planes = csc_Planes(
      mpegbase_Scratch(width * height + width2 * (height >> 1) * 2),
      width,
      height
    )
    data = planes.data
    for (parity = 0; parity < 2; parity++) {
      for (y = 0; y < fieldHeight; y++) {
        data.set(
          src[parity].subarray(y * width, (y + 1) * width),
          (y * 2 + parity) * width
        )
      }
      for (y = 0; y < fieldChromaHeight; y++) {
        data.set(
          src[2 + parity * 2].subarray(y * width2, (y + 1) * width2),
          planes.cbOffset + (y * 2 + parity) * width2
        )
        data.set(
          src[3 + parity * 2].subarray(y * width2, (y + 1) * width2),
          planes.crOffset + (y * 2 + parity) * width2
        )
      }
    }
    return planes
  }

  function mpegbase_CscResult(rangeWidth, rows) {
    // This runs on the DMACPLUS and takes real time. A psmfplayer game blits the
    // current video frame every render frame while it waits for the next, so an
    // instant return is a tight loop that never yields and starves the audio
    // thread that paces playback, and the A/V pipeline deadlocks a few frames in
    // (SOCOM: Tactical Strike hangs exactly here). On a PSP, sceMpegAvcCsc of a
    // 480x272 frame to 8888 takes 2.4ms (pspautotests video/mpeg/playertiming).
    return hleDelayResult(
      0,
      "mpegbase csc",
      Math.max(
        1,
        PowerScaleFromDefaultClock(
          Math.floor((2400 * rangeWidth * rows) / (480 * 272))
        )
      )
    )
  }

  // The field-splitting cases of MpegBaseCscRange (see there). Each field is
  // converted as a picture of its own, with its own chroma: in interlaced 4:2:0
  // the top field's chroma is rows 0, 2, 4... and the bottom field's 1, 3, 5...,
  // which is how the ME lays them out (buffers 4/5 and 6/7), and why a caller
  // that copied only the top field's buffers can convert it.
  function MpegBaseCscFields(
    bufferRGB,
    bufferRGB2,
    topFieldOnly,
    bufferWidth,
    bpp,
    planes,
    height,
    rangeX,
    rangeY,
    rangeWidth,
    rangeHeight
  ) {
    var rowBytes = bufferWidth * bpp
    var fieldHeight = height >> 1
    var rowsWritten = 0
    var parity
    var first
    var end
    var rows
    var addr
    var destStride
    var span
    var extent
    var second
    var adjacent
    // The odd field first, so that the even one is what's left if both go to the
    // same buffer.
    for (parity = topFieldOnly ? 0 : 1; parity >= 0; parity--) {
      // The field's rows within the range (frame row y is row y >> 1 of its
      // field).
      first = (rangeY + ((parity - rangeY) & 1)) >> 1
      end = (rangeY + rangeHeight - parity + 1) >> 1
      rows = Math.min(end, fieldHeight) - first
      if (rows <= 0) {
        continue
      }
      if (bufferRGB2 !== 0) {
        // Packed: the field's rows one after another in their own buffer.
        addr = parity ? bufferRGB2 : bufferRGB
        destStride = bufferWidth
      } else {
        // In place, at the frame rows it came from.
        addr = bufferRGB + (first * 2 + parity - rangeY) * rowBytes
        destStride = bufferWidth * 2
      }
      span = (rows - 1) * destStride * bpp + rangeWidth * bpp
      if (!Memory_IsValidRange(addr, span)) {
        ERROR_LOG("Mpeg", "mpegbase csc: output at %08x not writable", addr)
        return -1
      }
      // A field is every other row of the frame, so it's the frame read at twice
      // the stride: that doubles the chroma stride too, which picks every other
      // chroma row, the field's own.
      MpegCscRange(
        addr,
        destStride,
        g_mpegBasePixelMode,
        {
          data: planes.data,
          yOffset: planes.yOffset + parity * planes.yStride,
          yStride: planes.yStride * 2,
          cbOffset: planes.cbOffset + parity * planes.cStride,
          crOffset: planes.crOffset + parity * planes.cStride,
          cStride: planes.cStride * 2,
          cStep: 1,
        },
        rangeX,
        first,
        rangeWidth,
        rows,
        null
      )
      rowsWritten += rows
    }

    extent =
      (bufferRGB2 !== 0 ? (rangeHeight + 1) >> 1 : rangeHeight) * rowBytes
    second = bufferRGB2 !== 0 && bufferRGB2 !== bufferRGB && !topFieldOnly
    // Fields packed back to back (as the VSH's Motion JPEG player has them) are
    // one picture to the GPU. Telling it about them separately makes the first a
    // framebuffer of its own, and a texture over the whole picture stops at it.
    adjacent = second && bufferRGB2 === bufferRGB + extent
    gpu_PerformWriteFormattedFromMemory(
      bufferRGB,
      adjacent ? extent * 2 : extent,
      bufferWidth,
      g_mpegBasePixelMode,
      rangeWidth
    )
    if (second && !adjacent) {
      gpu_PerformWriteFormattedFromMemory(
        bufferRGB2,
        extent,
        bufferWidth,
        g_mpegBasePixelMode,
        rangeWidth
      )
    }
    return mpegbase_CscResult(rangeWidth, rowsWritten)
  }

  // The buffers and the size of a descriptor, or null.
  function mpegbase_ReadCsc(cscAddr, count) {
    var csc = {
      width: Memory_Read_U32(cscAddr + MPEG_CSC_width) << 4,
      height: Memory_Read_U32(cscAddr + MPEG_CSC_height) << 4,
      buffers: [],
    }
    var i
    for (i = 0; i < count; i++) {
      csc.buffers.push(Memory_Read_U32(cscAddr + MPEG_CSC_buffer + i * 4))
    }
    if (
      csc.width <= 0 ||
      csc.height <= 0 ||
      csc.width > 1024 ||
      csc.height > 1024
    ) {
      ERROR_LOG(
        "Mpeg",
        "mpegbase csc: unreasonable frame size %dx%d",
        csc.width,
        csc.height
      )
      return null
    }
    return csc
  }

  // The shared body of sceMpegBaseCscAvc and sceMpegBaseCscAvcRange - the former
  // is just the latter over the whole frame.
  // Where the converted rows go (pspautotests video/mpeg/cscavc). With no second
  // buffer, every row lands where it is in the frame, and +0x08 in the descriptor
  // leaves out the odd ones. With one, the fields are split: the even rows packed
  // together into bufferRGB and the odd ones into the second, and +0x08 leaves
  // the odd field out. When both fields go to the same buffer, the even one is
  // what's left.
  //
  // The VSH's UMD Video player converts one field of a 720x480 picture per vsync,
  // alternating, into 240 rows: the same buffer twice with +0x08 set, in vertical
  // strips. It gets the bottom field by passing the descriptor with the field
  // buffers swapped (2/3 and 6/7 in the places of 0/1 and 4/5), so the "even"
  // field converted here is whichever one it put first.
  function MpegBaseCscRange(
    bufferRGB,
    bufferRGB2,
    cscAddr,
    bufferWidth,
    rangeX,
    rangeY,
    rangeWidth,
    rangeHeight
  ) {
    var csc
    var topFieldOnly
    var planes
    var bpp
    var swizzle
    var rowBytes
    var destRows
    var destSize
    var scratch = null
    if (!Memory_IsValidRange(cscAddr, MPEG_CSC_SIZE)) {
      ERROR_LOG("Mpeg", "mpegbase csc: bad csc struct pointer")
      return -1
    }
    if (bufferWidth === 0) {
      bufferWidth = g_mpegBaseBufferWidth
    }
    // The stride goes into the output size and row addresses, so keep that math
    // in range.
    if (bufferWidth < 0 || bufferWidth > 4096) {
      ERROR_LOG("Mpeg", "mpegbase csc: bad buffer width %d", bufferWidth)
      return -1
    }
    csc = mpegbase_ReadCsc(cscAddr, 8)
    if (!csc) {
      return -1
    }
    if (rangeWidth <= 0 || rangeHeight <= 0) {
      return 0
    }
    rangeWidth = Math.min(rangeWidth, csc.width - rangeX)
    rangeHeight = Math.min(rangeHeight, csc.height - rangeY)
    // The output buffer is sized from the stride below, so a row can't be wider
    // than one.
    rangeWidth = Math.min(rangeWidth, bufferWidth)
    if (rangeX < 0 || rangeY < 0 || rangeWidth <= 0 || rangeHeight <= 0) {
      ERROR_LOG("Mpeg", "mpegbase csc: range outside the frame")
      return -1
    }

    topFieldOnly = Memory_Read_U32(cscAddr + MPEG_CSC_unk08) !== 0
    // Only the even rows are converted with +0x08 set, and the UMD Video player
    // doesn't keep the other field's buffers up to date in the copy it converts
    // from anyway.
    planes = ReadTiledYCbCr(csc.buffers, csc.width, csc.height, topFieldOnly)
    if (!planes) {
      ERROR_LOG("Mpeg", "mpegbase csc: YCbCr buffers not readable")
      return -1
    }

    bpp = g_mpegBasePixelMode === GE_CMODE_32BIT_ABGR8888 ? 4 : 2
    if (bufferRGB2 !== 0 || topFieldOnly) {
      return MpegBaseCscFields(
        bufferRGB,
        bufferRGB2,
        topFieldOnly,
        bufferWidth,
        bpp,
        planes,
        csc.height,
        rangeX,
        rangeY,
        rangeWidth,
        rangeHeight
      )
    }
    // On a PSP the conversion writes VRAM's 0x04200000 and 0x04600000 mirrors
    // through the depth layouts, as the CPU does, so the picture reads back
    // intact through the same mirror (pspautotests video/mpeg/cscmirror). The
    // hardware renderers' texture cache reads a texture in those mirrors as
    // swizzled instead, so for them it's written swizzled, as our sceMpeg HLE
    // does in MediaEngine.writeVideoImage. Swizzling works in tiles 8 rows tall,
    // so the last one is padded.
    swizzle = mediaengine_IsSwizzled(bufferRGB)
    rowBytes = bufferWidth * bpp
    destRows = swizzle ? (rangeHeight + 7) & ~7 : rangeHeight
    destSize = destRows * rowBytes
    if (!Memory_IsValidRange(bufferRGB, destSize)) {
      ERROR_LOG("Mpeg", "mpegbase csc: output buffer not writable")
      return -1
    }
    if (swizzle) {
      // Zeroed, since the padding past the range and the rest of the last tile
      // get copied too.
      scratch = csc_GetScratch(destSize)
    }
    MpegCscRange(
      bufferRGB,
      bufferWidth,
      g_mpegBasePixelMode,
      planes,
      rangeX,
      rangeY,
      rangeWidth,
      rangeHeight,
      scratch
    )
    if (swizzle) {
      DoSwizzleTex16(
        scratch.words,
        bufferRGB,
        rowBytes >> 4,
        destRows >> 3,
        rowBytes
      )
    }
    // The CPU just wrote a video frame into what is usually a display buffer. The
    // hardware backends don't see that on their own, so without telling them the
    // screen keeps showing the last frame the GE drew (the same notification our
    // sceMpegAvcCsc HLE does). The pixel mode numbering matches GEBufferFormat,
    // as it does there, and a frame written to a mirror is not a rectangle of
    // rows.
    gpu_PerformWriteFormattedFromMemory(
      bufferRGB,
      destSize,
      bufferWidth,
      g_mpegBasePixelMode,
      swizzle ? 0 : rangeWidth
    )
    return mpegbase_CscResult(rangeWidth, rangeHeight)
  }

  function sceMpegBaseCscInit(bufferWidth) {
    g_mpegBaseBufferWidth = bufferWidth ? bufferWidth : 512
    return 0
  }

  // sceMpegBaseCscInit with the colour conversion matrix passed in: in
  // mpegbase_260.prx, CscInit is this function called with its built-in 22-byte
  // table (mpegbase+0x1804). The VSH's video player passes its own. We convert
  // with the standard matrix whatever this says.
  function sceMpegBaseCscInitMatrix(bufferWidth, matrixAddr) {
    g_mpegBaseBufferWidth = bufferWidth ? bufferWidth : 512
    if (!Memory_IsValidRange(matrixAddr, 22)) {
      ERROR_LOG("Mpeg", "sceMpegBaseCscInitMatrix: bad matrix pointer")
      return -1
    }
    return 0
  }

  // Sets the output pixel format for the conversions below. The official name
  // isn't known - this one says what it does. Inside mpegbase.prx it stores the
  // value and hands it to the DMACPLUS colour conversion hardware, and mpeg.prx
  // gets it by indexing a table of {1, 2, 3, 0} with the pixel mode the game
  // passed to sceMpegAvcDecodeMode. So the numbering is its own, not the GE's.
  function sceMpegBaseCscSetPixelMode(pixelMode) {
    if (pixelMode < 0 || pixelMode > 3) {
      ERROR_LOG("Mpeg", "sceMpegBaseCscSetPixelMode: bad pixel mode %d", pixelMode)
      return -1
    }
    g_mpegBasePixelMode = [
      GE_CMODE_32BIT_ABGR8888,
      GE_CMODE_16BIT_BGR5650,
      GE_CMODE_16BIT_ABGR5551,
      GE_CMODE_16BIT_ABGR4444,
    ][pixelMode]
    return 0
  }

  function sceMpegBaseCscAvc(bufferRGB, bufferRGB2, bufferWidth, cscAddr) {
    // The whole frame. MpegBaseCscRange clamps to the real frame size, so pass
    // more than any frame can be.
    return MpegBaseCscRange(
      bufferRGB,
      bufferRGB2,
      cscAddr,
      bufferWidth,
      0,
      0,
      1024,
      1024
    )
  }

  function sceMpegBaseCscAvcRange(
    bufferRGB,
    bufferRGB2,
    rangeAddr,
    bufferWidth,
    cscAddr
  ) {
    if (!Memory_IsValidRange(rangeAddr, 16)) {
      ERROR_LOG("Mpeg", "sceMpegBaseCscAvcRange: bad range pointer")
      return -1
    }
    // Also in macroblocks.
    return MpegBaseCscRange(
      bufferRGB,
      bufferRGB2,
      cscAddr,
      bufferWidth,
      Memory_Read_U32(rangeAddr) << 4,
      Memory_Read_U32(rangeAddr + 4) << 4,
      Memory_Read_U32(rangeAddr + 8) << 4,
      Memory_Read_U32(rangeAddr + 12) << 4
    )
  }

  // Takes the same arguments as sceMpegBaseCscAvc, with a descriptor for planar
  // fields (see ReadVmeFields) and the same dimensions in macroblocks. The
  // official name isn't known; JPCSP calls it this. The rows land as they do for
  // sceMpegBaseCscAvc with two buffers or none: the fields packed into one each,
  // or woven together in the first. The colours match our conversion exactly
  // (pspautotests video/mpeg/cscvme).
  function sceMpegBaseCscVme(bufferRGB, bufferRGB2, bufferWidth, cscAddr) {
    var csc
    var planes
    if (!Memory_IsValidRange(cscAddr, 0x28)) {
      ERROR_LOG("Mpeg", "sceMpegBaseCscVme: bad csc struct pointer")
      return -1
    }
    if (bufferWidth === 0) {
      bufferWidth = g_mpegBaseBufferWidth
    }
    if (bufferWidth < 0 || bufferWidth > 4096) {
      ERROR_LOG("Mpeg", "sceMpegBaseCscVme: bad buffer width %d", bufferWidth)
      return -1
    }
    csc = mpegbase_ReadCsc(cscAddr, 6)
    if (!csc) {
      return -1
    }
    planes = ReadVmeFields(csc.buffers, csc.width, csc.height)
    if (!planes) {
      ERROR_LOG("Mpeg", "sceMpegBaseCscVme: YCbCr buffers not readable")
      return -1
    }
    return MpegBaseCscFields(
      bufferRGB,
      bufferRGB2,
      false,
      bufferWidth,
      g_mpegBasePixelMode === GE_CMODE_32BIT_ABGR8888 ? 4 : 2,
      planes,
      csc.height,
      0,
      0,
      Math.min(csc.width, bufferWidth),
      csc.height
    )
  }

  // The body of the two copies: count buffers, whose bits in the flags are bits
  // and whose sizes are sizes.
  function mpegbase_Copy(dstAddr, srcAddr, flags, count, bits, sizes) {
    var i
    var from
    var to
    for (i = 0; i < count; i++) {
      if (!(flags & bits[i]) || sizes[i] <= 0) {
        continue
      }
      from = MpegBaseFramePointer(
        Memory_Read_U32(srcAddr + MPEG_CSC_buffer + i * 4),
        sizes[i]
      )
      if (!from) {
        ERROR_LOG("Mpeg", "mpegbase copy: source buffer %d not readable", i)
        return -1
      }
      to = Memory_Read_U32(dstAddr + MPEG_CSC_buffer + i * 4)
      if (!Memory_IsValidRange(to, sizes[i])) {
        ERROR_LOG(
          "Mpeg",
          "mpegbase copy: destination buffer %d (%08x) not writable",
          i,
          to
        )
        return -1
      }
      Memory_MemcpyFrom(to, from)
    }
    return 0
  }

  // Moves a decoded frame between two sets of buffers. Both arguments are
  // descriptors; what gets copied is the pixels they point at, not the
  // descriptors.
  //
  // mpegbase.prx builds a DMA list over the eight buffers (080010f8 in
  // mpegbase_260.prx): flag bit 0 selects buffers 0,1,4,5 and bit 1 selects
  // 2,3,6,7, with the per-buffer sizes sceVideocodec lays its frame out with.
  // mpeg.prx always passes 3 (all eight). The source is the ME's frame; the
  // destination is wherever the caller wants it (for psmfplayer, a slot in its
  // output pool).
  function sceMpegBaseYCrCbCopy(dstAddr, srcAddr, flags) {
    var sizes = []
    var width
    var height
    if (
      !Memory_IsValidRange(dstAddr, MPEG_CSC_SIZE) ||
      !Memory_IsValidRange(srcAddr, MPEG_CSC_SIZE)
    ) {
      ERROR_LOG("Mpeg", "sceMpegBaseYCrCbCopy: bad descriptor pointer")
      return -1
    }
    // The size comes from the source descriptor, in pixels, which is how
    // sceVideocodec states it. The destination's can hold anything (the VSH's
    // video player leaves it unset).
    width = Memory_Read_U32(srcAddr + MPEG_CSC_width)
    height = Memory_Read_U32(srcAddr + MPEG_CSC_height)
    if (width <= 0 || height <= 0 || width > 1024 || height > 1024) {
      ERROR_LOG(
        "Mpeg",
        "sceMpegBaseYCrCbCopy: unreasonable frame size %dx%d",
        width,
        height
      )
      return -1
    }
    VideocodecFrameBufferLayout(width, height, sizes, null)
    // mpegbase.prx's own limit.
    if (sizes[0] > 0xbff40) {
      return SCE_KERNEL_ERROR_INVALID_SIZE
    }
    return mpegbase_Copy(
      dstAddr,
      srcAddr,
      flags,
      8,
      [1, 1, 2, 2, 1, 1, 2, 2],
      sizes
    )
  }

  // sceMpegBaseYCrCbCopy for the six buffers sceMpegBaseCscVme takes (official
  // name unknown, JPCSP's). Bit 0 of the flags copies buffers 0, 2 and 3 (the
  // first field), bit 1 buffers 1, 4 and 5. The sizes are worked out as
  // mpegbase_260.prx does it (08001210), from the source descriptor's height and
  // width in pixels, and run a little past the planes they cover (pspautotests
  // video/mpeg/cscvme).
  function sceMpegBaseYCrCbCopyVme(dstAddr, srcAddr, flags) {
    var width
    var height
    var blocks
    var luma
    var chroma
    if (
      !Memory_IsValidRange(dstAddr, 0x28) ||
      !Memory_IsValidRange(srcAddr, 0x28)
    ) {
      ERROR_LOG("Mpeg", "sceMpegBaseYCrCbCopyVme: bad descriptor pointer")
      return -1
    }
    height = Memory_Read_U32(srcAddr + MPEG_CSC_height)
    width = Memory_Read_U32(srcAddr + MPEG_CSC_width)
    blocks = (width >>> 4) + ((width & 0x7f) === 0x50 ? 3 : 2)
    luma = imul(imul(blocks, height), 8) >>> 0
    chroma = imul(imul(blocks, height), 2) >>> 0
    if (luma > 0xbff40) {
      return SCE_KERNEL_ERROR_INVALID_SIZE
    }
    return mpegbase_Copy(
      dstAddr,
      srcAddr,
      flags,
      6,
      [1, 2, 1, 1, 2, 2],
      [luma, luma, chroma, chroma, chroma, chroma]
    )
  }

  function Register_sceMpegbase() {
    RegisterHLEModule("sceMpegbase", [
      [
        0xbea18f91,
        sceMpegBasePESpacketCopy,
        "sceMpegBasePESpacketCopy",
        "x",
        "x",
      ],
      [0x492b5e4b, sceMpegBaseCscInit, "sceMpegBaseCscInit", "i", "i"],
      [
        0x0530be4e,
        sceMpegBaseCscSetPixelMode,
        "sceMpegbase_0530BE4E",
        "i",
        "i",
      ],
      [0x91929a21, sceMpegBaseCscAvc, "sceMpegBaseCscAvc", "i", "xxix"],
      [
        0x304882e1,
        sceMpegBaseCscAvcRange,
        "sceMpegBaseCscAvcRange",
        "x",
        "xxxix",
      ],
      [0x7ac0321a, sceMpegBaseYCrCbCopy, "sceMpegBaseYCrCbCopy", "i", "xxi"],
      [
        0xac9e717e,
        sceMpegBaseCscInitMatrix,
        "sceMpegBaseCscInitMatrix",
        "i",
        "ix",
      ],
      [
        0xbe45c284,
        sceMpegBaseYCrCbCopyVme,
        "sceMpegBaseYCrCbCopyVme",
        "i",
        "xxi",
      ],
      [0xce8eb837, sceMpegBaseCscVme, "sceMpegBaseCscVme", "i", "xxix"],
    ])
  }
