  // Core/HW/MemoryStick.cpp: the state of the memory stick. And, in place of the
  // folders of the host that PPSSPP mounts, the contents of ms0: and flash0:,
  // and the ZIP file that takes the saves in and out of the page.

  // mscmhc0 states (status of the card.)
  var PSP_MEMORYSTICK_STATE_INSERTED = 1
  var PSP_MEMORYSTICK_STATE_NOT_INSERTED = 2

  // memstick FAT states (status of mounting.)
  var PSP_FAT_MEMORYSTICK_STATE_UNASSIGNED = 0
  var PSP_FAT_MEMORYSTICK_STATE_ASSIGNED = 1

  var PSP_MEMORYSTICK_STATE_DRIVER_READY = 1
  var PSP_MEMORYSTICK_STATE_DRIVER_BUSY = 2
  var PSP_MEMORYSTICK_STATE_DEVICE_INSERTED = 4
  var PSP_MEMORYSTICK_STATE_DEVICE_REMOVED = 8

  var memStickState = PSP_MEMORYSTICK_STATE_INSERTED
  var memStickFatState = PSP_FAT_MEMORYSTICK_STATE_ASSIGNED
  var memStickNeedsAssign = false
  var memStickInsertedAt = 0
  // Goes up with every write to the memory stick.
  var memstickWriteGeneration = 1
  var memstickCurrentUse = 0
  var memstickCurrentUseGeneration = 0

  function MemoryStick_State() {
    return memStickState
  }

  function MemoryStick_FatState() {
    if (
      memStickNeedsAssign &&
      CoreTiming_GetTicks() > memStickInsertedAt + msToCycles(500)
    ) {
      // It's been long enough for us to be done mounting the memory stick.
      memStickFatState = PSP_FAT_MEMORYSTICK_STATE_ASSIGNED
      memStickNeedsAssign = false
    }
    return memStickFatState
  }

  function MemoryStick_SectorSize() {
    return 32 * 1024 // 32KB
  }

  function memstick_sizeOfSavedataForGame(gameID) {
    var fs = Memstick_CreateFileSystem()
    var folder = fs.find("PSP/SAVEDATA")
    var nodes = folder && folder.isDirectory ? fs.childNodes(folder) : []
    var space = 0
    var i
    for (i = 0; i < nodes.length; i++) {
      if (nodes[i].isDirectory && startsWithNoCase(nodes[i].name, gameID)) {
        space += fs.nodeSize(nodes[i])
      }
    }
    return space
  }

  // JS: there is no disk whose free space limits this one, so the flag
  // MemstickFixedFree (that measures it once) changes nothing.
  function MemoryStick_FreeSpace(gameID) {
    // Cap the memory stick size to avoid math errors when old games get sizes
    // that were not planned for back then. There is a compat setting to make it
    // even smaller for Harry Potter : Goblet of Fire, see #13266.
    var small = !!g_CompatFlags.ReportSmallMemstick
    var memStickSize = (small ? 1 : g_Config.iMemStickSizeGB) * 1073741824
    // Assume the memory stick is only used to store savedata, for the current
    // game only.
    if (memstickCurrentUseGeneration !== memstickWriteGeneration) {
      memstickCurrentUse = memstick_sizeOfSavedataForGame(gameID || "")
      memstickCurrentUseGeneration = memstickWriteGeneration
    }
    if (memstickCurrentUse < memStickSize) {
      return memStickSize - memstickCurrentUse
    }
    return small ? 536870912 : 0
  }

  function MemoryStick_NotifyWrite() {
    memstickWriteGeneration++
  }

  function MemoryStick_SetFatState(state) {
    memStickFatState = state
    memStickNeedsAssign = false
  }

  function MemoryStick_SetState(state) {
    if (memStickState === state) {
      return
    }
    memStickState = state
    // If removed, we unmount.  Otherwise, mounting is delayed.
    if (state === PSP_MEMORYSTICK_STATE_NOT_INSERTED) {
      MemoryStick_SetFatState(PSP_FAT_MEMORYSTICK_STATE_UNASSIGNED)
    } else {
      memStickInsertedAt = CoreTiming_GetTicks()
      memStickNeedsAssign = true
    }
  }

  // The saves of another game may count now.
  function MemoryStick_NotifyGameName() {
    memstickWriteGeneration++
  }

  function MemoryStick_Init() {
    if (g_Config.bMemStickInserted) {
      memStickState = PSP_MEMORYSTICK_STATE_INSERTED
      memStickFatState = PSP_FAT_MEMORYSTICK_STATE_ASSIGNED
    } else {
      memStickState = PSP_MEMORYSTICK_STATE_NOT_INSERTED
      memStickFatState = PSP_FAT_MEMORYSTICK_STATE_UNASSIGNED
    }
    memStickNeedsAssign = false
    memstickWriteGeneration++
  }

  function MemoryStick_Shutdown() {}

  // --- The files ---

  // The files of the memory stick, while the page is open: they stay when the
  // game starts again, and nothing is stored.
  var memstick_root = null
  // The names of a listing are too short to need it, but a corrupt ZIP is not.
  var MEMSTICK_MAX_IMPORT = 256 * 1024 * 1024
  var memstick_folder = "PSP/SAVEDATA"

  // What MountFileSystems (core.js) mounts in ms0: and its other names.
  function Memstick_CreateFileSystem() {
    var fs = new MemoryFileSystem(
      FileSystemFlags_SIMULATE_FAT32 | FileSystemFlags_CARD,
      memstick_root
    )
    if (!memstick_root) {
      memstick_root = fs.root
      fs.createFullPath("PSP/GAME")
      fs.createFullPath(memstick_folder)
    }
    return fs
  }

  // flash0:, with the fonts of the system. They are decompressed when something
  // looks inside of the folder.
  function Flash0_CreateFileSystem() {
    var fs = new MemoryFileSystem(FileSystemFlags_FLASH)
    var folder = fs.createFullPath("font")
    var loaded = false

    function load(dir) {
      var fonts
      var name
      if (loaded || dir !== folder) {
        return
      }
      loaded = true
      fonts = flash0_GetFonts()
      for (name in fonts) {
        if (Object.prototype.hasOwnProperty.call(fonts, name)) {
          fs.putFile("font/" + name, fonts[name]).shared = true
        }
      }
    }

    fs.child = function (dir, name) {
      load(dir)
      return MemoryFileSystem.prototype.child.call(fs, dir, name)
    }
    fs.childNodes = function (dir) {
      load(dir)
      return MemoryFileSystem.prototype.childNodes.call(fs, dir)
    }
    return fs
  }

  // --- The saves in a ZIP file ---

  // Calls f(path, node) with every file in a folder.
  function memstick_eachFile(fs, folder, path, f) {
    var nodes = fs.childNodes(folder)
    var i
    nodes.sort(fs_compareNames)
    for (i = 0; i < nodes.length; i++) {
      if (nodes[i].isDirectory) {
        memstick_eachFile(fs, nodes[i], path + "/" + nodes[i].name, f)
      } else {
        f(path + "/" + nodes[i].name, nodes[i])
      }
    }
  }

  function memstick_files() {
    var fs = Memstick_CreateFileSystem()
    var folder = fs.find(memstick_folder)
    var files = []
    if (folder && folder.isDirectory) {
      memstick_eachFile(fs, folder, memstick_folder, function (path, node) {
        files.push({ path: path, node: node })
      })
    }
    return files
  }

  function Memstick_HasSaves() {
    return memstick_files().length > 0
  }

  // The date and time of MS-DOS, as one number.
  function zip_dosTime(ms) {
    var d = new Date(ms)
    var year = Math.min(Math.max(d.getFullYear() - 1980, 0), 127)
    return (
      ((year << 25) |
        ((d.getMonth() + 1) << 21) |
        (d.getDate() << 16) |
        (d.getHours() << 11) |
        (d.getMinutes() << 5) |
        (d.getSeconds() >> 1)) >>>
      0
    )
  }

  function zip_fromDosTime(t) {
    return new Date(
      1980 + (t >>> 25),
      ((t >>> 21) & 15) - 1,
      (t >>> 16) & 31,
      (t >>> 11) & 31,
      (t >>> 5) & 63,
      (t & 31) * 2
    ).getTime()
  }

  function zip_put(out, o, size, value) {
    while (size--) {
      out[o++] = value & 255
      value = value >>> 8
    }
    return o
  }

  // A Uint8Array with a ZIP file: all the files of ms0:/PSP/SAVEDATA, stored.
  function Memstick_Export() {
    var files = memstick_files()
    var size = 22
    var out
    var o = 0
    var start
    var i
    var f

    // What the header of a file and its entry in the directory share.
    function putCommon() {
      o = zip_put(out, o, 2, 20) // version needed
      o = zip_put(out, o, 2, 0x0800) // names in UTF-8
      o = zip_put(out, o, 2, 0) // stored
      o = zip_put(out, o, 4, f.time)
      o = zip_put(out, o, 4, f.crc)
      o = zip_put(out, o, 4, f.data.length)
      o = zip_put(out, o, 4, f.data.length)
      o = zip_put(out, o, 2, f.name.length)
      o = zip_put(out, o, 2, 0) // extra field
    }

    for (i = 0; i < files.length; i++) {
      f = files[i]
      f.name = utf8Encode(f.path)
      f.data = f.node.size
        ? f.node.data.subarray(0, f.node.size)
        : new Uint8Array(0)
      f.time = zip_dosTime(f.node.mtime)
      f.crc = crc32(0, f.data, f.data.length)
      size += 30 + 46 + f.name.length * 2 + f.data.length
    }
    out = new Uint8Array(size)
    for (i = 0; i < files.length; i++) {
      f = files[i]
      f.offset = o
      o = zip_put(out, o, 4, 0x04034b50)
      putCommon()
      out.set(f.name, o)
      o += f.name.length
      out.set(f.data, o)
      o += f.data.length
    }
    start = o
    for (i = 0; i < files.length; i++) {
      f = files[i]
      o = zip_put(out, o, 4, 0x02014b50)
      o = zip_put(out, o, 2, 0x0314) // made by: UNIX
      putCommon()
      o = zip_put(out, o, 2, 0) // comment
      o = zip_put(out, o, 2, 0) // disk
      o = zip_put(out, o, 2, 0) // internal attributes
      o = zip_put(out, o, 4, 0x81a40000) // external attributes: a 0644 file
      o = zip_put(out, o, 4, f.offset)
      out.set(f.name, o)
      o += f.name.length
    }
    size = o - start
    o = zip_put(out, o, 4, 0x06054b50)
    o = zip_put(out, o, 4, 0) // disks
    o = zip_put(out, o, 2, files.length)
    o = zip_put(out, o, 2, files.length)
    o = zip_put(out, o, 4, size)
    o = zip_put(out, o, 4, start)
    zip_put(out, o, 2, 0) // comment
    return out
  }

  // The files of a ZIP: [{ path, data, time }]. Throws an Error if it is not one
  // or if it is damaged.
  function zip_read(bytes) {
    var files = []
    var total = 0
    var damaged = "The file with the saves is damaged."
    var end
    var count
    var o
    var i
    var flags
    var method
    var packed
    var size
    var nameLength
    var header
    var data
    var path

    // The end of the directory, before a comment of up to 64 KB.
    end = bytes.length - 22
    while (end >= 0 && iso_u32(bytes, end) !== 0x06054b50) {
      end = bytes.length - end > 0x10000 + 22 ? -1 : end - 1
    }
    if (end < 0) {
      throw new Error("The file with the saves must be a ZIP file.")
    }
    count = iso_u16(bytes, end + 10)
    o = iso_u32(bytes, end + 16)
    for (i = 0; i < count; i++) {
      if (o + 46 > end || iso_u32(bytes, o) !== 0x02014b50) {
        throw new Error(damaged)
      }
      flags = iso_u16(bytes, o + 8)
      method = iso_u16(bytes, o + 10)
      packed = iso_u32(bytes, o + 20)
      size = iso_u32(bytes, o + 24)
      nameLength = iso_u16(bytes, o + 28)
      header = iso_u32(bytes, o + 42)
      if (o + 46 + nameLength > end) {
        throw new Error(damaged)
      }
      path = utf8Decode(bytes, o + 46, o + 46 + nameLength)
      path = path.replace(/\\/g, "/")
      if (!/\/$/.test(path)) {
        if (flags & 1) {
          throw new Error("The ZIP file with the saves has a password.")
        }
        total += size
        if (total > MEMSTICK_MAX_IMPORT) {
          throw new Error("The ZIP file with the saves is too large.")
        }
        if (header + 30 > end || iso_u32(bytes, header) !== 0x04034b50) {
          throw new Error(damaged)
        }
        header +=
          30 + iso_u16(bytes, header + 26) + iso_u16(bytes, header + 28)
        if (header + packed > end) {
          throw new Error(damaged)
        }
        data = bytes.subarray(header, header + packed)
        if (method === 0) {
          // A copy: the file of the user goes away.
          data = new Uint8Array(data)
        } else if (method === 8) {
          data = size ? inflateRaw(data, size) : new Uint8Array(0)
        } else {
          throw new Error(
            "The ZIP file with the saves uses an unknown compression."
          )
        }
        if (
          !data ||
          data.length !== size ||
          crc32(0, data, size) >>> 0 !== iso_u32(bytes, o + 16)
        ) {
          throw new Error(damaged)
        }
        files.push({
          path: path,
          data: data,
          time: zip_fromDosTime(iso_u32(bytes, o + 12)),
        })
      }
      o +=
        46 +
        nameLength +
        iso_u16(bytes, o + 30) +
        iso_u16(bytes, o + 32)
    }
    return files
  }

  // Where the files of a ZIP go in ms0:/PSP/SAVEDATA. Besides ours, it takes a
  // copy of a memory stick, and the folders of some saves: those with a
  // PARAM.SFO.
  function memstick_savePath(path, saveFolders) {
    var parts = path.split("/")
    var i
    if (/(^|\/)(__MACOSX\/|\.)/.test(path)) {
      return null // What macOS adds
    }
    for (i = 0; i < parts.length - 1; i++) {
      if (parts[i].toUpperCase() === "SAVEDATA") {
        parts = parts.slice(i + 1)
        break
      }
      if (saveFolders["$" + parts.slice(0, i + 1).join("/").toUpperCase()]) {
        parts = parts.slice(i)
        break
      }
    }
    if (i >= path.split("/").length - 1 || parts.length < 2) {
      return null
    }
    for (i = 0; i < parts.length; i++) {
      if (parts[i] === "" || parts[i] === ".." || /[:\0]/.test(parts[i])) {
        return null
      }
    }
    return memstick_folder + "/" + parts.join("/")
  }

  // Puts the files of a ZIP file (that of Memstick_Export, or another with
  // saves) in ms0:/PSP/SAVEDATA. Returns how many. Throws an Error, and changes
  // nothing, if it can't.
  function Memstick_Import(bytes) {
    var files = zip_read(bytes)
    var fs = Memstick_CreateFileSystem()
    var saveFolders = {}
    var puts = []
    var i
    var m
    var path
    for (i = 0; i < files.length; i++) {
      m = /^(.*)\/PARAM\.SFO$/i.exec(files[i].path)
      if (m) {
        saveFolders["$" + m[1].toUpperCase()] = true
      }
    }
    for (i = 0; i < files.length; i++) {
      path = memstick_savePath(files[i].path, saveFolders)
      if (path !== null) {
        puts.push({ path: path, data: files[i].data, time: files[i].time })
      }
    }
    if (!puts.length) {
      throw new Error("There are no saves of the PSP in the ZIP file.")
    }
    for (i = 0; i < puts.length; i++) {
      fs.putFile(puts[i].path, puts[i].data, puts[i].time)
    }
    MemoryStick_NotifyWrite()
    return puts.length
  }
