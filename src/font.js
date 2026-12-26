  // Core/HLE/sceFont.cpp: sceLibFont, the font library of the games.
  var MAX_FONT_REFS = 4

  // hSize, vSize, family, style, language, country, file name, font name, size
  // of the file, size for FONT_OPEN_INTERNAL_STINGY (from pspautotests), and
  // whether it may be missing. The resolution of all is 0x2000, the rest 0.
  var fontRegistry = [
    // This one is for Chinese translations: it is not normally in a PSP.
    [0x288, 0x288, FONT_FAMILY_SANS_SERIF, FONT_STYLE_DB, FONT_LANGUAGE_CHINESE, 1, "zh_gb.pgf", "FTT-NewRodin Pro DB", 1581700, 145844, true],
    [0x288, 0x288, FONT_FAMILY_SANS_SERIF, FONT_STYLE_DB, FONT_LANGUAGE_JAPANESE, 1, "jpn0.pgf", "FTT-NewRodin Pro DB", 1581700, 145844, false],
    [0x288, 0x288, FONT_FAMILY_SANS_SERIF, FONT_STYLE_REGULAR, FONT_LANGUAGE_LATIN, 1, "ltn0.pgf", "FTT-NewRodin Pro Latin", 69108, 16680, false],
    [0x288, 0x288, FONT_FAMILY_SERIF, FONT_STYLE_REGULAR, FONT_LANGUAGE_LATIN, 1, "ltn1.pgf", "FTT-Matisse Pro Latin", 65124, 16920, false],
    [0x288, 0x288, FONT_FAMILY_SANS_SERIF, FONT_STYLE_ITALIC, FONT_LANGUAGE_LATIN, 1, "ltn2.pgf", "FTT-NewRodin Pro Latin", 72948, 16872, false],
    [0x288, 0x288, FONT_FAMILY_SERIF, FONT_STYLE_ITALIC, FONT_LANGUAGE_LATIN, 1, "ltn3.pgf", "FTT-Matisse Pro Latin", 67700, 17112, false],
    [0x288, 0x288, FONT_FAMILY_SANS_SERIF, FONT_STYLE_BOLD, FONT_LANGUAGE_LATIN, 1, "ltn4.pgf", "FTT-NewRodin Pro Latin", 72828, 16648, false],
    [0x288, 0x288, FONT_FAMILY_SERIF, FONT_STYLE_BOLD, FONT_LANGUAGE_LATIN, 1, "ltn5.pgf", "FTT-Matisse Pro Latin", 68220, 16928, false],
    [0x288, 0x288, FONT_FAMILY_SANS_SERIF, FONT_STYLE_BOLD_ITALIC, FONT_LANGUAGE_LATIN, 1, "ltn6.pgf", "FTT-NewRodin Pro Latin", 77032, 16792, false],
    [0x288, 0x288, FONT_FAMILY_SERIF, FONT_STYLE_BOLD_ITALIC, FONT_LANGUAGE_LATIN, 1, "ltn7.pgf", "FTT-Matisse Pro Latin", 71144, 17160, false],
    [0x1c0, 0x1c0, FONT_FAMILY_SANS_SERIF, FONT_STYLE_REGULAR, FONT_LANGUAGE_LATIN, 1, "ltn8.pgf", "FTT-NewRodin Pro Latin", 41000, 16192, false],
    [0x1c0, 0x1c0, FONT_FAMILY_SERIF, FONT_STYLE_REGULAR, FONT_LANGUAGE_LATIN, 1, "ltn9.pgf", "FTT-Matisse Pro Latin", 40164, 16476, false],
    [0x1c0, 0x1c0, FONT_FAMILY_SANS_SERIF, FONT_STYLE_ITALIC, FONT_LANGUAGE_LATIN, 1, "ltn10.pgf", "FTT-NewRodin Pro Latin", 42692, 16300, false],
    [0x1c0, 0x1c0, FONT_FAMILY_SERIF, FONT_STYLE_ITALIC, FONT_LANGUAGE_LATIN, 1, "ltn11.pgf", "FTT-Matisse Pro Latin", 41488, 16656, false],
    [0x1c0, 0x1c0, FONT_FAMILY_SANS_SERIF, FONT_STYLE_BOLD, FONT_LANGUAGE_LATIN, 1, "ltn12.pgf", "FTT-NewRodin Pro Latin", 43136, 16176, false],
    [0x1c0, 0x1c0, FONT_FAMILY_SERIF, FONT_STYLE_BOLD, FONT_LANGUAGE_LATIN, 1, "ltn13.pgf", "FTT-Matisse Pro Latin", 41772, 16436, false],
    [0x1c0, 0x1c0, FONT_FAMILY_SANS_SERIF, FONT_STYLE_BOLD_ITALIC, FONT_LANGUAGE_LATIN, 1, "ltn14.pgf", "FTT-NewRodin Pro Latin", 45184, 16272, false],
    [0x1c0, 0x1c0, FONT_FAMILY_SERIF, FONT_STYLE_BOLD_ITALIC, FONT_LANGUAGE_LATIN, 1, "ltn15.pgf", "FTT-Matisse Pro Latin", 43044, 16704, false],
    [0x288, 0x288, FONT_FAMILY_SANS_SERIF, FONT_STYLE_REGULAR, FONT_LANGUAGE_KOREAN, 3, "kr0.pgf", "AsiaNHH(512Johab)", 394192, 51856, false],
  ]

  var font_pointDPI = 72

  var internalFonts = []
  var fontMap = {} // handle: LoadedFont
  var fontLibMap = {} // handle: index in fontLibList
  var fontLibList = []

  var FONT_OPEN_INTERNAL_STINGY = 0
  var FONT_OPEN_INTERNAL_FULL = 1
  var FONT_OPEN_USERFILE_HANDLERS = 2
  var FONT_OPEN_USERFILE_FULL = 3
  var FONT_OPEN_USERBUFFER = 4

  var SIZEOF_FontNewLibParams = 44
  var SIZEOF_GlyphImage = 24

  // The PGFFontStyle of the game, as an object.
  function font_newStyle() {
    return {
      fontH: 0,
      fontV: 0,
      fontHRes: 0,
      fontVRes: 0,
      fontWeight: 0,
      fontFamily: 0,
      fontStyle: 0,
      fontStyleSub: 0,
      fontLanguage: 0,
      fontRegion: 0,
      fontCountry: 0,
      fontName: "",
      fontFileName: "",
      fontAttributes: 0,
      fontExpire: 0,
    }
  }

  function font_readStyle(addr) {
    var o = Memory_Offset(addr)
    return {
      fontH: Memory_Read_Float(addr),
      fontV: Memory_Read_Float(addr + 4),
      fontHRes: Memory_Read_Float(addr + 8),
      fontVRes: Memory_Read_Float(addr + 12),
      fontWeight: Memory_Read_Float(addr + 16),
      fontFamily: Memory_Read_U16(addr + 20),
      fontStyle: Memory_Read_U16(addr + 22),
      fontStyleSub: Memory_Read_U16(addr + 24),
      fontLanguage: Memory_Read_U16(addr + 26),
      fontRegion: Memory_Read_U16(addr + 28),
      fontCountry: Memory_Read_U16(addr + 30),
      fontName: pgf_string(HEAPU8, o + 32, 64),
      fontFileName: pgf_string(HEAPU8, o + 96, 64),
      fontAttributes: Memory_Read_U32(addr + 160),
      fontExpire: Memory_Read_U32(addr + 164),
    }
  }

  function font_writeName(addr, s) {
    var i
    for (i = 0; i < 64; i++) {
      Memory_Write_U8(i < s.length ? s.charCodeAt(i) : 0, addr + i)
    }
  }

  function font_writeStyle(addr, s) {
    Memory_Write_Float(s.fontH, addr)
    Memory_Write_Float(s.fontV, addr + 4)
    Memory_Write_Float(s.fontHRes, addr + 8)
    Memory_Write_Float(s.fontVRes, addr + 12)
    Memory_Write_Float(s.fontWeight, addr + 16)
    Memory_Write_U16(s.fontFamily, addr + 20)
    Memory_Write_U16(s.fontStyle, addr + 22)
    Memory_Write_U16(s.fontStyleSub, addr + 24)
    Memory_Write_U16(s.fontLanguage, addr + 26)
    Memory_Write_U16(s.fontRegion, addr + 28)
    Memory_Write_U16(s.fontCountry, addr + 30)
    font_writeName(addr + 32, s.fontName)
    font_writeName(addr + 96, s.fontFileName)
    Memory_Write_U32(s.fontAttributes, addr + 160)
    Memory_Write_U32(s.fontExpire, addr + 164)
  }

  // data is a Uint8Array; entry, one of fontRegistry, for the internal fonts.
  function Font(data, entry) {
    var s = font_newStyle()
    var h
    this.pgf_ = new PGF()
    this.valid_ = this.pgf_.ReadPtr(data, !!entry)
    if (entry) {
      s.fontH = entry[0] / 64
      s.fontV = entry[1] / 64
      s.fontHRes = 0x2000 / 64
      s.fontVRes = 0x2000 / 64
      s.fontFamily = entry[2]
      s.fontStyle = entry[3]
      s.fontLanguage = entry[4]
      s.fontCountry = entry[5]
      s.fontFileName = entry[6]
      s.fontName = entry[7]
      this.dataSize_ = entry[8]
      this.stingySize_ = entry[9]
    } else {
      h = this.pgf_.header
      s.fontH = h.hSize / 64
      s.fontV = h.vSize / 64
      s.fontHRes = h.hResolution / 64
      s.fontVRes = h.vResolution / 64
      this.dataSize_ = data.length
      this.stingySize_ = 0
    }
    this.style_ = s
  }

  function LoadedFont(font, mode, fontLibID, handle) {
    this.fontLibID_ = fontLibID
    this.font_ = font
    this.handle_ = handle
    this.mode_ = mode
    this.open_ = true
  }

  LoadedFont.prototype.GetPGF = function () {
    return this.font_.pgf_
  }

  LoadedFont.prototype.GetFontLib = function () {
    return fontLibList[this.fontLibID_]
  }

  // Closed fonts are kept: some queries are allowed on them.
  LoadedFont.prototype.Close = function () {
    this.open_ = false
  }

  LoadedFont.prototype.GetCharInfo = function (charCode, glyphType) {
    return this.GetPGF().GetCharInfo(
      charCode,
      this.GetFontLib().altCharCode_,
      glyphType
    )
  }

  LoadedFont.prototype.DrawCharacter = function (
    glyphImagePtr,
    clipX,
    clipY,
    clipWidth,
    clipHeight,
    charCode,
    glyphType
  ) {
    this.GetPGF().DrawCharacter(
      PGF_ReadGlyphImage(glyphImagePtr),
      clipX,
      clipY,
      clipWidth,
      clipHeight,
      charCode,
      this.GetFontLib().altCharCode_,
      glyphType
    )
  }

  // What runs after the callbacks of the game (hleEnqueueCall): they leave
  // their result in v0.
  function PostAllocCallback(fontLibID, errorCodePtr) {
    this.fontLibID_ = fontLibID
    this.errorCodePtr_ = errorCodePtr
  }

  PostAllocCallback.prototype.run = function (call) {
    var v0 = R[MIPS_REG_V0] >>> 0
    var fontLib
    if (v0 === 0) {
      if (this.errorCodePtr_) {
        Memory_Write_U32(SCE_FONT_ERROR_OUT_OF_MEMORY, this.errorCodePtr_)
      }
      call.savedV0 = 0
    } else {
      fontLib = fontLibList[this.fontLibID_]
      fontLib.AllocDone(v0)
      fontLibMap[fontLib.handle_] = this.fontLibID_
      call.savedV0 = fontLib.handle_
    }
  }

  function PostOpenAllocCallback(fontLibID, fontIndex) {
    this.fontLibID_ = fontLibID
    this.fontIndex_ = fontIndex
  }

  PostOpenAllocCallback.prototype.run = function () {
    var fontLib = fontLibList[this.fontLibID_]
    if (this.fontIndex_ < fontLib.openAllocatedAddresses_.length) {
      fontLib.openAllocatedAddresses_[this.fontIndex_] = R[MIPS_REG_V0] >>> 0
    }
  }

  function PostCharInfoAllocCallback(fontLibID) {
    this.fontLibID_ = fontLibID
  }

  PostCharInfoAllocCallback.prototype.run = function (call) {
    var v0 = R[MIPS_REG_V0] >>> 0
    if (v0 === 0) {
      call.savedV0 = SCE_FONT_ERROR_OUT_OF_MEMORY
    } else {
      fontLibList[this.fontLibID_].charInfoBitmapAddress_ = v0
    }
  }

  function PostCharInfoFreeCallback(fontLibID, charInfo) {
    this.fontLibID_ = fontLibID
    this.charInfo_ = charInfo
  }

  PostCharInfoFreeCallback.prototype.run = function () {
    var fontLib = fontLibList[this.fontLibID_]
    fontLib.charInfoBitmapAddress_ = 0
    fontLib.callAlloc(
      font_bitmapSize(this.charInfo_),
      new PostCharInfoAllocCallback(this.fontLibID_)
    )
  }

  function font_bitmapSize(charInfoPtr) {
    return imul(Memory_Read_U32(charInfoPtr), Memory_Read_U32(charInfoPtr + 4))
  }

  // A "fontLib" is a container of loaded fonts, internal or of the game.
  function FontLib(paramPtr, errorCodePtr) {
    var numFonts
    var i
    this.id_ = fontLibList.length
    this.params_ = []
    for (i = 0; i < SIZEOF_FontNewLibParams / 4; i++) {
      this.params_.push(Memory_Read_U32(paramPtr + i * 4))
    }
    if (this.params_[1] >>> 0 > 9) {
      this.params_[1] = 9
    }
    this.fonts_ = []
    this.fontRefCount_ = []
    this.openAllocatedAddresses_ = []
    this.fontHRes_ = 128
    this.fontVRes_ = 128
    this.handle_ = -1
    this.altCharCode_ = 0x5f
    this.charInfoBitmapAddress_ = 0
    this.nfl_ = 0
    // Technically, this should be four separate allocations.
    numFonts = this.params_[1]
    this.callAlloc(
      0x4c + numFonts * 0x4c + numFonts * 0x230 + internalFonts.length * 0xa8,
      new PostAllocCallback(this.id_, errorCodePtr)
    )
  }

  FontLib.prototype.callAlloc = function (size, action) {
    hleEnqueueCall(this.params_[3], [this.params_[0], size], action)
  }

  FontLib.prototype.callFree = function (addr, action) {
    hleEnqueueCall(this.params_[4], [this.params_[0], addr], action)
  }

  FontLib.prototype.Done = function () {
    var i
    for (i = 0; i < this.fonts_.length; i++) {
      if (this.fontRefCount_[i] > 0) {
        this.CloseFont(fontMap[this.fonts_[i]], true)
        delete fontMap[this.fonts_[i]]
      }
    }
    if (this.handle_ && coreState !== CORE_POWERDOWN) {
      this.callFree(this.handle_)
    }
    this.handle_ = 0
    this.fonts_ = []
    this.fontRefCount_ = []
    this.openAllocatedAddresses_ = []
  }

  FontLib.prototype.AllocDone = function (allocatedAddr) {
    var numFonts = this.params_[1]
    var i
    this.handle_ = allocatedAddr
    this.fonts_ = []
    this.fontRefCount_ = []
    this.openAllocatedAddresses_ = []
    for (i = 0; i < numFonts; i++) {
      this.fonts_.push(allocatedAddr + 0x4c + i * 0x4c)
      this.fontRefCount_.push(0)
      this.openAllocatedAddresses_.push(0)
    }
    // The native struct, NativeFontLib.
    this.nfl_ = allocatedAddr
    for (i = 0; i < this.params_.length; i++) {
      Memory_Write_U32(this.params_[i], allocatedAddr + i * 4)
    }
    Memory_Write_U32(allocatedAddr + 0x4c, allocatedAddr + 0x2c)
    Memory_Write_U32(
      allocatedAddr + 0x4c + numFonts * 0x4c,
      allocatedAddr + 0x30
    )
    Memory_Write_U16(0, allocatedAddr + 0x34)
    Memory_Write_U16(0, allocatedAddr + 0x36)
    Memory_Write_Float(this.fontHRes_, allocatedAddr + 0x38)
    Memory_Write_Float(this.fontVRes_, allocatedAddr + 0x3c)
    Memory_Write_U32(internalFonts.length, allocatedAddr + 0x40)
    Memory_Write_U32(
      allocatedAddr + 0x4c + numFonts * 0x4c + numFonts * 0x230,
      allocatedAddr + 0x44
    )
    Memory_Write_U16(this.altCharCode_, allocatedAddr + 0x48)
  }

  FontLib.prototype.SetResolution = function (hres, vres) {
    this.fontHRes_ = hres
    this.fontVRes_ = vres
    if (Memory_IsValidAddress(this.nfl_)) {
      Memory_Write_Float(hres, this.nfl_ + 0x38)
      Memory_Write_Float(vres, this.nfl_ + 0x3c)
    }
  }

  FontLib.prototype.SetAltCharCode = function (charCode) {
    this.altCharCode_ = charCode
    if (Memory_IsValidAddress(this.nfl_)) {
      Memory_Write_U16(charCode, this.nfl_ + 0x48)
    }
  }

  FontLib.prototype.GetFontRefCount = function (font) {
    var index = this.FindExistingIndex(font)
    return index >= 0 ? this.fontRefCount_[index] : 0
  }

  // Returns null, with the error in errorCodePtr, when it can not.
  FontLib.prototype.OpenFont = function (font, mode, errorCodePtr) {
    // First, is the font already open? They are counted (font/open test).
    var index = this.FindExistingIndex(font)
    var loadedFont
    var allocSize
    if (index < 0) {
      index = this.FindFreeIndex()
    }
    if (index < 0 || this.fontRefCount_[index] >= MAX_FONT_REFS) {
      Memory_Write_U32(SCE_FONT_ERROR_TOO_MANY_OPEN_FONTS, errorCodePtr)
      ERROR_LOG("sceFont", "OpenFont: Too many fonts opened in FontLib")
      return null
    }
    if (!font.valid_) {
      Memory_Write_U32(SCE_FONT_ERROR_INVALID_FONT_DATA, errorCodePtr)
      ERROR_LOG("sceFont", "OpenFont: Invalid font data")
      return null
    }
    if (this.fontRefCount_[index] === 0) {
      loadedFont = new LoadedFont(font, mode, this.id_, this.fonts_[index])
      fontMap[loadedFont.handle_] = loadedFont
    } else {
      loadedFont = fontMap[this.fonts_[index]]
    }
    this.fontRefCount_[index]++

    // Only the first time needs an allocation.
    if (this.fontRefCount_[index] > 1) {
      return loadedFont
    }
    allocSize = 12
    if (mode === FONT_OPEN_INTERNAL_STINGY) {
      allocSize = loadedFont.font_.stingySize_
    } else if (mode === FONT_OPEN_INTERNAL_FULL) {
      allocSize += loadedFont.font_.dataSize_
    }
    this.callAlloc(allocSize, new PostOpenAllocCallback(this.id_, index))
    return loadedFont
  }

  FontLib.prototype.CloseFont = function (font, releaseAll) {
    var allowClose = true
    var i
    for (i = 0; i < this.fonts_.length; i++) {
      if (this.fonts_[i] === font.handle_ && this.fontRefCount_[i] > 0) {
        this.fontRefCount_[i] = releaseAll ? 0 : this.fontRefCount_[i] - 1
        allowClose = this.fontRefCount_[i] === 0
        if (
          allowClose &&
          this.openAllocatedAddresses_[i] !== 0 &&
          coreState !== CORE_POWERDOWN
        ) {
          this.callFree(this.openAllocatedAddresses_[i])
          this.openAllocatedAddresses_[i] = 0
        }
        break
      }
    }
    this.flushFont()
    if (allowClose) {
      font.Close()
    }
  }

  FontLib.prototype.flushFont = function () {
    if (this.charInfoBitmapAddress_ !== 0 && coreState !== CORE_POWERDOWN) {
      this.callFree(this.charInfoBitmapAddress_)
      this.charInfoBitmapAddress_ = 0
    }
  }

  FontLib.prototype.FindExistingIndex = function (font) {
    var handle
    var i
    for (handle in fontMap) {
      if (
        fontMap.hasOwnProperty(handle) &&
        fontMap[handle].font_ === font &&
        fontMap[handle].fontLibID_ === this.id_
      ) {
        for (i = 0; i < this.fonts_.length; i++) {
          if (this.fonts_[i] === fontMap[handle].handle_) {
            return i
          }
        }
      }
    }
    return -1
  }

  FontLib.prototype.FindFreeIndex = function () {
    var i
    for (i = 0; i < this.fonts_.length; i++) {
      if (this.fontRefCount_[i] === 0) {
        return i
      }
    }
    return -1
  }

  function GetFontLib(handle) {
    return fontLibMap.hasOwnProperty(handle)
      ? fontLibList[fontLibMap[handle]]
      : null
  }

  function GetLoadedFont(handle, allowClosed) {
    var font = fontMap.hasOwnProperty(handle) ? fontMap[handle] : null
    if (!font) {
      ERROR_LOG("sceFont", "No font with handle %08x", handle)
      return null
    }
    return font.open_ || allowClosed ? font : null
  }

  // The fonts come from the folder of the game, then from the memory stick
  // (PSP/flash0/font), or flash0:/font, and then from flash0fonts.js.
  // JS: PPSSPP also takes the real fonts out of the firmware updater of the
  // disc (PSARUnpack.cpp): not here. A page that has them passes them in
  // g_Config.fonts.
  function __LoadInternalFonts() {
    var fontOverridePath = "ms0:/PSP/flash0/font/"
    var gameFontPath = "disc0:/PSP_GAME/USRDIR/"
    var nandFontPath = "flash0:/font/"
    var overrides
    var assets
    var i
    var entry
    var data
    if (internalFonts.length) {
      return
    }
    overrides = pspFileSystem_GetFileInfo(fontOverridePath).exists
    if (
      pspFileSystem_GetFileInfo(gameFontPath + "zh_gb.pgf").exists &&
      pspFileSystem_GetFileInfo(gameFontPath + "oldfont.prx").exists
    ) {
      for (i = 0; i < fontRegistry.length; i++) {
        data = pspFileSystem_ReadEntireFile(gameFontPath + fontRegistry[i][6])
        if (data) {
          internalFonts.push(new Font(data, fontRegistry[i]))
          return
        }
      }
    }
    assets = flash0_GetFonts()
    for (i = 0; i < fontRegistry.length; i++) {
      entry = fontRegistry[i]
      data = pspFileSystem_ReadEntireFile(gameFontPath + entry[6], true)
      if (!data) {
        data = pspFileSystem_ReadEntireFile(
          (overrides ? fontOverridePath : nandFontPath) + entry[6],
          true
        )
      }
      if (!data && assets.hasOwnProperty(entry[6])) {
        data = assets[entry[6]]
      }
      if (data) {
        internalFonts.push(new Font(data, entry))
      } else if (!entry[10]) {
        WARN_LOG("sceFont", "Font file not found: %s", entry[6])
      }
    }
  }

  function __FontInit() {
    __FontShutdown()
  }

  function __FontShutdown() {
    internalFonts = []
    fontMap = {}
    fontLibMap = {}
    fontLibList = []
  }

  function sceFontNewLib(paramPtr, errorCodePtr) {
    var newLib
    // Loads the internal fonts, the first time that the library is used.
    __LoadInternalFonts()
    if (
      !Memory_IsValidRange(paramPtr, SIZEOF_FontNewLibParams) ||
      !Memory_IsValidRange(errorCodePtr, 4)
    ) {
      // The PSP would crash.
      return SCE_KERNEL_ERROR_ILLEGAL_ADDR
    }
    if (
      !Memory_IsValidAddress(Memory_Read_U32(paramPtr + 12)) ||
      !Memory_IsValidAddress(Memory_Read_U32(paramPtr + 16))
    ) {
      Memory_Write_U32(SCE_FONT_ERROR_INVALID_PARAMETER, errorCodePtr)
      return 0
    }
    Memory_Write_U32(0, errorCodePtr)
    newLib = new FontLib(paramPtr, errorCodePtr)
    fontLibList.push(newLib)
    // The game never sees this value: PostAllocCallback puts the handle.
    return hleDelayResult(newLib.handle_, "new fontlib", 30000)
  }

  function sceFontDoneLib(fontLibHandle) {
    var fl = GetFontLib(fontLibHandle)
    if (fl) {
      fl.Done()
    }
    return 0
  }

  // Opens an internal font.
  function sceFontOpen(libHandle, index, mode, errorCodePtr) {
    var fontLib
    var font
    if (!Memory_IsValidRange(errorCodePtr, 4)) {
      return -1
    }
    fontLib = GetFontLib(libHandle)
    if (!fontLib) {
      Memory_Write_U32(SCE_FONT_ERROR_INVALID_LIBID, errorCodePtr)
      return 0
    }
    if (index >= internalFonts.length) {
      Memory_Write_U32(SCE_FONT_ERROR_INVALID_PARAMETER, errorCodePtr)
      return 0
    }
    font = fontLib.OpenFont(
      internalFonts[index],
      mode !== 1 ? FONT_OPEN_INTERNAL_STINGY : FONT_OPEN_INTERNAL_FULL,
      errorCodePtr
    )
    if (!font) {
      return 0
    }
    Memory_Write_U32(0, errorCodePtr)
    // It only takes time the first time.
    if (fontLib.GetFontRefCount(internalFonts[index]) === 1) {
      return hleDelayResult(font.handle_, "font open", 10000)
    }
    return font.handle_
  }

  // Opens a font that the game has in memory.
  function sceFontOpenUserMemory(
    libHandle,
    memoryFontPtr,
    memoryFontLength,
    errorCodePtr
  ) {
    var fontLib
    var font
    if (!Memory_IsValidRange(errorCodePtr, 4)) {
      return -1
    }
    if (!Memory_IsValidAddress(memoryFontPtr)) {
      Memory_Write_U32(SCE_FONT_ERROR_INVALID_PARAMETER, errorCodePtr)
      return 0
    }
    fontLib = GetFontLib(libHandle)
    if (!fontLib) {
      Memory_Write_U32(SCE_FONT_ERROR_INVALID_LIBID, errorCodePtr)
      return 0
    }
    if (memoryFontLength === 0) {
      Memory_Write_U32(SCE_FONT_ERROR_INVALID_PARAMETER, errorCodePtr)
      return 0
    }
    // Games may overstate the size.
    memoryFontLength = Memory_ValidSize(
      memoryFontPtr,
      Math.min(memoryFontLength, 0x03ffffff)
    )
    font = fontLib.OpenFont(
      new Font(Memory_GetBytes(memoryFontPtr, memoryFontLength), null),
      FONT_OPEN_USERBUFFER,
      errorCodePtr
    )
    if (font) {
      Memory_Write_U32(0, errorCodePtr)
      return font.handle_
    }
    return 0
  }

  // Opens a font in a file.
  function sceFontOpenUserFile(libHandle, fileName, mode, errorCodePtr) {
    var fontLib
    var data
    var font
    if (!Memory_IsValidRange(errorCodePtr, 4)) {
      return SCE_FONT_ERROR_INVALID_PARAMETER
    }
    if (fileName === null) {
      Memory_Write_U32(SCE_FONT_ERROR_INVALID_PARAMETER, errorCodePtr)
      return 0
    }
    fontLib = GetFontLib(libHandle)
    if (!fontLib) {
      Memory_Write_U32(SCE_FONT_ERROR_INVALID_LIBID, errorCodePtr)
      return 0
    }
    // TODO in PPSSPP too: with mode 0 it should read with the handlers.
    data = pspFileSystem_ReadEntireFile(fileName)
    if (!data) {
      Memory_Write_U32(SCE_FONT_ERROR_HANDLER_OPEN_FAILED, errorCodePtr)
      return 0
    }
    font = fontLib.OpenFont(
      new Font(data, null),
      mode === 0 ? FONT_OPEN_USERFILE_HANDLERS : FONT_OPEN_USERFILE_FULL,
      errorCodePtr
    )
    if (font) {
      Memory_Write_U32(0, errorCodePtr)
      return font.handle_
    }
    return 0
  }

  function sceFontClose(fontHandle) {
    var font = GetLoadedFont(fontHandle, false)
    if (font) {
      font.GetFontLib().CloseFont(font, false)
    }
    return 0
  }

  // Whether a and b are within 0.1% of each other (never with a NaN).
  function FontValuesClose(a, b) {
    var ratio = a < b ? fround(a / b) : fround(b / a)
    return ratio > 0.9990000128746033
  }

  // What sceFontFindOptimumFont and sceFontFindFont look for (font/select). A
  // float only counts above zero, and HRes/VRes only together with a size.
  function MakeFontQuery(style, fontLib) {
    var q = {
      style: style,
      hasH: style.fontH > 0,
      hasV: style.fontV > 0,
      hasWeight: style.fontWeight > 0,
      // Size times resolution, compared with that of each font.
      targetH: 0,
      targetV: 0,
      empty: false,
      languageAndMore: false,
    }
    var sizes
    var others
    if (q.hasH) {
      q.targetH = fround(
        style.fontH * (style.fontHRes > 0 ? style.fontHRes : fontLib.fontHRes_)
      )
    }
    if (q.hasV) {
      // fontV itself does not enter into it: it is fontH again.
      q.targetV = fround(
        style.fontH * (style.fontVRes > 0 ? style.fontHRes : fontLib.fontVRes_)
      )
    }
    sizes = q.hasH || q.hasV
    others =
      q.hasWeight ||
      style.fontFamily !== 0 ||
      style.fontStyle !== 0 ||
      style.fontStyleSub !== 0 ||
      style.fontRegion !== 0 ||
      style.fontCountry !== 0 ||
      style.fontName !== "" ||
      style.fontFileName !== ""
    q.empty = !sizes && !others && style.fontLanguage === 0
    q.languageAndMore = style.fontLanguage !== 0 && (sizes || others)
    return q
  }

  // Every field but the sizes. Each one given must match exactly, except the
  // weight.
  function FontMatchesFields(q, font) {
    var s = q.style
    return !(
      (q.hasWeight && !FontValuesClose(s.fontWeight, font.fontWeight)) ||
      (s.fontFamily !== 0 && s.fontFamily !== font.fontFamily) ||
      (s.fontStyle !== 0 && s.fontStyle !== font.fontStyle) ||
      (s.fontStyleSub !== 0 && s.fontStyleSub !== font.fontStyleSub) ||
      (s.fontLanguage !== 0 && s.fontLanguage !== font.fontLanguage) ||
      (s.fontRegion !== 0 && s.fontRegion !== font.fontRegion) ||
      (s.fontCountry !== 0 && s.fontCountry !== font.fontCountry) ||
      (s.fontName !== "" && s.fontName !== font.fontName) ||
      (s.fontFileName !== "" && s.fontFileName !== font.fontFileName)
    )
  }

  // The first font within 0.1% of a requested size, or else the one nearest to
  // either size. With no size, the last that matches the other fields.
  function FindOptimumFontIndex(q) {
    var bestDist = 4294967296
    var best = -1
    var i
    var font
    var size
    var dist
    for (i = 0; i < internalFonts.length; i++) {
      font = internalFonts[i].style_
      if (!FontMatchesFields(q, font)) {
        continue
      }
      if (q.hasH) {
        size = fround(font.fontHRes * font.fontH)
        if (FontValuesClose(q.targetH, size)) {
          return i
        }
        dist = Math.abs(fround(q.targetH - size))
        if (dist < bestDist) {
          bestDist = dist
          best = i
        }
      }
      if (q.hasV) {
        size = fround(font.fontVRes * font.fontV)
        if (FontValuesClose(q.targetV, size)) {
          return i
        }
        dist = Math.abs(fround(q.targetV - size))
        if (dist < bestDist) {
          bestDist = dist
          best = i
        }
      }
      if (!q.hasH && !q.hasV) {
        best = i
      }
    }
    return best
  }

  function sceFontFindOptimumFont(libHandle, fontStylePtr, errorCodePtr) {
    var fontLib
    var style
    var languageOnly
    var q
    var index
    if (!Memory_IsValidRange(errorCodePtr, 4)) {
      return SCE_KERNEL_ERROR_INVALID_ARGUMENT
    }
    fontLib = GetFontLib(libHandle)
    if (!fontLib || !Memory_IsValidRange(fontStylePtr, PGF_FONTSTYLE_SIZE)) {
      // The same error in both cases: a typo in the library.
      Memory_Write_U32(SCE_FONT_ERROR_INVALID_LIBID, errorCodePtr)
      return 0
    }
    Memory_Write_U32(0, errorCodePtr)
    style = font_readStyle(fontStylePtr)
    q = MakeFontQuery(style, fontLib)
    if (q.empty) {
      return 0
    }
    index = FindOptimumFontIndex(q)
    if (index < 0 && q.languageAndMore) {
      // Nothing matches everything: settles for the language.
      languageOnly = font_newStyle()
      languageOnly.fontLanguage = style.fontLanguage
      index = FindOptimumFontIndex(MakeFontQuery(languageOnly, fontLib))
    }
    return index < 0 ? 0 : index
  }

  // Returns the index of the font, not a handle.
  function sceFontFindFont(libHandle, fontStylePtr, errorCodePtr) {
    var fontLib
    var q
    var i
    var font
    if (!Memory_IsValidRange(errorCodePtr, 4)) {
      return SCE_KERNEL_ERROR_INVALID_ARGUMENT
    }
    fontLib = GetFontLib(libHandle)
    if (!fontLib) {
      Memory_Write_U32(SCE_FONT_ERROR_INVALID_LIBID, errorCodePtr)
      return 0
    }
    if (!Memory_IsValidRange(fontStylePtr, PGF_FONTSTYLE_SIZE)) {
      Memory_Write_U32(SCE_FONT_ERROR_INVALID_PARAMETER, errorCodePtr)
      return 0
    }
    Memory_Write_U32(0, errorCodePtr)
    q = MakeFontQuery(font_readStyle(fontStylePtr), fontLib)
    if (q.empty) {
      return 0
    }
    for (i = 0; i < internalFonts.length; i++) {
      font = internalFonts[i].style_
      if (
        FontMatchesFields(q, font) &&
        (!q.hasH ||
          FontValuesClose(q.targetH, fround(font.fontHRes * font.fontH))) &&
        (!q.hasV ||
          FontValuesClose(q.targetV, fround(font.fontVRes * font.fontV)))
      ) {
        return i
      }
    }
    return -1
  }

  function sceFontGetFontInfo(fontHandle, fontInfoPtr) {
    var font
    if (!Memory_IsValidRange(fontInfoPtr, PGF_FONTINFO_SIZE)) {
      return SCE_FONT_ERROR_INVALID_PARAMETER
    }
    font = GetLoadedFont(fontHandle, true)
    if (!font) {
      return SCE_FONT_ERROR_INVALID_PARAMETER
    }
    font.GetPGF().GetFontInfo(fontInfoPtr)
    font_writeStyle(fontInfoPtr + 92, font.font_.style_)
    return 0
  }

  // It says FontInfo but it means Style, as sceFontGetFontList.
  function sceFontGetFontInfoByIndexNumber(libHandle, fontInfoPtr, index) {
    var fl = GetFontLib(libHandle)
    if (!fl) {
      return SCE_FONT_ERROR_INVALID_LIBID
    }
    if (
      fl.handle_ === 0 ||
      index >= internalFonts.length ||
      !Memory_IsValidRange(fontInfoPtr, PGF_FONTSTYLE_SIZE)
    ) {
      return SCE_FONT_ERROR_INVALID_PARAMETER
    }
    font_writeStyle(fontInfoPtr, internalFonts[index].style_)
    return 0
  }

  function sceFontGetCharInfo(fontHandle, charCode, charInfoPtr) {
    var font
    var fontLib
    var glyph
    if (!Memory_IsValidRange(charInfoPtr, PGF_CHARINFO_SIZE)) {
      return SCE_FONT_ERROR_INVALID_PARAMETER
    }
    font = GetLoadedFont(fontHandle, true)
    if (!font) {
      return SCE_FONT_ERROR_INVALID_PARAMETER
    }
    glyph = font.GetCharInfo(charCode & 0xffff, FONT_PGF_CHARGLYPH)
    PGF_WriteCharInfo(charInfoPtr, glyph)

    // The library allocates the bitmap, with the functions of the game.
    if (glyph && (glyph.advanceH !== 0 || glyph.advanceV !== 0)) {
      fontLib = font.GetFontLib()
      if (fontLib.charInfoBitmapAddress_ !== 0) {
        fontLib.callFree(
          fontLib.charInfoBitmapAddress_,
          new PostCharInfoFreeCallback(font.fontLibID_, charInfoPtr)
        )
      } else {
        fontLib.callAlloc(
          font_bitmapSize(charInfoPtr),
          new PostCharInfoAllocCallback(font.fontLibID_)
        )
      }
    }
    return 0
  }

  function sceFontGetShadowInfo(fontHandle, charCode, charInfoPtr) {
    var font
    if (!Memory_IsValidRange(charInfoPtr, PGF_CHARINFO_SIZE)) {
      return SCE_FONT_ERROR_INVALID_PARAMETER
    }
    font = GetLoadedFont(fontHandle, true)
    if (!font) {
      return SCE_FONT_ERROR_INVALID_PARAMETER
    }
    PGF_WriteCharInfo(
      charInfoPtr,
      font.GetCharInfo(charCode & 0xffff, FONT_PGF_SHADOWGLYPH)
    )
    return 0
  }

  function font_getImageRect(fontHandle, charCode, charRectPtr, glyphType) {
    var font = GetLoadedFont(fontHandle, true)
    var glyph
    if (!font || !Memory_IsValidRange(charRectPtr, 4)) {
      return SCE_FONT_ERROR_INVALID_PARAMETER
    }
    glyph = font.GetCharInfo(charCode & 0xffff, glyphType)
    Memory_Write_U16(glyph ? glyph.w : 0, charRectPtr)
    Memory_Write_U16(glyph ? glyph.h : 0, charRectPtr + 2)
    return 0
  }

  function sceFontGetCharImageRect(fontHandle, charCode, charRectPtr) {
    return font_getImageRect(
      fontHandle,
      charCode,
      charRectPtr,
      FONT_PGF_CHARGLYPH
    )
  }

  function sceFontGetShadowImageRect(fontHandle, charCode, charRectPtr) {
    return font_getImageRect(
      fontHandle,
      charCode,
      charRectPtr,
      FONT_PGF_SHADOWGLYPH
    )
  }

  function font_getGlyphImage(
    fontHandle,
    charCode,
    glyphImagePtr,
    clipXPos,
    clipYPos,
    clipWidth,
    clipHeight,
    glyphType
  ) {
    var font
    if (!Memory_IsValidRange(glyphImagePtr, SIZEOF_GlyphImage)) {
      return SCE_FONT_ERROR_INVALID_PARAMETER
    }
    font = GetLoadedFont(fontHandle, true)
    if (!font) {
      return SCE_FONT_ERROR_INVALID_PARAMETER
    }
    font.DrawCharacter(
      glyphImagePtr,
      clipXPos,
      clipYPos,
      clipWidth,
      clipHeight,
      charCode & 0xffff,
      glyphType
    )
    return 0
  }

  function sceFontGetCharGlyphImage(fontHandle, charCode, glyphImagePtr) {
    return font_getGlyphImage(
      fontHandle,
      charCode,
      glyphImagePtr,
      -1,
      -1,
      -1,
      -1,
      FONT_PGF_CHARGLYPH
    )
  }

  function sceFontGetCharGlyphImage_Clip(
    fontHandle,
    charCode,
    glyphImagePtr,
    clipXPos,
    clipYPos,
    clipWidth,
    clipHeight
  ) {
    return font_getGlyphImage(
      fontHandle,
      charCode,
      glyphImagePtr,
      clipXPos,
      clipYPos,
      clipWidth,
      clipHeight,
      FONT_PGF_CHARGLYPH
    )
  }

  function sceFontGetShadowGlyphImage(fontHandle, charCode, glyphImagePtr) {
    return font_getGlyphImage(
      fontHandle,
      charCode,
      glyphImagePtr,
      -1,
      -1,
      -1,
      -1,
      FONT_PGF_SHADOWGLYPH
    )
  }

  function sceFontGetShadowGlyphImage_Clip(
    fontHandle,
    charCode,
    glyphImagePtr,
    clipXPos,
    clipYPos,
    clipWidth,
    clipHeight
  ) {
    return font_getGlyphImage(
      fontHandle,
      charCode,
      glyphImagePtr,
      clipXPos,
      clipYPos,
      clipWidth,
      clipHeight,
      FONT_PGF_SHADOWGLYPH
    )
  }

  function sceFontSetAltCharacterCode(fontLibHandle, charCode) {
    var fl = GetFontLib(fontLibHandle)
    if (!fl) {
      return SCE_FONT_ERROR_INVALID_LIBID
    }
    fl.SetAltCharCode(charCode & 0xffff)
    return 0
  }

  function sceFontFlush(fontHandle) {
    var font = GetLoadedFont(fontHandle, true)
    if (!font) {
      return SCE_FONT_ERROR_INVALID_PARAMETER
    }
    font.GetFontLib().flushFont()
    return 0
  }

  // One would think that this goes through the fonts loaded in the library, but
  // it seems not.
  function sceFontGetFontList(fontLibHandle, fontStylePtr, numFonts) {
    var fl = GetFontLib(fontLibHandle)
    var i
    if (!fl) {
      return SCE_FONT_ERROR_INVALID_LIBID
    }
    if (!Memory_IsValidRange(fontStylePtr, PGF_FONTSTYLE_SIZE)) {
      return SCE_FONT_ERROR_INVALID_PARAMETER
    }
    if (fl.handle_ !== 0) {
      numFonts = Math.min(numFonts, internalFonts.length)
      for (i = 0; i < numFonts; i++) {
        if (
          !Memory_IsValidRange(
            fontStylePtr + i * PGF_FONTSTYLE_SIZE,
            PGF_FONTSTYLE_SIZE
          )
        ) {
          break
        }
        font_writeStyle(
          fontStylePtr + i * PGF_FONTSTYLE_SIZE,
          internalFonts[i].style_
        )
      }
    }
    return hleDelayResult(0, "font list read", 100)
  }

  function sceFontGetNumFontList(fontLibHandle, errorCodePtr) {
    var fl
    if (!Memory_IsValidRange(errorCodePtr, 4)) {
      return SCE_FONT_ERROR_INVALID_PARAMETER
    }
    fl = GetFontLib(fontLibHandle)
    if (!fl) {
      Memory_Write_U32(SCE_FONT_ERROR_INVALID_LIBID, errorCodePtr)
      return 0
    }
    Memory_Write_U32(0, errorCodePtr)
    return fl.handle_ === 0 ? 0 : internalFonts.length
  }

  function sceFontSetResolution(fontLibHandle, hRes, vRes) {
    var fl = GetFontLib(fontLibHandle)
    if (!fl) {
      return SCE_FONT_ERROR_INVALID_LIBID
    }
    if (hRes <= 0 || vRes <= 0) {
      return SCE_FONT_ERROR_INVALID_PARAMETER
    }
    fl.SetResolution(hRes, vRes)
    return 0
  }

  // The library for a conversion of units, or null: then the result is 0.
  function font_unitsLib(fontLibHandle, errorCodePtr) {
    var fl
    if (!Memory_IsValidRange(errorCodePtr, 4)) {
      return null
    }
    fl = GetFontLib(fontLibHandle >>> 0)
    Memory_Write_U32(fl ? 0 : SCE_FONT_ERROR_INVALID_LIBID, errorCodePtr)
    return fl
  }

  function sceFontPixelToPointH(fontLibHandle, fontPixelsH, errorCodePtr) {
    var fl = font_unitsLib(fontLibHandle, errorCodePtr)
    return fl ? fround(fontPixelsH * font_pointDPI) / fl.fontHRes_ : 0
  }

  function sceFontPixelToPointV(fontLibHandle, fontPixelsV, errorCodePtr) {
    var fl = font_unitsLib(fontLibHandle, errorCodePtr)
    return fl ? fround(fontPixelsV * font_pointDPI) / fl.fontVRes_ : 0
  }

  function sceFontPointToPixelH(fontLibHandle, fontPointsH, errorCodePtr) {
    var fl = font_unitsLib(fontLibHandle, errorCodePtr)
    return fl ? fround(fontPointsH * fl.fontHRes_) / font_pointDPI : 0
  }

  function sceFontPointToPixelV(fontLibHandle, fontPointsV, errorCodePtr) {
    var fl = font_unitsLib(fontLibHandle, errorCodePtr)
    return fl ? fround(fontPointsV * fl.fontVRes_) / font_pointDPI : 0
  }

  function sceFontCalcMemorySize() {
    ERROR_LOG("sceFont", "UNIMPL sceFontCalcMemorySize()")
    return 0
  }

  // sceLibFont is a user library, so it can touch the stack. Some games rely on
  // a bit of stack being wiped.
  var sceLibFont = [
    [0x67f17ed7, sceFontNewLib, "sceFontNewLib", "x", "xx", HLE_CLEAR_STACK_BYTES, 0x5a0],
    [0x574b6fbc, sceFontDoneLib, "sceFontDoneLib", "i", "x", HLE_CLEAR_STACK_BYTES, 0x2c],
    [0x48293280, sceFontSetResolution, "sceFontSetResolution", "i", "xff"],
    [0x27f6e642, sceFontGetNumFontList, "sceFontGetNumFontList", "i", "xx"],
    [0xbc75d85b, sceFontGetFontList, "sceFontGetFontList", "i", "xxi", HLE_CLEAR_STACK_BYTES, 0x31c],
    [0x099ef33c, sceFontFindOptimumFont, "sceFontFindOptimumFont", "i", "xxx", HLE_CLEAR_STACK_BYTES, 0xf0],
    [0x681e61a7, sceFontFindFont, "sceFontFindFont", "i", "xxx", HLE_CLEAR_STACK_BYTES, 0x40],
    [0x2f67356a, sceFontCalcMemorySize, "sceFontCalcMemorySize", "i", ""],
    [0x5333322d, sceFontGetFontInfoByIndexNumber, "sceFontGetFontInfoByIndexNumber", "i", "xxx", HLE_CLEAR_STACK_BYTES, 0x20],
    [0xa834319d, sceFontOpen, "sceFontOpen", "x", "xxxp", HLE_CLEAR_STACK_BYTES, 0x460],
    [0x57fcb733, sceFontOpenUserFile, "sceFontOpenUserFile", "x", "xsxp"],
    [0xbb8e7fe6, sceFontOpenUserMemory, "sceFontOpenUserMemory", "x", "xxxp", HLE_CLEAR_STACK_BYTES, 0x440],
    [0x3aea8cb6, sceFontClose, "sceFontClose", "i", "x", HLE_CLEAR_STACK_BYTES, 0x54],
    [0x0da7535e, sceFontGetFontInfo, "sceFontGetFontInfo", "i", "xx"],
    [0xdcc80c2f, sceFontGetCharInfo, "sceFontGetCharInfo", "i", "xxx", HLE_CLEAR_STACK_BYTES, 0x110],
    [0xaa3de7b5, sceFontGetShadowInfo, "sceFontGetShadowInfo", "i", "xxx", HLE_CLEAR_STACK_BYTES, 0x150],
    [0x5c3e4a9e, sceFontGetCharImageRect, "sceFontGetCharImageRect", "i", "xxx", HLE_CLEAR_STACK_BYTES, 0x120],
    [0x48b06520, sceFontGetShadowImageRect, "sceFontGetShadowImageRect", "i", "xxx", HLE_CLEAR_STACK_BYTES, 0x150],
    [0x980f4895, sceFontGetCharGlyphImage, "sceFontGetCharGlyphImage", "i", "xxx", HLE_CLEAR_STACK_BYTES, 0x120],
    [0xca1e6945, sceFontGetCharGlyphImage_Clip, "sceFontGetCharGlyphImage_Clip", "i", "xxxiiii", HLE_CLEAR_STACK_BYTES, 0x130],
    [0x74b21701, sceFontPixelToPointH, "sceFontPixelToPointH", "f", "ifx", HLE_CLEAR_STACK_BYTES, 0x10],
    [0xf8f0752e, sceFontPixelToPointV, "sceFontPixelToPointV", "f", "ifx", HLE_CLEAR_STACK_BYTES, 0x10],
    [0x472694cd, sceFontPointToPixelH, "sceFontPointToPixelH", "f", "ifx"],
    [0x3c4b7e82, sceFontPointToPixelV, "sceFontPointToPixelV", "f", "ifx"],
    [0xee232411, sceFontSetAltCharacterCode, "sceFontSetAltCharacterCode", "i", "xx"],
    [0x568be516, sceFontGetShadowGlyphImage, "sceFontGetShadowGlyphImage", "i", "xxx", HLE_CLEAR_STACK_BYTES, 0x160],
    [0x5dcf6858, sceFontGetShadowGlyphImage_Clip, "sceFontGetShadowGlyphImage_Clip", "i", "xxxiiii", HLE_CLEAR_STACK_BYTES, 0x170],
    [0x02d7f94b, sceFontFlush, "sceFontFlush", "i", "x"],
  ]

  function Register_sceFont() {
    RegisterHLEModule("sceLibFont", sceLibFont)
  }

  function Register_sceLibFttt() {
    RegisterHLEModule("sceLibFttt", sceLibFont)
  }
