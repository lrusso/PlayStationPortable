  // Core/Font/PGF.cpp, PGF.h: the PGF fonts of the PSP. (Based on JPCSP's font
  // code, which makes this section GPL 3 or later.)
  //
  // JS: the glyphs are read when they are first asked for, not all at the
  // start: jpn0.pgf has thousands. fontData is the file as an Int32Array
  // (every table of a PGF starts at a multiple of 4), with the slack that
  // getBits needs at the end, which reads whole words.
  var FONT_FILETYPE_PGF = 0x00
  var FONT_FILETYPE_BWFON = 0x01

  var FONT_PGF_BMP_H_ROWS = 0x01
  var FONT_PGF_BMP_V_ROWS = 0x02
  var FONT_PGF_BMP_OVERLAY = 0x03
  var FONT_PGF_METRIC_DIMENSION_INDEX = 0x04
  var FONT_PGF_METRIC_BEARING_X_INDEX = 0x08
  var FONT_PGF_METRIC_BEARING_Y_INDEX = 0x10
  var FONT_PGF_METRIC_ADVANCE_INDEX = 0x20
  var FONT_PGF_CHARGLYPH = 0x20
  var FONT_PGF_SHADOWGLYPH = 0x40

  var FONT_FAMILY_SANS_SERIF = 1
  var FONT_FAMILY_SERIF = 2

  var FONT_STYLE_REGULAR = 1
  var FONT_STYLE_ITALIC = 2
  var FONT_STYLE_BOLD = 5
  var FONT_STYLE_BOLD_ITALIC = 6
  var FONT_STYLE_DB = 103

  var FONT_LANGUAGE_JAPANESE = 1
  var FONT_LANGUAGE_LATIN = 2
  var FONT_LANGUAGE_KOREAN = 3
  var FONT_LANGUAGE_CHINESE = 4

  var PSP_FONT_PIXELFORMAT_4 = 0
  var PSP_FONT_PIXELFORMAT_4_REV = 1
  var PSP_FONT_PIXELFORMAT_8 = 2
  var PSP_FONT_PIXELFORMAT_24 = 3
  var PSP_FONT_PIXELFORMAT_32 = 4

  var PGF_HEADER_SIZE = 392
  var PGF_HEADER_REV3_SIZE = 20
  var PGF_CHARINFO_SIZE = 60
  var PGF_FONTINFO_SIZE = 264
  var PGF_FONTSTYLE_SIZE = 168
  var PGF_FONT_DATA_PADDING = 8
  var PGF_MAX_COMPOSITE_PARTS = 8
  // A glyph's header, all four metrics stored in full.
  var PGF_MAX_GLYPH_HEADER_BITS = 14 + 7 * 4 + 6 + 2 + 2 + 3 + 9 + 4 * 64

  // These fonts, made with JPCSP's ttf2pgf, point every glyph at the entry 0 of
  // the metric tables, which does not fit any of them.
  function isJPCSPFont(fontName) {
    return (
      fontName === "Liberation Sans" ||
      fontName === "Liberation Serif" ||
      fontName === "Sazanami" ||
      fontName === "UnDotum" ||
      fontName === "Microsoft YaHei"
    )
  }

  // numBits (up to 32) of the words of buf, from the bit pos.
  function pgf_getBits(numBits, buf, pos) {
    var wordpos = pos >>> 5
    var bitoff = pos & 31
    var done
    var remaining
    var v
    if (bitoff + numBits < 32) {
      return (buf[wordpos] >>> bitoff) & ((1 << numBits) - 1)
    }
    v = buf[wordpos] >>> bitoff
    done = 32 - bitoff
    remaining = numBits - done
    if (remaining > 0) {
      v |= (buf[wordpos + 1] & ((1 << remaining) - 1)) << done
    }
    return v | 0
  }

  // The read position of consumeBits.
  var pgf_pos = 0

  function pgf_consumeBits(numBits, buf) {
    var v = pgf_getBits(numBits, buf, pgf_pos)
    pgf_pos += numBits
    return v
  }

  function pgf_signed7(v) {
    return v >= 64 ? v - 128 : v
  }

  function pgf_newGlyph() {
    return {
      w: 0,
      h: 0,
      left: 0,
      top: 0,
      flags: 0,
      shadowFlags: 0,
      shadowID: 0,
      advanceH: 0,
      advanceV: 0,
      dimensionWidth: 0,
      dimensionHeight: 0,
      xAdjustH: 0,
      xAdjustV: 0,
      yAdjustH: 0,
      yAdjustV: 0,
      ptr: 0,
    }
  }

  function PGF() {
    this.header = null
    this.fontData = null
    this.fontDataSize = 0
    this.glyphs = []
    this.shadowGlyphs = []
    this.charmap = null
    this.charPointers = null
    this.firstGlyph = 0
    this.fixConverterMetrics_ = false
  }

  function pgf_string(bytes, start, max) {
    var s = ""
    var i
    for (i = 0; i < max && bytes[start + i]; i++) {
      s += String.fromCharCode(bytes[start + i])
    }
    return s
  }

  function pgf_readHeader(bytes, words) {
    function u16(o) {
      return bytes[o] | (bytes[o + 1] << 8)
    }
    return {
      revision: words[2],
      version: words[3],
      charMapLength: words[4],
      charPointerLength: words[5],
      charMapBpe: words[6],
      charPointerBpe: words[7],
      bpp: bytes[34],
      hSize: words[9],
      vSize: words[10],
      hResolution: words[11],
      vResolution: words[12],
      fontName: pgf_string(bytes, 53, 64),
      fontType: pgf_string(bytes, 117, 64),
      firstGlyph: u16(182),
      lastGlyph: u16(184),
      maxAscender: words[53],
      maxDescender: words[54],
      maxLeftXAdjust: words[55],
      maxBaseYAdjust: words[56],
      minCenterXAdjust: words[57],
      maxTopYAdjust: words[58],
      maxAdvance: [words[59], words[60]],
      maxSize: [words[61], words[62]],
      maxGlyphWidth: u16(252),
      maxGlyphHeight: u16(254),
      dimTableLength: bytes[258],
      xAdjustTableLength: bytes[259],
      yAdjustTableLength: bytes[260],
      advanceTableLength: bytes[261],
      shadowMapLength: words[91],
      shadowMapBpe: words[92],
    }
  }

  function pgf_badTable(length, bpe) {
    return bpe < 0 || bpe > 32 || (length > 0 && bpe === 0)
  }

  // The bytes of a table of bits, in whole words.
  function pgf_tableBytes(length, bpe) {
    return Math.floor((length * bpe + 31) / 32) * 4
  }

  function pgf_getTable(words, word, bpe, length) {
    var table = new Int32Array(length)
    var base = word * 32
    var i
    for (i = 0; i < length; i++) {
      table[i] = pgf_getBits(bpe, words, base + bpe * i)
    }
    return table
  }

  // data is a Uint8Array. fixConverterMetrics: make up the metrics that a
  // ttf2pgf font lacks, for the ones standing in for the firmware's.
  PGF.prototype.ReadPtr = function (data, fixConverterMetrics) {
    var dataSize = data.length
    var words = new Int32Array(
      ((dataSize + 3) >> 2) + (PGF_FONT_DATA_PADDING >> 2)
    )
    var bytes = new Uint8Array(words.buffer)
    var h
    var word = PGF_HEADER_SIZE >> 2
    var len1 = 0
    var len2 = 0
    var shadowCharMapSize
    var charMapSize
    var charPointerSize
    var shadowCharMap
    var shadowMap
    var shorts
    var i
    bytes.set(data)
    h = pgf_readHeader(bytes, words)
    this.header = h
    if (dataSize < PGF_HEADER_SIZE) {
      return false
    }
    this.fixConverterMetrics_ = !!fixConverterMetrics && isJPCSPFont(h.fontName)
    if (h.revision === 3) {
      if (dataSize < PGF_HEADER_SIZE + PGF_HEADER_REV3_SIZE) {
        return false
      }
      len1 = words[word + 1] & 0xffff
      len2 = words[word + 3] & 0xffff
      word += PGF_HEADER_REV3_SIZE >> 2
    }
    if (
      h.charPointerLength < 0 ||
      h.charPointerLength > 0x100000 ||
      h.charMapLength < 0 ||
      h.charMapLength > 0x100000 ||
      h.shadowMapLength < 0 ||
      h.shadowMapLength > 0x10000 ||
      pgf_badTable(h.charMapLength, h.charMapBpe) ||
      pgf_badTable(h.charPointerLength, h.charPointerBpe) ||
      pgf_badTable(h.shadowMapLength, h.shadowMapBpe)
    ) {
      return false
    }
    shadowCharMapSize = pgf_tableBytes(h.shadowMapLength, h.shadowMapBpe)
    charMapSize = pgf_tableBytes(h.charMapLength, h.charMapBpe)
    charPointerSize = pgf_tableBytes(h.charPointerLength, h.charPointerBpe)
    if (
      word * 4 +
        (h.dimTableLength +
          h.xAdjustTableLength +
          h.yAdjustTableLength +
          h.advanceTableLength) *
          8 +
        shadowCharMapSize +
        (len1 + len2) * 4 +
        charMapSize +
        charPointerSize >
      dataSize
    ) {
      return false
    }

    // Pairs of words: horizontal and vertical.
    function pairs(length) {
      var t = words.subarray(word, word + length * 2)
      word += length * 2
      return t
    }
    this.dimensionTable = pairs(h.dimTableLength)
    this.xAdjustTable = pairs(h.xAdjustTableLength)
    this.yAdjustTable = pairs(h.yAdjustTableLength)
    this.advanceTable = pairs(h.advanceTableLength)

    shadowCharMap = word
    word += shadowCharMapSize >> 2
    if (word * 4 >= dataSize) {
      return false
    }
    // Pairs of shorts: start and count. The use of the second table is unknown.
    shorts = new Uint16Array(words.buffer)
    this.charmapCompressionTable1 = shorts.subarray(word * 2, (word + len1) * 2)
    word += len1 + len2

    this.charmap = pgf_getTable(words, word, h.charMapBpe, h.charMapLength)
    word += charMapSize >> 2
    this.charPointers = pgf_getTable(
      words,
      word,
      h.charPointerBpe,
      h.charPointerLength
    )
    word += charPointerSize >> 2
    if (word * 4 >= dataSize) {
      return false
    }

    this.fontData = words.subarray(word)
    this.fontDataSize = dataSize - word * 4
    this.firstGlyph = h.firstGlyph
    for (i = 0; i < h.charMapLength; i++) {
      if (this.charmap[i] >>> 0 >= h.charPointerLength) {
        this.charmap[i] = 65535
      }
    }
    this.glyphs = new Array(h.charPointerLength)

    // One shadow for each shadow ID. The map holds a character for each, and
    // the bitmap of the shadow is stored right after the glyph of that one.
    shadowMap = pgf_getTable(
      words,
      shadowCharMap,
      h.shadowMapBpe,
      h.shadowMapLength
    )
    this.shadowGlyphs = []
    for (i = 0; i < shadowMap.length; i++) {
      this.shadowGlyphs.push(shadowMap[i])
    }
    return true
  }

  PGF.prototype.validPointer = function (index) {
    return (
      index >= 0 &&
      index < this.charPointers.length &&
      this.charPointers[index] >= 0 &&
      this.charPointers[index] <= this.fontDataSize / 4
    )
  }

  PGF.prototype.glyphAt = function (index) {
    var glyph = this.glyphs[index]
    if (!glyph) {
      glyph = pgf_newGlyph()
      if (this.validPointer(index)) {
        this.ReadCharGlyph(this.charPointers[index] * 32, glyph)
      }
      this.glyphs[index] = glyph
    }
    return glyph
  }

  // The bitmap of the shadow with that ID, its direction and placement.
  PGF.prototype.shadowAt = function (id) {
    var glyph = this.shadowGlyphs[id]
    var index
    if (typeof glyph === "number") {
      index = this.GlyphIndex(glyph)
      glyph = pgf_newGlyph()
      if (this.validPointer(index)) {
        this.ReadShadowGlyph(this.charPointers[index] * 32, glyph)
      }
      this.shadowGlyphs[id] = glyph
    }
    return glyph
  }

  // In a revision 3 font (kr0) the char map only covers the ranges in the first
  // compression table, laid end to end. -1 if charCode is in none of them.
  PGF.prototype.CompressedCharMapIndex = function (charCode) {
    var t = this.charmapCompressionTable1
    var index = 0
    var i
    for (i = 0; i < t.length; i += 2) {
      if (charCode >= t[i] && charCode < t[i] + t[i + 1]) {
        return index + charCode - t[i]
      }
      index += t[i + 1]
    }
    return -1
  }

  // The glyph with the metrics of a character, or null: then the PSP gives a
  // charInfo of zeros.
  PGF.prototype.GetCharInfo = function (charCode, altCharCode, glyphType) {
    var glyph = this.GetCharGlyph(charCode, glyphType)
    if (!glyph) {
      if (charCode < this.firstGlyph) {
        return null
      }
      glyph = this.GetCharGlyph(altCharCode, glyphType)
    }
    return glyph
  }

  // Writes the PGFCharInfo of what GetCharInfo returned.
  function PGF_WriteCharInfo(addr, glyph) {
    if (!glyph) {
      Memory_Memset(addr, 0, PGF_CHARINFO_SIZE)
      return
    }
    Memory_Write_U32(glyph.w, addr)
    Memory_Write_U32(glyph.h, addr + 4)
    Memory_Write_U32(glyph.left, addr + 8)
    Memory_Write_U32(glyph.top, addr + 12)
    Memory_Write_U32(glyph.dimensionWidth, addr + 16)
    Memory_Write_U32(glyph.dimensionHeight, addr + 20)
    Memory_Write_U32(glyph.yAdjustH, addr + 24)
    // y goes upwards: with a top of 10 and a height of 11, it is about -1
    Memory_Write_U32(glyph.yAdjustH - glyph.dimensionHeight, addr + 28)
    Memory_Write_U32(glyph.xAdjustH, addr + 32)
    Memory_Write_U32(glyph.yAdjustH, addr + 36)
    Memory_Write_U32(glyph.xAdjustV, addr + 40)
    Memory_Write_U32(glyph.yAdjustV, addr + 44)
    Memory_Write_U32(glyph.advanceH, addr + 48)
    Memory_Write_U32(glyph.advanceV, addr + 52)
    Memory_Write_U16(glyph.shadowFlags, addr + 56)
    Memory_Write_U16(glyph.shadowID, addr + 58)
  }

  // Writes the PGFFontInfo, all but its fontStyle (at 92).
  PGF.prototype.GetFontInfo = function (addr) {
    var h = this.header
    var values = [
      h.maxSize[0],
      h.maxSize[1],
      h.maxAscender,
      h.maxDescender,
      h.maxLeftXAdjust,
      h.maxBaseYAdjust,
      h.minCenterXAdjust,
      h.maxTopYAdjust,
      h.maxAdvance[0],
      h.maxAdvance[1],
    ]
    var i
    for (i = 0; i < 10; i++) {
      Memory_Write_U32(values[i], addr + i * 4)
      Memory_Write_Float(values[i] / 64, addr + 40 + i * 4)
    }
    Memory_Write_U16(h.maxGlyphWidth, addr + 80)
    Memory_Write_U16(h.maxGlyphHeight, addr + 82)
    Memory_Write_U32(h.charPointerLength, addr + 84)
    Memory_Write_U32(0, addr + 88) // shadowMapLength
    Memory_Write_U8(h.bpp, addr + 260)
  }

  // The size, placement and direction, at pgf_pos.
  PGF.prototype.readBitmapHeader = function (glyph) {
    var data = this.fontData
    glyph.w = pgf_consumeBits(7, data)
    glyph.h = pgf_consumeBits(7, data)
    glyph.left = pgf_signed7(pgf_consumeBits(7, data))
    glyph.top = pgf_signed7(pgf_consumeBits(7, data))
  }

  // charPtr is the start of the character that the shadow follows. The shadow
  // has a header of its own, six bytes, and then its bitmap.
  PGF.prototype.ReadShadowGlyph = function (charPtr, glyph) {
    var start
    if (charPtr + 14 > this.fontDataSize * 8) {
      return false
    }
    start = charPtr + pgf_getBits(14, this.fontData, charPtr) * 8
    if (start + 48 > this.fontDataSize * 8) {
      return false
    }
    pgf_pos = start + 14 // skips the size
    this.readBitmapHeader(glyph)
    glyph.flags = pgf_consumeBits(2, this.fontData)
    glyph.ptr = start / 8 + 6
    return true
  }

  PGF.prototype.ReadCharGlyph = function (charPtr, glyph) {
    var data = this.fontData
    var h = this.header
    var index
    // charPtr is in bits. A glyph can end right at the end of the data.
    if (charPtr + PGF_MAX_GLYPH_HEADER_BITS > this.fontDataSize * 8) {
      return false
    }
    pgf_pos = charPtr + 14 // skips the size
    this.readBitmapHeader(glyph)
    glyph.flags = pgf_consumeBits(6, data)
    glyph.shadowFlags = pgf_consumeBits(2, data) << 5
    glyph.shadowFlags |= pgf_consumeBits(2, data) << 3
    glyph.shadowFlags |= pgf_consumeBits(3, data)
    glyph.shadowID = pgf_consumeBits(9, data)

    // Each metric is the index of a table, or two words. A ttf2pgf font has
    // incomplete metrics at the index 0: default values.
    if (glyph.flags & FONT_PGF_METRIC_DIMENSION_INDEX) {
      index = pgf_consumeBits(8, data)
      if (index < h.dimTableLength) {
        glyph.dimensionWidth = this.dimensionTable[index * 2]
        glyph.dimensionHeight = this.dimensionTable[index * 2 + 1]
      }
      if (index === 0 && this.fixConverterMetrics_) {
        glyph.dimensionWidth = glyph.w << 6
        glyph.dimensionHeight = glyph.h << 6
      }
    } else {
      glyph.dimensionWidth = pgf_consumeBits(32, data)
      glyph.dimensionHeight = pgf_consumeBits(32, data)
    }

    if (glyph.flags & FONT_PGF_METRIC_BEARING_X_INDEX) {
      index = pgf_consumeBits(8, data)
      if (index < h.xAdjustTableLength) {
        glyph.xAdjustH = this.xAdjustTable[index * 2]
        glyph.xAdjustV = this.xAdjustTable[index * 2 + 1]
      }
      if (index === 0 && this.fixConverterMetrics_) {
        glyph.xAdjustH = glyph.left << 6
        glyph.xAdjustV = glyph.left << 6
      }
    } else {
      glyph.xAdjustH = pgf_consumeBits(32, data)
      glyph.xAdjustV = pgf_consumeBits(32, data)
    }

    if (glyph.flags & FONT_PGF_METRIC_BEARING_Y_INDEX) {
      index = pgf_consumeBits(8, data)
      if (index < h.yAdjustTableLength) {
        glyph.yAdjustH = this.yAdjustTable[index * 2]
        glyph.yAdjustV = this.yAdjustTable[index * 2 + 1]
      }
      if (index === 0 && this.fixConverterMetrics_) {
        glyph.yAdjustH = glyph.top << 6
        glyph.yAdjustV = glyph.top << 6
      }
    } else {
      glyph.yAdjustH = pgf_consumeBits(32, data)
      glyph.yAdjustV = pgf_consumeBits(32, data)
    }

    if (glyph.flags & FONT_PGF_METRIC_ADVANCE_INDEX) {
      index = pgf_consumeBits(8, data)
      if (index < h.advanceTableLength) {
        glyph.advanceH = this.advanceTable[index * 2]
        glyph.advanceV = this.advanceTable[index * 2 + 1]
      }
    } else {
      glyph.advanceH = pgf_consumeBits(32, data)
      glyph.advanceV = pgf_consumeBits(32, data)
    }

    glyph.ptr = pgf_pos >>> 3
    return true
  }

  // The glyph for a character, or -1 if the font has none.
  PGF.prototype.GlyphIndex = function (charCode) {
    var index
    if (charCode < this.firstGlyph) {
      return -1
    }
    if (this.header.revision === 3) {
      index = this.CompressedCharMapIndex(charCode)
      if (index < 0) {
        return -1
      }
    } else {
      index = charCode - this.firstGlyph
    }
    if (index < this.charmap.length) {
      index = this.charmap[index]
    }
    return index < this.glyphs.length ? index : -1
  }

  PGF.prototype.GetCharGlyph = function (charCode, glyphType) {
    var index = this.GlyphIndex(charCode)
    var glyph
    var shadow
    var merged
    var k
    if (index < 0) {
      return null
    }
    glyph = this.glyphAt(index)
    if (glyphType === FONT_PGF_CHARGLYPH) {
      return glyph
    }
    // The metrics of the character, with the bitmap of the shadow for its ID.
    // A shadow that is missing leaves a 0x0 bitmap.
    merged = pgf_newGlyph()
    for (k in glyph) {
      if (glyph.hasOwnProperty(k)) {
        merged[k] = glyph[k]
      }
    }
    if (glyph.shadowID >= 0 && glyph.shadowID < this.shadowGlyphs.length) {
      shadow = this.shadowAt(glyph.shadowID)
    } else {
      shadow = pgf_newGlyph()
    }
    merged.w = shadow.w
    merged.h = shadow.h
    merged.left = shadow.left
    merged.top = shadow.top
    merged.flags =
      (glyph.flags & ~FONT_PGF_BMP_OVERLAY) |
      (shadow.flags & FONT_PGF_BMP_OVERLAY)
    merged.ptr = shadow.ptr
    return merged
  }

  // The data of a composite glyph, where a bitmap would be, is the characters
  // of its parts, 16 bits each, up to a zero or the end of the glyph.
  PGF.prototype.GetCompositeParts = function (glyph) {
    var headerBits = 14 + 7 * 4 + 6 + 2 + 2 + 3 + 9
    var parts = []
    var pos = glyph.ptr * 8
    var start
    var end
    var bit
    var code
    var flag
    for (flag = FONT_PGF_METRIC_DIMENSION_INDEX; flag <= FONT_PGF_METRIC_ADVANCE_INDEX; flag <<= 1) {
      headerBits += glyph.flags & flag ? 8 : 64
    }
    if (pos < headerBits || pos > this.fontDataSize * 8) {
      return parts
    }
    start = pos - headerBits
    end = Math.min(
      start + pgf_getBits(14, this.fontData, start) * 8,
      this.fontDataSize * 8
    )
    for (
      bit = pos;
      bit + 16 <= end && parts.length < PGF_MAX_COMPOSITE_PARTS;
      bit += 16
    ) {
      code = pgf_getBits(16, this.fontData, bit)
      if (code === 0) {
        break
      }
      parts.push(code)
    }
    return parts
  }

  // The GlyphImage of the game, as an object.
  function PGF_ReadGlyphImage(addr) {
    return {
      pixelFormat: Memory_Read_U32(addr),
      xPos64: Memory_Read_U32(addr + 4),
      yPos64: Memory_Read_U32(addr + 8),
      bufWidth: Memory_Read_U16(addr + 12),
      bufHeight: Memory_Read_U16(addr + 14),
      bytesPerLine: Memory_Read_U16(addr + 16),
      bufferPtr: Memory_Read_U32(addr + 20) >>> 0,
    }
  }

  // How far into the buffer a draw can reach. With a bytesPerLine smaller than
  // a row the rows overlap, and the last one runs past bytesPerLine * height.
  function pgf_GlyphBufferExtent(image) {
    var rows = image.bytesPerLine * image.bufHeight
    var rowBytes
    if (image.bufHeight === 0) {
      return rows
    }
    rowBytes =
      image.pixelFormat === PSP_FONT_PIXELFORMAT_4
        ? (image.bufWidth + 1) >> 1
        : image.bufWidth
    return Math.max(rows, (image.bufHeight - 1) * image.bytesPerLine + rowBytes)
  }

  // The pixels of the glyph being drawn, 4 bits each. A glyph has up to 127x127.
  var pgf_decoded = new Uint8Array(128 * 128)

  // A run length compression made of nibbles.
  PGF.prototype.decodeBitmap = function (glyph) {
    var data = this.fontData
    var numberPixels = glyph.w * glyph.h
    var end = this.fontDataSize * 8
    var pixelIndex = 0
    var nibble
    var count
    var value
    pgf_pos = glyph.ptr * 8
    while (pixelIndex < numberPixels && pgf_pos + 8 < end) {
      nibble = (data[pgf_pos >> 5] >>> (pgf_pos & 31)) & 15
      pgf_pos += 4
      if (nibble < 8) {
        value = (data[pgf_pos >> 5] >>> (pgf_pos & 31)) & 15
        pgf_pos += 4
        for (count = nibble + 1; count > 0 && pixelIndex < numberPixels; count--) {
          pgf_decoded[pixelIndex++] = value
        }
      } else {
        for (count = 16 - nibble; count > 0 && pixelIndex < numberPixels; count--) {
          pgf_decoded[pixelIndex++] =
            (data[pgf_pos >> 5] >>> (pgf_pos & 31)) & 15
          pgf_pos += 4
        }
      }
    }
    while (pixelIndex < numberPixels) {
      pgf_decoded[pixelIndex++] = 0
    }
  }

  // image is what PGF_ReadGlyphImage returns.
  PGF.prototype.DrawCharacter = function (
    image,
    clipX,
    clipY,
    clipWidth,
    clipHeight,
    charCode,
    altCharCode,
    glyphType
  ) {
    var glyph = this.GetCharGlyph(charCode, glyphType)
    var format = image.pixelFormat
    var direction
    var parts
    var part
    var partImage
    var i
    var x
    var y
    var xFrac
    var x1
    var y1
    var x2
    var y2
    var stepX
    var stepY
    var scale
    var checked
    var xx
    var yy
    var row
    var addr
    var o
    var a
    var b
    var v
    if (!glyph) {
      if (charCode < this.firstGlyph) {
        return
      }
      glyph = this.GetCharGlyph(altCharCode, glyphType)
      if (!glyph) {
        return
      }
    }
    if (glyph.w <= 0 || glyph.h <= 0) {
      return
    }
    direction = glyph.flags & FONT_PGF_BMP_OVERLAY
    if (direction === FONT_PGF_BMP_OVERLAY && glyphType === FONT_PGF_CHARGLYPH) {
      // A composite, as the Hangul syllables of kr0: each part is placed by how
      // far its corner is from that of the composite.
      parts = this.GetCompositeParts(glyph)
      for (i = 0; i < parts.length; i++) {
        part = this.GetCharGlyph(parts[i], glyphType)
        if (!part || (part.flags & FONT_PGF_BMP_OVERLAY) === FONT_PGF_BMP_OVERLAY) {
          continue
        }
        partImage = {
          pixelFormat: image.pixelFormat,
          xPos64: image.xPos64 + (part.left - glyph.left) * 64,
          yPos64: image.yPos64 + (glyph.top - part.top) * 64,
          bufWidth: image.bufWidth,
          bufHeight: image.bufHeight,
          bytesPerLine: image.bytesPerLine,
          bufferPtr: image.bufferPtr,
        }
        this.DrawCharacter(
          partImage,
          clipX,
          clipY,
          clipWidth,
          clipHeight,
          parts[i],
          -1,
          glyphType
        )
      }
      return
    }
    if (direction !== FONT_PGF_BMP_H_ROWS && direction !== FONT_PGF_BMP_V_ROWS) {
      ERROR_LOG("sceFont", "Nonsense glyph bitmap direction flag")
      return
    }
    // The hardware only draws in 4 and 8 bits. The others are accepted, but not
    // one byte of the buffer is touched.
    if (format !== PSP_FONT_PIXELFORMAT_4 && format !== PSP_FONT_PIXELFORMAT_8) {
      return
    }

    // The fraction of yPos64 is discarded, as the hardware does. That of xPos64
    // blends each pixel with its left neighbour.
    x = image.xPos64 >> 6
    y = image.yPos64 >> 6
    xFrac = image.xPos64 & 0x3f

    // Negative means no clip on that side.
    clipX = clipX < 0 ? 0 : clipX
    clipY = clipY < 0 ? 0 : clipY
    clipWidth = clipWidth < 0 ? 8192 : clipWidth
    clipHeight = clipHeight < 0 ? 8192 : clipHeight

    // The clip, and then the buffer (SetFontPixel in the C++).
    x1 = Math.max(Math.max(clipX, x) - x, -x)
    y1 = Math.max(Math.max(clipY, y) - y, -y)
    x2 = Math.min(clipX + clipWidth - x, glyph.w + (xFrac > 0 ? 1 : 0))
    y2 = Math.min(clipY + clipHeight - y, glyph.h)
    if (x1 < x2 && y1 < y2) {
      // The game may use this buffer as a texture right after drawing it.
      gpu_Flush()
    }
    x2 = Math.min(x2, image.bufWidth - x)
    y2 = Math.min(y2, image.bufHeight - y)

    if (x1 < x2 && y1 < y2) {
      this.decodeBitmap(glyph)
      if (direction === FONT_PGF_BMP_H_ROWS) {
        stepX = 1
        stepY = glyph.w
      } else {
        stepX = glyph.h
        stepY = 1
      }
      scale = format === PSP_FONT_PIXELFORMAT_4 ? 1 : 17
      // Usually the whole buffer is valid, and then no pixel is checked.
      checked = Memory_IsValidRange(
        image.bufferPtr,
        pgf_GlyphBufferExtent(image)
      )
      for (yy = y1; yy < y2; yy++) {
        row = image.bufferPtr + (y + yy) * image.bytesPerLine
        for (xx = x1; xx < x2; xx++) {
          a = xx > 0 ? pgf_decoded[yy * stepY + (xx - 1) * stepX] * scale : 0
          b = xx < glyph.w ? pgf_decoded[yy * stepY + xx * stepX] * scale : 0
          // The two weights are rounded in opposite directions, so that the
          // pair adds up to the maximum when both samples are full.
          v = ((a * xFrac) >> 6) + ((b * (64 - xFrac) + 63) >> 6)
          if (v === 0) {
            continue
          }
          addr = row + (scale === 1 ? (x + xx) >> 1 : x + xx)
          if (!checked && !Memory_IsValidAddress(addr)) {
            continue
          }
          // It is added to what the buffer has, with saturation.
          o = Memory_Offset(addr)
          if (scale === 17) {
            v += HEAPU8[o]
            HEAPU8[o] = v > 255 ? 255 : v
          } else if ((x + xx) & 1) {
            v += HEAPU8[o] >> 4
            HEAPU8[o] = (HEAPU8[o] & 15) | ((v > 15 ? 15 : v) << 4)
          } else {
            v += HEAPU8[o] & 15
            HEAPU8[o] = (HEAPU8[o] & 0xf0) | (v > 15 ? 15 : v)
          }
        }
      }
    }
    gpu_InvalidateCache(
      image.bufferPtr,
      pgf_GlyphBufferExtent(image),
      GPU_INVALIDATE_SAFE
    )
  }
