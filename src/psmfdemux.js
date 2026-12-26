  // Core/HW/BufferQueue.h, Core/HW/MpegDemux.cpp, and the constants and header
  // fields of Core/HLE/sceMpeg.h and Core/HW/MediaEngine.h: the stream of the
  // game videos (PSMF: an MPEG program stream behind a header of 2 KB).
  var PSMF_MAGIC = 0x464d5350
  var PSMF_STREAM_VERSION_OFFSET = 0x4
  var PSMF_STREAM_OFFSET_OFFSET = 0x8
  var PSMF_STREAM_SIZE_OFFSET = 0xc
  var PSMF_FIRST_TIMESTAMP_OFFSET = 0x54
  var PSMF_LAST_TIMESTAMP_OFFSET = 0x5a
  var PSMF_VIDEO_STREAM_ID = 0xe0
  var PSMF_AUDIO_STREAM_ID = 0xbd

  // The header fields, from a Uint8Array and an offset in it.
  function psmf_ReadU32BE(b, o) {
    return (
      ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0
    )
  }

  function psmf_ReadU16BE(b, o) {
    return (b[o] << 8) | b[o + 1]
  }

  function psmf_ReadU32LE(b, o) {
    return (
      (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0
    )
  }

  function getMpegTimeStamp(b, o) {
    return ((b[o] << 4) | b[o + 1]) * 4294967296 + psmf_ReadU32BE(b, o + 2)
  }

  // The timestamp of a PES header, whose first byte is c and the other four are
  // at o: 33 bits with markers between them.
  function mpeg_pts(c, hi, lo) {
    return (c & 0x0e) * 536870912 + (((hi >> 1) << 15) | (lo >> 1))
  }

  // --- BufferQueue ---

  function BufferQueue(size) {
    this.bufQueue = new Uint8Array(size)
    this.bufQueueSize = size
    this.clear()
  }

  BufferQueue.prototype.clear = function () {
    this.start = 0
    this.end = 0
    this.filled = 0
    // Pairs of a position and its pts, by position.
    this.ptsMarks = []
  }

  BufferQueue.prototype.getQueueSize = function () {
    return this.filled
  }

  BufferQueue.prototype.getRemainSize = function () {
    return this.bufQueueSize - this.filled
  }

  // Adds the bytes from offset to offset + addsize of a Uint8Array.
  BufferQueue.prototype.push = function (buf, offset, addsize, pts) {
    var firstSize
    if (this.getRemainSize() < addsize || addsize < 0) {
      return false
    }
    if (pts) {
      this.savePts(pts)
    }
    if (this.end + addsize <= this.bufQueueSize) {
      this.bufQueue.set(buf.subarray(offset, offset + addsize), this.end)
      this.end += addsize
      if (this.end === this.bufQueueSize) {
        this.end = 0
      }
    } else {
      firstSize = this.bufQueueSize - this.end
      this.bufQueue.set(buf.subarray(offset, offset + firstSize), this.end)
      this.bufQueue.set(buf.subarray(offset + firstSize, offset + addsize), 0)
      this.end = addsize - firstSize
    }
    this.filled += addsize
    return true
  }

  // Copies to buf (if there is one) and takes out up to wantedsize bytes.
  // Returns how many. The pts of what was taken is left in poppedPts.
  BufferQueue.prototype.pop_front = function (buf, wantedsize) {
    var bytesgot
    var firstSize
    this.poppedPts = 0
    if (wantedsize <= 0) {
      return 0
    }
    bytesgot = Math.min(wantedsize, this.filled)
    this.poppedPts = this.findPts(bytesgot)
    if (buf) {
      this.get_front(buf, bytesgot)
    }
    firstSize = this.bufQueueSize - this.start
    if (bytesgot <= firstSize) {
      this.start += bytesgot
    } else {
      this.start = bytesgot - firstSize
    }
    if (this.start === this.bufQueueSize) {
      this.start = 0
    }
    this.filled -= bytesgot
    return bytesgot
  }

  BufferQueue.prototype.get_front = function (buf, wantedsize) {
    var bytesgot
    var firstSize
    if (wantedsize <= 0) {
      return 0
    }
    bytesgot = Math.min(wantedsize, this.filled)
    firstSize = this.bufQueueSize - this.start
    if (bytesgot <= firstSize) {
      buf.set(this.bufQueue.subarray(this.start, this.start + bytesgot), 0)
    } else {
      buf.set(this.bufQueue.subarray(this.start, this.bufQueueSize), 0)
      buf.set(this.bufQueue.subarray(0, bytesgot - firstSize), firstSize)
    }
    return bytesgot
  }

  BufferQueue.prototype.savePts = function (pts) {
    var marks = this.ptsMarks
    var i = 0
    while (i < marks.length && marks[i][0] < this.end) {
      i++
    }
    if (i < marks.length && marks[i][0] === this.end) {
      marks[i][1] = pts
    } else {
      marks.splice(i, 0, [this.end, pts])
    }
  }

  // The first pts marked from one position to another, and forgets them.
  BufferQueue.prototype.findPtsBetween = function (from, to) {
    var marks = this.ptsMarks
    var first = 0
    var last
    var pts = 0
    while (first < marks.length && marks[first][0] < from) {
      first++
    }
    last = first
    while (last < marks.length && marks[last][0] < to) {
      last++
    }
    if (last > first) {
      pts = marks[first][1]
      marks.splice(first, last - first)
    }
    return pts
  }

  BufferQueue.prototype.findPts = function (packetSize) {
    var end = this.start + packetSize
    var pts = this.findPtsBetween(this.start, end)
    var late
    if (end > this.bufQueueSize) {
      late = this.findPtsBetween(0, end - this.bufQueueSize)
      pts = pts || late
    }
    return pts
  }

  // --- MpegDemux: the audio of the stream ---

  var USER_DATA_START_CODE = 0x000001b2
  var ISO_11172_END_CODE = 0x000001b9
  var PACK_START_CODE = 0x000001ba
  var SYSTEM_HEADER_START_CODE = 0x000001bb
  var PRIVATE_STREAM_1 = 0x000001bd
  var PADDING_STREAM = 0x000001be
  var PRIVATE_STREAM_2 = 0x000001bf

  function MpegDemux(size, offset) {
    this.m_audioStream = new BufferQueue(size)
    this.m_buf = new Uint8Array(size)
    this.m_len = size
    // The offset comes from the stream header.
    this.m_index = Math.max(0, Math.min(offset, size))
    this.m_audioChannel = -1
    this.m_readSize = 0
    this.m_audioFrame = new Uint8Array(0x2000)
    // What hasNextAudioFrame and getNextAudioFrame give besides their result.
    this.gotsize = 0
    this.frameSize = 0
    this.headerCode1 = 0
    this.headerCode2 = 0
    this.pts = 0
    // The PES header being read.
    this.pesPts = 0
    this.pesChannel = 0
  }

  MpegDemux.prototype.getRemainSize = function () {
    return this.m_len - this.m_readSize
  }

  MpegDemux.prototype.read8 = function () {
    if (this.m_index < 0 || this.m_index >= this.m_len) {
      return 0
    }
    return this.m_buf[this.m_index++]
  }

  MpegDemux.prototype.read16 = function () {
    var hi = this.read8()
    return (hi << 8) | this.read8()
  }

  MpegDemux.prototype.read24 = function () {
    var hi = this.read16()
    return (hi << 8) | this.read8()
  }

  MpegDemux.prototype.readPts = function (c) {
    var hi = this.read16()
    return mpeg_pts(c, hi, this.read16())
  }

  MpegDemux.prototype.skip = function (n) {
    if (n > 0) {
      this.m_index = Math.min(this.m_index + n, this.m_len)
    }
  }

  MpegDemux.prototype.addStreamData = function (buf, offset, addSize) {
    if (addSize < 0 || this.m_readSize + addSize > this.m_len) {
      return false
    }
    this.m_buf.set(buf.subarray(offset, offset + addSize), this.m_readSize)
    this.m_readSize += addSize
    return true
  }

  // Leaves the pts and the channel in pesPts and pesChannel, and returns what
  // is left of length.
  MpegDemux.prototype.readPesHeader = function (length, startCode) {
    var c = 0
    var flags
    var headerLength
    var pesExt
    var skip
    var ext2Length
    var idExt
    var channel
    while (length > 0) {
      c = this.read8()
      length--
      if (c !== 0xff) {
        break
      }
    }
    if ((c & 0xc0) === 0x40) {
      this.read8()
      c = this.read8()
      length -= 2
    }
    this.pesPts = 0
    if ((c & 0xe0) === 0x20) {
      this.pesPts = this.readPts(c)
      length -= 4
      if ((c & 0x10) !== 0) {
        this.readPts(this.read8())
        length -= 5
      }
    } else if ((c & 0xc0) === 0x80) {
      flags = this.read8()
      headerLength = this.read8()
      length -= 2
      length -= headerLength
      if ((flags & 0x80) !== 0) {
        this.pesPts = this.readPts(this.read8())
        headerLength -= 5
        if ((flags & 0x40) !== 0) {
          this.readPts(this.read8())
          headerLength -= 5
        }
      }
      if ((flags & 0x3f) !== 0 && headerLength === 0) {
        flags &= 0xc0
      }
      if ((flags & 0x01) !== 0) {
        pesExt = this.read8()
        headerLength--
        skip = (pesExt >> 4) & 0x0b
        skip += skip & 0x09
        if ((pesExt & 0x40) !== 0 || skip > headerLength) {
          pesExt = 0
          skip = 0
        }
        this.skip(skip)
        headerLength -= skip
        if ((pesExt & 0x01) !== 0) {
          ext2Length = this.read8()
          headerLength--
          if ((ext2Length & 0x7f) !== 0) {
            idExt = this.read8()
            headerLength--
            if ((idExt & 0x80) === 0) {
              startCode = ((startCode & 0xff) << 8) | idExt
            }
          }
        }
      }
      this.skip(headerLength)
    }
    if (startCode === PRIVATE_STREAM_1) {
      channel = this.read8()
      this.pesChannel = channel
      length--
      // PSP audio has 3 more bytes in its header, or 4.
      this.skip(3)
      length -= 3
      if (channel >= 0xb0 && channel <= 0xbf) {
        this.skip(1)
        length--
      }
    }
    return length
  }

  MpegDemux.prototype.demuxStream = function (
    bdemux,
    startCode,
    length,
    channel
  ) {
    var pushLength
    if (bdemux) {
      this.pesChannel = channel
      length = this.readPesHeader(length, startCode)
      if (this.pesChannel === channel || channel < 0) {
        channel = this.pesChannel
        // The header lengths come from the stream, so don't push past what's
        // been read.
        pushLength = Math.max(
          0,
          Math.min(length, Math.max(this.m_readSize - this.m_index, 0))
        )
        this.m_audioStream.push(
          this.m_buf,
          this.m_index,
          pushLength,
          this.pesPts
        )
      }
    }
    this.skip(length)
    return channel
  }

  MpegDemux.prototype.skipPackHeader = function () {
    var stuffing
    // MPEG version / SCR
    if ((this.read8() & 0xc4) !== 0x44) {
      return false
    }
    this.skip(1)
    if ((this.read8() & 0x04) !== 0x04) {
      return false
    }
    this.skip(1)
    if ((this.read8() & 0x04) !== 0x04) {
      return false
    }
    // SCR_ext
    if ((this.read8() & 0x01) !== 0x01) {
      return false
    }
    if ((this.read24() & 3) !== 3) {
      return false
    }
    stuffing = this.read8() & 7
    while (stuffing > 0) {
      if (this.read8() !== 0xff) {
        return false
      }
      stuffing--
    }
    return true
  }

  MpegDemux.prototype.setAudioChannel = function (audioChannel) {
    if (this.m_audioChannel !== audioChannel) {
      this.m_audioChannel = audioChannel
      this.m_audioStream.clear()
    }
  }

  MpegDemux.prototype.demux = function (audioChannel) {
    var looksValid = false
    var needMore = false
    var startCode
    var length
    var size
    this.setAudioChannel(audioChannel)
    while (this.m_index < this.m_readSize && !needMore) {
      startCode = 0xff
      while ((startCode & -256) !== 0x100 && this.m_index < this.m_readSize) {
        startCode = (startCode << 8) | this.read8()
      }
      // Not enough data available yet.
      if (this.m_readSize - this.m_index < 16) {
        this.m_index = Math.max(0, this.m_index - 4)
        break
      }
      if (startCode === PACK_START_CODE) {
        if (this.skipPackHeader()) {
          looksValid = true
        }
      } else if (
        startCode === SYSTEM_HEADER_START_CODE ||
        startCode === PADDING_STREAM ||
        startCode === PRIVATE_STREAM_2 ||
        startCode === PRIVATE_STREAM_1 ||
        (startCode >= 0x1e0 && startCode <= 0x1ef)
      ) {
        length = this.read16()
        // For the streams, check for the PES header marker.
        looksValid =
          startCode === PRIVATE_STREAM_1 || startCode >= 0x1e0
            ? (this.m_buf[this.m_index] & 0xc0) === 0x80
            : true
        if (this.m_readSize - this.m_index < length) {
          this.m_index = Math.max(0, this.m_index - (4 + 2))
          needMore = true
        } else if (startCode === PRIVATE_STREAM_1) {
          this.m_audioChannel = this.demuxStream(
            true,
            startCode,
            length,
            this.m_audioChannel
          )
          looksValid = true
        } else if (startCode >= 0x1e0) {
          this.demuxStream(false, startCode, length, -1)
        } else {
          this.skip(length)
        }
      } else if (startCode === USER_DATA_START_CODE) {
        WARN_LOG("ME", "MPEG user data found")
        looksValid = true
      }
    }
    if (this.m_index < this.m_readSize) {
      size = this.m_readSize - this.m_index
      this.m_buf.set(this.m_buf.subarray(this.m_index, this.m_readSize), 0)
      this.m_index = 0
      this.m_readSize = size
    } else {
      this.m_index = 0
      this.m_readSize = 0
    }
    return looksValid
  }

  // ATRAC3+ frames start with 0F D0.
  function mpegdemux_getNextHeaderPosition(stream, curpos, limit, frameSize) {
    var endScan = limit - 1
    var offset = curpos + frameSize - 8
    var scan
    // Most common case: the header can be found at each frameSize
    if (
      offset < endScan &&
      stream[offset] === 0x0f &&
      stream[offset + 1] === 0xd0
    ) {
      return offset
    }
    for (scan = curpos; scan < endScan; scan++) {
      if (stream[scan] === 0x0f && stream[scan + 1] === 0xd0) {
        return scan
      }
    }
    return -1
  }

  // Returns the size of the frame, 0 if there is none: it is in m_audioFrame
  // from 8 on, and headerCode1, headerCode2 and pts are those of the frame.
  MpegDemux.prototype.getNextAudioFrame = function () {
    var audioPos
    if (!this.hasNextAudioFrame()) {
      return 0
    }
    audioPos = mpegdemux_getNextHeaderPosition(
      this.m_audioFrame,
      8,
      this.gotsize,
      this.frameSize
    )
    if (audioPos < 0) {
      audioPos = this.gotsize
    }
    this.m_audioStream.pop_front(null, audioPos)
    this.pts = this.m_audioStream.poppedPts
    return this.frameSize - 8
  }

  MpegDemux.prototype.hasNextAudioFrame = function () {
    var frame = this.m_audioFrame
    var gotsize = this.m_audioStream.get_front(frame, 0x2000)
    var offset = 0
    var frameSize
    if (gotsize < 4) {
      return false
    }
    if (frame[0] !== 0x0f || frame[1] !== 0xd0) {
      // If the header is not at the start, try to find it. This can happen
      // during chapter transitions.
      offset = mpegdemux_getNextHeaderPosition(frame, 1, gotsize, 0)
      if (offset < 0 || gotsize - offset < 4) {
        return false
      }
    }
    frameSize = (((frame[offset + 2] & 3) << 8) | (frame[offset + 3] * 8)) + 0x10
    if (frameSize > gotsize - offset) {
      return false
    }
    this.gotsize = gotsize - offset
    this.frameSize = frameSize
    this.headerCode1 = frame[offset + 2]
    this.headerCode2 = frame[offset + 3]
    return true
  }

  // --- PsmfVideoDemux: the video of the stream ---
  //
  // JS: in place of the MPEG-PS demuxer and the H.264 parser of FFmpeg, which
  // MediaEngine.cpp reads through avformat. It is fed as the data arrives, so
  // the access units of the ring buffer are known (and decoded) ahead.

  // One access unit: data (annex B), pts (-1 if the stream does not say it) and
  // endPos, the byte of the stream where a demuxer knows that the unit is over.
  function PsmfAccessUnit(data, pts, endPos) {
    this.data = data
    this.pts = pts
    this.endPos = endPos
    this.pic = null
  }

  function PsmfVideoStream() {
    this.es = new Uint8Array(0x10000)
    this.len = 0
    this.auStart = 0
    this.scan = 0
    this.sliceSeen = false
    this.marks = [] // [position in es, pts]
    this.aus = []
  }

  function PsmfVideoDemux() {
    this.streams = {} // by number, 0 to 15
    this.rest = new Uint8Array(0) // the packet that is not whole yet
    this.pos = 0 // where rest starts in the stream
    this.ended = false // the end code came
  }

  PsmfVideoDemux.prototype.getStream = function (num) {
    if (!this.streams[num]) {
      this.streams[num] = new PsmfVideoStream()
    }
    return this.streams[num]
  }

  PsmfVideoDemux.prototype.push = function (bytes) {
    var b = bytes
    var p = 0
    var n
    var end
    if (this.rest.length) {
      b = new Uint8Array(this.rest.length + bytes.length)
      b.set(this.rest, 0)
      b.set(bytes, this.rest.length)
    }
    n = b.length
    while (p + 6 <= n) {
      if (b[p] !== 0 || b[p + 1] !== 0 || b[p + 2] !== 1 || b[p + 3] < 0xb9) {
        p++
        continue
      }
      if (b[p + 3] === (ISO_11172_END_CODE & 0xff)) {
        this.ended = true
        p += 4
        continue
      }
      if (b[p + 3] === (PACK_START_CODE & 0xff)) {
        if (p + 14 > n) {
          break
        }
        p += (b[p + 4] & 0xc0) === 0x40 ? 14 + (b[p + 13] & 7) : 12
        continue
      }
      end = p + 6 + psmf_ReadU16BE(b, p + 4)
      if (end > n) {
        break
      }
      if (b[p + 3] >= 0xe0 && b[p + 3] <= 0xef) {
        this.pushVideo(b, p, end)
      }
      p = end
    }
    p = Math.min(p, n)
    this.rest = new Uint8Array(b.subarray(p, n))
    this.pos += p
  }

  // A video packet, from p to end.
  PsmfVideoDemux.prototype.pushVideo = function (b, p, end) {
    var stream = this.getStream(b[p + 3] & 15)
    var pts = -1
    var start = p + 6
    var bigger
    if ((b[start] & 0xc0) === 0x80) {
      if (b[start + 1] & 0x80) {
        pts = mpeg_pts(
          b[start + 3],
          psmf_ReadU16BE(b, start + 4),
          psmf_ReadU16BE(b, start + 6)
        )
      }
      start += 3 + b[start + 2]
    }
    if (start >= end) {
      return
    }
    this.ended = false
    if (pts >= 0) {
      stream.marks.push([stream.len, pts])
    }
    if (stream.len + end - start > stream.es.length) {
      bigger = new Uint8Array((stream.len + end - start) * 2)
      bigger.set(stream.es.subarray(0, stream.len), 0)
      stream.es = bigger
    }
    stream.es.set(b.subarray(start, end), stream.len)
    stream.len += end - start
    stream.split(this.pos + end)
  }

  // Cuts the access units that are whole (h264_find_frame_end).
  PsmfVideoStream.prototype.split = function (endPos) {
    var es = this.es
    var i = this.scan
    var limit = this.len - 4
    var type
    while (i < limit) {
      if (es[i + 2] > 1) {
        i += 3
        continue
      }
      if (es[i] !== 0 || es[i + 1] !== 0 || es[i + 2] !== 1) {
        i++
        continue
      }
      type = es[i + 3] & 31
      if (type >= 6 && type <= 9) {
        if (this.sliceSeen) {
          this.cut(i > this.auStart && es[i - 1] === 0 ? i - 1 : i, endPos)
          es = this.es
          i = this.scan
          limit = this.len - 4
        }
      } else if (type === 1 || type === 2 || type === 5) {
        // The first macroblock of the slice is 0: another picture.
        if (this.sliceSeen && es[i + 4] & 0x80) {
          this.cut(i > this.auStart && es[i - 1] === 0 ? i - 1 : i, endPos)
          es = this.es
          i = this.scan
          limit = this.len - 4
        }
        this.sliceSeen = true
      }
      i += 4
    }
    this.scan = i
  }

  // The access unit ends at a position of es. Leaves scan at the start code
  // that follows.
  PsmfVideoStream.prototype.cut = function (end, endPos) {
    var pts = -1
    var start = this.auStart
    var marks = this.marks
    var i
    // The pts of a packet is that of the first unit that starts in it.
    while (marks.length && marks[0][0] <= start) {
      pts = marks.shift()[1]
    }
    this.aus.push(
      new PsmfAccessUnit(new Uint8Array(this.es.subarray(start, end)), pts, endPos)
    )
    this.sliceSeen = false
    this.auStart = end
    this.scan = end
    if (end > 0x8000) {
      this.es.set(this.es.subarray(end, this.len), 0)
      this.len -= end
      this.auStart = 0
      this.scan = 0
      for (i = 0; i < marks.length; i++) {
        marks[i][0] -= end
      }
    }
    if (this.scan + 2 < this.len && this.es[this.scan + 2] === 0) {
      this.scan++
    }
  }

  // The last unit of the stream has nothing after it.
  PsmfVideoStream.prototype.flush = function (endPos) {
    if (this.sliceSeen) {
      this.cut(this.len, endPos)
    }
  }
