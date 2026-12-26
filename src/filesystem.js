  // Core/FileSystems/FileSystem.cpp, MetaFileSystem.cpp and
  // DirectoryFileSystem.cpp: the devices of the PSP and their files.

  var FILEACCESS_NONE = 0
  var FILEACCESS_READ = 1
  var FILEACCESS_WRITE = 2
  var FILEACCESS_APPEND = 4
  var FILEACCESS_CREATE = 8
  var FILEACCESS_TRUNCATE = 16
  var FILEACCESS_EXCL = 32
  var FILEACCESS_PSP_FLAGS = 63 // Sum of all the above.
  var FILEACCESS_PPSSPP_QUIET = 128 // Not a flag of the PSP

  var FILEMOVE_BEGIN = 0
  var FILEMOVE_CURRENT = 1
  var FILEMOVE_END = 2

  var FILETYPE_NORMAL = 1
  var FILETYPE_DIRECTORY = 2

  var PSPDevType_INVALID = 0
  var PSPDevType_BLOCK = 0x04
  var PSPDevType_FILE = 0x10
  var PSPDevType_ALIAS = 0x20
  var PSPDevType_EMU_MASK = 0xff
  var PSPDevType_EMU_LBN = 0x10000

  var FileSystemFlags_NONE = 0
  var FileSystemFlags_SIMULATE_FAT32 = 1
  var FileSystemFlags_UMD = 2
  var FileSystemFlags_CARD = 4
  var FileSystemFlags_FLASH = 8
  var FileSystemFlags_STRIP_PSP = 16
  var FileSystemFlags_CASE_SENSITIVE = 32

  // A date like the tm of C, in local time. ms: milliseconds since 1970.
  function fs_tm(ms) {
    var d = ms === undefined ? null : new Date(ms)
    return {
      tm_year: d ? d.getFullYear() - 1900 : 0,
      tm_mon: d ? d.getMonth() : 0,
      tm_mday: d ? d.getDate() : 0,
      tm_hour: d ? d.getHours() : 0,
      tm_min: d ? d.getMinutes() : 0,
      tm_sec: d ? d.getSeconds() : 0,
    }
  }

  function PSPFileInfo() {
    this.name = ""
    this.size = 0
    this.access = 0 // unix 777
    this.exists = false
    this.type = FILETYPE_NORMAL
    this.atime = fs_tm()
    this.atimeUs = 0
    this.ctime = fs_tm()
    this.ctimeUs = 0
    this.mtime = fs_tm()
    this.mtimeUs = 0
    this.isOnSectorSystem = false
    this.startSector = 0
    this.numSectors = 0
    this.sectorSize = 0
  }

  // FAT 8.3 short names. The memory stick is FAT, so every file there has both
  // its long name and a generated short one. sceIoDread returns the short name
  // in the first bytes of d_private, ahead of the long name, and some games
  // (Crazy Taxi: Fare Wars) read that instead of d_name and open files by it.

  // Uppercases and strips anything FAT wouldn't accept. loss.lossy tells whether
  // that lost information: then the name takes a ~N counter.
  function fs_cleanShortNamePart(part, maxLen, loss) {
    var out = ""
    var i
    var c
    for (i = 0; i < part.length; i++) {
      c = part.charAt(i)
      if (c >= "a" && c <= "z") {
        // Short names are case insensitive, so this on its own isn't a loss.
        c = c.toUpperCase()
      }
      if (c === " " || c === ".") {
        // Dropped entirely rather than escaped, matching FAT.
        loss.lossy = true
        continue
      }
      if (!/[A-Z0-9$%'\-_@~`!(){}\^#&]/.test(c)) {
        c = "_"
        loss.lossy = true
      }
      if (out.length >= maxLen) {
        loss.lossy = true
        break
      }
      out += c
    }
    return out
  }

  // Whether the capitalisation survives without a long-name entry. The PSP only
  // honours the flag of the base, so a lowercase extension forces a long name
  // entry, and with it a ~1 suffix: "shrt" is SHRT but "readme.txt" is
  // README~1.TXT.
  function fs_shortNameCaseSurvives(base, ext) {
    if (/[a-z]/.test(base) && /[A-Z]/.test(base)) {
      return false
    }
    return !/[a-z]/.test(ext)
  }

  // The short names of a listing, one per entry and in the same order.
  function GenerateFatShortNames(listing) {
    var shortNames = []
    var taken = {}
    var loss = { lossy: false }
    var i
    var n
    var name
    var dot
    var base
    var ext
    var suffix
    var attempt
    var candidate
    for (i = 0; i < listing.length; i++) {
      name = listing[i].name
      // "." and ".." are their own short names and don't take part in numbering.
      if (name === "." || name === "..") {
        shortNames.push(name)
        continue
      }
      // Split off the extension at the last dot. A leading dot is part of the
      // name, so ".hidden" has no extension.
      dot = name.lastIndexOf(".")
      loss.lossy = dot === 0
      base = dot > 0 ? name.substr(0, dot) : name
      ext = dot > 0 ? name.substr(dot + 1) : ""
      if (!fs_shortNameCaseSurvives(base, ext)) {
        loss.lossy = true
      }
      base = fs_cleanShortNamePart(base, 8, loss)
      ext = fs_cleanShortNamePart(ext, 3, loss)
      if (base === "") {
        base = "_"
        loss.lossy = true
      }
      candidate = ""
      if (!loss.lossy) {
        candidate = ext === "" ? base : base + "." + ext
        // A name that needs no mangling can still collide, since short names
        // ignore case.
        if (taken["$" + candidate]) {
          candidate = ""
        }
      }
      for (n = 1; candidate === ""; n++) {
        suffix = "~" + n
        // The counter has to fit inside the eight characters.
        attempt = base.substr(0, Math.max(1, 8 - suffix.length)) + suffix
        if (ext !== "") {
          attempt += "." + ext
        }
        if (!taken["$" + attempt]) {
          candidate = attempt
        }
      }
      taken["$" + candidate] = true
      shortNames.push(candidate)
    }
    return shortNames
  }

  // Puts bytes where a read goes: an address of the PSP (a Number) or a
  // Uint8Array. Returns how many fitted.
  function fs_put(pointer, offset, bytes) {
    var start
    if (typeof pointer === "number") {
      start = Memory_Offset(pointer) + offset
      if (start + bytes.length > MEM_SIZE) {
        bytes = bytes.subarray(0, Math.max(0, MEM_SIZE - start))
      }
      HEAPU8.set(bytes, start)
    } else {
      pointer.set(bytes, offset)
    }
    return bytes.length
  }

  // The bytes that a write takes, from an address or a Uint8Array.
  function fs_get(pointer, size) {
    if (typeof pointer === "number") {
      return Memory_GetBytes(pointer, size)
    }
    return size < pointer.length ? pointer.subarray(0, size) : pointer
  }

  // IFileSystem, with the answers of EmptyFileSystem. The differences with the
  // C++ interface:
  // - pointer is an address of the PSP or a Uint8Array.
  // - GetDirListing(path) returns an array with a field exists.
  // - the usec output of ReadFile, WriteFile and Ioctl is pspFileSystem_usec.
  function EmptyFileSystem() {}

  EmptyFileSystem.prototype = {
    GetDirListing: function () {
      return fs_noListing()
    },
    OpenFile: function () {
      return SCE_KERNEL_ERROR_ERRNO_FILE_NOT_FOUND
    },
    CloseFile: function () {},
    CloseAll: function () {},
    ReadFile: function () {
      return 0
    },
    WriteFile: function () {
      return 0
    },
    SeekFile: function () {
      return 0
    },
    GetFileInfo: function () {
      return new PSPFileInfo()
    },
    GetFileInfoByHandle: function () {
      return new PSPFileInfo()
    },
    OwnsHandle: function () {
      return false
    },
    MkDir: function () {
      return false
    },
    RmDir: function () {
      return false
    },
    RenameFile: function () {
      return -1
    },
    MoveFileToPath: function () {
      return -1
    },
    RemoveFile: function () {
      return false
    },
    SetFileWritable: function () {
      return false
    },
    Ioctl: function () {
      return SCE_KERNEL_ERROR_ERRNO_FUNCTION_NOT_SUPPORTED
    },
    DevType: function () {
      return PSPDevType_INVALID
    },
    Flags: function () {
      return FileSystemFlags_NONE
    },
    FreeDiskSpace: function () {
      return 0
    },
    // -1 when it is not fast.
    ComputeRecursiveDirSizeIfFast: function () {
      return -1
    },
    GetBlockDevice: function () {
      return null
    },
  }

  function fs_noListing() {
    var listing = []
    listing.exists = false
    return listing
  }

  function fs_extend(methods) {
    var proto = new EmptyFileSystem()
    var k
    for (k in methods) {
      if (Object.prototype.hasOwnProperty.call(methods, k)) {
        proto[k] = methods[k]
      }
    }
    return proto
  }

  // JS: instead of a folder of the host (DirectoryFileSystem), a tree in memory,
  // with names that ignore the case as in the FAT of the PSP. What a write gives
  // back and the order of a listing are those of DirectoryFileSystem.
  function fs_newNode(name, isDirectory, parent) {
    var now = Date.now()
    return {
      name: name,
      isDirectory: isDirectory,
      parent: parent,
      children: isDirectory ? {} : null, // by "$" + the name in lowercase
      data: null, // Uint8Array, with room to grow
      shared: false,
      size: 0,
      writable: true,
      atime: now, // milliseconds
      ctime: now, // when it was made: a write doesn't change it (DirListing.cpp)
      mtime: now,
    }
  }

  function fs_key(name) {
    return "$" + toLowerASCII(name)
  }

  function fs_addNode(parent, node) {
    node.parent = parent
    parent.children[fs_key(node.name)] = node
    parent.mtime = Date.now()
  }

  // Gives the file at least capacity bytes of room, of its own (shared: its data
  // is that of the game or of a font). false: there is no memory.
  function fs_reserve(node, capacity) {
    var length = node.data ? node.data.length : 0
    var bigger
    if (capacity <= length && node.data && !node.shared) {
      return true
    }
    try {
      bigger = new Uint8Array(
        Math.max(capacity, Math.min(length * 2, length + 0x1000000), 256)
      )
    } catch (e) {
      try {
        bigger = new Uint8Array(capacity)
      } catch (e2) {
        return false
      }
    }
    if (node.size) {
      bigger.set(node.data.subarray(0, node.size))
    }
    node.data = bigger
    node.shared = false
    return true
  }

  function fs_truncate(node, size) {
    if (size > node.size) {
      if (!fs_reserve(node, size)) {
        return
      }
      fillArray(node.data, 0, node.size, size)
    }
    node.size = size
    node.mtime = Date.now()
  }

  // This simulates a bug in the PSP VFAT driver: Windows NT stores valid DOS
  // names in lowercase as uppercase with a flag, that the PSP doesn't read. So
  // all lowercase files are seen as UPPERCASE. Some homebrew depends on it.
  function fs_simulateVFATBug(filename) {
    var LOWER = /^[a-z0-9!@#$%\^&'(){}\-_`~]*$/
    var UPPER = /^[A-Z0-9!@#$%\^&'(){}\-_`~]*$/
    var applyHack = false
    var dot
    var base
    var ext
    if (!/[a-z]/.test(filename)) {
      return filename
    }
    dot = filename.indexOf(".")
    if (dot < 0 && filename.length <= 8) {
      applyHack = LOWER.test(filename)
    } else {
      // There's a separate flag for each, so we compare separately.
      // But they both have to either be all upper or lowercase.
      base = dot < 0 ? filename : filename.substr(0, dot)
      ext = filename.substr(dot + 1)
      if (base.length <= 8 && ext.length <= 3) {
        applyHack =
          (LOWER.test(base) || UPPER.test(base)) &&
          (LOWER.test(ext) || UPPER.test(ext))
      }
    }
    return applyHack ? filename.toUpperCase() : filename
  }

  // The PSP makes a mode up from the entry type and whether it can be written.
  function fs_pspAccessBits(isDirectory, isWritable) {
    if (isDirectory) {
      return 511 // 0777
    }
    return isWritable ? 436 : 292 // 0664, 0444
  }

  function fs_compareNames(a, b) {
    var x = toLowerASCII(a.name)
    var y = toLowerASCII(b.name)
    if (a.isDirectory !== b.isDirectory) {
      return a.isDirectory ? -1 : 1
    }
    return x < y ? -1 : x > y ? 1 : 0
  }

  // root: the tree to use, when two mounts or two runs share it.
  function MemoryFileSystem(flags, root) {
    this.flags = flags
    this.root = root || fs_newNode("", true, null)
    this.entries = {}
    this.resolvingShortNames = false
  }

  MemoryFileSystem.prototype = fs_extend({
    // The components of a path, without "." and "..".
    split: function (path) {
      var parts = path.split("/")
      var out = []
      var i
      for (i = 0; i < parts.length; i++) {
        if (parts[i] === "..") {
          out.pop()
        } else if (parts[i] !== "" && parts[i] !== ".") {
          out.push(parts[i])
        }
      }
      return out
    },

    // The entry called name in a folder, or null.
    child: function (dir, name) {
      return dir.children[fs_key(name)] || null
    },

    dropNode: function (node) {
      delete node.parent.children[fs_key(node.name)]
      node.parent.mtime = Date.now()
    },

    childNodes: function (dir) {
      var nodes = []
      var k
      for (k in dir.children) {
        if (Object.prototype.hasOwnProperty.call(dir.children, k)) {
          nodes.push(dir.children[k])
        }
      }
      return nodes
    },

    findParts: function (parts, count) {
      var node = this.root
      var i
      for (i = 0; i < count; i++) {
        node = node.isDirectory ? this.child(node, parts[i]) : null
        if (!node) {
          return null
        }
      }
      return node
    },

    find: function (path) {
      var parts = this.split(path)
      return this.findParts(parts, parts.length)
    },

    // Makes every missing folder of a path. null if a file is in the way.
    createFullPath: function (path) {
      var parts = this.split(path)
      var node = this.root
      var next
      var i
      for (i = 0; i < parts.length; i++) {
        next = this.child(node, parts[i])
        if (!next) {
          next = fs_newNode(parts[i], true, node)
          fs_addNode(node, next)
        }
        if (!next.isDirectory) {
          return null
        }
        node = next
      }
      return node
    },

    // Puts a whole file, with its folders. For the emulator, not for games.
    putFile: function (path, data, ms) {
      var parts = this.split(path)
      var name = parts.pop()
      var dir = this.createFullPath(parts.join("/"))
      var node
      if (!dir || name === undefined) {
        return null
      }
      node = this.child(dir, name)
      if (node && node.isDirectory) {
        return null
      }
      if (!node) {
        node = fs_newNode(name, false, dir)
        fs_addNode(dir, node)
      }
      node.data = data
      node.shared = false
      node.size = data.length
      if (ms !== undefined) {
        node.atime = ms
        node.ctime = ms
        node.mtime = ms
      }
      return node
    },

    // A game that got a short name from sceIoDread opens files by it.
    ResolveShortNames: function (path) {
      var parts
      var resolved = ""
      var listing
      var shortNames
      var part
      var i
      var j
      // Only a name with a counter in it can be a short name.
      if (
        !(this.flags & FileSystemFlags_SIMULATE_FAT32) ||
        path.indexOf("~") < 0 ||
        this.resolvingShortNames
      ) {
        return path
      }
      this.resolvingShortNames = true
      parts = path.split("/")
      for (i = 0; i < parts.length; i++) {
        part = parts[i]
        if (part.indexOf("~") >= 0) {
          listing = this.GetDirListing(resolved)
          if (listing.exists) {
            shortNames = GenerateFatShortNames(listing)
            for (j = 0; j < shortNames.length; j++) {
              if (equalsNoCase(shortNames[j], part)) {
                part = listing[j].name
                break
              }
            }
          }
        }
        if (resolved !== "") {
          resolved += "/"
        }
        resolved += part
      }
      this.resolvingShortNames = false
      return resolved
    },

    OpenFile: function (filename, access) {
      var parts
      var name
      var dir
      var node
      var handle
      var quiet = access & FILEACCESS_PPSSPP_QUIET
      access = access & FILEACCESS_PSP_FLAGS
      if (access === FILEACCESS_NONE) {
        return SCE_KERNEL_ERROR_ERRNO_INVALID_ARGUMENT
      }
      parts = this.split(this.ResolveShortNames(filename))
      name = parts.pop()
      dir = this.findParts(parts, parts.length)
      node = null
      if (dir && dir.isDirectory && name !== undefined) {
        node = this.child(dir, name)
        if (!node && access & FILEACCESS_CREATE) {
          node = fs_newNode(name, false, dir)
          fs_addNode(dir, node)
        } else if (
          node &&
          access & FILEACCESS_CREATE &&
          access & FILEACCESS_EXCL
        ) {
          node = null
        }
      }
      if (
        !node ||
        node.isDirectory ||
        (access & FILEACCESS_WRITE && !node.writable)
      ) {
        if (!quiet) {
          ERROR_LOG(
            "FileSystem",
            "MemoryFileSystem::OpenFile('%s'): FAILED - access = %d",
            filename,
            access
          )
        }
        return SCE_KERNEL_ERROR_ERRNO_FILE_NOT_FOUND
      }
      if (access & (FILEACCESS_APPEND | FILEACCESS_CREATE | FILEACCESS_WRITE)) {
        this.notifyWrite()
      }
      handle = pspFileSystem_GetNewHandle()
      this.entries[handle] = {
        node: node,
        pos: 0,
        access: access,
        // On the PSP, truncating doesn't lose data: if you seek later, you'll
        // recover it. PPSSPP deviates and truncates on write/close.
        needsTrunc: access & FILEACCESS_TRUNCATE ? 0 : -1,
      }
      return handle
    },

    notifyWrite: function () {
      if (this.flags & FileSystemFlags_CARD) {
        MemoryStick_NotifyWrite()
      }
    },

    CloseFile: function (handle) {
      var entry = this.entries[handle]
      if (!entry) {
        ERROR_LOG(
          "FileSystem",
          "Cannot close file that hasn't been opened: %08x",
          handle
        )
        return
      }
      if (
        entry.needsTrunc !== -1 &&
        entry.access & FILEACCESS_WRITE &&
        entry.needsTrunc !== entry.node.size
      ) {
        fs_truncate(entry.node, entry.needsTrunc)
      }
      delete this.entries[handle]
    },

    CloseAll: function () {
      var k
      for (k in this.entries) {
        if (Object.prototype.hasOwnProperty.call(this.entries, k)) {
          this.CloseFile(k)
        }
      }
    },

    OwnsHandle: function (handle) {
      return this.entries[handle] !== undefined
    },

    DevType: function () {
      return PSPDevType_FILE
    },

    Flags: function () {
      return this.flags
    },

    ReadFile: function (handle, pointer, size) {
      var entry = this.entries[handle]
      var node
      var done
      if (!entry || size < 0) {
        ERROR_LOG("FileSystem", "Invalid read: %08x, %d bytes", handle, size)
        return 0
      }
      node = entry.node
      if (entry.needsTrunc !== -1) {
        // If the file was marked to be truncated, pretend there's nothing.
        if (entry.needsTrunc <= entry.pos) {
          return 0
        }
        if (entry.needsTrunc < entry.pos + size) {
          size = entry.needsTrunc - entry.pos
        }
      }
      if (
        entry.access & FILEACCESS_WRITE &&
        !(entry.access & FILEACCESS_READ)
      ) {
        return size > 0 ? -1 : 0
      }
      size = Math.min(size, node.size - entry.pos)
      if (size <= 0) {
        return 0
      }
      done = fs_put(
        pointer,
        0,
        node.data.subarray(entry.pos, entry.pos + size)
      )
      entry.pos += done
      return done
    },

    WriteFile: function (handle, pointer, size) {
      var entry = this.entries[handle]
      var node
      var bytes
      var end
      if (!entry) {
        ERROR_LOG(
          "FileSystem",
          "Cannot write to file that hasn't been opened: %08x",
          handle
        )
        return 0
      }
      if (!(entry.access & FILEACCESS_WRITE)) {
        return -1
      }
      node = entry.node
      if (entry.access & FILEACCESS_APPEND) {
        entry.pos = node.size
      }
      if (size > 0) {
        bytes = fs_get(pointer, size)
        end = entry.pos + bytes.length
        if (!fs_reserve(node, end)) {
          ERROR_LOG("FileSystem", "Disk full")
          return SCE_KERNEL_ERROR_ERRNO_DEVICE_NO_FREE_SPACE
        }
        if (entry.pos > node.size) {
          fillArray(node.data, 0, node.size, entry.pos)
        }
        node.data.set(bytes, entry.pos)
        entry.pos = end
        node.size = Math.max(node.size, end)
        node.mtime = Date.now()
        size = bytes.length
      }
      if (entry.needsTrunc !== -1 && entry.needsTrunc < entry.pos) {
        entry.needsTrunc = entry.pos
      }
      this.notifyWrite()
      return size
    },

    SeekFile: function (handle, position, type) {
      var entry = this.entries[handle]
      if (!entry) {
        ERROR_LOG(
          "FileSystem",
          "Cannot seek in file that hasn't been opened: %08x",
          handle
        )
        return 0
      }
      if (type === FILEMOVE_CURRENT) {
        position += entry.pos
      } else if (type === FILEMOVE_END) {
        // If the file is "currently truncated" move to the end based on that
        // position.
        position +=
          entry.needsTrunc !== -1 ? entry.needsTrunc : entry.node.size
      }
      if (position < 0) {
        return -1
      }
      entry.pos = position
      return position
    },

    fillInfo: function (info, node) {
      info.exists = true
      info.type = node.isDirectory ? FILETYPE_DIRECTORY : FILETYPE_NORMAL
      info.size = node.isDirectory ? 0 : node.size
      info.access = fs_pspAccessBits(node.isDirectory, node.writable)
      info.atime = fs_tm(node.atime)
      info.ctime = fs_tm(node.ctime)
      info.mtime = fs_tm(node.mtime)
      return info
    },

    GetFileInfo: function (filename) {
      var info = new PSPFileInfo()
      var node
      filename = this.ResolveShortNames(filename)
      info.name = filename
      node = this.find(filename)
      if (node) {
        this.fillInfo(info, node)
        info.atimeUs = (node.atime % 1000) * 1000
        info.ctimeUs = (node.ctime % 1000) * 1000
        info.mtimeUs = (node.mtime % 1000) * 1000
      }
      return info
    },

    // Whether a listing leaves an entry out: see HideISOFiles in compat.ini.
    hides: function (path, node, name) {
      var gameID
      if (/\.(cso|iso|chd)$/i.test(name)) {
        // Workaround for DJ Max Portable.
        return true
      }
      if (node.isDirectory) {
        if (endsWithNoCase(path, "SAVEDATA")) {
          // Don't let it see savedata from other games.
          gameID = g_paramSFO.GetDiscID()
          return name.length > 2 && !startsWithNoCase(name, gameID)
        }
        // The game scans these folders on startup which can take time.
        return /^(GAME|TEXTURES|PPSSPP_STATE|PLUGINS|SYSTEM|Cheats)$/.test(
          node.name
        )
      }
      return false
    },

    GetDirListing: function (path) {
      var hideISOFiles = !!g_CompatFlags.HideISOFiles
      var listing = fs_noListing()
      var node
      var nodes
      var info
      var name
      var i
      path = this.ResolveShortNames(path)
      node = this.find(path)
      if (!node || !node.isDirectory) {
        return listing
      }
      listing.exists = true
      // The navigation entries come first, as they do in a folder of the host.
      info = this.fillInfo(new PSPFileInfo(), node)
      info.name = "."
      listing.push(info)
      info = this.fillInfo(new PSPFileInfo(), node.parent || node)
      info.name = ".."
      // The PSP reports a size for the parent entry, but not for directories in
      // general.
      info.size = 4096
      listing.push(info)
      nodes = this.childNodes(node)
      nodes.sort(fs_compareNames)
      for (i = 0; i < nodes.length; i++) {
        name =
          this.flags & FileSystemFlags_SIMULATE_FAT32
            ? fs_simulateVFATBug(nodes[i].name)
            : nodes[i].name
        if (hideISOFiles && this.hides(path, nodes[i], name)) {
          continue
        }
        info = this.fillInfo(new PSPFileInfo(), nodes[i])
        info.name = name
        listing.push(info)
      }
      return listing
    },

    MkDir: function (dirname) {
      var result = this.createFullPath(dirname) !== null
      this.notifyWrite()
      return result
    },

    RmDir: function (dirname) {
      var node = this.find(dirname)
      if (!node || !node.isDirectory || node === this.root) {
        return false
      }
      this.dropNode(node)
      this.notifyWrite()
      return true
    },

    RenameFile: function (from, to) {
      // Rename ignores the path (even if specified) on to, and puts it in the
      // same directory as from.
      var fullTo = to.substr(to.lastIndexOf("/") + 1)
      fullTo = from.substr(0, from.lastIndexOf("/") + 1) + fullTo
      return this.MoveFileToPath(from, fullTo)
    },

    MoveFileToPath: function (from, to) {
      var node
      var parts
      var name
      var dir
      var target
      var up
      if (from === to) {
        return SCE_KERNEL_ERROR_ERRNO_FILE_ALREADY_EXISTS
      }
      node = this.find(from)
      parts = this.split(to)
      name = parts.pop()
      dir = this.findParts(parts, parts.length)
      this.notifyWrite()
      if (!node || node === this.root || !dir || !dir.isDirectory || !name) {
        return SCE_KERNEL_ERROR_ERRNO_FILE_ALREADY_EXISTS
      }
      target = this.child(dir, name)
      if (target && target !== node) {
        // The rename of the host: a file takes the place of a file, and a folder
        // that of an empty folder.
        if (
          target.isDirectory !== node.isDirectory ||
          (target.isDirectory && this.childNodes(target).length)
        ) {
          return SCE_KERNEL_ERROR_ERRNO_FILE_ALREADY_EXISTS
        }
      }
      for (up = dir; up; up = up.parent) {
        if (up === node) {
          return SCE_KERNEL_ERROR_ERRNO_FILE_ALREADY_EXISTS
        }
      }
      this.dropNode(node)
      node.name = name
      fs_addNode(dir, node)
      return 0
    },

    RemoveFile: function (filename) {
      var node = this.find(this.ResolveShortNames(filename))
      if (!node || node.isDirectory) {
        return false
      }
      this.dropNode(node)
      this.notifyWrite()
      return true
    },

    SetFileWritable: function (filename, writable) {
      var node = this.find(filename)
      if (!node) {
        return false
      }
      node.writable = writable
      return true
    },

    // JS: there is no disk to ask. MemoryStick_FreeSpace has the size of the
    // memory stick.
    FreeDiskSpace: function () {
      return 0x40000000000
    },

    nodeSize: function (node) {
      var size = 0
      var nodes
      var i
      if (!node.isDirectory) {
        return node.size
      }
      nodes = this.childNodes(node)
      for (i = 0; i < nodes.length; i++) {
        size += this.nodeSize(nodes[i])
      }
      return size
    },

    ComputeRecursiveDirSizeIfFast: function (path) {
      var node = this.find(path)
      return node ? this.nodeSize(node) : 0
    },
  })

  // JS: host0:, the folder of the program that runs. Besides the program itself,
  // files come from hostFile(name) of PSP_Init, that returns a Uint8Array, an
  // array with the names of a folder (those of folders end in "/"), or null.
  // What is written stays in memory, in front of the files of the host.
  function HostFileSystem(fileLoader, hostFile) {
    MemoryFileSystem.call(
      this,
      FileSystemFlags_SIMULATE_FAT32 | FileSystemFlags_CARD
    )
    this.fileLoader = fileLoader
    this.hostFile = hostFile
    this.root.path = ""
  }

  HostFileSystem.prototype = new MemoryFileSystem(0)

  // What there is at a path of the host.
  HostFileSystem.prototype.look = function (path) {
    var program = this.fileLoader ? this.fileLoader.GetPath() : ""
    var data = null
    if (this.hostFile) {
      try {
        data = this.hostFile(path)
      } catch (e) {
        WARN_LOG("FileSystem", "host0:/%s: %s", path, e.message)
      }
    }
    if (!data && program !== "") {
      if (equalsNoCase(path, program)) {
        data = this.fileLoader.View(0, this.fileLoader.FileSize())
      } else if (path === "" || startsWithNoCase(program, path + "/")) {
        // The folder it is in.
        data = program.substr(path === "" ? 0 : path.length + 1)
        data = [data.replace(/\/.*$/, "/")]
      }
    }
    return data
  }

  // Brings an entry of the host to the tree, or null.
  HostFileSystem.prototype.fetch = function (dir, name) {
    var path = dir.path === "" ? name : dir.path + "/" + name
    var data = this.look(path)
    var node
    if (!data) {
      return null
    }
    node = fs_newNode(name, Array.isArray(data), dir)
    node.path = path
    if (!node.isDirectory) {
      node.data = data
      node.shared = true
      node.size = data.length
    }
    dir.children[fs_key(name)] = node
    return node
  }

  HostFileSystem.prototype.child = function (dir, name) {
    var key = fs_key(name)
    var node = dir.children[key]
    if (node === undefined) {
      node = dir.path === undefined ? null : this.fetch(dir, name)
      if (!node) {
        // What was removed, or is not in the host.
        dir.children[key] = null
      }
    }
    return node || null
  }

  HostFileSystem.prototype.dropNode = function (node) {
    MemoryFileSystem.prototype.dropNode.call(this, node)
    if (node.parent.path !== undefined) {
      node.parent.children[fs_key(node.name)] = null
    }
  }

  HostFileSystem.prototype.childNodes = function (dir) {
    var nodes
    var names
    var i
    if (dir.path !== undefined && !dir.listed) {
      dir.listed = true
      names = this.look(dir.path)
      for (i = 0; Array.isArray(names) && i < names.length; i++) {
        this.child(dir, names[i].replace(/\/$/, ""))
      }
    }
    nodes = MemoryFileSystem.prototype.childNodes.call(this, dir)
    for (i = nodes.length - 1; i >= 0; i--) {
      if (!nodes[i]) {
        nodes.splice(i, 1)
      }
    }
    return nodes
  }

  // MetaFileSystem: the devices, and the current directory of each thread.
  var pspFileSystem_current = 1
  var pspFileSystem_fileSystems = [] // { prefix, system, subDir }
  var pspFileSystem_currentDir = {}
  var pspFileSystem_startingDirectory = ""
  // The time that the last ReadFile, WriteFile or Ioctl adds, in microseconds.
  var pspFileSystem_usec = 0

  function fs_applyPathString(components, pathString) {
    var parts = pathString.split(/[\/\\]/)
    var i
    for (i = 0; i < parts.length; i++) {
      if (parts[i] === "..") {
        // The PSP silently ignores attempts to .. to parent of root directory
        components.pop()
      } else if (parts[i] !== "" && parts[i] !== ".") {
        components.push(parts[i])
      }
    }
  }

  // Changes relative paths to absolute, removes ".", "..", and trailing "/"
  // "drive:./blah" is absolute (ignore the dot) and "/blah" is relative (because
  // it's missing "drive:"). null if it can't.
  function pspFileSystem_RealPath(currentDirectory, inPath) {
    var components = []
    var inColon
    var curDirColon
    var prefix
    var inAfterColon
    if (inPath === "") {
      return currentDirectory
    }
    inColon = inPath.indexOf(":")
    if (inColon + 1 === inPath.length) {
      // There's nothing after the colon, e.g. umd0: - this is perfectly valid.
      return inPath
    }
    if (inColon < 0) {
      curDirColon = currentDirectory.indexOf(":")
      if (curDirColon < 0) {
        ERROR_LOG(
          "FileSystem",
          'RealPath: inPath "%s" is relative, but current directory "%s" has no prefix',
          inPath,
          currentDirectory
        )
        return null
      }
      fs_applyPathString(components, currentDirectory.substr(curDirColon + 1))
      prefix = currentDirectory.substr(0, curDirColon + 1)
      inAfterColon = inPath
    } else {
      prefix = inPath.substr(0, inColon + 1)
      inAfterColon = inPath.substr(inColon + 1)
      // Special case: "disc0:" is different from "disc0:/", so keep track of the
      // single slash.
      if (inAfterColon === "/") {
        return prefix + inAfterColon
      }
    }
    fs_applyPathString(components, inAfterColon)
    return prefix + (components.length ? "/" + components.join("/") : "")
  }

  function pspFileSystem_GetHandleOwner(handle) {
    var i
    for (i = 0; i < pspFileSystem_fileSystems.length; i++) {
      if (pspFileSystem_fileSystems[i].system.OwnsHandle(handle)) {
        return pspFileSystem_fileSystems[i].system
      }
    }
    return null
  }

  function pspFileSystem_GetCurrentDirForThread(threadID) {
    var dir = pspFileSystem_currentDir[threadID]
    return dir === undefined ? "" : dir
  }

  // Returns { error, path, mount, system }: the path inside the system.
  function pspFileSystem_MapFilePath(inpath) {
    var result = { error: 0, path: "", mount: null, system: null }
    var error = SCE_KERNEL_ERROR_ERRNO_FILE_NOT_FOUND
    var currentDirectory
    var realpath
    var prefix
    var prefixPos
    var mount
    var sub
    var i
    // "ms0:/file.txt" is equivalent to "   ms0:/file.txt".  Yes, really.
    if (inpath.indexOf(":") >= 0) {
      inpath = inpath.replace(/^ +/, "")
    }
    currentDirectory = pspFileSystem_currentDir[__KernelGetCurThread()]
    if (currentDirectory === undefined) {
      currentDirectory = pspFileSystem_startingDirectory
      if (inpath.indexOf(":") < 0) {
        error = SCE_KERNEL_ERROR_NOCWD
        WARN_LOG(
          "FileSystem",
          "Path is relative, but current directory not set for thread %d.",
          __KernelGetCurThread()
        )
      }
    }
    realpath = pspFileSystem_RealPath(currentDirectory, inpath)
    if (realpath !== null) {
      prefixPos = realpath.indexOf(":")
      prefix =
        prefixPos < 0
          ? realpath
          : pspFileSystem_NormalizePrefix(realpath.substr(0, prefixPos + 1))
      for (i = 0; i < pspFileSystem_fileSystems.length; i++) {
        mount = pspFileSystem_fileSystems[i]
        if (equalsNoCase(mount.prefix, prefix)) {
          // Map into the underlying filesystem. If the mount specifies a subDir,
          // join that with the path inside the device.
          result.path = realpath.substr(prefixPos + 1)
          if (mount.subDir !== "") {
            sub = mount.subDir.replace(/^\/?/, "/")
            if (sub.length > 1) {
              sub = sub.replace(/\/$/, "")
            }
            result.path = sub + result.path
          }
          result.mount = mount
          result.system = mount.system
          result.error = error === SCE_KERNEL_ERROR_NOCWD ? error : 0
          return result
        }
      }
      error = SCE_KERNEL_ERROR_NODEV
    }
    DEBUG_LOG("FileSystem", 'MapFilePath: failed mapping "%s"', inpath)
    result.error = error
    return result
  }

  function pspFileSystem_NormalizePrefix(prefix) {
    if (prefix === "memstick:") {
      return "ms0:"
    }
    // Seems like umd00: etc. work just fine... avoid umd1/umd for tests.
    if (startsWith(prefix, "umd") && prefix !== "umd1:" && prefix !== "umd:") {
      return "umd0:"
    }
    // Seems like umd00: etc. work just fine...
    if (startsWith(prefix, "host")) {
      return "host0:"
    }
    if (prefix === "DISC0:") {
      return "disc0:"
    }
    return prefix
  }

  // Will replace the existing mount if already exists. subDir: a folder inside
  // the filesystem to treat as the root.
  function pspFileSystem_Mount(prefix, system, subDir) {
    var i
    subDir = subDir || ""
    for (i = 0; i < pspFileSystem_fileSystems.length; i++) {
      if (pspFileSystem_fileSystems[i].prefix === prefix) {
        pspFileSystem_fileSystems[i].system = system
        pspFileSystem_fileSystems[i].subDir = subDir
        return
      }
    }
    pspFileSystem_fileSystems.push({
      prefix: prefix,
      system: system,
      subDir: subDir,
    })
  }

  function pspFileSystem_UnmountAll() {
    var i
    for (i = 0; i < pspFileSystem_fileSystems.length; i++) {
      // The destructors of the C++.
      pspFileSystem_fileSystems[i].system.CloseAll()
    }
    pspFileSystem_fileSystems = []
    pspFileSystem_currentDir = {}
  }

  function pspFileSystem_Unmount(prefix) {
    var i
    for (i = 0; i < pspFileSystem_fileSystems.length; i++) {
      if (pspFileSystem_fileSystems[i].prefix === prefix) {
        pspFileSystem_fileSystems.splice(i, 1)
        return
      }
    }
  }

  function pspFileSystem_GetSystemFromFilename(filename) {
    var prefixPos = filename.indexOf(":")
    var map
    if (prefixPos < 0) {
      // Relative to the current directory, which names the device.
      map = pspFileSystem_MapFilePath(filename)
      return map.error === 0 ? map.system : null
    }
    return pspFileSystem_GetSystem(filename.substr(0, prefixPos + 1))
  }

  function pspFileSystem_GetSystem(prefix) {
    var i
    prefix = pspFileSystem_NormalizePrefix(prefix)
    for (i = 0; i < pspFileSystem_fileSystems.length; i++) {
      if (pspFileSystem_fileSystems[i].prefix === prefix) {
        return pspFileSystem_fileSystems[i].system
      }
    }
    return null
  }

  function pspFileSystem_FlagsFromFilename(filename) {
    var sys = pspFileSystem_GetSystemFromFilename(filename)
    return sys ? sys.Flags() : FileSystemFlags_NONE
  }

  function pspFileSystem_Shutdown() {
    pspFileSystem_UnmountAll()
    pspFileSystem_current = 1
    pspFileSystem_startingDirectory = ""
  }

  function pspFileSystem_GetNewHandle() {
    var res = pspFileSystem_current++
    if (pspFileSystem_current > 0x7fffffff) {
      // Some code assumes it'll never become 0.
      pspFileSystem_current = 1
    }
    return res
  }

  // Returns the handle, or an error (negative).
  function pspFileSystem_OpenFile(filename, access) {
    var map = pspFileSystem_MapFilePath(filename)
    if (map.error !== 0) {
      return map.error
    }
    return map.system.OpenFile(map.path, access, map.mount.prefix)
  }

  function pspFileSystem_GetFileInfo(filename) {
    var map = pspFileSystem_MapFilePath(filename)
    if (map.error === 0) {
      return map.system.GetFileInfo(map.path)
    }
    return new PSPFileInfo()
  }

  function pspFileSystem_GetFileInfoByHandle(handle) {
    var sys = pspFileSystem_GetHandleOwner(handle)
    return sys ? sys.GetFileInfoByHandle(handle) : new PSPFileInfo()
  }

  // An array of PSPFileInfo whose field exists tells if there is such a folder.
  function pspFileSystem_GetDirListing(path) {
    var map = pspFileSystem_MapFilePath(path)
    if (map.error === 0) {
      return map.system.GetDirListing(map.path)
    }
    return fs_noListing()
  }

  function pspFileSystem_ThreadEnded(threadID) {
    delete pspFileSystem_currentDir[threadID]
  }

  function pspFileSystem_ChDir(dir) {
    var curThread
    var map
    var prefix
    var i
    // Retain the old path and fail if the arg is 1023 bytes or longer.
    if (utf8Encode(dir).length >= 1023) {
      return SCE_KERNEL_ERROR_NAMETOOLONG
    }
    curThread = __KernelGetCurThread()
    map = pspFileSystem_MapFilePath(dir)
    if (map.error === 0) {
      pspFileSystem_currentDir[curThread] = map.mount.prefix + map.path
      return 0
    }
    for (i = 0; i < pspFileSystem_fileSystems.length; i++) {
      prefix = pspFileSystem_fileSystems[i].prefix
      if (startsWithNoCase(dir, prefix)) {
        // The PSP is completely happy with invalid current dirs as long as they
        // have a valid device.
        pspFileSystem_currentDir[curThread] = dir
        return 0
      }
    }
    WARN_LOG(
      "FileSystem",
      'ChDir failed to map device for "%s", failing',
      dir
    )
    return SCE_KERNEL_ERROR_NODEV
  }

  function pspFileSystem_SetStartingDirectory(dir) {
    pspFileSystem_startingDirectory = dir
  }

  function pspFileSystem_MkDir(dirname) {
    var map = pspFileSystem_MapFilePath(dirname)
    return map.error === 0 ? map.system.MkDir(map.path) : false
  }

  function pspFileSystem_RmDir(dirname) {
    var map = pspFileSystem_MapFilePath(dirname)
    return map.error === 0 ? map.system.RmDir(map.path) : false
  }

  function pspFileSystem_RenameFile(from, to) {
    var fromMap = pspFileSystem_MapFilePath(from)
    var toMap
    if (fromMap.error !== 0) {
      return -1
    }
    // If it's a relative path, it seems to always use from's filesystem.
    if (to.indexOf(":/") >= 0) {
      toMap = pspFileSystem_MapFilePath(to)
      if (toMap.error < 0) {
        return -1
      }
      if (toMap.system !== fromMap.system) {
        return SCE_KERNEL_ERROR_XDEV
      }
      to = toMap.path
    }
    return fromMap.system.RenameFile(fromMap.path, to)
  }

  function pspFileSystem_MoveFileToPath(from, to) {
    var fromMap = pspFileSystem_MapFilePath(from)
    var toMap = pspFileSystem_MapFilePath(to)
    if (fromMap.error < 0 || toMap.error < 0) {
      return -1
    }
    if (fromMap.system !== toMap.system) {
      return SCE_KERNEL_ERROR_XDEV
    }
    return fromMap.system.MoveFileToPath(fromMap.path, toMap.path)
  }

  function pspFileSystem_SetFileWritable(filename, writable) {
    var map = pspFileSystem_MapFilePath(filename)
    return map.error === 0
      ? map.system.SetFileWritable(map.path, writable)
      : false
  }

  function pspFileSystem_RemoveFile(filename) {
    var map = pspFileSystem_MapFilePath(filename)
    return map.error === 0 ? map.system.RemoveFile(map.path) : false
  }

  function pspFileSystem_Ioctl(
    handle,
    cmd,
    indataPtr,
    inlen,
    outdataPtr,
    outlen
  ) {
    var sys = pspFileSystem_GetHandleOwner(handle)
    pspFileSystem_usec = 0
    if (sys) {
      return sys.Ioctl(handle, cmd, indataPtr, inlen, outdataPtr, outlen)
    }
    return SCE_KERNEL_ERROR_ERROR
  }

  function pspFileSystem_DevType(handle) {
    var sys = pspFileSystem_GetHandleOwner(handle)
    return sys ? sys.DevType(handle) : PSPDevType_INVALID
  }

  function pspFileSystem_CloseFile(handle) {
    var sys = pspFileSystem_GetHandleOwner(handle)
    if (sys) {
      sys.CloseFile(handle)
    }
  }

  // pointer: an address of the PSP, or a Uint8Array. Returns the bytes read.
  function pspFileSystem_ReadFile(handle, pointer, size) {
    var sys = pspFileSystem_GetHandleOwner(handle)
    pspFileSystem_usec = 0
    return sys ? sys.ReadFile(handle, pointer, size) : 0
  }

  function pspFileSystem_WriteFile(handle, pointer, size) {
    var sys = pspFileSystem_GetHandleOwner(handle)
    pspFileSystem_usec = 0
    return sys ? sys.WriteFile(handle, pointer, size) : 0
  }

  function pspFileSystem_SeekFile(handle, position, type) {
    var sys = pspFileSystem_GetHandleOwner(handle)
    return sys ? sys.SeekFile(handle, position, type) : 0
  }

  function pspFileSystem_GetSeekPos(handle) {
    return pspFileSystem_SeekFile(handle, 0, FILEMOVE_CURRENT)
  }

  // The whole file in a new Uint8Array, or null if it can't be read or is larger
  // than maxSize.
  function pspFileSystem_ReadEntireFile(filename, quiet, maxSize) {
    var access = quiet
      ? FILEACCESS_READ | FILEACCESS_PPSSPP_QUIET
      : FILEACCESS_READ
    var handle = pspFileSystem_OpenFile(filename, access)
    var fileSize
    var data
    var result
    if (handle < 0) {
      return null
    }
    pspFileSystem_SeekFile(handle, 0, FILEMOVE_END)
    fileSize = pspFileSystem_GetSeekPos(handle)
    pspFileSystem_SeekFile(handle, 0, FILEMOVE_BEGIN)
    if (fileSize < 0 || (maxSize !== undefined && fileSize > maxSize)) {
      pspFileSystem_CloseFile(handle)
      return null
    }
    data = new Uint8Array(fileSize)
    result = pspFileSystem_ReadFile(handle, data, fileSize)
    pspFileSystem_CloseFile(handle)
    return result === fileSize ? data : null
  }

  function pspFileSystem_FreeDiskSpace(path) {
    var map = pspFileSystem_MapFilePath(path)
    return map.error === 0 ? map.system.FreeDiskSpace(map.path) : 0
  }

  function fs_recursiveSize(dirPath) {
    var files = pspFileSystem_GetDirListing(dirPath)
    var result = 0
    var i
    for (i = 0; i < files.length; i++) {
      if (files[i].name === "." || files[i].name === "..") {
        continue
      }
      if (files[i].type === FILETYPE_DIRECTORY) {
        result += fs_recursiveSize(
          dirPath.replace(/\/?$/, "/") + files[i].name
        )
      } else {
        result += files[i].size
      }
    }
    return result
  }

  function pspFileSystem_ComputeRecursiveDirectorySize(filename) {
    var map = pspFileSystem_MapFilePath(filename)
    var size
    if (map.error !== 0) {
      return 0
    }
    size = map.system.ComputeRecursiveDirSizeIfFast(map.path)
    return size >= 0 ? size : fs_recursiveSize(filename)
  }
