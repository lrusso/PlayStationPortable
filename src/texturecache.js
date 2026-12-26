  // GPU/Common/TextureCacheCommon.cpp, GPU/GLES/TextureCacheGLES.cpp,
  // GPU/Common/TextureShaderCommon.cpp, GPU/Common/DepalettizeShaderCommon.cpp
  // and their headers: which texture a draw has. It may be one decoded from the
  // memory of the PSP (kept while its hash is the same), a framebuffer, or either
  // of them passed through a palette by a shader. Texture packs, scaling and the
  // dumping of textures are left out.
  //
  // For the other sections:
  //   textureCache_Init(), textureCache_Shutdown()
  //   textureCache_StartFrame()         once a frame
  //   textureCache_LoadClut(addr, bytes)
  //   textureCache_ApplyTexture(doBind) binds the texture of gstate to the unit
  //     0 (and its palette to TEX_SLOT_CLUT, if the shader needs it), and returns
  //     textureCache_result, for:
  //   textureCache_ApplySampler(result, flatZ, pixelMapped)
  //   textureCache_Invalidate(addr, size, type), textureCache_InvalidateAll(type)
  //   textureCache_NotifyFramebuffer(vfb, NOTIFY_FB_CREATED...)
  //   textureCache_InvalidateDepalPasses(vfb)
  //   textureCache_ForgetLastTexture()  the unit 0 has something else now
  //   textureCache_Clear(deleteThem), textureCache_ClearNextFrame()
  //   textureCache_NumLoadedTextures(), textureCache_NumSecondaryTextures()

  // If a texture hasn't been seen for this many frames, get rid of it.
  var TEXTURE_KILL_AGE = 200
  var TEXTURE_SECOND_KILL_AGE = 100
  // Used when there are multiple CLUT variants of a texture, to avoid blowing up
  // memory. See #10418
  var TEXTURE_KILL_AGE_CLUT = 6
  var TEXTURE_CLUT_VARIANTS_MIN = 6

  // Try to be prime to other decimation intervals.
  var TEXCACHE_DECIMATION_INTERVAL = 13

  // Below these sizes (see EstimateTexMemoryUsage) nothing is evicted. Above
  // them, textures that haven't been used for the kill age are.
  var TEXCACHE_MIN_PRESSURE = 128 * 1024 * 1024
  var TEXCACHE_SECOND_MIN_PRESSURE = 32 * 1024 * 1024

  // Decimate() only evicts textures unused for TEXTURE_SECOND_KILL_AGE frames, so
  // a texture rewritten many times per frame fills the secondary cache with
  // versions faster than they age. Above either of these, the least recently used
  // ones go right away.
  var TEXCACHE_SECOND_MAX_BYTES = 128 * 1024 * 1024
  var TEXCACHE_SECOND_MAX_ENTRIES = 4096

  var DEPAL_TEXTURE_OLD_AGE = 120

  // enum class TexStatus
  var TexStatus_VIDEO = 1 << 0
  var TexStatus_ALPHA_SOLID = 1 << 2 // Has no alpha channel, or always solid.
  var TexStatus_MANY_CLUT_VARIANTS = 1 << 3
  var TexStatus_RELIABLE = 1 << 4 // Its hash will never change: the PPGe atlas.
  var TexStatus_HASH_RECHECK = 1 << 6 // Something may have written over it.
  var TexStatus_IS_3D = 1 << 10
  var TexStatus_NO_MIPS = 1 << 11 // Has bad or unusable mipmap levels.
  var TexStatus_FRAMEBUFFER_OVERLAP = 1 << 12
  var TexStatus_IS_PPGE_ATLAS = 1 << 13
  // Decoded as plain CLUT8 indices instead of all the way to colors.
  var TexStatus_CLUT8_INDEXED = 1 << 14
  var TexStatus_CLUT_GPU = 1 << 15

  // The formats of WebGL for the TEXFMT_* of texturedecoder.js.
  var texGLInternalFormat = [0x8d62, 0x8057, 0x8056, 0x8058, 0x8229]
  var texGLFormat = [0x1907, 0x1908, 0x1908, 0x1908, 0x1903]
  var texGLType = [0x8363, 0x8034, 0x8033, 0x1401, 0x1401]
  var texGLBytes = [2, 2, 2, 4, 1]

  // MinFiltGL: mipEnable * 4 + mipFilt * 2 + minFilt
  var texGLMinFilt = [
    0x2600, 0x2601, 0x2600, 0x2601, 0x2700, 0x2701, 0x2702, 0x2703,
  ]

  // An entry of the cache, with its texture of WebGL and the parameters that the
  // texture has.
  function TexCacheEntry() {
    this.status = 0
    this.format = 0
    this.maxLevel = 0
    this.addr = 0
    this.dim = 0
    this.bufw = 0
    this.maxSeenV = 0
    this.fullhash = 0
    this.cluthash = 0
    this.lastFrame = 0
    this.lastSyncDomain = 0
    // Bytes of memory the texture takes, set when it's built.
    this.hostMemorySize = 0
    // The level that it is of, see textureCache_ConstLevel.
    this.constLevel = 0
    // GLRTexture
    this.texture = null
    this.target = 0x0de1
    this.wrapS = 0x2901
    this.wrapT = 0x2901
    this.magFilter = 0x2601
    this.minFilter = 0x2702
    this.anisotropy = 1
    this.minLod = -1000
    this.maxLod = 1000
    // TexCacheMap
    this.keyHi = 0
    this.keyLo = 0
    this.next = null
    this.index = 0
    this.start = 0
    this.end = 0
    this.isBig = false
  }

  // This is the full size in RAM, not the half size we use sometimes as a "safe"
  // underestimate. And also not the exact hashed size, see ComputeTextureHash.
  TexCacheEntry.prototype.SizeInRAM = function () {
    return (
      (textureBitsPerPixel[this.format] *
        this.bufw *
        (1 << ((this.dim >> 8) & 0xf))) /
      8
    )
  }

  TexCacheEntry.prototype.MatchesProperties = function (
    dim,
    format,
    maxLevel,
    constLevel
  ) {
    return (
      this.dim === dim &&
      this.format === format &&
      this.maxLevel === maxLevel &&
      this.constLevel === constLevel
    )
  }

  TexCacheEntry.prototype.EstimateTexMemoryUsage = function () {
    return this.hostMemorySize !== 0
      ? this.hostMemorySize
      : this.EstimatePSPSizeMemoryUsage()
  }

  // The size of the texture's level 0, in 32 bits for the CLUT formats.
  TexCacheEntry.prototype.EstimatePSPSizeMemoryUsage = function () {
    var pixelSize = this.format <= GE_TFMT_4444 ? 2 : 4
    return pixelSize << ((this.dim & 0xf) + ((this.dim >> 8) & 0xf))
  }

  // The cache: TexCache and TexCacheMap.
  //
  // JS: a hash table with a key of 64 bits in two halves, instead of a map. The
  // entries of an ordered one are also in a list by address, the high half of the
  // key, which replaces the walks from lower_bound to upper_bound and the index of
  // ranges. The list of the other, the secondary cache, has no order.
  var TEXMAP_BUCKETS = 4096
  // Ranges longer than this are also in big, so a few large ones don't widen
  // every search.
  var TEXMAP_BIG_RANGE = 0x10000

  function TexCacheMap(ordered) {
    this.ordered = ordered
    this.buckets = new Array(TEXMAP_BUCKETS)
    this.list = []
    this.big = []
    this.Clear()
  }

  TexCacheMap.prototype.Clear = function () {
    fillArray(this.buckets, null, 0, TEXMAP_BUCKETS)
    this.list.length = 0
    this.big.length = 0
  }

  TexCacheMap.prototype.Bucket = function (hi, lo) {
    var h = imul(hi, 0x9e3779b1) ^ imul(lo, 0x85ebca77)
    return (h ^ (h >>> 15)) & (TEXMAP_BUCKETS - 1)
  }

  TexCacheMap.prototype.Find = function (hi, lo) {
    var entry = this.buckets[this.Bucket(hi, lo)]
    while (entry !== null && (entry.keyHi !== hi || entry.keyLo !== lo)) {
      entry = entry.next
    }
    return entry
  }

  // The place in the list of the first entry at addr or after it.
  TexCacheMap.prototype.LowerBound = function (addr) {
    var list = this.list
    var low = 0
    var high = list.length
    var middle
    while (low < high) {
      middle = (low + high) >> 1
      if (list[middle].keyHi < addr) {
        low = middle + 1
      } else {
        high = middle
      }
    }
    return low
  }

  // hi and lo are signed integers. Those of an ordered one must be positive.
  TexCacheMap.prototype.Insert = function (hi, lo, entry) {
    var bucket = this.Bucket(hi, lo)
    entry.keyHi = hi
    entry.keyLo = lo
    entry.next = this.buckets[bucket]
    this.buckets[bucket] = entry
    if (this.ordered) {
      this.list.splice(this.LowerBound(hi), 0, entry)
      this.AddRange(entry)
    } else {
      entry.index = this.list.length
      this.list.push(entry)
    }
  }

  // Takes the entry out, without deleting its texture.
  TexCacheMap.prototype.Remove = function (entry) {
    var bucket = this.Bucket(entry.keyHi, entry.keyLo)
    var other = this.buckets[bucket]
    var i
    if (other === entry) {
      this.buckets[bucket] = entry.next
    } else {
      while (other.next !== entry) {
        other = other.next
      }
      other.next = entry.next
    }
    entry.next = null
    if (this.ordered) {
      i = this.LowerBound(entry.keyHi)
      while (this.list[i] !== entry) {
        i++
      }
      this.list.splice(i, 1)
      this.RemoveRange(entry)
    } else {
      other = this.list.pop()
      if (other !== entry) {
        this.list[entry.index] = other
        other.index = entry.index
      }
    }
  }

  TexCacheMap.prototype.AddRange = function (entry) {
    // Intentional underestimate here.
    entry.start = entry.keyHi
    entry.end = entry.keyHi + entry.SizeInRAM() / 2
    entry.isBig = entry.end - entry.start > TEXMAP_BIG_RANGE
    if (entry.isBig) {
      this.big.push(entry)
    }
  }

  TexCacheMap.prototype.RemoveRange = function (entry) {
    if (entry.isBig) {
      this.big.splice(this.big.indexOf(entry), 1)
      entry.isBig = false
    }
  }

  // bufw is part of the range.
  TexCacheMap.prototype.SetBufw = function (entry, bufw) {
    if (entry.bufw !== bufw) {
      this.RemoveRange(entry)
      entry.bufw = bufw
      this.AddRange(entry)
    }
  }

  // Sets the bits of status in the entries whose range overlaps [start, end),
  // among those starting at or after searchStart.
  TexCacheMap.prototype.MarkOverlapping = function (searchStart, start, end, bits) {
    var list = this.list
    var big = this.big
    var i = this.LowerBound(Math.max(start - TEXMAP_BIG_RANGE, 0))
    var entry
    for (; i < list.length; i++) {
      entry = list[i]
      if (entry.start >= end) {
        break
      }
      if (entry.start >= searchStart && start < entry.end) {
        entry.status |= bits
      }
    }
    for (i = 0; i < big.length; i++) {
      entry = big[i]
      if (entry.start >= searchStart && start < entry.end && end > entry.start) {
        entry.status |= bits
      }
    }
  }

  // Sets the bits of status in the entries that start in [start, end). Returns
  // how many there are.
  TexCacheMap.prototype.MarkStarting = function (start, end, bits) {
    var list = this.list
    var first = this.LowerBound(start)
    var i = first
    while (i < list.length && list[i].keyHi < end) {
      list[i].status |= bits
      i++
    }
    return i - first
  }

  TexCacheMap.prototype.SizeEstimate = function () {
    var list = this.list
    var size = 0
    var i
    for (i = 0; i < list.length; i++) {
      size += list[i].EstimateTexMemoryUsage()
    }
    return size
  }

  // Drops the entries that nothing has used for killAge frames, or killAgeClut if
  // there are many with other palettes.
  TexCacheMap.prototype.DropOld = function (killAge, killAgeClut) {
    var now = gpuStats.totals.numFlips
    var list = this.list
    var i
    var age
    // Backwards: removing one only moves those that were seen already.
    for (i = list.length - 1; i >= 0; i--) {
      age = list[i].status & TexStatus_MANY_CLUT_VARIANTS ? killAgeClut : killAge
      if (list[i].lastFrame + age < now) {
        textureCache_ReleaseTexture(list[i])
        this.Remove(list[i])
      }
    }
  }

  var textureCache_cache = new TexCacheMap(true)
  var textureCache_secondCache = new TexCacheMap(false)
  var textureCache_decimationCounter = TEXCACHE_DECIMATION_INTERVAL
  var textureCache_clearNextFrame = false
  var textureCache_initialized = false

  // The entry whose texture is in the unit 0, if it is of one.
  var textureCache_boundEntry = null
  // What is bound when there is no texture.
  var textureCache_nullTexture = null

  // The palette: clutBufRaw32 and the others are in texturedecoder.js.
  var textureCache_clutLastFormat = -1
  var textureCache_clutHash = 0
  var textureCache_clutTotalBytes = 0
  var textureCache_clutMaxBytes = 0
  // The framebuffer that the palette was loaded from, or -1.
  var textureCache_clutRenderAddress = -1
  var textureCache_clutRenderOffset = 0
  var textureCache_clutRenderFormat = 0
  var textureCache_dynamicClutTemp = null
  var textureCache_dynamicClutFbo = null

  // Conversions of framebuffers that are kept for the other draws of the frame.
  var textureCache_depalPasses = []
  var textureCache_depalPassFrame = 0

  // TextureApplyResult: there is only one, which ApplyTexture fills.
  var textureCache_result = {
    texCacheEntry: null,
    framebuffer: null,
    framebufferTextureChannel: RASTER_COLOR,
  }

  function textureCache_Init() {
    if (textureCache_initialized) {
      return
    }
    textureCache_initialized = true
    if (gl) {
      glc_OnLost(textureCache_DeviceLost)
      glc_OnRestore(textureCache_DeviceRestore)
    }
    textureCache_Reset()
  }

  function textureCache_Shutdown() {
    textureCache_Clear(true)
    clutTextureCache_Clear()
    textureCache_Reset()
    if (gl) {
      glc_DeleteTexture(textureCache_nullTexture)
    }
    textureCache_nullTexture = null
    textureCache_initialized = false
  }

  function textureCache_Reset() {
    // Zap so we get consistent behavior if the game fails to load some of the
    // CLUT.
    fillArray(clutBufRaw32, 0)
    fillArray(clutBufConverted32, 0)
    textureCache_decimationCounter = TEXCACHE_DECIMATION_INTERVAL
    textureCache_clearNextFrame = false
    textureCache_boundEntry = null
    textureCache_clutLastFormat = -1
    textureCache_clutHash = 0
    textureCache_clutTotalBytes = 0
    textureCache_clutMaxBytes = 0
    textureCache_clutRenderAddress = -1
    textureCache_clutRenderOffset = 0
    textureCache_clutRenderFormat = 0
    textureCache_result.texCacheEntry = null
    textureCache_result.framebuffer = null
  }

  function textureCache_StartFrame() {
    var i
    textureCache_Init()
    textureCache_ForgetLastTexture()
    textureCache_depalPassFrame++
    for (i = textureCache_depalPasses.length - 1; i >= 0; i--) {
      if (textureCache_depalPassFrame - textureCache_depalPasses[i].frame > 60) {
        glc_DeleteFBO(textureCache_depalPasses[i].fbo)
        textureCache_depalPasses.splice(i, 1)
      }
    }
    clutTextureCache_Decimate()
    if (textureCache_clearNextFrame) {
      textureCache_Clear(true)
      textureCache_clearNextFrame = false
    } else {
      textureCache_Decimate(false)
    }
  }

  function textureCache_ForgetLastTexture() {
    textureCache_boundEntry = null
  }

  // Nothing here depends on the settings: they are read with each texture.
  function textureCache_NotifyConfigChanged() {}

  function textureCache_NumLoadedTextures() {
    return textureCache_cache.list.length
  }

  function textureCache_NumSecondaryTextures() {
    return textureCache_secondCache.list.length
  }

  // Samplers ------------------------------------------------------------------

  // SamplerCacheKey. The levels and the bias are 8.8 fixed point. There is only
  // one, which is filled each time.
  var samplerKey = {
    maxLevel: 0,
    minLevel: 0,
    lodBias: 0,
    mipEnable: 0,
    minFilt: 0,
    mipFilt: 0,
    magFilt: 0,
    sClamp: false,
    tClamp: false,
    aniso: false,
  }

  // Produces a signed 1.23.8 value.
  function TexLog2(delta) {
    // Use the exponent as the tex level, and the top mantissa bits for a frac.
    // We can't support more than 8 bits of frac, so truncate.
    var useful = (bitsFromFloat(delta) >> 15) & 0xffff
    // Now offset so the exponent aligns with log2f (exp=127 is 0.)
    return useful - 127 * 256
  }

  // Just a single heuristic to avoid bleeding of wacky color test colors in
  // higher resolution (used by some games for sprites, and they accidentally have
  // linear filter on).
  function HasUglyColorTest() {
    return (
      gstate_isModeThrough() &&
      g_Config.iInternalResolution !== 1 &&
      gstate_isColorTestEnabled() &&
      !IsColorTestTriviallyTrue() &&
      gstate_getColorTestRef() !== 0
    )
  }

  function textureCache_GetSamplingParams(maxLevel, entry, flatZ, pixelMapped) {
    var key = samplerKey
    var minFilt = gstate[GE_CMD_TEXFILTER] & 0x7
    var mipMode = gstate_getTexLevelMode()
    var forceFiltering = TEX_FILTER_AUTO
    var canUseAniso
    var lodBias
    key.minFilt = minFilt & 1
    key.mipEnable = (minFilt >> 2) & 1
    key.mipFilt = (minFilt >> 1) & 1
    key.magFilt = gstate_isMagnifyFilteringEnabled() ? 1 : 0
    key.sClamp = gstate_isTexCoordClampedS()
    key.tClamp = gstate_isTexCoordClampedT()
    key.aniso = false

    // Anisotropic filtering must stay off for CLUT8-indexed textures - what gets
    // sampled there are palette indices that the shader depalettizes afterwards,
    // and averaging indices gives garbage.
    canUseAniso =
      gstate_Use(GPU_USE_ANISOTROPY) &&
      !flatZ &&
      !(entry !== null && entry.status & TexStatus_CLUT8_INDEXED)

    // TODO: Slope mipmap bias is still not well understood.
    lodBias = gstate_getTexLevelOffset16() / 16
    if (mipMode === GE_TEXLEVEL_MODE_SLOPE) {
      lodBias += 1 + TexLog2(gstate_getTextureLodSlope()) / 256
    }

    // If mip level is forced to zero, disable mipmapping.
    if (maxLevel === 0 || (mipMode !== GE_TEXLEVEL_MODE_AUTO && lodBias <= 0)) {
      // Enforce no mip filtering, for safety.
      key.mipEnable = 0
      lodBias = 0
    }

    key.maxLevel = 0
    key.minLevel = 0
    key.lodBias = 0
    if (!key.mipEnable) {
      key.mipFilt = 0
    } else if (mipMode === GE_TEXLEVEL_MODE_AUTO) {
      key.maxLevel = maxLevel * 256
      key.lodBias = (lodBias * 256) | 0
      key.aniso = canUseAniso
    } else if (mipMode === GE_TEXLEVEL_MODE_SLOPE) {
      // It's incorrect to use the slope as a bias. Instead it should be passed
      // into the shader directly as an explicit lod level, with the bias on top.
      // For now, we just kill the lodBias in this mode, working around #9772.
      key.maxLevel = maxLevel * 256
    } else {
      key.maxLevel = (lodBias * 256) | 0
      key.minLevel = key.maxLevel
    }

    // Video bilinear override
    if (!key.magFilt && entry !== null && gpu_IsVideo(entry.addr)) {
      // Enforce bilinear filtering on magnification.
      key.magFilt = 1
    }

    switch (GetTextureFilteringSetting()) {
      case TEX_FILTER_AUTO:
        // Follow what the game wants.
        if (pixelMapped || HasUglyColorTest()) {
          forceFiltering = TEX_FILTER_FORCE_NEAREST
        }
        break
      case TEX_FILTER_FORCE_LINEAR:
        // Override to linear filtering if there's no alpha or color testing going
        // on.
        if (CanForceBilinear()) {
          forceFiltering = TEX_FILTER_FORCE_LINEAR
        }
        break
      case TEX_FILTER_FORCE_NEAREST:
        // Just force to nearest without checks. Safe (but ugly).
        forceFiltering = TEX_FILTER_FORCE_NEAREST
        break
      default:
        forceFiltering = TEX_FILTER_AUTO_MAX_QUALITY
        if (canUseAniso) {
          key.aniso = true
        }
        if (pixelMapped || HasUglyColorTest()) {
          forceFiltering = TEX_FILTER_FORCE_NEAREST
        }
        break
    }

    if (forceFiltering === TEX_FILTER_FORCE_LINEAR) {
      key.magFilt = 1
      key.minFilt = 1
      key.mipFilt = 1
    } else if (forceFiltering === TEX_FILTER_FORCE_NEAREST) {
      key.magFilt = 0
      key.minFilt = 0
      // Anisotropic filtering is meaningless without minification filtering, and
      // every path that forces nearest does so to keep the texels exact.
      key.aniso = false
    } else if (forceFiltering === TEX_FILTER_AUTO_MAX_QUALITY) {
      // NOTE: We do not override magfilt here. If a game should have pixellated
      // filtering, let it keep it. But we do enforce minification and mipmap
      // filtering and max out the level.
      key.minFilt = 1
      key.mipFilt = 1
      key.maxLevel = 9 * 256
      key.lodBias = 0
    }
    return key
  }

  function GetFramebufferSamplingParams(bufferWidth, bufferHeight, pixelMapped) {
    var key = samplerKey
    var setting = GetFramebufferTextureFilteringSetting()
    key.magFilt = gstate_isMagnifyFilteringEnabled() ? 1 : 0
    key.minFilt = gstate[GE_CMD_TEXFILTER] & 1
    // Kill any mipmapping settings.
    key.mipEnable = 0
    key.mipFilt = 0
    key.maxLevel = 0
    key.minLevel = 0
    key.lodBias = 0
    key.aniso = false
    key.sClamp = gstate_isTexCoordClampedS()
    key.tClamp = gstate_isTexCoordClampedT()

    if (setting === TEX_FILTER_FORCE_LINEAR) {
      key.magFilt = 1
      key.minFilt = 1
    } else if (setting === TEX_FILTER_FORCE_NEAREST || pixelMapped) {
      key.magFilt = 0
      key.minFilt = 0
    }

    // Often the framebuffer will not match the texture size. We'll wrap/clamp in
    // the shader in that case. JS: always without glcaps.npot, since then only the
    // textures of a power of 2 can repeat (see SetTextureFramebuffer).
    if (
      gstate_getTextureWidth(0) !== bufferWidth ||
      gstate_getTextureHeight(0) !== bufferHeight ||
      !glcaps.npot
    ) {
      key.sClamp = true
      key.tClamp = true
    }
    return key
  }

  function textureCache_ApplySampler(result, flatZ, pixelMapped) {
    var entry = result.texCacheEntry
    var key
    if (entry) {
      key = textureCache_GetSamplingParams(
        entry.status & TexStatus_NO_MIPS ? 0 : entry.maxLevel,
        entry,
        flatZ,
        pixelMapped
      )
    } else if (result.framebuffer) {
      key = GetFramebufferSamplingParams(
        result.framebuffer.bufferWidth,
        result.framebuffer.bufferHeight,
        pixelMapped
      )
    } else {
      key = textureCache_GetSamplingParams(0, null, flatZ, pixelMapped)
    }
    // Only when the texture is filtered both ways: the shader can't tell
    // magnification from minification, and a nearest sample must stay exact.
    gstate_SetTruncateBilinear(
      !!g_CompatFlags.TruncateBilinear && key.minFilt === 1 && key.magFilt === 1
    )
    textureCache_ApplySamplerByKey(key)
  }

  // Sets the parameters of the texture in the unit 0. What the textures of the
  // cache have is remembered in their entries; other sections change those of the
  // framebuffers too, so they are always set.
  function textureCache_ApplySamplerByKey(key) {
    var entry = textureCache_boundEntry
    var texture
    var target
    var wrapS
    var wrapT
    var magFilter
    var minFilter
    var value
    if (!gl) {
      return
    }
    texture = glc_GetTexture(0)
    if (!texture || texture === textureCache_nullTexture) {
      return
    }
    wrapS = key.sClamp ? 0x812f : 0x2901
    wrapT = key.tClamp ? 0x812f : 0x2901
    magFilter = 0x2600 + key.magFilt
    minFilter = texGLMinFilt[key.mipEnable * 4 + key.mipFilt * 2 + key.minFilt]
    if (entry === null || entry.texture !== texture) {
      glc_BindTexture(0, texture)
      gl.texParameteri(0x0de1, 0x2802, wrapS)
      gl.texParameteri(0x0de1, 0x2803, wrapT)
      gl.texParameteri(0x0de1, 0x2800, magFilter)
      gl.texParameteri(0x0de1, 0x2801, minFilter)
      return
    }
    target = entry.target
    // This also makes the unit 0 the active one.
    glc_BindTexture(0, texture, target)
    if (gstate_Use(GPU_USE_SAMPLER_LOD_CONTROL) && glcaps.webgl2) {
      // There is no bias here in WebGL: it is up to the shader.
      value = key.minLevel / 256
      if (entry.minLod !== value) {
        entry.minLod = value
        gl.texParameterf(target, 0x813a, value)
      }
      value = key.maxLevel / 256
      if (entry.maxLod !== value) {
        entry.maxLod = value
        gl.texParameterf(target, 0x813b, value)
      }
    }
    if (entry.wrapS !== wrapS) {
      entry.wrapS = wrapS
      gl.texParameteri(target, 0x2802, wrapS)
    }
    if (entry.wrapT !== wrapT) {
      entry.wrapT = wrapT
      gl.texParameteri(target, 0x2803, wrapT)
    }
    if (entry.magFilter !== magFilter) {
      entry.magFilter = magFilter
      gl.texParameteri(target, 0x2800, magFilter)
    }
    if (entry.minFilter !== minFilter) {
      entry.minFilter = minFilter
      gl.texParameteri(target, 0x2801, minFilter)
    }
    if (glcaps.anisotropy > 0) {
      // 1.0 means no anisotropic filtering.
      value = key.aniso
        ? Math.max(1, Math.min(1 << g_Config.iAnisotropyLevel, glcaps.anisotropy))
        : 1
      if (entry.anisotropy !== value) {
        entry.anisotropy = value
        gl.texParameterf(target, 0x84fe, value)
      }
    }
  }

  // The hash of a texture ------------------------------------------------------

  function ComputeTextureHash(addr, bufw, h, swizzled, entry) {
    var format = entry.format
    // Swizzled CLUT4 glyph atlases can fill below the visible UV range while
    // remaining 512 pixels tall.  Hashing only maxSeenV rows misses those updates
    // (#21980).
    var maxSeenV =
      h === 512 && swizzled && format === GE_TFMT_CLUT4 ? 512 : entry.maxSeenV
    var sizeInRAM
    var pos
    var fits
    if (h === 512 && maxSeenV < 512 && maxSeenV !== 0) {
      h = maxSeenV
    }
    if (swizzled) {
      // In swizzle mode, textures are stored in rectangular blocks with the height
      // 8. That means that for a 64x4 texture, like in issue #9308, we would only
      // hash half of the texture! In theory, we should make sure to only hash half
      // of each block, but in reality it's not likely that games are using that
      // memory for anything else.
      h = (h + 7) & ~7
    }
    sizeInRAM = (textureBitsPerPixel[format] * bufw * h) >> 3
    if (!Memory_IsValidRange(addr, sizeInRAM)) {
      return 0
    }
    gpuStats.perFrame.numTextureDataBytesHashed += sizeInRAM
    pos = Memory_Offset(addr)
    if (Memory_IsVRAMAddress(addr)) {
      // JS: the next mirror of VRAM isn't after it in the heap.
      fits = VRAM_START + VRAM_SIZE - pos
      if (sizeInRAM > fits) {
        return (
          (TextureHash(HEAPU32, pos >> 2, fits >> 2) ^
            imul(
              TextureHash(
                HEAPU32,
                VRAM_START >> 2,
                Math.min(sizeInRAM - fits, VRAM_SIZE) >> 2
              ),
              0x9e3779b1
            )) >>>
          0
        )
      }
    }
    return TextureHash(HEAPU32, pos >> 2, sizeInRAM >> 2)
  }

  // TODO: This should use information from the through mode bbox check.
  function textureCache_UpdateMaxSeenV(entry, throughMode) {
    var list = textureCache_cache.list
    var maxV = gstate_c.vertBounds.maxV
    var i
    // If the texture is >= 512 pixels tall... otherwise we don't bother.
    if (entry.dim < 0x900) {
      return
    }

    if (entry.cluthash !== 0 && entry.maxSeenV === 0) {
      i = textureCache_cache.LowerBound(entry.keyHi)
      for (; i < list.length && list[i].keyHi === entry.keyHi; i++) {
        // They should all be the same, just make sure we take any that has already
        // increased. This is for a new texture.
        if (list[i].maxSeenV !== 0) {
          entry.maxSeenV = list[i].maxSeenV
          break
        }
      }
    }

    // Texture scale/offset and gen modes don't apply in through.
    // So we can optimize how much of the texture we look at.
    if (throughMode) {
      if (entry.maxSeenV === 0 && maxV > 0) {
        // Let's not hash less than 272, we might use more later and have to
        // rehash.  272 is very common.
        entry.maxSeenV = Math.max(272, maxV)
      } else if (maxV > entry.maxSeenV) {
        // The max height changed, so we're better off hashing the entire thing.
        entry.maxSeenV = 512
      }
    } else {
      // Otherwise, we need to reset to ensure we use the whole thing.
      // Can't tell how much is used.
      entry.maxSeenV = 512
    }

    // We need to keep all CLUT variants in sync so we detect changes properly.
    if (entry.cluthash !== 0) {
      i = textureCache_cache.LowerBound(entry.keyHi)
      for (; i < list.length && list[i].keyHi === entry.keyHi; i++) {
        list[i].maxSeenV = entry.maxSeenV
      }
    }
  }

  // Applying a texture ----------------------------------------------------------

  function textureCache_IsFakeMipmapChange() {
    return (
      !!g_CompatFlags.FakeMipmapChange &&
      gstate_getTexLevelMode() === GE_TEXLEVEL_MODE_CONST
    )
  }

  // JS: WebGL 1 can't choose the level of a texture. With one that the game fixes,
  // that level is loaded alone, as another texture. PPSSPP always shows the one of
  // the size there. 0 is the texture as it is.
  function textureCache_ConstLevel() {
    var mode = gstate_getTexLevelMode()
    var level
    if (
      glcaps.webgl2 ||
      mode === GE_TEXLEVEL_MODE_AUTO ||
      mode === GE_TEXLEVEL_MODE_SLOPE ||
      !(gstate[GE_CMD_TEXFILTER] & 4)
    ) {
      return 0
    }
    level = Math.min(
      (gstate_getTexLevelOffset16() + 7) >> 4,
      gstate_getTextureMaxLevel()
    )
    return level > 0 && Memory_IsValidTextureAddress(gstate_getTextureAddress(level))
      ? level
      : 0
  }

  // The low half of the key of a texture. The high one is its address.
  function TexCacheKeyLo(format, dim, cluthash) {
    return format & 4 ? dim ^ cluthash : dim | 0
  }

  function textureCache_ApplyTexture(doBind) {
    var cache = textureCache_cache
    var second = textureCache_secondCache
    var result = textureCache_result
    var level = 0
    var constLevel = 0
    var texaddr
    var dim
    var w
    var h
    var texFormat
    var indexed
    var isClut8Or4
    var hasClutGPU = false
    var clutInShader = false
    var cluthash = 0
    var keyHi
    var keyLo
    var bufw
    var maxLevel
    var swizzled
    var entry
    var match
    var rehash
    var isVideo
    var newFullHash
    var oldHash
    var framebuffer
    var isPPGE
    var list
    var i

    result.texCacheEntry = null
    result.framebuffer = null
    result.framebufferTextureChannel = RASTER_COLOR

    if (textureCache_IsFakeMipmapChange()) {
      level = Math.max(0, (gstate_getTexLevelOffset16() / 16) | 0)
    } else {
      constLevel = textureCache_ConstLevel()
      level = constLevel
    }
    texaddr = gstate_getTextureAddress(level)
    if (!Memory_IsValidTextureAddress(texaddr)) {
      // Bind a null texture and return.
      textureCache_Unbind()
      gstate_SetTextureIsVideo(false)
      gstate_SetTextureIs3D(false)
      gstate_SetTextureIsArray(false)
      gstate_SetTextureIsFramebuffer(false)
      gstate_SetShaderDepal(ShaderDepalMode_OFF, 0)
      return result
    }

    dim = gstate_getTextureDimension(level)
    w = gstate_getTextureWidth(level)
    h = gstate_getTextureHeight(level)

    texFormat = gstate_getTextureFormat()
    if (texFormat >= 11) {
      // TODO: Better assumption? Doesn't really matter, these are invalid.
      texFormat = GE_TFMT_5650
    }

    indexed = gstate_isTextureFormatIndexed()
    if (indexed) {
      // Check if we should use dynamic CLUT in shader or some other tricks.
      isClut8Or4 = texFormat === GE_TFMT_CLUT8 || texFormat === GE_TFMT_CLUT4
      // The shader looks the index up with integer ops, which GLSL 1.00 doesn't
      // have.
      if (
        isClut8Or4 &&
        glcaps.bitwiseOps &&
        g_CompatFlags.TextureCLUTInShader
      ) {
        if (textureCache_clutLastFormat !== gstate[GE_CMD_CLUTFORMAT]) {
          // We update here because the clut format can be specified after the
          // load.
          textureCache_UpdateCurrentClut(
            gstate_getClutPaletteFormat(),
            gstate_getClutIndexStartPos()
          )
        }
        // cluthash is 0, so the cache will collapse all the textures with various
        // palettes.
        clutInShader = true
      } else if (textureCache_clutRenderAddress !== -1) {
        gstate_c.curTextureXOffset = 0
        gstate_c.curTextureYOffset = 0
        hasClutGPU = true
      } else {
        if (textureCache_clutLastFormat !== gstate[GE_CMD_CLUTFORMAT]) {
          textureCache_UpdateCurrentClut(
            gstate_getClutPaletteFormat(),
            gstate_getClutIndexStartPos()
          )
        }
        // Ugh, this xors in the control bits of clutformat... silly.
        cluthash = textureCache_clutHash ^ gstate[GE_CMD_CLUTFORMAT]
      }
    }
    keyHi = texaddr & 0x3fffffff
    keyLo = TexCacheKeyLo(texFormat, dim, cluthash)
    bufw = GetTextureBufw(constLevel, texaddr, texFormat)
    maxLevel = gstate_getTextureMaxLevel()
    swizzled = gstate_isTextureSwizzled()

    entry = cache.Find(keyHi, keyLo)

    // Note: It's necessary to reset needshadertexclamp, for otherwise
    // DIRTY_TEXCLAMP won't get set later.
    gstate_SetNeedShaderTexclamp(false)
    gstate_c.skipDrawReason &= ~SKIPDRAW_BAD_FB_TEXTURE

    if (entry !== null) {
      // Validate the texture still matches the cache entry.
      match = entry.MatchesProperties(dim, texFormat, maxLevel, constLevel)

      // Check for dynamic CLUT status
      if (((entry.status & TexStatus_CLUT_GPU) !== 0) !== hasClutGPU) {
        // Need to recreate, suddenly a CLUT GPU texture was used without it, or
        // vice versa.
        match = false
      }

      // Check for FBO changes.
      if (entry.status & TexStatus_FRAMEBUFFER_OVERLAP) {
        // Fall through to the end where we'll delete the entry if there's a
        // framebuffer.
        entry.status &= ~TexStatus_FRAMEBUFFER_OVERLAP
        match = false
      }

      if (match) {
        // !!! Here we will do the check for "sync domain"
        // NOTE: Reliable is just for the font texture now.
        rehash = (entry.status & TexStatus_RELIABLE) === 0

        if (entry.lastSyncDomain === gstate_c.textureSyncTimeDomain) {
          // The texture was last used in the same sync domain.
          rehash = false
        } else {
          entry.lastSyncDomain = gstate_c.textureSyncTimeDomain
        }

        // CLUT recheck was triggered by a "CLUT twin" (same address, different
        // CLUT) needing a rehash.
        if (entry.status & TexStatus_HASH_RECHECK) {
          rehash = true
          entry.status &= ~TexStatus_HASH_RECHECK
        }

        if (entry.status & TexStatus_VIDEO) {
          // Video textures are always rehashed, since they change every frame.
          rehash = true
        }

        // The PPGe atlas is host data, not in emulated memory, and never changes.
        if (entry.status & TexStatus_IS_PPGE_ATLAS) {
          rehash = false
        }

        // The coordinates are always those of the level 0.
        gstate_c.curTextureWidth = constLevel ? gstate_getTextureWidth(0) : w
        gstate_c.curTextureHeight = constLevel ? gstate_getTextureHeight(0) : h

        if (!rehash) {
          // Let's just use the texture.
          return textureCache_ApplyTextureFinish(entry, doBind)
        }

        // Update in case any of these changed.
        cache.SetBufw(entry, bufw)
        isVideo = gpu_IsVideo(entry.addr)
        if (isVideo) {
          entry.status |= TexStatus_VIDEO
        } else {
          entry.status &= ~TexStatus_VIDEO
        }

        // OK, time to check the contentshash if needed. This might lead to us
        // throwing it in the backoff cache.
        textureCache_UpdateMaxSeenV(entry, gstate_isModeThrough())
        // A video texture is new every frame by definition, so hashing it only
        // confirms what the VIDEO flag already said.
        newFullHash = isVideo
          ? 0
          : ComputeTextureHash(entry.addr, entry.bufw, h, swizzled, entry)
        if (!isVideo && newFullHash === entry.fullhash) {
          // The texture didn't change after checking the hash, so we can just use
          // it as-is.
          return textureCache_ApplyTextureFinish(entry, doBind)
        }

        // The texture changed. Throw it in the secondary cache. Then we'll create
        // a new entry later.
        gpuStats.perFrame.numTexturesChanged++
        // Mark any textures with the same address but different clut.  They need
        // rechecking.
        if (entry.cluthash !== 0) {
          list = cache.list
          i = cache.LowerBound(keyHi)
          for (; i < list.length && list[i].keyHi === keyHi; i++) {
            if (list[i].cluthash !== entry.cluthash) {
              list[i].status |= TexStatus_HASH_RECHECK
            }
          }
        }

        // Take it out of the cache, since we're about to throw it away.
        cache.Remove(entry)
        oldHash = entry.fullhash | 0

        // Start by throwing the old entry into the secondary cache - but only if
        // not video. If it's video, just drop it.
        if (!isVideo && second.Find(oldHash, cluthash) === null) {
          // Not yet in the secondary, put it there.
          second.Insert(oldHash, cluthash, entry)
          textureCache_LimitSecondCache()
        } else {
          // Just release the old entry, drop it on the ground.
          textureCache_ReleaseTexture(entry)
        }

        // Now, look for the new hash in the secondary cache.
        // If we find it, we can use that instead of building a new texture. We then
        // pull it out from the secondary cache and move it to the main cache.
        // Without a hash there is nothing to look up by, and a frame that will
        // never recur has nothing to gain from the secondary cache anyway.
        entry = isVideo ? null : second.Find(newFullHash | 0, cluthash)
        if (
          entry !== null &&
          entry.MatchesProperties(dim, texFormat, maxLevel, constLevel)
        ) {
          // We got a match in the secondary cache that we can use.
          second.Remove(entry)
          // Make sure the address is correct.
          entry.addr = texaddr
          cache.Insert(keyHi, keyLo, entry)
          return textureCache_ApplyTextureFinish(entry, doBind)
        }
        // If it doesn't match our current parameters, we can't use it. Let's leave
        // it in there for now.
      } else {
        // Wasn't a match even in format. Let's just delete it right away, since we
        // know we need to rebuild it, and it's unlikely that putting it in the
        // secondary cache will do us any good.
        textureCache_ReleaseTexture(entry)
        cache.Remove(entry)
      }
    }

    // No texture found when looking up the key, or changed (depending on entry).
    // Check for framebuffers.
    isPPGE = IsPPGEAtlasFakeAddress(texaddr)
    if (!isPPGE && GetBestFramebufferCandidate(texaddr, bufw, dim, texFormat, 0)) {
      framebuffer = textureCache_SetTextureFramebuffer(bestCandidate) // sets curTexture3D

      // NOTE: These must all be set before calling ApplyTextureFramebuffer below.
      // It both reads curTextureIs3D to decide whether shader depal is possible,
      // and sets the shader depal mode itself.
      gstate_SetTextureIsVideo(false)
      gstate_SetTextureIs3D(false)
      gstate_SetTextureIsArray(framebuffer !== null)
      gstate_SetShaderDepal(ShaderDepalMode_OFF, 0)

      textureCache_ForgetLastTexture()
      if (framebuffer !== null) {
        // ApplyTextureFramebuffer is responsible for setting SetTextureFullAlpha.
        result.framebuffer = framebuffer
        result.framebufferTextureChannel = textureCache_framebufferTextureChannel
        if (doBind && gl) {
          textureCache_ApplyTextureFramebuffer(
            framebuffer,
            gstate_getTextureFormat(),
            textureCache_framebufferTextureChannel
          )
        }
      } else {
        textureCache_Unbind()
      }
      return result
    }

    // Didn't match a framebuffer, keep going and create a brand new texture.
    entry = new TexCacheEntry()
    entry.addr = texaddr
    entry.dim = dim
    entry.format = texFormat
    entry.maxLevel = maxLevel
    entry.bufw = bufw
    entry.cluthash = cluthash
    entry.constLevel = constLevel
    cache.Insert(keyHi, keyLo, entry)
    if (isPPGE) {
      // It's the builtin font texture.
      entry.status |= TexStatus_RELIABLE | TexStatus_IS_PPGE_ATLAS
    }

    if (hasClutGPU) {
      WARN_LOG(
        "TexCache",
        "Using texture with dynamic CLUT: texfmt=%d, clutfmt=%d",
        gstate_getTextureFormat(),
        gstate_getClutPaletteFormat()
      )
      entry.status |= TexStatus_CLUT_GPU | TexStatus_CLUT8_INDEXED
    }

    if (indexed && textureCache_clutRenderAddress === -1) {
      if (
        cache.MarkStarting(keyHi, keyHi + 1, 0) >= TEXTURE_CLUT_VARIANTS_MIN
      ) {
        cache.MarkStarting(keyHi, keyHi + 1, TexStatus_MANY_CLUT_VARIANTS)
      }
    }

    if (clutInShader) {
      entry.status |= TexStatus_CLUT8_INDEXED
    }
    isVideo = gpu_IsVideo(entry.addr)
    if (isVideo) {
      entry.status |= TexStatus_VIDEO
    }

    gstate_c.curTextureWidth = constLevel ? gstate_getTextureWidth(0) : w
    gstate_c.curTextureHeight = constLevel ? gstate_getTextureHeight(0) : h
    // Critical to update this before hashing! As it's used to decide the hash
    // range.
    textureCache_UpdateMaxSeenV(entry, gstate_isModeThrough())

    if (!isPPGE && !isVideo) {
      entry.fullhash = ComputeTextureHash(
        entry.addr,
        entry.bufw,
        h,
        swizzled,
        entry
      )
    }

    textureCache_BuildTexture(entry)
    textureCache_ForgetLastTexture()
    return textureCache_ApplyTextureFinish(entry, doBind)
  }

  function textureCache_ApplyTextureFinish(entry, doBind) {
    var isVideo = (entry.status & TexStatus_VIDEO) !== 0
    var bytesPerPixel
    var rowBytes
    var videoRows
    var videoColumns
    gstate_SetTextureIsVideo(isVideo)
    if (isVideo) {
      // Restrict sampling to the frame (see CalcTexClamp), since with the forced
      // linear filtering, whatever is next to it in memory bleeds in at the edges.
      gstate_c.curTextureXOffset = 0
      gstate_c.curTextureYOffset = 0
      bytesPerPixel = textureBitsPerPixel[entry.format] >> 3
      rowBytes = entry.bufw * bytesPerPixel
      videoRows = rowBytes
        ? Math.floor(gpu_VideoBytesFrom(entry.addr) / rowBytes)
        : 0
      videoColumns = bytesPerPixel
        ? Math.floor(gpu_VideoRowBytesFrom(entry.addr, rowBytes) / bytesPerPixel)
        : 0
      if (
        videoRows !== gstate_c.videoRows ||
        videoColumns !== gstate_c.videoColumns
      ) {
        gstate_c.videoRows = videoRows
        gstate_c.videoColumns = videoColumns
        // The clamp, and whether the shader clamps or wraps, depend on it.
        gstate_Dirty(DIRTY_TEXCLAMP | DIRTY_FRAGMENTSHADER_STATE)
      }
      gstate_SetNeedShaderTexclamp(true)
    }
    gstate_SetTextureIsArray(false)
    gstate_SetTextureIsFramebuffer(false)
    entry.lastFrame = gpuStats.totals.numFlips
    if (entry.status & TexStatus_CLUT_GPU) {
      // Special process.
      if (doBind) {
        textureCache_ApplyTextureDepalFramebufferCLUT(entry)
      }
      gstate_SetTextureSolidAlpha(false)
      gstate_SetTextureIs3D(false)
      return textureCache_result
    }
    if (doBind) {
      textureCache_BindTexture(entry)
    }
    gstate_SetTextureSolidAlpha((entry.status & TexStatus_ALPHA_SOLID) !== 0)
    gstate_SetTextureIs3D((entry.status & TexStatus_IS_3D) !== 0)
    if (entry.status & TexStatus_CLUT8_INDEXED) {
      if (gl) {
        textureCache_BindAsClutTexture(
          clutTextureCache_GetClutTexture(
            gstate_getClutPaletteFormat(),
            textureCache_clutHash
          ).texture,
          false
        )
      }
      gstate_SetShaderDepal(ShaderDepalMode_NORMAL, GE_FORMAT_CLUT8)
    } else {
      gstate_SetShaderDepal(ShaderDepalMode_OFF, GE_FORMAT_INVALID)
    }
    textureCache_result.texCacheEntry = entry
    return textureCache_result
  }

  // Binds it to the unit 0. Null: a texture of a transparent black texel, as
  // Vulkan and D3D11 have it (JS: WebGL would complain about a unit without one).
  function textureCache_BindTexture(entry) {
    var data
    if (!gl) {
      return
    }
    if (entry !== null && entry.texture !== null) {
      glc_BindTexture(0, entry.texture, entry.target)
      textureCache_boundEntry = entry
      return
    }
    textureCache_boundEntry = null
    if (textureCache_nullTexture === null) {
      data = new Uint8Array(4)
      textureCache_nullTexture = glc_CreateTexture()
      glc_BindTexture(0, textureCache_nullTexture)
      gl.texImage2D(0x0de1, 0, 0x1908, 1, 1, 0, 0x1908, 0x1401, data)
      glc_SetSampler(0x2600, 0x812f)
    }
    glc_BindTexture(0, textureCache_nullTexture)
  }

  function textureCache_Unbind() {
    textureCache_BindTexture(null)
  }

  // It leaves the unit 0 as the active one.
  function textureCache_BindAsClutTexture(texture, smooth) {
    glc_BindTexture(TEX_SLOT_CLUT, texture)
    glc_SetSampler(smooth ? 0x2601 : 0x2600, 0x812f)
    glc_ActiveTexture(0)
  }

  // Removes old textures.
  function textureCache_Decimate(forcePressure) {
    var cache = textureCache_cache
    var second = textureCache_secondCache
    if (--textureCache_decimationCounter > 0) {
      return
    }
    textureCache_decimationCounter = TEXCACHE_DECIMATION_INTERVAL
    if (forcePressure || cache.SizeEstimate() >= TEXCACHE_MIN_PRESSURE) {
      textureCache_ForgetLastTexture()
      cache.DropOld(TEXTURE_KILL_AGE, TEXTURE_KILL_AGE_CLUT)
    }
    if (forcePressure || second.SizeEstimate() >= TEXCACHE_SECOND_MIN_PRESSURE) {
      second.DropOld(TEXTURE_SECOND_KILL_AGE, TEXTURE_SECOND_KILL_AGE)
    }
  }

  function compareLastFrame(a, b) {
    return a.lastFrame - b.lastFrame
  }

  function textureCache_LimitSecondCache() {
    var second = textureCache_secondCache
    var count = second.list.length
    var size
    var byAge
    var i
    // Summing the sizes walks the whole cache, so only do it every so often.
    if (count < TEXCACHE_SECOND_MAX_ENTRIES && (count & 31) !== 0) {
      return
    }
    size = second.SizeEstimate()
    if (
      count < TEXCACHE_SECOND_MAX_ENTRIES &&
      size < TEXCACHE_SECOND_MAX_BYTES
    ) {
      return
    }
    // Down to half, so this doesn't run again on the next few inserts.
    byAge = second.list.slice(0).sort(compareLastFrame)
    for (i = 0; i < byAge.length; i++) {
      if (
        second.list.length <= TEXCACHE_SECOND_MAX_ENTRIES / 2 &&
        size <= TEXCACHE_SECOND_MAX_BYTES / 2
      ) {
        break
      }
      size -= byAge[i].EstimateTexMemoryUsage()
      textureCache_ReleaseTexture(byAge[i])
      second.Remove(byAge[i])
    }
  }

  function textureCache_ReleaseTexture(entry) {
    if (entry.texture !== null) {
      if (textureCache_boundEntry === entry) {
        textureCache_boundEntry = null
      }
      if (gl) {
        glc_DeleteTexture(entry.texture)
      }
      entry.texture = null
    }
  }

  // Framebuffers as textures ----------------------------------------------------

  // AttachCandidate, with its FramebufferMatchInfo. They are reused.
  function AttachCandidate() {
    this.fb = null
    this.channel = RASTER_COLOR
    this.xOffset = 0
    this.yOffset = 0
    this.reinterpret = false
    this.reinterpretTo = 0
  }

  var attachCandidates = []
  // The one that GetBestFramebufferCandidate chose.
  var bestCandidate = null
  var textureCache_framebufferTextureChannel = RASTER_COLOR

  function textureCache_NotifyFramebuffer(framebuffer, msg) {
    var cache = textureCache_cache
    // Color - no need to look in the mirrors.
    var fb_addr = framebuffer.fb_address & 0x3fffffff
    var z_addr = framebuffer.z_address & 0x3fffffff
    // NOTE: Some games like Burnout massively misdetects the height of some
    // framebuffers, leading to a lot of unnecessary invalidations.
    // Let's only actually get rid of textures that cover the very start of the
    // framebuffer.
    var rows = Math.min(framebuffer.height, 16)
    var fb_endAddr =
      fb_addr +
      framebuffer.fb_stride *
        rows *
        BufferFormatBytesPerPixel(framebuffer.fb_format)
    var z_endAddr = z_addr + framebuffer.z_stride * rows * 2
    var bits = TexStatus_FRAMEBUFFER_OVERLAP
    var found
    if (msg !== NOTIFY_FB_CREATED && msg !== NOTIFY_FB_UPDATED) {
      return
    }
    // Try to match the new framebuffer to existing textures.
    // Backwards from the "usual" texturing case so can't share a utility function.
    found = cache.MarkStarting(fb_addr, fb_endAddr, bits)
    if (framebuffer.z_stride !== 0) {
      // Depth. Just look at the range, but in each mirror (0x04200000 and
      // 0x04600000). Games don't use 0x04400000 as far as I know - it has no
      // swizzle effect so kinda useless.
      found += cache.MarkStarting(z_addr | 0x200000, z_endAddr | 0x200000, bits)
      found += cache.MarkStarting(z_addr | 0x600000, z_endAddr | 0x600000, bits)
    }
    gpuStats.perFrame.numTextureInvalidationsByFramebuffer += found
  }

  // Finds the framebuffer that a texture is in, if any, and leaves it in
  // bestCandidate.
  function GetBestFramebufferCandidate(addr, bufw, dim, format, texAddrOffset) {
    var framebuffers = framebufferManager_Framebuffers()
    var useBufferedRendering = framebufferManager_UseBufferedRendering()
    var candidates = attachCandidates
    var count = 0
    var bestRelevancy = -1
    var candidate
    var relevancy
    var channel
    var fb
    var i
    gpuStats.perFrame.numFramebufferEvaluations++
    bestCandidate = null

    for (i = 0; i < framebuffers.length; i++) {
      for (channel = RASTER_COLOR; channel <= RASTER_DEPTH; channel++) {
        if (count === candidates.length) {
          candidates.push(new AttachCandidate())
        }
        candidate = candidates[count]
        if (
          MatchFramebuffer(
            addr,
            bufw,
            dim,
            format,
            framebuffers[i],
            texAddrOffset,
            channel,
            useBufferedRendering,
            candidate
          )
        ) {
          candidate.fb = framebuffers[i]
          candidate.channel = channel
          count++
        }
      }
    }

    if (count === 0) {
      return false
    }
    if (count === 1) {
      bestCandidate = candidates[0]
      return true
    }

    // OK, multiple possible candidates. Will need to figure out which one is the
    // most relevant.
    // We simply use the sequence counter as relevancy nowadays.
    for (i = 0; i < count; i++) {
      candidate = candidates[i]
      fb = candidate.fb
      relevancy =
        candidate.channel === RASTER_COLOR ? fb.colorBindSeq : fb.depthBindSeq

      // Add a small negative penalty if the texture is currently bound as a
      // framebuffer, and offset is not zero. Should avoid problems when
      // pingponging two nearby buffers, like in Wipeout Pure in #15927.
      if (
        candidate.channel === RASTER_COLOR &&
        (candidate.yOffset !== 0 || candidate.xOffset !== 0) &&
        fb.fb_address >>> 0 ===
          (gstate_getFrameBufRawAddress() | 0x04000000) >>> 0
      ) {
        relevancy -= 2
      }

      if (
        g_CompatFlags.BoostExactFramebufferMatch &&
        fb.fb_address >>> 0 === addr >>> 0
      ) {
        // Perfect match, prefer this one heavily. Works around an overlapping
        // framebuffer problem in Tales of Phantasia X: #21162
        relevancy += 3
      }

      if (candidate.xOffset !== 0 && g_CompatFlags.DisallowFramebufferAtOffset) {
        continue
      }

      // Avoid binding as texture the framebuffer we're rendering to.
      // In Killzone, we split the framebuffer but the matching algorithm can still
      // pick the wrong one, which this avoids completely.
      if (
        g_CompatFlags.SplitFramebufferMargin &&
        fb === framebufferManager_GetCurrentRenderVFB()
      ) {
        continue
      }

      if (relevancy > bestRelevancy) {
        bestRelevancy = relevancy
        bestCandidate = candidate
      }
    }
    return bestCandidate !== null
  }

  // Whether a texture is in a framebuffer. match gets where.
  function MatchFramebuffer(
    addr,
    bufw,
    dim,
    format,
    framebuffer,
    texaddrOffset,
    channel,
    useBufferedRendering,
    match
  ) {
    var MAX_SUBAREA_Y_OFFSET_SAFE = 32
    var isDepth = channel === RASTER_DEPTH
    var fb_address = isDepth ? framebuffer.z_address : framebuffer.fb_address
    var fb_stride = isDepth ? framebuffer.z_stride : framebuffer.fb_stride
    var fb_format = isDepth ? GE_FORMAT_DEPTH16 : framebuffer.fb_format
    var texBitsPerPixel = textureBitsPerPixel[format]
    var fb_stride_in_bytes
    var tex_stride_in_bytes
    var texaddr
    var texInVRAM
    var noOffset
    var texWidth
    var texHeight
    var minSubareaHeight
    var matchingClutFormat
    var byteOffset
    var texelOffset
    var xOffsetInBytes
    var texWidthInBytes

    match.xOffset = 0
    match.yOffset = 0
    match.reinterpret = false
    match.reinterpretTo = 0

    if (
      isDepth &&
      (framebuffer.z_address === framebuffer.fb_address ||
        framebuffer.z_address === 0)
    ) {
      // Try to avoid silly matches to somewhat malformed buffers.
      return false
    }

    if (!fb_stride) {
      // Hard to make decisions.
      return false
    }

    if (IsDXTFormat(format)) {
      return false
    }

    fb_stride_in_bytes = fb_stride * BufferFormatBytesPerPixel(fb_format)
    // Note, we're looking up bits here so need to divide by 8.
    tex_stride_in_bytes = (bufw * texBitsPerPixel) >> 3

    texaddr = addr + texaddrOffset
    texInVRAM = Memory_IsVRAMAddress(texaddr)
    if (texInVRAM !== Memory_IsVRAMAddress(fb_address)) {
      // Shortcut. Cannot possibly be a match.
      return false
    }

    addr = fb_address
    if (texInVRAM) {
      addr &= 0x041fffff
      texaddr &= 0x041fffff
    }

    noOffset = texaddr === addr

    texWidth = 1 << (dim & 0xf)
    texHeight = 1 << ((dim >> 8) & 0xf)

    // 512 on a 272 framebuffer is sane, so let's be lenient.
    minSubareaHeight = texHeight >> 2

    // If they match "exactly", it's non-CLUT and from the top left.
    if (
      noOffset &&
      format < 4 &&
      !isDepth &&
      fb_stride_in_bytes === tex_stride_in_bytes
    ) {
      // NOTE: This check is okay because the first texture formats are the same as
      // the buffer formats.
      if (!IsTextureFormatBufferCompatible(format)) {
        return false
      }
      if (
        !TextureFormatMatchesBufferFormat(format, fb_format) &&
        !(framebuffer.usageFlags & FB_USAGE_BLUE_TO_ALPHA)
      ) {
        match.reinterpret = true
        match.reinterpretTo = TextureFormatToBufferFormat(format)
      }
      return true
    }
    if (!useBufferedRendering) {
      return false
    }

    // Check works for D16 too.
    // These are combinations that we have special-cased handling for. There are
    // more ones possible, but rare - we'll add them as we find them used.
    matchingClutFormat =
      (fb_format === GE_FORMAT_DEPTH16 && format === GE_TFMT_CLUT16) ||
      (fb_format === GE_FORMAT_DEPTH16 && format === GE_TFMT_5650) ||
      (fb_format === GE_FORMAT_8888 && format === GE_TFMT_CLUT32) ||
      (fb_format !== GE_FORMAT_8888 && format === GE_TFMT_CLUT16) ||
      (fb_format !== GE_FORMAT_DEPTH16 && format === GE_TFMT_CLUT8)

    byteOffset = texaddr - addr
    if (byteOffset > 0) {
      match.yOffset = (byteOffset / fb_stride_in_bytes) | 0
      match.xOffset =
        ((8 * (byteOffset % fb_stride_in_bytes)) / texBitsPerPixel) | 0
    } else if (byteOffset < 0) {
      texelOffset = Math.ceil((8 * byteOffset) / texBitsPerPixel)
      // We don't support negative Y offsets, and negative X offsets are only for
      // the Killzone workaround.
      if (texelOffset < -bufw || !g_CompatFlags.SplitFramebufferMargin) {
        return false
      }
      match.xOffset = bufw === 0 ? 0 : -(-texelOffset % bufw)
    }

    if (match.yOffset >= 512 && !g_CompatFlags.AllowLargeFBTextureOffsets) {
      // Reject unreasonably large y offsets. 512 is the largest texture size.
      return false
    }
    if (
      match.yOffset > 0 &&
      match.yOffset + minSubareaHeight >= framebuffer.height
    ) {
      // Can't be inside the framebuffer.
      return false
    }

    // Check if it's in bufferWidth (which might be higher than width and may
    // indicate the framebuffer includes the data.) Do the computation in bytes so
    // that it's valid even in case of weird reinterpret scenarios.
    xOffsetInBytes = ((match.xOffset * 8) / texBitsPerPixel) | 0
    texWidthInBytes = ((texWidth * 8) / texBitsPerPixel) | 0
    if (
      xOffsetInBytes >=
        framebuffer.bufferWidth *
          BufferFormatBytesPerPixel(framebuffer.fb_format) &&
      xOffsetInBytes + texWidthInBytes <= fb_stride_in_bytes
    ) {
      // This happens in Brave Story, see #10045 - the texture is in the space
      // between strides, with matching stride.
      return false
    }

    // Trying to play it safe.  Below 0x04110000 is almost always framebuffers.
    if (
      match.yOffset > MAX_SUBAREA_Y_OFFSET_SAFE &&
      addr > 0x04110000 &&
      !g_CompatFlags.AllowLargeFBTextureOffsets
    ) {
      return false
    }

    // Note the check for texHeight - we really don't care about a stride mismatch
    // if texHeight == 1. This also takes care of the 4x1 texture check we used to
    // have here for Burnout Dominator.
    if (fb_stride_in_bytes !== tex_stride_in_bytes && texHeight > 1) {
      // Probably irrelevant.
      return false
    }

    // Check for CLUT. The framebuffer is always RGB, but it can be interpreted as a
    // CLUT texture. 3rd Birthday (and a bunch of other games) render to a 16 bit
    // clut texture.
    if (matchingClutFormat) {
      // Reject depth textures that have not been rendered to. See #15828
      return !(isDepth && framebuffer.last_frame_depth_updated < 0)
    }
    if (IsClutFormat(format)) {
      // Seen in Silent Hill: Shattered Memories (#6265).
      if (format === GE_TFMT_CLUT32 && fb_format !== GE_FORMAT_8888) {
        match.reinterpret = true
        match.reinterpretTo = GE_FORMAT_8888
        return true
      }
      return false
    }

    // This is either normal or we failed to generate a shader to depalettize
    return fb_format === format
  }

  // Returns the framebuffer to use, or null. It leaves its channel in
  // textureCache_framebufferTextureChannel.
  function textureCache_SetTextureFramebuffer(candidate) {
    var framebuffer = candidate.fb
    var channel = candidate.channel
    var xOffset = candidate.xOffset
    var yOffset = candidate.yOffset
    var texWidth

    if (candidate.reinterpret) {
      framebuffer = framebufferManager_ResolveFramebufferColorToFormat(
        candidate.fb,
        candidate.reinterpretTo
      )
    }

    framebuffer.usageFlags |= FB_USAGE_TEXTURE
    // Keep the framebuffer alive.
    framebuffer.last_frame_used = gpuStats.totals.numFlips
    textureCache_framebufferTextureChannel = RASTER_COLOR

    if (!framebufferManager_UseBufferedRendering()) {
      if (framebuffer.fbo) {
        glc_DeleteFBO(framebuffer.fbo)
        framebuffer.fbo = null
      }
      textureCache_Unbind()
      gstate_SetNeedShaderTexclamp(false)
      return null
    }

    // We need to force it, since we may have set it on a texture before attaching.
    texWidth = framebuffer.bufferWidth
    // Detect when we need to apply the horizontal texture swizzle.
    if (
      channel === RASTER_DEPTH &&
      framebuffer.fb_format === GE_FORMAT_8888 &&
      (gstate_getTextureAddress(0) & 0x600000) >> 20 === 2
    ) {
      texWidth = RoundToNextPowerOf2(texWidth)
    }
    gstate_c.curTextureWidth = texWidth
    gstate_c.curTextureHeight = framebuffer.bufferHeight
    gstate_SetTextureIsFramebuffer(true)

    if (
      (gstate_c.curTextureXOffset === 0) !== (xOffset === 0) ||
      (gstate_c.curTextureYOffset === 0) !== (yOffset === 0)
    ) {
      // Hm, this seems a bit iffy.
      gstate_Dirty(DIRTY_FRAGMENTSHADER_STATE)
    }

    gstate_c.curTextureXOffset = xOffset
    gstate_c.curTextureYOffset = yOffset
    // JS: without glcaps.npot the shader always does it. The sizes of the
    // framebuffers may not be powers of 2, even if they match those of the texture,
    // because of the resolution.
    gstate_SetNeedShaderTexclamp(
      gstate_c.curTextureWidth !== gstate_getTextureWidth(0) ||
        gstate_c.curTextureHeight !== gstate_getTextureHeight(0) ||
        xOffset !== 0 ||
        yOffset !== 0 ||
        !glcaps.npot
    )
    if (channel === RASTER_DEPTH) {
      framebuffer.usageFlags |= FB_USAGE_COLOR_MIXED_DEPTH
      if (!gstate_Use(GPU_USE_DEPTH_TEXTURE)) {
        // Flag to bind a null texture if we can't support depth textures.
        return null
      }
    }
    textureCache_framebufferTextureChannel = channel
    return framebuffer
  }

  function RoundToNextPowerOf2(v) {
    var p = 1
    while (p < v) {
      p *= 2
    }
    return p
  }

  // Can we depalettize the bufferFormat as texFormat at all?
  // This refers to both in-fragment-shader depal and "traditional" depal through a
  // separate pass.
  function CanDepalettizeBufferAs(texFormat, bufferFormat) {
    if (IsClutFormat(texFormat)) {
      switch (bufferFormat) {
        case GE_FORMAT_4444:
        case GE_FORMAT_565:
        case GE_FORMAT_5551:
        case GE_FORMAT_DEPTH16:
          if (texFormat === GE_TFMT_CLUT16) {
            return true
          }
          // Reads one byte of each pixel (SOCOM #16210, Resistance:
          // Retribution).
          return (
            texFormat === GE_TFMT_CLUT8 && bufferFormat !== GE_FORMAT_DEPTH16
          )
        case GE_FORMAT_8888:
          // clut8 takes a special depal mode.
          return texFormat === GE_TFMT_CLUT32 || texFormat === GE_TFMT_CLUT8
        default:
          return false
      }
    }
    // We can also "depal" 565 format, this is used to read depth buffers as 565 on
    // occasion (#15491).
    return texFormat === GE_TFMT_5650 && bufferFormat === GE_FORMAT_DEPTH16
  }

  // If the palette is detected as a smooth ramp, we can interpolate for higher
  // color precision. But we only do it if the mask/shift exactly matches a color
  // channel, else something different might be going on and we definitely don't want
  // to interpolate. Great enhancement for Test Drive and Manhunt 2.
  function CanUseSmoothDepal(framebufferFormat, clutTexture) {
    var shift = gstate_getClutIndexShift()
    var mask = gstate_getClutIndexMask()
    var start = gstate_getClutIndexStartPos()
    var i
    for (i = 0; i < MAX_RAMPS; i++) {
      if (
        start === clutTexture.rampStarts[i] &&
        mask < clutTexture.rampLengths[i]
      ) {
        if (framebufferFormat === GE_FORMAT_565) {
          if (shift === 0 || shift === 11) {
            return mask === 0x1f
          }
          if (shift === 5) {
            return mask === 0x3f
          }
        } else if (framebufferFormat === GE_FORMAT_5551) {
          if (shift === 0 || shift === 5 || shift === 10) {
            return mask === 0x1f
          }
        }
      }
    }
    return false
  }

  function ClutRampCovers(clutTexture, start, length) {
    var i
    for (i = 0; i < MAX_RAMPS; i++) {
      if (
        clutTexture.rampStarts[i] === start &&
        clutTexture.rampLengths[i] >= length
      ) {
        return true
      }
    }
    return false
  }

  // CLUT8 reading a 16-bit framebuffer: the high byte holds the top of blue and
  // below it the top bits of green (and in 5551, alpha above). If the CLUT is a
  // smooth ramp over the indices that byte reaches, we can interpolate it from the
  // full-precision channels, standing in for the dither that smooths the steps on
  // the PSP. SOCOM FTB3 does this for a brightness pass over the screen.
  function CanUseSmoothClut8(framebufferFormat, clutTexture) {
    if (
      gstate_getClutIndexShift() !== 0 ||
      gstate_getClutIndexMask() !== 0xff ||
      gstate_getClutIndexStartPos() !== 0
    ) {
      return false
    }
    if (framebufferFormat === GE_FORMAT_565) {
      return ClutRampCovers(clutTexture, 0, 256)
    }
    if (framebufferFormat === GE_FORMAT_5551) {
      // The alpha bit picks a half, each of which has to be a ramp.
      return (
        ClutRampCovers(clutTexture, 0, 128) &&
        ClutRampCovers(clutTexture, 128, 128)
      )
    }
    return false
  }

  // DepalPassEntry
  function DepalPassEntry() {
    this.fbo = null
    this.source = null
    this.address = 0
    this.bindSeq = 0
    this.clutHash = 0
    this.clutMode = 0
    this.texFormat = 0
    this.frame = 0
  }

  function textureCache_FindDepalPass(source, texFormat, clutMode) {
    var passes = textureCache_depalPasses
    var entry
    var i
    for (i = 0; i < passes.length; i++) {
      entry = passes[i]
      // The source's bind count goes up whenever it's rendered to again. Other
      // writes call InvalidateDepalPasses.
      if (
        entry.frame === textureCache_depalPassFrame &&
        entry.source === source &&
        entry.address === source.fb_address &&
        entry.bindSeq === source.colorBindSeq &&
        entry.clutHash === textureCache_clutHash &&
        entry.clutMode === clutMode &&
        entry.texFormat === texFormat
      ) {
        return entry
      }
    }
    return null
  }

  function textureCache_NewDepalPass(source, texFormat, clutMode, width, height) {
    // Reuse a target of the right size that this frame hasn't used.
    var passes = textureCache_depalPasses
    var entry = null
    var fbo
    var i
    for (i = 0; i < passes.length; i++) {
      if (
        passes[i].frame !== textureCache_depalPassFrame &&
        passes[i].fbo.width === width &&
        passes[i].fbo.height === height
      ) {
        entry = passes[i]
        break
      }
    }
    if (entry === null) {
      fbo = glc_CreateFBO(width, height, false)
      if (!fbo) {
        return null
      }
      entry = new DepalPassEntry()
      entry.fbo = fbo
      passes.push(entry)
    }
    entry.source = source
    entry.address = source.fb_address
    entry.bindSeq = source.colorBindSeq
    entry.clutHash = textureCache_clutHash
    entry.clutMode = clutMode
    entry.texFormat = texFormat
    entry.frame = textureCache_depalPassFrame
    return entry
  }

  function textureCache_InvalidateDepalPasses(source) {
    var passes = textureCache_depalPasses
    var i
    for (i = 0; i < passes.length; i++) {
      if (passes[i].source === source) {
        passes[i].source = null
      }
    }
  }

  function textureCache_ClearDepalPasses() {
    var passes = textureCache_depalPasses
    var i
    for (i = 0; i < passes.length; i++) {
      glc_DeleteFBO(passes[i].fbo)
    }
    passes.length = 0
  }

  // Whether the palette is all opaque.
  function textureCache_IsClutSolid(clutFormat) {
    var bytesPerColor = clutFormat === GE_CMODE_32BIT_ABGR8888 ? 4 : 2
    return CheckCLUTAlpha(clutFormat, textureCache_clutMaxBytes / bytesPerColor)
  }

  // The palette comes from a framebuffer: turns the copy that LoadClut made into
  // the colors of the format that the texture has for it.
  function textureCache_ReinterpretClut(clutFormat) {
    // All entries from clutFormat correspond directly to buffer formats. If no
    // reinterpretation is needed, we'll automatically just get a copy shader.
    var pipeline = framebufferManager_GetReinterpretPipeline(
      textureCache_clutRenderFormat,
      clutFormat
    )
    framebufferManager_BlitUsingRaster(
      textureCache_dynamicClutTemp,
      0,
      0,
      512,
      1,
      textureCache_dynamicClutFbo,
      0,
      0,
      pipeline.scaleFactorX * 512,
      1,
      false,
      1,
      pipeline
    )
  }

  function textureCache_ApplyTextureFramebuffer(framebuffer, texFormat, channel) {
    var clutMode = gstate[GE_CMD_CLUTFORMAT] & 0xffffff
    var depth = channel === RASTER_DEPTH
    var fbFormat = depth ? GE_FORMAT_DEPTH16 : framebuffer.fb_format
    var needDepalettize = CanDepalettizeBufferAs(texFormat, fbFormat)
    var selfRender = framebufferManager_GetCurrentRenderVFB() === framebuffer
    var staticClut = textureCache_clutRenderAddress === -1
    var clutFormat = gstate_getClutPaletteFormat()
    var depalPass = null
    var makeDepalPass = false
    var useShaderDepal
    var clutTexture = null
    var smoothedDepal = false
    var smoothClut8 = false
    var depthUpperBits = 0
    var depthIntoHalves = false
    var bindFlags = BINDFBCOLOR_MAY_COPY_WITH_UV | BINDFBCOLOR_APPLY_TEX_OFFSET
    var mode
    var key
    var texWidth
    var depalWidth
    var halves
    var clut8From16
    var uDiv
    var bounds
    var scale
    var u1
    var v1
    var u2
    var v2
    var depalFBO

    // Shader depal is not supported during 3D texturing or depth texturing, and
    // requires 32-bit integer instructions in the shader. CLUT8 takes it even when
    // rendering to self (through a copy): only the shader picks the byte out of
    // each pixel, the depal pass can't. Star Wars: The Force Unleashed does this
    // for a color grade.
    useShaderDepal =
      (!selfRender || texFormat === GE_TFMT_CLUT8) &&
      !depth &&
      staticClut &&
      !gstate_c.curTextureIs3D &&
      glcaps.bitwiseOps

    // With filtering, the shader filters by hand: four texel and four palette
    // lookups per pixel. A separate pass converts each pixel once and lets the
    // hardware filter the result, which is what the GE does too (look up, then
    // filter). It is kept: later draws in the frame that read the same framebuffer
    // with the same CLUT use it, wherever they are.
    // JS: PPSSPP only makes it where the render pass has no draws yet, so as not to
    // break one on tiled GPUs. Here nobody counts them, and it is made always.
    if (
      useShaderDepal &&
      needDepalettize &&
      texFormat !== GE_TFMT_CLUT8 &&
      gstate_isMagnifyFilteringEnabled() &&
      framebuffer.fbo
    ) {
      depalPass = textureCache_FindDepalPass(framebuffer, texFormat, clutMode)
      makeDepalPass = depalPass === null
      useShaderDepal = false
    }

    if (!needDepalettize) {
      framebufferManager_RebindFramebuffer()
      framebufferManager_BindFramebufferAsColorTexture(
        0,
        framebuffer,
        bindFlags
      )
      textureCache_ForgetLastTexture()

      gstate_SetShaderDepal(ShaderDepalMode_OFF, 0)
      gstate_SetTextureSolidAlpha(gstate_getTextureFormat() === GE_TFMT_5650)
      gstate_Dirty(DIRTY_ALL_RENDER_STATE)
      return
    }

    if (!framebuffer.fbo) {
      textureCache_Unbind()
      gstate_SetShaderDepal(ShaderDepalMode_OFF, 0)
      return
    }

    if (staticClut) {
      clutTexture = clutTextureCache_GetClutTexture(
        clutFormat,
        textureCache_clutHash
      )
      smoothedDepal = CanUseSmoothDepal(fbFormat, clutTexture)
    } else {
      // The CLUT texture is dynamic, it's the framebuffer pointed to by
      // clutRenderAddress. Instead of texturing directly from that, we copy to a
      // temporary CLUT texture.
      textureCache_ReinterpretClut(clutFormat)
    }

    if (useShaderDepal) {
      framebufferManager_BindFramebufferAsColorTexture(
        0,
        framebuffer,
        bindFlags
      )
      textureCache_ForgetLastTexture()
      textureCache_BindAsClutTexture(clutTexture.texture, smoothedDepal)

      key = GetFramebufferSamplingParams(
        framebuffer.bufferWidth,
        framebuffer.bufferHeight,
        false
      )
      key.magFilt = 0
      key.minFilt = 0
      textureCache_ApplySamplerByKey(key)

      mode = ShaderDepalMode_NORMAL
      if (texFormat === GE_TFMT_CLUT8) {
        mode = ShaderDepalMode_CLUT8
        smoothClut8 = CanUseSmoothClut8(fbFormat, clutTexture)
        // The shader picks the byte out of each pixel in PSP units, which it gets
        // from u_texclamp.
        gstate_SetNeedShaderTexclamp(true)
      } else if (smoothedDepal) {
        mode = ShaderDepalMode_SMOOTHED
      }

      gstate_Dirty(DIRTY_DEPAL | DIRTY_FRAGMENTSHADER_STATE)
      gstate_SetShaderDepal(mode, fbFormat)
      gstate_c.depalSmoothClut8 = smoothClut8
      gstate_SetTextureSolidAlpha(textureCache_IsClutSolid(clutFormat))
      return
    }

    depthUpperBits =
      depth && framebuffer.fb_format === GE_FORMAT_8888
        ? (gstate_getTextureAddress(0) & 0x600000) >> 20
        : 0
    depthIntoHalves = depth && !!g_CompatFlags.DepthCLUTIntoHalves
    gstate_SetShaderDepal(ShaderDepalMode_OFF, 0)

    scale = framebuffer.renderScaleFactor
    depalWidth = framebuffer.renderWidth
    texWidth = framebuffer.bufferWidth
    if (depthUpperBits === 2) {
      // needsDepthXSwizzle
      texWidth = RoundToNextPowerOf2(framebuffer.bufferWidth)
      depalWidth = texWidth * scale
      gstate_Dirty(DIRTY_UVSCALEOFFSET)
    }
    // Twice as wide, so a texture stretched 2x into a 16-bit view samples one
    // output pixel per render pixel.
    halves = depthIntoHalves ? 2 : 1
    depalWidth *= halves

    // CLUT8 from a 16-bit format (SOCOM, #16210): U and the X offset count bytes,
    // two per pixel of the depal output.
    clut8From16 = texFormat === GE_TFMT_CLUT8 && fbFormat !== GE_FORMAT_8888
    uDiv = clut8From16 ? 2 : 1

    // If min is not < max, then we don't have values (wasn't set during decode.)
    bounds = gstate_c.vertBounds
    u1 = 0
    v1 = 0
    u2 = depalWidth / halves
    v2 = framebuffer.renderHeight
    // A kept conversion covers the whole framebuffer, for the draws after this one.
    if (makeDepalPass) {
      depalPass = textureCache_NewDepalPass(
        framebuffer,
        texFormat,
        clutMode,
        depalWidth,
        framebuffer.renderHeight
      )
    }
    // JS: with a pixel more on each side, which the linear filter reads.
    if (depalPass === null && bounds.minV < bounds.maxV) {
      u1 =
        (Math.floor((bounds.minU + gstate_c.curTextureXOffset) / uDiv) - 1) *
        scale
      v1 = (bounds.minV + gstate_c.curTextureYOffset - 1) * scale
      u2 =
        (Math.ceil((bounds.maxU + gstate_c.curTextureXOffset) / uDiv) + 1) *
        scale
      v2 = (bounds.maxV + gstate_c.curTextureYOffset + 1) * scale
      // We need to reapply the texture next time since we cropped UV.
      gstate_Dirty(DIRTY_TEXTURE_PARAMS)
    }

    depalFBO =
      depalPass !== null
        ? depalPass.fbo
        : framebufferManager_GetTempFBO(
            TempFBO_DEPAL,
            depalWidth,
            framebuffer.renderHeight
          )
    if (makeDepalPass || depalPass === null) {
      textureCache_DepalBlit(
        GetDepalettizeShader(
          clutMode,
          texFormat,
          fbFormat,
          smoothedDepal,
          depthUpperBits,
          depthIntoHalves
        ),
        depth ? framebuffer.fbo.depth : framebuffer.fbo.color,
        staticClut ? clutTexture.texture : textureCache_dynamicClutFbo.color,
        smoothedDepal,
        depalFBO,
        u1,
        v1,
        u2,
        v2,
        halves,
        framebuffer.renderWidth,
        framebuffer.renderHeight,
        scale
      )
      // Nobody filters the depth.
      if (!depth) {
        glc_BindTexture(0, framebuffer.fbo.color)
        glc_SetSampler(0x2601, 0x812f)
      }
      framebufferManager_RebindFramebuffer()
    }

    gstate_c.curTextureWidth = clut8From16 ? texWidth * 2 : texWidth
    gstate_Dirty(DIRTY_UVSCALEOFFSET)

    glc_BindTexture(0, depalFBO.color)
    textureCache_ForgetLastTexture()

    gstate_SetTextureSolidAlpha(textureCache_IsClutSolid(clutFormat))

    // We've drawn, might need these.
    gstate_Dirty(DIRTY_ALL_RENDER_STATE)
  }

  // The depal pass: draws a part of a texture to the same part of a framebuffer,
  // with halves times its width. The sizes are those of the source.
  function textureCache_DepalBlit(
    shader,
    texture,
    clut,
    smoothedDepal,
    dest,
    u1,
    v1,
    u2,
    v2,
    halves,
    srcWidth,
    srcHeight,
    scaleFactor
  ) {
    var left = Math.max(0, u1 * halves)
    var top = Math.max(0, v1)
    var right = Math.min(dest.width, u2 * halves)
    var bottom = Math.min(dest.height, v2)
    glc_BindFramebuffer(dest)
    glc_SetPassState()
    glc_Viewport(0, 0, dest.width, dest.height)
    glc_Scissor(
      left,
      top,
      Math.max(0, right - left),
      Math.max(0, bottom - top)
    )
    // The palette goes in the unit 1 here.
    glc_BindTexture(1, clut)
    glc_SetSampler(smoothedDepal ? 0x2601 : 0x2600, 0x812f)
    glc_BindTexture(0, texture)
    glc_SetSampler(0x2600, 0x812f)
    if (shader !== null) {
      glc_UseProgram(shader.program)
      gl.uniform2f(shader.uniforms.texSize, srcWidth, srcHeight)
      gl.uniform1f(shader.uniforms.scaleFactor, scaleFactor)
      glc_DrawQuad(
        (2 * u1 * halves) / dest.width - 1,
        (2 * v1) / dest.height - 1,
        (2 * u2 * halves) / dest.width - 1,
        (2 * v2) / dest.height - 1,
        u1 / srcWidth,
        v1 / srcHeight,
        u2 / srcWidth,
        v2 / srcHeight
      )
    }
    glc_BindTexture(1, null)
    glc_DisableScissor()
    gpuStats.perFrame.numDepal++
  }

  // Applies depal to a normal (non-framebuffer) texture, pre-decoded to CLUT8
  // format, with a palette that is in a framebuffer.
  function textureCache_ApplyTextureDepalFramebufferCLUT(entry) {
    var clutMode = gstate[GE_CMD_CLUTFORMAT] & 0xffffff
    var bounds = gstate_c.vertBounds
    var texWidth = gstate_getTextureWidth(0)
    var texHeight = gstate_getTextureHeight(0)
    var u1 = 0
    var v1 = 0
    var u2 = texWidth
    var v2 = texHeight
    var depalFBO

    if (
      !gl ||
      entry.texture === null ||
      (entry.format !== GE_TFMT_CLUT4 && entry.format !== GE_TFMT_CLUT8)
    ) {
      textureCache_Unbind()
      return
    }

    // The CLUT texture is dynamic, it's the framebuffer pointed to by
    // clutRenderAddress. Instead of texturing directly from that, we copy to a
    // temporary CLUT texture.
    textureCache_ReinterpretClut(gstate_getClutPaletteFormat())
    gstate_SetShaderDepal(ShaderDepalMode_OFF, 0)

    // If min is not < max, then we don't have values (wasn't set during decode.)
    if (bounds.minV < bounds.maxV) {
      // These are already in pixel coords! Doesn't seem like we should multiply by
      // texwidth/height.
      u1 = bounds.minU + gstate_c.curTextureXOffset
      v1 = bounds.minV + gstate_c.curTextureYOffset
      u2 = bounds.maxU + gstate_c.curTextureXOffset + 1
      v2 = bounds.maxV + gstate_c.curTextureYOffset + 1
      // We need to reapply the texture next time since we cropped UV.
      gstate_Dirty(DIRTY_TEXTURE_PARAMS)
    }

    // If it nearly covers, just make it cover. This fixes Ridge Racer where the UVs
    // are slightly off and it causes a bright line on the lens flare.
    if (u1 > 0 && u1 < 3) {
      u1 = 0
    }
    if (v1 > 0 && v1 < 3) {
      v1 = 0
    }

    depalFBO = framebufferManager_GetTempFBO(TempFBO_DEPAL, texWidth, texHeight)
    textureCache_DepalBlit(
      GetDepalettizeShader(
        clutMode,
        GE_TFMT_CLUT8,
        GE_FORMAT_CLUT8,
        false,
        0,
        false
      ),
      entry.texture,
      textureCache_dynamicClutFbo.color,
      false,
      depalFBO,
      u1,
      v1,
      u2,
      v2,
      1,
      texWidth,
      texHeight,
      1
    )
    // What DepalBlit has set.
    entry.wrapS = 0x812f
    entry.wrapT = 0x812f
    entry.magFilter = 0x2600
    entry.minFilter = 0x2600

    gstate_c.curTextureWidth = texWidth
    gstate_Dirty(DIRTY_UVSCALEOFFSET)

    framebufferManager_RebindFramebuffer()
    glc_BindTexture(0, depalFBO.color)
    textureCache_ForgetLastTexture()

    // We've drawn, might need these.
    gstate_Dirty(DIRTY_ALL_RENDER_STATE)
  }

  // The palette -------------------------------------------------------------------

  function textureCache_LoadClut(clutAddr, loadBytes) {
    var bytes
    var src
    var i
    if (loadBytes === 0) {
      // Don't accidentally overwrite clutTotalBytes_ with a zero.
      return
    }
    textureCache_clutTotalBytes = loadBytes
    textureCache_clutRenderAddress = -1
    // Reload the clut next time.
    textureCache_clutLastFormat = -1
    textureCache_clutMaxBytes = Math.max(textureCache_clutMaxBytes, loadBytes)

    if (!Memory_IsValidTextureAddress(clutAddr)) {
      fillArray(clutBufRaw32, 0, 0, loadBytes >> 2)
      return
    }

    // It's possible for a game to load CLUT outside valid memory without crashing,
    // should result in zeroes.
    bytes = Memory_ValidSize(clutAddr, loadBytes)
    if (Memory_IsVRAMAddress(clutAddr)) {
      // If we're loading the CLUT from VRAM, it might be directly from a
      // framebuffer. This is used for some fancy effects.
      textureCache_FindClutFramebuffer(clutAddr & 0x041fffff, loadBytes)
      if (
        textureCache_clutRenderAddress !== -1 &&
        g_CompatFlags.AllowDownloadCLUT
      ) {
        framebufferManager_DownloadFramebufferForClut(
          textureCache_clutRenderAddress,
          textureCache_clutRenderOffset + bytes
        )
      }
    }

    // Here we could check for clutRenderAddress_ and zero the CLUT or something,
    // but choosing not to for now. Though the results of loading the CLUT from RAM
    // here is almost certainly going to be bogus.
    src = Memory_Offset(clutAddr) >> 2
    for (i = 0; i < bytes >> 2; i++) {
      clutBufRaw32[i] = HEAPU32[src + i]
    }
    if (bytes < loadBytes) {
      fillArray(clutBufRaw32, 0, bytes >> 2, loadBytes >> 2)
    }
  }

  // Sets clutRenderAddress if the palette is in a framebuffer, and copies it.
  function textureCache_FindClutFramebuffer(clutLoadAddr, loadBytes) {
    var framebuffers = framebufferManager_Framebuffers()
    var chosen = null
    var framebuffer
    var fb_bpp
    var offset
    var fbMatchWidth
    var pixelOffsetX
    var inMargin
    var totalPixelsOffset
    var clutXOffset
    var clutYOffset
    var scale
    var i

    textureCache_clutRenderOffset = 4096 // MAX_CLUT_OFFSET
    for (i = 0; i < framebuffers.length; i++) {
      framebuffer = framebuffers[i]
      // Let's not deal with divide by zero.
      if (framebuffer.fb_stride === 0) {
        continue
      }

      fb_bpp = BufferFormatBytesPerPixel(framebuffer.fb_format)
      offset = clutLoadAddr - framebuffer.fb_address

      // Is this inside the framebuffer at all? Note that we only check the first
      // line here, this should be changed.
      if (offset < 0 || offset >= framebuffer.fb_stride * fb_bpp) {
        continue
      }
      // And is it inside the rendered area?  Sometimes games pack data in the
      // margin between width and stride. If the framebuffer width was detected as
      // 512, we're gonna assume it's really 480.
      fbMatchWidth = framebuffer.width === 512 ? 480 : framebuffer.width
      pixelOffsetX = ((offset / fb_bpp) | 0) % framebuffer.fb_stride
      inMargin =
        pixelOffsetX >= fbMatchWidth &&
        pixelOffsetX + loadBytes / fb_bpp <= framebuffer.fb_stride

      // The offset check here means, in the context of the loop, that we'll pick
      // the framebuffer with the smallest offset.
      if (inMargin || offset >= textureCache_clutRenderOffset) {
        continue
      }
      if (
        g_CompatFlags.LoadCLUTFromCurrentFrameOnly &&
        framebuffer.last_frame_render !== gpuStats.totals.numFlips
      ) {
        continue
      }
      framebuffer.last_frame_clut = gpuStats.totals.numFlips
      // Also mark used so it's not decimated.
      framebuffer.last_frame_used = gpuStats.totals.numFlips
      framebuffer.usageFlags |= FB_USAGE_CLUT
      textureCache_clutRenderOffset = offset
      chosen = framebuffer
      if (offset === 0) {
        // Not gonna find a better match according to the smallest-offset rule, so
        // we'll go with this one.
        break
      }
    }

    if (chosen === null || !chosen.fbo) {
      return
    }
    if (textureCache_dynamicClutTemp === null) {
      textureCache_dynamicClutFbo = glc_CreateFBO(512, 1, false)
      textureCache_dynamicClutTemp = glc_CreateFBO(512, 1, false)
    }
    textureCache_clutRenderAddress = chosen.fb_address

    // We'll need to copy from the offset.
    fb_bpp = BufferFormatBytesPerPixel(chosen.fb_format)
    totalPixelsOffset = (textureCache_clutRenderOffset / fb_bpp) | 0
    clutYOffset = (totalPixelsOffset / chosen.fb_stride) | 0
    clutXOffset = totalPixelsOffset % chosen.fb_stride
    scale = chosen.renderScaleFactor

    // Copy the pixels to our temp clut, scaling down if needed and wrapping.
    framebufferManager_BlitUsingRaster(
      chosen.fbo,
      clutXOffset * scale,
      clutYOffset * scale,
      (clutXOffset + 512) * scale,
      (clutYOffset + 1) * scale,
      textureCache_dynamicClutTemp,
      0,
      0,
      512,
      1,
      false,
      scale,
      framebufferManager_Get2DPipeline(DRAW2D_COPY_COLOR_RECT2LIN)
    )
    framebufferManager_RebindFramebuffer()
    textureCache_ForgetLastTexture()
    textureCache_clutRenderFormat = chosen.fb_format
  }

  function textureCache_UpdateCurrentClut(clutFormat, clutBase) {
    var is32 = clutFormat === GE_CMODE_32BIT_ABGR8888
    // Technically, these extra bytes weren't loaded, but hopefully it was loaded
    // earlier. If not, we're going to hash random data, which hopefully doesn't
    // cause a performance issue.
    //
    // TODO: Actually, this seems like a hack.  The game can upload part of a CLUT
    // and reference other data. clutTotalBytes_ is the last amount uploaded.  We
    // should hash clutMaxBytes_, but this will often hash unrelated old entries for
    // small palettes. Adding clutBaseBytes may just be mitigating this for some
    // usage patterns.
    var clutExtendedBytes = Math.min(
      textureCache_clutTotalBytes + clutBase * (is32 ? 4 : 2),
      textureCache_clutMaxBytes
    )
    textureCache_clutHash =
      TextureHash(clutBufRaw32, 0, clutExtendedBytes >> 2) | 0
    if (!is32) {
      ReverseColors(
        clutBufConverted32,
        clutBufRaw32,
        clutFormat,
        textureCache_clutMaxBytes >> 2
      )
    }
    textureCache_clutLastFormat = gstate[GE_CMD_CLUTFORMAT]
  }

  // ClutTextureCache: palettes as textures of 512x1, for the shaders.
  var MAX_RAMPS = 3
  var clutTextureCache_textures = {}
  var clutTextureCache_count = 0
  var clutTextureCache_temp8 = new Uint8Array(2048)
  var clutTextureCache_temp32 = new Uint32Array(clutTextureCache_temp8.buffer)

  function ClutTexture() {
    this.texture = null
    this.lastFrame = 0
    this.rampLengths = [0, 0, 0]
    this.rampStarts = [0, 0, 0]
  }

  // Of the palette in clutBufRaw32.
  function clutTextureCache_GetClutTexture(clutFormat, clutHash) {
    // Simplistic, but works well enough.
    var clutId = (clutHash ^ clutFormat) >>> 0
    var tex = clutTextureCache_textures[clutId]
    var maxClutEntries = clutFormat === GE_CMODE_32BIT_ABGR8888 ? 256 : 512
    var temp32 = clutTextureCache_temp32
    var i

    if (tex !== undefined) {
      tex.lastFrame = gpuStats.totals.numFlips
      return tex
    }

    // We always use 512-sized textures here for simplicity, though the most common
    // is that only up to 256 entries are used.
    if (clutFormat === GE_CMODE_16BIT_BGR5650) {
      ConvertRGB565ToRGBA8888(temp32, 0, clutBufRaw16, 0, 512)
    } else if (clutFormat === GE_CMODE_16BIT_ABGR5551) {
      ConvertRGBA5551ToRGBA8888(temp32, 0, clutBufRaw16, 0, 512)
    } else if (clutFormat === GE_CMODE_16BIT_ABGR4444) {
      ConvertRGBA4444ToRGBA8888(temp32, 0, clutBufRaw16, 0, 512)
    } else {
      // JS: the start position can go past the 1024 bytes of the palette, and
      // the index wraps then (as in PrepareClutLookup).
      for (i = 0; i < 512; i++) {
        temp32[i] = clutBufRaw32[i & 0xff]
      }
    }

    tex = new ClutTexture()
    clutTextureCache_FindRamps(tex, maxClutEntries)
    if (gl) {
      tex.texture = glc_CreateTexture()
      glc_BindTexture(1, tex.texture)
      glc_SetSampler(0x2600, 0x812f)
      gl.texImage2D(
        0x0de1,
        0,
        glcaps.webgl2 ? 0x8058 : 0x1908,
        512,
        1,
        0,
        0x1908,
        0x1401,
        clutTextureCache_temp8
      )
      glc_BindTexture(1, null)
      glc_ActiveTexture(0)
    }
    tex.lastFrame = gpuStats.totals.numFlips
    clutTextureCache_textures[clutId] = tex
    clutTextureCache_count++
    return tex
  }

  // Quick check for how many continuously growing entries we have at the start.
  // Bilinearly filtering CLUTs only really makes sense for this kind of ramp.
  // Smooth depal filters the index and looks it up once, which only matches looking
  // up and then filtering where the ramp is close to linear, so a big jump ends it
  // too. Dream Club's outline mask (entry 0 transparent, the rest opaque white)
  // otherwise came out too wide.
  function clutTextureCache_FindRamps(tex, maxClutEntries) {
    var maxRampStep = 64
    var data = clutTextureCache_temp8
    var i = 0
    var start
    var last
    var value
    var ended
    var channel
    var j
    for (j = 0; j < MAX_RAMPS; j++) {
      start = i
      tex.rampStarts[j] = start
      for (; i < maxClutEntries; i++) {
        ended = false
        for (channel = 0; channel < 4; channel++) {
          value = data[i * 4 + channel]
          last = i > start ? data[i * 4 + channel - 4] : 0
          if (value < last || (i > start && value - last > maxRampStep)) {
            ended = true
          }
        }
        if (ended) {
          break
        }
      }
      tex.rampLengths[j] = i - start
      if (i >= maxClutEntries) {
        break
      }
    }
  }

  function clutTextureCache_Clear() {
    var id
    if (gl) {
      for (id in clutTextureCache_textures) {
        glc_DeleteTexture(clutTextureCache_textures[id].texture)
      }
    }
    clutTextureCache_textures = {}
    clutTextureCache_count = 0
  }

  function clutTextureCache_Decimate() {
    var now = gpuStats.totals.numFlips
    var tex
    var id
    if (clutTextureCache_count > 0) {
      for (id in clutTextureCache_textures) {
        tex = clutTextureCache_textures[id]
        if (tex.lastFrame + DEPAL_TEXTURE_OLD_AGE < now) {
          if (gl) {
            glc_DeleteTexture(tex.texture)
          }
          delete clutTextureCache_textures[id]
          clutTextureCache_count--
        }
      }
    }
    gpuStats.perFrame.numClutTextures = clutTextureCache_count
  }

  // Shaders -----------------------------------------------------------------------

  // TextureShaderCache: the programs of the depal pass, by their configuration.
  var textureShaderCache_programs = {}

  // clutMode is gstate.clutformat, which has the shift, the mask and the start.
  function GetDepalettizeShader(
    clutMode,
    textureFormat,
    bufferFormat,
    smoothedDepal,
    depthUpperBits,
    depthIntoHalves
  ) {
    // Generate an ID for depal shaders.
    var id =
      clutMode +
      "," +
      textureFormat +
      "," +
      bufferFormat +
      (smoothedDepal ? ",smooth," : ",") +
      depthUpperBits +
      (depthIntoHalves ? ",halves" : "")
    var shader = textureShaderCache_programs[id]
    if (shader === undefined) {
      shader = {
        program: glc_CompileQuadProgram(
          GenerateDepalFs({
            startPos: gstate_getClutIndexStartPos(),
            shift: gstate_getClutIndexShift(),
            mask: gstate_getClutIndexMask(),
            bufferFormat: bufferFormat,
            textureFormat: textureFormat,
            smoothedDepal: smoothedDepal,
            depthUpperBits: depthUpperBits,
            depthIntoHalves: depthIntoHalves,
          })
        ),
        uniforms: null,
      }
      if (shader.program) {
        shader.uniforms = glc_GetUniforms(shader.program, [
          "tex",
          "pal",
          "texSize",
          "scaleFactor",
        ])
        glc_UseProgram(shader.program)
        gl.uniform1i(shader.uniforms.tex, 0)
        gl.uniform1i(shader.uniforms.pal, 1)
      } else {
        shader = null
      }
      textureShaderCache_programs[id] = shader
    }
    return shader
  }

  function textureShaderCache_Clear() {
    var id
    for (id in textureShaderCache_programs) {
      if (gl && textureShaderCache_programs[id]) {
        glc_DeleteProgram(textureShaderCache_programs[id].program)
      }
    }
    textureShaderCache_programs = {}
  }

  // A float of GLSL.
  function depalFloat(f) {
    return f === Math.floor(f) ? f.toFixed(1) : f.toFixed(9)
  }

  // Uses integer instructions, which WebGL 2 has.
  function GenerateDepalShader300(config) {
    var shift = config.shift
    var mask = config.mask
    var s = "  vec2 texcoord = v_texcoord;\n"
    var shiftedMask = (mask << shift) >>> 0
    s += depalDepthTexcoord(config)

    // Sampling turns our texture into floating point. We simply work around this by
    // converting back to integer, which is fine.
    // Use the mask to skip reading some components.
    s += "  vec4 color = TEXTURE2D(tex, texcoord);\n"

    switch (config.bufferFormat) {
      case GE_FORMAT_CLUT8:
        s += "  int index = int(color.r * 255.99);\n"
        break
      case GE_FORMAT_8888:
        s += depalChannel("r", shiftedMask & 0xff, "255.99")
        s += depalChannel("g", shiftedMask & 0xff00, "255.99")
        s += depalChannel("b", shiftedMask & 0xff0000, "255.99")
        s += depalChannel("a", shiftedMask & 0xff000000, "255.99")
        s += "  int index = (a << 24) | (b << 16) | (g << 8) | (r);\n"
        break
      case GE_FORMAT_4444:
        s += depalChannel("r", shiftedMask & 0xf, "15.99")
        s += depalChannel("g", shiftedMask & 0xf0, "15.99")
        s += depalChannel("b", shiftedMask & 0xf00, "15.99")
        s += depalChannel("a", shiftedMask & 0xf000, "15.99")
        s += "  int index = (a << 12) | (b << 8) | (g << 4) | (r);\n"
        break
      case GE_FORMAT_565:
        s += depalChannel("r", shiftedMask & 0x1f, "31.99")
        s += depalChannel("g", shiftedMask & 0x7e0, "63.99")
        s += depalChannel("b", shiftedMask & 0xf800, "31.99")
        s += "  int index = (b << 11) | (g << 5) | (r);\n"
        break
      case GE_FORMAT_5551:
        s += depalChannel("r", shiftedMask & 0x1f, "31.99")
        s += depalChannel("g", shiftedMask & 0x3e0, "31.99")
        s += depalChannel("b", shiftedMask & 0x7c00, "31.99")
        s += depalChannel("a", shiftedMask & 0x8000, "1.0")
        s += "  int index = (a << 15) | (b << 10) | (g << 5) | (r);\n"
        break
      case GE_FORMAT_DEPTH16:
        // Decode depth buffer.
        s += "  float depth = " + depalDepth("color.x") + ";\n"
        if (config.textureFormat === GE_TFMT_5650) {
          // Convert depth to 565, without going through a CLUT.
          return (
            s +
            "  int idepth = int(depth);\n" +
            "  float r = float(idepth & 31) / 31.0;\n" +
            "  float g = float((idepth >> 5) & 63) / 63.0;\n" +
            "  float b = float((idepth >> 11) & 31) / 31.0;\n" +
            "  vec4 outColor = vec4(r, g, b, 1.0);\n"
          )
        }
        s += "  int index = int(depth);\n"
        break
    }

    if (shift) {
      s += "  index = (int(uint(index) >> uint(" + shift + ")) & " + mask + ")"
    } else {
      s += "  index = (index & " + mask + ")"
    }
    // '|' matches what we have in gstate.h
    s += config.startPos ? " | " + config.startPos + ";\n" : ";\n"
    s += "  vec2 uv = vec2((float(index) + 0.5) / 512.0, 0.0);\n"
    return s + "  vec4 outColor = TEXTURE2D(pal, uv);\n"
  }

  // Implement the swizzle we need to simulate, if a game uses 8888 framebuffers
  // and any other mode than "6" to access depth textures. This implements the "2"
  // mode swizzle (it fixes up the Y direction but not X. See comments on issue
  // #15898, Tantalus games). The swizzle moves whole PSP pixels; at a higher
  // render scale, a render pixel keeps its position within its PSP pixel. With
  // depthIntoHalves, the output is twice as wide and each PSP pixel's render
  // pixels repeat twice (see compat.ini).
  // JS: without integers, so that WebGL 1 has it too.
  function depalDepthTexcoord(config) {
    var halves = config.depthIntoHalves ? "2.0" : "1.0"
    var s
    if (
      config.bufferFormat !== GE_FORMAT_DEPTH16 ||
      (config.depthUpperBits !== 2 && !config.depthIntoHalves)
    ) {
      return ""
    }
    s =
      "  float renderX = floor(texcoord.x * texSize.x * " +
      halves +
      ");\n  float x = floor(renderX / (scaleFactor * " +
      halves +
      "));\n  float subX = mod(renderX, scaleFactor);\n"
    if (config.depthUpperBits === 2) {
      // The bits 4 to 8 are rotated: x = (x & ~0x1F0) | ((x >> 1) & 0xF0) |
      // ((x << 4) & 0x100)
      s +=
        "  x += mod(floor(x / 32.0), 16.0) * 16.0 +\n" +
        "    mod(floor(x / 16.0), 2.0) * 256.0 -\n" +
        "    mod(floor(x / 16.0), 32.0) * 16.0;\n"
    }
    return (
      s + "  texcoord.x = (x * scaleFactor + subX + 0.5) / texSize.x;\n"
    )
  }

  // JS: PPSSPP multiplies by 65535, but it draws with Z / 65536, so that all the
  // values came out one lower. This gives the right one for a Z / 65535 too, which
  // is what the passes that write the depth leave.
  function depalDepth(value) {
    return "clamp(" + value + " * 65536.0 + 0.01, 0.0, 65535.0)"
  }

  function depalChannel(name, used, multiplier) {
    if (!used) {
      return "  int " + name + " = 0;\n"
    }
    return "  int " + name + " = int(color." + name + " * " + multiplier + ");\n"
  }

  // (value >> shift) & mask | startPos of a whole number, one bit at a time.
  function depalMaskedIndex(value, config) {
    var s =
      "  float depalIndex = floor(" +
      value +
      " / " +
      depalFloat(Math.pow(2, config.shift & 31)) +
      ");\n  float maskedIndex = " +
      depalFloat(config.startPos) +
      ";\n"
    var bit
    for (bit = 0; bit < 8; bit++) {
      if (config.mask & ~config.startPos & (1 << bit)) {
        s +=
          "  maskedIndex += mod(floor(depalIndex / " +
          depalFloat(1 << bit) +
          "), 2.0) * " +
          depalFloat(1 << bit) +
          ";\n"
      }
    }
    return s
  }

  // FP only, to suit WebGL 1.
  function GenerateDepalShaderFloat(config) {
    var shift = config.shift
    var mask = config.mask
    var is5551Clut8 =
      config.bufferFormat === GE_FORMAT_5551 &&
      config.textureFormat === GE_TFMT_CLUT8
    var s =
      "  vec2 texcoord = v_texcoord;\n" +
      depalDepthTexcoord(config) +
      "  vec4 index = TEXTURE2D(tex, texcoord);\n"
    var lookup = "index.r"
    var multiplier = 1 / 256
    var formatOK = false
    var rgba
    var max
    var channelShift
    var channel

    switch (config.bufferFormat) {
      case GE_FORMAT_CLUT8:
        rgba = "rrrrrrrr"
        break
      case GE_FORMAT_8888:
        rgba = "rrrrrrrrggggggggbbbbbbbbaaaaaaaa"
        break
      case GE_FORMAT_4444:
        rgba = "rrrrggggbbbbaaaa"
        break
      case GE_FORMAT_565:
        rgba = "rrrrrggggggbbbbb"
        break
      case GE_FORMAT_5551:
        rgba = "rrrrrgggggbbbbba"
        break
      case GE_FORMAT_DEPTH16:
        // TODO: I think we can handle most scenarios here, but texturing from depth
        // buffers requires an extension on WebGL 1 anyway.
        if (config.textureFormat === GE_TFMT_5650) {
          // Convert depth to 565, without going through a CLUT.
          return (
            s +
            "  float idepth = floor(" +
            depalDepth("index.x") +
            ");\n" +
            "  float r = mod(idepth, 32.0) / 31.0;\n" +
            "  float g = mod(floor(idepth / 32.0), 64.0) / 63.0;\n" +
            "  float b = mod(floor(idepth / 2048.0), 32.0) / 31.0;\n" +
            "  vec4 outColor = vec4(r, g, b, 1.0);\n"
          )
        }
        // The mask goes one bit at a time, since a game can leave out the low bits
        // (The Simpsons Game uses 0xFE).
        s += depalMaskedIndex("floor(" + depalDepth("index.x") + ")", config)
        return (
          s +
          "  vec4 outColor = TEXTURE2D(pal, vec2((maskedIndex + 0.5) / 512.0, 0.0));\n"
        )
    }

    if (is5551Clut8 && mask === 0xff && shift === 0) {
      // SOCOM case. #16210. The index is the pixel's high byte:
      // a << 7 | b << 2 | g >> 3.
      lookup =
        "(floor(index.a) * 128.0 + floor(index.b * 31.99) * 4.0 + " +
        "floor(index.g * 3.999))"
      formatOK = true
    } else if (!is5551Clut8 && (mask & (mask + 1)) === 0 && shift < rgba.length) {
      // If the value has all bits contiguous (bitmask check above), we can mod by
      // it + 1.
      channel = rgba.charAt(shift)
      channelShift = shift - rgba.indexOf(channel)
      max = (1 << (rgba.lastIndexOf(channel) - rgba.indexOf(channel) + 1)) - 1
      if (channelShift === 0 && mask === max) {
        // Easy peasy.
        lookup = "index." + channel
        multiplier = max / 256
        formatOK = true
      } else {
        // We just need to divide the right component by the right value, and then
        // mod against the mask.
        lookup =
          "mod(floor(index." +
          channel +
          " * " +
          depalFloat((max + 0.99) / (1 << channelShift)) +
          "), " +
          depalFloat(mask + 1) +
          ")"
        // Format was OK if there weren't bits from another component.
        formatOK = mask <= max >> channelShift
      }
    }
    // The start position is |'d, which is the same as adding it only if they have no
    // bits in common.
    if (mask & config.startPos) {
      formatOK = false
    }

    if (!formatOK) {
      // JS: PPSSPP has no shader for these in GLES 2. The value is made with what
      // the shift and the mask can reach, which a float holds.
      switch (config.bufferFormat) {
        case GE_FORMAT_CLUT8:
          lookup = "floor(index.r * 255.99)"
          break
        case GE_FORMAT_8888:
          lookup = "0.0"
          for (channel = 3; channel >= 0; channel--) {
            if (channel * 8 < shift + 8 && channel * 8 + 8 > shift) {
              lookup =
                "(floor(index." +
                "rgba".charAt(channel) +
                " * 255.99) + 256.0 * " +
                lookup +
                ")"
            }
          }
          config.shift = shift & 7
          break
        case GE_FORMAT_4444:
          lookup =
            "dot(floor(index * 15.99), vec4(1.0, 16.0, 256.0, 4096.0))"
          break
        case GE_FORMAT_565:
          lookup =
            "dot(floor(index.rgb * vec3(31.99, 63.99, 31.99)), " +
            "vec3(1.0, 32.0, 2048.0))"
          break
        default:
          lookup =
            "dot(floor(index * vec4(31.99, 31.99, 31.99, 1.0)), " +
            "vec4(1.0, 32.0, 1024.0, 32768.0))"
          break
      }
      if (is5551Clut8) {
        lookup = "floor(" + lookup + " / 256.0)"
      }
      s += depalMaskedIndex(lookup, config)
      return (
        s +
        "  vec4 outColor = TEXTURE2D(pal, vec2((maskedIndex + 0.5) / 512.0, 0.0));\n"
      )
    }

    // Offset by half a texel (plus clutBase) to turn NEAREST filtering into FLOOR.
    // We always use 512-sized textures now.
    s +=
      "  float coord = (" +
      lookup +
      " * " +
      depalFloat(multiplier * 0.5) +
      ") + " +
      depalFloat((config.startPos + 0.5) / 512) +
      ";\n"
    return s + "  vec4 outColor = TEXTURE2D(pal, vec2(coord, 0.0));\n"
  }

  // CanUseSmoothDepal has made sure that the index is one of the channels.
  function GenerateDepalSmoothed(config) {
    var source = "r"
    var indexMultiplier = "31.0"
    if (config.shift === 5) {
      source = "g"
      if (config.bufferFormat === GE_FORMAT_565) {
        indexMultiplier = "63.0"
      }
    } else if (config.shift !== 0) {
      source = "b"
    }
    // CanUseSmoothDepal only picks this for a ramp that starts at startPos, so
    // adding it is the same as the '|'.
    return (
      "  float index = TEXTURE2D(tex, v_texcoord)." +
      source +
      " * " +
      indexMultiplier +
      ";\n  float coord = (index + " +
      depalFloat(config.startPos + 0.5) +
      ") / 512.0;\n  vec4 outColor = TEXTURE2D(pal, vec2(coord, 0.0));\n"
    )
  }

  // For glc_CompileQuadProgram. The depth has more bits than a lowp sampler, the
  // precision that they have by default, has to give.
  function GenerateDepalFs(config) {
    var s =
      "uniform " +
      (glcaps.highpFragment ? "highp" : "mediump") +
      " sampler2D tex;\nuniform sampler2D pal;\n" +
      "uniform vec2 texSize;\nuniform float scaleFactor;\n" +
      "VARYING vec2 v_texcoord;\nvoid main() {\n"
    if (config.smoothedDepal) {
      // Handles a limited set of cases, but doesn't need any integer math so we
      // don't need two variants.
      s += GenerateDepalSmoothed(config)
    } else if (
      !glcaps.bitwiseOps ||
      (config.bufferFormat === GE_FORMAT_5551 &&
        config.textureFormat === GE_TFMT_CLUT8)
    ) {
      // Use the float shader for WebGL 1, and for the SOCOM special.
      s += GenerateDepalShaderFloat(config)
    } else {
      s += GenerateDepalShader300(config)
    }
    return s + "  FRAGCOLOR = outColor;\n}\n"
  }

  // Losing things -----------------------------------------------------------------

  function textureCache_DeviceLost() {
    clutTextureCache_Clear()
    textureCache_Clear(false)
    textureCache_nullTexture = null
  }

  function textureCache_DeviceRestore() {
    gstate_Dirty(DIRTY_TEXTURE_IMAGE | DIRTY_TEXTURE_PARAMS)
  }

  function textureCache_Clear(deleteThem) {
    var cache = textureCache_cache
    var second = textureCache_secondCache
    var i
    textureCache_ClearDepalPasses()
    textureShaderCache_Clear()
    if (deleteThem) {
      for (i = 0; i < cache.list.length; i++) {
        textureCache_ReleaseTexture(cache.list[i])
      }
      for (i = 0; i < second.list.length; i++) {
        textureCache_ReleaseTexture(second.list[i])
      }
    }
    cache.Clear()
    second.Clear()
    textureCache_ForgetLastTexture()
    textureCache_ReleaseDynamicClut()
  }

  function textureCache_ReleaseDynamicClut() {
    if (textureCache_dynamicClutFbo !== null) {
      glc_DeleteFBO(textureCache_dynamicClutFbo)
      textureCache_dynamicClutFbo = null
    }
    if (textureCache_dynamicClutTemp !== null) {
      glc_DeleteFBO(textureCache_dynamicClutTemp)
      textureCache_dynamicClutTemp = null
    }
    // The dynamic CLUT lived in framebuffers that are going away. Fall back to the
    // RAM copy until the next LoadClut.
    textureCache_clutRenderAddress = -1
  }

  // One type of texture update can happen without the involvement of the CPU: Block
  // transfers. This is done for example for the text rendering in Gran Turismo,
  // where it only uses a single letter worth of texture memory, and for each letter
  // drawn, it just replaces it and then draws.
  function textureCache_Invalidate(addr, size, type) {
    // They could invalidate inside the texture, let's just give a bit of leeway.
    var LARGEST_TEXTURE_SIZE = 512 * 512 * 4
    var addrEnd
    var currentAddr

    addr &= 0x3fffffff
    addrEnd = addr + size

    if (type === GPU_INVALIDATE_ALL) {
      // This is an active signal from the game that something in the texture cache
      // may have changed.
      gstate_Dirty(DIRTY_TEXTURE_IMAGE)
    } else {
      // Do a quick check to see if the current texture could potentially be in
      // range.
      currentAddr = gstate_getTextureAddress(0)
      // TODO: This can be made tighter.
      if (addrEnd >= currentAddr && addr < currentAddr + LARGEST_TEXTURE_SIZE) {
        gstate_Dirty(DIRTY_TEXTURE_IMAGE)
      }
    }

    // Tell every texture that overlaps to rehash. Only those starting at most
    // LARGEST_TEXTURE_SIZE before addr.
    textureCache_cache.MarkOverlapping(
      Math.max(addr - LARGEST_TEXTURE_SIZE, 0),
      addr,
      addrEnd,
      TexStatus_HASH_RECHECK
    )
  }

  function textureCache_InvalidateAll(type) {
    // We don't really do anything here right now.
  }

  function textureCache_ClearNextFrame() {
    textureCache_clearNextFrame = true
  }

  // Building a texture --------------------------------------------------------------

  // BuildTexturePlan: there is only one.
  var texturePlan = {
    // The number of levels that the game has.
    levelsToLoad: 0,
    // And of those that the texture gets. It is only higher in WebGL 1.
    levelsToCreate: 0,
    w: 0,
    h: 0,
    // Used for 3D textures only. If not a 3D texture, will be 1.
    depth: 1,
    // The mip level of the PSP to use as the base level.
    baseLevelSrc: 0,
    // How many there would be, down to 1x1.
    maxPossibleLevels: 0,
    decodeToClut8: false,
  }

  function textureCache_PrepareBuildTexture(plan, entry) {
    var badMipSizes = false
    var isFakeMipmapChange = false
    var pure3D
    var tw
    var th
    var i
    gpuStats.perFrame.numTexturesDecoded++

    // maxLevel here is the max level to upload. Not the count.
    plan.levelsToLoad = entry.constLevel ? 0 : entry.maxLevel + 1
    for (i = 0; i < plan.levelsToLoad; i++) {
      // If encountering levels pointing to nothing, adjust max level.
      if (!Memory_IsValidTextureAddress(gstate_getTextureAddress(i))) {
        plan.levelsToLoad = i
        break
      }

      tw = gstate_getTextureWidth(i)
      th = gstate_getTextureHeight(i)

      // Note: this has to happen before the size-1 break below, or a level like
      // 1x256 under a 256x256 level 0 is accepted as a valid mip.
      if (i > 0) {
        if (tw !== 1 && tw !== gstate_getTextureWidth(i - 1) >> 1) {
          badMipSizes = true
        } else if (th !== 1 && th !== gstate_getTextureHeight(i - 1) >> 1) {
          badMipSizes = true
        }
      }

      // If size reaches 1, stop, and override maxlevel.
      if (tw === 1 || th === 1) {
        plan.levelsToLoad = i + 1 // next level is assumed to be invalid
        break
      }
    }

    plan.depth = 1
    plan.w = gstate_getTextureWidth(entry.constLevel)
    plan.h = gstate_getTextureHeight(entry.constLevel)

    if (badMipSizes) {
      isFakeMipmapChange = textureCache_IsFakeMipmapChange()

      // Check for pure 3D texture.
      pure3D = true
      for (i = 0; i < plan.levelsToLoad; i++) {
        if (
          gstate_getTextureWidth(i) !== plan.w ||
          gstate_getTextureHeight(i) !== plan.h
        ) {
          pure3D = false
          break
        }
      }

      // Check early for the degenerate case from Tactics Ogre (EN version, japanese
      // is worse!).
      if (
        pure3D &&
        plan.levelsToLoad === 2 &&
        gstate_getTextureAddress(0) === gstate_getTextureAddress(1)
      ) {
        // Simply treat it as a regular 2D texture, no fake mipmaps or anything.
        isFakeMipmapChange = false
        pure3D = false
      } else if (isFakeMipmapChange) {
        // We don't want to create a volume texture, if this is a "fake mipmap
        // change". In practice due to the compat flag, the only time we end up here
        // is in JP Tactics Ogre.
        pure3D = false
      }

      if (pure3D && glcaps.texture3D) {
        plan.depth = plan.levelsToLoad
      }
      plan.levelsToLoad = 1
    }

    // Refuse to load invalid-ly sized textures, which can happen through display
    // list corruption. However, turns out some games uses huge textures for font
    // rendering for no apparent reason. These will only work correctly in the top
    // 512x512 part. So, I've increased the threshold quite a bit.
    if (plan.w > 2048 || plan.h > 2048) {
      // Strangely, the homebrew "Kitten Cannon" hits this a bunch, with a clearly
      // invalid 512x32768 texture.
      ERROR_LOG(
        "TexCache",
        "Bad texture dimensions: %dx%d",
        plan.w,
        plan.h
      )
      return false
    }

    plan.decodeToClut8 = (entry.status & TexStatus_CLUT8_INDEXED) !== 0

    // Always load base level texture here
    plan.baseLevelSrc = entry.constLevel
    if (isFakeMipmapChange) {
      // NOTE: Since the level is not part of the cache key, we assume it never
      // changes.
      plan.baseLevelSrc = Math.max(0, (gstate_getTexLevelOffset16() / 16) | 0)
      // Tactics Ogre: If this is an odd level and it has the same texture address
      // the below even level, let's just say it's the even level. The Japanese
      // version of Tactics Ogre uses multiple of these "double" levels to fit more
      // characters.
      if (
        plan.baseLevelSrc & 1 &&
        gstate_getTextureAddress(plan.baseLevelSrc) ===
          gstate_getTextureAddress(plan.baseLevelSrc & ~1)
      ) {
        plan.baseLevelSrc &= ~1
      }
    }

    // We only support 1 mip level when doing CLUT on GPU for now.
    if (
      isFakeMipmapChange ||
      entry.constLevel ||
      plan.depth !== 1 ||
      plan.decodeToClut8 ||
      entry.status & TexStatus_VIDEO
    ) {
      plan.levelsToLoad = 1
      plan.maxPossibleLevels = 1
    } else {
      plan.maxPossibleLevels = 32 - clz32(Math.max(plan.w, plan.h))
    }

    plan.levelsToCreate = plan.levelsToLoad
    if (!glcaps.webgl2 && plan.levelsToLoad > 1) {
      // The mip chain can't be incomplete in WebGL 1. JS: PPSSPP uses no mips at
      // all then; here BuildTexture makes those that are missing.
      plan.levelsToCreate = plan.maxPossibleLevels
    }

    if (plan.levelsToLoad <= 1) {
      entry.status |= TexStatus_NO_MIPS
    } else {
      entry.status &= ~TexStatus_NO_MIPS
    }

    entry.hostMemorySize = entry.EstimatePSPSizeMemoryUsage() * plan.depth

    // Will be filled in again during decode.
    entry.status &= ~TexStatus_ALPHA_SOLID
    return true
  }

  // Decodes a level to texOut.
  function textureCache_LoadTextureLevel(entry, plan, srcLevel) {
    var texaddr = gstate_getTextureAddress(srcLevel)
    var solid = DecodeTextureLevel(
      entry.format,
      gstate_getClutPaletteFormat(),
      texaddr,
      srcLevel,
      GetTextureBufw(srcLevel, texaddr, entry.format),
      plan.decodeToClut8
    )
    // For non-level zero, only set more restrictive.
    if (!solid) {
      entry.status &= ~TexStatus_ALPHA_SOLID
    } else if (srcLevel === 0) {
      entry.status |= TexStatus_ALPHA_SOLID
    }
  }

  // Makes a level of w x h out of the one before it, which is in texOut: one of
  // each two texels, like the PSP takes them from its last level.
  function textureCache_HalveLevel(dstFmt, w, h, lastW, lastH) {
    var texels = dstFmt < TEXFMT_8888 ? texOut16 : texOut32
    var stepX = lastW > w ? 2 : 1
    var stepY = lastH > h ? 2 * lastW : lastW
    var d = 0
    var x
    var y
    for (y = 0; y < h; y++) {
      for (x = 0; x < w; x++) {
        texels[d] = texels[y * stepY + x * stepX]
        d++
      }
    }
  }

  // The 16-bit formats go up as they are, with their channels in the order of
  // WebGL. JS: measured in Chrome, a texture of 256x256 takes 0.009 ms to submit
  // that way, and 0.036 ms (more with the time of the GPU) as RGBA8888.
  function textureCache_BuildTexture(entry) {
    var plan = texturePlan
    var dstFmt
    var webgl2 = glcaps.webgl2
    var target
    var format
    var type
    var data
    var w
    var h
    var lastW
    var lastH
    var i

    if (!textureCache_PrepareBuildTexture(plan, entry)) {
      // We're screwed?
      return
    }

    dstFmt = plan.decodeToClut8
      ? TEXFMT_CLUT8
      : GetTextureDestFormat(entry.format, gstate_getClutPaletteFormat())
    format = dstFmt === TEXFMT_CLUT8 && !webgl2 ? 0x1909 : texGLFormat[dstFmt]
    type = texGLType[dstFmt]
    target = 0x0de1
    if (plan.depth !== 1) {
      target = 0x806f
      // Set this together with creating the texture - it has to match the target of
      // the object we just created.
      entry.status |= TexStatus_IS_3D
    }

    if (gl) {
      entry.texture = glc_CreateTexture()
      entry.target = target
      glc_BindTexture(0, entry.texture, target)
      if (plan.depth !== 1) {
        gl.texStorage3D(
          target,
          1,
          texGLInternalFormat[dstFmt],
          plan.w,
          plan.h,
          plan.depth
        )
        gl.texParameteri(target, 0x8072, 0x812f)
      } else if (webgl2) {
        gl.texStorage2D(
          target,
          plan.levelsToLoad,
          texGLInternalFormat[dstFmt],
          plan.w,
          plan.h
        )
      }
    }

    for (i = 0; i < (plan.depth === 1 ? plan.levelsToLoad : plan.depth); i++) {
      textureCache_LoadTextureLevel(
        entry,
        plan,
        i === 0 ? plan.baseLevelSrc : i
      )
      if (!gl) {
        continue
      }
      // GetMipSize
      w = plan.depth === 1 ? Math.max(plan.w >> i, 1) : plan.w
      h = plan.depth === 1 ? Math.max(plan.h >> i, 1) : plan.h
      // The size of the level may be another, see PrepareBuildTexture.
      TextureDecoder_ReserveOut(w * h * texGLBytes[dstFmt])
      data = dstFmt < TEXFMT_8888 ? texOut16 : texOut8
      if (plan.depth !== 1) {
        gl.texSubImage3D(target, 0, 0, 0, i, w, h, 1, format, type, data)
      } else if (webgl2) {
        gl.texSubImage2D(target, i, 0, 0, w, h, format, type, data)
      } else {
        gl.texImage2D(target, i, format, w, h, 0, format, type, data)
      }
    }
    for (; gl && plan.depth === 1 && i < plan.levelsToCreate; i++) {
      lastW = w
      lastH = h
      w = Math.max(w >> 1, 1)
      h = Math.max(h >> 1, 1)
      textureCache_HalveLevel(dstFmt, w, h, lastW, lastH)
      gl.texImage2D(target, i, format, w, h, 0, format, type, data)
    }
  }
