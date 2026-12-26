  // Core/Util/PPGeDraw.cpp, Core/Util/PPGeDraw.h, the PPGe part of
  // Core/MemMap.h, Common/Data/Text/WrapText.cpp and the parts of
  // Common/Render/Text/draw_text.cpp that PPGe uses: the drawing of the system
  // dialogs, with display lists of the GE in the memory of the kernel.
  //
  // JS: the font atlas of PPSSPP (assets/ppge_atlas.zim) is not here. PPSSPP
  // itself only takes the letters from it when there is no text drawer of the
  // system: with one, each string is an image of 4 bits per pixel in the memory
  // of the kernel. The text drawer here is a 2D canvas. What is left of the
  // atlas are the shapes of the four buttons, drawn at the first dialog.
  // PPGe_GetAtlasBytes(offset, size) reads it; it is also at its fake address
  // (0x03000000, outside of the memory of the PSP) in the heap, so whoever
  // textures from there with HEAPU8 needs nothing special.
  // In Node there is no canvas: text measures 0 and is not drawn, as in PPSSPP
  // without its atlas, and the dialogs go on.
  var PPGE_ATLAS_FAKE_ADDRESS = 0x03000000
  // The size of the atlas, or 0 when PPGe isn't initialized.
  var g_ppgeAtlasFakeSize = 0

  function IsPPGEAtlasFakeAddress(addr) {
    addr = addr >>> 0
    return (
      addr >= PPGE_ATLAS_FAKE_ADDRESS &&
      addr < PPGE_ATLAS_FAKE_ADDRESS + g_ppgeAtlasFakeSize
    )
  }

  // enum class PPGeAlign
  var PPGeAlign_BOX_LEFT = 0x00
  var PPGeAlign_BOX_RIGHT = 0x01
  var PPGeAlign_BOX_HCENTER = 0x02
  var PPGeAlign_BOX_TOP = 0x00
  var PPGeAlign_BOX_BOTTOM = 0x10
  var PPGeAlign_BOX_VCENTER = 0x20
  var PPGeAlign_BOX_CENTER = 0x22

  var PPGE_LINE_NONE = 0
  var PPGE_LINE_USE_ELLIPSIS = 1 // use ellipses in too long words
  var PPGE_LINE_WRAP_WORD = 2
  var PPGE_LINE_WRAP_CHAR = 4

  function PPGeStyle(align, scale, color) {
    this.align = align === undefined ? PPGeAlign_BOX_LEFT : align
    this.scale = scale === undefined ? 1 : scale
    this.color = color === undefined ? 0xffffffff : color
    this.hasShadow = false
    this.shadowColor = 0x80000000
  }

  function PPGeImageStyle(color) {
    this.color = color === undefined ? 0xffffffff : color
  }

  var ppge_listArgs = 0
  var ppge_listArgsSize = 16
  var ppge_savedContextPtr = 0
  var ppge_savedContextSize = 512 * 4

  // Display list writer
  var ppge_dlPtr = 0
  var ppge_dlWritePtr = 0
  var ppge_dlSize = 0x10000 // should be enough for a frame of gui...

  var ppge_dataPtr = 0
  var ppge_dataWritePtr = 0
  var ppge_dataSize = 0x10000 // should be enough for a frame of gui...

  var ppge_palette = 0
  var ppge_paletteSize = 32

  // Vertex collector
  var ppge_vertexStart = 0
  var ppge_vertexCount = 0

  // The atlas: four cells of 32x32.
  var ppge_atlasWidth = 128
  var ppge_atlasHeight = 32
  var ppge_atlasReady = false
  var ppge_atlasImages = {
    I_CROSS: { u1: 0, v1: 0, u2: 0.25, v2: 1, w: 32, h: 32 },
    I_CIRCLE: { u1: 0.25, v1: 0, u2: 0.5, v2: 1, w: 32, h: 32 },
    I_SQUARE: { u1: 0.5, v1: 0, u2: 0.75, v2: 1, w: 32, h: 32 },
    I_TRIANGLE: { u1: 0.75, v1: 0, u2: 1, v2: 1, w: 32, h: 32 },
  }

  // JS: gpuStats.totals.numFlips, counted by PPGeNotifyFrame.
  var ppge_numFlips = 0

  // --- The text drawer ---

  // PPSSPP asks for 18 points, 23 or 24 pixels depending on the system.
  var ppge_fontPixels = 23
  var ppge_fontLine = 27
  var ppge_fontBase = 21
  var ppge_font =
    ppge_fontPixels +
    'px "Roboto SemiCondensed", Roboto, "Helvetica Neue", Helvetica, Arial, "Hiragino Sans", ' +
    '"Yu Gothic", "Noto Sans CJK JP", sans-serif'
  // JS: PPSSPP brings its font, Roboto SemiCondensed, and here it is whatever the
  // computer has, that is often wider. ppge_FONT_SAMPLE is ppge_FONT_SAMPLE_WIDTH
  // wide in Roboto SemiCondensed: a wider font is narrowed to that, so that the
  // lines break in the same places.
  var ppge_FONT_SAMPLE = "The quick brown fox jumps over the lazy dog 0123456789"
  var ppge_FONT_SAMPLE_WIDTH = 556.1
  var ppge_fontStretch = 1
  var PPGE_MAX_TEXT_LENGTH = 4096

  var ppge_textDrawerInited = false
  var ppge_textCanvas = null
  var ppge_textContext = null
  var ppge_textDrawerImages = {} // key: { ptr, bmWidth, bmHeight, width, height, lastUsedFrame }
  var ppge_sizeCache = {}
  var ppge_sizeCacheCount = 0

  function ppge_Context2D(canvas) {
    return (
      canvas.getContext("2d", { willReadFrequently: true }) ||
      canvas.getContext("2d")
    )
  }

  function ppge_HasTextDrawer() {
    if (ppge_textDrawerInited) {
      return ppge_textContext !== null
    }
    if (typeof document !== "undefined") {
      ppge_textCanvas = document.createElement("canvas")
      if (ppge_textCanvas.getContext) {
        ppge_textContext = ppge_Context2D(ppge_textCanvas)
        ppge_textContext.font = ppge_font
        ppge_fontStretch = Math.min(
          1,
          ppge_FONT_SAMPLE_WIDTH / ppge_textContext.measureText(ppge_FONT_SAMPLE).width
        )
      }
    }
    ppge_textDrawerInited = true
    return ppge_textContext !== null
  }

  // TextDrawer::MeasureString, before the scale. Returns the cached entry.
  function ppge_MeasureUnscaled(str) {
    var key = "s" + str
    var entry = ppge_sizeCache[key]
    var lines
    var w
    var i
    if (entry) {
      return entry
    }
    if (ppge_sizeCacheCount > 2000) {
      ppge_sizeCache = {}
      ppge_sizeCacheCount = 0
    }
    lines = str.split("\n")
    w = 0
    for (i = 0; i < lines.length; i++) {
      if (lines[i]) {
        w = Math.max(w, ppge_textContext.measureText(lines[i]).width)
      }
    }
    entry = {
      width: str ? Math.ceil(w * ppge_fontStretch) : 0,
      height: str ? lines.length * ppge_fontLine : 0,
    }
    ppge_sizeCache[key] = entry
    ppge_sizeCacheCount++
    return entry
  }

  // Common/Data/Text/WrapText.cpp. Indices are of UTF-16 units, not bytes.
  var PPGE_FLAG_WRAP_TEXT = 1
  var PPGE_FLAG_ELLIPSIZE_TEXT = 2

  function WordWrapper(str, scale, maxW, flags) {
    this.str_ = str
    this.scale_ = scale
    this.maxW_ = maxW
    this.flags_ = flags
    this.out_ = ""
    // Index of last output / start of current word.
    this.lastIndex_ = 0
    // Ideal place to put an ellipsis if we run out of space.
    this.lastEllipsisIndex_ = -1
    this.lastLineStart_ = 0
    // Last character written to out_.
    this.lastChar_ = 0
    // Position the current word starts at.
    this.x_ = 0
    // Most recent width of word since last index.
    this.wordWidth_ = 0
    // Width of "..." when flag is set, zero otherwise.
    this.ellipsisWidth_ = 0
    // Force the next word to cut partially and wrap.
    this.forceEarlyWrap_ = false
    // Skip all characters until the next newline.
    this.scanForNewline_ = false
    // Skip the next word, replaced with ellipsis.
    this.skipNextWord_ = false
  }

  // The character at an index, and its length in units.
  function ppge_CharAt(s, i) {
    var c = s.charCodeAt(i)
    var d
    if (c >= 0xd800 && c < 0xdc00 && i + 1 < s.length) {
      d = s.charCodeAt(i + 1)
      if (d >= 0xdc00 && d < 0xe000) {
        return ((c - 0xd800) << 10) + (d - 0xdc00) + 0x10000
      }
    }
    return c
  }

  // The index of the character before i.
  function ppge_CharBack(s, i) {
    var c
    i--
    c = s.charCodeAt(i)
    if (c >= 0xdc00 && c < 0xe000 && i > 0) {
      i--
    }
    return i
  }

  function WordWrapper_IsCJK(c) {
    if (c < 0x1000) {
      return false
    }
    // CJK characters can be wrapped more freely.
    return (
      (c >= 0x1100 && c <= 0x11ff) || // Hangul Jamo.
      (c >= 0x2e80 && c <= 0x2fff) || // Kangxi Radicals etc.
      (c >= 0x3040 && c <= 0x4db5) || // Hiragana to CJK Extension A
      (c >= 0x4e00 && c <= 0x9fbb) || // CJK Unified Ideographs
      (c >= 0xac00 && c <= 0xd7af) || // Hangul Syllables
      (c >= 0xf900 && c <= 0xfad9) || // CJK Compatibility Ideographs
      (c >= 0x20000 && c <= 0x2a6d6) || // CJK Unified Ideographs Extension B
      (c >= 0x2f800 && c <= 0x2fa1d) // CJK Compatibility Supplement
    )
  }

  function WordWrapper_IsPunctuation(c) {
    return (
      c === 0x2c || // ,
      c === 0x2e || // .
      c === 0x3a || // :
      c === 0x21 || // !
      c === 0x29 || // )
      c === 0x3f || // ?
      c === 0x00ad || // SOFT HYPHEN
      c === 0x3001 || // IDEOGRAPHIC COMMA
      c === 0x3002 || // IDEOGRAPHIC FULL STOP
      c === 0x06d4 || // ARABIC FULL STOP
      c === 0xff01 || // FULLWIDTH EXCLAMATION MARK
      c === 0xff09 || // FULLWIDTH RIGHT PARENTHESIS
      c === 0xff1f // FULLWIDTH QUESTION MARK
    )
  }

  function WordWrapper_IsSpace(c) {
    return (
      c === 9 || c === 32 || c === 0x2002 || c === 0x2003 || c === 0x3000
    )
  }

  function WordWrapper_IsShy(c) {
    return c === 0x00ad // SOFT HYPHEN
  }

  WordWrapper.prototype.MeasureWidth = function (str) {
    return ppge_MeasureUnscaled(str).width * this.scale_
  }

  WordWrapper.prototype.Wrapped = function () {
    if (!this.out_) {
      this.Wrap()
      // Hack: Remove trailing line breaks.
      if (this.out_.charAt(this.out_.length - 1) === "\n") {
        this.out_ = this.out_.slice(0, -1)
      }
    }
    return this.out_
  }

  WordWrapper.prototype.WordFitsOnLine = function (endIndex) {
    var word
    if (this.x_ + this.wordWidth_ > this.maxW_) {
      return false
    }
    if (this.lastLineStart_ >= this.out_.length) {
      return true
    }
    // x_ was measured on a line that usually ends with a space: measure the
    // line with the word on it.
    word = this.str_.slice(this.lastIndex_, endIndex).replace(/[\n ]+$/, "")
    return (
      this.MeasureWidth(this.out_.slice(this.lastLineStart_) + word) <=
      this.maxW_
    )
  }

  WordWrapper.prototype.WrapBeforeWord = function (endIndex) {
    if (this.flags_ & PPGE_FLAG_WRAP_TEXT) {
      // A word with no width (like a hard newline) has nothing to move to the
      // next line.
      if (this.wordWidth_ > 0 && this.out_ && !this.WordFitsOnLine(endIndex)) {
        if (WordWrapper_IsShy(this.lastChar_)) {
          // Soft hyphen, replace it with a real hyphen since we wrapped at it.
          this.out_ = this.out_.slice(0, -1) + "-\n"
        } else {
          this.out_ += "\n"
        }
        this.lastChar_ = 10
        this.lastLineStart_ = this.out_.length
        this.x_ = 0
        this.forceEarlyWrap_ = false
        return true
      }
    }
    if (this.flags_ & PPGE_FLAG_ELLIPSIZE_TEXT) {
      if (
        this.x_ + this.wordWidth_ > this.maxW_ &&
        !(this.out_.length > 3 && this.out_.slice(-3) === "...")
      ) {
        this.AddEllipsis()
        this.skipNextWord_ = true
        if ((this.flags_ & PPGE_FLAG_WRAP_TEXT) === 0) {
          this.scanForNewline_ = true
        }
      }
    }
    return false
  }

  WordWrapper.prototype.AddEllipsis = function () {
    if (
      this.out_ &&
      (WordWrapper_IsSpace(this.lastChar_) || WordWrapper_IsShy(this.lastChar_))
    ) {
      this.out_ = this.out_.slice(0, ppge_CharBack(this.out_, this.out_.length))
    }
    this.out_ += "..."
    this.lastChar_ = 0x2e
    this.x_ += this.ellipsisWidth_
  }

  WordWrapper.prototype.AppendWord = function (endIndex, lastChar, addNewline) {
    var lastWordStartIndex = this.lastIndex_
    var pos
    if (this.WrapBeforeWord(endIndex)) {
      // Advance to the first non-whitespace character of the word, not to start
      // the new line with a space.
      while (
        lastWordStartIndex < endIndex &&
        WordWrapper_IsSpace(this.str_.charCodeAt(lastWordStartIndex))
      ) {
        lastWordStartIndex++
      }
    }

    this.lastEllipsisIndex_ = -1
    if (this.skipNextWord_) {
      this.lastIndex_ = endIndex
      return
    }

    // This will include the newline.
    if (this.x_ <= this.maxW_) {
      this.out_ += this.str_.slice(lastWordStartIndex, endIndex)
    } else {
      this.scanForNewline_ = true
    }
    if (addNewline && this.flags_ & PPGE_FLAG_WRAP_TEXT) {
      this.out_ += "\n"
      this.lastChar_ = 10
      this.lastLineStart_ = this.out_.length
      this.scanForNewline_ = false
      this.x_ = 0
    } else {
      // We may have appended a newline - check.
      pos = this.out_.lastIndexOf("\n")
      if (pos >= 0) {
        this.lastLineStart_ = pos + 1
      }

      if (lastChar === -1 && this.out_) {
        lastChar = ppge_CharAt(
          this.out_,
          ppge_CharBack(this.out_, this.out_.length)
        )
      }
      this.lastChar_ = lastChar

      if (this.lastLineStart_ !== this.out_.length) {
        // To account for kerning around spaces, we recalculate the entire line
        // width.
        this.x_ = this.MeasureWidth(this.out_.slice(this.lastLineStart_))
      } else {
        this.x_ = 0
      }
    }
    this.lastIndex_ = endIndex
    this.wordWidth_ = 0
  }

  WordWrapper.prototype.Wrap = function () {
    var str = this.str_
    var len = str.length
    var ellipsize = (this.flags_ & PPGE_FLAG_ELLIPSIZE_TEXT) !== 0
    var wrap = (this.flags_ & PPGE_FLAG_WRAP_TEXT) !== 0
    var i = 0
    var beforeIndex
    var afterIndex
    var c
    var newWordWidth
    var checkX
    // First, let's check if it fits as-is.
    if (this.MeasureWidth(str) <= this.maxW_) {
      this.out_ = str
      return
    }
    this.out_ = ""
    if (ellipsize) {
      this.ellipsisWidth_ = this.MeasureWidth("...")
    }

    while (i < len) {
      beforeIndex = i
      c = ppge_CharAt(str, i)
      i += c >= 0x10000 ? 2 : 1
      afterIndex = i

      // Is this a newline character, hard wrapping?
      if (c === 10) {
        if (this.skipNextWord_) {
          this.lastIndex_ = beforeIndex
          this.skipNextWord_ = false
        }
        // This will include the newline character.
        this.AppendWord(afterIndex, c, false)
        // We wrapped once, so stop forcing.
        this.forceEarlyWrap_ = false
        this.scanForNewline_ = false
        continue
      }

      if (this.scanForNewline_) {
        // We're discarding the rest of the characters until a newline (no
        // wrapping.)
        this.lastIndex_ = afterIndex
        continue
      }

      // Measure the entire word for kerning purposes.
      newWordWidth = this.MeasureWidth(str.slice(this.lastIndex_, afterIndex))

      // Is this the end of a word (space)? We'll also output up to a soft
      // hyphen.
      if (
        this.wordWidth_ > 0 &&
        (WordWrapper_IsSpace(c) || WordWrapper_IsShy(c))
      ) {
        this.AppendWord(afterIndex, c, false)
        this.skipNextWord_ = false
        continue
      }

      // We're scanning for the next word.
      if (this.skipNextWord_) {
        continue
      }

      if (ellipsize && this.wordWidth_ > 0 && this.lastEllipsisIndex_ === -1) {
        checkX = this.x_
        // If we allow wrapping, assume we'll wrap as needed.
        if (wrap && this.x_ >= this.maxW_) {
          checkX = 0
        }

        // If we can only fit an ellipsis, time to output and skip ahead.
        // Ignore x for newWordWidth, because we might wrap.
        if (
          checkX + this.wordWidth_ + this.ellipsisWidth_ <= this.maxW_ &&
          newWordWidth + this.ellipsisWidth_ > this.maxW_
        ) {
          this.lastEllipsisIndex_ = beforeIndex
          continue
        }
      }

      // Can the word fit on a line even all by itself so far?
      if (this.wordWidth_ > 0 && newWordWidth > this.maxW_) {
        // If we had a good place for an ellipsis, let's do that.
        if (this.lastEllipsisIndex_ !== -1) {
          this.AppendWord(this.lastEllipsisIndex_, -1, false)
          this.AddEllipsis()
          this.skipNextWord_ = true
          if (!wrap) {
            this.scanForNewline_ = true
          }
          continue
        }

        // Doesn't fit. Let's drop what's there so far onto its own line.
        if (
          this.x_ > 0 &&
          this.x_ + this.wordWidth_ > this.maxW_ &&
          beforeIndex > this.lastIndex_ &&
          wrap
        ) {
          // Let's put as many characters as will fit on the previous line.
          // This word can't fit on one line even, so it's going to be cut into
          // pieces anyway.
          this.forceEarlyWrap_ = true
          // Now rewind back to where the word started so we can wrap at the
          // opportune moment.
          this.wordWidth_ = 0
          i = this.lastIndex_
          continue
        }
        // Now, add the word so far (without this latest character) and break.
        this.AppendWord(beforeIndex, -1, true)
        this.forceEarlyWrap_ = false
        // The current character will be handled as part of the next word.
        continue
      }

      if (
        ellipsize &&
        this.wordWidth_ > 0 &&
        this.x_ + newWordWidth + this.ellipsisWidth_ > this.maxW_
      ) {
        if (
          !wrap &&
          this.x_ + this.wordWidth_ + this.ellipsisWidth_ <= this.maxW_
        ) {
          // Now, add the word so far (without this latest character) and show
          // the ellipsis.
          this.AppendWord(
            this.lastEllipsisIndex_ !== -1
              ? this.lastEllipsisIndex_
              : beforeIndex,
            -1,
            false
          )
          this.AddEllipsis()
          this.forceEarlyWrap_ = false
          this.skipNextWord_ = true
          this.scanForNewline_ = true
          continue
        }
      }

      this.wordWidth_ = newWordWidth

      // Is this the end of a word via punctuation / CJK?
      if (
        this.wordWidth_ > 0 &&
        (WordWrapper_IsCJK(c) ||
          WordWrapper_IsPunctuation(c) ||
          this.forceEarlyWrap_)
      ) {
        // CJK doesn't require spaces, so we treat each letter as its own word.
        this.AppendWord(afterIndex, c, false)
      }
    }

    // Now insert the rest of the string - the last word.
    this.AppendWord(len, 0, false)
  }

  function ppge_WrapString(scale, str, maxW, flags) {
    return new WordWrapper(str, scale, maxW, flags).Wrapped()
  }

  // Returns { width, height }, scaled.
  function ppge_MeasureStringRect(scale, str, maxWidth, flags) {
    var size
    str = str.slice(0, PPGE_MAX_TEXT_LENGTH)
    size = ppge_MeasureUnscaled(str)
    if (flags && size.width * scale > maxWidth) {
      size = ppge_MeasureUnscaled(ppge_WrapString(scale, str, maxWidth, flags))
    }
    return { width: size.width * scale, height: size.height * scale }
  }

  // --- PPGeDraw.cpp ---

  // only 0xFFFFFF of data is used
  function ppge_WriteCmd(cmd, data) {
    HEAP32[ppge_dlWritePtr >> 2] = (cmd << 24) | (data & 0xffffff)
    ppge_dlWritePtr += 4
  }

  function ppge_WriteCmdAddrWithBase(cmd, addr) {
    ppge_WriteCmd(GE_CMD_BASE, (addr >> 8) & 0xff0000)
    ppge_WriteCmd(cmd, addr & 0xffffff)
  }

  function ppge_BeginVertexData() {
    ppge_vertexCount = 0
    ppge_vertexStart = ppge_dataWritePtr
  }

  // struct PPGeVertex: u16 u, v; u32 color; float x, y, z
  function ppge_Vertex(x, y, u, v, tw, th, color) {
    var p = ppge_dataWritePtr
    if (p + 20 > ppge_dataPtr + ppge_dataSize) {
      return
    }
    HEAPU16[p >> 1] = u * tw
    HEAPU16[(p + 2) >> 1] = v * th
    HEAP32[(p + 4) >> 2] = color
    HEAPF32[(p + 8) >> 2] = x
    HEAPF32[(p + 12) >> 2] = y
    HEAPF32[(p + 16) >> 2] = 0
    ppge_dataWritePtr = p + 20
    ppge_vertexCount++
  }

  function ppge_EndVertexDataAndDraw(prim) {
    if (ppge_vertexCount !== 0) {
      ppge_WriteCmdAddrWithBase(GE_CMD_VADDR, ppge_vertexStart)
      ppge_WriteCmd(GE_CMD_PRIM, (prim << 16) | ppge_vertexCount)
    }
    ppge_vertexStart = 0
  }

  // Returns 0 when there is no memory.
  function __PPGeDoAlloc(size, fromTop, name) {
    var ptr = kernelMemory.Alloc(size, fromTop, name)
    // Didn't get it, try again after decimating images.
    if ((ptr | 0) === -1) {
      ppge_DecimateTextImages(4)
      PPGeImage_Decimate(4)
      ptr = kernelMemory.Alloc(size, fromTop, name)
      if ((ptr | 0) === -1) {
        return 0
      }
    }
    return ptr
  }

  function __PPGeSetupListArgs() {
    if (ppge_listArgs) {
      return
    }
    ppge_listArgs = __PPGeDoAlloc(ppge_listArgsSize, false, "PPGe List Args")
    if (ppge_listArgs) {
      Memory_Write_U32(8, ppge_listArgs)
      if (ppge_savedContextPtr === 0) {
        ppge_savedContextPtr = __PPGeDoAlloc(
          ppge_savedContextSize,
          false,
          "PPGe Saved Context"
        )
      }
      Memory_Write_U32(ppge_savedContextPtr, ppge_listArgs + 4)
    }
  }

  function __PPGeInit() {
    var i
    ppge_dlPtr = __PPGeDoAlloc(ppge_dlSize, false, "PPGe Display List")
    ppge_dataPtr = __PPGeDoAlloc(ppge_dataSize, false, "PPGe Vertex Data")
    __PPGeSetupListArgs()
    ppge_palette = __PPGeDoAlloc(
      ppge_paletteSize,
      false,
      "PPGe Texture Palette"
    )
    for (i = 0; i < 16; i++) {
      Memory_Write_U16((i << 12) | 0x0fff, ppge_palette + i * 2)
    }

    g_ppgeAtlasFakeSize = (ppge_atlasWidth * ppge_atlasHeight) / 2
    ppge_atlasReady = false
    ppge_textDrawerImages = {}
    INFO_LOG(
      "sceGe",
      "PPGe drawing library initialized. DL: %08x Data: %08x Args: %08x",
      ppge_dlPtr,
      ppge_dataPtr,
      ppge_listArgs
    )
  }

  // JS: the shapes of the buttons.
  function ppge_MakeAtlas() {
    var canvas
    var g
    var pixels
    var i
    ppge_atlasReady = true
    if (!ppge_HasTextDrawer()) {
      return
    }
    canvas = document.createElement("canvas")
    canvas.width = ppge_atlasWidth
    canvas.height = ppge_atlasHeight
    g = ppge_Context2D(canvas)
    g.strokeStyle = "#fff"
    g.lineWidth = 4
    g.lineCap = "round"
    g.lineJoin = "round"
    g.beginPath()
    g.moveTo(6, 6)
    g.lineTo(26, 26)
    g.moveTo(26, 6)
    g.lineTo(6, 26)
    g.stroke()
    g.beginPath()
    g.arc(32 + 16, 16, 12, 0, Math.PI * 2, false)
    g.stroke()
    g.strokeRect(64 + 6, 6, 20, 20)
    g.beginPath()
    g.moveTo(96 + 16, 5)
    g.lineTo(96 + 28, 25)
    g.lineTo(96 + 4, 25)
    g.closePath()
    g.stroke()
    pixels = g.getImageData(0, 0, ppge_atlasWidth, ppge_atlasHeight).data
    for (i = 0; i < g_ppgeAtlasFakeSize; i++) {
      HEAPU8[PPGE_ATLAS_FAKE_ADDRESS + i] =
        (pixels[i * 8 + 7] & 0xf0) | (pixels[i * 8 + 3] >> 4)
    }
  }

  // PPGeAtlasGetData: size bytes of the atlas from an offset on.
  function PPGe_GetAtlasBytes(offset, size) {
    var start = PPGE_ATLAS_FAKE_ADDRESS + offset
    return HEAPU8.subarray(
      start,
      Math.min(start + size, PPGE_ATLAS_FAKE_ADDRESS + g_ppgeAtlasFakeSize)
    )
  }

  function __PPGeShutdown() {
    // JS: the memory of the kernel goes away as a whole: there is nothing to
    // free, only to forget.
    g_ppgeAtlasFakeSize = 0
    ppge_dataPtr = 0
    ppge_dlPtr = 0
    ppge_savedContextPtr = 0
    ppge_listArgs = 0
    ppge_palette = 0
    ppge_textDrawerInited = false
    ppge_textContext = null
    ppge_textCanvas = null
    ppge_textDrawerImages = {}
    ppge_sizeCache = {}
    ppge_sizeCacheCount = 0
    PPGeImage_loadedTextures = []
  }

  function PPGeBegin() {
    if (!ppge_dlPtr) {
      return
    }
    if (!ppge_atlasReady) {
      ppge_MakeAtlas()
    }

    // Reset write pointers to start of command and data buffers.
    ppge_dlWritePtr = ppge_dlPtr
    ppge_dataWritePtr = ppge_dataPtr

    // Set up the correct states for UI drawing
    ppge_WriteCmd(GE_CMD_OFFSETADDR, 0)
    ppge_WriteCmd(GE_CMD_ALPHABLENDENABLE, 1)
    ppge_WriteCmd(GE_CMD_BLENDMODE, 2 | (3 << 4))
    ppge_WriteCmd(GE_CMD_ALPHATESTENABLE, 0)
    ppge_WriteCmd(GE_CMD_COLORTESTENABLE, 0)
    ppge_WriteCmd(GE_CMD_ZTESTENABLE, 0)
    ppge_WriteCmd(GE_CMD_LIGHTINGENABLE, 0)
    ppge_WriteCmd(GE_CMD_FOGENABLE, 0)
    ppge_WriteCmd(GE_CMD_STENCILTESTENABLE, 0)
    ppge_WriteCmd(GE_CMD_CULLFACEENABLE, 0)
    ppge_WriteCmd(GE_CMD_CLEARMODE, 0) // Normal mode
    ppge_WriteCmd(GE_CMD_MASKRGB, 0)
    ppge_WriteCmd(GE_CMD_MASKALPHA, 0)
    ppge_WriteCmd(GE_CMD_DITHERENABLE, 0)

    PPGeSetDefaultTexture()

    PPGeScissor(0, 0, 480, 272)
    ppge_WriteCmd(GE_CMD_MINZ, 0)
    ppge_WriteCmd(GE_CMD_MAXZ, 0xffff)

    // Through mode, so we don't have to bother with matrices
    ppge_WriteCmd(
      GE_CMD_VERTEXTYPE,
      GE_VTYPE_TC_16BIT |
        GE_VTYPE_COL_8888 |
        GE_VTYPE_POS_FLOAT |
        GE_VTYPE_THROUGH
    )
  }

  function PPGeEnd() {
    var list
    if (!ppge_dlPtr) {
      return
    }

    ppge_WriteCmd(GE_CMD_FINISH, 0)
    ppge_WriteCmd(GE_CMD_END, 0)

    if (ppge_dataWritePtr > ppge_dataPtr) {
      // We actually drew something
      gpu_EnableInterrupts(false)
      list = sceGeListEnQueue(ppge_dlPtr, ppge_dlWritePtr, -1, ppge_listArgs)
      DEBUG_LOG("sceGe", "PPGe enqueued display list %i", list)
      gpu_EnableInterrupts(true)
    }
  }

  function PPGeScissor(x1, y1, x2, y2) {
    ppge_WriteCmd(GE_CMD_SCISSOR1, (y1 << 10) | x1)
    ppge_WriteCmd(GE_CMD_SCISSOR2, ((y2 - 1) << 10) | (x2 - 1))
  }

  function PPGeScissorReset() {
    PPGeScissor(0, 0, 480, 272)
  }

  // Get the metrics of the bounding box of the text without changing the buffer
  // or state. JS: returns { w, h }.
  function PPGeMeasureText(text, scale, WrapType, wrapWidth) {
    var flags = 0
    var size
    if (!ppge_HasTextDrawer()) {
      return { w: 0, h: 0 }
    }
    if (WrapType & PPGE_LINE_WRAP_WORD) {
      flags |= PPGE_FLAG_WRAP_TEXT
    }
    if (WrapType & PPGE_LINE_USE_ELLIPSIS) {
      flags |= PPGE_FLAG_ELLIPSIZE_TEXT
    }
    size = ppge_MeasureStringRect(
      scale,
      text,
      wrapWidth > 0 ? wrapWidth : 480,
      flags
    )
    return { w: size.width, h: size.height }
  }

  // Return a value such that (1 << value) >= x
  function ppge_GetPow2(x) {
    var ret = 31 - clz32(x | 1)
    if (1 << ret < x) {
      ret++
    }
    return ret
  }

  // TextDrawer::DrawStringBitmap, writing 4-bit values at once.
  function ppge_DrawStringBitmap(im, str) {
    var size = ppge_MeasureUnscaled(str)
    var lines = str.split("\n")
    var g = ppge_textContext
    var pixels
    var bufwBytes
    var sz
    var out
    var x
    var y
    var i
    im.width = size.width
    im.height = size.height
    if (size.width <= 0 || size.height <= 0) {
      return
    }
    // Round width and height upwards to the closest multiple of 4.
    im.bmWidth = (size.width + 1 + 3) & ~3
    im.bmHeight = (size.height + 1 + 3) & ~3
    if (
      ppge_textCanvas.width < im.bmWidth ||
      ppge_textCanvas.height < im.bmHeight
    ) {
      ppge_textCanvas.width = Math.max(ppge_textCanvas.width, im.bmWidth)
      ppge_textCanvas.height = Math.max(ppge_textCanvas.height, im.bmHeight)
    }
    // Changing the size of a canvas resets its state.
    g.font = ppge_font
    g.fillStyle = "#fff"
    g.textBaseline = "alphabetic"
    g.clearRect(0, 0, im.bmWidth, im.bmHeight)
    g.setTransform(ppge_fontStretch, 0, 0, 1, 0, 0)
    for (i = 0; i < lines.length; i++) {
      if (lines[i]) {
        g.fillText(lines[i], 0, i * ppge_fontLine + ppge_fontBase)
      }
    }
    g.setTransform(1, 0, 0, 1, 0, 0)

    bufwBytes = ((im.bmWidth + 31) >> 5) * 16
    sz = bufwBytes * (im.bmHeight + 1)
    im.ptr = __PPGeDoAlloc(sz, true, "PPGeText")
    if (!im.ptr) {
      return
    }
    pixels = g.getImageData(0, 0, im.bmWidth, im.bmHeight).data
    Memory_Memset(im.ptr, 0, sz)
    i = 3
    for (y = 0; y < im.bmHeight; y++) {
      out = im.ptr + y * bufwBytes
      for (x = 0; x < im.bmWidth; x += 2) {
        // The low bits are the first pixel.
        HEAPU8[out++] = (pixels[i + 4] & 0xf0) | (pixels[i] >> 4)
        i += 8
      }
    }
  }

  function ppge_GetTextImage(text, style, maxWidth, wrap) {
    var flags = PPGE_FLAG_ELLIPSIZE_TEXT | (wrap ? PPGE_FLAG_WRAP_TEXT : 0)
    var key = flags + "|" + maxWidth / style.scale + "|" + text
    var im = ppge_textDrawerImages[key]
    if (!im) {
      im = {
        ptr: 0,
        bmWidth: 0,
        bmHeight: 0,
        width: 0,
        height: 0,
        lastUsedFrame: 0,
      }
      ppge_DrawStringBitmap(
        im,
        ppge_WrapString(
          style.scale,
          text.replace(/\r/g, "").slice(0, PPGE_MAX_TEXT_LENGTH),
          maxWidth,
          flags
        )
      )
      ppge_textDrawerImages[key] = im
    }
    im.lastUsedFrame = ppge_numFlips
    return im
  }

  // Common/Data/Color/RGBAUtil.cpp
  function alphaMul(color, alpha) {
    var a = Math.floor((color >>> 24) * alpha)
    a = Math.max(0, Math.min(255, a))
    return ((a << 24) | (color & 0xffffff)) >>> 0
  }

  function ppge_ShadowVertices(x, y, w, h, u1, v1, u2, v2, tw, th, color) {
    var dx
    var dy
    var shadowColor = alphaMul(color, 0.35)
    // Draw more shadows for a blurrier shadow.
    for (dy = 0; dy <= 2; dy++) {
      for (dx = 0; dx <= 1; dx += 0.5) {
        if (dx !== 0 || dy !== 0) {
          ppge_Vertex(x + dx, y + dy, u1, v1, tw, th, shadowColor)
          ppge_Vertex(x + dx + w, y + dy + h, u2, v2, tw, th, shadowColor)
        }
      }
    }
  }

  function ppge_DrawTextImage(im, x, y, style) {
    var bufw
    var tile1bmWidth
    var tile2bmWidth
    var hasTile2
    var tile1wp2
    var tile2wp2
    var hp2
    var w
    var h
    var tile2x
    var tile1w
    var tile2w
    var tile1u1
    var tile2u1
    var v1
    if (!im.ptr) {
      return
    }

    // Sometimes our texture can be larger than 512 wide, which means we need to
    // tile it.
    bufw = ((im.bmWidth + 31) >> 5) * 32
    tile1bmWidth = Math.min(512, im.bmWidth)
    tile2bmWidth = tile1bmWidth === 512 ? im.bmWidth - 512 : 0
    hasTile2 = tile2bmWidth !== 0

    // Now figure the tile shift value.
    tile1wp2 = ppge_GetPow2(tile1bmWidth)
    tile2wp2 = hasTile2 ? ppge_GetPow2(tile2bmWidth) : 0
    hp2 = ppge_GetPow2(im.bmHeight)

    ppge_WriteCmd(GE_CMD_TEXADDR0, im.ptr & 0xfffff0)
    ppge_WriteCmd(GE_CMD_TEXBUFWIDTH0, bufw | ((im.ptr & 0xff000000) >>> 8))
    ppge_WriteCmd(GE_CMD_TEXSIZE0, tile1wp2 | (hp2 << 8))
    ppge_WriteCmd(GE_CMD_TEXFLUSH, 0)

    w = im.width * style.scale
    h = im.height * style.scale

    if (style.align & PPGeAlign_BOX_HCENTER) {
      x -= w / 2
    } else if (style.align & PPGeAlign_BOX_RIGHT) {
      x -= w
    }
    if (style.align & PPGeAlign_BOX_VCENTER) {
      y -= h / 2
    } else if (style.align & PPGeAlign_BOX_BOTTOM) {
      y -= h
    }

    ppge_BeginVertexData()
    tile2x = 512 * style.scale
    tile1w = hasTile2 ? 512 * style.scale : w
    tile2w = hasTile2 ? w - tile1w : 0
    tile1u1 = hasTile2 ? 1 : im.width / (1 << tile1wp2)
    tile2u1 = hasTile2 ? (im.width - 512) / (1 << tile2wp2) : 0
    v1 = im.height / (1 << hp2)
    if (style.hasShadow) {
      ppge_ShadowVertices(
        x, y, tile1w, h, 0, 0, tile1u1, v1, 1 << tile1wp2, 1 << hp2,
        style.shadowColor
      )

      // Did we need another tile?
      if (hasTile2) {
        // Flush to change to tile2.
        ppge_EndVertexDataAndDraw(GE_PRIM_RECTANGLES)
        ppge_BeginVertexData()
        ppge_WriteCmd(GE_CMD_TEXADDR0, (im.ptr & 0xfffff0) + 256)
        ppge_WriteCmd(GE_CMD_TEXSIZE0, tile2wp2 | (hp2 << 8))
        ppge_ShadowVertices(
          x + tile2x, y, tile2w, h, 0, 0, tile2u1, v1, 1 << tile2wp2,
          1 << hp2, style.shadowColor
        )

        // Return to tile1 for the text.
        ppge_EndVertexDataAndDraw(GE_PRIM_RECTANGLES)
        ppge_BeginVertexData()
        ppge_WriteCmd(GE_CMD_TEXADDR0, im.ptr & 0xfffff0)
        ppge_WriteCmd(GE_CMD_TEXSIZE0, tile1wp2 | (hp2 << 8))
      }
    }

    ppge_Vertex(x, y, 0, 0, 1 << tile1wp2, 1 << hp2, style.color)
    ppge_Vertex(
      x + tile1w, y + h, tile1u1, v1, 1 << tile1wp2, 1 << hp2, style.color
    )
    if (hasTile2) {
      ppge_EndVertexDataAndDraw(GE_PRIM_RECTANGLES)
      ppge_BeginVertexData()
      ppge_WriteCmd(GE_CMD_TEXADDR0, (im.ptr & 0xfffff0) + 256)
      ppge_WriteCmd(GE_CMD_TEXSIZE0, tile2wp2 | (hp2 << 8))

      ppge_Vertex(x + tile2x, y, 0, 0, 1 << tile2wp2, 1 << hp2, style.color)
      ppge_Vertex(
        x + tile2x + tile2w, y + h, tile2u1, v1, 1 << tile2wp2, 1 << hp2,
        style.color
      )
    }
    ppge_EndVertexDataAndDraw(GE_PRIM_RECTANGLES)

    PPGeSetDefaultTexture()
  }

  function ppge_DecimateTextImages(age) {
    var key
    for (key in ppge_textDrawerImages) {
      if (ppge_numFlips - ppge_textDrawerImages[key].lastUsedFrame >= age) {
        if (ppge_textDrawerImages[key].ptr) {
          kernelMemory.Free(ppge_textDrawerImages[key].ptr)
        }
        delete ppge_textDrawerImages[key]
      }
    }
  }

  function PPGeDrawText(text, x, y, style) {
    if (!text || !ppge_dlPtr || !ppge_HasTextDrawer()) {
      return
    }
    ppge_DrawTextImage(
      ppge_GetTextImage(text, style, 480 - x, false),
      x,
      y,
      style
    )
  }

  function ppge_StripTrailingWhite(s) {
    return s.replace(/[ \t\r\n]+$/, "")
  }

  function ppge_CropLinesToCount(s, numLines) {
    return s.split("\n").slice(0, numLines).join("\n")
  }

  function PPGeDrawTextWrapped(text, x, y, wrapWidth, wrapHeight, style) {
    var s = text
    var maxScaleDown = g_Config.iInternalResolution === 1 ? 1.3 : 2
    var width = wrapWidth <= 0 ? 480 - x : wrapWidth
    var adjustedStyle = style
    var actualHeight
    var lineHeight
    var maxLines
    if (!ppge_dlPtr || !ppge_HasTextDrawer()) {
      return
    }
    if (wrapHeight !== 0) {
      s = ppge_StripTrailingWhite(s)
    }
    actualHeight = ppge_MeasureStringRect(
      style.scale,
      s,
      width,
      PPGE_FLAG_WRAP_TEXT
    ).height

    // Check if we need to scale the text down to fit better.
    if (wrapHeight !== 0 && actualHeight > wrapHeight) {
      lineHeight = ppge_fontLine * style.scale
      if (actualHeight > wrapHeight * maxScaleDown) {
        maxLines = Math.floor((wrapHeight * maxScaleDown) / lineHeight)
        actualHeight = (maxLines + 1) * lineHeight
        // Add an ellipsis if it's just too long to be readable.
        // On a PSP, it does this without scaling it down.
        s = ppge_StripTrailingWhite(ppge_CropLinesToCount(s, maxLines))
        s += "\n..."
      }
      adjustedStyle = new PPGeStyle(
        style.align,
        (style.scale * wrapHeight) / actualHeight,
        style.color
      )
      adjustedStyle.hasShadow = style.hasShadow
      adjustedStyle.shadowColor = style.shadowColor
    }

    ppge_DrawTextImage(
      ppge_GetTextImage(s, adjustedStyle, width, true),
      x,
      y,
      adjustedStyle
    )
  }

  function PPGeDrawRect(x1, y1, x2, y2, color) {
    if (!ppge_dlPtr) {
      return
    }
    ppge_WriteCmd(GE_CMD_TEXTUREMAPENABLE, 0)
    ppge_BeginVertexData()
    ppge_Vertex(x1, y1, 0, 0, 0, 0, color)
    ppge_Vertex(x2, y2, 0, 0, 0, 0, color)
    ppge_EndVertexDataAndDraw(GE_PRIM_RECTANGLES)
    ppge_WriteCmd(GE_CMD_TEXTUREMAPENABLE, 1)
  }

  // PPGeDrawImage(ImageID, x, y, w, h, style): one of ppge_atlasImages.
  // PPGeDraw4Patch is not used by any dialog.
  function PPGeDrawAtlasImage(atlasImage, x, y, w, h, style) {
    var img = ppge_atlasImages[atlasImage]
    if (!ppge_dlPtr || !img) {
      return
    }
    ppge_BeginVertexData()
    if (style.hasShadow) {
      ppge_ShadowVertices(
        x, y, w, h, img.u1, img.v1, img.u2, img.v2, ppge_atlasWidth,
        ppge_atlasHeight, style.shadowColor
      )
    }
    ppge_Vertex(
      x, y, img.u1, img.v1, ppge_atlasWidth, ppge_atlasHeight, style.color
    )
    ppge_Vertex(
      x + w, y + h, img.u2, img.v2, ppge_atlasWidth, ppge_atlasHeight,
      style.color
    )
    ppge_EndVertexDataAndDraw(GE_PRIM_RECTANGLES)
  }

  // The version for the texture that is set.
  function PPGeDrawImage(x, y, w, h, u1, v1, u2, v2, tw, th, style) {
    if (!ppge_dlPtr) {
      return
    }
    ppge_BeginVertexData()
    ppge_Vertex(x, y, u1, v1, tw, th, style.color)
    ppge_Vertex(x + w, y + h, u2, v2, tw, th, style.color)
    ppge_EndVertexDataAndDraw(GE_PRIM_RECTANGLES)
  }

  function PPGeSetDefaultTexture() {
    var wp2 = ppge_GetPow2(ppge_atlasWidth)
    var hp2 = ppge_GetPow2(ppge_atlasHeight)
    ppge_WriteCmd(GE_CMD_TEXTUREMAPENABLE, 1)
    ppge_WriteCmd(GE_CMD_CLUTADDR, ppge_palette & 0xfffff0)
    ppge_WriteCmd(GE_CMD_CLUTADDRUPPER, (ppge_palette & 0xff000000) >>> 8)
    ppge_WriteCmd(GE_CMD_CLUTFORMAT, 0x00ff02)
    ppge_WriteCmd(GE_CMD_LOADCLUT, 2)
    ppge_WriteCmd(GE_CMD_TEXSIZE0, wp2 | (hp2 << 8))
    ppge_WriteCmd(GE_CMD_TEXMAPMODE, 0 | (1 << 8))
    ppge_WriteCmd(GE_CMD_TEXMODE, 0)
    ppge_WriteCmd(GE_CMD_TEXFORMAT, GE_TFMT_CLUT4) // 4-bit CLUT
    ppge_WriteCmd(GE_CMD_TEXFILTER, (1 << 8) | 1) // mag = LINEAR min = LINEAR
    ppge_WriteCmd(GE_CMD_TEXWRAP, (1 << 8) | 1) // clamp texture wrapping
    ppge_WriteCmd(GE_CMD_TEXFUNC, (0 << 16) | (1 << 8) | 0) // RGBA texture reads, modulate, no color doubling
    ppge_WriteCmd(GE_CMD_TEXADDR0, PPGE_ATLAS_FAKE_ADDRESS & 0xfffff0)
    ppge_WriteCmd(
      GE_CMD_TEXBUFWIDTH0,
      ppge_atlasWidth | ((PPGE_ATLAS_FAKE_ADDRESS & 0x0f000000) >>> 8)
    )
    ppge_WriteCmd(GE_CMD_TEXFLUSH, 0)
  }

  function PPGeSetTexture(dataAddr, width, height) {
    var wp2 = ppge_GetPow2(width)
    var hp2 = ppge_GetPow2(height)
    ppge_WriteCmd(GE_CMD_TEXTUREMAPENABLE, 1)
    ppge_WriteCmd(GE_CMD_TEXSIZE0, wp2 | (hp2 << 8))
    ppge_WriteCmd(GE_CMD_TEXMAPMODE, 0 | (1 << 8))
    ppge_WriteCmd(GE_CMD_TEXMODE, 0)
    ppge_WriteCmd(GE_CMD_TEXFORMAT, GE_TFMT_8888)
    ppge_WriteCmd(GE_CMD_TEXFILTER, (1 << 8) | 1) // mag = LINEAR min = LINEAR
    ppge_WriteCmd(GE_CMD_TEXWRAP, (1 << 8) | 1) // clamp texture wrapping
    ppge_WriteCmd(GE_CMD_TEXFUNC, (0 << 16) | (1 << 8) | 0) // RGBA texture reads, modulate, no color doubling
    ppge_WriteCmd(GE_CMD_TEXADDR0, dataAddr & 0xfffff0)
    ppge_WriteCmd(
      GE_CMD_TEXBUFWIDTH0,
      width | ((dataAddr & 0xff000000) >>> 8)
    )
    ppge_WriteCmd(GE_CMD_TEXFLUSH, 0)
  }

  function PPGeDisableTexture() {
    ppge_WriteCmd(GE_CMD_TEXTUREMAPENABLE, 0)
  }

  // --- PPGeImage: the PNG icons of the saves ---
  //
  // JS: the browser decodes the PNG, and that takes a while: until then the
  // image is not valid (IsValid) and the dialogs draw without it. In Node it
  // never is.
  var PPGeImage_loadedTextures = []
  var PPGE_MAX_VALID_IMAGE_SIZE = 16 * 1024 * 1024

  // PPGeImage(pspFilename) or PPGeImage(pngPointer, pngSize)
  function PPGeImage(source, pngSize) {
    this.filename_ = typeof source === "string" ? source : ""
    // Only valid if filename_ is empty.
    this.png_ = typeof source === "string" ? 0 : source
    this.size_ = pngSize || 0
    this.texture_ = 0
    this.width_ = 0
    this.height_ = 0
    this.lastFrame_ = 0
    this.loadFailed_ = false
    this.loading_ = false
    this.pixels_ = null // what the browser decoded
  }

  PPGeImage.prototype.Decode_ = function (png) {
    var self = this
    var text = ""
    var i
    var img
    if (
      typeof document === "undefined" ||
      typeof Image === "undefined" ||
      typeof btoa === "undefined" ||
      png.length < 8 ||
      png[0] !== 0x89 ||
      png[1] !== 0x50
    ) {
      this.loadFailed_ = true
      return
    }
    for (i = 0; i < png.length; i += 4096) {
      text += String.fromCharCode.apply(null, png.subarray(i, i + 4096))
    }
    img = new Image()
    img.onload = function () {
      var canvas = document.createElement("canvas")
      var g
      canvas.width = img.width
      canvas.height = img.height
      g = canvas.getContext("2d")
      g.drawImage(img, 0, 0)
      self.width_ = img.width
      self.height_ = img.height
      self.pixels_ = g.getImageData(0, 0, img.width, img.height).data
      self.loading_ = false
    }
    img.onerror = function () {
      WARN_LOG("sceGe", "Bad PPGeImage - not a valid png")
      self.loading_ = false
      self.loadFailed_ = true
    }
    this.loading_ = true
    img.src = "data:image/png;base64," + btoa(text)
  }

  PPGeImage.prototype.Load = function () {
    var png
    var dataSize
    var texSize
    if (this.loading_) {
      return false
    }
    if (!this.pixels_) {
      this.loadFailed_ = false
      this.Free()
      // In case it fails to load.
      this.width_ = 0
      this.height_ = 0
      if (!this.filename_) {
        if (
          this.size_ >= PPGE_MAX_VALID_IMAGE_SIZE ||
          !Memory_IsValidRange(this.png_, this.size_)
        ) {
          ERROR_LOG(
            "sceGe",
            "Trying to load PPGeImage from invalid range: %08x, %08x bytes",
            this.png_,
            this.size_
          )
          this.loadFailed_ = true
          return false
        }
        png = Memory_GetBytes(this.png_, this.size_)
      } else {
        png = pspFileSystem_ReadEntireFile(this.filename_)
        if (!png || typeof png === "number") {
          WARN_LOG("sceGe", "PPGeImage cannot load file %s", this.filename_)
          this.loadFailed_ = true
          return false
        }
      }
      this.Decode_(png)
      return false
    }

    dataSize = this.width_ * this.height_ * 4
    texSize = dataSize + this.width_ * 4
    this.texture_ = __PPGeDoAlloc(texSize, true, "Savedata Icon")
    if (this.texture_ === 0) {
      WARN_LOG("sceGe", "Bad PPGeImage - unable to allocate space for texture")
      // Don't set loadFailed_ here, we'll try again if there's more memory later.
      return false
    }
    Memory_MemcpyFrom(this.texture_, this.pixels_)
    Memory_Memset(this.texture_ + dataSize, 0, texSize - dataSize)

    this.lastFrame_ = ppge_numFlips
    PPGeImage_loadedTextures.push(this)
    return true
  }

  PPGeImage.prototype.IsValid = function () {
    if (this.loadFailed_) {
      return false
    }
    if (this.size_ && !Memory_IsValidRange(this.png_, this.size_)) {
      return false
    }
    if (this.texture_ === 0) {
      PPGeImage_Decimate()
      return this.Load()
    }
    return true
  }

  PPGeImage.prototype.Free = function () {
    var i
    if (this.texture_ !== 0) {
      kernelMemory.Free(this.texture_)
      this.texture_ = 0
      i = PPGeImage_loadedTextures.indexOf(this)
      if (i >= 0) {
        PPGeImage_loadedTextures.splice(i, 1)
      }
      this.loadFailed_ = false
    }
  }

  PPGeImage.prototype.Width = function () {
    return this.width_
  }

  PPGeImage.prototype.Height = function () {
    return this.height_
  }

  PPGeImage.prototype.TextureAddress = function () {
    return this.texture_
  }

  PPGeImage.prototype.SetTexture = function () {
    if (this.texture_ === 0 && !this.loadFailed_) {
      PPGeImage_Decimate()
      this.Load()
    }

    if (this.texture_ !== 0) {
      this.lastFrame_ = ppge_numFlips
      PPGeSetTexture(this.texture_, this.width_, this.height_)
    } else {
      PPGeDisableTexture()
    }
  }

  function PPGeImage_Decimate(age) {
    var tooOldFrame = ppge_numFlips - (age === undefined ? 30 : age)
    var i
    for (i = PPGeImage_loadedTextures.length - 1; i >= 0; i--) {
      if (PPGeImage_loadedTextures[i].lastFrame_ < tooOldFrame) {
        PPGeImage_loadedTextures[i].Free()
      }
    }
  }

  function PPGeNotifyFrame() {
    ppge_numFlips++
    ppge_DecimateTextImages(97)
    PPGeImage_Decimate()
  }
