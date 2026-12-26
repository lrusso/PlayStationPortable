  // Core/Dialog/SavedataParam.cpp and Core/Dialog/PSPSaveDialog.cpp: the saves
  // of the games in ms0:/PSP/SAVEDATA, and the dialog that shows them.
  //
  // JS: the request (SceUtilitySavedataParam) is a copy of its bytes, { U8, S32 },
  // read by the offsets of the struct. There are no threads: what the C++ does
  // in its IO thread is done at once in StartIOThread, and its results are still
  // taken by FinishIO in the next Update. The messages that PPSSPP shows over the
  // game (old or bad saves, no space) go to the log, and the time since the last
  // save, for its menu, is left out.

  var ICON0_FILENAME = "ICON0.PNG"
  var ICON1_FILENAME = "ICON1.PMF"
  var PIC1_FILENAME = "PIC1.PNG"
  var SND0_FILENAME = "SND0.AT3"
  var SFO_FILENAME = "PARAM.SFO"

  // struct SaveSFOFileListEntry: filename[13], hash[16], pad[3]
  var savedata_ENTRY_SIZE = 32
  var savedata_ENTRY_hash = 13
  var FILE_LIST_COUNT_MAX = 99
  var FILE_LIST_TOTAL_SIZE = savedata_ENTRY_SIZE * FILE_LIST_COUNT_MAX

  var savePath = "ms0:/PSP/SAVEDATA/"

  // enum SceUtilitySavedataType
  var SCE_UTILITY_SAVEDATA_TYPE_AUTOLOAD = 0
  var SCE_UTILITY_SAVEDATA_TYPE_AUTOSAVE = 1
  var SCE_UTILITY_SAVEDATA_TYPE_LOAD = 2
  var SCE_UTILITY_SAVEDATA_TYPE_SAVE = 3
  var SCE_UTILITY_SAVEDATA_TYPE_LISTLOAD = 4
  var SCE_UTILITY_SAVEDATA_TYPE_LISTSAVE = 5
  var SCE_UTILITY_SAVEDATA_TYPE_LISTDELETE = 6
  var SCE_UTILITY_SAVEDATA_TYPE_LISTALLDELETE = 7
  var SCE_UTILITY_SAVEDATA_TYPE_SIZES = 8
  var SCE_UTILITY_SAVEDATA_TYPE_AUTODELETE = 9
  var SCE_UTILITY_SAVEDATA_TYPE_DELETE = 10
  var SCE_UTILITY_SAVEDATA_TYPE_LIST = 11
  var SCE_UTILITY_SAVEDATA_TYPE_FILES = 12
  var SCE_UTILITY_SAVEDATA_TYPE_MAKEDATASECURE = 13
  var SCE_UTILITY_SAVEDATA_TYPE_MAKEDATA = 14
  var SCE_UTILITY_SAVEDATA_TYPE_READDATASECURE = 15
  var SCE_UTILITY_SAVEDATA_TYPE_READDATA = 16
  var SCE_UTILITY_SAVEDATA_TYPE_WRITEDATASECURE = 17
  var SCE_UTILITY_SAVEDATA_TYPE_WRITEDATA = 18
  var SCE_UTILITY_SAVEDATA_TYPE_ERASESECURE = 19
  var SCE_UTILITY_SAVEDATA_TYPE_ERASE = 20
  var SCE_UTILITY_SAVEDATA_TYPE_DELETEDATA = 21
  var SCE_UTILITY_SAVEDATA_TYPE_GETSIZE = 22

  var utilitySavedataTypeNames = [
    "AUTOLOAD",
    "AUTOSAVE",
    "LOAD",
    "SAVE",
    "LISTLOAD",
    "LISTSAVE",
    "LISTDELETE",
    "LISTALLDELETE",
    "SIZES",
    "AUTODELETE",
    "DELETE",
    "LIST",
    "FILES",
    "MAKEDATASECURE",
    "MAKEDATA",
    "READDATASECURE",
    "READDATA",
    "WRITEDATASECURE",
    "WRITEDATA",
    "ERASESECURE",
    "ERASE",
    "DELETEDATA",
    "GETSIZE",
  ]

  // enum SceUtilitySavedataFocus
  var SCE_UTILITY_SAVEDATA_FOCUS_NAME = 0 // specified by saveName[]
  var SCE_UTILITY_SAVEDATA_FOCUS_FIRSTLIST = 1 // first listed
  var SCE_UTILITY_SAVEDATA_FOCUS_LASTLIST = 2 // last listed
  var SCE_UTILITY_SAVEDATA_FOCUS_LATEST = 3 // latest by modification date
  var SCE_UTILITY_SAVEDATA_FOCUS_OLDEST = 4 // oldest by modification date
  var SCE_UTILITY_SAVEDATA_FOCUS_FIRSTDATA = 5 // first non-empty
  var SCE_UTILITY_SAVEDATA_FOCUS_LASTDATA = 6 // last non-empty
  var SCE_UTILITY_SAVEDATA_FOCUS_FIRSTEMPTY = 7 // first empty
  var SCE_UTILITY_SAVEDATA_FOCUS_LASTEMPTY = 8 // last empty

  // struct SceUtilitySavedataParam: the offsets of the strings and the bytes...
  var SAVEDATA_PARAM_SIZE = 1536
  var SAVEDATA_gameName = 60 // [13]
  var SAVEDATA_saveName = 76 // [20]
  var SAVEDATA_fileName = 100 // [13]
  var SAVEDATA_title = 128 // [0x80]
  var SAVEDATA_savedataTitle = 256 // [0x80]
  var SAVEDATA_detail = 384 // [0x400]
  var SAVEDATA_parentalLevel = 1408
  var SAVEDATA_key = 1500 // [16]

  // ...and the indexes of the words.
  var SAVEDATA_mode = 12
  var SAVEDATA_bind = 13
  var SAVEDATA_saveNameList = 24
  var SAVEDATA_dataBuf = 29
  var SAVEDATA_dataBufSize = 30
  var SAVEDATA_dataSize = 31
  // PspUtilitySavedataFileData: buf, bufSize, size, unknown
  var SAVEDATA_icon0FileData = 353
  var SAVEDATA_icon1FileData = 357
  var SAVEDATA_pic1FileData = 361
  var SAVEDATA_snd0FileData = 365
  var SAVEDATA_newData = 369
  var SAVEDATA_focus = 370
  var SAVEDATA_msFree = 372
  var SAVEDATA_msData = 373
  var SAVEDATA_utilityData = 374
  var SAVEDATA_secureVersion = 379
  var SAVEDATA_idList = 381
  var SAVEDATA_fileList = 382
  var SAVEDATA_sizeInfo = 383

  function getSizeNormalized(size) {
    var sizeCluster = MemoryStick_SectorSize()
    return Math.floor((size + sizeCluster - 1) / sizeCluster) * sizeCluster
  }

  // strncpy: the rest is zeroed, and no 0 if it doesn't fit.
  function savedata_StrNCpy(bytes, offset, text, size) {
    var source = utf8Encode(text)
    var i
    for (i = 0; i < size; i++) {
      bytes[offset + i] = i < source.length ? source[i] : 0
    }
  }

  function savedata_StrNCpyTo(address, text, size) {
    savedata_StrNCpy(Memory_GetBytes(address, size), 0, text, size)
  }

  // truncate_cpy: always with its 0, and what comes after it stays.
  function savedata_TruncateCpyTo(address, text, size) {
    var source = utf8Encode(text)
    var length = Math.min(source.length, size - 1)
    Memory_MemcpyFrom(address, source.subarray(0, length))
    Memory_Write_U8(0, address + length)
  }

  // A string of the file, cut to the size of its field in the struct.
  function savedata_StringFromSFO(sfoFile, name, size) {
    var bytes = utf8Encode(sfoFile.GetValueString(name))
    return bytes.length < size
      ? sfoFile.GetValueString(name)
      : utf8Decode(bytes, 0, size - 1)
  }

  // Reads up to size bytes to memory: how many, or 0.
  function ReadPSPFile(filename, address, size) {
    var handle = pspFileSystem_OpenFile(
      filename,
      FILEACCESS_READ | FILEACCESS_PPSSPP_QUIET
    )
    var result
    if (handle < 0) {
      return 0
    }
    result = pspFileSystem_ReadFile(handle, address, size)
    pspFileSystem_CloseFile(handle)
    return result
  }

  function WritePSPFile(filename, data, dataSize) {
    var handle = pspFileSystem_OpenFile(
      filename,
      FILEACCESS_WRITE | FILEACCESS_CREATE | FILEACCESS_TRUNCATE
    )
    var result
    if (handle < 0) {
      return false
    }
    result = pspFileSystem_WriteFile(handle, data, dataSize)
    pspFileSystem_CloseFile(handle)
    return result === dataSize
  }

  function FileFromListing(listing, filename) {
    var info
    var i
    for (i = 0; i < listing.length; i++) {
      if (listing[i].name === filename) {
        return listing[i]
      }
    }
    info = new PSPFileInfo()
    info.name = filename
    return info
  }

  function PSPMatch(text, regexp) {
    if (!text && !regexp) {
      return true
    }
    if (regexp === "*") {
      return true
    }
    if (!text || !regexp) {
      return false
    }
    if (regexp === "?" && text.length === 1) {
      return true
    }
    if (text === regexp) {
      return true
    }
    if (regexp.charAt(0) === "*") {
      return (
        PSPMatch(text.slice(1), regexp.slice(1)) ||
        PSPMatch(text.slice(1), regexp)
      )
    }
    if (regexp.charAt(0) === "?" || regexp.charAt(0) === text.charAt(0)) {
      return PSPMatch(text.slice(1), regexp.slice(1))
    }
    return false
  }

  function savedata_Align16(address) {
    return (address + 15) & ~15
  }

  function GetSDKMainVersion(sdkVersion) {
    if (sdkVersion > 0x0307ffff) {
      return 6
    }
    if (sdkVersion > 0x0300ffff) {
      return 5
    }
    if (sdkVersion > 0x0206ffff) {
      return 4
    }
    if (sdkVersion > 0x0205ffff) {
      return 3
    }
    if (sdkVersion >= 0x02000000) {
      return 2
    }
    if (sdkVersion >= 0x01000000) {
      return 1
    }
    return 0
  }

  // Whether a name has a ".." that would leave the folder of the saves.
  function savedata_HasParentDir(name) {
    return /(^|[\/\\])\.\.([\/\\]|$)/.test(name)
  }

  // ConvertTmToPspDateTime, to a ScePspDateTime in memory.
  function savedata_WriteDateTime(address, tm) {
    Memory_Write_U16(tm.tm_year + 1900, address)
    Memory_Write_U16(tm.tm_mon + 1, address + 2)
    Memory_Write_U16(tm.tm_mday, address + 4)
    Memory_Write_U16(tm.tm_hour, address + 6)
    Memory_Write_U16(tm.tm_min, address + 8)
    Memory_Write_U16(tm.tm_sec, address + 10)
    Memory_Write_U32(0, address + 12)
  }

  // The times of an entry with what a FAT volume keeps of them, as
  // RoundToFATDateTimes does (pspautotests utility/savedata/listtimes): no
  // microseconds, the modification to two seconds, and the access as a date.
  function savedata_WriteTimes(ctimeAddr, atimeAddr, mtimeAddr, info) {
    var noTime = {
      tm_year: 0,
      tm_mon: 0,
      tm_mday: 0,
      tm_hour: 0,
      tm_min: 0,
      tm_sec: 0,
    }
    savedata_WriteDateTime(
      ctimeAddr,
      g_CompatFlags.FileCreatedTimeHack ? noTime : info.ctime
    )
    savedata_WriteDateTime(atimeAddr, info.atime)
    Memory_Write_U16(0, atimeAddr + 6)
    Memory_Write_U16(0, atimeAddr + 8)
    Memory_Write_U16(0, atimeAddr + 10)
    savedata_WriteDateTime(mtimeAddr, info.mtime)
    Memory_Write_U16(info.mtime.tm_sec & ~1, mtimeAddr + 10)
  }

  function SaveFileInfo() {
    this.size = 0
    this.saveName = ""
    this.saveDir = ""
    this.idx = 0
    this.broken = false

    this.title = "" // [128]
    this.saveTitle = "" // [128]
    this.saveDetail = "" // [1024]

    this.modif_time = new PSPFileInfo().mtime

    this.texture = null
  }

  function SavedataParam() {
    this.pspParam = null
    this.selectedSave = 0
    this.saveDataList = null
    this.noSaveIcon = null
    this.saveDataListCount = 0
    this.saveNameListDataCount = 0
    this.ignoreTextures_ = false
    this.sfoCache_ = {} // "$" + path: ParamSFOData, or null if there is none
  }

  function SavedataParam_Init() {
    // If the folder already exists, this is a no-op.
    pspFileSystem_MkDir(savePath)
  }

  SavedataParam.prototype.SetIgnoreTextures = function (state) {
    this.ignoreTextures_ = state
  }

  SavedataParam.prototype.GetSaveDirName = function (param, saveId) {
    if (!param) {
      return ""
    }
    if (saveId >= 0 && this.saveNameListDataCount > 0) {
      // if user selection, use it
      return this.GetFilename(saveId)
    }
    return this.GetSaveName(param)
  }

  // GetSaveDir(param, saveDirName)
  SavedataParam.prototype.GetSaveDirOf = function (param, saveDirName) {
    if (!param) {
      return ""
    }
    return this.GetGameName(param) + saveDirName
  }

  SavedataParam.prototype.GetSaveFilePath = function (param, saveDir) {
    if (!param || !saveDir) {
      return ""
    }
    return savePath + saveDir
  }

  SavedataParam.prototype.GetGameName = function (param) {
    return dialog_FixedString(param.U8, SAVEDATA_gameName, 13)
  }

  SavedataParam.prototype.GetSaveName = function (param) {
    var saveName = dialog_FixedString(param.U8, SAVEDATA_saveName, 20)
    return saveName === "<>" ? "" : saveName
  }

  SavedataParam.prototype.GetFileName = function (param) {
    return dialog_FixedString(param.U8, SAVEDATA_fileName, 13)
  }

  SavedataParam.prototype.GetKey = function (param) {
    var output = ""
    var i
    if (this.HasKey(param)) {
      for (i = 0; i < 16; i++) {
        output += (256 + param.U8[SAVEDATA_key + i])
          .toString(16)
          .slice(1)
          .toUpperCase()
      }
    }
    return output
  }

  SavedataParam.prototype.HasKey = function (param) {
    var i
    for (i = 0; i < 16; i++) {
      if (param.U8[SAVEDATA_key + i] !== 0) {
        return true
      }
    }
    return false
  }

  SavedataParam.prototype.Delete = function (param, saveDir) {
    var dirPath
    if (!param) {
      return false
    }

    // Sanity check, preventing full delete of savedata/ in MGS PW demo (!)
    if (
      !this.GetGameName(param) &&
      param.S32[SAVEDATA_mode] !== SCE_UTILITY_SAVEDATA_TYPE_LISTALLDELETE
    ) {
      ERROR_LOG(
        "sceUtility",
        "Bad param with gameName empty - cannot delete save directory"
      )
      return false
    }

    dirPath = this.GetSaveFilePath(param, saveDir)
    if (!dirPath) {
      ERROR_LOG(
        "sceUtility",
        "GetSaveFilePath (%s) returned empty - cannot delete save directory. Might already be deleted?",
        this.GetGameName(param)
      )
      return false
    }

    if (!pspFileSystem_GetFileInfo(dirPath).exists) {
      return false
    }

    this.ClearSFOCache()
    pspFileSystem_RmDir(dirPath)
    return true
  }

  SavedataParam.prototype.DeleteData = function (param) {
    var subFolder
    var fileName
    var dirPath
    var filePath
    var sfoPath
    var sfoFile
    var fileList
    var sfoData
    var i
    if (!param) {
      return SCE_UTILITY_SAVEDATA_ERROR_RW_FILE_NOT_FOUND
    }

    subFolder = this.GetGameName(param) + this.GetSaveName(param)
    fileName = this.GetFileName(param)
    dirPath = savePath + subFolder
    filePath = dirPath + "/" + fileName
    sfoPath = dirPath + "/" + SFO_FILENAME

    if (!pspFileSystem_GetFileInfo(dirPath).exists) {
      return SCE_UTILITY_SAVEDATA_ERROR_RW_NO_DATA
    }

    if (!pspFileSystem_GetFileInfo(sfoPath).exists) {
      return SCE_UTILITY_SAVEDATA_ERROR_RW_DATA_BROKEN
    }

    if (fileName && !pspFileSystem_GetFileInfo(filePath).exists) {
      return SCE_UTILITY_SAVEDATA_ERROR_RW_FILE_NOT_FOUND
    }

    if (!fileName) {
      return 0
    }

    if (!subFolder) {
      ERROR_LOG(
        "sceUtility",
        "Bad subfolder, ignoring delete of %s",
        filePath
      )
      return 0
    }

    this.ClearSFOCache()
    pspFileSystem_RemoveFile(filePath)

    // Update PARAM.SFO to remove the file, if it was in the list.
    sfoFile = this.LoadCachedSFO(sfoPath)
    if (sfoFile) {
      // Note: do not update values such as TITLE in this operation.
      fileList = sfoFile.GetValueData("SAVEDATA_FILE_LIST")
      for (
        i = 0;
        fileList && i + savedata_ENTRY_SIZE <= fileList.length;
        i += savedata_ENTRY_SIZE
      ) {
        if (dialog_FixedString(fileList, i, 13) !== fileName) {
          continue
        }
        fileList = new Uint8Array(fileList)
        fillArray(fileList, 0, i, i + 29)
        sfoFile.SetValue(
          "SAVEDATA_FILE_LIST",
          fileList,
          fileList.length,
          FILE_LIST_TOTAL_SIZE
        )
        sfoData = sfoFile.WriteSFO()

        this.ClearSFOCache()
        WritePSPFile(sfoPath, sfoData, sfoData.length)
        break
      }
    }

    return 0
  }

  // Whether a PspUtilitySavedataFileData is right: index is that of its buf.
  function savedata_ValidateSize(param, index) {
    var buf = param.S32[index]
    var bufSize = param.S32[index + 1] >>> 0
    var size = param.S32[index + 2] >>> 0
    if (!Memory_IsValidAddress(buf)) {
      return true
    }
    if (bufSize < size) {
      ERROR_LOG(
        "sceUtility",
        "Savedata subdata buffer overflow: %d / %d",
        size,
        bufSize
      )
      return false
    }
    if (!Memory_IsValidRange(buf, size)) {
      ERROR_LOG(
        "sceUtility",
        "Savedata subdata buffer %08x (%d bytes) isn't all in memory",
        buf,
        size
      )
      return false
    }
    return true
  }

  // Encrypts the data of a save: { result, data, size, hash }, where data is null
  // if it couldn't.
  SavedataParam.prototype.EncryptSave_ = function (param) {
    var dataBuf = param.S32[SAVEDATA_dataBuf]
    var dataBufSize = param.S32[SAVEDATA_dataBufSize] >>> 0
    var out = { result: 0, data: null, size: 0, hash: new Uint8Array(16) }
    var sizes = { dataLen: param.S32[SAVEDATA_dataSize], alignedLen: 0 }
    var cryptedData
    var decryptMode
    var hasKey
    if (sizes.dataLen === 0 || sizes.dataLen >>> 0 > dataBufSize) {
      ERROR_LOG("sceUtility", "Bad cryptedSize %d", sizes.dataLen)
      // fallback, should never use this
      sizes.dataLen = Math.min(
        Memory_ValidSize(dataBuf, dataBufSize),
        0x7ffffff0
      )
    }

    sizes.alignedLen = savedata_Align16(sizes.dataLen)
    cryptedData = new Uint8Array(sizes.alignedLen + 0x10)
    cryptedData.set(Memory_GetBytes(dataBuf, sizes.dataLen))
    // EncryptData will do a memmove to make room for the key in front.
    // Technically we could just copy it into place here to avoid that.

    decryptMode = this.DetermineCryptMode(param)
    hasKey = decryptMode > 1
    if (hasKey && !this.HasKey(param)) {
      out.result = SCE_UTILITY_SAVEDATA_ERROR_SAVE_PARAM
      return out
    }

    if (
      this.EncryptData(
        decryptMode,
        cryptedData,
        sizes,
        out.hash,
        hasKey ? param.U8.subarray(SAVEDATA_key, SAVEDATA_key + 16) : null
      ) !== 0
    ) {
      ERROR_LOG(
        "sceUtility",
        "Save encryption failed. This save won't work on real PSP"
      )
      return out
    }
    out.data = cryptedData
    out.size = sizes.dataLen
    return out
  }

  // Saves the file of index (that of its buf) of the request, if it has one.
  function savedata_WriteFileData(param, index, path, evenEmpty) {
    var buf = param.S32[index]
    var size = param.S32[index + 2] >>> 0
    if (Memory_IsValidAddress(buf) && (evenEmpty || size > 0)) {
      WritePSPFile(path, Memory_GetBytes(buf, size), size)
    }
  }

  SavedataParam.prototype.Save = function (param, saveDirName, secureMode) {
    var dataBuf
    var dataSize
    var dataBufSize
    var secureVersion
    var hasData
    var dirPath
    var sfopath
    var sfoFile
    var sfoData
    var paddedData
    var crypted = null
    var cryptedHash = new Uint8Array(16)
    var subWrite
    var wasCrypted
    var fileList
    var updatedList
    var fileName
    var filePath
    var listName
    var saveSize
    var data
    var offset
    var i
    if (secureMode === undefined) {
      secureMode = true
    }
    if (!param) {
      return SCE_UTILITY_SAVEDATA_ERROR_SAVE_MS_NOSPACE
    }
    dataBuf = param.S32[SAVEDATA_dataBuf]
    dataSize = param.S32[SAVEDATA_dataSize] >>> 0
    dataBufSize = param.S32[SAVEDATA_dataBufSize] >>> 0
    secureVersion = param.S32[SAVEDATA_secureVersion]
    hasData = Memory_IsValidAddress(dataBuf)
    if (dataSize > dataBufSize) {
      ERROR_LOG(
        "sceUtility",
        "Savedata buffer overflow: %d / %d",
        dataSize,
        dataBufSize
      )
      return SCE_UTILITY_SAVEDATA_ERROR_RW_BAD_PARAMS
    }
    // Everything below reads these buffers by their sizes, so they have to be in
    // memory.
    if (
      hasData &&
      (dataSize > 0x7ffffff0 || !Memory_IsValidRange(dataBuf, dataSize))
    ) {
      ERROR_LOG(
        "sceUtility",
        "Savedata buffer %08x (%d bytes) isn't all in memory",
        dataBuf,
        dataSize
      )
      return SCE_UTILITY_SAVEDATA_ERROR_RW_BAD_PARAMS
    }
    if (
      !savedata_ValidateSize(param, SAVEDATA_icon0FileData) ||
      !savedata_ValidateSize(param, SAVEDATA_icon1FileData) ||
      !savedata_ValidateSize(param, SAVEDATA_pic1FileData) ||
      !savedata_ValidateSize(param, SAVEDATA_snd0FileData)
    ) {
      return SCE_UTILITY_SAVEDATA_ERROR_RW_BAD_PARAMS
    }

    if (secureVersion >>> 0 > 3) {
      ERROR_LOG(
        "sceUtility",
        "Savedata version requested on save: %d",
        secureVersion
      )
      return SCE_UTILITY_SAVEDATA_ERROR_SAVE_PARAM
    } else if (secureMode && this.MissingRequiredKey(param)) {
      ERROR_LOG(
        "sceUtility",
        "Savedata version with missing key on save: %d",
        secureVersion
      )
      return SCE_UTILITY_SAVEDATA_ERROR_SAVE_PARAM
    } else if (secureVersion !== 0) {
      INFO_LOG(
        "sceUtility",
        "Savedata version requested on save: %d",
        secureVersion
      )
    }

    dirPath = this.GetSaveFilePath(
      param,
      this.GetSaveDirOf(param, saveDirName)
    )

    if (!pspFileSystem_GetFileInfo(dirPath).exists) {
      if (!pspFileSystem_MkDir(dirPath)) {
        ERROR_LOG(
          "sceUtility",
          "Unable to write savedata, disk may be full"
        )
      }
    }

    // Encrypt save.
    // TODO: Is this the correct difference between MAKEDATA and MAKEDATASECURE?
    if (hasData && g_Config.bEncryptSave && secureMode) {
      crypted = this.EncryptSave_(param)
      if (crypted.result !== 0) {
        return crypted.result
      }
      cryptedHash = crypted.hash
      if (!crypted.data) {
        crypted = null
      }
    }

    // SAVE PARAM.SFO
    sfopath = dirPath + "/" + SFO_FILENAME
    sfoFile = this.LoadCachedSFO(sfopath, true)

    // This was added in #18430, see below.
    subWrite =
      param.S32[SAVEDATA_mode] === SCE_UTILITY_SAVEDATA_TYPE_WRITEDATASECURE ||
      param.S32[SAVEDATA_mode] === SCE_UTILITY_SAVEDATA_TYPE_WRITEDATA
    wasCrypted = this.GetSaveCryptMode(param, saveDirName) !== 0

    // Update values. NOTE! #18430 made this conditional on !subWrite, but this is
    // not correct, as it causes #18687. So now we do a hacky trick and just check
    // for a valid title before we proceed with updating the sfoFile.
    if (param.U8[SAVEDATA_title] !== 0) {
      sfoFile.SetValue(
        "TITLE",
        dialog_FixedString(param.U8, SAVEDATA_title, 128),
        128
      )
      sfoFile.SetValue(
        "SAVEDATA_TITLE",
        dialog_FixedString(param.U8, SAVEDATA_savedataTitle, 128),
        128
      )
      sfoFile.SetValue(
        "SAVEDATA_DETAIL",
        dialog_FixedString(param.U8, SAVEDATA_detail, 1024),
        1024
      )
      sfoFile.SetValue("PARENTAL_LEVEL", param.U8[SAVEDATA_parentalLevel], 4)
      sfoFile.SetValue("CATEGORY", "MS", 4)
      sfoFile.SetValue(
        "SAVEDATA_DIRECTORY",
        this.GetSaveDirOf(param, saveDirName),
        64
      )
    }

    // Always write and update the file list.
    // For each file, 13 bytes for filename, 16 bytes for file hash (0 in PPSSPP),
    // 3 byte for padding
    fileList = sfoFile.GetValueData("SAVEDATA_FILE_LIST")
    updatedList = new Uint8Array(FILE_LIST_TOTAL_SIZE)
    if (fileList) {
      updatedList.set(fileList.subarray(0, FILE_LIST_TOTAL_SIZE))
    }
    fileName = this.GetFileName(param)
    // Leave a hash there and unchanged if it was already there.
    if (secureMode && hasData) {
      for (i = 0; i < FILE_LIST_TOTAL_SIZE; i += savedata_ENTRY_SIZE) {
        listName = dialog_FixedString(updatedList, i, 13)
        if (listName && listName !== fileName) {
          continue
        }

        // JS: as its snprintf, with a 0 at the end.
        savedata_StrNCpy(updatedList, i, fileName, 12)
        updatedList[i + 12] = 0
        updatedList.set(cryptedHash, i + savedata_ENTRY_hash)
        break
      }
    }

    sfoFile.SetValue(
      "SAVEDATA_FILE_LIST",
      updatedList,
      FILE_LIST_TOTAL_SIZE,
      FILE_LIST_TOTAL_SIZE
    )

    // Init param with 0. This will be used to detect crypted save or not on
    // loading
    sfoFile.SetValue("SAVEDATA_PARAMS", new Uint8Array(128), 128, 128)

    sfoData = sfoFile.WriteSFO()

    // Calc SFO hash for PSP.
    if (crypted || (subWrite && wasCrypted)) {
      offset = ParamSFOData_GetDataOffset(sfoData, "SAVEDATA_PARAMS")
      if (offset >= 0) {
        paddedData = new Uint8Array(savedata_Align16(sfoData.length))
        paddedData.set(sfoData)
        this.UpdateHash(
          paddedData,
          sfoData.length,
          offset,
          this.DetermineCryptMode(param)
        )
        sfoData = paddedData.subarray(0, sfoData.length)
      }
    }

    this.ClearSFOCache()
    WritePSPFile(sfopath, sfoData, sfoData.length)

    // Can launch save without save data in mode 13
    if (hasData) {
      filePath = dirPath + "/" + fileName
      if (!crypted) {
        // Save decrypted data
        saveSize = dataSize
        if (saveSize === 0 || saveSize > dataBufSize) {
          // fallback, should never use this
          saveSize = Memory_ValidSize(dataBuf, dataBufSize)
        }
        data = Memory_GetBytes(dataBuf, saveSize)
      } else {
        data = crypted.data
        saveSize = crypted.size
      }

      INFO_LOG(
        "sceUtility",
        "Saving file with size %u in %s",
        saveSize,
        filePath
      )

      // copy back save name in request
      savedata_StrNCpy(param.U8, SAVEDATA_saveName, saveDirName, 20)

      if (fileName) {
        if (!WritePSPFile(filePath, data, saveSize)) {
          ERROR_LOG("sceUtility", "Error writing file %s", filePath)
          return SCE_UTILITY_SAVEDATA_ERROR_SAVE_MS_NOSPACE
        }
      }
    }

    savedata_WriteFileData(
      param,
      SAVEDATA_icon0FileData,
      dirPath + "/" + ICON0_FILENAME,
      true
    )
    savedata_WriteFileData(
      param,
      SAVEDATA_icon1FileData,
      dirPath + "/" + ICON1_FILENAME,
      false
    )
    savedata_WriteFileData(
      param,
      SAVEDATA_pic1FileData,
      dirPath + "/" + PIC1_FILENAME,
      true
    )
    savedata_WriteFileData(
      param,
      SAVEDATA_snd0FileData,
      dirPath + "/" + SND0_FILENAME,
      false
    )
    return 0
  }

  // JS: the saveId of the C++, which it doesn't use, is left out.
  SavedataParam.prototype.Load = function (param, saveDirName, secureMode) {
    var isRWMode
    var dirPath
    var fileName
    var result
    if (secureMode === undefined) {
      secureMode = true
    }
    if (!param) {
      return SCE_UTILITY_SAVEDATA_ERROR_LOAD_NO_DATA
    }

    isRWMode =
      param.S32[SAVEDATA_mode] === SCE_UTILITY_SAVEDATA_TYPE_READDATA ||
      param.S32[SAVEDATA_mode] === SCE_UTILITY_SAVEDATA_TYPE_READDATASECURE

    dirPath = this.GetSaveFilePath(
      param,
      this.GetSaveDirOf(param, saveDirName)
    )
    fileName = this.GetFileName(param)

    if (!pspFileSystem_GetFileInfo(dirPath).exists) {
      return isRWMode
        ? SCE_UTILITY_SAVEDATA_ERROR_RW_NO_DATA
        : SCE_UTILITY_SAVEDATA_ERROR_LOAD_NO_DATA
    }

    if (
      fileName &&
      !pspFileSystem_GetFileInfo(dirPath + "/" + fileName).exists
    ) {
      return isRWMode
        ? SCE_UTILITY_SAVEDATA_ERROR_RW_FILE_NOT_FOUND
        : SCE_UTILITY_SAVEDATA_ERROR_LOAD_FILE_NOT_FOUND
    }

    // If it wasn't zero, force to zero before loading and especially in case of
    // error. This isn't reset if the path doesn't even exist.
    param.S32[SAVEDATA_dataSize] = 0
    result = this.LoadSaveData(param, saveDirName, dirPath, secureMode)
    if (result !== 0) {
      return result
    }

    // Load sfo
    if (!this.LoadSFO(param, dirPath)) {
      WARN_LOG("sceUtility", "Load: Failed to load SFO from %s", dirPath)
      return isRWMode
        ? SCE_UTILITY_SAVEDATA_ERROR_RW_DATA_BROKEN
        : SCE_UTILITY_SAVEDATA_ERROR_LOAD_DATA_BROKEN
    }

    // Don't know what it is, but PSP always respond this and this unlock some
    // game
    param.S32[SAVEDATA_bind] = 1021

    // Load other files, seems these are required by some games, e.g. Fushigi no
    // Dungeon Fuurai no Shiren 4 Plus.
    this.LoadFile(dirPath, ICON0_FILENAME, param, SAVEDATA_icon0FileData)
    this.LoadFile(dirPath, ICON1_FILENAME, param, SAVEDATA_icon1FileData)
    this.LoadFile(dirPath, PIC1_FILENAME, param, SAVEDATA_pic1FileData)
    this.LoadFile(dirPath, SND0_FILENAME, param, SAVEDATA_snd0FileData)

    return 0
  }

  SavedataParam.prototype.LoadSaveData = function (
    param,
    saveDirName,
    dirPath,
    secureMode
  ) {
    var secureVersion = param.S32[SAVEDATA_secureVersion]
    var filename
    var filePath
    var saveData
    // What the functions that load it change: the size and whether it is done.
    var state = { saveSize: 0, saveDone: false }
    var prevCryptMode
    var loadedSize = 0
    if (secureVersion >>> 0 > 3) {
      ERROR_LOG(
        "sceUtility",
        "Savedata version requested: %d",
        secureVersion
      )
      return SCE_UTILITY_SAVEDATA_ERROR_LOAD_PARAM
    } else if (secureMode && this.MissingRequiredKey(param)) {
      ERROR_LOG(
        "sceUtility",
        "Savedata version with missing key: %d",
        secureVersion
      )
      return SCE_UTILITY_SAVEDATA_ERROR_LOAD_PARAM
    } else if (secureVersion !== 0) {
      INFO_LOG(
        "sceUtility",
        "Savedata version requested: %d",
        secureVersion
      )
    }

    filename = this.GetFileName(param)
    filePath = dirPath + "/" + filename
    // Blank filename always means success, if secureVersion was correct.
    if (!filename) {
      return 0
    }

    INFO_LOG(
      "sceUtility",
      "Loading file with size %u in %s",
      param.S32[SAVEDATA_dataBufSize],
      filePath
    )
    saveData = pspFileSystem_ReadEntireFile(filePath, true)
    if (!saveData || !saveData.length) {
      ERROR_LOG("sceUtility", "Error reading file %s", filePath)
      return SCE_UTILITY_SAVEDATA_ERROR_LOAD_NO_DATA
    }
    state.saveSize = saveData.length

    // copy back save name in request
    savedata_StrNCpy(param.U8, SAVEDATA_saveName, saveDirName, 20)

    prevCryptMode = this.GetSaveCryptMode(param, saveDirName)
    if (prevCryptMode !== 0 && secureMode) {
      if (this.DetermineCryptMode(param) > 1 && !this.HasKey(param)) {
        return SCE_UTILITY_SAVEDATA_ERROR_LOAD_PARAM
      }
      loadedSize = this.LoadCryptedSave(
        param,
        saveData,
        state,
        prevCryptMode,
        this.GetExpectedHash(dirPath, filename)
      )
      // TODO: Should return SCE_UTILITY_SAVEDATA_ERROR_LOAD_DATA_BROKEN here if
      // !saveDone.
    }
    if (!state.saveDone) {
      loadedSize = this.LoadNotCryptedSave(param, saveData, state)
    }

    if (loadedSize < 0) {
      return loadedSize
    }

    param.S32[SAVEDATA_dataSize] = state.saveSize
    return 0
  }

  // secureVersion and the key only matter for the full 1536-byte request (the two
  // older sizes have neither field). From there the game's SDK version decides
  // between the old and new keyed hash: SDK 2.07 and later get the new one for
  // versions 0 and 3 (see utility/savedata/secureversion).
  SavedataParam.prototype.UsesSecureVersion = function (param) {
    return param.S32[DIALOG_size] >>> 0 >= 1536
  }

  // secureVersion 0, 2 and 3 need a key, even where 3 then saves without one
  // (older SDKs). Hardware returns SAVE_PARAM for a save without one.
  SavedataParam.prototype.MissingRequiredKey = function (param) {
    return (
      this.UsesSecureVersion(param) &&
      param.S32[SAVEDATA_secureVersion] !== 1 &&
      !this.HasKey(param)
    )
  }

  SavedataParam.prototype.DetermineCryptMode = function (param) {
    var newHash
    if (!this.UsesSecureVersion(param)) {
      return 1
    }
    newHash = GetSDKMainVersion(sceKernelGetCompiledSdkVersion()) >= 4
    switch (param.S32[SAVEDATA_secureVersion]) {
      case 0:
        return newHash ? 5 : 3
      case 2:
        return 3
      case 3:
        return newHash ? 5 : 1
      default:
        return 1
    }
  }

  // Copies what was loaded to the buffer of the game: its size, or an error.
  function savedata_CopyToGame(param, data, saveSize) {
    var dataBuf = param.S32[SAVEDATA_dataBuf]
    if (!Memory_IsValidAddress(dataBuf)) {
      return 0
    }
    if (
      saveSize >>> 0 > param.S32[SAVEDATA_dataBufSize] >>> 0 ||
      !Memory_IsValidRange(dataBuf, saveSize)
    ) {
      return SCE_UTILITY_SAVEDATA_ERROR_LOAD_DATA_BROKEN
    }
    Memory_MemcpyFrom(dataBuf, data.subarray(0, saveSize))
    return saveSize
  }

  SavedataParam.prototype.LoadCryptedSave = function (
    param,
    saveData,
    state,
    prevCryptMode,
    expectedHash
  ) {
    var self = this
    var origSize = state.saveSize
    var data = new Uint8Array(savedata_Align16(origSize))
    var key = param.U8.subarray(SAVEDATA_key, SAVEDATA_key + 16)
    var decryptMode = this.DetermineCryptMode(param)
    var detectedMode = decryptMode
    var err
    var result

    function decrypt(mode, hash) {
      var sizes = {
        dataLen: origSize,
        alignedLen: savedata_Align16(origSize),
      }
      var error
      fillArray(data, 0)
      data.set(saveData)
      error = self.DecryptData(mode, data, sizes, mode > 1 ? key : null, hash)
      state.saveSize = sizes.dataLen
      return error
    }

    if (decryptMode !== prevCryptMode) {
      // The first is for compatibility with a bug that PPSSPP used to have.
      WARN_LOG(
        "sceUtility",
        prevCryptMode === 1 && param.U8[SAVEDATA_key] === 0
          ? "Savedata loading with hashmode %d instead of detected %d"
          : "Savedata loading with the file's hashmode %d instead of detected %d",
        prevCryptMode,
        decryptMode
      )
      decryptMode = prevCryptMode
    }

    err = decrypt(decryptMode, expectedHash)
    // Perhaps the file had the wrong mode....
    if (err !== 0 && detectedMode !== decryptMode) {
      err = decrypt(detectedMode, expectedHash)
    }
    // TODO: Should return an error, but let's just try with a bad hash.
    if (err !== 0 && expectedHash) {
      WARN_LOG("sceUtility", "Incorrect hash on save data, likely corrupt")
      err = decrypt(decryptMode, null)
    }

    result = 0
    if (err === 0) {
      result = savedata_CopyToGame(param, data, state.saveSize)
      state.saveDone = true
    }
    return result
  }

  SavedataParam.prototype.LoadNotCryptedSave = function (
    param,
    saveData,
    state
  ) {
    return savedata_CopyToGame(param, saveData, state.saveSize)
  }

  SavedataParam.prototype.LoadSFO = function (param, dirPath) {
    var sfoFile = this.LoadCachedSFO(dirPath + "/" + SFO_FILENAME)
    if (sfoFile) {
      // copy back info in request
      savedata_StrNCpy(
        param.U8,
        SAVEDATA_title,
        sfoFile.GetValueString("TITLE"),
        128
      )
      savedata_StrNCpy(
        param.U8,
        SAVEDATA_savedataTitle,
        sfoFile.GetValueString("SAVEDATA_TITLE"),
        128
      )
      savedata_StrNCpy(
        param.U8,
        SAVEDATA_detail,
        sfoFile.GetValueString("SAVEDATA_DETAIL"),
        1024
      )
      param.U8[SAVEDATA_parentalLevel] = sfoFile.GetValueInt("PARENTAL_LEVEL")
      return true
    }
    return false
  }

  // The entries of the list of files: { filename, hash }.
  SavedataParam.prototype.GetSFOEntries = function (dirPath) {
    var result = []
    var sfoFile = this.LoadCachedSFO(dirPath + "/" + SFO_FILENAME)
    var list = sfoFile ? sfoFile.GetValueData("SAVEDATA_FILE_LIST") : null
    var size = list ? Math.min(FILE_LIST_TOTAL_SIZE, list.length) : 0
    var i
    for (i = 0; i + savedata_ENTRY_SIZE <= size; i += savedata_ENTRY_SIZE) {
      if (list[i] !== 0) {
        result.push({
          filename: dialog_FixedString(list, i, 13),
          hash: list.subarray(i + savedata_ENTRY_hash, i + 29),
        })
      }
    }
    return result
  }

  // An object with a key "$" + name for each.
  SavedataParam.prototype.GetSecureFileNames = function (dirPath) {
    var entries = this.GetSFOEntries(dirPath)
    var secureFileNames = {}
    var i
    for (i = 0; i < entries.length; i++) {
      secureFileNames["$" + entries[i].filename] = true
    }
    return secureFileNames
  }

  // The 16 bytes, or null.
  SavedataParam.prototype.GetExpectedHash = function (dirPath, filename) {
    var entries = this.GetSFOEntries(dirPath)
    var i
    for (i = 0; i < entries.length; i++) {
      if (entries[i].filename === filename) {
        return entries[i].hash
      }
    }
    return null
  }

  SavedataParam.prototype.LoadFile = function (
    dirPath,
    filename,
    param,
    index
  ) {
    var filePath = dirPath + "/" + filename
    var buf = param.S32[index]
    var size
    if (!Memory_IsValidAddress(buf)) {
      return
    }

    size = Memory_ValidSize(buf, param.S32[index + 1])
    size = ReadPSPFile(filePath, buf, size)
    if (size) {
      param.S32[index + 2] = size
      INFO_LOG(
        "sceUtility",
        "Loaded subfile %s (size: %d bytes) into %08x",
        filePath,
        size,
        buf
      )
    } else {
      WARN_LOG(
        "sceUtility",
        "Failed to load subfile %s into %08x",
        filePath,
        buf
      )
    }
  }

  // Note: The work is done in-place, hence the memmove etc.
  // sizes: { dataLen, alignedLen }, that get the size of the IV too.
  SavedataParam.prototype.EncryptData = function (
    mode,
    data,
    sizes,
    hash,
    cryptkey
  ) {
    var ctx1 = new pspChnnlsvContext1()
    var ctx2 = new pspChnnlsvContext2()
    var body

    INFO_LOG(
      "sceUtility",
      "EncryptData(mode=%d, *dataLen=%d, *alignedLen=%d)",
      mode,
      sizes.dataLen,
      sizes.alignedLen
    )

    // Make room for the IV in front of the data.
    data.set(data.subarray(0, sizes.alignedLen), 0x10)
    body = data.subarray(0x10)

    // Set up buffers
    fillArray(hash, 0)

    // Zero out the IV before we begin.
    fillArray(data, 0, 0, 0x10)

    // Build the 0x10-byte IV and setup encryption
    if (sceSdCipherInit(ctx2, mode, 1, data, cryptkey) < 0) {
      return -1
    }
    if (sceSdMacInit(ctx1, mode) < 0) {
      return -2
    }
    if (sceSdMacUpdate(ctx1, data, 0x10) < 0) {
      return -3
    }
    if (sceSdCipherUpdate(ctx2, body, sizes.alignedLen) < 0) {
      return -4
    }

    // Clear any extra bytes left from the previous steps
    fillArray(body, 0, sizes.dataLen, sizes.alignedLen)

    // Encrypt the data
    if (sceSdMacUpdate(ctx1, body, sizes.alignedLen) < 0) {
      return -5
    }

    // Verify encryption
    if (sceSdCipherFinal(ctx2) < 0) {
      return -6
    }

    // Build the file hash from this PSP
    if (sceSdMacFinal(ctx1, hash, cryptkey) < 0) {
      return -7
    }

    // Adjust sizes to account for IV
    sizes.alignedLen += 0x10
    sizes.dataLen += 0x10

    // All done
    return 0
  }

  // Note: The work is done in-place, hence the memmove etc.
  SavedataParam.prototype.DecryptData = function (
    mode,
    data,
    sizes,
    cryptkey,
    expectedHash
  ) {
    var ctx1 = new pspChnnlsvContext1()
    var ctx2 = new pspChnnlsvContext2()
    var body = data.subarray(0x10)
    var hash
    var i

    // Need a 16-byte IV plus some data
    if (sizes.alignedLen <= 0x10) {
      return -1
    }
    sizes.dataLen -= 0x10
    sizes.alignedLen -= 0x10

    // Perform the magic
    if (sceSdMacInit(ctx1, mode) < 0) {
      return -2
    }
    if (sceSdCipherInit(ctx2, mode, 2, data, cryptkey) < 0) {
      return -3
    }
    if (sceSdMacUpdate(ctx1, data, 0x10) < 0) {
      return -4
    }
    if (sceSdMacUpdate(ctx1, body, sizes.alignedLen) < 0) {
      return -5
    }
    if (sceSdCipherUpdate(ctx2, body, sizes.alignedLen) < 0) {
      return -6
    }

    // Verify that it decrypted correctly
    if (sceSdCipherFinal(ctx2) < 0) {
      return -7
    }

    if (expectedHash) {
      hash = new Uint8Array(16)
      if (sceSdMacFinal(ctx1, hash, cryptkey) < 0) {
        return -7
      }
      for (i = 0; i < 16; i++) {
        if (hash[i] !== expectedHash[i]) {
          return -8
        }
      }
    }

    // The decrypted data starts at data + 0x10, so shift it back.
    data.set(body.subarray(0, sizes.dataLen))
    return 0
  }

  // Requires sfoData to be padded with zeroes to the next 16-byte boundary (due
  // to BuildHash)
  SavedataParam.prototype.UpdateHash = function (
    sfoData,
    sfoSize,
    sfoDataParamsOffset,
    encryptmode
  ) {
    var alignedLen = savedata_Align16(sfoSize)
    var filehash = new Uint8Array(16)
    var firstHashMode = encryptmode & 2 ? 4 : 2
    var secondHashMode = encryptmode & 2 ? 3 : 0
    var ret
    fillArray(sfoData, 0, sfoDataParamsOffset, sfoDataParamsOffset + 128)
    if (encryptmode & 4) {
      firstHashMode = 6
      secondHashMode = 5
    }

    // Compute 11D0 hash over entire file
    ret = this.BuildHash(filehash, sfoData, alignedLen, firstHashMode)
    if (ret < 0) {
      // Not sure about "2"
      return ret - 400
    }

    // Copy 11D0 hash to param.sfo and set flag indicating it's there
    sfoData.set(filehash, sfoDataParamsOffset + 0x20)
    sfoData[sfoDataParamsOffset] |= 0x01

    // If new encryption mode, compute and insert the 1220 hash.
    if (encryptmode & 6) {
      // Enable the hash bit first
      sfoData[sfoDataParamsOffset] |= (encryptmode & 6) << 4

      ret = this.BuildHash(filehash, sfoData, alignedLen, secondHashMode)
      if (ret < 0) {
        return ret - 500
      }
      sfoData.set(filehash, sfoDataParamsOffset + 0x70)
    }

    // Compute and insert the 11C0 hash.
    ret = this.BuildHash(filehash, sfoData, alignedLen, 1)
    if (ret < 0) {
      return ret - 600
    }
    sfoData.set(filehash, sfoDataParamsOffset + 0x10)

    // All done.
    return 0
  }

  // Requires sfoData to be padded with zeroes to the next 16-byte boundary.
  SavedataParam.prototype.BuildHash = function (
    output,
    data,
    alignedLen,
    mode
  ) {
    var ctx1 = new pspChnnlsvContext1()

    // Set up buffers
    fillArray(output, 0)

    // Perform the magic
    if (sceSdMacInit(ctx1, mode & 0xff) < 0) {
      return -1
    }
    if (sceSdMacUpdate(ctx1, data, alignedLen) < 0) {
      return -2
    }
    if (sceSdMacFinal(ctx1, output, null) < 0) {
      // Got here since Kirk CMD5 missing, return random value;
      fillArray(output, 1)
      return 0
    }
    // All done.
    return 0
  }

  // TODO: Merge with NiceSizeFormat? That one has a decimal though.
  function SavedataParam_GetSpaceText(size, roundUp) {
    var suffixes = ["B", "KB", "MB", "GB"]
    var i
    for (i = 0; i < 4; i++) {
      if (size < 1024) {
        return size + " " + suffixes[i]
      }
      size = roundUp ? Math.ceil(size / 1024) : Math.floor(size / 1024)
    }
    return size + " TB"
  }

  // Whether entry index of a guest array is all in memory.
  function savedata_EntryInRange(entries, index, size) {
    return Memory_IsValidRange(entries, (index + 1) * size)
  }

  SavedataParam.prototype.GetSizes = function (param) {
    var ret = 0
    var sectorSize = MemoryStick_SectorSize()
    var address
    var freeBytes
    var gameName
    var saveName
    var listing
    var clusters
    var total_size
    var text
    var i
    if (!param) {
      return SCE_UTILITY_SAVEDATA_ERROR_SIZES_NO_DATA
    }

    // SceUtilitySavedataMsFreeInfo: clusterSize, freeClusters, freeSpaceKB,
    // freeSpaceStr[8]
    address = param.S32[SAVEDATA_msFree]
    if (Memory_IsValidAddress(address)) {
      freeBytes = MemoryStick_FreeSpace(this.GetGameName(param))
      Memory_Write_U32(sectorSize, address)
      Memory_Write_U32(Math.floor(freeBytes / sectorSize), address + 4)
      Memory_Write_U32(Math.floor(freeBytes / 0x400), address + 8)
      savedata_StrNCpyTo(
        address + 12,
        SavedataParam_GetSpaceText(freeBytes, false),
        8
      )
    }

    // SceUtilitySavedataMsDataInfo: gameName[13], pad[3], saveName[20] and a
    // SceUtilitySavedataUsedDataInfo: usedClusters, usedSpaceKB,
    // usedSpaceStr[8], usedSpace32KB, usedSpace32Str[8]
    address = param.S32[SAVEDATA_msData]
    if (Memory_IsValidAddress(address)) {
      gameName = Memory_GetString(address, 13)
      saveName = Memory_GetString(address + 16, 20)
      // TODO: How should <> be handled?
      listing = pspFileSystem_GetDirListing(
        this.GetSaveFilePath(
          param,
          gameName + (saveName === "<>" ? "" : saveName)
        )
      )
      address += 36
      clusters = 0
      total_size = 0
      text = ""
      if (listing.exists) {
        for (i = 0; i < listing.length; i++) {
          clusters += Math.floor(
            (listing[i].size + sectorSize - 1) / sectorSize
          )
        }

        // The usedSpaceKB value is definitely based on clusters, not bytes or
        // even KB.
        // Fieldrunners expects 736 KB, even though the files add up to ~600 KB.
        total_size = clusters * sectorSize
        text = SavedataParam_GetSpaceText(total_size, true)
      } else {
        ret = SCE_UTILITY_SAVEDATA_ERROR_SIZES_NO_DATA
      }
      Memory_Write_U32(clusters, address)
      Memory_Write_U32(Math.floor(total_size / 0x400), address + 4)
      savedata_StrNCpyTo(address + 8, text, 8)
      // TODO: What does this mean, then?  Seems to be the same.
      Memory_Write_U32(Math.floor(total_size / 0x400), address + 16)
      savedata_StrNCpyTo(address + 20, text, 8)
    }

    // SceUtilitySavedataUsedDataInfo
    address = param.S32[SAVEDATA_utilityData]
    if (Memory_IsValidAddress(address)) {
      // The directory record itself.
      // TODO: Account for number of files / actual record size?
      total_size = getSizeNormalized(1)
      // Account for the SFO (is this always 1 sector?)
      total_size += getSizeNormalized(1)
      // Add the size of the data itself (don't forget encryption overhead.)
      // This is only added if a filename is specified.
      if (param.U8[SAVEDATA_fileName] !== 0) {
        total_size += getSizeNormalized(
          param.S32[SAVEDATA_dataSize] + (g_Config.bEncryptSave ? 16 : 0)
        )
      }
      total_size += getSizeNormalized(param.S32[SAVEDATA_icon0FileData + 2])
      total_size += getSizeNormalized(param.S32[SAVEDATA_icon1FileData + 2])
      total_size += getSizeNormalized(param.S32[SAVEDATA_pic1FileData + 2])
      total_size += getSizeNormalized(param.S32[SAVEDATA_snd0FileData + 2])

      text = SavedataParam_GetSpaceText(total_size, true)
      Memory_Write_U32(Math.floor(total_size / sectorSize), address)
      Memory_Write_U32(Math.floor(total_size / 0x400), address + 4)
      savedata_StrNCpyTo(address + 8, text, 8)
      // TODO: Maybe these are rounded to the nearest 32KB?  Or something?
      Memory_Write_U32(Math.floor(total_size / 0x400), address + 16)
      savedata_StrNCpyTo(address + 20, text, 8)

      INFO_LOG(
        "sceUtility",
        "GetSize: usedSpaceKB: %d (str: %s)",
        Math.floor(total_size / 0x400),
        text
      )
    }
    return ret
  }

  SavedataParam.prototype.GetList = function (param) {
    var idList
    var maxFileCount
    var validDir = []
    var allDir
    var gameName
    var searchString
    var sfoFile
    var entries
    var entry
    var i
    if (!param) {
      return false
    }

    // SceUtilitySavedataIdListInfo: maxCount, resultCount, entries
    idList = param.S32[SAVEDATA_idList]
    if (Memory_IsValidAddress(idList)) {
      maxFileCount = Memory_Read_U32(idList) >>> 0

      // TODO: Here we can filter by prefix - only the savename in param is likely
      // to be a regex.
      allDir = pspFileSystem_GetDirListing(savePath)

      gameName = this.GetGameName(param)
      searchString = gameName + this.GetSaveName(param)
      for (i = 0; i < allDir.length && validDir.length < maxFileCount; i++) {
        if (PSPMatch(allDir[i].name, searchString)) {
          validDir.push(allDir[i])
        }
      }

      entries = Memory_Read_U32(idList + 8)
      if (
        validDir.length &&
        !savedata_EntryInRange(entries, validDir.length - 1, 72)
      ) {
        ERROR_LOG(
          "sceUtility",
          "SavedataParam::GetList(): entries %08x can't hold %d",
          entries,
          validDir.length
        )
        return false
      }
      // SceUtilitySavedataIdListEntry: st_mode, st_ctime, st_atime, st_mtime,
      // name[20]
      for (i = 0; i < validDir.length; i++) {
        entry = entries + i * 72
        Memory_Write_U32(0x11ff, entry)
        // GetFileName(param) == null here
        // so use sfo files to set the date.
        sfoFile = pspFileSystem_GetFileInfo(
          savePath + validDir[i].name + "/" + SFO_FILENAME
        )
        savedata_WriteTimes(
          entry + 4,
          entry + 20,
          entry + 36,
          sfoFile.exists ? sfoFile : validDir[i]
        )

        // folder name without gamename (max 20 u8)
        savedata_StrNCpyTo(
          entry + 52,
          validDir[i].name.slice(gameName.length),
          20
        )
      }
      // Save num of folder found
      Memory_Write_U32(validDir.length, idList + 4)
      INFO_LOG(
        "sceUtility",
        "LIST (searchstring=%s): %d files (max: %d)",
        searchString,
        validDir.length,
        maxFileCount
      )
    }
    return true
  }

  // The address of the next entry (80 bytes) of a list of files, or 0 if it is
  // full: words of the count, the maximum and the entries.
  function savedata_NextEntry(fileList, result, max, entries) {
    var count = Memory_Read_U32(fileList + result)
    var address = Memory_Read_U32(fileList + entries)
    if (
      !Memory_IsValidAddress(address) ||
      count >>> 0 >= Memory_Read_U32(fileList + max) >>> 0 ||
      !savedata_EntryInRange(address, count, 80)
    ) {
      return 0
    }
    Memory_Write_U32(count + 1, fileList + result)
    return address + count * 80
  }

  SavedataParam.prototype.GetFilesList = function (
    param,
    requestAddr,
    saveDirName
  ) {
    // SceUtilitySavedataFileListInfo: maxSecureEntries, maxNormalEntries,
    // maxSystemEntries, resultNumSecureEntries, resultNumNormalEntries,
    // resultNumSystemEntries, secureEntries, normalEntries, systemEntries
    var fileList
    var dirPath
    var files
    var file
    var secureFilenames
    var isCrypted
    var isSystemFile
    var entry
    var sizeOffset
    var i
    if (!param) {
      return SCE_UTILITY_SAVEDATA_ERROR_RW_BAD_STATUS
    }

    fileList = param.S32[SAVEDATA_fileList]
    if (!Memory_IsValidAddress(fileList)) {
      ERROR_LOG(
        "sceUtility",
        "SavedataParam::GetFilesList(): bad fileList address %08x",
        fileList
      )
      // Should crash.
      return -1
    }

    if (
      Memory_IsValidAddress(Memory_Read_U32(fileList + 24)) &&
      Memory_Read_U32(fileList) >>> 0 > 99
    ) {
      ERROR_LOG(
        "sceUtility",
        "SavedataParam::GetFilesList(): too many secure entries, %d",
        Memory_Read_U32(fileList)
      )
      return SCE_UTILITY_SAVEDATA_ERROR_RW_BAD_PARAMS
    }
    if (
      Memory_IsValidAddress(Memory_Read_U32(fileList + 28)) &&
      Memory_Read_U32(fileList + 4) >>> 0 > 8192
    ) {
      ERROR_LOG(
        "sceUtility",
        "SavedataParam::GetFilesList(): too many normal entries, %d",
        Memory_Read_U32(fileList + 4)
      )
      return SCE_UTILITY_SAVEDATA_ERROR_RW_BAD_PARAMS
    }
    if (
      sceKernelGetCompiledSdkVersion() >= 0x02060000 &&
      Memory_IsValidAddress(Memory_Read_U32(fileList + 32)) &&
      Memory_Read_U32(fileList + 8) >>> 0 > 5
    ) {
      ERROR_LOG(
        "sceUtility",
        "SavedataParam::GetFilesList(): too many system entries, %d",
        Memory_Read_U32(fileList + 8)
      )
      return SCE_UTILITY_SAVEDATA_ERROR_RW_BAD_PARAMS
    }

    dirPath = savePath + this.GetGameName(param) + this.GetSaveName(param)
    files = pspFileSystem_GetDirListing(dirPath)
    if (!files.exists) {
      DEBUG_LOG(
        "sceUtility",
        "SavedataParam::GetFilesList(): directory %s does not exist",
        dirPath
      )
      return SCE_UTILITY_SAVEDATA_ERROR_RW_NO_DATA
    }

    // Even if there are no files, initialize to 0.
    Memory_Write_U32(0, fileList + 12)
    Memory_Write_U32(0, fileList + 16)
    Memory_Write_U32(0, fileList + 20)

    // We need PARAM.SFO's SAVEDATA_FILE_LIST to determine which entries are
    // secure.
    if (!FileFromListing(files, SFO_FILENAME).exists) {
      return SCE_UTILITY_SAVEDATA_ERROR_RW_DATA_BROKEN
    }
    secureFilenames = this.GetSecureFileNames(dirPath)

    // TODO: Does this always happen?
    // Don't know what it is, but PSP always respond this.
    param.S32[SAVEDATA_bind] = 1021
    // This should be set around the same time as the file data.  This runs on a
    // thread, so set immediately.
    Memory_Write_U32(1021, requestAddr + SAVEDATA_bind * 4)

    // Does not list directories, nor recurse into them, and ignores files not ALL
    // UPPERCASE.
    isCrypted = this.GetSaveCryptMode(param, saveDirName) !== 0
    for (i = 0; i < files.length; i++) {
      file = files[i]
      if (file.type === FILETYPE_DIRECTORY) {
        continue
      }
      // TODO: What are the exact rules?  It definitely skips lowercase, and
      // allows FILE or FILE.EXT.
      if (/[a-z]/.test(file.name)) {
        DEBUG_LOG(
          "sceUtility",
          "SavedataParam::GetFilesList(): skipping file %s with lowercase",
          file.name
        )
        continue
      }

      isSystemFile =
        file.name === ICON0_FILENAME ||
        file.name === ICON1_FILENAME ||
        file.name === PIC1_FILENAME ||
        file.name === SND0_FILENAME ||
        file.name === SFO_FILENAME

      sizeOffset = 0
      if (isSystemFile) {
        entry = savedata_NextEntry(fileList, 20, 8, 32)
      } else if (secureFilenames["$" + file.name] === true) {
        entry = savedata_NextEntry(fileList, 12, 0, 24)
        // Secure files are slightly bigger.
        if (isCrypted) {
          sizeOffset = -0x10
        }
      } else {
        entry = savedata_NextEntry(fileList, 16, 4, 28)
      }

      // Out of space for this file in the list.
      if (!entry) {
        continue
      }

      // SceUtilitySavedataFileListEntry: st_mode, st_unk0, st_size, st_ctime,
      // st_atime, st_mtime, name[16]
      Memory_Write_U32(0x21ff, entry)
      Memory_Write_U64(file.size + sizeOffset, entry + 8)
      savedata_WriteTimes(entry + 16, entry + 32, entry + 48, file)

      // TODO: Probably actually 13 + 3 pad...
      savedata_StrNCpyTo(entry + 64, file.name, 16)
      Memory_Write_U8(0, entry + 79)
    }

    INFO_LOG(
      "sceUtility",
      "FILES: %d files listed (+ %d system, %d secure)",
      Memory_Read_U32(fileList + 16),
      Memory_Read_U32(fileList + 20),
      Memory_Read_U32(fileList + 12)
    )
    return 0
  }

  // PspUtilitySavedataSizeInfo: numSecureEntries, numNormalEntries,
  // secureEntries, normalEntries, sectorSize, freeSectors, freeKB, freeString[8],
  // neededKB, neededString[8], overwriteKB, overwriteString[8]
  SavedataParam.prototype.GetSize = function (param) {
    var self = this
    var exists = false
    var sizeInfo
    var listing
    var freeBytes
    var numNormal
    var numSecure
    var overwriteBytes = 0
    var writeBytes = 0
    var needed

    // PspUtilitySavedataSizeEntry: size, name[16]
    function add(entries, count, extra) {
      var i
      for (i = 0; i < count; i++) {
        overwriteBytes += FileFromListing(
          listing,
          Memory_GetString(entries + i * 24 + 8, 16)
        ).size
        writeBytes += Memory_Read_U64(entries + i * 24) + extra
      }
    }

    function badEntries(entries, count) {
      return (
        count < 0 ||
        (count > 0 && !savedata_EntryInRange(entries, count - 1, 24))
      )
    }

    if (!param) {
      return false
    }

    sizeInfo = param.S32[SAVEDATA_sizeInfo]
    if (Memory_IsValidAddress(sizeInfo)) {
      listing = pspFileSystem_GetDirListing(
        savePath + self.GetGameName(param) + self.GetSaveName(param)
      )
      exists = !!listing.exists
      freeBytes = MemoryStick_FreeSpace(self.GetGameName(param))

      // The counts and both arrays come from the game.
      numSecure = Memory_Read_U32(sizeInfo)
      numNormal = Memory_Read_U32(sizeInfo + 4)
      if (
        badEntries(Memory_Read_U32(sizeInfo + 12), numNormal) ||
        badEntries(Memory_Read_U32(sizeInfo + 8), numSecure)
      ) {
        ERROR_LOG("sceUtility", "SavedataParam::GetSize(): bad entry lists")
        return false
      }

      add(Memory_Read_U32(sizeInfo + 12), numNormal, 0)
      add(Memory_Read_U32(sizeInfo + 8), numSecure, 0x10)

      Memory_Write_U32(MemoryStick_SectorSize(), sizeInfo + 16)
      Memory_Write_U32(
        Math.floor(freeBytes / MemoryStick_SectorSize()),
        sizeInfo + 20
      )

      // TODO: Is this after the specified files?  Probably before?
      Memory_Write_U32(Math.floor(freeBytes / 1024), sizeInfo + 24)
      savedata_TruncateCpyTo(
        sizeInfo + 28,
        SavedataParam_GetSpaceText(freeBytes, false),
        8
      )

      if (writeBytes - overwriteBytes < freeBytes) {
        Memory_Write_U32(0, sizeInfo + 36)

        // Note: this is "needed to overwrite".
        Memory_Write_U32(0, sizeInfo + 48)

        // The strings are left alone when nothing is needed
        // (tests/utility/savedata/getsize).
      } else {
        // Bytes needed to save additional data.
        needed = writeBytes - freeBytes
        Memory_Write_U32(Math.floor((needed + 1023) / 1024), sizeInfo + 36)
        savedata_TruncateCpyTo(
          sizeInfo + 40,
          SavedataParam_GetSpaceText(needed, true),
          8
        )

        needed = writeBytes - freeBytes - overwriteBytes
        Memory_Write_U32(Math.floor((needed + 1023) / 1024), sizeInfo + 48)
        savedata_TruncateCpyTo(
          sizeInfo + 52,
          SavedataParam_GetSpaceText(needed, true),
          8
        )
      }

      INFO_LOG(
        "sceUtility",
        "GETSIZE: SectorSize: %d FreeSectors: %d FreeKB: %d neededKb: %d overwriteKb: %d",
        Memory_Read_U32(sizeInfo + 16),
        Memory_Read_U32(sizeInfo + 20),
        Memory_Read_U32(sizeInfo + 24),
        Memory_Read_U32(sizeInfo + 36),
        Memory_Read_U32(sizeInfo + 48)
      )
    }

    return exists
  }

  // Frees the icon of a save, unless it is that of the new ones, shared.
  SavedataParam.prototype.FreeTexture_ = function (saveInfo) {
    if (
      saveInfo.texture &&
      (!this.noSaveIcon || saveInfo.texture !== this.noSaveIcon.texture)
    ) {
      saveInfo.texture.Free()
    }
    saveInfo.texture = null
  }

  SavedataParam.prototype.Clear = function () {
    var i
    if (this.saveDataList) {
      for (i = 0; i < this.saveDataList.length; i++) {
        this.FreeTexture_(this.saveDataList[i])
      }
      this.saveDataList = null
      this.saveDataListCount = 0
    }
    this.saveNameListDataCount = 0
    if (this.noSaveIcon) {
      if (this.noSaveIcon.texture) {
        this.noSaveIcon.texture.Free()
      }
      this.noSaveIcon = null
    }
  }

  // new SaveFileInfo[count]
  SavedataParam.prototype.NewList_ = function (count) {
    var i
    this.saveDataList = []
    this.saveDataListCount = count
    for (i = 0; i < count; i++) {
      this.saveDataList.push(new SaveFileInfo())
    }
  }

  SavedataParam.prototype.SetPspParam = function (param) {
    var mode
    var gameName
    var saveName
    var allSaves
    var info
    var realCount
    var listEmptyFile
    var hasMultipleFileName = false
    var saveNameList
    var names
    var i
    this.pspParam = param
    if (!param) {
      this.Clear()
      return 0
    }

    mode = param.S32[SAVEDATA_mode]
    gameName = this.GetGameName(param)
    if (gameName) {
      MemoryStick_NotifyGameName(gameName)
    }

    if (mode === SCE_UTILITY_SAVEDATA_TYPE_LISTALLDELETE) {
      this.Clear()
      realCount = 0
      allSaves = pspFileSystem_GetDirListing(savePath)
      this.NewList_(allSaves.length)
      for (i = 0; i < allSaves.length; i++) {
        if (
          allSaves[i].type !== FILETYPE_DIRECTORY ||
          allSaves[i].name === "." ||
          allSaves[i].name === ".."
        ) {
          continue
        }
        info = this.GetSaveInfo(savePath + allSaves[i].name)
        this.SetFileInfo(realCount, info, "", allSaves[i].name)
        realCount++
      }
      this.saveNameListDataCount = realCount
      return 0
    }

    listEmptyFile =
      mode !== SCE_UTILITY_SAVEDATA_TYPE_LISTLOAD &&
      mode !== SCE_UTILITY_SAVEDATA_TYPE_LISTDELETE

    saveNameList = param.S32[SAVEDATA_saveNameList]
    if (
      Memory_IsValidAddress(saveNameList) &&
      this.WouldHaveMultiSaveName(param)
    ) {
      this.Clear()

      // Get number of fileName in array.
      names = []
      while (
        Memory_IsValidAddress(saveNameList + names.length * 20) &&
        Memory_Read_U8(saveNameList + names.length * 20) !== 0
      ) {
        // saveName entries become part of paths under ms0:/PSP/SAVEDATA; reject
        // ".." (see PSPSaveDialog::Init).
        saveName = Memory_GetString(saveNameList + names.length * 20, 20)
        if (savedata_HasParentDir(saveName)) {
          ERROR_LOG(
            "sceUtility",
            "SavedataParam: invalid saveName in list: %s",
            saveName
          )
          return SCE_ERROR_UTILITY_INVALID_PARAM_SIZE
        }
        names.push(saveName)
      }

      if (names.length > 0) {
        hasMultipleFileName = true
        this.NewList_(names.length)
        this.saveNameListDataCount = this.FillList_(names, listEmptyFile)
      }
    }
    // Load info on only save
    if (!hasMultipleFileName) {
      this.Clear()
      this.NewList_(1)

      // get and stock file info for each file
      saveName = this.GetSaveName(param)
      info = this.GetSaveInfo(savePath + gameName + saveName)
      if (info.exists) {
        this.SetFileInfo(0, info, saveName)
        INFO_LOG(
          "sceUtility",
          "Save data exists: %s = %s",
          saveName,
          gameName + saveName
        )
        this.saveNameListDataCount = 1
      } else {
        if (listEmptyFile) {
          this.ClearFileInfo(this.saveDataList[0], saveName)
        } else {
          INFO_LOG(
            "sceUtility",
            "Save data not found: %s = %s",
            saveName,
            gameName + saveName
          )
        }
        this.saveNameListDataCount = 0
        return 0
      }
    }
    return 0
  }

  // The part of SetPspParam that gets and stocks the info of each name of the
  // list: how many there are.
  SavedataParam.prototype.FillList_ = function (names, listEmptyFile) {
    var allSaves = pspFileSystem_GetDirListing(savePath)
    var gameName = this.GetGameName(this.pspParam)
    var realCount = 0
    var folderName
    var found
    var info
    var saveName
    var i
    var j
    for (i = 0; i < names.length; i++) {
      // "<>" means saveName can be anything...
      if (names[i] === "<>") {
        // TODO: Maybe we need a way to reorder the files?
        for (j = 0; j < allSaves.length; j++) {
          if (allSaves[j].name.slice(0, gameName.length) !== gameName) {
            continue
          }
          saveName = allSaves[j].name.slice(gameName.length)
          if (this.IsInSaveDataList(saveName, realCount)) {
            // Already in SaveDataList, skip...
            continue
          }
          if (allSaves[j].exists) {
            this.SetFileInfo(realCount, allSaves[j], saveName)
            realCount++
          } else if (listEmptyFile) {
            // If file doesn't exist,we only skip...
            continue
          }
          break
        }
        continue
      }

      folderName = gameName + names[i]

      // Check if it is in the list before processing.
      // This is hopefully faster than doing file I/O.
      found = false
      for (j = 0; j < allSaves.length; j++) {
        if (allSaves[j].name === folderName) {
          found = true
        }
      }

      if (found) {
        info = this.GetSaveInfo(savePath + folderName)
        if (info.exists) {
          this.SetFileInfo(realCount, info, names[i])
          INFO_LOG(
            "sceUtility",
            "Save data exists: %s = %s",
            names[i],
            folderName
          )
          realCount++
        } else {
          found = false
        }
      }

      if (!found) {
        // NOTE: May be changed above, can't merge with the expression
        if (listEmptyFile) {
          this.ClearFileInfo(this.saveDataList[realCount], names[i])
          realCount++
        } else {
          INFO_LOG(
            "sceUtility",
            "Save data not found: %s = %s",
            names[i],
            folderName
          )
        }
      }
    }
    return realCount
  }

  SavedataParam.prototype.SetFileInfo = function (
    idx,
    info,
    saveName,
    saveDirName
  ) {
    var saveInfo = this.saveDataList[idx]
    var saveDir = saveDirName || this.GetGameName(this.pspParam) + saveName
    var sfoFile
    saveInfo.size = info.size
    saveInfo.saveName = saveName
    saveInfo.idx = idx
    saveInfo.modif_time = info.mtime
    saveInfo.saveDir = saveDir

    // Start with a blank slate.
    this.FreeTexture_(saveInfo)
    saveInfo.title = ""
    saveInfo.saveTitle = ""
    saveInfo.saveDetail = ""

    // Search save image icon0
    // TODO : If icon0 don't exist, need to use icon1 which is a moving icon. Also
    // play sound
    if (!this.ignoreTextures_) {
      saveInfo.texture = new PPGeImage(
        savePath + saveDir + "/" + ICON0_FILENAME
      )
    }

    // Load info in PARAM.SFO
    sfoFile = this.LoadCachedSFO(savePath + saveDir + "/" + SFO_FILENAME)
    if (sfoFile) {
      saveInfo.title = savedata_StringFromSFO(sfoFile, "TITLE", 128)
      saveInfo.saveTitle = savedata_StringFromSFO(
        sfoFile,
        "SAVEDATA_TITLE",
        128
      )
      saveInfo.saveDetail = savedata_StringFromSFO(
        sfoFile,
        "SAVEDATA_DETAIL",
        1024
      )
    } else {
      saveInfo.broken = true
      saveInfo.title = saveDir
    }
  }

  SavedataParam.prototype.ClearFileInfo = function (saveInfo, saveName) {
    var words = this.pspParam.S32
    var newData = words[SAVEDATA_newData]
    var size
    saveInfo.size = 0
    saveInfo.saveName = saveName
    saveInfo.idx = 0
    saveInfo.broken = false
    this.FreeTexture_(saveInfo)

    if (
      Memory_IsValidAddress(newData) &&
      Memory_IsValidAddress(Memory_Read_U32(newData))
    ) {
      // We may have a png to show
      if (!this.noSaveIcon) {
        this.noSaveIcon = new SaveFileInfo()
        size = Memory_Read_U32(newData + 8)
        if (Memory_IsValidRange(Memory_Read_U32(newData), size)) {
          this.noSaveIcon.texture = new PPGeImage(
            Memory_Read_U32(newData),
            size
          )
        }
      }
      saveInfo.texture = this.noSaveIcon.texture
    } else if (
      words[SAVEDATA_mode] === SCE_UTILITY_SAVEDATA_TYPE_SAVE &&
      Memory_IsValidAddress(words[SAVEDATA_icon0FileData])
    ) {
      saveInfo.texture = new PPGeImage(
        words[SAVEDATA_icon0FileData],
        words[SAVEDATA_icon0FileData + 2]
      )
    }
  }

  SavedataParam.prototype.GetSaveInfo = function (saveDir) {
    var info = pspFileSystem_GetFileInfo(saveDir)
    var allFiles
    var file
    var firstFile = true
    var i
    if (info.exists) {
      info.access = 511 // 0777
      allFiles = pspFileSystem_GetDirListing(saveDir)
      for (i = 0; i < allFiles.length; i++) {
        file = allFiles[i]
        if (
          file.type === FILETYPE_DIRECTORY ||
          file.name === "." ||
          file.name === ".."
        ) {
          continue
        }
        // Use PARAM.SFO to determine save date, like the savedata manager does,
        // or else the first file.
        if (firstFile || file.name === SFO_FILENAME) {
          info.ctime = file.ctime
          info.mtime = file.mtime
          info.atime = file.atime
          firstFile = false
        }
        info.size += file.size
      }
    }
    return info
  }

  SavedataParam.prototype.GetPspParam = function () {
    return this.pspParam
  }

  SavedataParam.prototype.GetFilenameCount = function () {
    return this.saveNameListDataCount
  }

  // JS: an empty one where the C++ would read out of the list.
  SavedataParam.prototype.GetFileInfo = function (idx) {
    return (this.saveDataList && this.saveDataList[idx]) || new SaveFileInfo()
  }

  SavedataParam.prototype.GetFilename = function (idx) {
    return this.GetFileInfo(idx).saveName
  }

  SavedataParam.prototype.GetSaveDir = function (idx) {
    return this.GetFileInfo(idx).saveDir
  }

  SavedataParam.prototype.GetSelectedSave = function () {
    // The slot # of the same save on LOAD/SAVE lists can dismatch so this isn't
    // right anyhow
    return this.selectedSave < this.saveNameListDataCount
      ? this.selectedSave
      : 0
  }

  SavedataParam.prototype.SetSelectedSave = function (idx) {
    this.selectedSave = idx
  }

  SavedataParam.prototype.GetFirstListSave = function () {
    return 0
  }

  SavedataParam.prototype.GetLastListSave = function () {
    return this.saveNameListDataCount - 1
  }

  // mktime
  function savedata_Time(tm) {
    return (
      new Date(
        tm.tm_year + 1900,
        tm.tm_mon,
        tm.tm_mday,
        tm.tm_hour,
        tm.tm_min,
        tm.tm_sec
      ).getTime() / 1000
    )
  }

  SavedataParam.prototype.GetLatestSave = function () {
    var idx = 0
    var idxTime = 0
    var thisTime
    var i
    for (i = 0; i < this.saveNameListDataCount; i++) {
      if (this.saveDataList[i].size === 0) {
        continue
      }
      thisTime = savedata_Time(this.saveDataList[i].modif_time)
      if (idxTime < thisTime) {
        idx = i
        idxTime = thisTime
      }
    }
    return idx
  }

  SavedataParam.prototype.GetOldestSave = function () {
    var idx = 0
    var idxTime = 0
    var thisTime
    var i
    for (i = 0; i < this.saveNameListDataCount; i++) {
      if (this.saveDataList[i].size === 0) {
        continue
      }
      thisTime = savedata_Time(this.saveDataList[i].modif_time)
      if (idxTime > thisTime) {
        idx = i
        idxTime = thisTime
      }
    }
    return idx
  }

  // The first or the last save with data or without it, or 0.
  SavedataParam.prototype.FindSave_ = function (last, empty) {
    var count = this.saveNameListDataCount
    var i
    var idx
    for (i = 0; i < count; i++) {
      idx = last ? count - 1 - i : i
      if ((this.saveDataList[idx].size === 0) === empty) {
        return idx
      }
    }
    return 0
  }

  SavedataParam.prototype.GetFirstDataSave = function () {
    return this.FindSave_(false, false)
  }

  SavedataParam.prototype.GetLastDataSave = function () {
    return this.FindSave_(true, false)
  }

  SavedataParam.prototype.GetFirstEmptySave = function () {
    return this.FindSave_(false, true)
  }

  SavedataParam.prototype.GetLastEmptySave = function () {
    return this.FindSave_(true, true)
  }

  SavedataParam.prototype.GetSaveNameIndex = function (param) {
    var saveName = this.GetSaveName(param)
    var i
    for (i = 0; i < this.saveNameListDataCount; i++) {
      // TODO: saveName may contain wildcards
      if (this.saveDataList[i].saveName === saveName) {
        return i
      }
    }
    return 0
  }

  SavedataParam.prototype.WouldHaveMultiSaveName = function (param) {
    switch (param.S32[SAVEDATA_mode]) {
      case SCE_UTILITY_SAVEDATA_TYPE_LOAD:
      case SCE_UTILITY_SAVEDATA_TYPE_AUTOLOAD:
      case SCE_UTILITY_SAVEDATA_TYPE_SAVE:
      case SCE_UTILITY_SAVEDATA_TYPE_AUTOSAVE:
      case SCE_UTILITY_SAVEDATA_TYPE_MAKEDATASECURE:
      case SCE_UTILITY_SAVEDATA_TYPE_MAKEDATA:
      case SCE_UTILITY_SAVEDATA_TYPE_READDATASECURE:
      case SCE_UTILITY_SAVEDATA_TYPE_READDATA:
      case SCE_UTILITY_SAVEDATA_TYPE_WRITEDATASECURE:
      case SCE_UTILITY_SAVEDATA_TYPE_WRITEDATA:
      case SCE_UTILITY_SAVEDATA_TYPE_AUTODELETE:
      case SCE_UTILITY_SAVEDATA_TYPE_DELETE:
      case SCE_UTILITY_SAVEDATA_TYPE_ERASESECURE:
      case SCE_UTILITY_SAVEDATA_TYPE_ERASE:
      case SCE_UTILITY_SAVEDATA_TYPE_DELETEDATA:
        return false
      default:
        return true
    }
  }

  SavedataParam.prototype.ClearSFOCache = function () {
    this.sfoCache_ = {}
  }

  SavedataParam.prototype.LoadCachedSFO = function (path, orCreate) {
    var key = "$" + path
    var data
    var sfoFile
    if (this.sfoCache_[key] === undefined) {
      // Mark as not existing for later. If it fails to load, also keep it to
      // indicate failed.
      this.sfoCache_[key] = null
      data = pspFileSystem_ReadEntireFile(path, true)
      if (data) {
        sfoFile = new ParamSFOData()
        if (sfoFile.ReadSFO(data)) {
          this.sfoCache_[key] = sfoFile
        }
      }
    }

    if (!this.sfoCache_[key] && orCreate) {
      this.sfoCache_[key] = new ParamSFOData()
    }
    return this.sfoCache_[key]
  }

  SavedataParam.prototype.GetSaveCryptMode = function (param, saveDirName) {
    var dirPath = this.GetSaveFilePath(
      param,
      this.GetSaveDirOf(param, saveDirName)
    )
    var sfoFile = this.LoadCachedSFO(dirPath + "/" + SFO_FILENAME)
    var data
    if (sfoFile) {
      // save created in PPSSPP and not encrypted has '0' in SAVEDATA_PARAMS
      data = sfoFile.GetValueData("SAVEDATA_PARAMS")
      if (!data || !data.length) {
        return 0
      }
      switch (data[0]) {
        case 0:
          return 0
        case 0x01:
          return 1
        case 0x21:
          return 3
        case 0x41:
          return 5
        default:
          // Well, it's not zero, so yes.
          ERROR_LOG(
            "sceUtility",
            "Unexpected SAVEDATA_PARAMS hash flag: %02x",
            data[0]
          )
          return 1
      }
    }
    return 0
  }

  SavedataParam.prototype.IsInSaveDataList = function (saveName, count) {
    var i
    for (i = 0; i < count; i++) {
      if (this.saveDataList[i].saveName === saveName) {
        return true
      }
    }
    return false
  }

  // --- Core/Dialog/PSPSaveDialog.cpp ---

  // These are rough, it seems to take at least 100ms or so to init, and shutdown
  // depends on threads. Some games seem to required slightly longer delays to
  // work, so we try 200ms as a compromise.
  var SAVEDATA_INIT_DELAY_US = 200000
  var SAVEDATA_SHUTDOWN_DELAY_US = 2000

  // These are the only sizes which are allowed.
  // TODO: We should test what the different behavior is for each.
  var SAVEDATA_DIALOG_SIZE_V1 = 1480
  var SAVEDATA_DIALOG_SIZE_V2 = 1500
  var SAVEDATA_DIALOG_SIZE_V3 = 1536

  // enum DisplayState
  var DS_NONE = 0
  var DS_SAVE_LIST_CHOICE = 1
  var DS_SAVE_CONFIRM = 2
  var DS_SAVE_CONFIRM_OVERWRITE = 3
  var DS_SAVE_SAVING = 4
  var DS_SAVE_DONE = 5
  var DS_LOAD_LIST_CHOICE = 6
  var DS_LOAD_CONFIRM = 7
  var DS_LOAD_LOADING = 8
  var DS_LOAD_DONE = 9
  var DS_LOAD_NODATA = 10
  var DS_DELETE_LIST_CHOICE = 11
  var DS_DELETE_CONFIRM = 12
  var DS_DELETE_DELETING = 13
  var DS_DELETE_DONE = 14
  var DS_DELETE_NODATA = 15
  var DS_SAVE_FAILED = 16
  var DS_LOAD_FAILED = 17
  var DS_DELETE_FAILED = 18

  // enum SaveIOStatus
  var SAVEIO_NONE = 0
  // Finished, and the results taken.
  var SAVEIO_DONE = 2
  // Finished, but the request changes and bookkeeping haven't been taken yet.
  var SAVEIO_READY = 3

  function IsNotVisibleAction(type) {
    switch (type) {
      case SCE_UTILITY_SAVEDATA_TYPE_AUTOLOAD:
      case SCE_UTILITY_SAVEDATA_TYPE_AUTOSAVE:
      case SCE_UTILITY_SAVEDATA_TYPE_SIZES:
      case SCE_UTILITY_SAVEDATA_TYPE_LIST:
      case SCE_UTILITY_SAVEDATA_TYPE_FILES:
      case SCE_UTILITY_SAVEDATA_TYPE_GETSIZE:
      case SCE_UTILITY_SAVEDATA_TYPE_MAKEDATASECURE:
      case SCE_UTILITY_SAVEDATA_TYPE_MAKEDATA:
      case SCE_UTILITY_SAVEDATA_TYPE_WRITEDATASECURE:
      case SCE_UTILITY_SAVEDATA_TYPE_WRITEDATA:
      case SCE_UTILITY_SAVEDATA_TYPE_READDATASECURE:
      case SCE_UTILITY_SAVEDATA_TYPE_READDATA:
      case SCE_UTILITY_SAVEDATA_TYPE_ERASESECURE:
      case SCE_UTILITY_SAVEDATA_TYPE_ERASE:
      case SCE_UTILITY_SAVEDATA_TYPE_DELETEDATA:
      case SCE_UTILITY_SAVEDATA_TYPE_AUTODELETE:
        return true
    }
    return false
  }

  function PSPSaveDialog(type) {
    PSPDialog.call(this, type)
    this.display = DS_NONE
    this.param = new SavedataParam()
    this.request = dialog_CopyRequest(0, 0, SAVEDATA_PARAM_SIZE)
    // For detecting changes made by the game.
    this.originalRequest = new Uint8Array(SAVEDATA_PARAM_SIZE)
    this.requestAddr = 0
    this.currentSelectedSave = 0
    this.ioThreadStatus = SAVEIO_NONE

    // What the IO works with. StartIOThread sets them up and FinishIO takes the
    // results back.
    this.ioAction_ = DS_NONE
    this.ioDisplay_ = DS_NONE
    this.ioRequest_ = null
    // The request when the IO started, to tell what the IO changed.
    this.ioRequestStart_ = null
    this.ioParam_ = new SavedataParam()
    this.ioSaveDirName_ = ""
    this.ioListSaveDirName_ = ""
    this.ioDeleteDir_ = ""
  }
  dialog_Extend(PSPSaveDialog, PSPDialog)

  PSPSaveDialog.prototype.GetCommonParam = function () {
    return this.param.GetPspParam() ? this.request.S32 : null
  }

  // Takes the request from memory.
  PSPSaveDialog.prototype.ReadRequest_ = function (size) {
    var bytes = Memory_GetBytes(this.requestAddr, size)
    fillArray(this.request.U8, 0)
    this.request.U8.set(bytes)
    this.originalRequest.set(bytes)
  }

  PSPSaveDialog.prototype.Init = function (paramAddr) {
    var param = this.param
    var words = this.request.S32
    var check
    var gameName
    var saveName
    var fileName
    var mode
    var retval

    // Ignore if already running
    if (this.GetStatus() !== SCE_UTILITY_STATUS_NONE) {
      ERROR_LOG(
        "sceUtility",
        "A save request is already running, not starting a new one"
      )
      return SCE_ERROR_UTILITY_INVALID_STATUS
    }

    this.ioThreadStatus = SAVEIO_NONE

    this.requestAddr = 0
    check = PSPDialog_CheckRequest(paramAddr, [
      SAVEDATA_DIALOG_SIZE_V1,
      SAVEDATA_DIALOG_SIZE_V2,
      SAVEDATA_DIALOG_SIZE_V3,
    ])
    if (check < 0) {
      ERROR_LOG(
        "sceUtility",
        "sceUtilitySavedataInitStart: bad request at %08x: %08x",
        paramAddr,
        check
      )
      return check
    }
    if (!Memory_IsValid4AlignedAddress(paramAddr)) {
      return SCE_KERNEL_ERROR_BAD_ARGUMENT // untested
    }
    this.requestAddr = paramAddr

    this.ReadRequest_(Memory_Read_U32(paramAddr))

    // gameName/saveName/fileName become parts of paths under ms0:/PSP/SAVEDATA.
    // Reject ".." components so a request can't leave the save directory.
    // Separators alone stay in the save directory, so they're allowed.
    gameName = param.GetGameName(this.request)
    saveName = dialog_FixedString(this.request.U8, SAVEDATA_saveName, 20)
    fileName = param.GetFileName(this.request)
    if (
      savedata_HasParentDir(gameName) ||
      savedata_HasParentDir(saveName) ||
      savedata_HasParentDir(fileName)
    ) {
      ERROR_LOG(
        "sceUtility",
        "sceUtilitySavedataInitStart: '..' in name fields: %s %s %s",
        gameName,
        saveName,
        fileName
      )
      return SCE_ERROR_UTILITY_INVALID_PARAM_SIZE
    }

    mode = words[SAVEDATA_mode]
    param.SetIgnoreTextures(IsNotVisibleAction(mode))
    param.ClearSFOCache()
    retval = param.SetPspParam(this.request)

    INFO_LOG(
      "sceUtility",
      "sceUtilitySavedataInitStart(%08x) - %s (%d), title: %s save: %s file: %s",
      paramAddr,
      utilitySavedataTypeNames[mode] || "UNKNOWN",
      mode,
      gameName,
      saveName,
      fileName
    )

    this.yesnoChoice = 1
    switch (words[SAVEDATA_focus]) {
      case SCE_UTILITY_SAVEDATA_FOCUS_NAME:
        this.currentSelectedSave = param.GetSaveNameIndex(this.request)
        break
      case SCE_UTILITY_SAVEDATA_FOCUS_FIRSTLIST:
        this.currentSelectedSave = param.GetFirstListSave()
        break
      case SCE_UTILITY_SAVEDATA_FOCUS_LASTLIST:
        this.currentSelectedSave = param.GetLastListSave()
        break
      case SCE_UTILITY_SAVEDATA_FOCUS_LATEST:
        this.currentSelectedSave = param.GetLatestSave()
        break
      case SCE_UTILITY_SAVEDATA_FOCUS_OLDEST:
        this.currentSelectedSave = param.GetOldestSave()
        break
      case SCE_UTILITY_SAVEDATA_FOCUS_FIRSTDATA:
        this.currentSelectedSave = param.GetFirstDataSave()
        break
      case SCE_UTILITY_SAVEDATA_FOCUS_LASTDATA:
        this.currentSelectedSave = param.GetLastDataSave()
        break
      case SCE_UTILITY_SAVEDATA_FOCUS_FIRSTEMPTY:
        this.currentSelectedSave = param.GetFirstEmptySave()
        break
      case SCE_UTILITY_SAVEDATA_FOCUS_LASTEMPTY:
        this.currentSelectedSave = param.GetLastEmptySave()
        break
      default:
        WARN_LOG(
          "sceUtility",
          "Unknown save list focus option: %d",
          words[SAVEDATA_focus]
        )
        this.currentSelectedSave = 0
        break
    }

    if (!param.WouldHaveMultiSaveName(this.request)) {
      this.currentSelectedSave = 0
    }

    switch (mode) {
      case SCE_UTILITY_SAVEDATA_TYPE_LOAD:
        if (param.GetFileInfo(0).size !== 0) {
          if (param.GetFileInfo(0).broken) {
            words[DIALOG_result] = SCE_UTILITY_SAVEDATA_ERROR_LOAD_DATA_BROKEN
            this.display = DS_LOAD_FAILED
          } else {
            this.display = DS_LOAD_CONFIRM
          }
        } else {
          this.display = DS_LOAD_NODATA
        }
        break
      case SCE_UTILITY_SAVEDATA_TYPE_LISTLOAD:
        this.display =
          param.GetFilenameCount() === 0 ? DS_LOAD_NODATA : DS_LOAD_LIST_CHOICE
        break
      case SCE_UTILITY_SAVEDATA_TYPE_SAVE:
        if (param.GetFileInfo(0).size !== 0) {
          this.yesnoChoice = 0
          this.display = DS_SAVE_CONFIRM_OVERWRITE
        } else {
          this.display = DS_SAVE_CONFIRM
        }
        break
      case SCE_UTILITY_SAVEDATA_TYPE_LISTSAVE:
        this.display = DS_SAVE_LIST_CHOICE
        break
      case SCE_UTILITY_SAVEDATA_TYPE_LISTALLDELETE:
      case SCE_UTILITY_SAVEDATA_TYPE_LISTDELETE:
        this.display =
          param.GetFilenameCount() === 0
            ? DS_DELETE_NODATA
            : DS_DELETE_LIST_CHOICE
        break
      case SCE_UTILITY_SAVEDATA_TYPE_DELETE:
        if (param.GetFileInfo(0).size !== 0) {
          this.yesnoChoice = 0
          this.display = DS_DELETE_CONFIRM
        } else {
          this.display = DS_DELETE_NODATA
        }
        break
      default:
        this.display = DS_NONE
        if (!IsNotVisibleAction(mode)) {
          ERROR_LOG(
            "sceUtility",
            "Load/Save function %d not coded. Title: %s Save: %s File: %s",
            mode,
            gameName,
            saveName,
            fileName
          )
          words[DIALOG_result] = 0
          this.ChangeStatusInit(SAVEDATA_INIT_DELAY_US)
          // Return 0 should allow the game to continue, but missing function must
          // be implemented and returning the right value or the game can block.
          return 0
        }
        break
    }

    if (retval < 0) {
      this.ChangeStatusShutdown(SAVEDATA_SHUTDOWN_DELAY_US)
    } else {
      this.ChangeStatusInit(SAVEDATA_INIT_DELAY_US)
    }

    param.ClearSFOCache()
    this.InitCommon()
    this.UpdateButtons()
    this.StartFade(true)

    INFO_LOG("sceUtility", "Return value: %d", retval)
    return retval
  }

  PSPSaveDialog.prototype.GetSelectedSaveDirName = function () {
    switch (this.request.S32[SAVEDATA_mode]) {
      case SCE_UTILITY_SAVEDATA_TYPE_LOAD:
      case SCE_UTILITY_SAVEDATA_TYPE_AUTOLOAD:
      case SCE_UTILITY_SAVEDATA_TYPE_SAVE:
      case SCE_UTILITY_SAVEDATA_TYPE_AUTOSAVE:
      case SCE_UTILITY_SAVEDATA_TYPE_AUTODELETE:
      case SCE_UTILITY_SAVEDATA_TYPE_DELETE:
      case SCE_UTILITY_SAVEDATA_TYPE_MAKEDATASECURE:
      case SCE_UTILITY_SAVEDATA_TYPE_MAKEDATA:
      case SCE_UTILITY_SAVEDATA_TYPE_READDATASECURE:
      case SCE_UTILITY_SAVEDATA_TYPE_READDATA:
      case SCE_UTILITY_SAVEDATA_TYPE_WRITEDATASECURE:
      case SCE_UTILITY_SAVEDATA_TYPE_WRITEDATA:
      case SCE_UTILITY_SAVEDATA_TYPE_ERASESECURE:
      case SCE_UTILITY_SAVEDATA_TYPE_ERASE:
      case SCE_UTILITY_SAVEDATA_TYPE_DELETEDATA:
        return this.param.GetSaveDirName(this.request, -1)

      // SIZES ignores saveName it seems.

      default:
        return this.param.GetSaveDirName(this.request, this.currentSelectedSave)
    }
  }

  // JS: title is what the DB_* of the C++ choose.
  PSPSaveDialog.prototype.DisplayBanner = function (title) {
    var textStyle
    PPGeDrawRect(0, 0, 480, 23, this.CalcFadedColor(0x65636358))
    textStyle = this.FadedStyle(PPGeAlign_BOX_VCENTER, 0.6)
    textStyle.hasShadow = false
    // TODO: Draw a hexagon icon
    dialog_DrawSquare(this, 10, 6, 12, 12)
    PPGeDrawText(dialog_T(title), 30, 11, textStyle)
  }

  // The icon of a save, fitted to h and centered in w: { x, w } of the image.
  function savedata_DrawIcon(dialog, texture, x, y, w, h, imageStyle) {
    var tw
    var th
    var scaledW
    var left
    texture.SetTexture()
    tw = texture.Width()
    th = texture.Height()
    scaledW = Math.floor(tw * (h / th))
    left = x + (w - scaledW) / 2

    // The PSP draws save icons over black, so their transparent parts come out
    // black (#22280).
    PPGeDrawRect(
      left,
      y,
      left + scaledW,
      y + h,
      dialog.CalcFadedColor(0xff000000)
    )
    PPGeDrawImage(left, y, scaledW, h, 0, 0, 1, 1, tw, th, imageStyle)
    return { x: left, w: scaledW }
  }

  PSPSaveDialog.prototype.DisplaySaveList = function () {
    var count = this.param.GetFilenameCount()
    var selected = this.currentSelectedSave
    var fileInfo
    var imageStyle
    var hasIcon
    var x
    var y
    var w
    var h
    var drawn
    var bc
    var b = 1.2
    var i
    for (i = 0; i < count; i++) {
      imageStyle = this.FadedImageStyle()
      fileInfo = this.param.GetFileInfo(i)
      hasIcon = !!fileInfo.texture && fileInfo.texture.IsValid()
      if (fileInfo.size === 0 && hasIcon) {
        imageStyle.color = this.CalcFadedColor(0xff777777)
      }

      // Calc save image position on screen
      y = 97
      if (i !== selected) {
        w = 81
        h = 45
        x = 58.5
      } else {
        w = 144
        h = 80
        x = 27
      }
      if (i < selected) {
        y -= 13 + 45 * (selected - i)
      } else if (i > selected) {
        y += 48 + 45 * (i - selected)
      }

      // Skip if it's well outside the screen.
      if (y > 472 || y < -200) {
        continue
      }

      if (hasIcon) {
        drawn = savedata_DrawIcon(
          this,
          fileInfo.texture,
          x,
          y,
          w,
          h,
          imageStyle
        )
        x = drawn.x
        w = drawn.w
      } else {
        PPGeDrawRect(x, y, x + w, y + h, 0x88666666)
      }
      if (i === selected) {
        bc = this.CalcFadedColor(0xd0ffffff)
        PPGeDrawRect(x - b, y - b, x + w + b, y, bc) // top border
        PPGeDrawRect(x - b, y, x, y + h, bc) // left border
        PPGeDrawRect(x - b, y + h, x + w + b, y + h + b, bc) // bottom border
        PPGeDrawRect(x + w, y, x + w + b, y + h, bc) // right border
      }
      PPGeSetDefaultTexture()
    }

    if (
      (this.IsButtonPressed(CTRL_UP) || this.IsButtonHeld(CTRL_UP)) &&
      this.currentSelectedSave > 0
    ) {
      this.currentSelectedSave--
    } else if (
      (this.IsButtonPressed(CTRL_DOWN) || this.IsButtonHeld(CTRL_DOWN)) &&
      this.currentSelectedSave < count - 1
    ) {
      this.currentSelectedSave++
    }
  }

  PSPSaveDialog.prototype.DisplaySaveIcon = function (checkExists) {
    var imageStyle = this.FadedImageStyle()
    var curSave = this.param.GetFileInfo(this.currentSelectedSave)
    if (curSave.size === 0 && checkExists) {
      imageStyle.color = this.CalcFadedColor(0xff777777)
    }
    if (curSave.texture && curSave.texture.IsValid()) {
      savedata_DrawIcon(this, curSave.texture, 27, 97, 144, 80, imageStyle)
    } else {
      PPGeDisableTexture()
      PPGeDrawImage(27, 97, 144, 80, 0, 0, 1, 1, 256, 256, imageStyle)
    }
    PPGeSetDefaultTexture()
  }

  function savedata_Pad(value, digits) {
    var text = String(value)
    while (text.length < digits) {
      text = "0" + text
    }
    return text
  }

  function FormatSaveHourMin(t) {
    var am_pm = "AM"
    var hour = t.tm_hour
    if (g_Config.iTimeFormat === 1) {
      if (hour >= 12) {
        am_pm = "PM"
      }
      hour = hour % 12 || 12
      return (
        savedata_Pad(hour, 2) + ":" + savedata_Pad(t.tm_min, 2) + " " + am_pm
      )
    }
    return savedata_Pad(hour, 2) + ":" + savedata_Pad(t.tm_min, 2)
  }

  function FormatSaveDate(t) {
    var year = savedata_Pad(t.tm_year + 1900, 4)
    var month = savedata_Pad(t.tm_mon + 1, 2)
    var day = savedata_Pad(t.tm_mday, 2)
    switch (g_Config.iDateFormat) {
      case 1:
        return month + "/" + day + "/" + year
      case 2:
        return day + "/" + month + "/" + year
      default:
        return year + "/" + month + "/" + day
    }
  }

  PSPSaveDialog.prototype.DisplaySaveDataInfo1 = function () {
    var saveInfo = this.param.GetFileInfo(this.currentSelectedSave)
    var saveTitleStyle = this.FadedStyle(PPGeAlign_BOX_LEFT, 0.55)
    var titleStyle
    var textStyle

    if (saveInfo.broken) {
      textStyle = this.FadedStyle(PPGeAlign_BOX_VCENTER, 0.6)
      PPGeDrawText(dialog_T("Corrupted Data"), 180, 136, textStyle)
      PPGeDrawText(saveInfo.title, 175, 159, saveTitleStyle)
    } else if (saveInfo.size === 0) {
      textStyle = this.FadedStyle(PPGeAlign_BOX_VCENTER, 0.6)
      PPGeDrawText(dialog_T("NEW DATA"), 180, 136, textStyle)
    } else {
      PPGeDrawRect(180, 136, 480, 137, this.CalcFadedColor(0xffffffff))

      titleStyle = this.FadedStyle(PPGeAlign_BOX_BOTTOM, 0.6)
      titleStyle.color = this.CalcFadedColor(0xffc0c0c0)
      textStyle = this.FadedStyle(PPGeAlign_BOX_LEFT, 0.5)

      PPGeDrawText(saveInfo.title, 180, 136, titleStyle)
      PPGeDrawText(
        FormatSaveDate(saveInfo.modif_time) +
          "   " +
          FormatSaveHourMin(saveInfo.modif_time) +
          "  " +
          Math.floor(saveInfo.size / 1024) +
          " KB",
        180,
        137,
        textStyle
      )
      PPGeDrawText(saveInfo.saveTitle, 175, 159, saveTitleStyle)
      PPGeDrawTextWrapped(
        saveInfo.saveDetail,
        175,
        181,
        480 - 175,
        250 - 181,
        textStyle
      )
    }
  }

  PSPSaveDialog.prototype.DisplaySaveDataInfo2 = function (showNewData) {
    var saveInfo = this.param.GetFileInfo(this.currentSelectedSave)
    var modif_time
    var save_title
    var data_size
    if (showNewData || saveInfo.size === 0) {
      modif_time = fs_tm(Date.now())
      save_title = dialog_FixedString(
        this.request.U8,
        SAVEDATA_savedataTitle,
        128
      )
      // TODO: Account for icon, etc., etc.
      data_size = this.request.S32[SAVEDATA_dataSize] >>> 0
    } else {
      modif_time = saveInfo.modif_time
      save_title = saveInfo.saveTitle
      data_size = saveInfo.size
    }

    PPGeDrawText(
      save_title +
        "\n" +
        FormatSaveDate(modif_time) +
        "  " +
        FormatSaveHourMin(modif_time) +
        "\n" +
        Math.floor(data_size / 1024) +
        " KB",
      8,
      200,
      this.FadedStyle(PPGeAlign_BOX_LEFT, 0.5)
    )
  }

  PSPSaveDialog.prototype.DisplayMessage = function (text, hasYesNo) {
    var textStyle = this.FadedStyle(PPGeAlign_BOX_CENTER, DIALOG_FONT_SCALE)
    var WRAP_WIDTH = 254
    var y = 136
    var h = PPGeMeasureText(
      text,
      DIALOG_FONT_SCALE,
      PPGE_LINE_WRAP_WORD,
      WRAP_WIDTH
    ).h
    var h2 = h / 2
    var x
    var y2
    var w
    var choice
    if (hasYesNo) {
      x = this.yesnoChoice === 1 ? 302 : 366
      choice = PPGeMeasureText(
        dialog_T(this.yesnoChoice === 1 ? "Yes" : "No"),
        DIALOG_FONT_SCALE
      )
      w = choice.w / 2 + 5.5
      h = choice.h / 2
      y2 = y + h2 + 4
      h2 += h + 4
      y = 132 - h
      PPGeDrawRect(
        x - w,
        y2 - h,
        x + w,
        y2 + h,
        this.CalcFadedColor(0x40c0c0c0)
      )
      PPGeDrawText(dialog_T("Yes"), 302, y2, textStyle)
      PPGeDrawText(dialog_T("No"), 366, y2, textStyle)
      if (this.IsButtonPressed(CTRL_LEFT) && this.yesnoChoice === 0) {
        this.yesnoChoice = 1
      } else if (this.IsButtonPressed(CTRL_RIGHT) && this.yesnoChoice === 1) {
        this.yesnoChoice = 0
      }
    }
    PPGeDrawTextWrapped(text, 334, y, WRAP_WIDTH, 0, textStyle)
    PPGeDrawRect(
      202,
      122 - h2,
      466,
      123 - h2,
      this.CalcFadedColor(0xffffffff)
    )
    PPGeDrawRect(
      202,
      150 + h2,
      466,
      151 + h2,
      this.CalcFadedColor(0xffffffff)
    )
  }

  // Closes the dialog with a result, or without changing it.
  PSPSaveDialog.prototype.Finish_ = function (result) {
    if (result !== undefined) {
      this.request.S32[DIALOG_result] = result
    }
    this.StartFade(false)
  }

  // Draws one of the lists, and its buttons.
  PSPSaveDialog.prototype.DrawList_ = function (banner) {
    this.StartDraw()
    this.DisplaySaveList()
    this.DisplaySaveDataInfo1()
    this.DisplayButtons(DS_BUTTON_OK | DS_BUTTON_CANCEL)
    this.DisplayBanner(banner)
  }

  // Draws a message about the selected save. flags: DS_BUTTON_*, or 0 for none.
  PSPSaveDialog.prototype.DrawMessage_ = function (
    banner,
    text,
    hasYesNo,
    flags
  ) {
    this.DisplayMessage(text, hasYesNo)
    if (flags) {
      this.DisplayButtons(flags)
    }
    this.DisplayBanner(banner)
  }

  // Whether No or the cancel button were chosen.
  PSPSaveDialog.prototype.IsRefused_ = function () {
    return (
      this.IsButtonPressed(this.cancelButtonFlag) ||
      (this.IsButtonPressed(this.okButtonFlag) && this.yesnoChoice === 0)
    )
  }

  PSPSaveDialog.prototype.Update = function (animSpeed) {
    var size
    var bytes
    var i
    if (this.GetStatus() !== SCE_UTILITY_STATUS_RUNNING) {
      return SCE_ERROR_UTILITY_INVALID_STATUS
    }

    if (!this.param.GetPspParam()) {
      this.ChangeStatusShutdown(SAVEDATA_SHUTDOWN_DELAY_US)
      return 0
    }

    if (this.pendingStatus !== SCE_UTILITY_STATUS_RUNNING) {
      // We're actually done, we're just waiting to tell the game that.
      return 0
    }

    // The struct may have been updated by the game.  This happens in "Where Is My
    // Heart?"
    // Check if it has changed, reload it.
    // TODO: Cut down on preloading?  This rebuilds the list from scratch.
    size = Math.min(
      SAVEDATA_PARAM_SIZE,
      Memory_Read_U32(this.requestAddr) >>> 0
    )
    bytes = Memory_GetBytes(this.requestAddr, size)
    for (i = 0; i < size; i++) {
      if (bytes[i] !== this.originalRequest[i]) {
        this.ReadRequest_(size)
        this.param.SetPspParam(this.request)
        break
      }
    }

    this.param.ClearSFOCache()
    this.UpdateButtons()
    this.UpdateFade(animSpeed)

    this.UpdateCommon()

    this.UpdateDisplay_()

    if (
      this.ReadStatus() === SCE_UTILITY_STATUS_FINISHED ||
      this.pendingStatus === SCE_UTILITY_STATUS_FINISHED
    ) {
      Memory_MemcpyFrom(
        this.requestAddr,
        this.request.U8.subarray(0, this.request.S32[DIALOG_size])
      )
    }
    this.param.ClearSFOCache()

    return 0
  }

  // The switch of Update.
  PSPSaveDialog.prototype.UpdateDisplay_ = function () {
    var mode = this.request.S32[SAVEDATA_mode]
    var isDeleteList =
      mode === SCE_UTILITY_SAVEDATA_TYPE_LISTDELETE ||
      mode === SCE_UTILITY_SAVEDATA_TYPE_LISTALLDELETE

    switch (this.display) {
      case DS_SAVE_LIST_CHOICE:
        this.DrawList_("Save")
        if (this.IsButtonPressed(this.cancelButtonFlag)) {
          this.Finish_(SCE_UTILITY_DIALOG_RESULT_CANCEL)
        } else if (this.IsButtonPressed(this.okButtonFlag)) {
          // Save exist, ask user confirm
          if (this.param.GetFileInfo(this.currentSelectedSave).size > 0) {
            this.yesnoChoice = 0
            this.display = DS_SAVE_CONFIRM_OVERWRITE
          } else {
            this.display = DS_SAVE_SAVING
            this.StartIOThread()
          }
        }
        this.EndDraw()
        break
      case DS_SAVE_CONFIRM:
        this.StartDraw()
        this.DisplaySaveIcon(false)
        this.DisplaySaveDataInfo2(true)
        this.DrawMessage_(
          "Save",
          dialog_T("Confirm Save"),
          true,
          DS_BUTTON_OK | DS_BUTTON_CANCEL
        )
        if (this.IsRefused_()) {
          this.Finish_(SCE_UTILITY_DIALOG_RESULT_CANCEL)
        } else if (this.IsButtonPressed(this.okButtonFlag)) {
          this.display = DS_SAVE_SAVING
          this.StartIOThread()
        }
        this.EndDraw()
        break
      case DS_SAVE_CONFIRM_OVERWRITE:
        this.StartDraw()
        this.DisplaySaveIcon(true)
        this.DisplaySaveDataInfo2(false)
        this.DrawMessage_(
          "Save",
          dialog_T("Confirm Overwrite"),
          true,
          DS_BUTTON_OK | DS_BUTTON_CANCEL
        )
        if (this.IsRefused_()) {
          if (mode !== SCE_UTILITY_SAVEDATA_TYPE_SAVE) {
            this.display = DS_SAVE_LIST_CHOICE
          } else {
            this.Finish_(SCE_UTILITY_DIALOG_RESULT_CANCEL)
          }
        } else if (this.IsButtonPressed(this.okButtonFlag)) {
          this.display = DS_SAVE_SAVING
          this.StartIOThread()
        }
        this.EndDraw()
        break
      case DS_SAVE_SAVING:
        this.FinishIO()
        this.StartDraw()
        this.DisplaySaveIcon(true)
        this.DisplaySaveDataInfo2(true)
        this.DrawMessage_("Save", dialog_T("Saving"), false, 0)
        this.EndDraw()
        break
      case DS_SAVE_FAILED:
        this.StartDraw()
        this.DisplaySaveIcon(true)
        this.DisplaySaveDataInfo2(true)
        this.DrawMessage_(
          "Save",
          dialog_T("SavingFailed"),
          false,
          DS_BUTTON_CANCEL
        )
        if (this.IsButtonPressed(this.cancelButtonFlag)) {
          // Go back to the list so they can try again.
          if (mode !== SCE_UTILITY_SAVEDATA_TYPE_SAVE) {
            this.display = DS_SAVE_LIST_CHOICE
          } else {
            this.Finish_(SCE_UTILITY_DIALOG_RESULT_CANCEL)
          }
        }
        this.EndDraw()
        break
      case DS_SAVE_DONE:
        this.StartDraw()
        this.DisplaySaveIcon(true)
        this.DisplaySaveDataInfo2(false)
        this.DrawMessage_(
          "Save",
          dialog_T("Save completed"),
          false,
          DS_BUTTON_CANCEL
        )
        if (this.IsButtonPressed(this.cancelButtonFlag)) {
          // Set the save to use for autosave and autoload
          this.param.SetSelectedSave(
            this.param.GetFileInfo(this.currentSelectedSave).idx
          )
          this.Finish_(SCE_UTILITY_DIALOG_RESULT_SUCCESS)
        }
        this.EndDraw()
        break

      case DS_LOAD_LIST_CHOICE:
        this.DrawList_("Load")
        if (this.IsButtonPressed(this.cancelButtonFlag)) {
          this.Finish_(SCE_UTILITY_DIALOG_RESULT_CANCEL)
        } else if (this.IsButtonPressed(this.okButtonFlag)) {
          this.display = DS_LOAD_LOADING
          this.StartIOThread()
        }
        this.EndDraw()
        break
      case DS_LOAD_CONFIRM:
        this.StartDraw()
        this.DisplaySaveIcon(true)
        this.DisplaySaveDataInfo2(false)
        this.DrawMessage_(
          "Load",
          dialog_T("ConfirmLoad"),
          true,
          DS_BUTTON_OK | DS_BUTTON_CANCEL
        )
        if (this.IsRefused_()) {
          this.Finish_(SCE_UTILITY_DIALOG_RESULT_CANCEL)
        } else if (this.IsButtonPressed(this.okButtonFlag)) {
          this.display = DS_LOAD_LOADING
          this.StartIOThread()
        }
        this.EndDraw()
        break
      case DS_LOAD_LOADING:
        this.FinishIO()
        this.StartDraw()
        this.DisplaySaveIcon(true)
        this.DisplaySaveDataInfo2(false)
        this.DrawMessage_("Load", dialog_T("Loading"), false, 0)
        this.EndDraw()
        break
      case DS_LOAD_FAILED:
        this.StartDraw()
        this.DisplaySaveIcon(true)
        this.DisplaySaveDataInfo2(false)
        this.DrawMessage_(
          "Load",
          dialog_T("LoadingFailed"),
          false,
          DS_BUTTON_CANCEL
        )
        if (this.IsButtonPressed(this.cancelButtonFlag)) {
          // Go back to the list so they can try again.
          if (mode !== SCE_UTILITY_SAVEDATA_TYPE_LOAD) {
            this.display = DS_LOAD_LIST_CHOICE
          } else {
            this.Finish_()
          }
        }
        this.EndDraw()
        break
      case DS_LOAD_DONE:
        this.StartDraw()
        this.DisplaySaveIcon(true)
        this.DisplaySaveDataInfo2(false)
        this.DrawMessage_(
          "Load",
          dialog_T("Load completed"),
          false,
          DS_BUTTON_CANCEL
        )
        // Allow OK to be pressed as well to confirm the save.
        // The PSP only allows cancel, but that's generally not great UX.
        // Allowing this here makes it quicker for most users to get into the
        // actual game.
        if (
          this.IsButtonPressed(this.cancelButtonFlag) ||
          this.IsButtonPressed(this.okButtonFlag)
        ) {
          // Set the save to use for autosave and autoload
          this.param.SetSelectedSave(
            this.param.GetFileInfo(this.currentSelectedSave).idx
          )
          this.Finish_(SCE_UTILITY_DIALOG_RESULT_SUCCESS)
        }
        this.EndDraw()
        break
      case DS_LOAD_NODATA:
        this.StartDraw()
        this.DrawMessage_(
          "Load",
          dialog_T("There is no data"),
          false,
          DS_BUTTON_CANCEL
        )
        if (this.IsButtonPressed(this.cancelButtonFlag)) {
          this.Finish_(SCE_UTILITY_SAVEDATA_ERROR_LOAD_NO_DATA)
        }
        this.EndDraw()
        break

      case DS_DELETE_LIST_CHOICE:
        this.DrawList_("Delete")
        if (this.IsButtonPressed(this.cancelButtonFlag)) {
          this.Finish_(SCE_UTILITY_DIALOG_RESULT_CANCEL)
        } else if (this.IsButtonPressed(this.okButtonFlag)) {
          this.yesnoChoice = 0
          this.display = DS_DELETE_CONFIRM
        }
        this.EndDraw()
        break
      case DS_DELETE_CONFIRM:
        this.StartDraw()
        this.DisplaySaveIcon(true)
        this.DisplaySaveDataInfo2(false)
        this.DrawMessage_(
          "Delete",
          dialog_T("DeleteConfirm"),
          true,
          DS_BUTTON_OK | DS_BUTTON_CANCEL
        )
        if (this.IsRefused_()) {
          if (isDeleteList) {
            this.display = DS_DELETE_LIST_CHOICE
          } else {
            this.Finish_(SCE_UTILITY_DIALOG_RESULT_CANCEL)
          }
        } else if (this.IsButtonPressed(this.okButtonFlag)) {
          this.display = DS_DELETE_DELETING
          this.StartIOThread()
        }
        this.EndDraw()
        break
      case DS_DELETE_DELETING:
        this.FinishIO()
        this.StartDraw()
        this.DrawMessage_("Delete", dialog_T("Deleting"), false, 0)
        this.EndDraw()
        break
      case DS_DELETE_FAILED:
        this.StartDraw()
        this.DrawMessage_(
          "Delete",
          dialog_T("DeleteFailed"),
          false,
          DS_BUTTON_CANCEL
        )
        if (this.IsButtonPressed(this.cancelButtonFlag)) {
          if (isDeleteList) {
            this.display = DS_DELETE_LIST_CHOICE
          } else {
            this.Finish_()
          }
        }
        this.EndDraw()
        break
      case DS_DELETE_DONE:
        this.StartDraw()
        this.DrawMessage_(
          "Delete",
          dialog_T("Delete completed"),
          false,
          DS_BUTTON_CANCEL
        )
        if (this.IsButtonPressed(this.cancelButtonFlag)) {
          if (this.param.GetFilenameCount() === 0) {
            this.display = DS_DELETE_NODATA
          } else if (isDeleteList) {
            if (this.currentSelectedSave > this.param.GetFilenameCount() - 1) {
              this.currentSelectedSave = this.param.GetFilenameCount() - 1
            }
            this.display = DS_DELETE_LIST_CHOICE
          } else {
            this.Finish_(SCE_UTILITY_DIALOG_RESULT_SUCCESS)
          }
        }
        this.EndDraw()
        break
      case DS_DELETE_NODATA:
        this.StartDraw()
        this.DrawMessage_(
          "Delete",
          dialog_T("There is no data"),
          false,
          DS_BUTTON_CANCEL
        )
        if (this.IsButtonPressed(this.cancelButtonFlag)) {
          this.Finish_(SCE_UTILITY_SAVEDATA_ERROR_DELETE_NO_DATA)
        }
        this.EndDraw()
        break

      case DS_NONE: // For action which display nothing
        if (this.ioThreadStatus === SAVEIO_NONE) {
          this.StartIOThread()
        } else {
          this.FinishIO()
          this.ChangeStatus(SCE_UTILITY_STATUS_FINISHED, 0)
        }
        break

      default:
        this.ChangeStatus(SCE_UTILITY_STATUS_FINISHED, 0)
        break
    }
  }

  // Of the dialog, it only touches the io* members (see StartIOThread and
  // FinishIO).
  PSPSaveDialog.prototype.ExecuteIOAction = function () {
    var words = this.ioRequest_.S32
    this.ioParam_.ClearSFOCache()
    this.ioDisplay_ = this.ioAction_
    switch (this.ioAction_) {
      case DS_LOAD_LOADING:
        words[DIALOG_result] = this.ioParam_.Load(
          this.ioRequest_,
          this.ioSaveDirName_
        )
        this.ioDisplay_ =
          words[DIALOG_result] === 0 ? DS_LOAD_DONE : DS_LOAD_FAILED
        break
      case DS_SAVE_SAVING:
        this.ioDisplay_ =
          this.ioParam_.Save(this.ioRequest_, this.ioSaveDirName_) === 0
            ? DS_SAVE_DONE
            : DS_SAVE_FAILED
        break
      case DS_DELETE_DELETING:
        if (this.ioParam_.Delete(this.ioRequest_, this.ioDeleteDir_)) {
          words[DIALOG_result] = 0
          this.ioDisplay_ = DS_DELETE_DONE
        } else {
          this.ioDisplay_ = DS_DELETE_FAILED
        }
        break
      case DS_NONE:
        this.ExecuteNotVisibleIOAction()
        break
    }

    this.ioParam_.ClearSFOCache()
    this.ioThreadStatus = SAVEIO_READY
  }

  // What a mode that shows no dialog returns without a memory stick, or 0 for one
  // not tested on hardware. They all start fine and fail when they run
  // (pspautotests utility/savedata/nomemstick).
  function NoMemstickResult(mode) {
    switch (mode) {
      case SCE_UTILITY_SAVEDATA_TYPE_AUTOLOAD:
        return SCE_UTILITY_SAVEDATA_ERROR_LOAD_NO_MS
      case SCE_UTILITY_SAVEDATA_TYPE_AUTOSAVE:
        return SCE_UTILITY_SAVEDATA_ERROR_SAVE_NO_MS
      case SCE_UTILITY_SAVEDATA_TYPE_AUTODELETE:
        return SCE_UTILITY_SAVEDATA_ERROR_DELETE_NO_MS
      case SCE_UTILITY_SAVEDATA_TYPE_SIZES:
        return SCE_UTILITY_SAVEDATA_ERROR_SIZES_NO_MS
      case SCE_UTILITY_SAVEDATA_TYPE_LIST:
      case SCE_UTILITY_SAVEDATA_TYPE_FILES:
      case SCE_UTILITY_SAVEDATA_TYPE_MAKEDATASECURE:
      case SCE_UTILITY_SAVEDATA_TYPE_MAKEDATA:
      case SCE_UTILITY_SAVEDATA_TYPE_READDATASECURE:
      case SCE_UTILITY_SAVEDATA_TYPE_READDATA:
      case SCE_UTILITY_SAVEDATA_TYPE_WRITEDATASECURE:
      case SCE_UTILITY_SAVEDATA_TYPE_WRITEDATA:
      case SCE_UTILITY_SAVEDATA_TYPE_ERASESECURE:
      case SCE_UTILITY_SAVEDATA_TYPE_ERASE:
      case SCE_UTILITY_SAVEDATA_TYPE_DELETEDATA:
      case SCE_UTILITY_SAVEDATA_TYPE_GETSIZE:
        return SCE_UTILITY_SAVEDATA_ERROR_RW_NO_MEMSTICK
      default:
        return 0
    }
  }

  PSPSaveDialog.prototype.ExecuteNotVisibleIOAction = function () {
    var request = this.ioRequest_
    var io = this.ioParam_
    var mode = request.S32[SAVEDATA_mode]
    var result = request.S32[DIALOG_result]
    var noMemstickResult
    if (MemoryStick_State() !== PSP_MEMORYSTICK_STATE_INSERTED) {
      noMemstickResult = NoMemstickResult(mode)
      if (noMemstickResult !== 0) {
        request.S32[DIALOG_result] = noMemstickResult
        return
      }
    }

    switch (mode) {
      case SCE_UTILITY_SAVEDATA_TYPE_LOAD: // Only load and exit
      case SCE_UTILITY_SAVEDATA_TYPE_AUTOLOAD:
        result = io.Load(request, this.ioSaveDirName_)
        break
      case SCE_UTILITY_SAVEDATA_TYPE_SAVE: // Only save and exit
      case SCE_UTILITY_SAVEDATA_TYPE_AUTOSAVE:
        result = io.Save(request, this.ioSaveDirName_)
        break
      case SCE_UTILITY_SAVEDATA_TYPE_SIZES:
        result = io.GetSizes(request)
        break
      case SCE_UTILITY_SAVEDATA_TYPE_LIST:
        io.GetList(request)
        result = 0
        break
      case SCE_UTILITY_SAVEDATA_TYPE_FILES:
        result = io.GetFilesList(
          request,
          this.requestAddr,
          this.ioListSaveDirName_
        )
        break
      case SCE_UTILITY_SAVEDATA_TYPE_GETSIZE:
        result = io.GetSize(request) ? 0 : SCE_UTILITY_SAVEDATA_ERROR_RW_NO_DATA
        break
      case SCE_UTILITY_SAVEDATA_TYPE_DELETEDATA:
        result = io.Delete(request, this.ioDeleteDir_)
          ? 0
          : SCE_UTILITY_SAVEDATA_ERROR_RW_NO_DATA
        break
      case SCE_UTILITY_SAVEDATA_TYPE_AUTODELETE:
      case SCE_UTILITY_SAVEDATA_TYPE_DELETE:
        result = io.Delete(request, this.ioDeleteDir_)
          ? 0
          : SCE_UTILITY_SAVEDATA_ERROR_DELETE_NO_DATA
        break
      // TODO: Should reset the directory's other files.
      case SCE_UTILITY_SAVEDATA_TYPE_MAKEDATA:
      case SCE_UTILITY_SAVEDATA_TYPE_MAKEDATASECURE:
        result = io.Save(
          request,
          this.ioSaveDirName_,
          mode === SCE_UTILITY_SAVEDATA_TYPE_MAKEDATASECURE
        )
        if (result === SCE_UTILITY_SAVEDATA_ERROR_SAVE_MS_NOSPACE) {
          result = SCE_UTILITY_SAVEDATA_ERROR_RW_MEMSTICK_FULL
        }
        break
      case SCE_UTILITY_SAVEDATA_TYPE_WRITEDATA:
      case SCE_UTILITY_SAVEDATA_TYPE_WRITEDATASECURE:
        result = io.Save(
          request,
          this.ioSaveDirName_,
          mode === SCE_UTILITY_SAVEDATA_TYPE_WRITEDATASECURE
        )
        break
      case SCE_UTILITY_SAVEDATA_TYPE_READDATA:
      case SCE_UTILITY_SAVEDATA_TYPE_READDATASECURE:
        result = io.Load(
          request,
          this.ioSaveDirName_,
          mode === SCE_UTILITY_SAVEDATA_TYPE_READDATASECURE
        )
        if (result === SCE_UTILITY_SAVEDATA_ERROR_LOAD_DATA_BROKEN) {
          result = SCE_UTILITY_SAVEDATA_ERROR_RW_DATA_BROKEN
        }
        if (result === SCE_UTILITY_SAVEDATA_ERROR_LOAD_NO_DATA) {
          result = SCE_UTILITY_SAVEDATA_ERROR_RW_NO_DATA
        }
        break
      case SCE_UTILITY_SAVEDATA_TYPE_ERASE:
      case SCE_UTILITY_SAVEDATA_TYPE_ERASESECURE:
        result = io.DeleteData(request)
        break
    }
    request.S32[DIALOG_result] = result
  }

  // JS: does it all at once.
  PSPSaveDialog.prototype.StartIOThread = function () {
    var mode = this.request.S32[SAVEDATA_mode]
    var display = this.display

    this.ioAction_ = display
    this.ioRequest_ = dialog_CopyRequest(0, 0, SAVEDATA_PARAM_SIZE)
    this.ioRequest_.U8.set(this.request.U8)
    this.ioRequestStart_ = new Uint8Array(this.request.U8)
    this.ioSaveDirName_ = this.GetSelectedSaveDirName()
    this.ioListSaveDirName_ = ""
    if (
      display === DS_NONE &&
      mode === SCE_UTILITY_SAVEDATA_TYPE_FILES
    ) {
      this.ioListSaveDirName_ = this.param.GetSaveDirName(this.request, 0)
    }
    this.ioDeleteDir_ = ""
    if (display === DS_DELETE_DELETING) {
      this.ioDeleteDir_ = this.param.GetSaveDir(this.currentSelectedSave)
    } else if (
      display === DS_NONE &&
      (mode === SCE_UTILITY_SAVEDATA_TYPE_DELETEDATA ||
        mode === SCE_UTILITY_SAVEDATA_TYPE_AUTODELETE ||
        mode === SCE_UTILITY_SAVEDATA_TYPE_DELETE)
    ) {
      this.ioDeleteDir_ = this.param.GetSaveDir(this.param.GetSelectedSave())
    }

    this.ExecuteIOAction()
  }

  // Takes the results of the IO.
  PSPSaveDialog.prototype.FinishIO = function () {
    var before = this.ioRequestStart_
    var after
    var live = this.request.U8
    var i
    if (this.ioThreadStatus !== SAVEIO_READY) {
      return
    }

    // Only what the IO changed: the game may have changed its request meanwhile
    // (Update reloads it).
    after = this.ioRequest_.U8
    for (i = 0; i < SAVEDATA_PARAM_SIZE; i++) {
      if (after[i] !== before[i]) {
        live[i] = after[i]
      }
    }

    if (this.ioAction_ !== DS_NONE) {
      this.display = this.ioDisplay_
      // Show what was saved or deleted in the list.
      if (this.display === DS_SAVE_DONE || this.display === DS_DELETE_DONE) {
        this.param.SetPspParam(this.param.GetPspParam())
      }
    }

    this.ioThreadStatus = SAVEIO_DONE
  }

  PSPSaveDialog.prototype.Shutdown = function (force) {
    if (this.GetStatus() !== SCE_UTILITY_STATUS_FINISHED && !force) {
      return SCE_ERROR_UTILITY_INVALID_STATUS
    }

    this.ioThreadStatus = SAVEIO_NONE

    PSPDialog_Shutdown(this, force)
    if (!force) {
      this.ChangeStatusShutdown(SAVEDATA_SHUTDOWN_DELAY_US)
    }
    this.param.SetPspParam(null)
    this.param.ClearSFOCache()

    return 0
  }
