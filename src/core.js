  // Core/System.cpp, Core/Core.cpp, Core/PSPLoaders.cpp, Core/Loaders.cpp,
  // Core/ELF/ParamSFO.cpp, Core/ELF/PBPReader.cpp, Core/Compatibility.cpp,
  // Core/HDRemaster.cpp, headless/Headless.cpp: what boots a game and runs it.
  //
  // JS: there are no threads. PSP_Init boots at once, and throws an Error with
  // a message for the user when it can not. The debugger, save states, PS1
  // games, the XMB and frame dumps are left out.

  // Core/Core.h
  var CORE_RUNNING_CPU = 0
  var CORE_NEXTFRAME = 1
  // The CPU has to leave what it runs and come back: code changed, or
  // Core_Block was called.
  var CORE_REENTER_DISPATCH = 2
  var CORE_POWERDOWN = 4
  var CORE_RUNTIME_ERROR = 5
  var CORE_RUNNING_GE = 7

  var coreState = CORE_POWERDOWN
  var preGeCoreState = CORE_POWERDOWN

  // What stopped the emulation with CORE_RUNTIME_ERROR, for the page.
  var core_errorText = ""
  var core_output = null
  var core_hostFile = null
  var core_warning = null
  var core_blockCount = 0
  var core_frameOpen = false
  var core_booted = false

  var g_CoreParameter = {
    fileToStart: "",
    headLess: false,
    fileType: 0,
    renderScaleFactor: 1,
    renderWidth: 480,
    renderHeight: 272,
    pixelWidth: 480,
    pixelHeight: 272,
    fastForward: false,
  }

  function PSP_CoreParameter() {
    return g_CoreParameter
  }

  // --- Core/ELF/ParamSFO.cpp ---

  var VT_INT = 0
  var VT_UTF8 = 1
  var VT_UTF8_SPE = 2 // raw data in u8

  function ParamSFOData() {
    this.values = {} // key: { type, max_size, value }
  }

  // SetValue(key, number or string, max_size), or
  // SetValue(key, Uint8Array, size, max_size)
  ParamSFOData.prototype.SetValue = function (key, value, size, max_size) {
    if (typeof value === "number") {
      this.values["$" + key] = {
        type: VT_INT,
        value: value | 0,
        max_size: size,
      }
    } else if (typeof value === "string") {
      this.values["$" + key] = {
        type: VT_UTF8,
        value: value,
        max_size: size,
      }
    } else {
      this.values["$" + key] = {
        type: VT_UTF8_SPE,
        value: new Uint8Array(value.subarray(0, size)),
        max_size: max_size,
      }
    }
  }

  ParamSFOData.prototype.find = function (key, type) {
    var v = this.values["$" + key]
    return v && v.type === type ? v : null
  }

  ParamSFOData.prototype.GetValueInt = function (key) {
    var v = this.find(key, VT_INT)
    return v ? v.value : 0
  }

  ParamSFOData.prototype.GetValueString = function (key) {
    var v = this.find(key, VT_UTF8)
    return v ? v.value : ""
  }

  // The bytes, or null.
  ParamSFOData.prototype.GetValueData = function (key) {
    var v = this.find(key, VT_UTF8_SPE)
    return v ? v.value : null
  }

  ParamSFOData.prototype.HasKey = function (key) {
    return this.values.hasOwnProperty("$" + key)
  }

  // Sorted, as the std::map of the C++.
  ParamSFOData.prototype.GetKeys = function () {
    var keys = []
    var k
    for (k in this.values) {
      if (this.values.hasOwnProperty(k)) {
        keys.push(k.slice(1))
      }
    }
    return keys.sort()
  }

  ParamSFOData.prototype.IsValid = function () {
    return this.GetKeys().length !== 0
  }

  ParamSFOData.prototype.GetDiscID = function () {
    var discID = this.GetValueString("DISC_ID").replace(/^\s+|\s+$/g, "")
    if (!discID) {
      discID = this.GenerateFakeID("")
      this.values.$DISC_ID = { type: VT_UTF8, value: discID, max_size: 0 }
    }
    return discID
  }

  // "6.60" is 660.
  function ParamSFOData_VersionToInt(version) {
    var m = /^\s*(\d+)\.(\d+)/.exec(version)
    return m ? Number(m[1]) * 100 + Number(m[2]) : 0
  }

  ParamSFOData.prototype.GetSystemVersion = function () {
    return ParamSFOData_VersionToInt(this.GetValueString("PSP_SYSTEM_VER"))
  }

  function sfo_u16(b, o) {
    return b[o] | (b[o + 1] << 8)
  }

  function sfo_u32(b, o) {
    return (
      (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0
    )
  }

  function sfo_setU32(b, o, v) {
    b[o] = v
    b[o + 1] = v >>> 8
    b[o + 2] = v >>> 16
    b[o + 3] = v >>> 24
  }

  // Checks the header and that the tables are inside. Returns the number of
  // entries, or -1.
  function sfo_check(b) {
    var entries
    if (b.length < 20 || sfo_u32(b, 0) !== 0x46535000) {
      return -1
    }
    entries = sfo_u32(b, 16)
    if (
      20 + entries * 16 > b.length ||
      sfo_u32(b, 8) > b.length ||
      sfo_u32(b, 12) > b.length
    ) {
      return -1
    }
    return entries
  }

  // The string from a position up to its 0, or max bytes when it is not 0.
  function sfo_string(b, start, max) {
    var end = start
    while (end < b.length && b[end] && (!max || end - start < max)) {
      end++
    }
    return utf8Decode(b, start, end)
  }

  ParamSFOData.prototype.ReadSFO = function (paramsfo) {
    var entries = sfo_check(paramsfo)
    var size = paramsfo.length
    var i
    var entry
    var key
    var keyOffset
    var dataOffset
    var len
    var maxLen
    var discID
    if (entries < 0) {
      return false
    }
    for (i = 0; i < entries; i++) {
      entry = 20 + i * 16
      keyOffset = sfo_u32(paramsfo, 8) + sfo_u16(paramsfo, entry)
      dataOffset = sfo_u32(paramsfo, 12) + sfo_u32(paramsfo, entry + 12)
      if (keyOffset >= size || dataOffset >= size) {
        return false
      }
      key = sfo_string(paramsfo, keyOffset, 0)
      if (!key) {
        continue
      }
      len = sfo_u32(paramsfo, entry + 4)
      maxLen = Math.min(sfo_u32(paramsfo, entry + 8), size - dataOffset)
      switch (sfo_u16(paramsfo, entry + 2)) {
        case 0x0404:
          if (dataOffset + 4 <= size) {
            this.SetValue(key, sfo_u32(paramsfo, dataOffset), maxLen)
          }
          break
        case 0x0004:
          if (dataOffset + len <= size) {
            this.SetValue(key, paramsfo.subarray(dataOffset), len, maxLen)
          }
          break
        case 0x0204:
          this.SetValue(key, sfo_string(paramsfo, dataOffset, maxLen), maxLen)
          break
      }
    }
    // The ID names folders of the memory stick.
    discID = this.GetValueString("DISC_ID").replace(/^\s+|\s+$/g, "")
    if (discID && (/[\/\\:]/.test(discID) || /^\.+$/.test(discID))) {
      delete this.values.$DISC_ID
    }
    return true
  }

  // Where the data of a key is in the file, or -1.
  function ParamSFOData_GetDataOffset(paramsfo, dataName) {
    var entries = sfo_check(paramsfo)
    var i
    var entry
    for (i = 0; i < entries; i++) {
      entry = 20 + i * 16
      if (
        sfo_string(
          paramsfo,
          sfo_u32(paramsfo, 8) + sfo_u16(paramsfo, entry),
          0
        ) === dataName
      ) {
        return sfo_u32(paramsfo, 12) + sfo_u32(paramsfo, entry + 12)
      }
    }
    return -1
  }

  // Returns the file, a Uint8Array.
  ParamSFOData.prototype.WriteSFO = function () {
    var keys = this.GetKeys()
    var keySize = 0
    var dataSize = 0
    var names = []
    var out
    var i
    var v
    var entry
    var keyPos
    var dataPos
    var keyStart
    var dataStart
    var reserved
    var bytes
    var len
    for (i = 0; i < keys.length; i++) {
      names.push(utf8Encode(keys[i]))
      keySize += names[i].length + 1
      dataSize += Math.max(0, this.values["$" + keys[i]].max_size)
    }
    keySize = (keySize + 3) & ~3
    keyStart = 20 + keys.length * 16
    dataStart = keyStart + keySize
    out = new Uint8Array(dataStart + dataSize)
    sfo_setU32(out, 0, 0x46535000)
    sfo_setU32(out, 4, 0x101)
    sfo_setU32(out, 8, keyStart)
    sfo_setU32(out, 12, dataStart)
    sfo_setU32(out, 16, keys.length)
    keyPos = keyStart
    dataPos = dataStart
    for (i = 0; i < keys.length; i++) {
      v = this.values["$" + keys[i]]
      entry = 20 + i * 16
      reserved = Math.max(0, v.max_size)
      out[entry] = keyPos - keyStart
      out[entry + 1] = (keyPos - keyStart) >> 8
      sfo_setU32(out, entry + 8, reserved)
      sfo_setU32(out, entry + 12, (dataPos - dataStart) & 0xffff)
      if (v.type === VT_INT) {
        out[entry + 2] = 0x04
        out[entry + 3] = 0x04
        sfo_setU32(out, entry + 4, Math.min(4, reserved))
        if (reserved >= 4) {
          sfo_setU32(out, dataPos, v.value)
        }
      } else if (v.type === VT_UTF8_SPE) {
        out[entry + 2] = 0x04
        len = Math.min(v.value.length, reserved)
        sfo_setU32(out, entry + 4, len)
        out.set(v.value.subarray(0, len), dataPos)
      } else {
        out[entry + 2] = 0x04
        out[entry + 3] = 0x02
        bytes = utf8Encode(v.value)
        // The length counts the 0 at the end.
        len = Math.min(bytes.length, reserved ? reserved - 1 : 0)
        sfo_setU32(out, entry + 4, reserved ? len + 1 : 0)
        out.set(bytes.subarray(0, len), dataPos)
      }
      out.set(names[i], keyPos)
      keyPos += names[i].length + 1
      dataPos += reserved
    }
    return out
  }

  ParamSFOData.prototype.Clear = function () {
    this.values = {}
  }

  // An ID for homebrew, that has none, made from the name of its file.
  ParamSFOData.prototype.GenerateFakeID = function (filename) {
    var file = String(filename || g_CoreParameter.fileToStart)
    var parts = file.split("/")
    var sum = 0
    var bytes
    var text = ""
    var i
    var c
    file = parts[parts.length - 1]
    if (file.toUpperCase() === "EBOOT.PBP" && parts.length > 1) {
      file = parts[parts.length - 2]
    }
    bytes = utf8Encode(file)
    for (i = 0; i < bytes.length; i++) {
      sum += bytes[i]
      c = String.fromCharCode(bytes[i])
      if ("%() []".indexOf(c) >= 0) {
        c = "X"
      } else if (c >= "a" && c <= "z") {
        c = c.toUpperCase()
      }
      text += c
    }
    if (text.length < 4) {
      text += "HOME"
    }
    return text.slice(0, 4) + ("0000" + sum).slice(-Math.max(5, String(sum).length))
  }

  var g_paramSFO = new ParamSFOData()
  var g_paramSFORaw = new ParamSFOData()

  // --- Core/Loaders.cpp ---

  var IdentifiedFileType = {
    ERROR_IDENTIFYING: 0,
    PSP_PBP_DIRECTORY: 1,
    PSP_PBP: 2,
    PSP_ELF: 3,
    PSP_ISO: 4,
    PSP_ISO_NP: 5,
    ARCHIVE_RAR: 7,
    ARCHIVE_ZIP: 8,
    ARCHIVE_7Z: 9,
    PSP_PKG: 10,
    PSP_PS1_PBP: 11,
    PSX_ISO: 12,
    PS2_ISO: 13,
    PS3_ISO: 14,
    PSP_UMD_VIDEO_ISO: 15,
    UNKNOWN_BIN: 16,
    UNKNOWN_ELF: 17,
    UNKNOWN_ISO: 18,
    UNKNOWN: 23,
  }

  // The file of the user: a view of the ArrayBuffer of the page.
  function FileLoader(path, data) {
    this.path_ = path
    this.data_ = new Uint8Array(data)
  }

  FileLoader.prototype.Exists = function () {
    return this.data_.length > 0
  }

  FileLoader.prototype.IsDirectory = function () {
    return false
  }

  FileLoader.prototype.FileSize = function () {
    return this.data_.length
  }

  FileLoader.prototype.GetPath = function () {
    return this.path_
  }

  // In lower case, with the dot. Empty when there is none.
  FileLoader.prototype.GetFileExtension = function () {
    var m = /\.[^.\/]*$/.exec(this.path_)
    return m ? m[0].toLowerCase() : ""
  }

  // Copies up to that many bytes in out (from outPos on). Returns how many.
  FileLoader.prototype.ReadAt = function (absolutePos, bytes, out, outPos) {
    var view = this.View(absolutePos, bytes)
    out.set(view, outPos || 0)
    return view.length
  }

  // The bytes without copying them: fewer than asked for at the end.
  FileLoader.prototype.View = function (absolutePos, bytes) {
    var start = Math.min(Math.max(0, absolutePos), this.data_.length)
    return this.data_.subarray(start, Math.min(start + bytes, this.data_.length))
  }

  // Whether the bytes at a position are those characters.
  function core_hasMagic(bytes, pos, text) {
    var i
    for (i = 0; i < text.length; i++) {
      if (bytes[pos + i] !== text.charCodeAt(i)) {
        return false
      }
    }
    return true
  }

  // Returns { type, error }.
  function Identify_File(fileLoader) {
    var T = IdentifiedFileType
    var extension = fileLoader.GetFileExtension()
    var head = fileLoader.View(0, 0x28)
    // JS: a compressed image is known by its first bytes too. The page does not
    // give a name.
    var isDiscImage =
      extension === ".iso" ||
      extension === ".cso" ||
      core_hasMagic(head, 0, "CISO") ||
      core_hasMagic(head, 0, "ZISO") ||
      core_hasMagic(head, 0, "MComprHD")
    var isPBP = core_hasMagic(head, 0, "\0PBP")
    var isELF =
      core_hasMagic(head, 0, "\x7fELF") || core_hasMagic(head, 0, "~PSP")
    var bd = null
    var bdError = ""
    var block16
    var system
    var pbp
    var sfo
    var psar

    if (!fileLoader.Exists()) {
      return { type: T.ERROR_IDENTIFYING, error: "The file is empty." }
    }

    // JS: an ELF or a PBP never holds a volume descriptor, so they skip this.
    if (isDiscImage || (!isPBP && !isELF && fileLoader.FileSize() >= 0x8800)) {
      try {
        bd = ConstructBlockDevice(fileLoader)
      } catch (e) {
        bdError = e.message
      }
      if (bd) {
        block16 = new Uint8Array(2048)
        bd.ReadBlock(16, block16)
        if (core_hasMagic(block16, 1, "CD001")) {
          system = utf8Decode(block16, 8, 40).replace(/[\s\0]+$/, "")
          if (/^"?PSP GAME/.test(system)) {
            return { type: T.PSP_ISO, error: "" }
          }
          if (/^UMD (VIDEO|AUDIO)/.test(system)) {
            return {
              type: core_isoHasGame(bd) ? T.PSP_ISO : T.PSP_UMD_VIDEO_ISO,
              error: "",
            }
          }
          if (/^PS3/.test(system)) {
            return { type: T.PS3_ISO, error: "" }
          }
          if (/^PLAYSTATION/.test(system)) {
            return {
              type:
                bd.GetNumBlocks() * 2048 > 800 * 1024 * 1024
                  ? T.PS2_ISO
                  : T.PSX_ISO,
              error: "",
            }
          }
          return {
            type: core_isoHasGame(bd) ? T.PSP_ISO : T.UNKNOWN_ISO,
            error: "",
          }
        }
        // Sectors of 2352 bytes: a CD.
        if (
          fileLoader.FileSize() % 2352 === 0 &&
          core_hasMagic(head, 0, "\0\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\0")
        ) {
          return { type: T.PSX_ISO, error: "" }
        }
      }
      if (isDiscImage) {
        return { type: T.UNKNOWN_ISO, error: bdError }
      }
    }

    if (
      core_hasMagic(head, 0, "PK\x03\x04") ||
      core_hasMagic(head, 0, "PK\x05\x06") ||
      core_hasMagic(head, 0, "PK\x07\x08")
    ) {
      return { type: T.ARCHIVE_ZIP, error: "" }
    }
    if (core_hasMagic(head, 0, "Rar!")) {
      return { type: T.ARCHIVE_RAR, error: "" }
    }
    if (core_hasMagic(head, 0, "\x37\x7a\xbc\xaf")) {
      return { type: T.ARCHIVE_7Z, error: "" }
    }
    if (core_hasMagic(head, 0, "\x7fPKG")) {
      return { type: T.PSP_PKG, error: "" }
    }
    if (isELF) {
      // JS: whatever its name. The page does not give one.
      return { type: T.PSP_ELF, error: "" }
    }
    if (isPBP) {
      pbp = new PBPReader(fileLoader)
      sfo = new ParamSFOData()
      sfo.ReadSFO(pbp.GetSubFile(PBP_PARAM_SFO))
      if (sfo.GetValueString("CATEGORY") === "ME") {
        return { type: T.PSP_PS1_PBP, error: "" }
      }
      psar = pbp.GetSubFile(PBP_UNKNOWN_PSAR)
      if (core_hasMagic(psar, 0, "NPUM")) {
        return { type: T.PSP_ISO_NP, error: "" }
      }
      if (core_hasMagic(psar, 0, "PSIS")) {
        return { type: T.PSP_PS1_PBP, error: "" }
      }
      return { type: T.PSP_PBP, error: "" }
    }
    return { type: T.UNKNOWN, error: bdError }
  }

  // Whether a disc that does not say "PSP GAME" has a game all the same.
  function core_isoHasGame(bd) {
    try {
      return new ISOFileSystem(null, bd).GetFileInfo("/PSP_GAME").exists
    } catch (e) {
      return false
    }
  }

  // --- Core/ELF/PBPReader.cpp ---

  var PBP_PARAM_SFO = 0
  var PBP_ICON0_PNG = 1
  var PBP_ICON1_PMF = 2
  var PBP_PIC0_PNG = 3
  var PBP_PIC1_PNG = 4
  var PBP_SND0_AT3 = 5
  var PBP_EXECUTABLE_PSP = 6
  var PBP_UNKNOWN_PSAR = 7

  function PBPReader(fileLoader) {
    var header = fileLoader.View(0, 0x28)
    var i
    this.file_ = null
    this.isELF_ = core_hasMagic(header, 0, "\x7fELF")
    this.offsets = []
    if (header.length === 0x28 && core_hasMagic(header, 0, "\0PBP")) {
      this.file_ = fileLoader
      for (i = 0; i < 8; i++) {
        this.offsets.push(sfo_u32(header, 8 + i * 4))
      }
    }
  }

  PBPReader.prototype.IsValid = function () {
    return this.file_ !== null
  }

  PBPReader.prototype.IsELF = function () {
    return this.file_ === null && this.isELF_
  }

  PBPReader.prototype.GetSubFileSize = function (file) {
    var size
    var start
    var stop
    if (!this.file_) {
      return 0
    }
    size = this.file_.FileSize()
    start = this.offsets[file]
    // The last one runs to the end of the file.
    stop = file < 7 ? this.offsets[file + 1] : size
    return stop < start || stop > size ? 0 : stop - start
  }

  // A view of the file, empty when it is not there.
  PBPReader.prototype.GetSubFile = function (file) {
    return this.file_
      ? this.file_.View(this.offsets[file], this.GetSubFileSize(file))
      : new Uint8Array(0)
  }

  // --- Core/HDRemaster.cpp ---

  var g_RemasterMode = false
  var g_DoubleTextureCoordinates = false
  var g_RemasterHLEFonts = false

  // [game ID, memory, double texture coordinates, UMD_DATA.BIN, our fonts].
  // Remasters for the PS3, and prototypes that need the memory of a devkit.
  var g_HDRemasters = [
    ["NPJB40001", 0x04000000, false, null, true],
    ["NPJB40002", 0x04000000, true],
    ["NPJB40003", 0x04000000, false],
    ["ULJM05170", 0x04000000, true, "ULJM-05170|55C069C631B22685|0001|G"],
    ["ULJM05277", 0x04c00000, true, "ULJM-05277|0E8D71AFAA4F62D8|0001|G"],
    ["ULJM05353", 0x04c00000, true, "ULJM-05353|0061DA67EBD6B9C6|0001|G"],
    ["ULUS12345", 0x04000000, false, "ULUS-12345|6E197A8FB304B3DB|0001|G"],
    ["UCUS12345", 0x04000000, false, "UCUS-12345|909D53E8B45B4B4A|0001|G"],
    ["ABCD01234561", 0x04000000, false, "UCUS-00000|BC7AE2442B7CD085|0001|G"],
    ["ABCD01234561", 0x04000000, false, "UCUS-00000|6035DE628DC1C924|0001|G"],
    ["ABCD01234561", 0x04000000, false, "UCUS-00000|BBE65F2837A488C2|0001|G"],
    ["ABCD01234561", 0x04000000, false, "UCUS-00000|55BE9ADC13B14D65|0001|G"],
    ["PETR00010", 0x04000000, false, "PETR-00010|0C274C92FF78330E|0001|G"],
    ["ULET00003", 0x04000000, false, "ULET-00003|6B7A6CDCB90907A8|0001|G"],
    ["ULES-01391", 0x04000000, false, "DEMO-12345|9A7EDE8DD786D82F|0001|G"],
    ["NPEZ00324", 0x04000000, false, "NPEZ-00324|36AF3DDA099499CF|0001|G"],
  ]

  // --- Core/PSPLoaders.cpp ---

  function UseLargeMem(memsize) {
    if (memsize === 1 && g_PSPModel !== PSP_MODEL_FAT) {
      INFO_LOG("Loader", "Game requested full PSP-2000 memory access")
      g_MemorySize = RAM_DOUBLE_SIZE
    }
  }

  function MountGameISO(fileLoader) {
    var bd = ConstructBlockDevice(fileLoader)
    var iso = new ISOFileSystem(null, bd)
    var blockSystem = new ISOBlockSystem(iso)
    pspFileSystem_Mount("umd0:", blockSystem)
    pspFileSystem_Mount("umd1:", blockSystem)
    pspFileSystem_Mount("umd:", blockSystem)
    pspFileSystem_Mount("disc0:", iso)
  }

  function LoadParamSFOFromDisc() {
    var path = "disc0:/PSP_GAME/PARAM.SFO"
    var paramsfo
    if (pspFileSystem_GetFileInfo(path).exists) {
      paramsfo = pspFileSystem_ReadEntireFile(path)
      if (paramsfo && g_paramSFO.ReadSFO(paramsfo)) {
        g_paramSFORaw = g_paramSFO
        return true
      }
    }
    return false
  }

  // Before the memory exists: whether the game needs more of it.
  function InitMemorySizeForGame() {
    var gameID = g_paramSFO.GetValueString("DISC_ID")
    var umdData = null
    var bytes
    var entry
    var i
    UseLargeMem(g_paramSFO.GetValueInt("MEMSIZE"))
    for (i = 0; i < g_HDRemasters.length; i++) {
      entry = g_HDRemasters[i]
      if (entry[0] !== gameID) {
        continue
      }
      if (umdData === null) {
        umdData = ""
        if (pspFileSystem_GetFileInfo("disc0:/UMD_DATA.BIN").exists) {
          bytes = pspFileSystem_ReadEntireFile("disc0:/UMD_DATA.BIN")
          umdData = bytes ? utf8Decode(bytes, 0, Math.min(bytes.length, 4096)) : ""
        }
      }
      if (entry[3] && umdData.indexOf(entry[3]) < 0) {
        continue
      }
      g_RemasterMode = true
      g_MemorySize = entry[1]
      g_DoubleTextureCoordinates = entry[2]
      g_RemasterHLEFonts = !!entry[4]
      break
    }
  }

  function LoadParamSFOFromPBP(fileLoader) {
    var pbp = new PBPReader(fileLoader)
    var paramSFO = new ParamSFOData()
    var title
    var discID
    var systemVer
    if (!pbp.IsValid() || !paramSFO.ReadSFO(pbp.GetSubFile(PBP_PARAM_SFO))) {
      return false
    }
    g_paramSFORaw = paramSFO
    title = paramSFO.GetValueString("TITLE")
    if (!g_paramSFO.GetValueString("TITLE") && title) {
      g_paramSFO.SetValue("TITLE", title, title.length)
    }
    if (paramSFO.HasKey("MEMSIZE")) {
      g_paramSFO.SetValue("MEMSIZE", paramSFO.GetValueInt("MEMSIZE"), 4)
    }
    discID = paramSFO.GetValueString("DISC_ID")
    systemVer = paramSFO.GetValueString("PSP_SYSTEM_VER")
    // A lot of homebrew uses the ID of a real game, with DISC_TOTAL left at 0.
    // Those get an ID made from the name instead.
    if (
      discID &&
      (paramSFO.GetValueInt("DISC_TOTAL") !== 0 ||
        !/^(NP|UL|UC)/.test(discID) ||
        !/^..[AEHIJKUX]./.test(discID) ||
        systemVer.charAt(0) >= "5")
    ) {
      g_paramSFO.SetValue("DISC_ID", discID, discID.length)
      g_paramSFO.SetValue(
        "DISC_VERSION",
        paramSFO.GetValueString("DISC_VERSION") || "1.00",
        4
      )
    }
    return true
  }

  // Some translations rename EBOOT.BIN and put in its place something that
  // loads a plugin and then the game. That does not work here: go to the game.
  var altBootNames = [
    "EBOOT.OLD", "EBOOT.DAT", "EBOOT.BI", "EBOOT.LLD", "EBOOT.123",
    "BOOT0.OLD", "BOOT1.OLD", "BINOT.BIN", "EBOOT.FRY", "EBOOT.Z.Y",
    "EBOOT.LEI", "EBOOT.DNR", "DBZ2.BIN",
  ]

  // JS: game updates of the memory stick (PBOOT.PBP) are left out: it is empty
  // when a game boots.
  function Load_PSP_ISO() {
    var id = g_paramSFO.GetValueString("DISC_ID")
    var sysdir = "disc0:/PSP_GAME/SYSDIR/"
    var bootpath = sysdir + "EBOOT.BIN"
    var head
    var i
    for (i = 0; i < altBootNames.length; i++) {
      if (pspFileSystem_GetFileInfo(sysdir + altBootNames[i]).exists) {
        bootpath = sysdir + altBootNames[i]
      }
    }
    if (
      id === "NPJH50624" &&
      pspFileSystem_GetFileInfo("disc0:/PSP_GAME/USRDIR/PAKFILE2.BIN").exists
    ) {
      bootpath = "disc0:/PSP_GAME/USRDIR/PAKFILE2.BIN"
    }
    if (
      id === "NPJH00100" &&
      pspFileSystem_GetFileInfo("disc0:/PSP_GAME/USRDIR/DATA/GIM/GBL").exists
    ) {
      bootpath = "disc0:/PSP_GAME/USRDIR/DATA/GIM/GBL"
    }
    head = core_readHead(bootpath, 4)
    if (!core_hasMagic(head, 0, "~PSP") && !core_hasMagic(head, 0, "\x7fELF")) {
      bootpath = sysdir + "BOOT.BIN"
    }
    if (!pspFileSystem_GetFileInfo(bootpath).exists) {
      throw new Error("No PSP game was found on the disc.")
    }
    INFO_LOG("Loader", "Loading %s...", bootpath)
    core_loadExec(bootpath)
  }

  // The first bytes of a file of the PSP.
  function core_readHead(path, size) {
    var out = new Uint8Array(size)
    var fd = pspFileSystem_OpenFile(path, FILEACCESS_READ)
    if (fd > 0) {
      pspFileSystem_ReadFile(fd, out, size)
      pspFileSystem_CloseFile(fd)
    }
    return out
  }

  function core_loadExec(path) {
    var result = {}
    if (!__KernelLoadExec(path, 0, result)) {
      // The reason is that of the loader, for whoever wants to know more.
      throw new Error(
        "This game could not be started: it is damaged, or not for a PSP. (" +
          String(result.errorString).replace("Failed to load executable: ", "") +
          ")"
      )
    }
  }

  // A program that is not on a disc sees its folder as host0:, the current
  // one. In the page the folder has nothing else.
  function Load_PSP_ELF_PBP(fileLoader) {
    var name = fileLoader.GetPath()
    var slash = name.lastIndexOf("/")
    pspFileSystem_Mount("host0:", new HostFileSystem(fileLoader, core_hostFile))
    if (slash > 0) {
      // As with --root of PPSSPPHeadless: the name brings its folder.
      pspFileSystem_SetStartingDirectory("/" + name.slice(0, slash))
      core_loadExec("host0://" + name)
    } else {
      pspFileSystem_SetStartingDirectory("host0:/")
      core_loadExec("host0:/" + name)
    }
  }

  // --- Core/Compatibility.cpp ---

  // JS: the lists of assets/compat.ini, only of the flags that this port reads.
  // Written by tools/makecompat.js: run it when a section reads a new one.
  // PSP_CoreParameter().compat.flags() is PSP_CoreParameter_compat.flags, the
  // same object as g_CompatFlags (config.js).
  var compat_games = {
    AccurateSplines:
      "ULUS10019",
    AllowLargeFBTextureOffsets:
      "ULJM05900,ULJM05901,NPJH50443,NPJH50444,ULJM06217,ULJM06218," +
      "UCAS40346,UCAS40347,ULES01284,ULES01285,ULUS10477,ULUS10345," +
      "ULKS46143,ULES00981,ULES00982,LBSW10345,ULES00928,ULUS10312," +
      "ULKS46154,ULUS10040,ULES00177,ULKS46040,ULJM05089",
    BlockTransferAllowCreateFB:
      "NPJH50686,ULJS00541,ULAS42340,ULUS10153,UCES00373,ULJS00078," +
      "UCAS40104,ULES00125,ULUS10025,ULJM05228,NPJH50305,ULJM05049," +
      "ULKS46027,ULAS42019,ULUS10236,ULES00750,ULJM05242,ULJM05371," +
      "NPJH50304,ULES00703,ULET00386,ULUS10249,ULES00637,ULKS46126," +
      "ULUS10582,ULES01537,ULJS00390,ULAS42297,ULJS19071,NPJH50435," +
      "ULJS00236,ULAS42208,ULUS10518,ULAS42231,ULJS19066,ULAS42317," +
      "ULUS10103,ULES00381,ULJM05091,ULJM05222,ULAS42040,ULKS46064," +
      "ULES01185,ULUS10399,ULJM05412,NPJH50083,ULJM05570,ULUS10428," +
      "ULES01333,ULES01375,ULUS10429,ULES00869,ULUS10285,ULKS46161," +
      "ULJM05281,NPJH50051,ULUS10450,ULES01352,ULJM05564,NPJH50148," +
      "ULAS42189,ULES00613,ULES00615,ULES00614,ULES00040,ULES00041," +
      "ULJM05160,ULJS00293",
    BlockTransferDepth:
      "ULES01070,ULES01071,ULUS10347,ULJM05416",
    BlockTransferReadbackSmall:
      "ULUS10428,ULES01333,ULES01375,ULUS10429",
    BlueToAlpha:
      "ULES01402,ULUS10513,ULJM05812,NPJH50371,ULUS10471,ULJM05533," +
      "NPJH50006,ULES01301,ULES00262,ULUS10064,ULKS46087",
    BoostExactFramebufferMatch:
      "ULJS00293,ULKS46257,ULJS19073,NPJH50848,ULJS00079",
    CenteredLines:
      "UCJS10081,UCKS46082,NPUG80135,UCES01011,NPJG00012,UCJS18028," +
      "UCAS40197,NPEG00006,ULES01375,ULUS10429,WEBF00752,ULUS10202," +
      "ULES00645,ULES00383,ULKS41071,ULUS10207,ULJM05130,NPJH50035",
    ClearToRAM:
      "UCES00855,UCUS98649,NPJG00035,NPJG90068,UCJS10102,NPUG70003," +
      "UCKS45021,UCUS98615,UCES00038,ULES00038,UCES00543,UCUS98645," +
      "UCUS98677,UCUS98691,ULJS00311,ULAS42247,ULUS10537,ULUS10737," +
      "ULJS19067,ULAS42318,NPUH90087,NPEH90042",
    ColorPickingDrawSyncReadback:
      "ULJS00216,ULJS00230,ULJS00247",
    CorrectCullAfterClip:
      "UCAS40019,ULJM05021,ULUS10328,ULES00968,ULES00969,ULJS00355," +
      "NPJH50409,NPUZ00179,ULJS00311,ULAS42247,ULUS10537,ULUS10737," +
      "ULJS19067,ULAS42318,NPUH90087,NPEH90042",
    DateLimited:
      "NPUZ00043,NPEZ00198",
    DaxterRotatedAnalogStick:
      "UCUS98618,UCUS98654,UCES00044,NPUG80329,NPEG00025,UCKS45025," +
      "UCUS98737,UCAS40323,NPHG00092,NPEG00044,NPEG00045,NPJG00120," +
      "NPUG80508,UCJS10114,UCES01401,UCES01473,NPJG90095,NPEG90035," +
      "NPUG70125,UCAS40198,UCUS98653,UCES00842,ULJM05438,ULJM05348," +
      "UCKS45084,NPUG80325,NPEG00023,NPHG00027,NPHG00028,NPJH50170," +
      "UCET00844,UCUS98705,UCED00971,UCUS98713",
    DepthCLUTIntoHalves:
      "ULUS10428,ULES01333,ULES01375,ULUS10429,ULES00280,ULES00993",
    DeswizzleDepth:
      "UCUS98633,UCAS40145,UCES00420,UCJS10052,UCKS45048,UCJS18030," +
      "UCJS18047,NPJG00015,UCES01225,UCUS98634,UCUS98755,NPUG80330," +
      "NPHG00042,NPUG98755,NPEG90022,UCES01378,UCKS45131,UCJS10103," +
      "NPJG00038,UCUS98697,UCUS98707,NPUG70011,UCES00942,UCKS45096," +
      "UCET01101,NPEG90010",
    DetectDestBlendSquared:
      "ULUS10279,UCJS10024,UCAS40096",
    DisableRangeCulling:
      "UCUS98632,UCES01245,UCAS40265,UCJS10100,UCKS45127,UCJS18055," +
      "NPJG00027",
    DisallowFramebufferAtOffset:
      "UCUS98744,UCES01264,UCJS10107,NPJG00073,UCAS40262,ULES00227," +
      "ULKS46057,ULUS10050,ULUS10199,ULES00631,ULJM05233,ULKS46125," +
      "ULES00931,ULES00932,ULUS10281,ULES01165,ULES01166,ULUS10384," +
      "ULKS46195,ULUS10452,ULES01339,ULUS10543,ULES01472,ULKS46260," +
      "THEKINGSHA20133,BLUS30621,CJNR71002,REMASTEREDSVR,WWE2K2343," +
      "SHCP10021,INVA10543,HOLW10452,HOLS10452,AEW2025DK,ANTI00958," +
      "SVR104003,ULES10477,ULUS00774,ULUS10777,ULUS2K240,ULUS2K24DM," +
      "WWE 00656,WWE 01675,WWE 01863,WWE 02065,WWE 03274,WWE 03514," +
      "WWE201298,WWE2K13DM,WWE2K18DM,WWE2K19DM,WWE2K2024,WWE2K25DM," +
      "WWE2024DM,WWEH00307,WWES00784,WWE,SVR2K22V1,IMPERIAL,ULES00584," +
      "ULUS10206",
    DrawSyncEatCycles:
      "ULJS00083,ULKS46104,ULJS19015,ULJS00122,ULKS46158,ULJS19021," +
      "ULJS00145,ULKS46183,ULJS00260,ULJS19041,NPJH50843,UCJS10089," +
      "NPJG00010,PSPJ30000,UCAS40232,UCAS40239,UCES01177,UCUS98732," +
      "UCJS18036,UCAS40292,UCJS18053,ULJM06364,ULJM06365",
    DrawSyncInstant:
      "NPJH50745",
    EnglishOrJapaneseOnly:
      "ULAS42089,ULJM05221,ULJM05323",
    FakeMipmapChange:
      "ULJM05753,NPJH50348,ULJM06009",
    FastEmulatedGPU:
      "ULES00262,ULUS10064,ULKS46087,UCUS98737,UCAS40323,NPHG00092," +
      "NPEG00044,NPEG00045,NPJG00120,NPUG80508,UCJS10114,UCES01401," +
      "UCES01473,NPEG90035,NPUG70125,NPJG90095",
    FileCreatedTimeHack:
      "ULES01352,ULUS10450,ULAS42189,ULJM05564,ULJM05828,NPJH50148",
    Force04154000Download:
      "ULJS00337,ULJS19060,NPJH50372,NPJH50515,NPJH90164,ULJS00521," +
      "ULJS00522,NPJH50631,ULUS10094,ULES00339,ULJS00033,UCKS45022," +
      "ULJS19009,NPJH50141,NPUH10045,NPEH00019",
    ForceCircleButtonConfirm:
      "NPJH50717,ULJM06223,ULJS00361,ULJM05990,NPJH50530",
    ForceEnableGPUReadback:
      "ULUS10031,ULES00211,ULKS46045,ULES00211/P,ULAS42085,ULES00595," +
      "ULES00596,ULUS10130,ULKS46117,ULJM05212,ULES00945,ULUS10296",
    ForceHLEPsmf:
      "NPUH10105,NPEH00122",
    ForceLowerResolutionForEffectsOn:
      "ULJS00216,ULJS00230,ULJS00247,NPJH50186,ULUS10471,ULJM05533," +
      "NPJH50006,ULES01301,ULES00262,ULUS10064,ULKS46087,ULUS10236," +
      "ULES00750,ULJM05242,ULJM05371,NPJH50304,ULES00703,ULAS42095," +
      "ULUS10462,ULES01275,ULJM05494,NPJH50143,ULJM05738,UCES01250," +
      "UCAS40266,UCUS98743,UCKS45124,UCJS10104,NPJG00047,ULUS10028," +
      "ULES00153,ULES00154,ULJM05059,ULAS42020,UCES00465,NPEG90003," +
      "UCUS98712,NPUG70008,UCAS40179,UCKS45078,UCET00713,UCES00001," +
      "UCUS98612,UCJS10007,NPJG00059,UCKS45008,ULES00229,ULES00230," +
      "ULES00231,ULES00232,ULUS10058,UMDS10059,ULJM05105,UCAS40012," +
      "UCED00009,UCED00017,UCET00001,UTST99099,UTST99100,WPCE02025",
    ForceMax60FPS:
      "ULES00477,ULUS10131,UCES00238,UCJS10045,UCJS10019,ULES00823," +
      "ULES00824,ULES00825,ULUS10274,ULES01286,ULES01287,ULUS10433," +
      "ULUS10466,ULES01376,ULJS00224,NPUH10047,ULAS42214,ULJS19054," +
      "NPJH50184,ULUS10239,ULES00828,UCAS40285,UCES01312,NPJG00045," +
      "NPHG00025,UCKS45137,UCUS98740,ULUS10287,ULES01027,ULUS10203," +
      "ULES01029,ULUS10227,ULES01037,ULES00364,ULUS10132,KURO00767," +
      "ULUS10168,ULES00571,ULUS10548,ULES01494,ULES01495,ULUS10325," +
      "NPJH50562,NPJH50333,ULES00869,ULUS10285,ULKS46161,ULJM05281," +
      "NPJH50051,UCES01184,UCUS98668,UCJP00174,ULES00938,ULUS10317," +
      "ULUS10598,ULES01578,UCES00279,UCKS45041,UCUS98646,UCET00278," +
      "UCUS98670,ULES00337,ULES00338,ULUS10054",
    ForceUMDDelay:
      "UCES00238,UCJS10045,UCJS10019,NPEZ00219,NPUZ00114,UCES01503," +
      "UCAS40079,ULUS10219,ULES00658,UCAS40187,ULJS00119,ULKS46167," +
      "NPJH50017,ULUS10438,ULJM05687,ULJM05440,ULKS46164,ULJM05617," +
      "NPJH50199,ULJS00430,ULJS00429,ULUS10458,ULES01489,NPJH50019," +
      "ULJS19039,ULJS00188,UCES00018,UCUS98601,UCES01160,UCES01159," +
      "ULUS10057,ULES00233,NPJH50028,ULES00841,ULJM05287,ULKS46155," +
      "ULUS10277,ULES00915,ULES00916,ULES00917,ULES00918,ULUS10304," +
      "ULKS46116,ULKS46189,ULKS46190,ULKS46236,ULKS46240,ULKS46059," +
      "ULUS10403,ULUS10538,ULKS46050,ULJM05836,ULJM46236,ULJM06034," +
      "NPHH00260,CF0020046,CF0020074,NPJH50471,ULJM06033,NPJH50559," +
      "NPEH00030,ULKS46191,ULJM06226",
    ForceUMDReadSpeed:
      "ULES00590,ULJM05075,ULJM06024,NPUG30038,NPEG00036,UCJS10002," +
      "UCJS18002,ULUS10235,ULES00740,ULJM05441,KOEIP0167,ULJM06245," +
      "ULUS10511,ULES01408,ULJS00290,ULKS46254,ULJS19057,NPJH50263," +
      "ULJS00175,UCAS40244,UCKS45110,ULJS19044,NPJH50852,ULES00915," +
      "ULES00916,ULES00917,ULES00918,ULUS10304,UCES01184,UCUS98668," +
      "UCJP00174,UCES00018,UCUS98601",
    FramebufferAllowLargeVerticalOffset:
      "NPJH50127,ULKS46226,ULAS42206,ULJM05541,ULES00193,ULJM05029," +
      "ULJM05224,NPJH50214",
    HideISOFiles:
      "ULKS46116,ULKS46189,ULKS46190,ULKS46236,ULKS46240,ULKS46059," +
      "ULUS10403,ULUS10538,ULKS46050,ULJM05836,ULJM46236,ULJM06034," +
      "NPHH00260,CF0020046,CF0020074,NPJH50471,ULJM06033,NPJH50559," +
      "NPEH00030,ULKS46191",
    HideOtherGamesSaveData:
      "ULES00477,ULUS10131",
    IntraVRAMBlockTransferAllowCreateFB:
      "ULJM05900,ULJM05901,NPJH50443,NPJH50444,ULJM06217,ULJM06218," +
      "UCAS40346,UCAS40347,UCJS10038,UCJS18013,ULES00251,ULUS10068," +
      "ULJM05043,ULJS00111,NPJH50106,UCKS45065,UCAS40168,ULES01121," +
      "ULUS10343,NPUH90008,NPJH50119,ULJS00233,NPJH90089,NPJH90065," +
      "ULES00111,ULKS46010,ULJM05223,ULJM05362,ULES01070,ULES01071," +
      "ULUS10347",
    KernelGetSystemTimeLowEatMoreCycles:
      "ULES00608,ULUS10193",
    LimitFrameRateTo30:
      "ULUS10383,ULES01144,ULJS00180,ULJS00267,ULJM05904,NPJH50440," +
      "ULUS10021,ULES00108,ULJM05451,ULJM05616,NPUH10009,UCJS10110," +
      "UCJS18057,UCAS40314,UCKS45158,NPJG00114,ULJS00549,NPJH50691," +
      "ULJS00331,ULJS00433,NPJH50502,ULAS42300,ULES00703,ULES00750," +
      "ULUS10236,ULJM05371,ULAS42095,ULKS46136",
    LoadCLUTFromCurrentFrameOnly:
      "UCUS98606,UCES00710,NPUG80173,NPUA80013,UCUS98704,NPEG90002," +
      "SYPH04036",
    MpegAvcWarmUp:
      "ULJS00237,ULKS46238,ULJS00597,NPJH50832,ULJS19093,ULJS00351," +
      "NPJH50352,ULJS00350,ULKS46263,ULUS10563,ULES01519,ULJS19056," +
      "ULUS10563FV,ULJS19081,ULUS10088,ULES00335,ULKS46070,ULUS10107," +
      "ULJM05101,ULES00724,ULJM05320",
    MsgDialogAutoStatus:
      "ULUS10445,ULES01350",
    NearestFilteringOnFramebufferCreate:
      "ULJS00001,ULUS10001,UCKS45002,UCES00002,ULJS19002,UCKS45053," +
      "NPJH50140,ULJS00080,UCKS45032,UCES00422,UCAS40273,NPJH50366," +
      "ULUS10236,ULES00750,ULJM05242,ULJM05371,NPJH50304,ULES00703," +
      "ULAS42095",
    PersistentFramebuffers:
      "NPUZ00062,NPEZ00194,NPEZ00003,NPUZ00006",
    PixelDepthRounding:
      "NPJH50558,ULJS00456,ULJS00454,ULJS00079,ULJS19016,UCAS40110," +
      "NPJH50854,ULJS00455,ULJM05309,ULUS10410,ULES01218,ULJM08023," +
      "NPUH90023,ULES01439,ULUS10529,ULJM05493,NPJH50043,ULJM08030," +
      "ULJM91014,NPJH90002,ULJM05732,NPJH50332,ULJM91018,NPJH90062," +
      "NPJH90157,ULJM06113,NPJH50625,ULJM08069,ULJS00026,ULES00642," +
      "ULUS10298",
    ReadbackShadow:
      "UCES01250,UCAS40266,UCUS98743,UCKS45124,UCJS10104,NPJG00047," +
      "ULJS00394,ULJS19068,NPJH50518",
    ReportSmallMemstick:
      "ULUS10032,ULES00210,ULES00214,ULES00215,ULES00216,ULKS46047," +
      "ULJM05082,ULUS10062,ULES00235,ULJM05225,CPCS01043,ULES00479," +
      "ULUS10155,ULES00033,ULUS10014,ULES00126,ULJM05079,ULKS46023," +
      "ULUS10037,ULJM05314,ULUS10341,ULES01054,ULJM08022,NPJH50126," +
      "ULJM08052,ULAS42316,UCJS10002,UCJS10039,UCJS18012,ULUS10544," +
      "ULES01510,ULES00640,ULUS10186,NPUZ00016,NPEZ00096,NPEZ00444," +
      "NPEZ00469,NPUZ00292,NPEZ00470,NPUH10008,NPEH00006,ULUS10153," +
      "UCES00373,ULJS00078,UCAS40104,ULES00800,ULUS10300,ULES01063," +
      "ULUS10395,ULES01247,NPUZ00003,NPJH00015,NPEZ00093",
    RequireDefaultCPUClock:
      "UCUS98737,UCAS40323,NPHG00092,NPEG00044,NPEG00045,NPJG00120," +
      "NPUG80508,UCJS10114,UCES01401,UCES01473,NPJG90095,NPEG90035," +
      "NPUG70125,ULUS10466,ULES01376,ULJS00224,NPUH10047,ULAS42214," +
      "ULJS19054,NPJH50184,NPUG30038,NPEG00036,NPUG30040,NPEG00038," +
      "NPUG30039,NPEG00037",
    RockmanDash2SoundFix:
      "ULJM05037,ULJM05216,NPJH50181",
    ScreenLinearColors:
      "ULES00938,ULUS10317",
    SelfTextureCopyTracksDraws:
      "ULES00869,ULUS10285,ULKS46161,ULJM05281,NPJH50051,ULUS10450," +
      "ULES01352,ULJM05564,ULJM05828,NPJH50148,ULAS42189",
    SelfTextureShareCopy:
      "UCES01250,UCAS40266,UCUS98743,UCKS45124,UCJS10104,NPJG00047",
    SnapVertexXY:
      "ULES00869,ULUS10285,ULKS46161,ULJM05281,NPJH50051",
    SplitFramebufferMargin:
      "UCES00279,UCKS45041,UCUS98646,UCET00278,UCUS98670",
    TacticsOgreEliminateDebugReadback:
      "ULUS10565,ULES01500,ULJM05753,NPJH50348,ULJM06009,UCKS45164",
    TextureCLUTInShader:
      "NPJH50698,ULJS00547,UCJS10005,UCAS40009,ULUS10018,UCJS18003," +
      "ULES00291,NPJG00033",
    TruncateBilinear:
      "ULUS10450,ULES01352,ULJM05564,ULJM05828,NPJH50148,ULAS42189," +
      "ULES00869,ULUS10285,ULKS46161,ULJM05281,NPJH50051",
    VertexDepthRounding:
      "ULJM05309,ULUS10410,ULES01218,ULJM08023,NPUH90023,ULES01439," +
      "ULUS10529,ULJM05493,NPJH50043,ULJM08030,ULJM91014,NPJH90002," +
      "ULJM05732,NPJH50332,ULJM91018,NPJH90062,NPJH90157,ULJM05058," +
      "ULAS42332,ULJS00551,NPJH50713,ULJS00596,ULES01578,ULUS10598," +
      "ULES00496,ULUS10171,ULJM05178,ULJS00383,NPJH50426,ULAS42282," +
      "ULJS00378,NPJH50579,ULJS19069,ULUS10244,ULES00753,ULES00785," +
      "ULJS00242,ULES00642,ULUS10298",
  }

  // Flags with a value.
  var compat_values = {
    SpriteBorderFix: {
      ULUS10160: 0.5,
      ULES00502: 0.5,
      ULES00503: 0.5,
      ULJM05297: -0.5,
      ULJM05395: -0.5,
      ULJM05884: -0.5,
      NPJH50827: -0.5,
      ULET00417: 0.5,
      ULUS10041: 0.5,
      ULES00151: 0.5,
      ULES00182: 0.5,
      ULJM05255: 0.5,
      ULJM05359: 0.5,
      ULJM05885: 0.5,
      NPJH50825: 0.5,
      ULUX80146: 0.5,
      ULUS01826: 0.5,
      ULUS11826: 0.5,
      ULJS00097: -0.25,
      ULES00262: 0.5,
      ULUS10064: 0.5,
      ULKS46087: 0.5,
      ULJS00001: 0.5,
      ULUS10001: 0.5,
      UCKS45002: 0.5,
      UCES00002: 0.5,
      ULJS19002: 0.5,
      UCKS45053: 0.5,
      NPJH50140: 0.5,
      ULJS00080: 0.5,
      UCKS45032: 0.5,
      UCES00422: 0.5,
      UCAS40273: 0.5,
      NPJH50366: 0.5,
      ULES00530: -0.5,
      ULJS00090: -0.5,
      ULAS42086: -0.5,
      ULKS46129: -0.5,
      ULJS00206: -0.5,
      ULAS42161: -0.5,
      NPJH50038: -0.5,
      ULUS10154: -0.5,
      ULUS10495: -0.5,
      NPJH50878: -0.4,
      ULJM06376: -0.4,
      KTGSP0266: -0.4,
      ULES01407: -0.5,
      ULJS00236: -0.5,
      ULAS42208: -0.5,
      ULAS42317: -0.5,
      ULUS10518: -0.5,
      ULJS19066: -0.5,
      ULES00789: 0.5,
      ULUS10234: 0.5,
      ULAS42103: 0.5,
      ULJS00107: 0.5,
      ULKS46184: 0.5,
      ULES01392: 0.5,
      ULUS10461: 0.5,
      ULUS10559: 0.5,
      NPEH00099: 0.5,
      UCES01264: -0.25,
      ULUS10592: 0.25,
      ULJM05779: 0.25,
      NPJH90204: 0.25,
      NPEH00135: 0.25,
      NPJH50397: 0.25,
    },
  }

  var PSP_CoreParameter_compat = { flags: g_CompatFlags }

  function Compatibility_Clear() {
    var k
    for (k in g_CompatFlags) {
      if (g_CompatFlags.hasOwnProperty(k)) {
        delete g_CompatFlags[k]
      }
    }
  }

  function Compatibility_Load(gameID) {
    var k
    var id = gameID.toUpperCase()
    Compatibility_Clear()
    for (k in compat_games) {
      if (
        compat_games.hasOwnProperty(k) &&
        ("," + compat_games[k] + ",").indexOf("," + id + ",") >= 0
      ) {
        g_CompatFlags[k] = true
      }
    }
    for (k in compat_values) {
      if (
        compat_values.hasOwnProperty(k) &&
        compat_values[k].hasOwnProperty(id)
      ) {
        g_CompatFlags[k] = compat_values[k][id]
      }
    }
    // JS: Dragon Ball Z: Shin Budokai is not in compat.ini, only its sequel is.
    // Above 1x the logo of the title takes part of a row of its texture that
    // holds the rest of another picture: a dark line. This is the least that
    // keeps it out, and nothing at 1x, because it blurs the sprites a little.
    if (id === "ULUS10081") {
      g_CompatFlags.SpriteBorderFix = 0.5 - 0.5 / g_Config.iInternalResolution
    }
    if (g_CompatFlags.SelfTextureShareCopy) {
      // It can't tell where the copy is still good without this.
      g_CompatFlags.SelfTextureCopyTracksDraws = true
    }
  }

  // --- Core/System.cpp ---

  function GetBootError(type, error) {
    var T = IdentifiedFileType
    switch (type) {
      case T.ARCHIVE_RAR:
      case T.ARCHIVE_ZIP:
      case T.ARCHIVE_7Z:
        return "This is a compressed file. Take the game out of it first, and choose that."
      case T.PSP_PKG:
        return "This is a package (PKG) to install on a PSP, not a game."
      case T.PSP_PS1_PBP:
      case T.PSX_ISO:
        return "This is a PlayStation 1 game. Only PSP games can be played."
      case T.PS2_ISO:
        return "This is a PlayStation 2 game. Only PSP games can be played."
      case T.PS3_ISO:
        return "This is a PlayStation 3 game. Only PSP games can be played."
      case T.PSP_UMD_VIDEO_ISO:
        return "This is a UMD Video, a movie. Only PSP games can be played."
      case T.ERROR_IDENTIFYING:
      case T.UNKNOWN_ISO:
        return error || "This is not a PSP game, or it is damaged."
    }
    return "This is not a PSP game: it takes an ISO, CSO, PBP or PRX file."
  }

  function MountFileSystems() {
    var memstick = Memstick_CreateFileSystem()
    pspFileSystem_Mount("ms0:", memstick)
    pspFileSystem_Mount("fatms0:", memstick)
    pspFileSystem_Mount("fatms:", memstick)
    pspFileSystem_Mount("pfat0:", memstick)
    pspFileSystem_Mount("msoem0:", memstick)
    pspFileSystem_Mount("flash0:", Flash0_CreateFileSystem())
    // The settings of the console: empty, as the folder of PPSSPP.
    pspFileSystem_Mount(
      "flash1:",
      new MemoryFileSystem(FileSystemFlags_FLASH)
    )
  }

  // The settings that headless/Headless.cpp uses for its tests.
  function core_setHeadlessConfig() {
    g_Config.bEnableSound = false
    g_Config.bSkipBufferEffects = false
    g_Config.bHardwareTransform = true
    g_Config.iAnisotropyLevel = 0
    g_Config.iLanguage = 1
    g_Config.iTimeFormat = 0
    g_Config.bEncryptSave = true
    g_Config.sNickName = "shadow"
    g_Config.iTimeZoneOffset = 60
    g_Config.iDateFormat = 2
    g_Config.iButtonPreference = 1
    g_Config.iLockParentalLevel = 9
    g_Config.iMemStickSizeGB = 16
    g_Config.bEnableWlan = true
    g_Config.iPSPModel = PSP_MODEL_SLIM
    g_Config.bSkipDeadbeefFilling = false
  }

  function CPU_Init(fileLoader, type) {
    var T = IdentifiedFileType
    var hasSFO

    // Default memory settings
    g_MemorySize = RAM_NORMAL_SIZE
    g_UserPartitionSize = 0
    g_PSPModel = g_Config.iPSPModel
    g_RemasterMode = false
    g_DoubleTextureCoordinates = false
    g_RemasterHLEFonts = false

    switch (type) {
      case T.PSP_ISO:
      case T.PSP_ISO_NP:
        MountGameISO(fileLoader)
        if (LoadParamSFOFromDisc()) {
          InitMemorySizeForGame()
        }
        break
      case T.PSP_PBP:
        hasSFO = LoadParamSFOFromPBP(fileLoader)
        if (hasSFO && g_paramSFORaw.GetValueString("DISC_ID") === "MSTKUPDATE") {
          throw new Error("This is a system update of the PSP, not a game.")
        }
        if (hasSFO) {
          InitMemorySizeForGame()
        }
        // Homebrew for the PSP-2000 may use the memory from 0x0A000000 on
        // without asking for it: it is there, out of the user partition.
        if (
          (!hasSFO || g_paramSFORaw.GetValueString("CATEGORY") === "MG") &&
          g_PSPModel !== PSP_MODEL_FAT &&
          g_MemorySize === RAM_NORMAL_SIZE
        ) {
          g_MemorySize = RAM_DOUBLE_SIZE
          g_UserPartitionSize = RAM_NORMAL_SIZE
        }
        break
      case T.PSP_ELF:
        if (g_PSPModel !== PSP_MODEL_FAT) {
          g_MemorySize = RAM_DOUBLE_SIZE
        }
        break
    }

    INFO_LOG(
      "Loader",
      "%s : %s",
      g_paramSFO.GetValueString("DISC_ID"),
      g_paramSFO.GetValueString("TITLE")
    )
    Compatibility_Load(g_paramSFO.GetDiscID())

    Memory_Init()
    mips_InitRegisters()
    mips_ClearJitCache()
    CoreTiming_Init()
    HLEInit()
    MountFileSystems()

    if (type === T.PSP_ISO || type === T.PSP_ISO_NP) {
      pspFileSystem_SetStartingDirectory("disc0:/PSP_GAME/USRDIR")
      Load_PSP_ISO()
    } else {
      Load_PSP_ELF_PBP(fileLoader)
    }
  }

  function CPU_Shutdown() {
    __KernelShutdown()
    HLEShutdown()
    CoreTiming_Shutdown()
    pspFileSystem_Shutdown()
    mips_ClearJitCache()
  }

  // Boots a game or program: { name, data: ArrayBuffer, headless, output:
  // function (text), hostFile: function (name) }. output gets what programs
  // print. hostFile returns the bytes of a file of the folder of the program,
  // or null. warning, function (text), gets what the user should know while the
  // game goes on. Throws an Error with a message for the user.
  function PSP_Init(opts) {
    var fileLoader
    var identified
    if (core_booted) {
      PSP_Shutdown()
    }
    core_output = opts.output || null
    core_hostFile = opts.hostFile || null
    core_warning = opts.warning || null
    core_errorText = ""
    core_blockCount = 0
    core_frameOpen = false
    g_CoreParameter.headLess = !!opts.headless
    g_CoreParameter.fileToStart = opts.name || "EBOOT.PBP"
    if (opts.headless) {
      core_setHeadlessConfig()
    }
    g_paramSFO = new ParamSFOData()
    g_paramSFORaw = new ParamSFOData()

    fileLoader = new FileLoader(g_CoreParameter.fileToStart, opts.data)
    identified = Identify_File(fileLoader)
    g_CoreParameter.fileType = identified.type
    if (
      identified.type < IdentifiedFileType.PSP_PBP ||
      identified.type > IdentifiedFileType.PSP_ISO_NP
    ) {
      throw new Error(GetBootError(identified.type, identified.error))
    }

    core_booted = true
    try {
      CPU_Init(fileLoader, identified.type)
      GPU_Init()
    } catch (e) {
      PSP_Shutdown()
      throw e
    }
    coreState = CORE_RUNNING_CPU
  }

  function PSP_Shutdown() {
    if (!core_booted) {
      return
    }
    core_booted = false
    Core_Stop()
    CPU_Shutdown()
    GPU_Shutdown()
    g_paramSFO.Clear()
    g_paramSFORaw.Clear()
  }

  // --- Core/Core.cpp ---

  function Core_SendDebugOutput(text) {
    if (core_output) {
      core_output(text)
    }
  }

  // Something that is wrong but does not stop the game, for the user.
  function Core_Warning(text) {
    WARN_LOG("Loader", "%s", text)
    if (core_warning) {
      core_warning(text)
    }
  }

  function Core_Stop() {
    coreState = CORE_POWERDOWN
  }

  function Core_UpdateState(newState) {
    coreState = newState
  }

  function Core_IsActive() {
    return coreState === CORE_RUNNING_CPU || coreState === CORE_NEXTFRAME
  }

  function Core_ReenterDispatcher() {
    if (coreState === CORE_RUNNING_CPU) {
      // Core_RunLoopUntil goes back to CORE_RUNNING_CPU.
      coreState = CORE_REENTER_DISPATCH
    }
  }

  // JS: for what the browser only does later. The CPU stops after the current
  // instruction, and Core_RunFor returns at once until the unblock.
  function Core_Block() {
    core_blockCount++
    Core_ReenterDispatcher()
  }

  function Core_Unblock() {
    if (core_blockCount > 0) {
      core_blockCount--
    }
  }

  function Core_IsBlocked() {
    return core_blockCount > 0
  }

  function Core_RunLoopUntil(globalticks) {
    while (true) {
      switch (coreState) {
        case CORE_RUNNING_CPU:
          if (core_blockCount > 0) {
            return
          }
          mips_RunLoopUntil(globalticks)
          if (coreState === CORE_RUNNING_CPU) {
            // Still running: it got to the end.
            coreState = CORE_NEXTFRAME
          } else if (coreState === CORE_REENTER_DISPATCH) {
            coreState = CORE_RUNNING_CPU
          }
          break
        case CORE_RUNNING_GE:
          gpu_ProcessDLQueue()
          hleFinishSyscallAfterGe()
          if (coreState === CORE_RUNNING_GE) {
            coreState = preGeCoreState
          }
          break
        case CORE_REENTER_DISPATCH:
          coreState = CORE_RUNNING_CPU
          break
        default:
          return
      }
    }
  }

  // Only from the functions of gpu_X (called by those of sceGe).
  function Core_SwitchToGe() {
    preGeCoreState = coreState
    coreState = CORE_RUNNING_GE
  }

  // The display calls it at the vblank.
  function Core_NextFrame() {
    if (
      coreState === CORE_RUNNING_CPU ||
      coreState === CORE_REENTER_DISPATCH
    ) {
      coreState = CORE_NEXTFRAME
      return true
    }
    return false
  }

  // Runs that many emulated microseconds, or fewer if the state changes.
  function Core_RunFor(us) {
    var end = CoreTiming_GetTicks() + usToCycles(us)
    if (coreState === CORE_NEXTFRAME) {
      coreState = CORE_RUNNING_CPU
    }
    while (
      coreState === CORE_RUNNING_CPU &&
      core_blockCount === 0 &&
      CoreTiming_GetTicks() < end
    ) {
      Core_RunLoopUntil(end)
      if (coreState === CORE_NEXTFRAME) {
        core_endHostFrame()
        coreState = CORE_RUNNING_CPU
      }
    }
  }

  // Runs to the next vblank and shows the picture. Returns false when it did
  // not get there (Core_Block): the next call goes on with the same frame.
  function Core_RunFrame() {
    if (coreState === CORE_NEXTFRAME) {
      coreState = CORE_RUNNING_CPU
    }
    if (coreState === CORE_POWERDOWN || coreState === CORE_RUNTIME_ERROR) {
      return false
    }
    if (!core_frameOpen) {
      core_frameOpen = true
      gpu_BeginHostFrame()
    }
    Core_RunLoopUntil(CoreTiming_GetTicks() + usToCycles(1000000 / 10))
    if (coreState === CORE_RUNNING_CPU) {
      return false
    }
    core_endHostFrame()
    return true
  }

  // Closes the frame that Core_RunFrame opened: one gpu_BeginHostFrame, one
  // gpu_EndHostFrame. The picture is only shown when there is a new one: one
  // skipped or half drawn would flicker, and the canvas keeps the last one
  // while nothing draws on it.
  function core_endHostFrame() {
    if (core_frameOpen) {
      core_frameOpen = false
      gpu_EndHostFrame()
      if (__DisplayTakePicture()) {
        gpu_CopyDisplayToOutput()
      }
    }
  }

  // --- Errors of the program: they stop the emulation ---

  var EXCEPTION_JUMP = "CPU Jump"
  var EXCEPTION_THREAD = "Thread switch"
  var EXCEPTION_PERM = "Kernel permission"
  var EXCEPTION_ILLEGAL = "Illegal instruction"

  function core_fail(text) {
    if (!core_errorText) {
      core_errorText = text
    }
    ERROR_LOG("CPU", "%s", text)
    Core_SendDebugOutput(text + "\n")
    coreState = CORE_RUNTIME_ERROR
  }

  // address is not pc for a jump: pc is that of the jump.
  function Core_ExecException(address, pc, type) {
    core_fail(
      type + ": address " + hex8(address) + ", PC " + hex8(pc) + ", RA " +
        hex8(R[MIPS_REG_RA])
    )
  }

  // JS: a bad access reads 0 (memmap.js) as with "ignore bad memory accesses",
  // the default of PPSSPP. For the parts that notice one.
  function Core_MemoryException(address, accessSize, pc) {
    WARN_LOG(
      "MemMap",
      "Bad memory access at %08x (%d bytes), PC %08x",
      address,
      accessSize,
      pc
    )
  }

  // The "break" instruction: only the tests stop on it.
  function Core_BreakException(pc) {
    if (g_CoreParameter.headLess) {
      core_fail("Break instruction at " + hex8(pc))
    } else {
      WARN_LOG("CPU", "Ignored a break instruction at %08x", pc)
    }
  }

  function Core_HLEError(message) {
    core_fail("HLE error: " + message)
  }
