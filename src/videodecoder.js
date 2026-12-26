  // Core/HW/AvcDecoder.cpp, with the browser in the place of FFmpeg.
  //
  // JS: there is no H.264 decoder here. The headers are parsed to know at once
  // which pictures come out, and when, and the browser gives the pixels later:
  // whoever needs them calls picture.WhenReady(callback), which stops the
  // emulation (Core_Block) if they are not there yet. The ways to decode, in
  // order: WebCodecs, a <video> with an MP4 made here, and black pictures.

  // --- The headers of H.264 ---

  function H264Bits(bytes) {
    this.b = bytes
    this.p = 0
  }

  // The bytes of a NAL unit without the emulation prevention ones, up to max.
  function h264_Unescape(data, start, end, max) {
    var out = new Uint8Array(Math.min(end - start, max))
    var n = 0
    var zeros = 0
    var i
    for (i = start; i < end && n < max; i++) {
      if (zeros >= 2 && data[i] === 3) {
        zeros = 0
        continue
      }
      zeros = data[i] ? 0 : zeros + 1
      out[n++] = data[i]
    }
    return out.subarray(0, n)
  }

  H264Bits.prototype.u = function (n) {
    var v = 0
    while (n-- > 0) {
      v = v * 2 + ((this.b[this.p >> 3] >> (7 - (this.p & 7))) & 1)
      this.p++
    }
    return v
  }

  H264Bits.prototype.ue = function () {
    var zeros = 0
    while (zeros < 32 && this.p < this.b.length * 8 && !this.u(1)) {
      zeros++
    }
    return Math.pow(2, zeros) - 1 + this.u(zeros)
  }

  H264Bits.prototype.se = function () {
    var k = this.ue()
    return k & 1 ? (k + 1) / 2 : -k / 2
  }

  function H264BitWriter() {
    this.bits = []
  }

  H264BitWriter.prototype.u = function (n, v) {
    var i
    for (i = n - 1; i >= 0; i--) {
      this.bits.push(Math.floor(v / Math.pow(2, i)) & 1)
    }
  }

  H264BitWriter.prototype.ue = function (v) {
    var n = 0
    while (Math.pow(2, n + 1) <= v + 1) {
      n++
    }
    this.u(n, 0)
    this.u(n + 1, v + 1)
  }

  // The NAL unit of these bits, with its trailing bits and the emulation
  // prevention bytes.
  H264BitWriter.prototype.nal = function (header) {
    var out = [header]
    var zeros = 0
    var i
    var j
    var v
    this.bits.push(1)
    while (this.bits.length & 7) {
      this.bits.push(0)
    }
    for (i = 0; i < this.bits.length; i += 8) {
      v = 0
      for (j = 0; j < 8; j++) {
        v = v * 2 + this.bits[i + j]
      }
      if (zeros >= 2 && v <= 3) {
        out.push(3)
        zeros = 0
      }
      out.push(v)
      zeros = v ? 0 : zeros + 1
    }
    return new Uint8Array(out)
  }

  function h264_SkipHrd(r, sps) {
    var count = r.ue() + 1
    var i
    r.u(8)
    for (i = 0; i < count && i < 32; i++) {
      r.ue()
      r.ue()
      r.u(1)
    }
    r.u(5)
    sps.cpbRemovalDelayLength = r.u(5) + 1
    sps.dpbOutputDelayLength = r.u(5) + 1
    r.u(5)
    sps.hrd = true
  }

  function h264_SkipScalingLists(r, count) {
    var i
    var j
    var last
    var next
    for (i = 0; i < count; i++) {
      if (r.u(1)) {
        last = 8
        next = 8
        for (j = 0; j < (i < 6 ? 16 : 64); j++) {
          if (next !== 0) {
            next = (last + r.se() + 256) & 255
          }
          last = next === 0 ? last : next
        }
      }
    }
  }

  function h264_ParseSPS(data, start, end) {
    var b = h264_Unescape(data, start + 1, end, 1024)
    var r = new H264Bits(b)
    var s = {
      raw: b,
      profile: b[0],
      compat: b[1],
      level: b[2],
      chromaFormat: 1,
      separatePlanes: 0,
      log2MaxPocLsb: 0,
      deltaPicOrderAlwaysZero: 1,
      offsetForNonRefPic: 0,
      offsetForTopToBottom: 0,
      offsetForRefFrame: [],
      mbaff: 0,
      hrd: false,
      picStructPresent: 0,
      timeScale: 0,
      numUnitsInTick: 0,
      reorder: -1, // max_num_reorder_frames, if it says
    }
    var i
    var crop = [0, 0, 0, 0]
    var widthMbs
    var heightMbs
    r.p = 24
    s.id = r.ue()
    if (s.profile >= 100 && s.profile !== 144) {
      s.chromaFormat = r.ue()
      if (s.chromaFormat === 3) {
        s.separatePlanes = r.u(1)
      }
      r.ue()
      r.ue()
      r.u(1)
      if (r.u(1)) {
        h264_SkipScalingLists(r, s.chromaFormat === 3 ? 12 : 8)
      }
    }
    s.log2MaxFrameNum = r.ue() + 4
    s.pocType = r.ue()
    if (s.pocType === 0) {
      s.log2MaxPocLsb = r.ue() + 4
    } else if (s.pocType === 1) {
      s.deltaPicOrderAlwaysZero = r.u(1)
      s.offsetForNonRefPic = r.se()
      s.offsetForTopToBottom = r.se()
      i = r.ue()
      while (i-- > 0 && s.offsetForRefFrame.length < 256) {
        s.offsetForRefFrame.push(r.se())
      }
    }
    s.refs = r.ue()
    s.gapsBit = r.p
    r.u(1)
    widthMbs = r.ue() + 1
    heightMbs = r.ue() + 1
    s.frameMbsOnly = r.u(1)
    if (!s.frameMbsOnly) {
      s.mbaff = r.u(1)
    }
    r.u(1)
    if (r.u(1)) {
      crop = [r.ue(), r.ue(), r.ue(), r.ue()]
    }
    heightMbs *= 2 - s.frameMbsOnly
    s.widthMbs = widthMbs
    s.heightMbs = heightMbs
    s.width = widthMbs * 16 - (crop[0] + crop[1]) * 2
    s.height =
      heightMbs * 16 - (crop[2] + crop[3]) * 2 * (2 - s.frameMbsOnly)
    s.vuiBit = r.p
    if (r.u(1)) {
      if (r.u(1) && r.u(8) === 255) {
        r.u(32)
      }
      if (r.u(1)) {
        r.u(1)
      }
      if (r.u(1)) {
        r.u(4)
        if (r.u(1)) {
          r.u(24)
        }
      }
      if (r.u(1)) {
        r.ue()
        r.ue()
      }
      if (r.u(1)) {
        s.numUnitsInTick = r.u(32)
        s.timeScale = r.u(32)
        r.u(1)
      }
      i = r.u(1)
      if (i) {
        h264_SkipHrd(r, s)
      }
      if (r.u(1)) {
        h264_SkipHrd(r, s)
        i = 1
      }
      if (i) {
        r.u(1)
      }
      s.picStructPresent = r.u(1)
      if (r.u(1)) {
        r.u(1)
        r.ue()
        r.ue()
        r.ue()
        r.ue()
        s.reorder = r.ue()
        r.ue()
      }
    }
    // The order of decoding is that of showing.
    if (s.pocType === 2 || s.profile === 66) {
      s.reorder = 0
    }
    return s
  }

  function h264_ParsePPS(data, start, end) {
    var r = new H264Bits(h264_Unescape(data, start + 1, end, 32))
    var p = { nal: new Uint8Array(data.subarray(start, end)) }
    p.id = r.ue()
    p.spsId = r.ue()
    r.u(1)
    p.bottomFieldPicOrder = r.u(1)
    return p
  }

  // The SPS that the browser gets, which is not the one of the stream:
  // - It says how many pictures may be held back to put them in order. Without
  //   it a decoder may keep many more than the PSP does.
  // - The colors are those of the PSP, whose conversion ignores that the video
  //   says that it is full range: limited range, BT.601.
  function h264_RewriteSPS(sps, reorder, allowGaps) {
    var w = new H264BitWriter()
    var i
    for (i = 0; i < sps.vuiBit; i++) {
      w.bits.push(
        allowGaps && i === sps.gapsBit
          ? 1
          : (sps.raw[i >> 3] >> (7 - (i & 7))) & 1
      )
    }
    w.u(1, 1) // vui_parameters_present_flag
    w.u(2, 0) // aspect ratio, overscan
    w.u(1, 1)
    w.u(3, 5)
    w.u(1, 0) // full range
    w.u(1, 1)
    w.u(24, 0x060606)
    w.u(1, 0) // chroma location
    w.u(1, 0) // timing
    w.u(2, 0) // HRD
    w.u(1, 0) // pic_struct
    w.u(1, 1) // bitstream restriction
    w.u(1, 1)
    w.ue(0)
    w.ue(0)
    w.ue(10)
    w.ue(10)
    w.ue(reorder)
    w.ue(Math.max(reorder, sps.refs, 1))
    return w.nal(0x67)
  }

  // A decoder of the browser only starts at an IDR picture. When the stream does
  // not (after a jump), it gets a gray one before, which nobody sees.
  var H264_DUMMY_PPS_ID = 200

  function h264_DummyPPS(sps) {
    var w = new H264BitWriter()
    w.ue(H264_DUMMY_PPS_ID)
    w.ue(sps.id)
    w.u(2, 0) // CAVLC
    w.ue(0)
    w.ue(0)
    w.ue(0)
    w.u(3, 0)
    w.ue(0)
    w.ue(0)
    w.ue(0)
    w.u(3, 0)
    return w.nal(0x68)
  }

  function h264_DummyIDR(sps) {
    var w = new H264BitWriter()
    var i
    w.ue(0)
    w.ue(7)
    w.ue(H264_DUMMY_PPS_ID)
    if (sps.separatePlanes) {
      w.u(2, 0)
    }
    w.u(sps.log2MaxFrameNum, 0)
    if (!sps.frameMbsOnly) {
      w.u(1, 0)
    }
    w.ue(0)
    if (sps.pocType === 0) {
      w.u(sps.log2MaxPocLsb, 0)
    } else if (sps.pocType === 1 && !sps.deltaPicOrderAlwaysZero) {
      w.ue(0)
    }
    w.u(2, 0)
    w.ue(0)
    for (i = 0; i < sps.widthMbs * sps.heightMbs; i++) {
      if (sps.mbaff && (i & 1) === 0) {
        w.u(1, 0)
      }
      // Intra 16x16, DC prediction, no coefficients.
      w.u(8, 0x27)
    }
    return w.nal(0x65)
  }

  // An access unit's timing SEI.
  function AvcTiming() {
    this.picTiming = false // a picture timing SEI came with it
    this.bufferingPeriod = false // and a buffering period SEI
    this.keyFrame = false // a picture decoding can start from
    this.cpbRemovalDelay = 0
    this.dpbOutputDelay = 0
    // H.264 pic_struct (0 a frame, 1/2 a field, 3-8 a frame shown as that many
    // fields).
    this.picStruct = 0
  }

  // What is kept from one access unit to the next.
  function H264Parser() {
    this.Reset()
  }

  H264Parser.prototype.Reset = function () {
    this.sps = {}
    this.pps = {}
    this.lastSps = null
    this.sequence = 0
    this.prevPocMsb = 0
    this.prevPocLsb = 0
    this.prevFrameNum = 0
    this.prevFrameNumOffset = 0
  }

  // Reads the headers of an access unit (annex B). Returns null if it has no
  // picture. order grows with the order in which the pictures are shown.
  H264Parser.prototype.Parse = function (data) {
    var info = {
      nals: [], // copies of the slices, after the PPS that came with them
      slices: 0,
      sps: null,
      idr: false,
      intra: false,
      order: 0,
      sequence: 0, // counts the IDR pictures
      poc: 0,
      field: 0, // 1 the top one, 2 the bottom one
      timing: new AvcTiming(),
    }
    var n = data.length
    var i = 0
    var start = -1
    var end
    // The end of the data closes the last unit.
    while (i <= n) {
      if (
        i === n ||
        (data[i] === 0 &&
          data[i + 1] === 0 &&
          data[i + 2] === 1 &&
          i + 3 < n)
      ) {
        if (start >= 0) {
          end = i
          while (end > start && data[end - 1] === 0) {
            end--
          }
          this.ParseNal(data, start, end, info)
        }
        if (i === n) {
          break
        }
        start = i + 3
        i += 3
      } else {
        i++
      }
    }
    return info.sps && info.slices ? info : null
  }

  H264Parser.prototype.ParseNal = function (data, start, end, info) {
    var type = data[start] & 31
    var item
    if (type === 7) {
      item = h264_ParseSPS(data, start, end)
      this.sps[item.id] = item
      this.lastSps = item
    } else if (type === 8) {
      item = h264_ParsePPS(data, start, end)
      this.pps[item.id] = item
      info.nals.push(item.nal)
    } else if (type === 6) {
      this.ParseSEI(h264_Unescape(data, start + 1, end, 1024), info)
    } else if (type >= 1 && type <= 5) {
      if (!info.slices) {
        this.ParseSlice(data, start, end, type, info)
      }
      info.slices++
      info.nals.push(new Uint8Array(data.subarray(start, end)))
    }
  }

  H264Parser.prototype.ParseSEI = function (b, info) {
    var p = 0
    var type
    var size
    var r
    var sps = this.lastSps
    while (p + 2 < b.length) {
      type = 0
      while (b[p] === 255) {
        type += 255
        p++
      }
      type += b[p++]
      size = 0
      while (b[p] === 255) {
        size += 255
        p++
      }
      size += b[p++]
      if (type === 0) {
        info.timing.bufferingPeriod = true
      } else if (type === 6) {
        info.timing.keyFrame = true // recovery point
      } else if (type === 1 && sps) {
        r = new H264Bits(b.subarray(p, p + size))
        if (sps.hrd) {
          info.timing.picTiming = true
          info.timing.cpbRemovalDelay = r.u(sps.cpbRemovalDelayLength)
          info.timing.dpbOutputDelay = r.u(sps.dpbOutputDelayLength)
        }
        if (sps.picStructPresent) {
          info.timing.picStruct = r.u(4)
        }
      }
      p += size
    }
  }

  H264Parser.prototype.ParseSlice = function (data, start, end, type, info) {
    var r = new H264Bits(h264_Unescape(data, start + 1, Math.min(end, start + 64), 64))
    var isRef = (data[start] & 0x60) !== 0
    var sliceType
    var pps
    var sps
    var frameNum
    var bottom = 0
    var lsb
    var maxLsb
    var msb
    var offset
    var abs
    var poc = 0
    var delta = 0
    var i
    var cycle
    r.ue()
    sliceType = r.ue() % 5
    pps = this.pps[r.ue()]
    sps = pps && this.sps[pps.spsId]
    if (!sps) {
      return
    }
    info.sps = sps
    info.idr = type === 5
    info.intra = sliceType === 2 || sliceType === 4
    if (sps.separatePlanes) {
      r.u(2)
    }
    frameNum = r.u(sps.log2MaxFrameNum)
    if (!sps.frameMbsOnly && r.u(1)) {
      bottom = r.u(1)
      info.field = 1 + bottom
      info.timing.picStruct = info.field
    } else if (info.timing.picStruct < 3) {
      info.timing.picStruct = 0
    }
    if (info.idr) {
      r.ue()
      this.sequence++
      this.prevPocMsb = 0
      this.prevPocLsb = 0
      this.prevFrameNum = 0
      this.prevFrameNumOffset = 0
      info.timing.keyFrame = true
    }
    // 8.2.1, decoding process for picture order count
    if (sps.pocType === 0) {
      lsb = r.u(sps.log2MaxPocLsb)
      if (pps.bottomFieldPicOrder && !info.field) {
        delta = Math.min(0, r.se())
      }
      maxLsb = Math.pow(2, sps.log2MaxPocLsb)
      msb = this.prevPocMsb
      if (lsb < this.prevPocLsb && this.prevPocLsb - lsb >= maxLsb / 2) {
        msb += maxLsb
      } else if (lsb > this.prevPocLsb && lsb - this.prevPocLsb > maxLsb / 2) {
        msb -= maxLsb
      }
      poc = msb + lsb + delta
      if (isRef) {
        this.prevPocMsb = msb
        this.prevPocLsb = lsb
      }
    } else {
      offset = this.prevFrameNumOffset
      if (this.prevFrameNum > frameNum) {
        offset += Math.pow(2, sps.log2MaxFrameNum)
      }
      if (sps.pocType === 2) {
        poc = 2 * (offset + frameNum) - (isRef ? 0 : 1)
      } else {
        cycle = sps.offsetForRefFrame
        abs = cycle.length ? offset + frameNum : 0
        if (!isRef && abs > 0) {
          abs--
        }
        if (abs > 0) {
          for (i = 0; i < cycle.length; i++) {
            poc += cycle[i]
          }
          poc *= Math.floor((abs - 1) / cycle.length)
          for (i = 0; i <= (abs - 1) % cycle.length; i++) {
            poc += cycle[i]
          }
        }
        if (!isRef) {
          poc += sps.offsetForNonRefPic
        }
        if (!sps.deltaPicOrderAlwaysZero) {
          poc += r.se()
        }
        if (bottom) {
          poc += sps.offsetForTopToBottom
        }
      }
      this.prevFrameNumOffset = offset
    }
    // JS: an operation that marks all the pictures as unused (mmco 5) also
    // starts the count again. The encoders of the PSP do not use it.
    this.prevFrameNum = frameNum
    info.poc = poc
    info.sequence = this.sequence
    info.order = this.sequence * 4294967296 + poc
  }

  // --- A decoded picture ---
  //
  // Three 8-bit 4:2:0 planes in data: the luma from yOffset, with yStride; the
  // chroma from cbOffset and crOffset, with cStride, and cStep bytes between
  // samples (2 when they come interleaved).
  function AvcPicture(stream, index, info) {
    this.stream = stream
    this.index = index
    this.order = info.order
    this.sequence = info.sequence
    this.poc = info.poc
    this.timing = info.timing
    this.sps = info.sps
    this.width = info.sps.width
    this.height = info.sps.height
    // For a picture coded as two fields, the timing of the second one.
    this.fieldPair = false
    this.secondField = null
    this.ready = false
    this.callbacks = null
    this.data = null
    this.yOffset = 0
    this.yStride = 0
    this.cbOffset = 0
    this.crOffset = 0
    this.cStride = 0
    this.cStep = 1
  }

  // Calls callback(picture) when its pixels are in data: now, or later with the
  // emulation standing still meanwhile.
  AvcPicture.prototype.WhenReady = function (callback) {
    if (this.ready) {
      callback(this)
      return
    }
    if (!this.callbacks) {
      this.callbacks = []
      Core_Block()
      this.stream.Watch()
    }
    this.callbacks.push(callback)
  }

  AvcPicture.prototype.Finish = function () {
    var list = this.callbacks
    var i
    this.ready = true
    this.callbacks = null
    this.stream.Forget(this)
    if (list) {
      try {
        for (i = 0; i < list.length; i++) {
          list[i](this)
        }
      } finally {
        Core_Unblock()
        this.stream.Unwatch()
      }
    }
  }

  AvcPicture.prototype.SetPlanes = function (
    data,
    yOffset,
    yStride,
    cbOffset,
    crOffset,
    cStride,
    cStep
  ) {
    this.data = data
    this.yOffset = yOffset
    this.yStride = yStride
    this.cbOffset = cbOffset
    this.crOffset = crOffset
    this.cStride = cStride
    this.cStep = cStep
    this.stream.last = this
    this.Finish()
  }

  // There are no pixels for this one: those of the picture before, or black.
  AvcPicture.prototype.Fail = function () {
    var last = this.stream.last
    if (last && last.width === this.width && last.height === this.height) {
      this.data = last.data
      this.yOffset = last.yOffset
      this.yStride = last.yStride
      this.cbOffset = last.cbOffset
      this.crOffset = last.crOffset
      this.cStride = last.cStride
      this.cStep = last.cStep
    } else {
      this.SetBlack()
    }
    this.Finish()
  }

  var avc_black = null

  AvcPicture.prototype.SetBlack = function () {
    var luma = this.width * this.height
    var width2 = this.width >> 1
    if (!avc_black || avc_black.length !== luma * 2) {
      avc_black = new Uint8Array(luma * 2)
      fillArray(avc_black, 16, 0, luma)
      fillArray(avc_black, 128, luma, luma * 2)
    }
    this.data = avc_black
    this.yOffset = 0
    this.yStride = this.width
    this.cbOffset = luma
    this.crOffset = luma
    this.cStride = width2
    this.cStep = 1
  }

  // From RGBA, with the inverse of the conversion that the PSP does (see
  // MpegCscRange).
  AvcPicture.prototype.SetRGBA = function (rgba, width, height) {
    var luma = width * height
    var width2 = width >> 1
    var chroma = width2 * (height >> 1)
    var out = this.stream.Buffer(luma + chroma * 2)
    var x
    var y
    var i = 0
    var o = 0
    var r
    var g
    var b
    var row = width * 4
    for (y = 0; y < height; y++) {
      for (x = 0; x < width; x++) {
        out[o++] =
          ((66 * rgba[i] + 129 * rgba[i + 1] + 25 * rgba[i + 2] + 128) >> 8) + 16
        i += 4
      }
    }
    for (y = 0; y + 1 < height; y += 2) {
      i = y * row
      for (x = 0; x < width2; x++) {
        r = rgba[i] + rgba[i + 4] + rgba[i + row] + rgba[i + row + 4]
        g = rgba[i + 1] + rgba[i + 5] + rgba[i + row + 1] + rgba[i + row + 5]
        b = rgba[i + 2] + rgba[i + 6] + rgba[i + row + 2] + rgba[i + row + 6]
        out[o + chroma] = ((112 * r - 94 * g - 18 * b + 512) >> 10) + 128
        out[o++] = ((-38 * r - 74 * g + 112 * b + 512) >> 10) + 128
        i += 8
      }
    }
    this.SetPlanes(out, 0, width, luma, luma + chroma, width2, 1)
  }

  var avc_canvas = null
  var avc_canvas2d = null

  // From a VideoFrame or a <video>, by drawing it. Returns false if it can not.
  AvcPicture.prototype.SetImage = function (image) {
    var w = this.width
    var h = this.height
    if (!avc_canvas) {
      avc_canvas = document.createElement("canvas")
    }
    if (!avc_canvas2d || avc_canvas.width !== w || avc_canvas.height !== h) {
      avc_canvas.width = w
      avc_canvas.height = h
      avc_canvas2d = avc_canvas.getContext("2d", { willReadFrequently: true })
    }
    if (!avc_canvas2d) {
      return false
    }
    avc_canvas2d.drawImage(image, 0, 0, w, h)
    this.SetRGBA(avc_canvas2d.getImageData(0, 0, w, h).data, w, h)
    return true
  }

  // --- The ways of the browser to decode ---

  var AVC_WEBCODECS_SOFTWARE = 0
  var AVC_WEBCODECS = 1
  var AVC_VIDEO = 2
  var AVC_NONE = 3

  // The first one worth trying: the page finds out with its first video.
  var avc_firstWay = AVC_WEBCODECS_SOFTWARE

  function avc_nothing() {
    // For the promises whose answer does not matter.
  }

  function avc_HasWay(way) {
    if (typeof window === "undefined") {
      return way === AVC_NONE
    }
    if (way === AVC_WEBCODECS_SOFTWARE || way === AVC_WEBCODECS) {
      return !!(window["VideoDecoder"] && window["EncodedVideoChunk"])
    }
    if (way === AVC_VIDEO) {
      return !!(
        typeof document !== "undefined" &&
        document.createElement &&
        window["HTMLVideoElement"] &&
        window["URL"] &&
        window["Blob"]
      )
    }
    return true
  }

  function avc_CodecName(sps) {
    var v = (sps.profile << 16) | (sps.compat << 8) | sps.level
    return "avc1." + ("00000" + v.toString(16)).slice(-6)
  }

  // An access unit for the browser: without SEI, and with the parameter sets
  // where decoding can start.
  function AvcUnit(index, key, nals, picture) {
    this.index = index
    this.key = key
    this.nals = nals
    this.poc = picture ? picture.poc : 0
    this.time = 0
  }

  AvcUnit.prototype.AnnexB = function () {
    var size = 0
    var i
    var out
    for (i = 0; i < this.nals.length; i++) {
      size += 4 + this.nals[i].length
    }
    out = new Uint8Array(size)
    size = 0
    for (i = 0; i < this.nals.length; i++) {
      out[size + 3] = 1
      out.set(this.nals[i], size + 4)
      size += 4 + this.nals[i].length
    }
    return out
  }

  // --- WebCodecs ---

  function AvcWebCodecs(stream, sps, software) {
    var self = this
    var config = {
      codec: avc_CodecName(sps),
      codedWidth: sps.widthMbs * 16,
      codedHeight: sps.heightMbs * 16,
      optimizeForLatency: true,
    }
    this.stream = stream
    this.closed = false
    if (software) {
      // The pixels are wanted in memory: a decoder in the graphics card would
      // only have to give them back.
      config["hardwareAcceleration"] = "prefer-software"
    }
    this.decoder = new window["VideoDecoder"]({
      output: function (frame) {
        self.Output(frame)
      },
      error: function (e) {
        if (!self.closed) {
          self.closed = true
          self.stream.WayFailed(String(e))
        }
      },
    })
    this.decoder["configure"](config)
  }

  AvcWebCodecs.prototype.Decode = function (unit) {
    this.decoder["decode"](
      new window["EncodedVideoChunk"]({
        type: unit.key ? "key" : "delta",
        timestamp: unit.index,
        data: unit.AnnexB(),
      })
    )
  }

  // Makes it give all that it has. After this it only takes a key picture.
  AvcWebCodecs.prototype.Drain = function () {
    this.decoder["flush"]()["then"](avc_nothing, avc_nothing)
    return true
  }

  AvcWebCodecs.prototype.Close = function () {
    this.closed = true
    if (this.decoder["state"] !== "closed") {
      this.decoder["close"]()
    }
  }

  AvcWebCodecs.prototype.Output = function (frame) {
    var picture = this.closed ? null : this.stream.pending[frame["timestamp"]]
    var rect = frame["visibleRect"]
    var format = frame["format"]
    var self = this
    var luma
    var width2
    var layout
    var buffer
    if (!picture) {
      frame["close"]()
      return
    }
    this.stream.Works()
    luma = picture.width * picture.height
    width2 = picture.width >> 1
    // JS: of the two ways to get the pixels, this gives the planes as they are,
    // and it does not wait for the graphics card. It is a promise.
    if (
      frame["copyTo"] &&
      rect &&
      rect["width"] === picture.width &&
      rect["height"] === picture.height &&
      (format === "I420" || format === "NV12")
    ) {
      layout =
        format === "NV12"
          ? [
              { offset: 0, stride: picture.width },
              { offset: luma, stride: picture.width },
            ]
          : [
              { offset: 0, stride: picture.width },
              { offset: luma, stride: width2 },
              { offset: luma + (luma >> 2), stride: width2 },
            ]
      buffer = this.stream.Buffer(luma + (luma >> 1))
      frame["copyTo"](buffer, { layout: layout })["then"](
        function () {
          frame["close"]()
          if (picture.ready) {
            return
          }
          if (format === "NV12") {
            picture.SetPlanes(
              buffer,
              0,
              picture.width,
              luma,
              luma + 1,
              picture.width,
              2
            )
          } else {
            picture.SetPlanes(
              buffer,
              0,
              picture.width,
              luma,
              luma + (luma >> 2),
              width2,
              1
            )
          }
        },
        function () {
          self.Draw(frame, picture)
        }
      )
      return
    }
    this.Draw(frame, picture)
  }

  AvcWebCodecs.prototype.Draw = function (frame, picture) {
    if (!picture.ready && !picture.SetImage(frame)) {
      picture.Fail()
    }
    frame["close"]()
  }

  // --- MP4, for the <video> ---

  var MP4_TIMESCALE = 90000
  var MP4_FRAME = 3003

  function mp4_Concat(parts) {
    var size = 0
    var i
    var out
    for (i = 0; i < parts.length; i++) {
      size += parts[i].length
    }
    out = new Uint8Array(size)
    size = 0
    for (i = 0; i < parts.length; i++) {
      out.set(parts[i], size)
      size += parts[i].length
    }
    return out
  }

  function mp4_U32(list) {
    var out = new Uint8Array(list.length * 4)
    var i
    for (i = 0; i < list.length; i++) {
      out[i * 4] = list[i] >>> 24
      out[i * 4 + 1] = list[i] >>> 16
      out[i * 4 + 2] = list[i] >>> 8
      out[i * 4 + 3] = list[i]
    }
    return out
  }

  function mp4_Text(text) {
    var out = new Uint8Array(text.length)
    var i
    for (i = 0; i < text.length; i++) {
      out[i] = text.charCodeAt(i)
    }
    return out
  }

  // A box: its type and its parts (lists of 32-bit words, or bytes).
  function mp4_Box(type, parts) {
    var list = [null, mp4_Text(type)]
    var size = 8
    var i
    var part
    for (i = 0; i < parts.length; i++) {
      part = parts[i] instanceof Uint8Array ? parts[i] : mp4_U32(parts[i])
      size += part.length
      list.push(part)
    }
    list[0] = mp4_U32([size])
    return mp4_Concat(list)
  }

  function mp4_Init(sps, spsNal, ppsNals) {
    var size = (sps.width << 16) | sps.height
    var matrix = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000]
    var avcc = [
      new Uint8Array([
        1,
        sps.profile,
        sps.compat,
        sps.level,
        0xff,
        0xe1,
        spsNal.length >> 8,
        spsNal.length & 255,
      ]),
      spsNal,
      new Uint8Array([ppsNals.length]),
    ]
    var i
    var entry
    var table
    for (i = 0; i < ppsNals.length; i++) {
      avcc.push(
        new Uint8Array([ppsNals[i].length >> 8, ppsNals[i].length & 255]),
        ppsNals[i]
      )
    }
    entry = mp4_Box("avc1", [
      [0, 1, 0, 0, 0, 0, size, 0x480000, 0x480000, 0, 0x10000],
      new Uint8Array(30),
      new Uint8Array([0, 24, 255, 255]),
      mp4_Box("avcC", avcc),
      mp4_Box("colr", [
        mp4_Text("nclx"),
        new Uint8Array([0, 6, 0, 6, 0, 6, 0]),
      ]),
    ])
    table = mp4_Box("stbl", [
      mp4_Box("stsd", [[0, 1], entry]),
      mp4_Box("stts", [[0, 0]]),
      mp4_Box("stsc", [[0, 0]]),
      mp4_Box("stsz", [[0, 0, 0]]),
      mp4_Box("stco", [[0, 0]]),
    ])
    return mp4_Concat([
      mp4_Box("ftyp", [
        mp4_Text("isom"),
        [512],
        mp4_Text("isomiso5iso6avc1mp41"),
      ]),
      mp4_Box("moov", [
        mp4_Box("mvhd", [
          [0, 0, 0, MP4_TIMESCALE, 0, 0x10000, 0x1000000, 0, 0],
          matrix,
          [0, 0, 0, 0, 0, 0, 2],
        ]),
        mp4_Box("trak", [
          mp4_Box("tkhd", [
            [3, 0, 0, 1, 0, 0, 0, 0, 0, 0],
            matrix,
            [sps.width << 16, sps.height << 16],
          ]),
          mp4_Box("mdia", [
            mp4_Box("mdhd", [[0, 0, 0, MP4_TIMESCALE, 0, 0x55c40000]]),
            mp4_Box("hdlr", [
              [0, 0],
              mp4_Text("vide"),
              [0, 0, 0],
              new Uint8Array(1),
            ]),
            mp4_Box("minf", [
              mp4_Box("vmhd", [[1, 0, 0]]),
              mp4_Box("dinf", [
                mp4_Box("dref", [[0, 1], mp4_Box("url ", [[1]])]),
              ]),
              table,
            ]),
          ]),
        ]),
        mp4_Box("mvex", [mp4_Box("trex", [[0, 1, 1, 0, 0, 0]])]),
      ]),
    ])
  }

  // One access unit. decodeTime, duration and unit.time (when it is shown) are
  // in ticks.
  function mp4_Fragment(unit, number, decodeTime, duration) {
    var parts = []
    var size = 0
    var i
    var moof
    for (i = 0; i < unit.nals.length; i++) {
      parts.push(mp4_U32([unit.nals[i].length]), unit.nals[i])
      size += 4 + unit.nals[i].length
    }
    function build(offset) {
      return mp4_Box("moof", [
        mp4_Box("mfhd", [[0, number]]),
        mp4_Box("traf", [
          mp4_Box("tfhd", [[0x020000, 1]]),
          mp4_Box("tfdt", [
            [0x01000000, hi32(decodeTime), lo32(decodeTime)],
          ]),
          mp4_Box("trun", [
            [
              0x01000f01,
              1,
              offset,
              duration,
              size,
              unit.key ? 0x02000000 : 0x01010000,
              unit.time - decodeTime,
            ],
          ]),
        ]),
      ])
    }
    moof = build(0)
    moof = build(moof.length + 8)
    return mp4_Concat([moof, mp4_Box("mdat", [mp4_Concat(parts)])])
  }

  // --- A <video>, for the browsers without WebCodecs ---
  //
  // Each access unit is a fragment of an MP4, and to get a picture the <video>
  // seeks to its time. Never played: it makes no sound, and it has none.
  function AvcVideoElement(stream, sps) {
    var self = this
    this.stream = stream
    this.sps = sps
    this.closed = false
    this.video = document.createElement("video")
    this.video.muted = true
    this.video.setAttribute("muted", "")
    this.video.setAttribute("playsinline", "")
    this.video.preload = "auto"
    this.count = 0 // access units so far
    this.keyTime = 0
    this.init = null
    this.waiting = [] // pictures to get: [index, time]
    this.seeking = null
    this.url = ""
    this.queue = [] // for the source buffer
    this.buffer = null
    // For the whole file: since the last key picture, or the one before if some
    // of its pictures are still to be got.
    this.units = []
    this.lastKey = 0
    this.loaded = 0
    this.source = null
    this.onSeeked = function () {
      self.Seeked()
    }
    this.video.addEventListener("seeked", this.onSeeked)
    this.video.addEventListener("loadeddata", function () {
      self.Next()
    })
    this.video.addEventListener("error", function () {
      self.Failed("the <video> can not play it")
    })
    this.media = window["ManagedMediaSource"] || window["MediaSource"]
    this.type = 'video/mp4; codecs="' + avc_CodecName(sps) + '"'
    if (this.media && this.media["isTypeSupported"](this.type)) {
      this.source = new this.media()
      if (window["ManagedMediaSource"]) {
        this.video["disableRemotePlayback"] = true
      }
      this.url = window["URL"].createObjectURL(this.source)
      this.source.addEventListener("sourceopen", function () {
        if (!self.buffer && !self.closed) {
          self.buffer = self.source["addSourceBuffer"](self.type)
          self.buffer.addEventListener("updateend", function () {
            self.Append()
          })
          self.Append()
        }
      })
      this.video.src = this.url
    }
  }

  AvcVideoElement.prototype.Failed = function (text) {
    if (!this.closed) {
      this.Close()
      this.stream.WayFailed(text)
    }
  }

  AvcVideoElement.prototype.Decode = function (unit) {
    var decodeTime = this.count * MP4_FRAME
    if (unit.key) {
      this.keyTime = decodeTime
      this.units = this.waiting.length ? this.units.slice(this.lastKey) : []
      this.lastKey = this.units.length
      if (!this.init) {
        this.init = mp4_Init(
          this.sps,
          unit.nals[0],
          unit.nals.filter(function (nal) {
            return (nal[0] & 31) === 8
          })
        )
        this.queue.push(this.init)
      }
    }
    unit.time = decodeTime
    if (this.stream.reorder) {
      // The order of showing counts in fields.
      unit.time =
        this.keyTime + ((unit.poc >> 1) + this.stream.reorder) * MP4_FRAME
    }
    this.count++
    if (this.stream.pending[unit.index]) {
      this.waiting.push([unit.index, unit.time])
      this.waiting.sort(function (a, b) {
        return a[1] - b[1]
      })
    }
    if (this.source) {
      this.queue.push(mp4_Fragment(unit, this.count, decodeTime, MP4_FRAME))
      this.Append()
    } else {
      this.units.push(unit)
      this.Next()
    }
  }

  AvcVideoElement.prototype.Append = function () {
    var b = this.buffer
    var end
    if (this.closed || !b || b["updating"] || this.seeking) {
      return
    }
    try {
      if (this.queue.length) {
        b["appendBuffer"](mp4_Concat(this.queue))
        this.queue = []
        return
      }
      // What is behind is not needed.
      end = this.video.currentTime - 20
      if (b["buffered"].length && b["buffered"].start(0) < end - 10) {
        b["remove"](0, end)
        return
      }
      if (this.source["readyState"] === "open") {
        // Otherwise the last pictures wait for more data.
        this.source["endOfStream"]()
      }
    } catch (e) {
      this.Failed(String(e))
      return
    }
    this.Next()
  }

  AvcVideoElement.prototype.File = function () {
    var parts = [this.init]
    var n = this.units.length
    var first = this.count - n
    var last = 0
    var i
    for (i = 0; i < n; i++) {
      last = Math.max(last, this.units[i].time)
    }
    for (i = 0; i < n; i++) {
      // The last one is long: a seek does not go beyond the duration, which the
      // browser only estimates.
      parts.push(
        mp4_Fragment(
          this.units[i],
          first + i + 1,
          (first + i) * MP4_FRAME,
          this.units[i].time === last ? MP4_FRAME * 30 : MP4_FRAME
        )
      )
    }
    return new window["Blob"](parts, { type: "video/mp4" })
  }

  // Goes for the next picture that somebody will want.
  AvcVideoElement.prototype.Next = function () {
    var self = this
    if (this.closed || this.seeking) {
      return
    }
    while (this.waiting.length && !this.stream.pending[this.waiting[0][0]]) {
      this.waiting.shift()
    }
    if (!this.waiting.length) {
      return
    }
    if (this.source) {
      if (this.queue.length || !this.buffer || this.buffer["updating"]) {
        this.Append()
        return
      }
    } else if (this.loaded !== this.count) {
      // Without MediaSource, a new file each time that there is more.
      this.loaded = this.count
      if (this.url) {
        window["URL"].revokeObjectURL(this.url)
      }
      this.url = window["URL"].createObjectURL(this.File())
      this.video.src = this.url
      return
    }
    if (this.video.readyState < 1) {
      return
    }
    this.seeking = this.waiting.shift()
    setTimeout(function () {
      if (!self.closed && self.seeking) {
        self.video.currentTime =
          (self.seeking[1] + MP4_FRAME / 2) / MP4_TIMESCALE
      }
    }, 0)
  }

  AvcVideoElement.prototype.Seeked = function () {
    var picture = this.seeking && this.stream.pending[this.seeking[0]]
    this.seeking = null
    if (this.closed) {
      return
    }
    if (picture) {
      this.stream.Works()
      if (!picture.SetImage(this.video)) {
        picture.Fail()
      }
    }
    if (!this.closed) {
      this.Append()
      this.Next()
    }
  }

  AvcVideoElement.prototype.Drain = function () {
    return false
  }

  AvcVideoElement.prototype.Close = function () {
    if (this.closed) {
      return
    }
    this.closed = true
    this.video.removeEventListener("seeked", this.onSeeked)
    this.video.removeAttribute("src")
    this.video.load()
    if (this.url) {
      window["URL"].revokeObjectURL(this.url)
    }
  }

  // --- A stream: the pictures that were asked for, and who decodes them ---

  // Pictures whose pixels are alive at the same time: those that wait to be
  // shown and those decoded ahead.
  var AVC_POOL_SIZE = 24
  // How long somebody waits before the decoder is pressed, and then left.
  var AVC_STALL_MS = 400
  var AVC_GIVE_UP_MS = 3000
  var AVC_MAX_UNITS = 600

  var avc_streams = [] // those not closed

  function AvcStream() {
    avc_streams.push(this)
    this.way = avc_firstWay
    while (!avc_HasWay(this.way)) {
      this.way++
    }
    this.decoder = null
    this.sps = null // of the decoder
    this.reorder = 0
    // Since the last IDR picture, or one before if somebody may still want a
    // picture from there, to start again.
    this.units = []
    this.needKey = false
    this.skip = false // to the next IDR picture
    this.works = false
    this.pending = {} // the pictures without pixels yet, by index
    this.last = null
    this.pool = []
    this.poolPos = 0
    this.watchers = 0
    this.timer = 0
    this.stalled = false
    this.retired = false
    this.closed = false
    this.failing = false
  }

  AvcStream.prototype.Buffer = function (size) {
    var i = this.poolPos
    this.poolPos = (i + 1) % AVC_POOL_SIZE
    if (!this.pool[i] || this.pool[i].length !== size) {
      this.pool[i] = new Uint8Array(size)
    }
    return this.pool[i]
  }

  // How many pictures the decoder has to hold back to put them in order.
  AvcStream.prototype.SetReorder = function (sps, timing) {
    var n = sps.reorder >= 0 ? sps.reorder : 3
    if (timing.picTiming && timing.keyFrame) {
      n = Math.min(n, (timing.dpbOutputDelay + 1) >> 1)
    }
    this.reorder = Math.min(n, 3)
  }

  // info is of the access unit, or of the first of the two fields; nals, of the
  // whole picture. idr tells whether one can start with it.
  AvcStream.prototype.Feed = function (picture, info, nals, parser) {
    var sps = info.sps
    var key
    var id
    var unit
    if (info.idr || this.sps === null) {
      this.SetReorder(sps, info.timing)
    }
    if (this.way === AVC_NONE || this.closed) {
      this.sps = sps
      picture.SetBlack()
      picture.ready = true
      return
    }
    if (info.idr || !this.units.length || this.units.length > AVC_MAX_UNITS) {
      key = [h264_RewriteSPS(sps, this.reorder, !info.idr)]
      for (id in parser.pps) {
        if (parser.pps[id].spsId === sps.id) {
          key.push(parser.pps[id].nal)
        }
      }
      this.units = info.idr ? this.units.slice(this.FirstNeeded()) : []
      this.skip = false
      this.sps = sps
      if (info.idr) {
        nals = key.concat(nals)
        // Any decoder can go on from here.
        this.needKey = false
      } else {
        key.push(h264_DummyPPS(sps), h264_DummyIDR(sps))
        this.units.push(new AvcUnit(-1, true, key, null))
        this.needKey = true
      }
    }
    if (this.skip) {
      picture.Fail()
      return
    }
    unit = new AvcUnit(picture.index, info.idr, nals, picture)
    this.units.push(unit)
    this.pending[picture.index] = picture
    if (!this.decoder || this.needKey) {
      this.Restart()
      return
    }
    try {
      this.decoder.Decode(unit)
    } catch (e) {
      this.WayFailed(String(e))
    }
  }

  // The position in units of the key picture from which those pending come.
  AvcStream.prototype.FirstNeeded = function () {
    var i = 0
    while (i < this.units.length && !this.pending[this.units[i].index]) {
      i++
    }
    if (i < this.units.length) {
      while (i > 0 && !this.units[i].key) {
        i--
      }
    }
    return i
  }

  // Whether a stream with other parameters can not go on with this decoder.
  AvcStream.prototype.IsOther = function (sps) {
    return (
      this.sps !== null &&
      this.sps !== sps &&
      (this.sps.width !== sps.width ||
        this.sps.height !== sps.height ||
        avc_CodecName(this.sps) !== avc_CodecName(sps))
    )
  }

  // Gives the decoder the units that it needs, with a new one if there is none.
  AvcStream.prototype.Restart = function () {
    var i
    this.needKey = false
    while (this.way < AVC_NONE) {
      try {
        if (!this.decoder) {
          this.decoder =
            this.way === AVC_VIDEO
              ? new AvcVideoElement(this, this.sps)
              : new AvcWebCodecs(
                  this,
                  this.sps,
                  this.way === AVC_WEBCODECS_SOFTWARE
                )
        }
        for (i = 0; i < this.units.length; i++) {
          this.decoder.Decode(this.units[i])
        }
        return
      } catch (e) {
        WARN_LOG("ME", "AvcStream: way %d failed: %s", this.way, String(e))
        this.CloseDecoder()
        this.NextWay()
      }
    }
    this.FailPending()
  }

  AvcStream.prototype.NextWay = function () {
    do {
      this.way++
    } while (!avc_HasWay(this.way))
    this.works = false
  }

  // A picture came out.
  AvcStream.prototype.Works = function () {
    this.stalled = false
    if (!this.works) {
      this.works = true
      avc_firstWay = Math.max(avc_firstWay, this.way)
    }
  }

  // The decoder stopped with an error, or does not answer.
  AvcStream.prototype.WayFailed = function (text) {
    WARN_LOG("ME", "AvcStream: way %d failed: %s", this.way, text)
    this.CloseDecoder()
    if (this.closed) {
      return
    }
    if (!this.works) {
      this.NextWay()
      this.Restart()
      return
    }
    // It did work: an access unit is wrong, or the browser took the decoder away
    // for being idle, when nothing is lost.
    this.DropUnit()
  }

  // Goes on without the oldest access unit that gave no picture.
  AvcStream.prototype.DropUnit = function () {
    var i = 0
    var n = 1
    var picture
    while (i < this.units.length && !this.pending[this.units[i].index]) {
      i++
    }
    if (i === this.units.length) {
      // Nobody can give those that are pending, if there are.
      this.FailPending()
      return
    }
    if (this.units[i].key) {
      // Nor those made from it.
      while (i + n < this.units.length && !this.units[i + n].key) {
        n++
      }
      this.skip = i + n === this.units.length
    }
    while (n--) {
      picture = this.pending[this.units[i].index]
      this.units.splice(i, 1)
      if (picture) {
        picture.Fail()
      }
    }
    if (!this.decoder && !this.closed && !this.skip) {
      this.Restart()
    }
  }

  AvcStream.prototype.FailPending = function () {
    var list = []
    var id
    var i
    for (id in this.pending) {
      list.push(this.pending[id])
    }
    for (i = 0; i < list.length; i++) {
      list[i].Fail()
    }
    return list.length
  }

  AvcStream.prototype.Forget = function (picture) {
    delete this.pending[picture.index]
    if (this.retired) {
      this.Retire()
    }
  }

  // Makes the decoder give all that it holds.
  AvcStream.prototype.Drain = function () {
    if (this.decoder && !this.needKey) {
      try {
        this.needKey = this.decoder.Drain()
      } catch (e) {
        this.WayFailed(String(e))
      }
    }
  }

  AvcStream.prototype.SetTimer = function (ms) {
    var self = this
    this.timer = setTimeout(function () {
      self.timer = 0
      if (!self.watchers) {
        self.stalled = false
        if (self.retired) {
          self.Close()
        }
      } else if (document["hidden"]) {
        // Browsers slow down the pages that nobody sees: it is not the decoder.
        self.SetTimer(AVC_STALL_MS)
      } else if (!self.stalled) {
        self.stalled = true
        self.Drain()
        self.SetTimer(AVC_GIVE_UP_MS)
      } else {
        self.stalled = false
        self.WayFailed("no answer")
        if (self.watchers && !self.timer) {
          self.SetTimer(AVC_STALL_MS)
        }
      }
    }, ms)
  }

  // The emulation waits for a picture of this stream.
  AvcStream.prototype.Watch = function () {
    this.watchers++
    if (this.closed) {
      this.FailLater()
    } else if (!this.timer) {
      this.stalled = false
      this.SetTimer(AVC_STALL_MS)
    }
  }

  AvcStream.prototype.FailLater = function () {
    var self = this
    setTimeout(function () {
      self.FailPending()
    }, 0)
  }

  AvcStream.prototype.Unwatch = function () {
    this.watchers--
  }

  AvcStream.prototype.CloseDecoder = function () {
    if (this.decoder) {
      try {
        this.decoder.Close()
      } catch (e) {
        // It was closed already.
      }
      this.decoder = null
    }
  }

  // No more access units: it closes when it has given its pictures, or soon if
  // nobody waits for them.
  AvcStream.prototype.Retire = function () {
    var id
    for (id in this.pending) {
      if (!this.retired) {
        this.retired = true
        this.Drain()
        if (!this.timer && !this.closed) {
          this.SetTimer(AVC_STALL_MS)
        }
      }
      return
    }
    this.retired = true
    this.Close()
  }

  AvcStream.prototype.Close = function () {
    var i = avc_streams.indexOf(this)
    if (i >= 0) {
      avc_streams.splice(i, 1)
    }
    this.closed = true
    this.CloseDecoder()
    this.units = []
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = 0
    }
    if (!this.failing) {
      this.failing = true
      this.FailPending()
    }
  }

  // Nobody waits any more, whoever it was.
  function AvcDecoder_Shutdown() {
    while (avc_streams.length) {
      avc_streams[0].Close()
    }
  }

  // --- Core/HW/AvcDecoder.cpp ---
  //
  // When the PSP's decoder hands a picture back.
  //
  // Measured in pspautotests video/mp4/avchold and video/mpeg/decodeend, on
  // streams that differ only in their headers. The decoder follows the output
  // process of the H.264 standard (Annex C):
  //
  // - A stream with HRD parameters and picture timing SEI gets each picture
  //   output dpb_output_delay after its access unit is removed from the coded
  //   picture buffer - one decode call per access unit. Sony's encoder writes
  //   these: its 30fps movies, without B-frames, come out a call late.
  // - Any other stream is "bumped" out of a picture buffer three frames deep,
  //   whatever the stream says it needs. So a stream without B-frames comes out
  //   three calls late.
  //
  // sceMpegAvcDecodeStop then hands back what is left. Streams with more than
  // three reference frames are refused (0x80628002).
  function AvcDecoder() {
    this.stream = null
    this.Flush()
  }

  // Throws away any decoder state, for a seek or a new stream.
  AvcDecoder.prototype.Flush = function () {
    if (this.stream) {
      this.stream.Retire()
    }
    this.stream = new AvcStream()
    this.parser = new H264Parser()
    this.pictures = [] // those of the last call, in the order of showing
    this.decoded = [] // those not handed back yet, in that order
    this.outputTicks = {}
    this.timings = {}
    this.started = false
    this.field = null // the first of a pair
    this.fed = null // the picture that the last Feed completed
    this.frame = null // of Decode
    this.refs = 0
    this.width = 0
    this.height = 0
    this.framerateNum = 0
    this.framerateDen = 0
    this.lastTiming = new AvcTiming()
    this.bufferingTick = 0
    this.lastRemovalTick = 0
    this.removalStep = 2
    this.firstTiming = true
    this.nextIndex = 0
    this.released = 0
  }

  // JS: the destructor.
  AvcDecoder.prototype.Close = function () {
    this.stream.Close()
    this.pictures = []
    this.decoded = []
  }

  AvcDecoder.prototype.Queue = function (picture) {
    var i = this.decoded.length
    while (i > 0 && this.decoded[i - 1].order > picture.order) {
      i--
    }
    this.decoded.splice(i, 0, picture)
    this.fed = picture
  }

  // Gives an access unit to the browser, and its picture to decoded. Returns
  // its headers, or null when there is no picture in it.
  AvcDecoder.prototype.Feed = function (data, index) {
    var info = this.parser.Parse(data)
    var first = this.field
    var picture
    var den
    var num
    var t
    this.field = null
    this.fed = null
    if (!info) {
      return null
    }
    if (this.stream.IsOther(info.sps)) {
      // Another movie in the same stream. The one before gives what it holds.
      this.stream.Retire()
      this.stream = new AvcStream()
    }
    this.refs = info.sps.refs
    this.width = info.sps.width
    this.height = info.sps.height
    if (info.sps.timeScale && info.sps.numUnitsInTick) {
      num = info.sps.timeScale
      den = info.sps.numUnitsInTick * 2
      this.framerateNum = num
      this.framerateDen = den
      while (den) {
        t = num % den
        num = den
        den = t
      }
      this.framerateNum /= num
      this.framerateDen /= num
    }
    if (!this.started) {
      // Those before the first picture that stands alone have nothing to be
      // made from.
      if (!info.idr && !info.intra && !info.timing.keyFrame) {
        return info
      }
      this.started = true
    }
    if (info.field) {
      if (first && first.info.field === 3 - info.field) {
        first.picture.order = Math.min(first.picture.order, info.order)
        this.stream.Feed(
          first.picture,
          first.info,
          first.info.nals.concat(info.nals),
          this.parser
        )
        this.Queue(first.picture)
      } else {
        this.field = {
          info: info,
          picture: new AvcPicture(this.stream, index, info),
        }
      }
      return info
    }
    picture = new AvcPicture(this.stream, index, info)
    this.stream.Feed(picture, info, info.nals, this.parser)
    this.Queue(picture)
    return info
  }

  // How many pictures are held back to put them in order.
  AvcDecoder.prototype.Delay = function () {
    return this.stream.reorder
  }

  // Decodes one access unit. Returns true when a picture came out (in frame).
  AvcDecoder.prototype.Decode = function (data) {
    this.frame = null
    if (!data || !data.length) {
      return false
    }
    this.Feed(data, this.nextIndex++)
    if (this.decoded.length > this.Delay()) {
      this.frame = this.decoded.shift()
    }
    return this.frame !== null
  }

  AvcDecoder.prototype.HasFrame = function () {
    return this.frame !== null
  }

  AvcDecoder.prototype.Release = function () {
    var picture = this.decoded.shift()
    var index = picture.index
    var second = this.timings[index + 1]
    var ps = picture.timing.picStruct
    delete this.outputTicks[index]
    delete this.timings[index]
    this.released++
    // The second field of a pair is the next unit in decode order.
    if ((ps === 1 || ps === 2) && second && second.picStruct === 3 - ps) {
      picture.fieldPair = true
      picture.secondField = second
      delete this.timings[index + 1]
      delete this.outputTicks[index + 1]
    }
    this.pictures.push(picture)
  }

  // Decodes one access unit and returns how many pictures the PSP's decoder
  // hands back for it, which are then in pictures. -1 for a stream that it
  // refuses.
  AvcDecoder.prototype.DecodePictures = function (data) {
    var index
    var info
    var timing
    var timed
    var removalTick = 0
    var front
    this.pictures = []
    if (!data || !data.length) {
      return 0
    }
    index = this.nextIndex++
    info = this.Feed(data, index)
    timing = info ? info.timing : new AvcTiming()
    timed = timing.picTiming
    if (timed) {
      // In clock ticks from the first buffering period.
      if (timing.bufferingPeriod) {
        if (this.firstTiming) {
          this.bufferingTick = 0
        } else if (timing.cpbRemovalDelay > 0) {
          this.bufferingTick += timing.cpbRemovalDelay
        } else {
          // A new stream fed in without a flush (Burnout Legends' intro movies)
          // starts its clock over. Carry on from the last access unit, or every
          // picture after this one waits until the new clock catches up.
          this.bufferingTick = this.lastRemovalTick + this.removalStep
        }
        removalTick = this.bufferingTick
      } else {
        removalTick = this.bufferingTick + timing.cpbRemovalDelay
      }
      if (!this.firstTiming && removalTick > this.lastRemovalTick) {
        this.removalStep = removalTick - this.lastRemovalTick
      }
      this.lastRemovalTick = removalTick
      this.firstTiming = false
      this.outputTicks[index] = removalTick + timing.dpbOutputDelay
    }
    this.lastTiming = timing
    this.timings[index] = timing
    if (this.refs > 3) {
      this.decoded = []
      return -1
    }
    if (timed) {
      // Everything whose time has come, in display order - including this
      // picture, if its delay is zero.
      while (this.decoded.length) {
        front = this.outputTicks[this.decoded[0].index]
        if (front !== undefined && front > removalTick) {
          break
        }
        this.Release()
      }
    } else {
      // The buffer holds three pictures.
      while (this.decoded.length && this.nextIndex - this.released > 3) {
        this.Release()
      }
    }
    return this.pictures.length
  }

  // The end of the stream: hands back everything the decoder still holds.
  AvcDecoder.prototype.StopPictures = function () {
    this.pictures = []
    this.stream.Drain()
    while (this.decoded.length) {
      this.Release()
    }
    return this.pictures.length
  }
