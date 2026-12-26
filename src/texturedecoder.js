  // GPU/Common/TextureDecoder.cpp, GPU/Common/TextureDecoder.h: the decoding of
  // the textures. With Common/Data/Convert/ColorConv.cpp, the conversions between
  // color formats, and the part of GPU/Common/TextureCacheCommon.cpp that decodes
  // a level: DecodeTextureLevel, ReadIndexedTex, UnswizzleToTemp.
  //
  // The colors of 16 bits go to WebGL in 16 bits, with the channels in its order
  // (UNSIGNED_SHORT_5_6_5 and the others have the red on top, the PSP at the
  // bottom), and the palettes are turned around once instead of every texel, as
  // PPSSPP does on OpenGL. JS: measured in Chrome with textures of 256x256, the
  // upload takes 0.008 ms in 16 bits and 0.036 ms expanded to RGBA8888.
  //
  // Everything is decoded into one buffer, texOut8, texOut16 and texOut32 (three
  // views of the same bytes), in rows of exactly the width of the level.
  // Positions in an array are in elements of that array.

  // Bits, since there are formats of 4.
  var textureBitsPerPixel = new Uint8Array([
    16, 16, 16, 32, 4, 8, 16, 32, 4, 8, 8, 0, 0, 0, 0, 0,
  ])

  // Masks to downalign bufw to 16 bytes, and wrap at 2048.
  var textureAlignMask16 = new Uint16Array([
    0x7f8, 0x7f8, 0x7f8, 0x7fc, 0x7e0, 0x7f0, 0x7f8, 0x7fc, 0x7ff, 0x7ff, 0x7ff,
    0, 0, 0, 0, 0,
  ])

  // What texOut has. The first four are those of GETextureFormat and
  // GEPaletteFormat too.
  var TEXFMT_565 = 0
  var TEXFMT_5551 = 1
  var TEXFMT_4444 = 2
  var TEXFMT_8888 = 3
  var TEXFMT_CLUT8 = 4 // the indices, one byte each: the shader looks them up

  // Core/MemMap.h
  function Memory_IsValidTextureAddress(a) {
    return (
      (a & 15) === 0 && (Memory_IsValidAddress(a) || IsPPGEAtlasFakeAddress(a))
    )
  }

  function GetTextureBufw(level, texaddr, format) {
    var bufw
    // To draw the huge PPGe texture. Without this, the width gets masked away.
    if (IsPPGEAtlasFakeAddress(texaddr)) {
      return gstate[GE_CMD_TEXBUFWIDTH0 + level] & 0x1fff
    }
    bufw = gstate[GE_CMD_TEXBUFWIDTH0 + level] & textureAlignMask16[format]
    if (bufw === 0 && format <= GE_TFMT_DXT5) {
      // If it's less than 16 bytes, use 16 bytes.
      bufw = ((8 * 16) / textureBitsPerPixel[format]) | 0
    }
    return bufw
  }

  // The hash of a texture or a palette: XXH32 of words * 4 bytes.
  //
  // JS: PPSSPP uses XXH3, which needs 64-bit products. It stopped using
  // StableQuickTexHash because of its collisions (#8249), and here that is slower
  // too: 9.8 GB/s, against 12 GB/s (Node 22, 64 KB).
  function TextureHash(src32, pos, words) {
    var a = 606290984
    var b = -2048144777
    var c = 0
    var d = 1640531535
    var h = 374761393
    var end = pos + words
    var end4 = pos + (words & ~3)
    if (words >= 4) {
      for (; pos < end4; pos += 4) {
        a = (a + imul(src32[pos], -2048144777)) | 0
        a = imul((a << 13) | (a >>> 19), -1640531535)
        b = (b + imul(src32[pos + 1], -2048144777)) | 0
        b = imul((b << 13) | (b >>> 19), -1640531535)
        c = (c + imul(src32[pos + 2], -2048144777)) | 0
        c = imul((c << 13) | (c >>> 19), -1640531535)
        d = (d + imul(src32[pos + 3], -2048144777)) | 0
        d = imul((d << 13) | (d >>> 19), -1640531535)
      }
      h =
        (((a << 1) | (a >>> 31)) +
          ((b << 7) | (b >>> 25)) +
          ((c << 12) | (c >>> 20)) +
          ((d << 18) | (d >>> 14))) |
        0
    }
    h = (h + words * 4) | 0
    for (; pos < end; pos++) {
      h = (h + imul(src32[pos], -1028477379)) | 0
      h = imul((h << 17) | (h >>> 15), 668265263)
    }
    h = imul(h ^ (h >>> 15), -2048144777)
    h = imul(h ^ (h >>> 13), -1028477379)
    return (h ^ (h >>> 16)) >>> 0
  }

  // Common/Data/Convert/ColorConv.cpp. The formats are named as there: RGBA8888
  // is 0xAABBGGRR in a word.

  function RGBA4444ToRGBA8888(src) {
    var c =
      (src & 0x000f) |
      ((src & 0x00f0) << 4) |
      ((src & 0x0f00) << 8) |
      ((src & 0xf000) << 12)
    return c | (c << 4)
  }

  function RGBA5551ToRGBA8888(src) {
    var dark =
      ((src & 0x1f) << 3) | ((src & 0x3e0) << 6) | ((src & 0x7c00) << 9)
    // Replicate the top 3 upper bits into the missing lower bits.
    return dark | ((dark >> 5) & 0x070707) | (src & 0x8000 ? 0xff000000 : 0)
  }

  function RGB565ToRGBA8888(src) {
    var rb = ((src & 0x1f) << 3) | ((src & 0xf800) << 8)
    var g = (src & 0x7e0) << 5
    return (
      rb | ((rb >> 5) & 0x070007) | g | ((g >> 6) & 0x300) | (0xff000000 | 0)
    )
  }

  function RGBA8888ToRGB565(value) {
    return (
      ((value >> 3) & 0x1f) | ((value >> 5) & 0x7e0) | ((value >> 8) & 0xf800)
    )
  }

  function RGBA8888ToRGBA5551(value) {
    return (
      ((value >> 3) & 0x1f) |
      ((value >> 6) & 0x3e0) |
      ((value >> 9) & 0x7c00) |
      ((value >> 16) & 0x8000)
    )
  }

  function RGBA8888ToRGBA4444(value) {
    return (
      ((value >> 4) & 0x000f) |
      ((value >> 8) & 0x00f0) |
      ((value >> 12) & 0x0f00) |
      ((value >> 16) & 0xf000)
    )
  }

  // n colors, from src16[s] to dst32[d].
  function ConvertRGBA4444ToRGBA8888(dst32, d, src16, s, n) {
    var i
    for (i = 0; i < n; i++) {
      dst32[d + i] = RGBA4444ToRGBA8888(src16[s + i])
    }
  }

  function ConvertRGBA5551ToRGBA8888(dst32, d, src16, s, n) {
    var i
    for (i = 0; i < n; i++) {
      dst32[d + i] = RGBA5551ToRGBA8888(src16[s + i])
    }
  }

  function ConvertRGB565ToRGBA8888(dst32, d, src16, s, n) {
    var i
    for (i = 0; i < n; i++) {
      dst32[d + i] = RGB565ToRGBA8888(src16[s + i])
    }
  }

  // From the order of the PSP to that of WebGL, and back: two colors in a word.
  function ReverseColors4444(c) {
    return (
      ((c >>> 12) & 0x000f000f) |
      ((c >>> 4) & 0x00f000f0) |
      ((c << 4) & 0x0f000f00) |
      ((c << 12) & 0xf000f000)
    )
  }

  function ReverseColors5551(c) {
    return (
      ((c >>> 15) & 0x00010001) |
      ((c >>> 9) & 0x003e003e) |
      ((c << 1) & 0x07c007c0) |
      ((c << 11) & 0xf800f800)
    )
  }

  function ReverseColors565(c) {
    return (
      ((c >>> 11) & 0x001f001f) |
      (c & 0x07e007e0) |
      ((c << 11) & 0xf800f800)
    )
  }

  // words * 2 colors of a format of 16 bits.
  function ReverseColors(dst32, src32, format, words) {
    var i
    if (format === GE_CMODE_16BIT_ABGR4444) {
      for (i = 0; i < words; i++) {
        dst32[i] = ReverseColors4444(src32[i])
      }
    } else if (format === GE_CMODE_16BIT_ABGR5551) {
      for (i = 0; i < words; i++) {
        dst32[i] = ReverseColors5551(src32[i])
      }
    } else {
      for (i = 0; i < words; i++) {
        dst32[i] = ReverseColors565(src32[i])
      }
    }
  }

  // The buffers. Most textures need no more than this; they grow otherwise.
  var texOut8 = null
  var texOut16 = null
  var texOut32 = null
  // tmpTexBuf32_: an unswizzled texture.
  var texTmp8 = null
  var texTmp16 = null
  var texTmp32 = null

  function TextureDecoder_ReserveOut(bytes) {
    var buffer
    if (!texOut8 || texOut8.length < bytes) {
      buffer = new ArrayBuffer(Math.max(alignUp(bytes, 16), 512 * 512 * 4))
      texOut8 = new Uint8Array(buffer)
      texOut16 = new Uint16Array(buffer)
      texOut32 = new Uint32Array(buffer)
    }
  }

  function TextureDecoder_ReserveTemp(bytes) {
    var buffer
    if (!texTmp8 || texTmp8.length < bytes) {
      buffer = new ArrayBuffer(Math.max(alignUp(bytes, 16), 512 * 512 * 4))
      texTmp8 = new Uint8Array(buffer)
      texTmp16 = new Uint16Array(buffer)
      texTmp32 = new Uint32Array(buffer)
    }
  }

  // The palette. Raw is where we keep the original bytes. Converted is where the
  // colors have the order of WebGL.
  // It's only possible to have 1KB of palette entries, although we allow 2KB in a
  // hack.
  var clutBufRaw32 = new Uint32Array(512)
  var clutBufRaw16 = new Uint16Array(clutBufRaw32.buffer)
  var clutBufRaw8 = new Uint8Array(clutBufRaw32.buffer)
  var clutBufConverted32 = new Uint32Array(512)
  var clutBufConverted16 = new Uint16Array(clutBufConverted32.buffer)

  // Where the level that is being decoded comes from: the heap (where the atlas
  // of PPGe is too, at its fake address) or texTmp. texSrc is in bytes.
  var texSrc8 = null
  var texSrc16 = null
  var texSrc32 = null
  var texSrc = 0

  function SetTextureSourceTemp() {
    texSrc8 = texTmp8
    texSrc16 = texTmp16
    texSrc32 = texTmp32
    texSrc = 0
  }

  function SetTextureSource(texaddr, bytes) {
    var wrapped
    texSrc8 = HEAPU8
    texSrc16 = HEAPU16
    texSrc32 = HEAPU32
    texSrc = Memory_Offset(texaddr)
    if (
      texSrc < VRAM_START + VRAM_SIZE &&
      texSrc >= VRAM_START &&
      texSrc + bytes > VRAM_START + VRAM_SIZE
    ) {
      // It goes on at the start of the VRAM, which only its mirrors have next to
      // the end.
      wrapped = VRAM_START + VRAM_SIZE - texSrc
      TextureDecoder_ReserveTemp(bytes)
      texTmp8.set(HEAPU8.subarray(texSrc, texSrc + wrapped))
      while (wrapped < bytes) {
        texTmp8.set(
          HEAPU8.subarray(
            VRAM_START,
            VRAM_START + Math.min(bytes - wrapped, VRAM_SIZE)
          ),
          wrapped
        )
        wrapped += VRAM_SIZE
      }
      SetTextureSourceTemp()
    }
  }

  // Blocks of 16 bytes by 8 rows, bxc in each row and byc rows of them. pitch32
  // is that of the destination, in words.
  function DoUnswizzleTex16(src32, s, dst32, d, bxc, byc, pitch32) {
    var by
    var bx
    var n
    var dest
    for (by = 0; by < byc; by++) {
      for (bx = 0; bx < bxc; bx++) {
        dest = d + bx * 4
        for (n = 0; n < 8; n++) {
          dst32[dest] = src32[s]
          dst32[dest + 1] = src32[s + 1]
          dst32[dest + 2] = src32[s + 2]
          dst32[dest + 3] = src32[s + 3]
          s += 4
          dest += pitch32
        }
      }
      d += pitch32 * 8
    }
  }

  // How much source a decode actually touches. Rows sit `stride` apart, but each
  // row reads `width` of them, and the two come from independent GE registers - so
  // when width > stride the last row reaches past the end of its own stride.
  // Texels for the linear formats, 4x4 blocks for DXT.
  function SourceExtent(width, stride, rows) {
    if (rows <= 0) {
      return 0
    }
    return stride * rows + (width > stride ? width - stride : 0)
  }

  // Unswizzles the source into texTmp, and makes that the source. bitsPerPixel:
  // 4, 8, 16 or 32.
  function UnswizzleToTemp(w, h, bufw, bitsPerPixel) {
    var rowBytes = (bufw * bitsPerPixel) >> 3
    var rows = (h + 7) & ~7
    var filled = rowBytes * rows
    var bytes = (SourceExtent(w, bufw, rows) * bitsPerPixel + 7) >> 3
    var src32 = texSrc32
    var src = texSrc
    var i
    if (texSrc8 === texTmp8) {
      // It is already there, because of the end of the VRAM.
      TextureDecoder_ReserveOut(filled)
      texOut8.set(texTmp8.subarray(0, filled))
      src32 = texOut32
      src = 0
    }
    TextureDecoder_ReserveTemp(bytes)
    // The part past the stride is not filled by the unswizzling.
    for (i = filled; i < bytes; i++) {
      texTmp8[i] = 0
    }
    // Note: bufw is always aligned to 16 bytes, so there is always a block.
    DoUnswizzleTex16(
      src32,
      src >> 2,
      texTmp32,
      0,
      rowBytes >> 4,
      rows >> 3,
      rowBytes >> 2
    )
    SetTextureSourceTemp()
  }

  // The palette as the texels see it, for each value of an index of 8 bits (or
  // for the 16 of 4 bits, the first ones), with the shift, the mask and the start
  // of gstate.transformClutIndex.
  var texLut32 = new Uint32Array(256)
  var texLutHigh = new Uint32Array(256) // the same, 16 bits higher
  // For each byte of a CLUT4 texture, its two texels in 16 bits.
  var texLutPairs = new Uint32Array(256)

  function PrepareClutLookup(clut, base, count, is32) {
    var shift = gstate_getClutIndexShift()
    var mask = gstate_getClutIndexMask()
    // We need to wrap any entries beyond the first 1024 bytes.
    var start = gstate_getClutIndexStartPos() & (is32 ? 0xff : 0x1ff)
    var i
    for (i = 0; i < count; i++) {
      texLut32[i] = clut[base + (((i >> shift) & mask) | start)]
    }
  }

  // DeIndexTexture4 and DeIndexTexture. The rows of the source are stride bytes
  // apart. They return the and of all the colors, to know the alpha.

  function DeIndexTexture4To16(dst16, dst32, src8, s, stride, w, h) {
    var sum = -1
    var words = w >> 1
    var d = 0
    var v
    var x
    var y
    for (x = 0; x < 256; x++) {
      texLutPairs[x] = texLut32[x & 15] | (texLut32[x >> 4] << 16)
    }
    if (w === 1) {
      for (y = 0; y < h; y++) {
        v = texLut32[src8[s] & 15]
        sum &= v
        dst16[y] = v
        s += stride
      }
      return sum & 0xffff
    }
    for (y = 0; y < h; y++) {
      for (x = 0; x < words; x++) {
        v = texLutPairs[src8[s + x]]
        sum &= v
        dst32[d + x] = v
      }
      d += words
      s += stride
    }
    return sum & (sum >>> 16)
  }

  function DeIndexTexture4To32(dst32, src8, s, stride, w, h) {
    var sum = -1
    var bytes = w >> 1
    var d = 0
    var v
    var a
    var b
    var x
    var y
    for (y = 0; y < h; y++) {
      for (x = 0; x < bytes; x++) {
        v = src8[s + x]
        a = texLut32[v & 15]
        b = texLut32[v >> 4]
        sum &= a & b
        dst32[d] = a
        dst32[d + 1] = b
        d += 2
      }
      if (w === 1) {
        a = texLut32[src8[s] & 15]
        sum &= a
        dst32[d++] = a
      }
      s += stride
    }
    return sum
  }

  function DeIndexTexture8To16(dst16, dst32, src8, src32, s, stride, w, h) {
    var sum = -1
    var words = w >> 2
    var d = 0
    var v
    var a
    var b
    var p
    var x
    var y
    if (w < 4) {
      for (y = 0; y < h; y++) {
        for (x = 0; x < w; x++) {
          v = texLut32[src8[s + x]]
          sum &= v
          dst16[d++] = v
        }
        s += stride
      }
      return sum & 0xffff
    }
    for (x = 0; x < 256; x++) {
      texLutHigh[x] = texLut32[x] << 16
    }
    for (y = 0; y < h; y++) {
      p = s >> 2
      for (x = 0; x < words; x++) {
        v = src32[p + x]
        a = texLut32[v & 255] | texLutHigh[(v >>> 8) & 255]
        b = texLut32[(v >>> 16) & 255] | texLutHigh[v >>> 24]
        sum &= a & b
        dst32[d] = a
        dst32[d + 1] = b
        d += 2
      }
      s += stride
    }
    return sum & (sum >>> 16)
  }

  function DeIndexTexture8To32(dst32, src8, s, stride, w, h) {
    var sum = -1
    var d = 0
    var v
    var x
    var y
    for (y = 0; y < h; y++) {
      for (x = 0; x < w; x++) {
        v = texLut32[src8[s + x]]
        sum &= v
        dst32[d + x] = v
      }
      d += w
      s += stride
    }
    return sum
  }

  // Indices of 16 or 32 bits, which few games have: dst and src are of any of the
  // types, and here s and stride are in elements.
  function DeIndexTextureWide(dst, src, s, stride, w, h, clut, base, is32) {
    var shift = gstate_getClutIndexShift()
    var mask = gstate_getClutIndexMask()
    var start = gstate_getClutIndexStartPos() & (is32 ? 0xff : 0x1ff)
    var sum = -1
    var d = 0
    var v
    var x
    var y
    for (y = 0; y < h; y++) {
      for (x = 0; x < w; x++) {
        v = clut[base + (((src[s + x] >>> shift) & mask) | start)]
        sum &= v
        dst[d + x] = v
      }
      d += w
      s += stride
    }
    return sum
  }

  // Whether the and of the colors of a palette format in the order of WebGL says
  // that all of them are opaque.
  function IsAlphaSumFull(sum, format) {
    if (format === GE_CMODE_16BIT_ABGR4444) {
      return (sum & 0x000f) === 0x000f
    }
    if (format === GE_CMODE_16BIT_ABGR5551) {
      return (sum & 0x0001) === 0x0001
    }
    if (format === GE_CMODE_32BIT_ABGR8888) {
      return sum >>> 24 === 0xff
    }
    return true
  }

  function ReadIndexedTex(w, h, level, bitsPerIndex, bufw, swizzled) {
    // Misshitsu no Sacrifice has separate CLUT data, this is a hack to allow it.
    // Normally separate CLUTs are not allowed for 8-bit or higher indices.
    var mipmapShareClut =
      gstate_isClutSharedForMipmaps() || gstate_getClutLoadBlocks() !== 0x40
    var base = mipmapShareClut ? 0 : (level & 1) * 256
    var palFormat = gstate_getClutPaletteFormat()
    var is32 = palFormat === GE_CMODE_32BIT_ABGR8888
    var clut = is32 ? clutBufRaw32 : clutBufConverted16
    var sum
    if (swizzled) {
      UnswizzleToTemp(w, h, bufw, bitsPerIndex)
    }
    if (bitsPerIndex === 8) {
      PrepareClutLookup(clut, base, 256, is32)
      if (is32) {
        sum = DeIndexTexture8To32(texOut32, texSrc8, texSrc, bufw, w, h)
      } else {
        sum = DeIndexTexture8To16(
          texOut16,
          texOut32,
          texSrc8,
          texSrc32,
          texSrc,
          bufw,
          w,
          h
        )
      }
    } else {
      sum = DeIndexTextureWide(
        is32 ? texOut32 : texOut16,
        bitsPerIndex === 16 ? texSrc16 : texSrc32,
        bitsPerIndex === 16 ? texSrc >> 1 : texSrc >> 2,
        bufw,
        w,
        h,
        clut,
        base,
        is32
      )
    }
    return IsAlphaSumFull(sum, palFormat)
  }

  // The formats without a palette. s and stride are in elements of 16 or 32 bits.
  // They return the and of all the texels, in the order of the PSP.

  function DecodeTexture16(dst16, dst32, src16, src32, s, stride, w, h, format) {
    var sum = -1
    var words = w >> 1
    var d = 0
    var p
    var c
    var x
    var y
    if (w === 1) {
      for (y = 0; y < h; y++) {
        c = src16[s]
        sum &= c
        dst16[y] =
          format === GE_TFMT_4444
            ? ReverseColors4444(c)
            : format === GE_TFMT_5551
              ? ReverseColors5551(c)
              : ReverseColors565(c)
        s += stride
      }
      return sum & 0xffff
    }
    for (y = 0; y < h; y++) {
      p = s >> 1
      if (format === GE_TFMT_4444) {
        for (x = 0; x < words; x++) {
          c = src32[p + x]
          sum &= c
          dst32[d + x] =
            ((c >>> 12) & 0x000f000f) |
            ((c >>> 4) & 0x00f000f0) |
            ((c << 4) & 0x0f000f00) |
            ((c << 12) & 0xf000f000)
        }
      } else if (format === GE_TFMT_5551) {
        for (x = 0; x < words; x++) {
          c = src32[p + x]
          sum &= c
          dst32[d + x] =
            ((c >>> 15) & 0x00010001) |
            ((c >>> 9) & 0x003e003e) |
            ((c << 1) & 0x07c007c0) |
            ((c << 11) & 0xf800f800)
        }
      } else {
        for (x = 0; x < words; x++) {
          c = src32[p + x]
          dst32[d + x] =
            ((c >>> 11) & 0x001f001f) |
            (c & 0x07e007e0) |
            ((c << 11) & 0xf800f800)
        }
      }
      d += words
      s += stride
    }
    return sum & (sum >>> 16)
  }

  // CopyAndSumMask32
  function DecodeTexture32(dst32, src32, s, stride, w, h) {
    var sum = -1
    var d = 0
    var c
    var x
    var y
    for (y = 0; y < h; y++) {
      for (x = 0; x < w; x++) {
        c = src32[s + x]
        sum &= c
        dst32[d + x] = c
      }
      d += w
      s += stride
    }
    return sum
  }

  // S3TC / DXT Decoder.
  // The parts are in the reverse order, as compared to PC. A block of DXT1 has
  // four bytes of indices, one for each line, and two colors of 16 bits. After
  // that, DXT3 has the alpha of each line in 16 bits, and DXT5 48 bits of
  // indices, three for each texel, and two values of 8 bits.
  var dxtColors = new Int32Array(4)
  var dxtAlpha = new Int32Array(8)
  var dxtAlphaMode = false

  function DecodeDXTColors(c1, c2, alpha) {
    var blue1 = (c1 << 3) & 0xf8
    var blue2 = (c2 << 3) & 0xf8
    var green1 = (c1 >> 3) & 0xfc
    var green2 = (c2 >> 3) & 0xfc
    var red1 = (c1 >> 8) & 0xf8
    var red2 = (c2 >> 8) & 0xf8
    dxtColors[0] = alpha | (blue1 << 16) | (green1 << 8) | red1
    dxtColors[1] = alpha | (blue2 << 16) | (green2 << 8) | red2
    if (c1 > c2) {
      dxtColors[2] =
        alpha |
        (((blue1 + blue1 + blue2) / 3) << 16) |
        (((green1 + green1 + green2) / 3) << 8) |
        ((red1 + red1 + red2) / 3)
      dxtColors[3] =
        alpha |
        (((blue2 + blue2 + blue1) / 3) << 16) |
        (((green2 + green2 + green1) / 3) << 8) |
        ((red2 + red2 + red1) / 3)
      dxtAlphaMode = false
    } else {
      // Average - these are always left shifted, so no need to worry about ties.
      dxtColors[2] =
        alpha |
        (((blue1 + blue2) >> 1) << 16) |
        (((green1 + green2) >> 1) << 8) |
        ((red1 + red2) >> 1)
      dxtColors[3] = 0
      dxtAlphaMode = true
    }
  }

  // Alpha 0 to 7 of a block, already in the top byte.
  function DecodeDXT5Alpha(alpha1, alpha2) {
    var steps = alpha1 > alpha2 ? 7 : 5
    var n
    dxtAlpha[0] = alpha1 << 24
    dxtAlpha[1] = alpha2 << 24
    // These weights multiply alpha1/alpha2 to fixed 8.8 point.
    for (n = 1; n < steps; n++) {
      dxtAlpha[n + 1] =
        ((((alpha1 * ((steps - n) << 8)) / steps) | 0) +
          (((alpha2 * (n << 8)) / steps) | 0) +
          31) >>
        8 <<
        24
    }
    if (steps === 5) {
      dxtAlpha[6] = 0
      dxtAlpha[7] = 255 << 24
    }
  }

  // All the blocks of a texture; p is in bytes. dst32 has a pitch of w. Returns
  // whether every texel is opaque.
  function DecodeDXT1Blocks(dst32, src8, src16, p, w, h, blocksPerRow) {
    var cols = Math.min(w, 4)
    var colorMask = (1 << (cols * 2)) - 1
    var solid = true
    var block
    var line
    var rows
    var any
    var d
    var i
    var x
    var y
    for (y = 0; y < h; y += 4) {
      block = p + (y >> 2) * blocksPerRow * 8
      rows = Math.min(h - y, 4)
      for (x = 0; x < w; x += 4) {
        DecodeDXTColors(
          src16[(block + 4) >> 1],
          src16[(block + 6) >> 1],
          0xff000000 | 0
        )
        d = y * w + x
        any = 0
        for (i = 0; i < rows; i++) {
          line = src8[block + i]
          any |= line & (line >> 1) & 0x55 & colorMask
          dst32[d] = dxtColors[line & 3]
          if (cols > 1) {
            dst32[d + 1] = dxtColors[(line >> 2) & 3]
          }
          if (cols > 2) {
            dst32[d + 2] = dxtColors[(line >> 4) & 3]
            dst32[d + 3] = dxtColors[line >> 6]
          }
          d += w
        }
        if (dxtAlphaMode && any) {
          solid = false
        }
        block += 8
      }
    }
    return solid
  }

  function DecodeDXT3Blocks(dst32, src8, src16, p, w, h, blocksPerRow) {
    var cols = Math.min(w, 4)
    var block
    var line
    var alpha
    var rows
    var d
    var i
    var x
    var y
    for (y = 0; y < h; y += 4) {
      block = p + (y >> 2) * blocksPerRow * 16
      rows = Math.min(h - y, 4)
      for (x = 0; x < w; x += 4) {
        // Keep alpha zero for non-DXT1 to skip masking the colors.
        DecodeDXTColors(src16[(block + 4) >> 1], src16[(block + 6) >> 1], 0)
        d = y * w + x
        for (i = 0; i < rows; i++) {
          line = src8[block + i]
          alpha = src16[((block + 8) >> 1) + i]
          dst32[d] = dxtColors[line & 3] | (alpha << 28)
          if (cols > 1) {
            dst32[d + 1] =
              dxtColors[(line >> 2) & 3] | ((alpha << 24) & 0xf0000000)
          }
          if (cols > 2) {
            dst32[d + 2] =
              dxtColors[(line >> 4) & 3] | ((alpha << 20) & 0xf0000000)
            dst32[d + 3] = dxtColors[line >> 6] | ((alpha << 16) & 0xf0000000)
          }
          d += w
        }
        block += 16
      }
    }
  }

  function DecodeDXT5Blocks(dst32, src8, src16, p, w, h, blocksPerRow) {
    var cols = Math.min(w, 4)
    var block
    var line
    var alpha
    var low
    var middle
    var high
    var rows
    var d
    var i
    var x
    var y
    for (y = 0; y < h; y += 4) {
      block = p + (y >> 2) * blocksPerRow * 16
      rows = Math.min(h - y, 4)
      for (x = 0; x < w; x += 4) {
        DecodeDXTColors(src16[(block + 4) >> 1], src16[(block + 6) >> 1], 0)
        DecodeDXT5Alpha(src8[block + 14], src8[block + 15])
        // 48 bits, 3 bit index per pixel, 12 bits per line.
        low = src16[(block + 8) >> 1]
        middle = src16[(block + 10) >> 1]
        high = src16[(block + 12) >> 1]
        d = y * w + x
        for (i = 0; i < rows; i++) {
          line = src8[block + i]
          if (i === 0) {
            alpha = low
          } else if (i === 1) {
            alpha = (low >> 12) | (middle << 4)
          } else if (i === 2) {
            alpha = (middle >> 8) | (high << 8)
          } else {
            alpha = high >> 4
          }
          dst32[d] = dxtColors[line & 3] | dxtAlpha[alpha & 7]
          if (cols > 1) {
            dst32[d + 1] =
              dxtColors[(line >> 2) & 3] | dxtAlpha[(alpha >> 3) & 7]
          }
          if (cols > 2) {
            dst32[d + 2] =
              dxtColors[(line >> 4) & 3] | dxtAlpha[(alpha >> 6) & 7]
            dst32[d + 3] = dxtColors[line >> 6] | dxtAlpha[(alpha >> 9) & 7]
          }
          d += w
        }
        block += 16
      }
    }
  }

  // How many rows of texels fit in the memory there is, when not all do. This
  // might land on 0, but try to decode what we can.
  function DecodeDXTBlocks(format, texaddr, w, h, bufw, available) {
    var blockBytes = format === GE_TFMT_DXT1 ? 8 : 16
    // Blocks are laid out in rows of bufw/4, but a row decodes w/4 of them - and
    // when w > bufw that runs on into the next row's blocks.
    var blocksPerRow = Math.max(bufw >> 2, 1)
    var rowBlocks = (w + 3) >> 2
    var needed = SourceExtent(rowBlocks, blocksPerRow, (h + 3) >> 2) * blockBytes
    var fullHeight = h
    var blocks
    var lastRowBlocks
    if (needed > available) {
      blocks = Math.floor(available / blockBytes)
      lastRowBlocks = Math.max(rowBlocks, blocksPerRow)
      h =
        blocks >= lastRowBlocks
          ? (Math.floor((blocks - lastRowBlocks) / blocksPerRow) + 1) * 4
          : 0
      needed = available
      fillArray(texOut32, 0, 0, w * fullHeight)
    }
    SetTextureSource(texaddr, needed)
    if (format === GE_TFMT_DXT1) {
      return DecodeDXT1Blocks(
        texOut32,
        texSrc8,
        texSrc16,
        texSrc,
        w,
        h,
        blocksPerRow
      )
    }
    if (format === GE_TFMT_DXT3) {
      DecodeDXT3Blocks(texOut32, texSrc8, texSrc16, texSrc, w, h, blocksPerRow)
    } else {
      DecodeDXT5Blocks(texOut32, texSrc8, texSrc16, texSrc, w, h, blocksPerRow)
    }
    // Just report that we don't have full alpha, since these formats are made for
    // that.
    return false
  }

  // Used for converting CLUT4 to CLUT8, and to unpack the rows of CLUT8.
  function CopyIndices(dst8, src8, s, stride, w, h, is4Bit) {
    var d = 0
    var x
    var y
    for (y = 0; y < h; y++) {
      if (is4Bit) {
        for (x = 0; x < w; x++) {
          dst8[d + x] = (src8[s + (x >> 1)] >> ((x & 1) << 2)) & 15
        }
      } else {
        for (x = 0; x < w; x++) {
          dst8[d + x] = src8[s + x]
        }
      }
      d += w
      s += stride
    }
  }

  // The format that DecodeTextureLevel leaves in texOut.
  function GetTextureDestFormat(format, clutformat) {
    if (format >= GE_TFMT_CLUT4 && format <= GE_TFMT_CLUT32) {
      return clutformat
    }
    return format < 4 ? format : TEXFMT_8888
  }

  // Decodes a level of the texture that gstate describes into texOut. Returns
  // whether all of it is opaque (TextureAlpha::Solid).
  function DecodeTextureLevel(format, clutformat, texaddr, level, bufw, toClut8) {
    var w = gstate_getTextureWidth(level)
    var h = gstate_getTextureHeight(level)
    var swizzled = gstate_isTextureSwizzled()
    var bpp = textureBitsPerPixel[format]
    var outBytes
    var rows
    var needed
    var available
    var availableTexels
    var lastRowTexels
    var base
    var is32
    var sum
    var i

    if (Memory_IsVRAMAddress(texaddr) && texaddr & 0x200000) {
      // A swizzled mirror. Technically 2 and 6 are slightly different, but this is
      // better than nothing probably. We should only see this with depth textures
      // anyway.
      swizzled = !swizzled
    }

    outBytes = toClut8
      ? w * h
      : GetTextureDestFormat(format, clutformat) === TEXFMT_8888
        ? w * h * 4
        : w * h * 2
    TextureDecoder_ReserveOut(outBytes)

    // The address, the stride and the size are all up to the game.
    available = IsPPGEAtlasFakeAddress(texaddr)
      ? PPGE_ATLAS_FAKE_ADDRESS + g_ppgeAtlasFakeSize - texaddr
      : Memory_ValidSize(texaddr, 0xffffffff)
    // Swizzled textures are read in 8-row blocks, rounding the height up.
    rows = swizzled ? (h + 7) & ~7 : h
    needed = Math.ceil((bpp * SourceExtent(w, bufw, rows)) / 8)
    if (bpp > 0 && needed > available) {
      ERROR_LOG(
        "TexCache",
        "Texture extends beyond valid RAM: %08x + %d x %d (w=%d)",
        texaddr,
        bufw,
        h,
        w
      )
      // Drop rows until the last one's w texels fit too, not just its stride.
      availableTexels = Math.floor((available * 8) / bpp)
      lastRowTexels = Math.max(w, bufw)
      h =
        bufw > 0 && availableTexels >= lastRowTexels
          ? Math.floor((availableTexels - lastRowTexels) / bufw) + 1
          : 0
      if (swizzled) {
        h &= ~7
      }
      needed = available
      fillArray(texOut8, 0, 0, outBytes)
    }
    if (format >= GE_TFMT_DXT1 && format <= GE_TFMT_DXT5) {
      return DecodeDXTBlocks(format, texaddr, w, h, bufw, available)
    }
    SetTextureSource(texaddr, needed)

    switch (format) {
      case GE_TFMT_CLUT4:
        if (swizzled) {
          UnswizzleToTemp(w, h, bufw, 4)
        }
        if (toClut8) {
          CopyIndices(texOut8, texSrc8, texSrc, bufw >> 1, w, h, true)
          // We can't know anything about alpha.
          return false
        }
        base = gstate_isClutSharedForMipmaps() ? 0 : level * 16
        is32 = clutformat === GE_CMODE_32BIT_ABGR8888
        PrepareClutLookup(
          is32 ? clutBufRaw32 : clutBufConverted16,
          base,
          16,
          is32
        )
        if (is32) {
          sum = DeIndexTexture4To32(texOut32, texSrc8, texSrc, bufw >> 1, w, h)
        } else {
          sum = DeIndexTexture4To16(
            texOut16,
            texOut32,
            texSrc8,
            texSrc,
            bufw >> 1,
            w,
            h
          )
        }
        return IsAlphaSumFull(sum, clutformat)

      case GE_TFMT_CLUT8:
        if (toClut8) {
          if (swizzled) {
            UnswizzleToTemp(w, h, bufw, 8)
          }
          CopyIndices(texOut8, texSrc8, texSrc, bufw, w, h, false)
          return false
        }
        return ReadIndexedTex(w, h, level, 8, bufw, swizzled)

      case GE_TFMT_CLUT16:
        return ReadIndexedTex(w, h, level, 16, bufw, swizzled)

      case GE_TFMT_CLUT32:
        return ReadIndexedTex(w, h, level, 32, bufw, swizzled)

      case GE_TFMT_4444:
      case GE_TFMT_5551:
      case GE_TFMT_5650:
        if (swizzled) {
          UnswizzleToTemp(w, h, bufw, 16)
        }
        sum = DecodeTexture16(
          texOut16,
          texOut32,
          texSrc16,
          texSrc32,
          texSrc >> 1,
          bufw,
          w,
          h,
          format
        )
        if (format === GE_TFMT_5650) {
          return true
        }
        i = format === GE_TFMT_4444 ? 0xf000 : 0x8000
        return (sum & i) === i

      case GE_TFMT_8888:
        if (swizzled) {
          UnswizzleToTemp(w, h, bufw, 32)
        }
        sum = DecodeTexture32(texOut32, texSrc32, texSrc >> 2, bufw, w, h)
        return sum >>> 24 === 0xff

      default:
        ERROR_LOG("TexCache", "Unknown Texture Format %d!!!", format)
        return false
    }
  }

  // Whether the first count colors of a raw palette are all opaque.
  function CheckCLUTAlpha(clutFormat, count) {
    var sum = -1
    var i
    if (clutFormat === GE_CMODE_16BIT_BGR5650) {
      return true
    }
    if (clutFormat === GE_CMODE_32BIT_ABGR8888) {
      for (i = 0; i < count; i++) {
        sum &= clutBufRaw32[i]
      }
      return sum >>> 24 === 0xff
    }
    for (i = 0; i < count; i++) {
      sum &= clutBufRaw16[i]
    }
    i = clutFormat === GE_CMODE_16BIT_ABGR4444 ? 0xf000 : 0x8000
    return (sum & i) === i
  }
