  // The network, as it is in PPSSPP with the setting EnableWlan off, each part
  // with the name of its C++ file of Core/HLE: sceNet_lib.cpp, sceParseUri.cpp,
  // sceParseHttp.cpp, sceSsl.cpp, sceHttp.cpp, sceNp.cpp, sceNetResolver.cpp,
  // sceNetInet.cpp, sceNet.cpp, sceNetAdhoc.cpp (with proAdhoc.cpp) and
  // sceNetAdhocMatching.cpp.
  //
  // JS: there is no network, so there are no sockets, and what PPSSPP only
  // reaches with a connection is not here. What a game sees is what it gets
  // from PPSSPP with the WLAN switch off.

  // PPSSPP checks the range of many pointers but not that they are aligned.
  function net_Write_U16(v, a) {
    Memory_Write_U8(v & 255, a)
    Memory_Write_U8((v >> 8) & 255, a + 1)
  }

  function net_Write_U32(v, a) {
    net_Write_U16(v & 0xffff, a)
    net_Write_U16(v >>> 16, a + 2)
  }

  function net_Read_U32(a) {
    return (
      Memory_Read_U8(a) |
      (Memory_Read_U8(a + 1) << 8) |
      (Memory_Read_U8(a + 2) << 16) |
      (Memory_Read_U8(a + 3) << 24)
    )
  }

  // The bytes of a string, one for each character: these functions work on
  // bytes, whatever their encoding is. null if the address is not valid.
  function net_GetString(a) {
    var s = ""
    var o
    if (!Memory_IsValidAddress(a)) {
      return null
    }
    o = Memory_Offset(a)
    while (HEAPU8[o]) {
      s += String.fromCharCode(HEAPU8[o++])
    }
    return s
  }

  // The first n bytes of s and its 0.
  function net_WriteBytes(a, s, n) {
    var i
    for (i = 0; i < n; i++) {
      Memory_Write_U8(i < s.length ? s.charCodeAt(i) & 255 : 0, a + i)
    }
  }

  // sceNet_lib.cpp
  function sceNetStrtoul(strPtr, strEndAddrPtr, base) {
    var str = net_GetString(strPtr) || ""
    var pos = 0
    var start
    var negative = false
    var res = 0
    var digit
    while (" \t\n\v\f\r".indexOf(str.charAt(pos) || "x") >= 0) {
      pos++
    }
    if (str.charAt(pos) === "-" || str.charAt(pos) === "+") {
      negative = str.charAt(pos) === "-"
      pos++
    }
    if ((base === 0 || base === 16) && /^0x[0-9a-f]/i.test(str.substr(pos, 3))) {
      pos += 2
      base = 16
    } else if (base === 0) {
      base = str.charAt(pos) === "0" ? 8 : 10
    }
    start = pos
    for (; pos < str.length; pos++) {
      digit = /[0-9a-z]/i.test(str.charAt(pos)) ? parseInt(str.charAt(pos), 36) : 99
      if (digit >= base) {
        break
      }
      res = (imul(res, base) + digit) | 0
    }
    pos = pos === start ? 0 : pos
    // As in PPSSPP: only when it ends at an aligned address.
    if (Memory_IsValid4AlignedAddress(strPtr + pos)) {
      Memory_Write_U32(strPtr + pos, strEndAddrPtr)
    }
    return negative ? -res | 0 : res
  }

  function sceNetMemmove(dest, srcPtr, count) {
    if (!Memory_IsValidAddress(srcPtr)) {
      return -1
    }
    Memory_Memcpy(dest, srcPtr, count)
    return dest
  }

  function sceNetStrcpy(dest, srcPtr) {
    var src = net_GetString(srcPtr) || ""
    net_WriteBytes(dest, src, src.length + 1)
    return dest
  }

  function sceNetStrncmp(lhsPtr, rhsPtr, count) {
    var lhs = net_GetString(lhsPtr) || ""
    var rhs = net_GetString(rhsPtr) || ""
    var a
    var b
    var i
    for (i = 0; i < count; i++) {
      a = i < lhs.length ? lhs.charCodeAt(i) : 0
      b = i < rhs.length ? rhs.charCodeAt(i) : 0
      if (a !== b || a === 0) {
        return a - b
      }
    }
    return 0
  }

  function sceNetStrcasecmp(lhsPtr, rhsPtr) {
    var lhs = toLowerASCII(net_GetString(lhsPtr) || "")
    var rhs = toLowerASCII(net_GetString(rhsPtr) || "")
    var i = 0
    while (i < lhs.length && lhs.charAt(i) === rhs.charAt(i)) {
      i++
    }
    return (lhs.charCodeAt(i) || 0) - (rhs.charCodeAt(i) || 0)
  }

  function sceNetStrcmp(lhsPtr, rhsPtr) {
    return sceNetStrncmp(lhsPtr, rhsPtr, 0x7fffffff)
  }

  function sceNetStrncpy(dest, srcPtr, count) {
    net_WriteBytes(dest, net_GetString(srcPtr) || "", count)
    return dest
  }

  function sceNetStrchr(str, ch) {
    var s = net_GetString(str) || ""
    var pos = (ch & 255) === 0 ? s.length : s.indexOf(String.fromCharCode(ch & 255))
    return pos < 0 ? 0 : str + pos
  }

  function sceNetStrlen(str) {
    return (net_GetString(str) || "").length
  }

  function sceNetMemcmp(lhsPtr, rhsPtr, count) {
    var a = Memory_Offset(lhsPtr)
    var b = Memory_Offset(rhsPtr)
    var i
    for (i = 0; i < count; i++) {
      if (HEAPU8[a + i] !== HEAPU8[b + i]) {
        return HEAPU8[a + i] - HEAPU8[b + i]
      }
    }
    return 0
  }

  function Register_sceNet_lib() {
    RegisterHLEModule("sceNet_lib", [
      [0x1858883d, null, "sceNetRand"],
      [0x2a73addc, sceNetStrtoul, "sceNetStrtoul", "i", "xxi"],
      [0x4753d878, sceNetMemmove, "sceNetMemmove", "i", "xxx"],
      [0x80c9f02a, sceNetStrcpy, "sceNetStrcpy", "i", "xx"],
      [0x94dca9f0, sceNetStrncmp, "sceNetStrncmp", "i", "xxx"],
      [0x9cfbc7e3, sceNetStrcasecmp, "sceNetStrcasecmp", "i", "xx"],
      [0xa0f16abd, sceNetStrcmp, "sceNetStrcmp", "i", "xx"],
      [0xb5ce388a, sceNetStrncpy, "sceNetStrncpy", "i", "xxx"],
      [0xbcbe14cf, sceNetStrchr, "sceNetStrchr", "i", "xi"],
      [0xcf705e46, null, "sceNetSprintf"],
      [0xd8722983, sceNetStrlen, "sceNetStrlen", "i", "x"],
      [0xe0a81c7c, sceNetMemcmp, "sceNetMemcmp", "i", "xxx"],
    ])
  }

  // sceParseUri.cpp
  //
  // struct PSPParsedUri (44 bytes): noSlash, the addresses of the scheme, user
  // name, password, host, path, query and fragment, u16 port, 10 bytes.
  var PSPPARSEDURI_SIZE = 44

  // The shape sceUriParse splits a URI into (pspautotests net/parseuri):
  //
  //   [scheme ":"] ["//"] [[user [":" password] "@"] host [":" port]]
  //   path ["?" query] ["#" frag]
  //
  // Each of the seven pieces is written in the work area even when it is empty.
  // The query and the fragment keep their "?" and "#".

  // Ports have five digits at most and are 65536 at most, which wraps to zero.
  // Returns -1 for a bad one, and def without one.
  function ParseUriPort(str, def) {
    if (str === "") {
      return def
    }
    if (!/^[0-9]{1,5}$/.test(str) || parseInt(str, 10) > 65536) {
      return -1
    }
    return parseInt(str, 10) & 0xffff
  }

  // Returns null for a bad URI.
  function SplitUri(uri) {
    var parts = { noSlash: 1, port: 0, pieces: null }
    var pos = 0
    var scheme = ""
    var user = ""
    var password = ""
    var host = ""
    var query = ""
    var fragment = ""
    var colon = uri.indexOf(":")
    var slash = uri.indexOf("/")
    var authority
    var end
    var at
    var sep
    var rest

    // A scheme only counts if its colon comes before any slash.
    if (colon >= 0 && (slash < 0 || colon < slash)) {
      scheme = uri.slice(0, colon)
      pos = colon + 1
    }
    if (equalsNoCase(scheme, "http")) {
      parts.port = 80
    } else if (equalsNoCase(scheme, "https")) {
      parts.port = 443
    }

    // "//" right after the scheme is the only thing that clears noSlash, and the
    // only way to get an authority when the rest starts with a slash.
    authority = pos < uri.length && uri.charAt(pos) !== "/"
    if (scheme !== "" && uri.substr(pos, 2) === "//") {
      parts.noSlash = 0
      pos += 2
      authority = true
    }

    if (authority) {
      // User and password, if there is an "@" before the authority ends.
      end = uri.indexOf("/", pos)
      end = end < 0 ? uri.length : end
      at = uri.indexOf("@", pos)
      if (at >= 0 && at < end) {
        user = uri.slice(pos, at)
        sep = user.indexOf(":")
        if (sep >= 0) {
          password = user.slice(sep + 1)
          user = user.slice(0, sep)
        }
        pos = at + 1
      }

      host = /^[A-Za-z0-9.-]*/.exec(uri.slice(pos))[0]
      pos += host.length

      // Only a colon straight after the host is a port.
      if (uri.charAt(pos) === ":") {
        end = uri.indexOf("/", pos + 1)
        end = end < 0 ? uri.length : end
        parts.port = ParseUriPort(uri.slice(pos + 1, end), parts.port)
        if (parts.port < 0) {
          return null
        }
        pos = end
      }
    }

    // The path, the query from "?" and the fragment from "#".
    rest = uri.slice(pos)
    sep = rest.indexOf("#")
    if (sep >= 0) {
      fragment = rest.slice(sep)
      rest = rest.slice(0, sep)
    }
    sep = rest.indexOf("?")
    if (sep >= 0) {
      query = rest.slice(sep)
      rest = rest.slice(0, sep)
    }
    parts.pieces = [scheme, user, password, host, rest, query, fragment]
    return parts
  }

  function sceUriParse(
    parsedUriAreaAddr,
    urlPtr,
    workAreaAddr,
    workAreaSizeAddr,
    workAreaSize
  ) {
    var url = net_GetString(urlPtr)
    var hasSize = Memory_IsValidRange(workAreaSizeAddr, 4)
    // Without one of the areas it only tells how much room is needed.
    var sizeOnly = parsedUriAreaAddr === 0 || workAreaAddr === 0
    var needed = 0
    var offset = 0
    var parts
    var i
    if (url === null) {
      return SCE_PARSEURI_ERROR_INVALID_URI
    }
    if (sizeOnly && !hasSize) {
      return SCE_PARSEURI_ERROR_INVALID_PARAMETER
    }
    parts = SplitUri(url)
    if (!parts) {
      return SCE_PARSEURI_ERROR_INVALID_URI
    }
    for (i = 0; i < parts.pieces.length; i++) {
      needed += parts.pieces[i].length + 1
    }

    if (!sizeOnly) {
      if (workAreaSize < needed) {
        return SCE_PARSEURI_ERROR_OUT_OF_MEMORY
      }
      if (
        !Memory_IsValidRange(workAreaAddr, needed) ||
        !Memory_IsValidRange(parsedUriAreaAddr, PSPPARSEDURI_SIZE)
      ) {
        return -1
      }
      for (i = 0; i < parts.pieces.length; i++) {
        net_Write_U32(workAreaAddr + offset, parsedUriAreaAddr + 4 + i * 4)
        net_WriteBytes(workAreaAddr + offset, parts.pieces[i], parts.pieces[i].length + 1)
        offset += parts.pieces[i].length + 1
      }
      net_Write_U32(parts.noSlash, parsedUriAreaAddr)
      net_Write_U16(parts.port, parsedUriAreaAddr + 32)
      Memory_Memset(parsedUriAreaAddr + 34, 0, 10)
    }

    if (hasSize) {
      net_Write_U32(needed, workAreaSizeAddr)
    }
    return 0
  }

  function sceUriBuild(
    workAreaAddr,
    workAreaSizeAddr,
    workAreaSize,
    parsedUriAddr,
    flags
  ) {
    var masks = [0x1, 0x10, 0x20, 0x2, 0x8, 0x40, 0x80]
    var defaultPorts = { http: 80, ftp: 21, ssh: 22 }
    var parts = []
    var uri = ""
    var addr
    var port
    var protocol
    var i
    if (parsedUriAddr === 0 || !Memory_IsValidRange(parsedUriAddr, PSPPARSEDURI_SIZE)) {
      return -1
    }
    for (i = 0; i < masks.length; i++) {
      addr = net_Read_U32(parsedUriAddr + 4 + i * 4)
      parts.push(addr === 0 || !(flags & masks[i]) ? "" : net_GetString(addr) || "")
    }
    port = flags & 0x4 ? net_Read_U32(parsedUriAddr + 32) & 0xffff : -1

    if (parts[0] !== "") {
      // https is not supported.
      uri += (parts[0] === "https" ? "http" : parts[0]) + ":"
    }
    if (net_Read_U32(parsedUriAddr) === 0) {
      uri += "//"
    }
    if (parts[1] !== "") {
      uri += parts[1] + (parts[2] !== "" ? ":" + parts[2] : "") + "@"
    }
    uri += parts[3]
    if (port > 0) {
      protocol = net_GetString(net_Read_U32(parsedUriAddr + 4))
      if (!defaultPorts.hasOwnProperty(protocol) || defaultPorts[protocol] !== port) {
        uri += ":" + port
      }
    }
    uri += parts[4] + parts[5] + parts[6]

    if (Memory_IsValidRange(workAreaSizeAddr, 4)) {
      net_Write_U32(uri.length + 1, workAreaSizeAddr)
    }
    if (workAreaAddr === 0) {
      return 0
    }
    if (uri.length + 1 > workAreaSize || !Memory_IsValidRange(workAreaAddr, uri.length + 1)) {
      return -1
    }
    net_WriteBytes(workAreaAddr, uri, uri.length + 1)
    return 0
  }

  // When the buffer is too small it is filled as far as possible, and the
  // length output is left alone.
  function UriWriteResult(outAddr, lengthAddr, bufferLength, str, success) {
    var required = str.length + 1
    var partial
    if (outAddr !== 0) {
      if (required > bufferLength) {
        partial = Math.min(str.length, bufferLength)
        if (partial > 0 && Memory_IsValidRange(outAddr, partial)) {
          net_WriteBytes(outAddr, str, partial)
        }
        return SCE_PARSEURI_ERROR_OUT_OF_MEMORY
      }
      if (!Memory_IsValidRange(outAddr, required)) {
        return -1
      }
      net_WriteBytes(outAddr, str, required)
    }
    if (Memory_IsValidRange(lengthAddr, 4)) {
      net_Write_U32(required, lengthAddr)
    }
    return success
  }

  // "*" is left as it is and "~" is not, the other way round from RFC 3986
  // (pspautotests net/parseuri/escape).
  function sceUriEscape(escapedAddr, escapedLengthAddr, escapedBufferLength, sourcePtr) {
    var source = net_GetString(sourcePtr)
    if (source === null) {
      return SCE_PARSEURI_ERROR_INVALID_URI
    }
    return UriWriteResult(
      escapedAddr,
      escapedLengthAddr,
      escapedBufferLength,
      source.replace(/[^A-Za-z0-9\-_.*]/g, function (c) {
        return "%" + ("0" + c.charCodeAt(0).toString(16).toUpperCase()).slice(-2)
      }),
      0
    )
  }

  // Unlike the escape, which returns zero, this returns a count of one for each
  // plain character and five for each escape.
  function sceUriUnescape(
    unescapedAddr,
    unescapedLengthAddr,
    unescapedBufferLength,
    sourcePtr
  ) {
    var source = net_GetString(sourcePtr)
    var unescaped = ""
    var count = 0
    var i = 0
    if (source === null) {
      return SCE_PARSEURI_ERROR_INVALID_URI
    }
    while (i < source.length) {
      if (source.charAt(i) !== "%") {
        unescaped += source.charAt(i)
        i++
        count++
        continue
      }
      if (!/^[0-9a-fA-F]{2}$/.test(source.substr(i + 1, 2))) {
        return SCE_PARSEURI_ERROR_INVALID_URI
      }
      unescaped += String.fromCharCode(parseInt(source.substr(i + 1, 2), 16))
      i += 3
      count += 5
    }
    return UriWriteResult(
      unescapedAddr,
      unescapedLengthAddr,
      unescapedBufferLength,
      unescaped,
      count
    )
  }

  function Register_sceParseUri() {
    RegisterHLEModule("sceParseUri", [
      [0x49e950ec, sceUriEscape, "sceUriEscape", "i", "xxix"],
      [0x062bb07e, sceUriUnescape, "sceUriUnescape", "i", "xxix"],
      [0x568518c9, sceUriParse, "sceUriParse", "i", "xxxxi"],
      [0x7ee318af, sceUriBuild, "sceUriBuild", "i", "xxixi"],
      [0x8aa55d17, null, "sceParseUri_8AA55D17"],
      [0x8885a782, null, "sceParseUri_8885A782"],
    ])
  }

  // sceParseHttp.cpp
  function sceParseHttpResponseHeader(
    headerAddr,
    headerLength,
    fieldName,
    valueAddr,
    valueLengthAddr
  ) {
    var headers
    var pos = 0
    var line
    var end
    var delimpos
    var value
    if (
      headerLength < 0 ||
      !Memory_IsValidRange(headerAddr, headerLength) ||
      !Memory_IsValidRange(valueLengthAddr, 4) ||
      !Memory_IsValidRange(valueAddr, 4) ||
      !Memory_IsValidRange(valueAddr, net_Read_U32(valueLengthAddr))
    ) {
      return -1
    }
    fieldName = toLowerASCII((fieldName || "").replace(/^\s+|\s+$/g, ""))
    headers = Memory_GetBytes(headerAddr, headerLength)
    while (pos < headerLength) {
      end = pos
      while (end < headerLength && headers[end] !== 10 && headers[end] !== 13) {
        end++
      }
      line = String.fromCharCode.apply(null, headers.subarray(pos, end))
      delimpos = line.indexOf(":")
      if (
        toLowerASCII(
          (delimpos < 0 ? line : line.slice(0, delimpos)).replace(/^\s+|\s+$/g, "")
        ) === fieldName
      ) {
        // The value is not copied: its address is inside the headers.
        // JS: without a ":", PPSSPP leaves the text after it (npos + 1).
        value = line.slice(delimpos + 1)
        pos += delimpos < 0 ? line.length : delimpos + 1
        if (/[^ ]/.test(value)) {
          pos += value.length - value.replace(/^ +/, "").length
          value = value.replace(/^ +/, "")
        } else {
          value = ""
        }
        net_Write_U32(headerAddr + pos, valueAddr)
        net_Write_U32(value.length, valueLengthAddr)
        return value.length
      }
      pos = end + 1
    }
    net_Write_U32(0, valueAddr)
    net_Write_U32(0, valueLengthAddr)
    return SCE_HTTP_ERROR_PARSE_HTTP_NOT_FOUND
  }

  function sceParseHttpStatusLine(
    headerAddr,
    headerLength,
    httpVersionMajorAddr,
    httpVersionMinorAddr,
    httpStatusCodeAddr,
    httpStatusCommentAddr,
    httpStatusCommentLengthAddr
  ) {
    var headers = ""
    var matches
    var values
    var addrs
    var bytes
    var i
    if (!Memory_IsValidRange(headerAddr, headerLength)) {
      return -1
    }
    bytes = Memory_GetBytes(headerAddr, headerLength)
    for (i = 0; i < bytes.length; i++) {
      headers += String.fromCharCode(bytes[i])
    }
    matches = /HTTP\/(\d)\.(\d)\s+(\d+)(.*)/.exec(headers.split("\n")[0].split("\r")[0])
    if (!matches || matches[3].length > 10 || Number(matches[3]) > 0x7fffffff) {
      return -1
    }
    values = [
      Number(matches[1]),
      Number(matches[2]),
      Number(matches[3]),
      headerAddr + headers.indexOf(matches[4]),
      matches[4].length,
    ]
    addrs = [
      httpVersionMajorAddr,
      httpVersionMinorAddr,
      httpStatusCodeAddr,
      httpStatusCommentAddr,
      httpStatusCommentLengthAddr,
    ]
    for (i = 0; i < 5; i++) {
      if (Memory_IsValidRange(addrs[i], 4)) {
        net_Write_U32(values[i], addrs[i])
      }
    }
    return 0
  }

  function Register_sceParseHttp() {
    RegisterHLEModule("sceParseHttp", [
      [0x8077a433, sceParseHttpStatusLine, "sceParseHttpStatusLine", "i", "xxxxxxx"],
      [0xad7bfdef, sceParseHttpResponseHeader, "sceParseHttpResponseHeader", "i", "xisxx"],
    ])
  }

  // sceSsl.cpp
  var ssl_isInit = false
  var ssl_maxMemSize = 0
  var ssl_currentMemSize = 0

  function __SslInit() {
    ssl_isInit = false
    ssl_maxMemSize = 0
    ssl_currentMemSize = 0
  }

  function sceSslInit(heapSize) {
    if (ssl_isInit) {
      return SCE_SSL_ERROR_ALREADY_INIT
    }
    if (heapSize <= 0) {
      return SCE_SSL_ERROR_INVALID_PARAMETER
    }
    ssl_maxMemSize = heapSize
    ssl_currentMemSize = heapSize >> 1 // As per jpcsp
    ssl_isInit = true
    return 0
  }

  function sceSslEnd() {
    if (!ssl_isInit) {
      return SCE_SSL_ERROR_NOT_INIT
    }
    ssl_isInit = false
    return 0
  }

  function sceSslGetUsedMemoryMax(maxMemPtr) {
    if (!ssl_isInit) {
      return SCE_SSL_ERROR_NOT_INIT
    }
    if (Memory_IsValid4AlignedAddress(maxMemPtr)) {
      Memory_Write_U32(ssl_maxMemSize, maxMemPtr)
    }
    return 0
  }

  function sceSslGetUsedMemoryCurrent(currentMemPtr) {
    if (!ssl_isInit) {
      return SCE_SSL_ERROR_NOT_INIT
    }
    if (Memory_IsValid4AlignedAddress(currentMemPtr)) {
      Memory_Write_U32(ssl_currentMemSize, currentMemPtr)
    }
    return 0
  }

  function Register_sceSsl() {
    RegisterHLEModule("sceSsl", [
      [0x957ecbe2, sceSslInit, "sceSslInit", "i", "i"],
      [0x191cdeff, sceSslEnd, "sceSslEnd", "i", ""],
      [0x5bfb6b61, null, "sceSslGetNotAfter"],
      [0x17a10dcc, null, "sceSslGetNotBefore"],
      [0x3dd5e023, null, "sceSslGetSubjectName"],
      [0x1b7c8191, null, "sceSslGetIssuerName"],
      [0xcc0919b0, null, "sceSslGetSerialNumber"],
      [0x058d21c0, null, "sceSslGetNameEntryCount"],
      [0xd6d097b4, null, "sceSslGetNameEntryInfo"],
      [0xb99ede6a, sceSslGetUsedMemoryMax, "sceSslGetUsedMemoryMax", "i", "x"],
      [0x0eb43b06, sceSslGetUsedMemoryCurrent, "sceSslGetUsedMemoryCurrent", "i", "x"],
      [0xf57765d3, null, "sceSslGetKeyUsage"],
    ])
  }

  // sceHttp.cpp
  //
  // JS: a request is never sent, as the name of its server is never found, so
  // the functions that read an answer always give SCE_HTTP_ERROR_BEFORE_SEND.
  // The times and the user agent are not kept: nothing reads them.
  var SCE_HTTP_ERROR_BEFORE_INIT = 0x80431001 | 0
  var SCE_HTTP_ERROR_ALREADY_INITED = 0x80431020 | 0
  var SCE_HTTP_ERROR_NOT_FOUND = 0x80431025 | 0
  var SCE_HTTP_ERROR_BEFORE_SEND = 0x80431065 | 0
  var SCE_HTTP_ERROR_CONNECTION_HAS_REQUESTS = 0x80431067 | 0
  var SCE_HTTP_ERROR_INVALID_ID = 0x80431100 | 0
  var SCE_HTTP_ERROR_PARSE_HTTP_NOT_FOUND = 0x80432025 | 0
  var SCE_HTTP_ERROR_INVALID_URL = 0x80433060 | 0

  // Templates, connections and requests are numbered separately, with the kind
  // in the top byte (1, 0x01000001, 0x02000001). A new object takes the lowest
  // free number (pspautotests net/http/ids).
  var HTTP_ID_TEMPLATE = 0
  var HTTP_ID_CONNECTION = 1
  var HTTP_ID_REQUEST = 2
  var HTTP_ID_KIND_COUNT = 3
  var httpObjects = [[], [], []]
  var httpInited = false

  function GetHttpObject(id) {
    var kind = id >>> 24
    var number = id & 0x00ffffff
    if (kind >= HTTP_ID_KIND_COUNT || number === 0) {
      return null
    }
    return httpObjects[kind][number - 1] || null
  }

  function IsHttpId(id, kind) {
    return id >>> 24 === kind && GetHttpObject(id) !== null
  }

  // A copy of the headers of base, the template or the connection.
  function http_newObject(base) {
    var obj = { requestHeaders: {} }
    var name
    if (base) {
      for (name in base.requestHeaders) {
        if (base.requestHeaders.hasOwnProperty(name)) {
          obj.requestHeaders[name] = base.requestHeaders[name]
        }
      }
    }
    return obj
  }

  function AddHttpObject(kind, obj) {
    var objects = httpObjects[kind]
    var index = 0
    while (index < objects.length && objects[index]) {
      index++
    }
    objects[index] = obj
    return (kind << 24) | (index + 1)
  }

  function RemoveHttpObject(id) {
    httpObjects[id >>> 24][(id & 0x00ffffff) - 1] = null
  }

  function ClearHttpObjects() {
    httpObjects = [[], [], []]
  }

  // Common/Net/URL.cpp. null if it is not valid.
  function http_parseUrl(url) {
    var pos = url.indexOf("://")
    var protocol = url.slice(0, pos)
    var sep
    var host
    var port
    if (pos < 0) {
      return null
    }
    sep = url.indexOf("/", pos + 3)
    host = url.slice(pos + 3, sep < 0 ? url.length : sep)
    sep = host.lastIndexOf(":")
    port = protocol === "https" ? 443 : 80
    if (sep >= 0) {
      port = parseInt(host.slice(sep + 1), 10) || 0
      host = host.slice(0, sep)
    }
    return protocol.length > 1 && host.length > 1
      ? { protocol: protocol, host: host, port: port }
      : null
  }

  function __HttpInit() {}

  function __HttpShutdown() {
    httpInited = false
    ClearHttpObjects()
  }

  function http_checkTemplate(id) {
    return IsHttpId(id, HTTP_ID_TEMPLATE) ? 0 : SCE_HTTP_ERROR_INVALID_ID
  }

  function http_checkTemplateOrConnection(id) {
    return IsHttpId(id, HTTP_ID_TEMPLATE) || IsHttpId(id, HTTP_ID_CONNECTION)
      ? 0
      : SCE_HTTP_ERROR_INVALID_ID
  }

  // The functions that PPSSPP does not implement and give 0.
  function http_unimpl() {
    return 0
  }

  function sceHttpSetResolveRetry(id, retryCount) {
    return http_checkTemplate(id)
  }

  function sceHttpInit(poolSize) {
    if (httpInited) {
      return SCE_HTTP_ERROR_ALREADY_INITED
    }
    ClearHttpObjects()
    httpInited = true
    return 0
  }

  function sceHttpEnd() {
    ClearHttpObjects()
    httpInited = false
    return 0
  }

  function sceHttpGetStatusCode(requestID, statusCodePtr) {
    if (!IsHttpId(requestID, HTTP_ID_REQUEST)) {
      return SCE_HTTP_ERROR_INVALID_ID
    }
    return Memory_IsValidRange(statusCodePtr, 4) ? SCE_HTTP_ERROR_BEFORE_SEND : -1
  }

  function sceHttpReadData(requestID, dataPtr, dataSize) {
    if (!IsHttpId(requestID, HTTP_ID_REQUEST)) {
      return SCE_HTTP_ERROR_INVALID_ID
    }
    return Memory_IsValidRange(dataPtr, dataSize) ? SCE_HTTP_ERROR_BEFORE_SEND : -1
  }

  function sceHttpSendRequest(requestID, dataPtr, dataSize) {
    var req
    var url
    if (!httpInited) {
      return SCE_HTTP_ERROR_BEFORE_INIT
    }
    if (!IsHttpId(requestID, HTTP_ID_REQUEST)) {
      return SCE_HTTP_ERROR_INVALID_ID
    }
    if (dataSize > 0 && !Memory_IsValidRange(dataPtr, dataSize)) {
      return -1
    }
    // LittleBigPlanet gives only the path in sceHttpCreateRequest: the rest is
    // that of sceHttpCreateConnection.
    req = GetHttpObject(requestID)
    url = req.url
    if (url.charAt(0) === "/") {
      url = req.scheme + "://" + req.host + ":" + req.port + url
    }
    if (!http_parseUrl(url)) {
      return SCE_HTTP_ERROR_INVALID_URL
    }
    ERROR_LOG("sceNet", "Failed resolving %s", url)
    return -1
  }

  function sceHttpDeleteRequest(requestID) {
    if (!IsHttpId(requestID, HTTP_ID_REQUEST)) {
      return SCE_HTTP_ERROR_INVALID_ID
    }
    RemoveHttpObject(requestID)
    return 0
  }

  function sceHttpDeleteHeader(id, name) {
    var obj = GetHttpObject(id)
    if (!obj) {
      return SCE_HTTP_ERROR_INVALID_ID
    }
    if (name === null) {
      return -1
    }
    if (!obj.requestHeaders.hasOwnProperty(name)) {
      return SCE_HTTP_ERROR_NOT_FOUND
    }
    delete obj.requestHeaders[name]
    return 0
  }

  function sceHttpDeleteConnection(connectionID) {
    var requests = httpObjects[HTTP_ID_REQUEST]
    var i
    if (!IsHttpId(connectionID, HTTP_ID_CONNECTION)) {
      return SCE_HTTP_ERROR_INVALID_ID
    }
    for (i = 0; i < requests.length; i++) {
      if (requests[i] && requests[i].connectionID === connectionID) {
        return SCE_HTTP_ERROR_CONNECTION_HAS_REQUESTS
      }
    }
    RemoveHttpObject(connectionID)
    return 0
  }

  // Any method is accepted.
  function sceHttpCreateRequest(connectionID, method, path, contentLength) {
    var connection
    var req
    if (!IsHttpId(connectionID, HTTP_ID_CONNECTION)) {
      return SCE_HTTP_ERROR_INVALID_ID
    }
    connection = GetHttpObject(connectionID)
    req = http_newObject(connection)
    req.connectionID = connectionID
    req.scheme = connection.scheme
    req.host = connection.host
    req.port = connection.port
    req.url = path || ""
    return AddHttpObject(HTTP_ID_REQUEST, req)
  }

  function sceHttpCreateConnection(templateID, hostString, scheme, port, enableKeepalive) {
    var connection
    if (!IsHttpId(templateID, HTTP_ID_TEMPLATE)) {
      return SCE_HTTP_ERROR_INVALID_ID
    }
    connection = http_newObject(GetHttpObject(templateID))
    connection.host = hostString || ""
    connection.scheme = scheme || ""
    connection.port = port & 0xffff
    return AddHttpObject(HTTP_ID_CONNECTION, connection)
  }

  function sceHttpGetNetworkErrno(request, errNumPtr) {
    if (Memory_IsValidRange(errNumPtr, 4)) {
      net_Write_U32(0, errNumPtr)
    }
    return 0
  }

  function sceHttpAddExtraHeader(id, name, value, unknown) {
    var obj = GetHttpObject(id)
    if (!obj) {
      return SCE_HTTP_ERROR_INVALID_ID
    }
    if (name === null || value === null) {
      return -1
    }
    obj.requestHeaders[name] = value
    return 0
  }

  function sceHttpAbortRequest(requestID) {
    return IsHttpId(requestID, HTTP_ID_REQUEST) ? 0 : SCE_HTTP_ERROR_INVALID_ID
  }

  // Its connections stay usable.
  function sceHttpDeleteTemplate(templateID) {
    if (!IsHttpId(templateID, HTTP_ID_TEMPLATE)) {
      return SCE_HTTP_ERROR_INVALID_ID
    }
    RemoveHttpObject(templateID)
    return 0
  }

  function sceHttpCreateTemplate(userAgent, httpVer, autoProxyConf) {
    return AddHttpObject(HTTP_ID_TEMPLATE, http_newObject(null))
  }

  function sceHttpCreateRequestWithURL(connectionID, method, url, contentLength) {
    if (!IsHttpId(connectionID, HTTP_ID_CONNECTION)) {
      return SCE_HTTP_ERROR_INVALID_ID
    }
    if (!http_parseUrl(url || "")) {
      return SCE_HTTP_ERROR_INVALID_URL
    }
    return sceHttpCreateRequest(connectionID, method, url, contentLength)
  }

  function sceHttpCreateConnectionWithURL(templateID, url, enableKeepalive) {
    var base
    if (!IsHttpId(templateID, HTTP_ID_TEMPLATE)) {
      return SCE_HTTP_ERROR_INVALID_ID
    }
    base = http_parseUrl(url || "")
    if (!base) {
      return SCE_HTTP_ERROR_INVALID_URL
    }
    return sceHttpCreateConnection(
      templateID,
      base.host,
      base.protocol,
      base.port,
      enableKeepalive
    )
  }

  function sceHttpGetAllHeader(requestID, headerAddrPtr, headerSizePtr) {
    if (!IsHttpId(requestID, HTTP_ID_REQUEST)) {
      return SCE_HTTP_ERROR_INVALID_ID
    }
    return Memory_IsValidRange(headerAddrPtr, 4) && Memory_IsValidRange(headerSizePtr, 4)
      ? SCE_HTTP_ERROR_BEFORE_SEND
      : -1
  }

  function sceHttpGetContentLength(requestID, contentLengthPtr) {
    if (!IsHttpId(requestID, HTTP_ID_REQUEST)) {
      return SCE_HTTP_ERROR_INVALID_ID
    }
    return Memory_IsValidRange(contentLengthPtr, 8) ? SCE_HTTP_ERROR_BEFORE_SEND : -1
  }

  // prettier-ignore
  function Register_sceHttp() {
    RegisterHLEModule("sceHttp", [
      [0xab1abe07, sceHttpInit, "sceHttpInit", "i", "i"],
      [0xd1c8945e, sceHttpEnd, "sceHttpEnd", "i", ""],
      [0xa6800c34, http_unimpl, "sceHttpInitCache", "i", "i"],
      [0x78b54c09, http_unimpl, "sceHttpEndCache", "i", ""],
      [0x59e6d16f, http_unimpl, "sceHttpEnableCache", "i", "i"],
      [0xccbd167a, http_unimpl, "sceHttpDisableCache", "i", "i"],
      [0xd70d4847, http_unimpl, "sceHttpGetProxy", "x", "xxxxxx"],
      [0x4cc7d78f, sceHttpGetStatusCode, "sceHttpGetStatusCode", "i", "ix"],
      [0xedeeb999, sceHttpReadData, "sceHttpReadData", "i", "ixx"],
      [0xbb70706f, sceHttpSendRequest, "sceHttpSendRequest", "i", "ixx"],
      [0xa5512e01, sceHttpDeleteRequest, "sceHttpDeleteRequest", "i", "i"],
      [0x15540184, sceHttpDeleteHeader, "sceHttpDeleteHeader", "i", "is"],
      [0x5152773b, sceHttpDeleteConnection, "sceHttpDeleteConnection", "i", "i"],
      [0x8acd1f73, http_checkTemplateOrConnection, "sceHttpSetConnectTimeOut", "i", "ix"],
      [0x9988172d, http_checkTemplateOrConnection, "sceHttpSetSendTimeOut", "i", "ix"],
      [0xf0f46c62, http_unimpl, "sceHttpSetProxy", "x", "xxxxx"],
      [0x0dafa58f, http_unimpl, "sceHttpEnableCookie", "i", "i"],
      [0x78a0d3ec, http_unimpl, "sceHttpEnableKeepAlive", "i", "i"],
      [0x0b12abfb, http_unimpl, "sceHttpDisableCookie", "i", "i"],
      [0xc7ef2559, http_unimpl, "sceHttpDisableKeepAlive", "i", "i"],
      [0xe4d21302, http_unimpl, "sceHttpsInit", "i", "iiii"],
      [0xf9d8eb63, http_unimpl, "sceHttpsEnd", "i", ""],
      [0x47347b50, sceHttpCreateRequest, "sceHttpCreateRequest", "i", "iisX"],
      [0x8eefd953, sceHttpCreateConnection, "sceHttpCreateConnection", "i", "issxi"],
      [0xd081ec8f, sceHttpGetNetworkErrno, "sceHttpGetNetworkErrno", "i", "ix"],
      [0x3eaba285, sceHttpAddExtraHeader, "sceHttpAddExtraHeader", "i", "issi"],
      [0xc10b6bd9, sceHttpAbortRequest, "sceHttpAbortRequest", "i", "i"],
      [0xfcf8c055, sceHttpDeleteTemplate, "sceHttpDeleteTemplate", "i", "i"],
      [0xf49934f6, http_unimpl, "sceHttpSetMallocFunction", "i", "xxx"],
      [0x03d9526f, sceHttpSetResolveRetry, "sceHttpSetResolveRetry", "i", "ii"],
      [0x47940436, http_checkTemplate, "sceHttpSetResolveTimeOut", "i", "ix"],
      [0x2a6c3296, http_unimpl, "sceHttpSetAuthInfoCB", "i", "ix"],
      [0x0809c831, http_unimpl, "sceHttpEnableRedirect", "i", "i"],
      [0x9fc5f10d, http_unimpl, "sceHttpEnableAuth", "i", "i"],
      [0x1a0ebb69, http_unimpl, "sceHttpDisableRedirect", "i", "i"],
      [0xae948fee, http_unimpl, "sceHttpDisableAuth", "i", "i"],
      [0x76d1363b, http_unimpl, "sceHttpSaveSystemCookie", "i", ""],
      [0x87797bdd, http_unimpl, "sceHttpsLoadDefaultCert", "i", "ii"],
      [0xf1657b22, http_unimpl, "sceHttpLoadSystemCookie", "i", ""],
      [0x9b1f1f36, sceHttpCreateTemplate, "sceHttpCreateTemplate", "i", "sii"],
      [0xb509b09e, sceHttpCreateRequestWithURL, "sceHttpCreateRequestWithURL", "i", "iisX"],
      [0xcdf8ecb9, sceHttpCreateConnectionWithURL, "sceHttpCreateConnectionWithURL", "i", "isi"],
      [0x1f0fc3e3, http_checkTemplateOrConnection, "sceHttpSetRecvTimeOut", "i", "ix"],
      [0xdb266ccf, sceHttpGetAllHeader, "sceHttpGetAllHeader", "i", "ixx"],
      [0x0282a3bd, sceHttpGetContentLength, "sceHttpGetContentLength", "i", "ix"],
      [0x7774bf4c, null, "sceHttpAddCookie"],
      [0x68ab0f86, http_unimpl, "sceHttpsInitWithPath", "i", "iii"],
      [0xb3faf831, http_unimpl, "sceHttpsDisableOption", "i", "i"],
      [0x2255551e, null, "sceHttpGetNetworkPspError"],
      [0xab1540d5, null, "sceHttpsGetSslError"],
      [0xa4496de5, http_unimpl, "sceHttpSetRedirectCallback", "i", "ixx"],
      [0x267618f4, http_unimpl, "sceHttpSetAuthInfoCallback", "i", "ixx"],
      [0x569a1481, http_unimpl, "sceHttpsSetSslCallback", "i", "ixx"],
      [0xbac31bf1, null, "sceHttpsEnableOption"],
      [0xcc920c12, null, "sceHttpEnableNagle"],
      [0xd29163da, null, "sceHttpDisableNagle"],
    ])
  }

  // sceNp.cpp
  var SCE_NP_ERROR_INVALID_ARGUMENT = 0x80550003 | 0
  var SCE_NP_AUTH_ERROR_TICKET_PARAM_NOT_FOUND = 0x8055030f | 0
  var SCE_NP_AUTH_ERROR_INVALID_TICKET_VERSION = 0x80550310 | 0
  var SCE_NP_AUTH_ERROR_INVALID_ARGUMENT = 0x80550311 | 0
  var SCE_NP_AUTH_ERROR_UNKNOWN = 0x80550480 | 0
  var SCE_NP_MANAGER_ERROR_INVALID_ARGUMENT = 0x80550503 | 0
  var SCE_NP_MANAGER_ERROR_INVALID_TICKET_SIZE = 0x80550505 | 0
  var SCE_NP_UTIL_ERROR_PARSER_FAILED = 0x80550603 | 0

  var TICKET_VER_2_1 = 0x21010000
  var NUMBER_PARAMETERS = 12
  var PARAM_TYPE_NULL = 0
  var PARAM_TYPE_INT = 1
  var PARAM_TYPE_LONG = 2
  var PARAM_TYPE_STRING = 4
  var PARAM_TYPE_DATE = 7
  var PARAM_TYPE_STRING_ASCII = 8
  var SECTION_TYPE_BODY = 0x3000
  var SECTION_TYPE_FOOTER = 0x3002
  var SCENPTICKET_SIZE = 12 // version, size, u16 section type and size

  var PARENTAL_CONTROL_ENABLED = 1
  var STATUS_ACCOUNT_PARENTAL_CONTROL_ENABLED = 0x200

  var NP_SIGNIN_STATUS_NONE = 0
  var NP_SIGNIN_STATUS_SUCCESS = 1
  var NP_SIGNIN_STATUS_CANCELED = 2
  var NP_SIGNIN_STATUS_FAILED = 3

  // Of the sign in dialog.
  var npSigninState = NP_SIGNIN_STATUS_NONE
  var npSigninTimestamp = { tv_sec: 0, tv_usec: 0 }

  // SceNpAuthMemoryStat: size, maximum used, free.
  var npAuthMemStat = [0, 0, 0]

  var npParentalControl = PARENTAL_CONTROL_ENABLED
  var npUserAge = 24
  var npChatRestriction = 0
  var npMyLangList = [1033, 2057, 1036, 0]
  var npCountryCode = "us"
  var npRegionCode = "c9"
  var npOnlineId = "DummyOnlineId"
  var npServiceId = ""
  var npAvatarUrl = "http://DummyAvatarUrl"

  var npAuthEvents = [] // [id, result, argAddr]
  var npAuthHandlers = {} // id: { entryPoint, argument }

  function __NpInit() {
    npSigninState = NP_SIGNIN_STATUS_NONE
    npAuthMemStat = [0, 0, 0]
    npSigninTimestamp = { tv_sec: 0, tv_usec: 0 }
  }

  // Tickets are big endian. These add a parameter at ofs of buffer and return
  // its size. data is a string of bytes.
  function np_writeTicketParam(buffer, ofs, type, data, size) {
    var i
    size = size === undefined ? data.length : size
    buffer[ofs] = type >> 8
    buffer[ofs + 1] = type & 255
    buffer[ofs + 2] = size >> 8
    buffer[ofs + 3] = size & 255
    for (i = 0; i < size && i < data.length; i++) {
      buffer[ofs + 4 + i] = data.charCodeAt(i)
    }
    return size + 4
  }

  function np_writeU32(buffer, ofs, v) {
    buffer[ofs] = v >>> 24
    buffer[ofs + 1] = (v >>> 16) & 255
    buffer[ofs + 2] = (v >>> 8) & 255
    buffer[ofs + 3] = v & 255
  }

  function np_writeTicketU32Param(buffer, ofs, type, data) {
    np_writeTicketParam(buffer, ofs, type, "", 4)
    np_writeU32(buffer, ofs + 4, data)
    return 8
  }

  function np_writeTicketU64Param(buffer, ofs, type, hi, lo) {
    np_writeTicketParam(buffer, ofs, type, "", 8)
    np_writeU32(buffer, ofs + 4, hi)
    np_writeU32(buffer, ofs + 8, lo)
    return 12
  }

  // Called by the thread of sceNetApctl. Returns whether there was one.
  function NpAuthProcessEvents() {
    var args
    var handler
    if (npAuthEvents.length === 0) {
      return false
    }
    args = npAuthEvents.shift()
    handler = npAuthHandlers[args[0] - 1]
    if (handler) {
      hleEnqueueCall(handler.entryPoint, args)
    }
    return true
  }

  function sceNpInit() {
    // JS: PPSSPP takes the setting InfrastructureUsername; this is its default.
    // Without a name there is no ticket.
    npOnlineId =
      g_Config.sNickName !== "PPSSPP" && /^[A-Za-z0-9_-]{3,16}$/.test(g_Config.sNickName)
        ? g_Config.sNickName
        : ""
    return 0
  }

  function sceNpTerm() {
    npSigninState = NP_SIGNIN_STATUS_NONE
    return 0
  }

  function sceNpGetContentRatingFlag(parentalControlAddr, userAgeAddr) {
    if (
      !Memory_IsValid4AlignedAddress(parentalControlAddr) ||
      !Memory_IsValid4AlignedAddress(userAgeAddr)
    ) {
      return SCE_NP_ERROR_INVALID_ARGUMENT
    }
    Memory_Write_U32(npParentalControl, parentalControlAddr)
    Memory_Write_U32(npUserAge, userAgeAddr)
    return 0
  }

  function sceNpGetChatRestrictionFlag(flagAddr) {
    if (!Memory_IsValid4AlignedAddress(flagAddr)) {
      return SCE_NP_ERROR_INVALID_ARGUMENT
    }
    Memory_Write_U32(npChatRestriction, flagAddr)
    return 0
  }

  // SceNpOnlineId: char data[16], term, 3 bytes.
  function sceNpGetOnlineId(idPtr) {
    if (!Memory_IsValidRange(idPtr, 20)) {
      return SCE_NP_ERROR_INVALID_ARGUMENT
    }
    Memory_WriteString(idPtr, npOnlineId.slice(0, 16), 20)
    return 0
  }

  // SceNpId: SceNpOnlineId, 16 bytes.
  function sceNpGetNpId(idPtr) {
    if (!Memory_IsValidRange(idPtr, 36)) {
      return SCE_NP_ERROR_INVALID_ARGUMENT
    }
    Memory_WriteString(idPtr, npOnlineId.slice(0, 16), 36)
    return 0
  }

  function sceNpGetAccountRegion(countryCodePtr, regionCodePtr) {
    if (!Memory_IsValidRange(countryCodePtr, 4) || !Memory_IsValidRange(regionCodePtr, 4)) {
      return SCE_NP_ERROR_INVALID_ARGUMENT
    }
    Memory_WriteString(countryCodePtr, npCountryCode, 4)
    Memory_WriteString(regionCodePtr, npRegionCode, 4)
    return 0
  }

  function sceNpGetMyLanguages(langListPtr) {
    var i
    if (!Memory_IsValidRange(langListPtr, 16)) {
      return SCE_NP_ERROR_INVALID_ARGUMENT
    }
    for (i = 0; i < 4; i++) {
      net_Write_U32(npMyLangList[i], langListPtr + i * 4)
    }
    return 0
  }

  // SceNpUserInformation: SceNpId, char icon[128], 52 bytes.
  function sceNpGetUserProfile(profilePtr) {
    if (!Memory_IsValidRange(profilePtr, 216)) {
      return SCE_NP_ERROR_INVALID_ARGUMENT
    }
    Memory_WriteString(profilePtr, npOnlineId.slice(0, 16), 36)
    Memory_WriteString(profilePtr + 36, npAvatarUrl, 180)
    return 0
  }

  function Register_sceNp() {
    RegisterHLEModule("sceNp", [
      [0x857b47d3, sceNpInit, "sceNpInit", "i", ""],
      [0x37e1e274, sceNpTerm, "sceNpTerm", "i", ""],
      [0xbb069a87, sceNpGetContentRatingFlag, "sceNpGetContentRatingFlag", "i", "xx"],
      [0x1d60ae4b, sceNpGetChatRestrictionFlag, "sceNpGetChatRestrictionFlag", "i", "x"],
      [0x4b5c71c8, sceNpGetOnlineId, "sceNpGetOnlineId", "i", "x"],
      [0x633b5f71, sceNpGetNpId, "sceNpGetNpId", "i", "x"],
      [0x7e0864df, sceNpGetUserProfile, "sceNpGetUserProfile", "i", "x"],
      [0xa0be3c4b, sceNpGetAccountRegion, "sceNpGetAccountRegion", "i", "xx"],
      [0xcdcc21d3, sceNpGetMyLanguages, "sceNpGetMyLanguages", "i", "x"],
    ])
  }

  function sceNpAuthTerm() {
    return 0
  }

  function sceNpAuthInit(poolSize, stackSize, threadPrio) {
    npAuthMemStat = [poolSize - 0x20, 0x4050, poolSize - 0x20]
    npAuthEvents = []
    return 0
  }

  function sceNpAuthGetMemoryStat(memStatAddr) {
    var i
    if (!Memory_IsValidRange(memStatAddr, 12)) {
      return SCE_NP_AUTH_ERROR_INVALID_ARGUMENT
    }
    for (i = 0; i < 3; i++) {
      net_Write_U32(npAuthMemStat[i], memStatAddr + i * 4)
    }
    return 0
  }

  // struct SceNpAuthRequestParameter (36 bytes): size, u16 version[2],
  // serviceIdAddr, cookieAddr, cookieSize, entitlementIdAddr, consumedCount,
  // ticketCbAddr, cbArgAddr. The fields that a short one has not are zero.
  function sceNpAuthCreateStartRequest(paramAddr) {
    var size
    var retval = 0
    var callback
    var argument
    var id
    if (!Memory_IsValid4AlignedAddress(paramAddr)) {
      return SCE_NP_AUTH_ERROR_INVALID_ARGUMENT
    }
    size = Memory_Read_U32(paramAddr)
    if (size < 0 || !Memory_IsValid4AlignedRange(paramAddr, size)) {
      return SCE_NP_AUTH_ERROR_INVALID_ARGUMENT
    }
    npServiceId = (size >= 12 && net_GetString(Memory_Read_U32(paramAddr + 8))) || ""

    callback = size >= 32 ? Memory_Read_U32(paramAddr + 28) : 0
    argument = size >= 36 ? Memory_Read_U32(paramAddr + 32) : 0
    if (callback !== 0) {
      while (npAuthHandlers.hasOwnProperty(retval)) {
        retval++
      }
      for (id in npAuthHandlers) {
        if (npAuthHandlers.hasOwnProperty(id) && npAuthHandlers[id].entryPoint === callback) {
          retval = Number(id)
          break
        }
      }
      if (!npAuthHandlers.hasOwnProperty(retval) && Memory_IsValidAddress(callback)) {
        npAuthHandlers[retval] = { entryPoint: callback, argument: argument }
      }
      // Patapon 3 only aborts and destroys the request if its ID is over 0.
      retval++
      // The arguments of the callback: the ID, the length of the ticket and the
      // argument.
      npAuthEvents.push([retval, 248, argument])
    }
    return retval
  }

  // Used in the callback of sceNpAuthCreateStartRequest. The contents of the
  // ticket are from https://www.psdevwiki.com/ps3/X-I-5-Ticket
  function sceNpAuthGetTicket(requestId, bufferAddr, length) {
    var ticket = new Uint8Array(0xf0 + 8)
    var ofs = SCENPTICKET_SIZE
    var tv
    var now
    if (!Memory_IsValidAddress(bufferAddr)) {
      return SCE_NP_AUTH_ERROR_INVALID_ARGUMENT
    }
    if (npOnlineId === "") {
      ERROR_LOG("sceNet", "sceNpAuthGetTicket: no user name")
      return SCE_NP_AUTH_ERROR_UNKNOWN
    }

    np_writeU32(ticket, 0, TICKET_VER_2_1)
    np_writeU32(ticket, 4, 0xf0) // size excluding the header
    ofs += np_writeTicketParam(
      ticket,
      ofs,
      PARAM_TYPE_STRING_ASCII,
      "LGV;\x819J\"\xd8k\xc1Wqn\xfd\xb8\xabc\xccQ"
    )
    ofs += np_writeTicketU32Param(ticket, ofs, PARAM_TYPE_INT, 0x0100)
    tv = __RtcTimeOfDay()
    now = 1000 * tv.tv_sec + Math.floor(tv.tv_usec / 1000)
    ofs += np_writeTicketU64Param(ticket, ofs, PARAM_TYPE_DATE, hi32(now), lo32(now))
    now += 10 * 60 * 1000 // expires in 10 minutes
    ofs += np_writeTicketU64Param(ticket, ofs, PARAM_TYPE_DATE, hi32(now), lo32(now))
    ofs += np_writeTicketU64Param(ticket, ofs, PARAM_TYPE_LONG, 0x592e71c5, 0x46e86859)
    ofs += np_writeTicketParam(ticket, ofs, PARAM_TYPE_STRING, npOnlineId, 32)
    ofs += np_writeTicketParam(ticket, ofs, PARAM_TYPE_STRING_ASCII, npCountryCode, 4)
    ofs += np_writeTicketParam(ticket, ofs, PARAM_TYPE_STRING, npRegionCode, 4)
    ofs += np_writeTicketParam(ticket, ofs, PARAM_TYPE_STRING_ASCII, npServiceId, 24)
    ofs += np_writeTicketU32Param(
      ticket,
      ofs,
      PARAM_TYPE_INT,
      STATUS_ACCOUNT_PARENTAL_CONTROL_ENABLED | ((npUserAge & 0x7f) << 24)
    )
    ofs += np_writeTicketParam(ticket, ofs, PARAM_TYPE_NULL, "")
    ofs += np_writeTicketParam(ticket, ofs, PARAM_TYPE_NULL, "")
    np_writeU32(ticket, 8, (SECTION_TYPE_BODY << 16) | (ofs - SCENPTICKET_SIZE))
    np_writeU32(ticket, ofs, (SECTION_TYPE_FOOTER << 16) | 32)
    ofs += 4
    ofs += np_writeTicketParam(ticket, ofs, PARAM_TYPE_STRING_ASCII, "4\xcd<\xa9")
    np_writeTicketParam(
      ticket,
      ofs,
      PARAM_TYPE_STRING_ASCII,
      ":KBf\x92\xdak|\xb7L\xe8\xd9O+w\x15\x91\xb8\xa4\xa9"
    )

    // What fits is copied.
    if (!Memory_IsValidRange(bufferAddr, length)) {
      return SCE_NP_AUTH_ERROR_INVALID_ARGUMENT
    }
    Memory_Memset(bufferAddr, 0, length)
    Memory_MemcpyFrom(bufferAddr, ticket.subarray(0, Math.min(length, ticket.length)))
    return ticket.length
  }

  function sceNpAuthGetEntitlementById(
    ticketBufferAddr,
    ticketLength,
    entitlementIdAddr,
    arg4
  ) {
    return 1
  }

  function sceNpAuthAbortRequest(requestId) {
    var i
    for (i = npAuthEvents.length - 1; i >= 0; i--) {
      if (npAuthEvents[i][0] === requestId) {
        npAuthEvents.splice(i, 1)
      }
    }
    return 0
  }

  function sceNpAuthDestroyRequest(requestId) {
    delete npAuthHandlers[requestId - 1]
    return 0
  }

  function ReadTicketU16(addr) {
    return (Memory_Read_U8(addr) << 8) | Memory_Read_U8(addr + 1)
  }

  function ReadTicketU32(addr) {
    return (ReadTicketU16(addr) << 16) | ReadTicketU16(addr + 2)
  }

  var NP_PARAM_BUFFER_MAX_SIZE = 256

  // A NULL parameter leaves the output alone, any other clears it first, and a
  // type with no value (the unknown ones) leaves it clear. Numbers are read at
  // their full size whatever length the parameter gives.
  function WriteTicketParamValue(bufferPtr, type, valuePtr, length) {
    var readSize
    if (type === PARAM_TYPE_NULL) {
      return
    }
    Memory_Memset(bufferPtr, 0, NP_PARAM_BUFFER_MAX_SIZE)
    switch (type) {
      case PARAM_TYPE_INT:
      case 0x3011:
        readSize = 4
        break
      case PARAM_TYPE_LONG:
      case PARAM_TYPE_DATE:
        readSize = 8
        break
      case PARAM_TYPE_STRING:
      case PARAM_TYPE_STRING_ASCII:
        readSize = Math.min(length, NP_PARAM_BUFFER_MAX_SIZE - 1)
        break
      default:
        return
    }
    if (!Memory_IsValidRange(valuePtr, readSize)) {
      return
    }
    switch (type) {
      case PARAM_TYPE_INT:
        net_Write_U32(ReadTicketU32(valuePtr), bufferPtr)
        break
      case PARAM_TYPE_LONG:
      case PARAM_TYPE_DATE:
        net_Write_U32(ReadTicketU32(valuePtr + 4), bufferPtr)
        net_Write_U32(ReadTicketU32(valuePtr), bufferPtr + 4)
        break
      case 0x3011:
        // A big endian u16 and two bytes as they are.
        net_Write_U16(ReadTicketU16(valuePtr), bufferPtr)
        Memory_Memcpy(bufferPtr + 2, valuePtr + 2, 2)
        break
      default:
        Memory_Memcpy(bufferPtr, valuePtr, readSize)
        break
    }
  }

  // The type that each parameter has to have. The 11 is never found.
  var np_paramTypes = [
    PARAM_TYPE_STRING_ASCII,
    PARAM_TYPE_INT,
    PARAM_TYPE_DATE,
    PARAM_TYPE_DATE,
    PARAM_TYPE_LONG,
    PARAM_TYPE_STRING,
    PARAM_TYPE_STRING_ASCII,
    PARAM_TYPE_STRING,
    PARAM_TYPE_STRING_ASCII,
    PARAM_TYPE_INT,
    PARAM_TYPE_DATE,
  ]

  // Behaviour from pspautotests net/npauth/ticketparam.
  function sceNpAuthGetTicketParam(ticketBufPtr, ticketLen, paramNum, bufferPtr) {
    var version
    var major
    var minor
    var ticketEnd
    var inbuf
    var type
    var length
    var i
    if (!Memory_IsValidRange(bufferPtr, NP_PARAM_BUFFER_MAX_SIZE)) {
      return SCE_NP_MANAGER_ERROR_INVALID_ARGUMENT
    }
    // Cleared even when an error is returned.
    Memory_Memset(bufferPtr, 0, NP_PARAM_BUFFER_MAX_SIZE)
    if (ticketLen < 4 || ticketLen > 0x10000) {
      return SCE_NP_MANAGER_ERROR_INVALID_TICKET_SIZE
    }
    if (paramNum < 0 || paramNum >= NUMBER_PARAMETERS) {
      return SCE_NP_MANAGER_ERROR_INVALID_ARGUMENT
    }
    if (!Memory_IsValidRange(ticketBufPtr, ticketLen)) {
      return SCE_NP_MANAGER_ERROR_INVALID_ARGUMENT
    }

    // The major version is in the top nibble and the minor one in the next
    // byte: 2.1 and 3.0 are accepted.
    version = ReadTicketU32(ticketBufPtr)
    major = version >>> 28
    minor = (version >> 16) & 0xff
    if (!(major === 2 && minor === 1) && !(major === 3 && minor === 0)) {
      return SCE_NP_AUTH_ERROR_INVALID_TICKET_VERSION
    }
    if (paramNum === NUMBER_PARAMETERS - 1) {
      return SCE_NP_AUTH_ERROR_TICKET_PARAM_NOT_FOUND
    }
    if (
      ticketLen < SCENPTICKET_SIZE ||
      ReadTicketU16(ticketBufPtr + 8) !== SECTION_TYPE_BODY
    ) {
      return SCE_NP_UTIL_ERROR_PARSER_FAILED
    }

    // Every parameter up to the one asked for is written in turn, so a failure
    // leaves the last one in the buffer.
    ticketEnd = ticketBufPtr + ticketLen
    inbuf = ticketBufPtr + SCENPTICKET_SIZE
    for (i = 0; i <= paramNum; i++) {
      if (inbuf + 4 > ticketEnd) {
        return SCE_NP_UTIL_ERROR_PARSER_FAILED
      }
      type = ReadTicketU16(inbuf)
      length = ReadTicketU16(inbuf + 2)
      if (inbuf + 4 + length > ticketEnd) {
        return SCE_NP_UTIL_ERROR_PARSER_FAILED
      }
      WriteTicketParamValue(bufferPtr, type, inbuf + 4, length)
      if (type !== np_paramTypes[i]) {
        return SCE_NP_UTIL_ERROR_PARSER_FAILED
      }
      inbuf += 4 + length
    }
    return 0
  }

  // prettier-ignore
  function Register_sceNpAuth() {
    RegisterHLEModule("sceNpAuth", [
      [0x4ec1f667, sceNpAuthTerm, "sceNpAuthTerm", "i", ""],
      [0xa1de86f8, sceNpAuthInit, "sceNpAuthInit", "i", "xxx"],
      [0xf4531adc, sceNpAuthGetMemoryStat, "sceNpAuthGetMemoryStat", "i", "x"],
      [0xcd86a656, sceNpAuthCreateStartRequest, "sceNpAuthCreateStartRequest", "i", "x"],
      [0x3f1c1f70, sceNpAuthGetTicket, "sceNpAuthGetTicket", "i", "xxx"],
      [0x6900f084, sceNpAuthGetEntitlementById, "sceNpAuthGetEntitlementById", "i", "xxxx"],
      [0xd99455dd, sceNpAuthAbortRequest, "sceNpAuthAbortRequest", "i", "i"],
      [0x72bb0467, sceNpAuthDestroyRequest, "sceNpAuthDestroyRequest", "i", "i"],
      [0x5a3cb57a, sceNpAuthGetTicketParam, "sceNpAuthGetTicketParam", "i", "xiix"],
      [0x75fb0ae3, null, "sceNpAuthGetEntitlementIdList"],
    ])
  }

  // PPSSPP does not implement these: they return 0, or the ID 1.
  function np_unimpl() {
    return 0
  }

  function np_dummyId() {
    return 1
  }

  // prettier-ignore
  function Register_sceNpService() {
    RegisterHLEModule("sceNpService", [
      [0x00acfac3, np_unimpl, "sceNpServiceTerm", "i", ""],
      [0x0f8f5821, np_unimpl, "sceNpServiceInit", "i", "xxx"],
      [0x5494274b, np_dummyId, "sceNpLookupCreateTransactionCtx", "i", "x"],
      [0xa670d3a3, np_unimpl, "sceNpLookupDestroyTransactionCtx", "i", "i"],
      [0xc76f55ed, np_unimpl, "sceNpLookupTitleSmallStorage", "i", "ixxxx"],
      [0xbe22eea3, np_dummyId, "sceNpRosterCreateRequest", "i", "x"],
      [0x4e851b10, np_unimpl, "sceNpRosterGetFriendListEntry", "i", "ixxxxxx"],
      [0x5f5e32af, np_unimpl, "sceNpRosterAbort", "i", "i"],
      [0x66c64821, np_unimpl, "sceNpRosterDeleteRequest", "i", "i"],
      [0x506c318d, null, "sceNpRosterGetBlockListEntry"],
      [0x58251346, null, "sceNpRosterGetFriendListEntryCount"],
      [0x788f2b5e, null, "sceNpRosterAddFriendListEntry"],
      [0xa01443aa, null, "sceNpRosterGetBlockListEntryCount"],
      [0x250488f9, null, "sceNpServiceGetMemoryStat"],
      [0x4b4e4e71, null, "sceNpLookupAbortTransaction"],
    ])
  }

  function Register_sceNpCommerce2() {
    RegisterHLEModule("sceNpCommerce2", [
      [0x005b5f20, null, "sceNpCommerce2GetProductInfoStart"],
      [0x0e9956e3, null, "sceNpCommerce2Init"],
      [0x1888a9fe, null, "sceNpCommerce2DestroyReq"],
      [0x1c952dcb, null, "sceNpCommerce2GetGameProductInfo"],
      [0x2b25f6e9, null, "sceNpCommerce2CreateSessionStart"],
      [0x3371d5f1, null, "sceNpCommerce2GetProductInfoCreateReq"],
      [0x4ecd4503, null, "sceNpCommerce2CreateSessionCreateReq"],
      [0x590a3229, null, "sceNpCommerce2GetSessionInfo"],
      [0x6f1fe37f, null, "sceNpCommerce2CreateCtx"],
      [0xa5a34ea4, null, "sceNpCommerce2Term"],
      [0xaa4a1e3d, null, "sceNpCommerce2GetProductInfoGetResult"],
      [0xbc61ffc8, null, "sceNpCommerce2CreateSessionGetResult"],
      [0xc7f32242, null, "sceNpCommerce2AbortReq"],
      [0xf2278b90, null, "sceNpCommerce2GetGameSkuInfoFromGameProductInfo"],
      [0xf297ab9c, null, "sceNpCommerce2DestroyCtx"],
      [0xfc30c19e, null, "sceNpCommerce2InitGetProductInfoResult"],
    ])
  }

  // sceNetResolver.cpp
  var g_currentNetResolverId = 1
  var g_netResolvers = {} // the IDs that exist

  // Only decides what a second sceNetResolverInit returns: the other calls work
  // without it, and after Term too (pspautotests net/inet/offline). Outrun 2006
  // relies on that.
  var g_netResolverInitialized = false

  function sceNetResolverInit() {
    if (g_netResolverInitialized) {
      return 0x80000020 | 0
    }
    g_netResolverInitialized = true
    return 0
  }

  function __NetResolverShutdown() {
    g_netResolvers = {}
    g_netResolverInitialized = false
  }

  function sceNetResolverTerm() {
    __NetResolverShutdown()
    return 0
  }

  // Checked after the ID.
  function CheckNtoAArgs(hostnamePtr, inAddrPtr) {
    if (!Memory_IsValidAddress(hostnamePtr) || !Memory_IsValidRange(inAddrPtr, 4)) {
      return SCE_NET_RESOLVER_ERROR_INVALID_PTR
    }
    return Memory_Read_U8(hostnamePtr) === 0 ? 0x80410418 | 0 : 0
  }

  var RESOLVER_LOOKUP_US = 5000

  // JS: a page can not ask for the address of a name, so there are only those that
  // need no network.
  function NetResolver_StartNtoA(hostnamePtr, inAddrPtr) {
    var hostname = net_GetString(hostnamePtr)
    var addr = hostname === "localhost" ? 0x0100007f : InetParseAton(hostname)
    if (addr === null) {
      ERROR_LOG("sceNet", "DNS: no network for %s", hostname)
      return SCE_NET_RESOLVER_ERROR_INVALID_HOST
    }
    net_Write_U32(addr, inAddrPtr)
    return 0
  }

  function sceNetResolverStartNtoA(resolverId, hostnamePtr, inAddrPtr, timeout, retry) {
    var error
    if (!g_netResolvers.hasOwnProperty(resolverId)) {
      return SCE_NET_RESOLVER_ERROR_BAD_ID
    }
    error = CheckNtoAArgs(hostnamePtr, inAddrPtr)
    if (error) {
      return error
    }
    if (retry < 1 || NetResolver_StartNtoA(hostnamePtr, inAddrPtr) !== 0) {
      error = -1
    }
    return hleDelayResult(error, "resolver lookup", RESOLVER_LOOKUP_US)
  }

  function sceNetResolverStartNtoAAsync(
    resolverId,
    hostnamePtr,
    inAddrPtr,
    timeout,
    retry
  ) {
    if (!g_netResolvers.hasOwnProperty(resolverId)) {
      return SCE_NET_RESOLVER_ERROR_BAD_ID
    }
    return (
      CheckNtoAArgs(hostnamePtr, inAddrPtr) || NetResolver_StartNtoA(hostnamePtr, inAddrPtr)
    )
  }

  function sceNetResolverPollAsync(resolverId, unknown) {
    if (!g_netResolvers.hasOwnProperty(resolverId)) {
      return SCE_NET_RESOLVER_ERROR_BAD_ID
    }
    return Memory_IsValidRange(unknown, 4) ? 0 : 0x80410419 | 0
  }

  function sceNetResolverWaitAsync(resolverId, unknown) {
    return g_netResolvers.hasOwnProperty(resolverId) ? 0 : SCE_NET_RESOLVER_ERROR_BAD_ID
  }

  // PPSSPP does not implement these.
  function sceNetResolverStartAtoN() {
    return 0
  }

  function sceNetResolverCreate(resolverIdPtr, bufferPtr, bufferLen) {
    var id
    if (!Memory_IsValidRange(resolverIdPtr, 4) || !Memory_IsValidAddress(bufferPtr)) {
      return SCE_NET_RESOLVER_ERROR_INVALID_PTR
    }
    if (bufferLen < 1) {
      return SCE_NET_RESOLVER_ERROR_INVALID_BUFLEN
    }
    id = g_currentNetResolverId++
    g_netResolvers[id] = true
    net_Write_U32(id, resolverIdPtr)
    return 0
  }

  function sceNetResolverStop(resolverId) {
    return g_netResolvers.hasOwnProperty(resolverId)
      ? SCE_NET_RESOLVER_ERROR_ALREADY_STOPPED
      : SCE_NET_RESOLVER_ERROR_BAD_ID
  }

  function sceNetResolverDelete(resolverId) {
    if (!g_netResolvers.hasOwnProperty(resolverId)) {
      return SCE_NET_RESOLVER_ERROR_BAD_ID
    }
    delete g_netResolvers[resolverId]
    return 0
  }

  // prettier-ignore
  function Register_sceNetResolver() {
    RegisterHLEModule("sceNetResolver", [
      [0x224c5f44, sceNetResolverStartNtoA, "sceNetResolverStartNtoA", "i", "ixxii"],
      [0x244172af, sceNetResolverCreate, "sceNetResolverCreate", "i", "xxi"],
      [0x94523e09, sceNetResolverDelete, "sceNetResolverDelete", "i", "i"],
      [0xf3370e61, sceNetResolverInit, "sceNetResolverInit", "i", ""],
      [0x808f6063, sceNetResolverStop, "sceNetResolverStop", "i", "i"],
      [0x6138194a, sceNetResolverTerm, "sceNetResolverTerm", "i", ""],
      [0x629e2fb7, sceNetResolverStartAtoN, "sceNetResolverStartAtoN", "i", "ixxiii"],
      [0x14c17ef9, sceNetResolverStartNtoAAsync, "sceNetResolverStartNtoAAsync", "i", "ixxii"],
      [0xaac09184, sceNetResolverStartAtoN, "sceNetResolverStartAtoNAsync", "i", "ixxiii"],
      [0x12748eb9, sceNetResolverWaitAsync, "sceNetResolverWaitAsync", "i", "ix"],
      [0x4ee99358, sceNetResolverPollAsync, "sceNetResolverPollAsync", "i", "ix"],
    ])
  }

  // sceNetInet.cpp, with NetInetConstants.h
  //
  // JS: sceNetInetSocket checks its arguments and then fails, as in PPSSPP when
  // the computer gives no more sockets. So no descriptor is ever open, and the
  // calls that take one end in EBADF. What works without sockets is all here:
  // the addresses, errno, and sceNetInetSelect and sceNetInetPoll as a wait.
  var ERROR_NET_NO_SPACE = 0x80410001 | 0
  var ERROR_NET_NOT_ENOUGH_STACK = 0x80410005 | 0
  var ERROR_NET_CORE_INVALID_ARG = 0x80410103 | 0
  var ERROR_NET_CORE_THREAD_NOT_FOUND = 0x80410104 | 0
  var ERROR_INET_EBADF = 9
  var ERROR_INET_EFAULT = 14
  var ERROR_INET_EINVAL = 22
  var ERROR_INET_EMFILE = 24
  var ERROR_INET_ENOSPC = 28
  var ERROR_INET_EAFNOSUPPORT = 106
  var ERROR_INET_EPROTONOSUPPORT = 123
  var PSP_NET_INET_AF_INET = 2
  var PSP_NET_INET_SOCK_STREAM = 1
  var PSP_NET_INET_SOCK_DGRAM = 2
  var PSP_NET_INET_SOCK_RAW = 3
  var PSP_NET_INET_SOCK_PACKET = 10
  var PSP_NET_INET_IPPROTO_TCP = 6
  var PSP_NET_INET_IPPROTO_UDP = 17
  var PSP_NET_INET_FD_SETSIZE = 256
  var INET_POLLNVAL = 0x0020
  var SCENETINETFDSET_SIZE = 32
  var SCENETINETPOLLFD_SIZE = 8 // s32 fd, s16 events, s16 revents
  var MIN_VALID_INET_SOCKET = 1 // SocketManager

  // errno of each thread. It has none until its first call: then
  // sceNetInetGetErrno says so (pspautotests net/inet/errnothread).
  var g_inetLastErrno = {}

  // Roughly what the calls cost on a PSP (pspautotests net/inet/calls).
  var INET_BAD_SOCKET_US = 4
  var INET_CONVERT_US = 3
  var INET_SOCKOPT_US = 22

  function SetInetErrno(pspErrno) {
    g_inetLastErrno[__KernelGetCurThread()] = pspErrno
  }

  function InetThreadSeen() {
    var thread = __KernelGetCurThread()
    if (!g_inetLastErrno.hasOwnProperty(thread)) {
      g_inetLastErrno[thread] = 0
    }
  }

  function InetBadSocket() {
    hleEatMicro(INET_BAD_SOCKET_US)
    SetInetErrno(ERROR_INET_EBADF)
    return -1
  }

  // Every call but the address conversions first checks that the thread has
  // 0x1000 bytes of stack free (0xfe0 for socket()).
  function InetStackOk(needed) {
    var stackStart = __KernelGetCurThreadStackStart()
    return stackStart === 0 || (R[29] - stackStart) >>> 0 >= needed
  }

  function InetValidRange(ptr, size) {
    if (size === 0 || Memory_IsValidRange(ptr, size)) {
      return true
    }
    SetInetErrno(ERROR_INET_EFAULT)
    return false
  }

  var netInetInited = false

  // A thread that waits in select or poll, by its ID: { poll, args }. There is
  // nothing to look at meanwhile, so it only waits for its time.
  var g_inetWaits = {}
  var eventInetWaitPoll = -1
  // A wait with a time ends about 120 us after it, and lasts about 330 us at
  // least; one of 1 us does not wait.
  var INET_TIMEOUT_LATE_US = 120
  var INET_TIMEOUT_MIN_US = 330
  var INET_WAIT_ID = 0x494e4554

  function __NetInetInit() {
    g_inetWaits = {}
    eventInetWaitPoll = CoreTiming_RegisterEvent("NetInetWaitPoll", __NetInetWaitPoll)
  }

  function __NetInetShutdown() {
    if (!netInetInited) {
      return
    }
    netInetInited = false
    g_inetLastErrno = {}
  }

  function sceNetInetInit() {
    if (!InetStackOk(0x1000)) {
      return ERROR_NET_NOT_ENOUGH_STACK
    }
    if (netInetInited) {
      return SCE_NET_INET_ERROR_ALREADY_INITIALIZED
    }
    g_inetLastErrno = {}
    netInetInited = true
    return 0
  }

  function sceNetInetTerm() {
    if (!InetStackOk(0x1000)) {
      return ERROR_NET_NOT_ENOUGH_STACK
    }
    __NetInetShutdown()
    return 0
  }

  function sceNetInetGetErrno() {
    var thread = __KernelGetCurThread()
    if (!InetStackOk(0x1000)) {
      return ERROR_NET_NOT_ENOUGH_STACK
    }
    return g_inetLastErrno.hasOwnProperty(thread)
      ? g_inetLastErrno[thread]
      : ERROR_NET_NO_SPACE
  }

  // errno as an SCE error code, 0 staying 0.
  function sceNetInetGetPspError() {
    var lastErrno = sceNetInetGetErrno()
    if (lastErrno === ERROR_NET_NOT_ENOUGH_STACK || lastErrno === 0) {
      return lastErrno
    }
    return 0x80010000 | (lastErrno & 0xffff)
  }

  // The address parsers work like those of 4.4BSD (pspautotests net/inet/addr).
  // They stop at a space, so "1.2.3.4 " is accepted.

  // inet_aton(): one to four parts, each decimal, octal (leading 0) or hex (0x),
  // the last one filling the remaining bytes. Returns the address in network
  // byte order, or null.
  function InetParseAton(str) {
    var text = /^[^ \t\n\v\f\r]*/.exec(str)[0]
    var parts = text.split(".")
    var lastMax = [0xffffffff, 0xffffff, 0xffff, 0xff]
    var value = 0
    var part
    var i
    if (parts.length > 4) {
      return null
    }
    for (i = 0; i < parts.length; i++) {
      if (/^0x[0-9a-f]*$/i.test(parts[i])) {
        part = parseInt(parts[i].slice(2) || "0", 16)
      } else if (/^0[0-7]*$/.test(parts[i])) {
        part = parseInt(parts[i], 8)
      } else if (/^[1-9][0-9]*$/.test(parts[i])) {
        part = parseInt(parts[i], 10)
      } else {
        return null
      }
      // All but the last part are single bytes, and the last fills what is left.
      if (i < parts.length - 1) {
        if (part > 0xff) {
          return null
        }
        value |= part << (24 - 8 * i)
      } else {
        if (part > lastMax[i]) {
          return null
        }
        value |= part
      }
    }
    return net_htonl(value)
  }

  function net_htonl(v) {
    return (v << 24) | ((v & 0xff00) << 8) | ((v >>> 8) & 0xff00) | (v >>> 24)
  }

  // inet_pton() for AF_INET: four decimal bytes without leading zeros.
  function InetParsePton4(str) {
    var m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:[ \t\n\v\f\r]|$)/.exec(str)
    var value = 0
    var i
    if (!m) {
      return null
    }
    for (i = 0; i < 4; i++) {
      if (/^0\d/.test(m[i + 1]) || Number(m[i + 1]) > 255) {
        return null
      }
      value |= Number(m[i + 1]) << (8 * i)
    }
    return value
  }

  function sceNetInetInetPton(af, hostname, inAddrPtr) {
    var addr
    hleEatMicro(INET_CONVERT_US)
    if (af !== PSP_NET_INET_AF_INET) {
      SetInetErrno(ERROR_INET_EAFNOSUPPORT)
      return -1
    }
    if (!Memory_IsValidRange(inAddrPtr, 4)) {
      return 0
    }
    addr = hostname === null ? null : InetParsePton4(hostname)
    if (addr === null) {
      return 0
    }
    net_Write_U32(addr, inAddrPtr)
    return 1
  }

  function sceNetInetInetAton(hostname, inAddrPtr) {
    var addr
    hleEatMicro(INET_CONVERT_US)
    if (!Memory_IsValidRange(inAddrPtr, 4)) {
      return 0
    }
    addr = hostname === null ? null : InetParseAton(hostname)
    if (addr === null) {
      return 0
    }
    net_Write_U32(addr, inAddrPtr)
    return 1
  }

  // Returns dst, or 0 with errno.
  function sceNetInetInetNtop(af, srcInAddrPtr, dstBufPtr, bufsize) {
    var str
    hleEatMicro(INET_CONVERT_US)
    if (af !== PSP_NET_INET_AF_INET) {
      SetInetErrno(ERROR_INET_EAFNOSUPPORT)
      return 0
    }
    if (!Memory_IsValidRange(srcInAddrPtr, 4)) {
      return 0
    }
    str = [0, 1, 2, 3]
      .map(function (i) {
        return Memory_Read_U8(srcInAddrPtr + i)
      })
      .join(".")
    if (str.length + 1 > bufsize) {
      SetInetErrno(ERROR_INET_ENOSPC)
      return 0
    }
    if (!Memory_IsValidRange(dstBufPtr, str.length + 1)) {
      return 0
    }
    net_WriteBytes(dstBufPtr, str, str.length + 1)
    return dstBufPtr
  }

  function sceNetInetInetAddr(hostname) {
    var addr
    hleEatMicro(INET_CONVERT_US)
    addr = hostname === null ? null : InetParseAton(hostname)
    return addr === null ? -1 : addr
  }

  // The calls with a socket: none is open.
  function inet_badSocket() {
    if (!InetStackOk(0x1000)) {
      return -1
    }
    return InetBadSocket()
  }

  function sceNetInetGetpeername(socket, namePtr, namelenPtr) {
    if (!InetStackOk(0x1000)) {
      return -1
    }
    if (!Memory_IsValidAddress(namePtr) || !Memory_IsValidRange(namelenPtr, 4)) {
      SetInetErrno(ERROR_INET_EFAULT)
      return -1
    }
    return InetBadSocket()
  }

  function sceNetInetSetsockopt() {
    if (!InetStackOk(0x1000)) {
      return -1
    }
    hleEatMicro(INET_SOCKOPT_US)
    return InetBadSocket()
  }

  function sceNetInetSocketAbort() {
    if (!InetStackOk(0x1000)) {
      return ERROR_NET_NOT_ENOUGH_STACK
    }
    return InetBadSocket()
  }

  function sceNetInetSocket(domain, type, protocol) {
    var stream = type === PSP_NET_INET_SOCK_STREAM || type === PSP_NET_INET_SOCK_PACKET
    var typeOk =
      stream || type === PSP_NET_INET_SOCK_DGRAM || type === PSP_NET_INET_SOCK_RAW
    var protocolOk =
      protocol === 0 ||
      type === PSP_NET_INET_SOCK_RAW ||
      (stream && protocol === PSP_NET_INET_IPPROTO_TCP) ||
      (type === PSP_NET_INET_SOCK_DGRAM && protocol === PSP_NET_INET_IPPROTO_UDP)
    if (!InetStackOk(0xfe0)) {
      return -1
    }
    if (domain !== PSP_NET_INET_AF_INET || !typeOk || !protocolOk) {
      SetInetErrno(ERROR_INET_EPROTONOSUPPORT)
      return -1
    }
    SetInetErrno(ERROR_INET_EMFILE)
    ERROR_LOG("sceNet", "sceNetInetSocket: there is no network")
    return -1
  }

  // The result of a wait whose time ended: the sets are cleared. Poll has its
  // revents at 0 already.
  function InetWouldBlockResult(sets) {
    var i
    for (i = 0; i < sets.length; i++) {
      if (sets[i]) {
        Memory_Memset(sets[i], 0, SCENETINETFDSET_SIZE)
      }
    }
    return 0
  }

  // timeoutUs is below 0 to wait for ever. Returns whether the thread waits.
  function StartInetWait(sets, timeoutUs) {
    var threadID = __KernelGetCurThread()
    if (
      timeoutUs === 0 ||
      timeoutUs === 1 ||
      !__KernelIsDispatchEnabled() ||
      __IsInInterrupt()
    ) {
      return false
    }
    g_inetWaits[threadID] = sets
    if (timeoutUs > 0) {
      timeoutUs = Math.max(timeoutUs + INET_TIMEOUT_LATE_US, INET_TIMEOUT_MIN_US)
      CoreTiming_ScheduleEvent(usToCycles(timeoutUs), eventInetWaitPoll, threadID)
    }
    __KernelWaitCurThread(WAITTYPE_NET, INET_WAIT_ID, 0, 0, false, "inet wait")
    return true
  }

  function __NetInetWaitPoll(threadID, cyclesLate) {
    var sets = g_inetWaits[threadID]
    if (!sets) {
      return
    }
    delete g_inetWaits[threadID]
    if (__KernelGetWaitID(threadID, WAITTYPE_NET) !== INET_WAIT_ID) {
      return
    }
    __KernelResumeThreadFromWait(threadID, InetWouldBlockResult(sets))
    __KernelReSchedule("inet wait done")
  }

  // Worse than linear, as each socket costs more the further along the list.
  function InetPollUs(sockets, select) {
    return (select ? 15 : 10) + 3 * sockets + Math.floor((sockets * sockets) / 8)
  }

  function sceNetInetSelect(nfds, readfdsPtr, writefdsPtr, exceptfdsPtr, timeoutPtr) {
    var sets = [readfdsPtr, writefdsPtr, exceptfdsPtr]
    var sockets = 0
    var waitUs = -1
    var bits
    var fd
    var i
    if (!InetStackOk(0x1000)) {
      return -1
    }
    InetThreadSeen()
    for (i = 0; i < 3; i++) {
      if (sets[i] && !InetValidRange(sets[i], SCENETINETFDSET_SIZE)) {
        return -1
      }
    }
    if (timeoutPtr) {
      if (!InetValidRange(timeoutPtr, 8)) {
        return -1
      }
      waitUs = net_Read_U32(timeoutPtr + 4) >>> 0
      if (waitUs >= 1000000) {
        // Refused before looking at the sets (pspautotests net/inet/blocking).
        SetInetErrno(ERROR_INET_EINVAL)
        return -1
      }
      waitUs += (net_Read_U32(timeoutPtr) >>> 0) * 1000000
    }
    nfds = Math.min(nfds, PSP_NET_INET_FD_SETSIZE)
    for (fd = 0; fd < nfds; fd++) {
      bits = 0
      for (i = 0; i < 3; i++) {
        bits |= sets[i] ? Memory_Read_U8(sets[i] + (fd >> 3)) : 0
      }
      if (bits & (1 << (fd & 7))) {
        sockets++
        if (fd >= MIN_VALID_INET_SOCKET) {
          // Fails, leaving the sets alone (pspautotests net/inet/polledge).
          SetInetErrno(ERROR_INET_EBADF)
          hleEatMicro(InetPollUs(sockets, true))
          return -1
        }
      }
    }
    // Nothing to check: a select() used as a sleep.
    if (StartInetWait(sets, waitUs)) {
      return 0
    }
    hleEatMicro(InetPollUs(sockets, true))
    return InetWouldBlockResult(sets)
  }

  function sceNetInetPoll(fdsPtr, nfds, timeout) {
    var i
    if (!InetStackOk(0x1000)) {
      return -1
    }
    InetThreadSeen()
    nfds = Math.min(nfds, PSP_NET_INET_FD_SETSIZE)
    if (!InetValidRange(fdsPtr, nfds * SCENETINETPOLLFD_SIZE)) {
      return -1
    }
    for (i = 0; i < nfds; i++) {
      net_Write_U16(INET_POLLNVAL, fdsPtr + i * SCENETINETPOLLFD_SIZE + 6)
    }
    if (nfds === 0 && StartInetWait([], timeout < 0 ? -1 : timeout * 1000)) {
      return 0
    }
    hleEatMicro(InetPollUs(nfds, false))
    return nfds
  }

  // prettier-ignore
  function Register_sceNetInet() {
    RegisterHLEModule("sceNetInet", [
      [0x17943399, sceNetInetInit, "sceNetInetInit", "i", ""],
      [0x4cfe4e56, inet_badSocket, "sceNetInetShutdown", "i", "ii"],
      [0xa9ed66b9, sceNetInetTerm, "sceNetInetTerm", "i", ""],
      [0x8b7b220f, sceNetInetSocket, "sceNetInetSocket", "i", "iii"],
      [0x2fe71fe7, sceNetInetSetsockopt, "sceNetInetSetsockopt", "i", "iiixi"],
      [0x4a114c7c, inet_badSocket, "sceNetInetGetsockopt", "i", "iiixx"],
      [0x410b34aa, inet_badSocket, "sceNetInetConnect", "i", "ixi"],
      [0x805502dd, inet_badSocket, "sceNetInetCloseWithRST", "i", "i"],
      [0xd10a1a7a, inet_badSocket, "sceNetInetListen", "i", "ii"],
      [0xdb094e1b, inet_badSocket, "sceNetInetAccept", "i", "ixx"],
      [0xfaabb1dd, sceNetInetPoll, "sceNetInetPoll", "i", "xxi"],
      [0x5be8d595, sceNetInetSelect, "sceNetInetSelect", "i", "ixxxx"],
      [0x8d7284ea, inet_badSocket, "sceNetInetClose", "i", "i"],
      [0xcda85c99, inet_badSocket, "sceNetInetRecv", "i", "ixxx"],
      [0xc91142e4, inet_badSocket, "sceNetInetRecvfrom", "i", "ixiixx"],
      [0xeece61d2, inet_badSocket, "sceNetInetRecvmsg", "i", "ixi"],
      [0x7aa671bc, inet_badSocket, "sceNetInetSend", "i", "ixxx"],
      [0x05038fc7, inet_badSocket, "sceNetInetSendto", "i", "ixiixi"],
      [0x774e36f4, inet_badSocket, "sceNetInetSendmsg", "i", "ixi"],
      [0xfbabe411, sceNetInetGetErrno, "sceNetInetGetErrno", "i", ""],
      [0x1a33f9ae, inet_badSocket, "sceNetInetBind", "i", "ixi"],
      [0xb75d5b0a, sceNetInetInetAddr, "sceNetInetInetAddr", "x", "s"],
      [0x1bdf5d13, sceNetInetInetAton, "sceNetInetInetAton", "i", "sx"],
      [0xd0792666, sceNetInetInetNtop, "sceNetInetInetNtop", "x", "ixxx"],
      [0xe30b8c19, sceNetInetInetPton, "sceNetInetInetPton", "i", "isx"],
      [0x8ca3a97e, sceNetInetGetPspError, "sceNetInetGetPspError", "i", ""],
      [0xe247b6d6, sceNetInetGetpeername, "sceNetInetGetpeername", "i", "ixx"],
      [0x162e6fd5, sceNetInetGetpeername, "sceNetInetGetsockname", "i", "ixx"],
      [0x80a21abd, sceNetInetSocketAbort, "sceNetInetSocketAbort", "i", "i"],
      [0x39b0c7d3, null, "sceNetInetGetUdpcbstat"],
      [0xb3888ad4, null, "sceNetInetGetTcpcbstat"],
      [0x2d5868c0, null, "sceNetInetDelArp"],
      [0xccc18c45, null, "sceNetInetAddArp"],
    ])
  }

  // sceNet.cpp, with sceNetApctl.h and NetAdhocCommon.h
  //
  // JS: the events of a connection or a scan never happen, as both give
  // SCE_NET_APCTL_ERROR_WLAN_SWITCH_OFF: the only one left is the disconnection.
  var PSP_NET_APCTL_STATE_DISCONNECTED = 0
  var PSP_NET_APCTL_STATE_GETTING_IP = 3
  var PSP_NET_APCTL_STATE_GOT_IP = 4
  var PSP_NET_APCTL_EVENT_DISCONNECT_REQUEST = 5

  var MAX_APCTL_HANDLERS = 32
  var MAX_APCTL_GAME_HANDLERS = 2 // Through sceNetApctlAddHandler
  var APCTL_SCAN_SLOTS = 20
  var APCTL_DISCONNECT_DELAY_US = 500000

  var adhocDefaultDelay = 10000
  var adhocExtraDelay = 20000
  var adhocEventPollDelay = 100000
  var adhocEventDelay = 2000000

  var defaultNetConfigName = "NetConf"
  var defaultNetSSID = "Wifi" // The access point that PPSSPP makes up

  var g_netInited = false
  var g_netApctlInited = false
  var netApctlState = PSP_NET_APCTL_STATE_DISCONNECTED
  var netApctlInfo = null
  var netDropRate = 0
  var netDropDuration = 0
  var netPoolAddr = 0
  var netThread1Addr = 0
  var netThread2Addr = 0
  var netMallocStat = [0, 0, 0] // pool, maximum, free
  var apctlHandlers = {} // id: { entryPoint, argument }
  var apctlProdCodeAddr = 0
  var apctlThreadHackAddr = 0
  var apctlThreadID = 0
  var apctlStateEvent = -1
  var apctlEvents = [] // [oldState, newState, event, error]

  // The IDs of an object with numbers for names, in order.
  function net_ids(map) {
    return Object.keys(map)
      .map(Number)
      .sort(function (a, b) {
        return a - b
      })
  }

  function net_firstFreeId(map, id) {
    while (map.hasOwnProperty(id)) {
      id++
    }
    return id
  }

  // JS: the thread and the new state are in the user data of the event, that
  // here is an object.
  function __ApctlState(data, cyclesLate) {
    if (__KernelGetWaitID(data.thread, WAITTYPE_NET) !== data.uid) {
      return
    }
    netApctlState = data.newState
    __KernelResumeThreadFromWait(data.thread, 0)
  }

  // Changes the state after a delay and before the callback runs.
  function ScheduleApctlState(event, newState, usec, reason) {
    var uid = event + 1
    CoreTiming_ScheduleEvent(usToCycles(usec), apctlStateEvent, {
      thread: __KernelGetCurThread(),
      uid: uid,
      newState: newState,
    })
    __KernelWaitCurThread(WAITTYPE_NET, uid, newState, 0, false, reason)
  }

  function __NetApctlInit() {
    g_netApctlInited = false
    netApctlState = PSP_NET_APCTL_STATE_DISCONNECTED
    apctlStateEvent = CoreTiming_RegisterEvent("__ApctlState", __ApctlState)
    apctlHandlers = {}
    apctlEvents = []
    apctlThreadID = 0
    apctlProdCodeAddr = 0
    netApctlInfo = apctl_newInfo("", "", "")
  }

  function __ResetInitNetLib() {
    g_netInited = false
    netInetInited = false
    netMallocStat = [0, 0, 0]
  }

  // The code of a thread that calls one of our functions for ever.
  function __CreateHLELoop(sceFuncName, hleFuncName, tagName) {
    var addr = kernelMemory.Alloc(12, false, tagName)
    Memory_Write_U32(MIPS_MAKE_SYSCALL(sceFuncName, hleFuncName), addr)
    Memory_Write_U32(MIPS_MAKE_B(-2), addr + 4)
    Memory_Write_U32(0, addr + 8)
    return addr
  }

  function __NetCallbackInit() {
    dummyThreadHackAddr = __CreateHLELoop(
      "sceNetAdhoc",
      "__NetTriggerCallbacks",
      "dummythreadhack"
    )
    matchingThreadHackAddr = __CreateHLELoop(
      "sceNetAdhocMatching",
      "__NetMatchingCallbacks",
      "matchingThreadHack"
    )
    apctlThreadHackAddr = __CreateHLELoop(
      "sceNetApctl",
      "__NetApctlCallbacks",
      "apctlThreadHack"
    )
  }

  function __NetInit() {
    netPoolAddr = 0
    netThread1Addr = 0
    netThread2Addr = 0
    netDropRate = 0
    netDropDuration = 0
    __ResetInitNetLib()
    __NetApctlInit()
    __NetInetInit()
    __NetCallbackInit()
  }

  function __NetApctlShutdown() {
    if (apctlThreadHackAddr) {
      kernelMemory.Free(apctlThreadHackAddr)
      apctlThreadHackAddr = 0
    }
    apctlHandlers = {}
    apctlEvents = []
  }

  function __NetShutdown() {
    Net_Term()
    __NetResolverShutdown()
    __NetInetShutdown()
    __NetApctlShutdown()
    __ResetInitNetLib()
  }

  // The thread of apctl. It also runs the callbacks of sceNpAuth.
  function __NetApctlCallbacks() {
    var delayus = 10000
    var args
    var ids
    var handler
    var i
    hleSkipDeadbeef()
    if (NpAuthProcessEvents()) {
      delayus = adhocEventDelay + adhocExtraDelay
    }
    if (apctlEvents.length > 0) {
      // PSP_NET_APCTL_EVENT_DISCONNECT_REQUEST
      args = apctlEvents.shift()
      netApctlState = args[1]
      args[1] = PSP_NET_APCTL_STATE_DISCONNECTED
      ids = net_ids(apctlHandlers)
      for (i = 0; i < ids.length; i++) {
        handler = apctlHandlers[ids[i]]
        hleEnqueueCall(handler.entryPoint, args.concat(handler.argument))
      }
      ScheduleApctlState(
        args[2],
        args[1],
        APCTL_DISCONNECT_DELAY_US,
        "apctl callback state"
      )
      return
    }
    // Long enough for the previous callback to end.
    sceKernelDelayThread(delayus)
  }

  function net_AllocUser(size, fromTop, name) {
    var addr = userMemory.Alloc(size, fromTop, name)
    return addr === -1 ? 0 : addr
  }

  function net_FreeUser(addr) {
    if (addr !== 0) {
      userMemory.Free(addr)
    }
    return 0
  }

  // The game (GTA:VCS, Wipeout Pulse...) might not have ended the others before
  // sceNetTerm.
  function Net_Term() {
    NetAdhocctl_Term()
    NetAdhocMatching_Term()
    NetAdhoc_Term()
    NetApctl_Term()
    netPoolAddr = net_FreeUser(netPoolAddr)
    netThread1Addr = net_FreeUser(netThread1Addr)
    netThread2Addr = net_FreeUser(netThread2Addr)
    g_netInited = false
    return 0
  }

  function sceNetTerm() {
    var retval = Net_Term()
    hleEatMicro(209)
    return retval
  }

  // The size of the pool, and the priorities and stacks of two threads, which
  // PPSSPP does not make: it only takes their memory.
  function sceNetInit(poolSize, calloutPri, calloutStack, netinitPri, netinitStack) {
    if (g_netInited) {
      Net_Term()
    }
    if (poolSize === 0) {
      return SCE_KERNEL_ERROR_ILLEGAL_MEMSIZE
    }
    if (
      calloutPri < 0x08 ||
      calloutPri > 0x77 ||
      netinitPri < 0x08 ||
      netinitPri > 0x77
    ) {
      return SCE_KERNEL_ERROR_ILLEGAL_PRIORITY
    }

    netThread1Addr = net_AllocUser(4096, true, "netstack1")
    if (netThread1Addr === 0) {
      return SCE_KERNEL_ERROR_NO_MEMORY
    }
    netThread2Addr = net_AllocUser(4096, true, "netstack2")
    if (netThread2Addr === 0) {
      netThread1Addr = net_FreeUser(netThread1Addr)
      return SCE_KERNEL_ERROR_NO_MEMORY
    }
    netPoolAddr = net_AllocUser(poolSize, false, "netpool")
    if (netPoolAddr === 0) {
      netThread1Addr = net_FreeUser(netThread1Addr)
      netThread2Addr = net_FreeUser(netThread2Addr)
      return SCE_KERNEL_ERROR_NO_MEMORY
    }

    netMallocStat = [poolSize - 0x20, 0x4050, poolSize - 0x20]
    g_netInited = true
    return 0
  }

  // Both take any thread, also the current one or one that has ended
  // (pspautotests net/inet/offline).
  function sceNetFreeThreadinfo(thid) {
    return kernelObjects.Get(thid, SCE_KERNEL_TMID_Thread)
      ? 0
      : ERROR_NET_CORE_THREAD_NOT_FOUND
  }

  // The MAC address of the settings: 6 bytes.
  function GetEtherAddr() {
    var addr = new Uint8Array(6)
    var parts = String(g_Config.sMACAddress).split(":")
    var i
    if (!/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(g_Config.sMACAddress)) {
      ERROR_LOG("sceNet", "Error parsing mac address %s", g_Config.sMACAddress)
      return addr
    }
    for (i = 0; i < 6; i++) {
      addr[i] = parseInt(parts[i], 16)
    }
    return addr
  }

  function sceWlanGetEtherAddr(addrAddr) {
    if (!Memory_IsValidRange(addrAddr, 6)) {
      return SCE_KERNEL_ERROR_ILLEGAL_ADDR
    }
    Memory_MemcpyFrom(addrAddr, GetEtherAddr())
    return hleDelayResult(0, "get ether mac", 200)
  }

  // Reads from the 512 bytes of a key of the IdStorage. The only one is that of
  // the MAC address, 0x44, and the others give the error of idstorage.prx.
  function sceIdStorageLookup(key, offset, bufAddr, len) {
    var leaf = new Uint8Array(0x200)
    key &= 0xffff
    if (key > 0xffef) {
      return 0x80000100 | 0
    }
    if (offset >= 0x200 || offset + len > 0x200) {
      return 0x800001fe | 0
    }
    if (key !== 0x44) {
      return 0x80000108 | 0
    }
    if (!Memory_IsValidRange(bufAddr, len)) {
      return SCE_KERNEL_ERROR_ILLEGAL_ADDR
    }
    leaf.set(GetEtherAddr())
    Memory_MemcpyFrom(bufAddr, leaf.subarray(offset, offset + len))
    return 0
  }

  function sceNetGetLocalEtherAddr(addrAddr) {
    if (adhocctlCurrentMode === ADHOCCTL_MODE_NONE && !__NetApctlConnected()) {
      return 0x80410180 | 0
    }
    return sceWlanGetEtherAddr(addrAddr)
  }

  function sceWlanDevIsPowerOn() {
    return g_Config.bEnableWlan ? 1 : 0
  }

  function sceWlanGetSwitchState() {
    return g_Config.bEnableWlan ? 1 : 0
  }

  function sceNetEtherNtostr(macPtr, bufferPtr) {
    var parts = []
    var i
    // "xx:xx:xx:xx:xx:xx" and its 0.
    if (Memory_IsValidRange(bufferPtr, 18) && Memory_IsValidRange(macPtr, 6)) {
      for (i = 0; i < 6; i++) {
        parts.push(("0" + Memory_Read_U8(macPtr + i).toString(16)).slice(-2))
      }
      net_WriteBytes(bufferPtr, parts.join(":"), 18)
    }
  }

  function sceNetEtherStrton(bufferPtr, macPtr) {
    var buffer = net_GetString(bufferPtr)
    var pos = 0
    var hi
    var lo
    var i
    if (buffer === null || !Memory_IsValidRange(macPtr, 6)) {
      return
    }
    for (i = 0; i < 6 && pos < buffer.length; i++) {
      hi = parseInt(buffer.charAt(pos), 16) || 0
      lo = parseInt(buffer.charAt(pos + 1), 16) || 0
      Memory_Write_U8((hi << 4) | lo, macPtr + i)
      // One character of any kind goes between them.
      pos += 3
      if (pos > buffer.length) {
        break
      }
    }
  }

  function sceNetGetMallocStat(statPtr) {
    var i
    if (!Memory_IsValidRange(statPtr, 12)) {
      return ERROR_NET_CORE_INVALID_ARG
    }
    for (i = 0; i < 3; i++) {
      net_Write_U32(netMallocStat[i], statPtr + i * 4)
    }
    return 0
  }

  // SceNetApctlInfoInternal. sceUtilityGetNetParam reads it too.
  function apctl_newInfo(name, ssid, ip) {
    return {
      name: name,
      bssid: "",
      ssid: ssid,
      ssidLength: 0,
      securityType: 0,
      strength: 0,
      channel: 0,
      powerSave: 0,
      ip: ip,
      subNetMask: ip,
      gateway: ip,
      primaryDns: ip,
      secondaryDns: ip,
      useProxy: 0,
      proxyUrl: "",
      proxyPort: 0,
      eapType: 0,
      startBrowser: 0,
      wifisp: 0,
    }
  }

  // Driver 76 needs an IP with dots.
  function NetApctl_InitDefaultInfo() {
    netApctlInfo = apctl_newInfo(defaultNetConfigName + "1", defaultNetSSID, "0.0.0.0")
  }

  // The field that sceNetApctlGetInfo gives for a code (PSP_NET_APCTL_INFO_*) and
  // its size.
  var apctlInfoFields = [
    ["name", 64],
    ["bssid", 6],
    ["ssid", 32],
    ["ssidLength", 4],
    ["securityType", 4],
    ["strength", 1],
    ["channel", 1],
    ["powerSave", 1],
    ["ip", 16],
    ["subNetMask", 16],
    ["gateway", 16],
    ["primaryDns", 16],
    ["secondaryDns", 16],
    ["useProxy", 4],
    ["proxyUrl", 128],
    ["proxyPort", 2],
    ["eapType", 4],
    ["startBrowser", 4],
    ["wifisp", 4],
  ]

  function sceNetApctlInit(stackSize, initPriority) {
    if (g_netApctlInited) {
      return SCE_NET_APCTL_ERROR_ALREADY_INITIALIZED
    }
    apctlEvents = []
    netApctlState = PSP_NET_APCTL_STATE_DISCONNECTED
    NetApctl_InitDefaultInfo()

    apctlThreadID = __KernelCreateThread(
      "ApctlThread",
      __KernelGetCurThreadModuleId(),
      apctlThreadHackAddr,
      initPriority,
      stackSize,
      PSP_THREAD_ATTR_USER,
      0,
      true
    )
    if (apctlThreadID > 0) {
      __KernelStartThread(apctlThreadID, 0, 0)
    }

    // JS: PPSSPP keeps here the product of the game for its adhoc server. The
    // memory is taken as it does.
    net_FreeUser(apctlProdCodeAddr)
    apctlProdCodeAddr = net_AllocUser(SCENETADHOCCTLADHOCID_SIZE, false, "ApctlAdhocId")
    if (apctlProdCodeAddr !== 0) {
      Memory_Write_U32(1, apctlProdCodeAddr)
      Memory_WriteString(apctlProdCodeAddr + 4, g_paramSFO.GetDiscID().slice(0, 9), 12)
    }

    g_netApctlInited = true
    return 0
  }

  function NetApctl_Term() {
    if (g_netApctlInited) {
      sceNetAdhocctlTerm()
    }
    apctlProdCodeAddr = net_FreeUser(apctlProdCodeAddr)
    if (kernelObjects.Get(apctlThreadID, SCE_KERNEL_TMID_Thread)) {
      __KernelStopThread(
        apctlThreadID,
        SCE_KERNEL_ERROR_THREAD_TERMINATED,
        "ApctlThread stopped"
      )
      __KernelDeleteThread(
        apctlThreadID,
        SCE_KERNEL_ERROR_THREAD_TERMINATED,
        "ApctlThread deleted"
      )
    }
    apctlThreadID = 0
    apctlHandlers = {}
    g_netApctlInited = false
    netApctlState = PSP_NET_APCTL_STATE_DISCONNECTED
    return 0
  }

  function sceNetApctlTerm() {
    var retval = NetApctl_Term()
    hleEatMicro(adhocDefaultDelay)
    return retval
  }

  function sceNetApctlGetInfo(code, pInfoAddr) {
    var field = apctlInfoFields[code]
    var value
    var i
    if (!field) {
      return SCE_NET_APCTL_ERROR_INVALID_CODE
    }
    if (!Memory_IsValidRange(pInfoAddr, field[1])) {
      return -1
    }
    value = netApctlInfo[field[0]]
    if (typeof value === "string") {
      net_WriteBytes(pInfoAddr, value, field[1])
    } else {
      for (i = 0; i < field[1]; i++) {
        Memory_Write_U8((value >>> (8 * i)) & 255, pInfoAddr + i)
      }
    }
    return 0
  }

  function NetApctl_AddHandler(handlerPtr, handlerArg) {
    var retval = net_firstFreeId(apctlHandlers, 0)
    var ids = net_ids(apctlHandlers)
    var i
    for (i = 0; i < ids.length; i++) {
      if (apctlHandlers[ids[i]].entryPoint === handlerPtr) {
        ERROR_LOG("sceNet", "Existing Apctl handler(%x, %x)", handlerPtr, handlerArg)
        return retval
      }
    }
    if (Memory_IsValidAddress(handlerPtr)) {
      if (ids.length >= MAX_APCTL_HANDLERS) {
        return SCE_NET_ADHOCCTL_ERROR_TOO_MANY_HANDLERS
      }
      apctlHandlers[retval] = { entryPoint: handlerPtr, argument: handlerArg }
    }
    return retval
  }

  function sceNetApctlAddHandler(handlerPtr, handlerArg) {
    // A game gets two (pspautotests net/inet/offline).
    if (net_ids(apctlHandlers).length >= MAX_APCTL_GAME_HANDLERS) {
      return 0x80410a0f | 0
    }
    return NetApctl_AddHandler(handlerPtr, handlerArg)
  }

  function NetApctl_DelHandler(handlerID) {
    if (!apctlHandlers.hasOwnProperty(handlerID)) {
      return -1
    }
    delete apctlHandlers[handlerID]
    return 0
  }

  function sceNetApctlDelHandler(handlerID) {
    // An ID that cannot be of a handler and a free one give different errors.
    if (handlerID >= MAX_APCTL_GAME_HANDLERS) {
      return 0x80410a82 | 0
    }
    if (!apctlHandlers.hasOwnProperty(handlerID)) {
      return SCE_NET_APCTL_ERROR_INVALID_ID
    }
    return NetApctl_DelHandler(handlerID)
  }

  function sceNetApctlConnect(confId) {
    return SCE_NET_APCTL_ERROR_WLAN_SWITCH_OFF
  }

  function sceNetApctlDisconnect() {
    // Phantasy Star Portable 2 hangs if its handlers are not told. The state
    // stays as it is until the event.
    apctlEvents = [
      [netApctlState, netApctlState, PSP_NET_APCTL_EVENT_DISCONNECT_REQUEST, 0],
    ]
    return 0
  }

  function NetApctl_GetState() {
    return netApctlState
  }

  function __NetApctlConnected() {
    return netApctlState >= PSP_NET_APCTL_STATE_GOT_IP
  }

  function sceNetApctlGetState(pStateAddr) {
    // PES 2009 only calls sceNetApctlInit when this fails (pspautotests
    // net/adhoc/apctlinit).
    if (!g_netApctlInited) {
      return SCE_NET_APCTL_ERROR_NOT_INITIALIZED
    }
    if (!Memory_IsValid4AlignedAddress(pStateAddr)) {
      return SCE_NET_APCTL_ERROR_INVALID_IP
    }
    Memory_Write_U32(NetApctl_GetState(), pStateAddr)
    return 0
  }

  function sceNetApctlScanUser() {
    return SCE_NET_APCTL_ERROR_WLAN_SWITCH_OFF
  }

  // The results of a scan: there are none.
  function sceNetApctlGetBSSDescIDListUser(sizeAddr, bufAddr) {
    if (
      !Memory_IsValid4AlignedAddress(sizeAddr) ||
      (bufAddr !== 0 && !Memory_IsValidAddress(bufAddr))
    ) {
      return SCE_NET_APCTL_ERROR_INVALID_IP
    }
    Memory_Write_U32(0, sizeAddr)
    return 0
  }

  function sceNetApctlGetBSSDescEntryUser(entryId, infoId, resultAddr) {
    // BSSID, SSID, its length, channel, strength, security
    var sizes = [6, 33, 4, 1, 1, 4]
    if (resultAddr === 0) {
      return SCE_NET_APCTL_ERROR_INVALID_IP
    }
    if (entryId < 0 || entryId >= APCTL_SCAN_SLOTS) {
      return 0x80410a82 | 0
    }
    // The slot 0 is valid but empty (pspautotests net/inet/apscan).
    if (entryId > 0) {
      return SCE_NET_APCTL_ERROR_INVALID_ID
    }
    if (!Memory_IsValidRange(resultAddr, sizes[infoId] || 4)) {
      return -1
    }
    if (sizes[infoId] === undefined) {
      return SCE_NET_APCTL_ERROR_INVALID_CODE
    }
    Memory_Memset(resultAddr, 0, sizes[infoId])
    return 0
  }

  function sceNetApctl_lib2_69745F0A(handlerId) {
    return 0
  }

  // PPSSPP does not implement these.
  function net_upnpUnimpl() {
    return 0
  }

  function sceNetGetDropRate(dropRateAddr, dropDurationAddr) {
    if (Memory_IsValid4AlignedAddress(dropRateAddr)) {
      Memory_Write_U32(netDropRate, dropRateAddr)
    }
    if (Memory_IsValid4AlignedAddress(dropDurationAddr)) {
      Memory_Write_U32(netDropDuration, dropDurationAddr)
    }
    return 0
  }

  function sceNetSetDropRate(dropRate, dropDuration) {
    netDropRate = dropRate
    netDropDuration = dropDuration
    return 0
  }

  function Register_sceNet() {
    RegisterHLEModule("sceNet", [
      [0x39af39a6, sceNetInit, "sceNetInit", "i", "xxxxx"],
      [0x281928a9, sceNetTerm, "sceNetTerm", "x", ""],
      [0x89360950, sceNetEtherNtostr, "sceNetEtherNtostr", "v", "xx"],
      [0xd27961c9, sceNetEtherStrton, "sceNetEtherStrton", "v", "xx"],
      [0x0bf0a3ae, sceNetGetLocalEtherAddr, "sceNetGetLocalEtherAddr", "x", "x"],
      [0x50647530, sceNetFreeThreadinfo, "sceNetFreeThreadinfo", "i", "i"],
      [0xcc393e48, sceNetGetMallocStat, "sceNetGetMallocStat", "i", "p"],
      [0xad6844c6, sceNetFreeThreadinfo, "sceNetThreadAbort", "i", "i"],
    ])
  }

  // JS: ScanSSID2 and its results are those of ScanUser, as there are none.
  // prettier-ignore
  function Register_sceNetApctl() {
    RegisterHLEModule("sceNetApctl", [
      [0xcfb957c6, sceNetApctlConnect, "sceNetApctlConnect", "i", "i"],
      [0x24fe91a1, sceNetApctlDisconnect, "sceNetApctlDisconnect", "i", ""],
      [0x5deac81b, sceNetApctlGetState, "sceNetApctlGetState", "i", "x"],
      [0x8abadd51, sceNetApctlAddHandler, "sceNetApctlAddHandler", "x", "xx"],
      [0xe2f91f9b, sceNetApctlInit, "sceNetApctlInit", "i", "ii"],
      [0x5963991b, sceNetApctlDelHandler, "sceNetApctlDelHandler", "i", "x"],
      [0xb3edd0ec, sceNetApctlTerm, "sceNetApctlTerm", "i", ""],
      [0x2befdf23, sceNetApctlGetInfo, "sceNetApctlGetInfo", "i", "ix"],
      [0xa3e77e13, sceNetApctlScanUser, "sceNetApctlScanSSID2", "i", "x"],
      [0xe9b2e5e6, sceNetApctlScanUser, "sceNetApctlScanUser", "i", ""],
      [0xf25a5006, sceNetApctlGetBSSDescIDListUser, "sceNetApctlGetBSSDescIDList2", "i", "xx"],
      [0x2935c45b, sceNetApctlGetBSSDescEntryUser, "sceNetApctlGetBSSDescEntry2", "i", "iix"],
      [0x04776994, sceNetApctlGetBSSDescEntryUser, "sceNetApctlGetBSSDescEntryUser", "i", "iix"],
      [0x6bddcb8c, sceNetApctlGetBSSDescIDListUser, "sceNetApctlGetBSSDescIDListUser", "i", "xx"],
      [0x7cfab990, NetApctl_AddHandler, "sceNetApctlAddInternalHandler", "i", "xx"],
      [0xe11bafab, NetApctl_DelHandler, "sceNetApctlDelInternalHandler", "i", "x"],
      [0xa7bb73df, NetApctl_AddHandler, "sceNetApctlAddInternal03Handler", "i", "xx"],
      [0x6f5d2981, NetApctl_DelHandler, "sceNetApctlDelInternal03Handler", "i", "x"],
      [0x69745f0a, sceNetApctl_lib2_69745F0A, "sceNetApctl_lib2_69745F0A", "i", "i"],
      [0x4c19731f, sceNetApctlGetInfo, "sceNetApctl_lib2_4C19731F", "i", "ix"],
      [0xb3cf6849, sceNetApctlScanUser, "sceNetApctlScan", "i", ""],
      [0x0c7ffa5c, sceNetApctlGetBSSDescIDListUser, "sceNetApctlGetBSSDescIDList", "i", "xx"],
      [0x96beb231, sceNetApctlGetBSSDescEntryUser, "sceNetApctlGetBSSDescEntry", "i", "iix"],
      [0xc20a144c, sceNetApctlConnect, "sceNetApctl_lib2_C20A144C", "i", "ix"],
      // Of PPSSPP: the loop of the thread.
      [0x756e6f10, __NetApctlCallbacks, "__NetApctlCallbacks", "v", ""],
    ])
  }

  // prettier-ignore
  function Register_sceNetApctl_lib() {
    RegisterHLEModule("sceNetApctl_lib", [
      [0x7cfab990, NetApctl_AddHandler, "sceNetApctlAddInternalHandler", "i", "xx"],
      [0xe11bafab, NetApctl_DelHandler, "sceNetApctlDelInternalHandler", "i", "x"],
      [0xb3cf6849, sceNetApctlScanUser, "sceNetApctlScan", "i", ""],
      [0x0c7ffa5c, sceNetApctlGetBSSDescIDListUser, "sceNetApctlGetBSSDescIDList", "i", "xx"],
      [0x96beb231, sceNetApctlGetBSSDescEntryUser, "sceNetApctlGetBSSDescEntry", "i", "iix"],
    ])
  }

  function Register_sceWlanDrv() {
    RegisterHLEModule("sceWlanDrv", [
      [0xd7763699, sceWlanGetSwitchState, "sceWlanGetSwitchState", "x", ""],
      [0x0c622081, sceWlanGetEtherAddr, "sceWlanGetEtherAddr", "x", "x"],
      [0x93440b11, sceWlanDevIsPowerOn, "sceWlanDevIsPowerOn", "x", ""],
    ])
  }

  function Register_sceNetUpnp() {
    RegisterHLEModule("sceNetUpnp", [
      [0x27045362, net_upnpUnimpl, "sceNetUpnpGetNatInfo", "i", ""],
      [0x3432b2e5, net_upnpUnimpl, "sceNetUpnpStart", "i", ""],
      [0x3e32ed9e, net_upnpUnimpl, "sceNetUpnpStop", "i", ""],
      [0x540491ef, net_upnpUnimpl, "sceNetUpnpTerm", "i", ""],
      [0xe24220b5, net_upnpUnimpl, "sceNetUpnpInit", "i", "ii"],
    ])
  }

  function Register_sceNetIfhandle() {
    RegisterHLEModule("sceNetIfhandle", [
      [0xc80181a2, sceNetGetDropRate, "sceNetGetDropRate", "i", "pp"],
      [0xfd8585e1, sceNetSetDropRate, "sceNetSetDropRate", "i", "ii"],
    ])
  }

  function Register_sceIdStorage_driver() {
    RegisterHLEModule("sceIdStorage_driver", [
      [0x6fe062d1, sceIdStorageLookup, "sceIdStorageLookup", "x", "xxpx"],
    ])
  }

  // sceNetAdhoc.cpp, with proAdhoc.cpp and proAdhoc.h
  //
  // JS: as PPSSPP with the WLAN switch off. A PDP or PTP socket can not be made,
  // so that any socket ID is wrong; there are no peers and no groups, and the only
  // events of adhocctl are ERROR, DISCONNECT and those of sceNetAdhocDiscover.
  var GAMEMODE_UPDATE_INTERVAL = 12000
  var GAMEMODE_INIT_DELAY = 10000
  var GAMEMODE_WAITID = 0x2001 // To tell it from other IDs of WAITTYPE_NET

  var ADHOCCTL_GAMETYPE_1A = 1
  var ADHOCCTL_GAMETYPE_2A = 3

  var ADHOCCTL_MODE_NONE = -1
  var ADHOCCTL_MODE_GAMEMODE = 1

  var ADHOCCTL_EVENT_ERROR = 0
  var ADHOCCTL_EVENT_DISCONNECT = 2
  var ADHOCCTL_EVENT_DISCOVER = 5
  var ADHOCCTL_EVENT_WOL = 6
  var ADHOCCTL_EVENT_WOL_INTERRUPT = 7

  var ADHOCCTL_STATE_DISCONNECTED = 0
  var ADHOCCTL_STATE_CONNECTED = 1
  var ADHOCCTL_STATE_DISCOVER = 4
  var ADHOCCTL_STATE_WOL = 5

  var ADHOC_EV_INVALID = 0x0100

  var ADHOCCTL_NICKNAME_LEN = 128
  var ADHOCCTL_GAMEMODE_MAX_MEMBERS = 16
  var MAX_ADHOCCTL_HANDLERS = 4
  var SCENETADHOCCTLADHOCID_SIZE = 16 // type, 9 characters and 3 of padding

  // How long a call takes to send the request to the adhoc server.
  var ADHOCCTL_REQUEST_US = 30
  var ADHOCCTL_POLL_INTERVAL_US = 1000

  var netAdhocInited = false
  var netAdhocctlInited = false
  var netAdhocGameModeEntered = false
  var netAdhocEnterGameModeTimeout = 0
  var gameModeEnterTimeUs = 0
  var threadAdhocID = 0
  var dummyThreadHackAddr = 0
  var adhocctlState = ADHOCCTL_STATE_DISCONNECTED
  var adhocctlCurrentMode = ADHOCCTL_MODE_NONE
  var isAdhocctlBusy = false
  var adhocctlEvents = [] // [event, error]
  var adhocctlHandlers = {} // id: { entryPoint, argument }
  var adhocctlRequested = false // adhocctlRequests: only one can be waiting
  var adhocctlRequestTimeUs = 0
  var adhocctlDisconnectFromGameMode = false
  var adhocctlDeliveringError = 0
  // What sceNetAdhocDiscover put adhocctl to sleep in.
  var adhocctlSleepState = ADHOCCTL_STATE_DISCONNECTED
  // The handlers added through the kernel library: only they get DISCOVER.
  var adhocctlKernelHandlers = {}
  var adhocProductCode = new Uint8Array(SCENETADHOCCTLADHOCID_SIZE)
  var adhocctlNotifyEvent = -1
  var adhocctlStateEvent = -1
  var adhocctlPollEvent = -1
  var gameModeNotifyEvent = -1
  var masterGameModeMac = null // masterGameModeArea, when it has data
  var replicaGameModeAreas = [] // { id, mac }
  var gameModeMacs = [] // Members of the game mode, as text

  function adhoc_macString(addr) {
    return Array.prototype.join.call(Memory_GetBytes(addr, 6), ":")
  }

  function adhoc_localMac() {
    return Array.prototype.join.call(GetEtherAddr(), ":")
  }

  function __NetAdhocShutdown() {
    // Nothing can wait for it any more.
    CoreTiming_RemoveEvent(gameModeNotifyEvent)
    NetAdhocctl_Term()
    NetAdhoc_Term()
    if (dummyThreadHackAddr) {
      kernelMemory.Free(dummyThreadHackAddr)
      dummyThreadHackAddr = 0
    }
    if (matchingThreadHackAddr) {
      kernelMemory.Free(matchingThreadHackAddr)
      matchingThreadHackAddr = 0
    }
  }

  function deleteAllGMB() {
    masterGameModeMac = null
    replicaGameModeAreas = []
    gameModeMacs = []
  }

  // Resumes the thread only if it is still blocked in a call of the game mode.
  function ResumeGameModeWait(threadID, useWaitValue, result) {
    if (__KernelGetWaitID(threadID, WAITTYPE_NET) !== GAMEMODE_WAITID) {
      return
    }
    if (useWaitValue) {
      result = __KernelGetWaitValue(threadID)
    }
    __KernelResumeThreadFromWait(threadID, result)
  }

  // JS: PPSSPP makes here the socket of the game mode once there are the master
  // and all the replicas, which without WLAN gives -1 and ends the wait.
  function __GameModeNotify(threadID, cyclesLate) {
    if (netAdhocGameModeEntered && masterGameModeMac !== null) {
      if (replicaGameModeAreas.length === gameModeMacs.length - 1) {
        ResumeGameModeWait(threadID, false, -1)
        return
      }
      CoreTiming_ScheduleEvent(
        usToCycles(GAMEMODE_UPDATE_INTERVAL) - cyclesLate,
        gameModeNotifyEvent,
        threadID
      )
      return
    }
    ResumeGameModeWait(threadID, true, 0)
  }

  // friendFinderPoll. JS: without a server it only has to look at the time that
  // the game gave to enter the game mode, so it runs only then.
  function __AdhocctlPoll(userdata, cyclesLate) {
    if (!netAdhocctlInited || !netAdhocGameModeEntered) {
      return
    }
    if (
      isAdhocctlBusy &&
      adhocctlState === ADHOCCTL_STATE_DISCONNECTED &&
      adhocctlCurrentMode === ADHOCCTL_MODE_GAMEMODE &&
      CoreTiming_GetGlobalTimeUs() - gameModeEnterTimeUs > netAdhocEnterGameModeTimeout
    ) {
      netAdhocGameModeEntered = false
      // NetAdhocctl_GameModeTimedOut
      adhocctlCurrentMode = ADHOCCTL_MODE_NONE
      isAdhocctlBusy = false
      notifyAdhocctlHandlers(ADHOCCTL_EVENT_ERROR, SCE_NET_ADHOCCTL_ERROR_TIMEOUT)
      return
    }
    CoreTiming_ScheduleEvent(
      usToCycles(ADHOCCTL_POLL_INTERVAL_US) - cyclesLate,
      adhocctlPollEvent,
      0
    )
  }

  function __AdhocctlNotify(threadID, cyclesLate) {
    if (__KernelGetWaitID(threadID, WAITTYPE_NET) === 0) {
      return
    }
    if (!adhocctlRequested) {
      __KernelResumeThreadFromWait(threadID, SCE_NET_ADHOCCTL_ERROR_BUSY)
      return
    }
    __KernelResumeThreadFromWait(threadID, SCE_NET_ADHOCCTL_ERROR_WLAN_SWITCH_OFF)
    adhocctlRequested = false
  }

  function __AdhocctlState(data, cyclesLate) {
    if (__KernelGetWaitID(data.thread, WAITTYPE_NET) === 0) {
      return
    }
    adhocctlState = __KernelGetWaitValue(data.thread)
    NetAdhocDiscover_OnAdhocctlEvent(data.event, adhocctlDeliveringError)
    if (net_ids(adhocctlHandlers).length === 0) {
      isAdhocctlBusy = false
    }
    __KernelResumeThreadFromWait(data.thread, 0)
  }

  // Used to block while a request goes out to the adhoc server.
  function WaitBlockingAdhocctlSocket(usec, reason) {
    if (adhocctlRequested) {
      return SCE_NET_ADHOCCTL_ERROR_BUSY
    }
    adhocctlRequestTimeUs = CoreTiming_GetGlobalTimeUs()
    adhocctlRequested = true
    CoreTiming_ScheduleEvent(usToCycles(usec), adhocctlNotifyEvent, __KernelGetCurThread())
    __KernelWaitCurThread(WAITTYPE_NET, 1, 0, 0, false, reason)
    // The result comes with the event.
    return 0
  }

  // Changes the state after a delay and before the callback runs.
  function ScheduleAdhocctlState(event, newState, usec, reason) {
    CoreTiming_ScheduleEvent(usToCycles(usec), adhocctlStateEvent, {
      thread: __KernelGetCurThread(),
      event: event,
    })
    __KernelWaitCurThread(WAITTYPE_NET, event + 1, newState, 0, false, reason)
  }

  function StartGameModeScheduler() {
    if (CoreTiming_IsScheduled(gameModeNotifyEvent)) {
      return -1
    }
    CoreTiming_ScheduleEvent(
      usToCycles(GAMEMODE_INIT_DELAY),
      gameModeNotifyEvent,
      __KernelGetCurThread()
    )
    return 0
  }

  function notifyAdhocctlHandlers(flag, error) {
    adhocctlEvents.push([flag, error])
  }

  // How long is left for an event to come as on a PSP (pspautotests
  // net/adhoc/timing). JS: of the events with a delay there is only DISCONNECT.
  function RemainingEventDelayUs() {
    var left =
      adhocctlRequestTimeUs +
      (adhocctlDisconnectFromGameMode ? 650000 : 105000) -
      CoreTiming_GetGlobalTimeUs()
    return left > 0 ? left : 0
  }

  function __NetAdhocInit() {
    netAdhocInited = false
    netAdhocctlInited = false
    netAdhocGameModeEntered = false
    threadAdhocID = 0
    adhocctlState = ADHOCCTL_STATE_DISCONNECTED
    adhocctlCurrentMode = ADHOCCTL_MODE_NONE
    isAdhocctlBusy = false
    adhocctlEvents = []
    adhocctlHandlers = {}
    adhocctlKernelHandlers = {}
    adhocctlRequested = false
    adhocctlSleepState = ADHOCCTL_STATE_DISCONNECTED
    discoverStep = DiscoverStep_None
    deleteAllGMB()
    adhocctlNotifyEvent = CoreTiming_RegisterEvent("__AdhocctlNotify", __AdhocctlNotify)
    gameModeNotifyEvent = CoreTiming_RegisterEvent("__GameModeNotify", __GameModeNotify)
    adhocctlStateEvent = CoreTiming_RegisterEvent("__AdhocctlState", __AdhocctlState)
    adhocctlPollEvent = CoreTiming_RegisterEvent("__AdhocctlPoll", __AdhocctlPoll)
  }

  function sceNetAdhocInit() {
    if (netAdhocInited) {
      return SCE_NET_ADHOC_ERROR_ALREADY_INITIALIZED
    }
    netAdhocInited = true
    isAdhocctlBusy = false
    NetAdhocGameMode_DeleteMaster()
    deleteAllGMB()
    return 0
  }

  function sceNetAdhocctlInit(stackSize, prio, productAddr) {
    var type
    if (netAdhocctlInited) {
      return SCE_NET_ADHOCCTL_ERROR_ALREADY_INITIALIZED
    }
    // In this order on a PSP (pspautotests net/adhoc/adhocctl).
    if (stackSize < 0xc00) {
      return SCE_NET_ADHOCCTL_ERROR_STACKSIZE_TOO_SHORT
    }
    if (prio < 0x01 || prio > 0x7e) {
      return SCE_KERNEL_ERROR_ILLEGAL_PRIORITY
    }
    if (!Memory_IsValidRange(productAddr, SCENETADHOCCTLADHOCID_SIZE)) {
      return SCE_NET_ADHOCCTL_ERROR_INVALID_ARG
    }
    type = net_Read_U32(productAddr) | 0
    if (type < 0 || type > 2) {
      return SCE_NET_ADHOCCTL_ERROR_INVALID_ARG
    }
    adhocProductCode.set(Memory_GetBytes(productAddr, SCENETADHOCCTLADHOCID_SIZE))

    adhocctlEvents = []
    netAdhocctlInited = true

    // The thread that runs the callbacks.
    threadAdhocID = __KernelCreateThread(
      "AdhocThread",
      __KernelGetCurThreadModuleId(),
      dummyThreadHackAddr,
      prio,
      stackSize,
      PSP_THREAD_ATTR_USER,
      0,
      true
    )
    if (threadAdhocID > 0) {
      __KernelStartThread(threadAdhocID, 0, 0)
    }
    hleEatMicro(adhocDefaultDelay)
    return 0
  }

  function NetAdhocctl_GetState() {
    return adhocctlState
  }

  function sceNetAdhocctlGetState(ptrToStatus) {
    if (!netAdhocctlInited) {
      return SCE_NET_ADHOCCTL_ERROR_NOT_INITIALIZED
    }
    if (!Memory_IsValidAddress(ptrToStatus)) {
      return SCE_NET_ADHOCCTL_ERROR_INVALID_ARG
    }
    net_Write_U32(NetAdhocctl_GetState(), ptrToStatus)
    return 0
  }

  // The calls that need the WLAN to be on do nothing without it: PdpCreate, PdpSend,
  // PdpRecv, PtpOpen, PtpListen, PtpAccept, PtpConnect, Scan, Create, Connect, Join,
  // GetPeerInfo, GetPeerList and most of those of sceNetAdhocMatching.
  function adhoc_WlanOff() {
    return -1
  }

  function sceNetAdhocctlGetParameter(paramAddr) {
    return SCE_NET_ADHOCCTL_ERROR_DISCONNECTED
  }

  function sceNetAdhocSetSocketAlert(id, flag) {
    return hleDelayResult(
      SCE_NET_ADHOC_ERROR_INVALID_SOCKET_ID,
      "set socket alert delay",
      1000
    )
  }

  function sceNetAdhocPollSocket(socketStructAddr, count, timeout, nonblock) {
    if (!netAdhocInited) {
      return SCE_NET_ADHOC_ERROR_NOT_INITIALIZED
    }
    if (count <= 0 || !Memory_IsValidRange(socketStructAddr, count * 12)) {
      return SCE_NET_ADHOC_ERROR_INVALID_ARG
    }
    // A PSP puts it in the first entry, whichever one is wrong.
    net_Write_U32(ADHOC_EV_INVALID, socketStructAddr + 8)
    return SCE_NET_ADHOC_ERROR_INVALID_SOCKET_ID
  }

  // Of PDP and PTP: the flag has to be 0.
  function sceNetAdhocPdpDelete(id, flag) {
    if (flag !== 0) {
      return SCE_NET_ADHOC_ERROR_INVALID_ARG
    }
    return adhoc_InvalidSocket()
  }

  function adhoc_InvalidSocket() {
    return netAdhocInited
      ? SCE_NET_ADHOC_ERROR_INVALID_SOCKET_ID
      : SCE_NET_ADHOC_ERROR_NOT_INITIALIZED
  }

  function sceNetAdhocctlGetAdhocId(productStructAddr) {
    if (!netAdhocctlInited) {
      return SCE_NET_ADHOCCTL_ERROR_NOT_INITIALIZED
    }
    if (!Memory_IsValidRange(productStructAddr, SCENETADHOCCTLADHOCID_SIZE)) {
      return SCE_NET_ADHOCCTL_ERROR_INVALID_ARG
    }
    Memory_MemcpyFrom(productStructAddr, adhocProductCode)
    return 0
  }

  function sceNetAdhocctlGetScanInfo(sizeAddr, bufAddr) {
    return 0
  }

  // A PSP takes four, and the same one again counts as another (pspautotests
  // net/adhoc/adhocctl).
  function sceNetAdhocctlAddHandler(handlerPtr, handlerArg) {
    var retval
    if (!netAdhocctlInited) {
      return SCE_NET_ADHOCCTL_ERROR_NOT_INITIALIZED
    }
    if (!Memory_IsValidAddress(handlerPtr)) {
      return SCE_NET_ADHOCCTL_ERROR_INVALID_ARG
    }
    if (net_ids(adhocctlHandlers).length >= MAX_ADHOCCTL_HANDLERS) {
      return SCE_NET_ADHOCCTL_ERROR_TOO_MANY_HANDLERS
    }
    retval = net_firstFreeId(adhocctlHandlers, 0)
    adhocctlHandlers[retval] = { entryPoint: handlerPtr, argument: handlerArg }
    return retval
  }

  function NetAdhocctl_Disconnect(fromGameMode) {
    if (!netAdhocctlInited) {
      return SCE_NET_ADHOCCTL_ERROR_NOT_INITIALIZED
    }
    // A request on its way, an entry in the game mode that goes on, or another
    // Disconnect whose event has not come.
    if (
      isAdhocctlBusy &&
      (CoreTiming_IsScheduled(adhocctlNotifyEvent) ||
        (adhocctlState === ADHOCCTL_STATE_DISCONNECTED) !==
          (adhocctlCurrentMode === ADHOCCTL_MODE_NONE))
    ) {
      return SCE_NET_ADHOCCTL_ERROR_BUSY
    }
    adhocctlRequestTimeUs = CoreTiming_GetGlobalTimeUs()
    adhocctlDisconnectFromGameMode = fromGameMode
    if (adhocctlState !== ADHOCCTL_STATE_DISCONNECTED) {
      isAdhocctlBusy = true
    }
    adhocctlCurrentMode = ADHOCCTL_MODE_NONE
    // Also when it was not connected: God Eater freezes without it.
    notifyAdhocctlHandlers(ADHOCCTL_EVENT_DISCONNECT, 0)
    return 0
  }

  function sceNetAdhocctlDisconnect() {
    return NetAdhocctl_Disconnect(false)
  }

  function sceNetAdhocctlDelHandler(handlerID) {
    if (!netAdhocctlInited) {
      return SCE_NET_ADHOCCTL_ERROR_NOT_INITIALIZED
    }
    if (!adhocctlHandlers.hasOwnProperty(handlerID)) {
      return SCE_NET_ADHOCCTL_ERROR_ID_NOT_FOUND
    }
    delete adhocctlHandlers[handlerID]
    delete adhocctlKernelHandlers[handlerID]
    return 0
  }

  function NetAdhocctl_Term() {
    if (netAdhocctlInited) {
      if (adhocctlState !== ADHOCCTL_STATE_DISCONNECTED) {
        if (netAdhocGameModeEntered) {
          NetAdhocctl_ExitGameMode()
        } else {
          NetAdhocctl_Disconnect(false)
        }
      }
      NetAdhocGameMode_DeleteMaster()
      deleteAllGMB()
      adhocctlHandlers = {}
      // The objects of the kernel may be gone already in a shutdown.
      if (kernelObjects.Get(threadAdhocID, SCE_KERNEL_TMID_Thread)) {
        __KernelStopThread(
          threadAdhocID,
          SCE_KERNEL_ERROR_THREAD_TERMINATED,
          "AdhocThread stopped"
        )
        __KernelDeleteThread(
          threadAdhocID,
          SCE_KERNEL_ERROR_THREAD_TERMINATED,
          "AdhocThread deleted"
        )
      }
      threadAdhocID = 0
      adhocctlState = ADHOCCTL_STATE_DISCONNECTED
      adhocctlCurrentMode = ADHOCCTL_MODE_NONE
      isAdhocctlBusy = false
      netAdhocctlInited = false
    }
    return 0
  }

  function sceNetAdhocctlTerm() {
    var retval = NetAdhocctl_Term()
    hleEatMicro(154)
    return retval
  }

  function sceNetAdhocctlGetNameByAddr(macAddr, nameAddr) {
    if (!netAdhocctlInited) {
      return SCE_NET_ADHOCCTL_ERROR_NOT_INITIALIZED
    }
    if (
      !Memory_IsValidAddress(macAddr) ||
      !Memory_IsValidRange(nameAddr, ADHOCCTL_NICKNAME_LEN)
    ) {
      return SCE_NET_ADHOCCTL_ERROR_INVALID_ARG
    }
    return SCE_NET_ADHOC_ERROR_NO_ENTRY
  }

  // JS: only the game mode and sceNetAdhocDiscover come here without the WLAN,
  // when the state can not be connected.
  function NetAdhocctl_Create(groupName) {
    if (!netAdhocctlInited) {
      return SCE_NET_ADHOCCTL_ERROR_NOT_INITIALIZED
    }
    if (!/^[0-9A-Za-z]*$/.test(groupName.slice(0, 8))) {
      return SCE_NET_ADHOCCTL_ERROR_INVALID_ARG
    }
    if (adhocctlState !== ADHOCCTL_STATE_DISCONNECTED || isAdhocctlBusy) {
      return SCE_NET_ADHOCCTL_ERROR_BUSY
    }
    isAdhocctlBusy = true
    return WaitBlockingAdhocctlSocket(ADHOCCTL_REQUEST_US, "adhocctl connect")
  }

  // For sceUtilityNetconf.
  function sceNetAdhocctlCreate(groupName) {
    return adhoc_WlanOff()
  }

  function sceNetAdhocctlConnect(groupName) {
    return adhoc_WlanOff()
  }

  function adhoc_enterGameMode(groupName, timeout) {
    adhocctlCurrentMode = ADHOCCTL_MODE_GAMEMODE
    netAdhocGameModeEntered = true
    netAdhocEnterGameModeTimeout = timeout | 0
    gameModeEnterTimeUs = CoreTiming_GetGlobalTimeUs()
    if (!CoreTiming_IsScheduled(adhocctlPollEvent)) {
      CoreTiming_ScheduleEvent(usToCycles(ADHOCCTL_POLL_INTERVAL_US), adhocctlPollEvent, 0)
    }
    return NetAdhocctl_Create(groupName)
  }

  function sceNetAdhocctlCreateEnterGameMode(
    groupNameAddr,
    game_type,
    num_members,
    membersAddr,
    timeout,
    flag
  ) {
    var groupName = net_GetString(groupNameAddr)
    if (!netAdhocctlInited) {
      return SCE_NET_ADHOCCTL_ERROR_NOT_INITIALIZED
    }
    if (
      groupName === null ||
      game_type < ADHOCCTL_GAMETYPE_1A ||
      game_type > ADHOCCTL_GAMETYPE_2A ||
      num_members < 2 ||
      num_members > 16 ||
      (game_type === ADHOCCTL_GAMETYPE_1A && num_members > 4) ||
      !Memory_IsValidRange(membersAddr, num_members * 6)
    ) {
      return SCE_NET_ADHOCCTL_ERROR_INVALID_ARG
    }
    // The first member has to be this console: if not, it is told to the handlers.
    if (adhoc_macString(membersAddr) !== adhoc_localMac()) {
      notifyAdhocctlHandlers(ADHOCCTL_EVENT_ERROR, SCE_NET_ADHOC_ERROR_INVALID_ADDR)
      return 0
    }
    deleteAllGMB()
    gameModeMacs.push(adhoc_localMac())
    return adhoc_enterGameMode(groupName, timeout)
  }

  function sceNetAdhocctlJoinEnterGameMode(groupNameAddr, hostMacAddr, timeout, flag) {
    var groupName = net_GetString(groupNameAddr)
    if (!netAdhocctlInited) {
      return SCE_NET_ADHOCCTL_ERROR_NOT_INITIALIZED
    }
    if (groupName === null || !Memory_IsValidRange(hostMacAddr, 6)) {
      return SCE_NET_ADHOCCTL_ERROR_INVALID_ARG
    }
    deleteAllGMB()
    gameModeMacs.push(adhoc_macString(hostMacAddr))
    return adhoc_enterGameMode(groupName, timeout)
  }

  function sceNetAdhocctlCreateEnterGameModeMin(
    groupNameAddr,
    game_type,
    min_members,
    num_members,
    membersAddr,
    timeout,
    flag
  ) {
    // PPSSPP only checks the minimum.
    if (min_members < 2 || min_members > num_members) {
      return SCE_NET_ADHOCCTL_ERROR_INVALID_ARG
    }
    return sceNetAdhocctlCreateEnterGameMode(
      groupNameAddr,
      game_type,
      num_members,
      membersAddr,
      timeout,
      flag
    )
  }

  function NetAdhoc_Term() {
    if (netAdhocInited) {
      deleteAllGMB()
      netAdhocInited = false
    }
    return 0
  }

  // Leaves adhocctl and the matching as they are (pspautotests net/adhoc/term).
  function sceNetAdhocTerm() {
    var retval = NetAdhoc_Term()
    hleEatMicro(10)
    return retval
  }

  function adhoc_GetStat(structSize, structAddr, us) {
    if (!netAdhocInited) {
      return SCE_NET_ADHOC_ERROR_NOT_INITIALIZED
    }
    if (!Memory_IsValidAddress(structSize)) {
      return SCE_NET_ADHOC_ERROR_INVALID_ARG
    }
    net_Write_U32(0, structSize)
    if (Memory_IsValidAddress(structAddr)) {
      hleEatMicro(us)
    }
    return 0
  }

  function sceNetAdhocGetPdpStat(structSize, structAddr) {
    return adhoc_GetStat(structSize, structAddr, 1)
  }

  function sceNetAdhocGetPtpStat(structSize, structAddr) {
    return adhoc_GetStat(structSize, structAddr, 2)
  }

  function sceNetAdhocPtpSend(id, dataAddr, dataSizeAddr, timeout, flag) {
    if (!Memory_IsValidAddress(dataSizeAddr)) {
      return SCE_NET_ADHOC_ERROR_INVALID_ARG
    }
    return adhoc_InvalidSocket()
  }

  function sceNetAdhocPtpRecv(id, dataAddr, dataSizeAddr, timeout, flag) {
    if (
      netAdhocInited &&
      (!Memory_IsValidAddress(dataAddr) ||
        !Memory_IsValidAddress(dataSizeAddr) ||
        (net_Read_U32(dataSizeAddr) | 0) <= 0)
    ) {
      return SCE_NET_ADHOC_ERROR_INVALID_ARG
    }
    return adhoc_InvalidSocket()
  }

  function sceNetAdhocPtpFlush(id, timeout, nonblock) {
    return adhoc_InvalidSocket()
  }

  // What most of the functions of the game mode check first.
  function adhoc_checkGameMode() {
    if (!netAdhocctlInited) {
      return SCE_NET_ADHOCCTL_ERROR_NOT_INITIALIZED
    }
    if (adhocctlCurrentMode !== ADHOCCTL_MODE_GAMEMODE) {
      return SCE_NET_ADHOC_ERROR_NOT_IN_GAMEMODE
    }
    if (!netAdhocGameModeEntered) {
      return SCE_NET_ADHOCCTL_ERROR_NOT_ENTER_GAMEMODE
    }
    return 0
  }

  // Blocks the thread to sync the data once there are the master and the replicas.
  function adhoc_syncGameMode(result) {
    if (
      masterGameModeMac !== null &&
      replicaGameModeAreas.length === gameModeMacs.length - 1 &&
      CoreTiming_IsScheduled(gameModeNotifyEvent)
    ) {
      __KernelWaitCurThread(
        WAITTYPE_NET,
        GAMEMODE_WAITID,
        result,
        0,
        false,
        "syncing master data"
      )
    }
    return result
  }

  // JS: the data of the master is not copied, as nobody gets it.
  function sceNetAdhocGameModeCreateMaster(dataAddr, size) {
    var error = adhoc_checkGameMode()
    if (error !== 0) {
      return error
    }
    if (
      size < 0 ||
      !Memory_IsValidAddress(dataAddr) ||
      !Memory_IsValidRange(dataAddr, size)
    ) {
      return SCE_NET_ADHOCCTL_ERROR_INVALID_ARG
    }
    if (size === 0) {
      return SCE_NET_ADHOC_ERROR_INVALID_DATALEN
    }
    if (masterGameModeMac !== null) {
      return SCE_NET_ADHOC_ERROR_ALREADY_CREATED
    }
    hleEatMicro(1000)
    masterGameModeMac = adhoc_localMac()
    StartGameModeScheduler()
    return adhoc_syncGameMode(0)
  }

  function adhoc_findReplica(id) {
    var i
    for (i = 0; i < replicaGameModeAreas.length; i++) {
      if (replicaGameModeAreas[i].id === id) {
        return i
      }
    }
    return -1
  }

  function sceNetAdhocGameModeCreateReplica(macAddr, dataAddr, size) {
    var error = adhoc_checkGameMode()
    var id
    if (error !== 0) {
      return error
    }
    if (
      !Memory_IsValidRange(macAddr, 6) ||
      size < 0 ||
      !Memory_IsValidAddress(dataAddr) ||
      !Memory_IsValidRange(dataAddr, size)
    ) {
      return SCE_NET_ADHOCCTL_ERROR_INVALID_ARG
    }
    // The ID is the place of the member in the list, with the host first.
    id = gameModeMacs.indexOf(adhoc_macString(macAddr))
    if (id < 0) {
      return SCE_NET_ADHOC_ERROR_NOT_GAMEMODE_MEMBER
    }
    hleEatMicro(1000)
    if (adhoc_findReplica(id) >= 0) {
      return SCE_NET_ADHOC_ERROR_ALREADY_CREATED
    }
    replicaGameModeAreas.push({ id: id, mac: gameModeMacs[id] })
    return adhoc_syncGameMode(id)
  }

  function sceNetAdhocGameModeUpdateMaster() {
    var error = adhoc_checkGameMode()
    if (error !== 0) {
      return error
    }
    hleEatMicro(80)
    return 0
  }

  function NetAdhocGameMode_DeleteMaster() {
    if (CoreTiming_IsScheduled(gameModeNotifyEvent)) {
      __KernelWaitCurThread(
        WAITTYPE_NET,
        GAMEMODE_WAITID,
        0,
        0,
        false,
        "deleting master data"
      )
    }
    masterGameModeMac = null
    return 0
  }

  function sceNetAdhocGameModeDeleteMaster() {
    if (masterGameModeMac === null) {
      return SCE_NET_ADHOC_ERROR_NOT_CREATED
    }
    return NetAdhocGameMode_DeleteMaster()
  }

  function sceNetAdhocGameModeUpdateReplica(id, infoAddr) {
    var error = adhoc_checkGameMode()
    if (error !== 0) {
      return error
    }
    if (adhoc_findReplica(id) < 0) {
      return SCE_NET_ADHOC_ERROR_NOT_CREATED
    }
    // No new data has come: the length is left alone and the time is 0.
    if (Memory_IsValidRange(infoAddr, 16)) {
      Memory_Memset(infoAddr + 4, 0, 12)
    }
    hleEatMicro(9)
    return 0
  }

  function sceNetAdhocGameModeDeleteReplica(id) {
    var i = adhoc_findReplica(id)
    if (i < 0) {
      return SCE_NET_ADHOC_ERROR_NOT_CREATED
    }
    replicaGameModeAreas.splice(i, 1)
    return 0
  }

  function sceNetAdhocGetSocketAlert(id, flagPtr) {
    if (!Memory_IsValidAddress(flagPtr)) {
      return SCE_NET_ADHOC_ERROR_INVALID_ARG
    }
    return SCE_NET_ADHOC_ERROR_INVALID_SOCKET_ID
  }

  var AfterAdhocMipsCall = {
    run: function () {
      isAdhocctlBusy = false
    },
  }

  // The thread of adhocctl.
  function __NetTriggerCallbacks() {
    var newState
    var delayus = adhocEventPollDelay
    var params
    var flags
    var ids
    var i
    hleSkipDeadbeef()
    NetAdhocctl_CheckDiscoverWake()
    if (adhocctlEvents.length === 0) {
      // Long enough for the previous callback to end.
      sceKernelDelayThread(adhocDefaultDelay)
      return
    }
    params = adhocctlEvents.shift()
    flags = params[0]
    newState = adhocctlState
    if (flags === ADHOCCTL_EVENT_DISCONNECT) {
      newState = ADHOCCTL_STATE_DISCONNECTED
      delayus = RemainingEventDelayUs()
    } else if (flags === ADHOCCTL_EVENT_DISCOVER) {
      newState =
        adhocctlSleepState === ADHOCCTL_STATE_WOL
          ? ADHOCCTL_STATE_WOL
          : ADHOCCTL_STATE_DISCOVER
    } else if (flags === ADHOCCTL_EVENT_ERROR) {
      delayus = adhocDefaultDelay * 3
    }
    ids = net_ids(adhocctlHandlers)
    for (i = 0; i < ids.length; i++) {
      if (flags !== ADHOCCTL_EVENT_DISCOVER || adhocctlKernelHandlers[ids[i]]) {
        hleEnqueueCall(
          adhocctlHandlers[ids[i]].entryPoint,
          [flags, params[1], adhocctlHandlers[ids[i]].argument],
          AfterAdhocMipsCall
        )
      }
    }
    adhocctlDeliveringError = params[1]
    ScheduleAdhocctlState(flags, newState, delayus, "adhocctl callback state")
  }

  function NetAdhocctl_ExitGameMode() {
    // Out of the game mode, or after its time passed, there is no event.
    if (adhocctlCurrentMode !== ADHOCCTL_MODE_GAMEMODE) {
      return 0
    }
    deleteAllGMB()
    adhocctlCurrentMode = ADHOCCTL_MODE_NONE
    netAdhocGameModeEntered = false
    return NetAdhocctl_Disconnect(true)
  }

  function sceNetAdhocctlGetGameModeInfo(infoAddr) {
    var parts
    var i
    var j
    if (!netAdhocctlInited) {
      return SCE_NET_ADHOCCTL_ERROR_NOT_INITIALIZED
    }
    if (!Memory_IsValidRange(infoAddr, 4 + 6 * ADHOCCTL_GAMEMODE_MAX_MEMBERS)) {
      return SCE_NET_ADHOCCTL_ERROR_INVALID_ARG
    }
    if (!netAdhocGameModeEntered) {
      return SCE_NET_ADHOCCTL_ERROR_NOT_ENTER_GAMEMODE
    }
    net_Write_U32(gameModeMacs.length, infoAddr)
    for (i = 0; i < gameModeMacs.length; i++) {
      parts = gameModeMacs[i].split(":")
      for (j = 0; j < 6; j++) {
        Memory_Write_U8(+parts[j], infoAddr + 4 + i * 6 + j)
      }
    }
    hleEatMicro(100)
    return 0
  }

  function sceNetAdhocctlGetAddrByName(nickNameAddr, sizeAddr, bufAddr) {
    var size
    if (!Memory_IsValidAddress(nickNameAddr) || !Memory_IsValidAddress(sizeAddr)) {
      return SCE_NET_ADHOCCTL_ERROR_INVALID_ARG
    }
    if (!netAdhocctlInited) {
      return SCE_NET_ADHOCCTL_ERROR_NOT_INITIALIZED
    }
    size = net_Read_U32(sizeAddr) | 0
    if (size > 0 && Memory_IsValidRange(bufAddr, size)) {
      Memory_Memset(bufAddr, 0, size)
    }
    net_Write_U32(0, sizeAddr)
    return hleDelayResult(0, "delay 100 ~ 1000us", 100)
  }

  // sceNetAdhocDiscover looks for another console by turns: it scans for a group of
  // a name and makes that group. JS: without WLAN the first scan fails, so that the
  // steps that come after it are not here.
  var DiscoverStep_None = 0
  var DiscoverStep_WaitDisconnect = 6
  var DiscoverStep_Choose = 7
  var DiscoverStep_Scan = 8
  var DiscoverStep_Sleep = 11
  var DiscoverStep_WaitSleep = 12
  var DiscoverStep_Sleeping = 13
  var DiscoverStep_Woken = 14
  var DiscoverStep_Wol = 15
  var DiscoverStep_WaitWol = 16
  var DiscoverStep_WolWaiting = 17
  var DiscoverStep_WolInterrupted = 18
  var DiscoverStep_Done = 19

  var DISCOVER_FLAG_ERROR = 0x1
  var DISCOVER_FLAG_DISCONNECT = 0x4
  var DISCOVER_FLAG_STOP = 0x20
  var DISCOVER_FLAG_WOL = 0x40
  var DISCOVER_FLAG_WOL_INTERRUPT = 0x80
  var DISCOVER_FLAG_DISCOVER = 0x200

  var NET_ADHOC_DISCOVER_RESULT_CANCELED = 1
  var NET_ADHOC_DISCOVER_RESULT_NO_PEER_FOUND = 2

  var discoverStep = DiscoverStep_None
  var discoverStarted = false // discoverPhase: past Sleep, Wol and Start
  var discoverFlags = 0
  var discoverEventError = 0
  var discoverSuspendAllowed = false
  var discoverParamAddr = 0
  var discoverDeadline = 0

  // The handler of adhocctl of the library.
  function NetAdhocDiscover_OnAdhocctlEvent(event, error) {
    if (discoverStep === DiscoverStep_None) {
      return
    }
    if (event === ADHOCCTL_EVENT_ERROR) {
      discoverFlags |= DISCOVER_FLAG_ERROR
    } else if (event === ADHOCCTL_EVENT_DISCONNECT) {
      discoverFlags |= DISCOVER_FLAG_DISCONNECT
    } else if (event === ADHOCCTL_EVENT_DISCOVER) {
      if (error !== 1) {
        return
      }
      discoverFlags |= DISCOVER_FLAG_DISCOVER
    } else if (event === ADHOCCTL_EVENT_WOL) {
      discoverFlags |= DISCOVER_FLAG_WOL
    } else if (event === ADHOCCTL_EVENT_WOL_INTERRUPT) {
      discoverFlags |= DISCOVER_FLAG_WOL_INTERRUPT
      discoverSuspendAllowed = true
    }
    discoverEventError = event === ADHOCCTL_EVENT_ERROR ? error : 0
  }

  function DiscoverFinish(result) {
    if (Memory_IsValidRange(discoverParamAddr, 20)) {
      net_Write_U32(result, discoverParamAddr + 16)
    }
    discoverStep = DiscoverStep_Done
  }

  function DiscoverTakeFlag(flag) {
    var had = (discoverFlags & flag) !== 0
    discoverFlags &= ~flag
    return had
  }

  function DiscoverCheckError() {
    if (DiscoverTakeFlag(DISCOVER_FLAG_ERROR)) {
      DiscoverFinish(discoverEventError)
      discoverEventError = 0
      return true
    }
    return false
  }

  function DiscoverStartCall(result, next) {
    if (result < 0) {
      DiscoverFinish(result)
    } else {
      discoverStep = next
    }
  }

  // Puts adhocctl to sleep: in the DISCOVER state until another console is near, or
  // in WOL.
  function NetAdhocctl_DiscoverSleep(wol) {
    if (!netAdhocctlInited) {
      return SCE_NET_ADHOCCTL_ERROR_NOT_INITIALIZED
    }
    if (adhocctlState !== ADHOCCTL_STATE_DISCONNECTED || isAdhocctlBusy) {
      return SCE_NET_ADHOCCTL_ERROR_BUSY
    }
    adhocctlSleepState = wol ? ADHOCCTL_STATE_WOL : ADHOCCTL_STATE_DISCOVER
    notifyAdhocctlHandlers(ADHOCCTL_EVENT_DISCOVER, 1)
    return 0
  }

  // Wakes adhocctl. PPSSPP can not tell if there is another console near: it takes
  // that there is one.
  function NetAdhocctl_CheckDiscoverWake() {
    var wol = adhocctlSleepState === ADHOCCTL_STATE_WOL
    if (
      adhocctlSleepState === ADHOCCTL_STATE_DISCONNECTED ||
      adhocctlState !== adhocctlSleepState
    ) {
      return
    }
    adhocctlSleepState = ADHOCCTL_STATE_DISCONNECTED
    adhocctlState = ADHOCCTL_STATE_DISCONNECTED
    notifyAdhocctlHandlers(wol ? ADHOCCTL_EVENT_WOL_INTERRUPT : ADHOCCTL_EVENT_WOL, 0)
  }

  function DiscoverChoose() {
    if (DiscoverTakeFlag(DISCOVER_FLAG_STOP)) {
      DiscoverFinish(NET_ADHOC_DISCOVER_RESULT_CANCELED)
    } else if (CoreTiming_GetGlobalTimeUs() >= discoverDeadline) {
      DiscoverFinish(NET_ADHOC_DISCOVER_RESULT_NO_PEER_FOUND)
    } else if (discoverStarted) {
      discoverStep = DiscoverStep_Scan
    }
  }

  function DiscoverDisconnect() {
    if (
      adhocctlSleepState !== ADHOCCTL_STATE_DISCONNECTED ||
      adhocctlState === ADHOCCTL_STATE_DISCOVER ||
      adhocctlState === ADHOCCTL_STATE_WOL
    ) {
      adhocctlSleepState = ADHOCCTL_STATE_DISCONNECTED
      adhocctlState = ADHOCCTL_STATE_DISCONNECTED
      notifyAdhocctlHandlers(ADHOCCTL_EVENT_DISCONNECT, 0)
      return 0
    }
    return NetAdhocctl_Disconnect(false)
  }

  function sceNetAdhocDiscoverInitStart(paramAddr) {
    var mode
    if (sceKernelCheckThreadStack() < 0xfe0) {
      return 0x80410005 | 0
    }
    if (discoverStep !== DiscoverStep_None) {
      return 0x80411301 | 0
    }
    discoverFlags = 0
    discoverEventError = 0
    discoverSuspendAllowed = false
    discoverParamAddr = paramAddr
    // mode, groupName, timeoutSec, result
    if (!Memory_IsValidRange(paramAddr, 20)) {
      return SCE_KERNEL_ERROR_ILLEGAL_ADDR
    }
    mode = net_Read_U32(paramAddr)
    if (mode === 0) {
      discoverStep = DiscoverStep_Sleep
    } else if (mode === 1) {
      discoverStep = DiscoverStep_Wol
    } else {
      return 0x80411302 | 0
    }
    // The library leaves the step set here, so that only a Term lets it start again.
    if (net_Read_U32(paramAddr + 12) === 0) {
      return 0x80411302 | 0
    }
    discoverStarted = false
    discoverDeadline = 0
    return 0
  }

  function sceNetAdhocDiscoverStop() {
    if (sceKernelCheckThreadStack() < 0xff0) {
      return 0x80410005 | 0
    }
    if (discoverStep !== DiscoverStep_None && discoverStep !== DiscoverStep_Done) {
      discoverSuspendAllowed = false
      discoverFlags |= DISCOVER_FLAG_STOP
    }
    return 0
  }

  function sceNetAdhocDiscoverTerm() {
    if (sceKernelCheckThreadStack() < 0xff0) {
      return 0x80410005 | 0
    }
    if (discoverStep !== DiscoverStep_None && discoverStep !== DiscoverStep_Done) {
      return 0x80411301 | 0
    }
    discoverStep = DiscoverStep_None
    discoverParamAddr = 0
    return 0
  }

  // 0 with nothing, 1 in progress, 2 completed.
  function sceNetAdhocDiscoverGetStatus() {
    if (sceKernelCheckThreadStack() < 0xff0) {
      return 0x80410005 | 0
    }
    if (discoverStep === DiscoverStep_None) {
      return 0
    }
    return discoverStep === DiscoverStep_Done ? 2 : 1
  }

  function sceNetAdhocDiscoverRequestSuspend() {
    if (sceKernelCheckThreadStack() < 0xff0) {
      return 0x80410005 | 0
    }
    if (!discoverSuspendAllowed || discoverStep !== DiscoverStep_None) {
      return 0x80411303 | 0
    }
    discoverSuspendAllowed = false
    return 0
  }

  function sceNetAdhocDiscoverUpdate() {
    var now
    if (sceKernelCheckThreadStack() < 0xff0) {
      return 0x80410005 | 0
    }
    switch (discoverStep) {
      case DiscoverStep_None:
      case DiscoverStep_Done:
        return 0
      case DiscoverStep_WaitDisconnect:
        if (DiscoverTakeFlag(DISCOVER_FLAG_DISCONNECT)) {
          discoverStep = DiscoverStep_Choose
        }
        break
      case DiscoverStep_Choose:
        DiscoverChoose()
        break
      case DiscoverStep_Scan:
        if (!isAdhocctlBusy && adhocctlState === ADHOCCTL_STATE_DISCONNECTED) {
          DiscoverFinish(adhoc_WlanOff())
        }
        break
      case DiscoverStep_Sleep:
        DiscoverStartCall(NetAdhocctl_DiscoverSleep(false), DiscoverStep_WaitSleep)
        break
      case DiscoverStep_Wol:
        DiscoverStartCall(NetAdhocctl_DiscoverSleep(true), DiscoverStep_WaitWol)
        break
      case DiscoverStep_WaitSleep:
      case DiscoverStep_WaitWol:
        if (!DiscoverCheckError() && DiscoverTakeFlag(DISCOVER_FLAG_DISCOVER)) {
          discoverStep =
            discoverStep === DiscoverStep_WaitSleep
              ? DiscoverStep_Sleeping
              : DiscoverStep_WolWaiting
        }
        break
      case DiscoverStep_Sleeping:
        if (discoverFlags & DISCOVER_FLAG_STOP) {
          DiscoverStartCall(DiscoverDisconnect(), DiscoverStep_WaitDisconnect)
        } else if (!DiscoverCheckError() && DiscoverTakeFlag(DISCOVER_FLAG_WOL)) {
          discoverStep = DiscoverStep_Woken
        }
        break
      case DiscoverStep_WolWaiting:
        if (!DiscoverCheckError() && DiscoverTakeFlag(DISCOVER_FLAG_WOL_INTERRUPT)) {
          discoverStep = DiscoverStep_WolInterrupted
        }
        break
      case DiscoverStep_Woken:
      case DiscoverStep_WolInterrupted:
        discoverStep = DiscoverStep_Choose
        now = CoreTiming_GetGlobalTimeUs()
        discoverDeadline = now + net_Read_U32(discoverParamAddr + 12) * 1000000
        discoverStarted = true
        break
    }
    return 0
  }

  // The kernel library that the module sceNetAdhocDiscover of the firmware imports.
  function sceNetAdhocctl_lib_AddHandler(handlerPtr, handlerArg) {
    var id = sceNetAdhocctlAddHandler(handlerPtr, handlerArg)
    if (id >= 0) {
      adhocctlKernelHandlers[id] = true
    }
    return id
  }

  function sceNetAdhocctl_lib_DiscoverSleep(groupNameAddr) {
    return NetAdhocctl_DiscoverSleep(false)
  }

  function sceNetAdhocctl_lib_WolSleep(groupNameAddr) {
    return NetAdhocctl_DiscoverSleep(true)
  }

  function sceNetAdhocctl_lib_Suspend() {
    return 0
  }

  function sceNetIfhandle_lib_Malloc(size) {
    return net_AllocUser(size, false, "NetIfhandle")
  }

  // prettier-ignore
  function Register_sceNetAdhoc() {
    RegisterHLEModule("sceNetAdhoc", [
      [0xe1d621d7, sceNetAdhocInit, "sceNetAdhocInit", "x", ""],
      [0xa62c6f57, sceNetAdhocTerm, "sceNetAdhocTerm", "i", ""],
      [0x0ad043ed, sceNetAdhocctlConnect, "sceNetAdhocctlConnect", "i", "x"],
      [0x6f92741b, adhoc_WlanOff, "sceNetAdhocPdpCreate", "i", "xiix"],
      [0xabed3790, adhoc_WlanOff, "sceNetAdhocPdpSend", "i", "ixxxiii"],
      [0xdfe53e03, adhoc_WlanOff, "sceNetAdhocPdpRecv", "i", "ixxxxxi"],
      [0x7f27bb5e, sceNetAdhocPdpDelete, "sceNetAdhocPdpDelete", "i", "ii"],
      [0xc7c1fc57, sceNetAdhocGetPdpStat, "sceNetAdhocGetPdpStat", "i", "xx"],
      [0x157e6225, sceNetAdhocPdpDelete, "sceNetAdhocPtpClose", "i", "ii"],
      [0x4da4c788, sceNetAdhocPtpSend, "sceNetAdhocPtpSend", "i", "ixxii"],
      [0x877f6d66, adhoc_WlanOff, "sceNetAdhocPtpOpen", "i", "xixiiiii"],
      [0x8bea2b3e, sceNetAdhocPtpRecv, "sceNetAdhocPtpRecv", "i", "ixxii"],
      [0x9df81198, adhoc_WlanOff, "sceNetAdhocPtpAccept", "i", "ixxii"],
      [0xe08bdac1, adhoc_WlanOff, "sceNetAdhocPtpListen", "i", "xiiiiii"],
      [0xfc6fc07b, adhoc_WlanOff, "sceNetAdhocPtpConnect", "i", "iii"],
      [0x9ac2eeac, sceNetAdhocPtpFlush, "sceNetAdhocPtpFlush", "i", "iii"],
      [0xb9685118, sceNetAdhocGetPtpStat, "sceNetAdhocGetPtpStat", "i", "xx"],
      [0x3278ab0c, sceNetAdhocGameModeCreateReplica, "sceNetAdhocGameModeCreateReplica", "i", "xxi"],
      [0x98c204c8, sceNetAdhocGameModeUpdateMaster, "sceNetAdhocGameModeUpdateMaster", "i", ""],
      [0xfa324b4e, sceNetAdhocGameModeUpdateReplica, "sceNetAdhocGameModeUpdateReplica", "i", "ix"],
      [0xa0229362, sceNetAdhocGameModeDeleteMaster, "sceNetAdhocGameModeDeleteMaster", "i", ""],
      [0x0b2228e9, sceNetAdhocGameModeDeleteReplica, "sceNetAdhocGameModeDeleteReplica", "i", "i"],
      [0x7f75c338, sceNetAdhocGameModeCreateMaster, "sceNetAdhocGameModeCreateMaster", "i", "xi"],
      [0x73bfd52d, sceNetAdhocSetSocketAlert, "sceNetAdhocSetSocketAlert", "i", "ii"],
      [0x4d2ce199, sceNetAdhocGetSocketAlert, "sceNetAdhocGetSocketAlert", "i", "ix"],
      [0x7a662d6b, sceNetAdhocPollSocket, "sceNetAdhocPollSocket", "i", "xiii"],
      // Of PPSSPP: the loop of the thread.
      [0x756e6e6f, __NetTriggerCallbacks, "__NetTriggerCallbacks", "v", ""],
    ])
  }

  // prettier-ignore
  function Register_sceNetAdhocctl() {
    RegisterHLEModule("sceNetAdhocctl", [
      [0xe26f226e, sceNetAdhocctlInit, "sceNetAdhocctlInit", "x", "iix"],
      [0x9d689e13, sceNetAdhocctlTerm, "sceNetAdhocctlTerm", "i", ""],
      [0x20b317a0, sceNetAdhocctlAddHandler, "sceNetAdhocctlAddHandler", "x", "xx"],
      [0x6402490b, sceNetAdhocctlDelHandler, "sceNetAdhocctlDelHandler", "x", "x"],
      [0x34401d65, sceNetAdhocctlDisconnect, "sceNetAdhocctlDisconnect", "x", ""],
      [0x0ad043ed, sceNetAdhocctlConnect, "sceNetAdhocctlConnect", "i", "x"],
      [0x08fff7a0, adhoc_WlanOff, "sceNetAdhocctlScan", "i", ""],
      [0x75ecd386, sceNetAdhocctlGetState, "sceNetAdhocctlGetState", "i", "x"],
      [0x8916c003, sceNetAdhocctlGetNameByAddr, "sceNetAdhocctlGetNameByAddr", "i", "xx"],
      [0xded9d28e, sceNetAdhocctlGetParameter, "sceNetAdhocctlGetParameter", "i", "x"],
      [0x81aee1be, sceNetAdhocctlGetScanInfo, "sceNetAdhocctlGetScanInfo", "i", "xx"],
      [0x5e7f79c9, adhoc_WlanOff, "sceNetAdhocctlJoin", "i", "x"],
      [0x8db83fdc, adhoc_WlanOff, "sceNetAdhocctlGetPeerInfo", "i", "xix"],
      [0xec0635c1, sceNetAdhocctlCreate, "sceNetAdhocctlCreate", "i", "x"],
      [0xa5c055ce, sceNetAdhocctlCreateEnterGameMode, "sceNetAdhocctlCreateEnterGameMode", "i", "xiixii"],
      [0x1ff89745, sceNetAdhocctlJoinEnterGameMode, "sceNetAdhocctlJoinEnterGameMode", "i", "xxii"],
      [0xcf8e084d, NetAdhocctl_ExitGameMode, "sceNetAdhocctlExitGameMode", "i", ""],
      [0xe162cb14, adhoc_WlanOff, "sceNetAdhocctlGetPeerList", "i", "xx"],
      [0x362cbe8f, sceNetAdhocctlGetAdhocId, "sceNetAdhocctlGetAdhocId", "i", "x"],
      [0x5a014ce0, sceNetAdhocctlGetGameModeInfo, "sceNetAdhocctlGetGameModeInfo", "i", "x"],
      [0x99560abe, sceNetAdhocctlGetAddrByName, "sceNetAdhocctlGetAddrByName", "i", "xxx"],
      [0xb0b80e80, sceNetAdhocctlCreateEnterGameModeMin, "sceNetAdhocctlCreateEnterGameModeMin", "i", "xiiixxi"],
    ])
  }

  // prettier-ignore
  function Register_sceNetAdhocctl_lib() {
    RegisterHLEModule("sceNetAdhocctl_lib", [
      [0xf8babd85, sceNetAdhocctl_lib_AddHandler, "sceNetAdhocctl_lib_AddHandler", "i", "xx", HLE_KERNEL_SYSCALL],
      [0x1c679240, sceNetAdhocctlDelHandler, "sceNetAdhocctl_lib_DelHandler", "i", "x", HLE_KERNEL_SYSCALL],
      [0xf6057cc4, sceNetAdhocctl_lib_DiscoverSleep, "sceNetAdhocctl_lib_DiscoverSleep", "i", "x", HLE_KERNEL_SYSCALL],
      [0x1a2b6d03, sceNetAdhocctl_lib_WolSleep, "sceNetAdhocctl_lib_WolSleep", "i", "x", HLE_KERNEL_SYSCALL],
      [0x1572422c, sceNetAdhocctl_lib_Suspend, "sceNetAdhocctl_lib_Suspend", "i", "", HLE_KERNEL_SYSCALL],
    ])
  }

  function Register_sceNetIfhandle_lib() {
    RegisterHLEModule("sceNetIfhandle_lib", [
      [
        0x15cfe3c0,
        sceNetIfhandle_lib_Malloc,
        "sceNetMallocInternal",
        "x",
        "x",
        HLE_KERNEL_SYSCALL,
      ],
      [0x76bad213, net_FreeUser, "sceNetFreeInternal", "i", "x", HLE_KERNEL_SYSCALL],
    ])
  }

  // prettier-ignore
  function Register_sceNetAdhocDiscover() {
    RegisterHLEModule("sceNetAdhocDiscover", [
      [0x941b3877, sceNetAdhocDiscoverInitStart, "sceNetAdhocDiscoverInitStart", "i", "x"],
      [0x52de1b97, sceNetAdhocDiscoverUpdate, "sceNetAdhocDiscoverUpdate", "i", ""],
      [0x944ddbc6, sceNetAdhocDiscoverGetStatus, "sceNetAdhocDiscoverGetStatus", "i", ""],
      [0xa2246614, sceNetAdhocDiscoverTerm, "sceNetAdhocDiscoverTerm", "i", ""],
      [0xf7d13214, sceNetAdhocDiscoverStop, "sceNetAdhocDiscoverStop", "i", ""],
      [0xa423a21b, sceNetAdhocDiscoverRequestSuspend, "sceNetAdhocDiscoverRequestSuspend", "i", ""],
    ])
  }

  // sceNetAdhocMatching.cpp
  //
  // JS: as PPSSPP with the WLAN switch off, when no matching context can be made. So
  // there is never one to stop or delete, and no thread that delivers its events.
  var netAdhocMatchingInited = false
  var matchingThreadHackAddr = 0

  function sceNetAdhocMatchingInit(memsize) {
    if (netAdhocMatchingInited) {
      return SCE_NET_ADHOC_MATCHING_ERROR_ALREADY_INITIALIZED
    }
    netAdhocMatchingInited = true
    return 0
  }

  // This one, of sceNetTerm, leaves the library started: only the contexts end.
  function NetAdhocMatching_Term() {
    return 0
  }

  function sceNetAdhocMatchingTerm() {
    NetAdhocMatching_Term()
    netAdhocMatchingInited = false
    return 0
  }

  // Also sceNetAdhocMatchingDelete.
  function sceNetAdhocMatchingStop(matchingId) {
    return SCE_NET_ADHOC_MATCHING_ERROR_INVALID_ID
  }

  function __NetMatchingCallbacks() {
    hleSkipDeadbeef()
    sceKernelDelayThread(3000)
  }

  // prettier-ignore
  function Register_sceNetAdhocMatching() {
    RegisterHLEModule("sceNetAdhocMatching", [
      [0x2a2a1e07, sceNetAdhocMatchingInit, "sceNetAdhocMatchingInit", "i", "x"],
      [0x7945ecda, sceNetAdhocMatchingTerm, "sceNetAdhocMatchingTerm", "i", ""],
      [0xca5eda6f, adhoc_WlanOff, "sceNetAdhocMatchingCreate", "i", "iiiiiiiix"],
      [0x93ef3843, adhoc_WlanOff, "sceNetAdhocMatchingStart", "i", "iiiiiix"],
      [0xe8454c65, adhoc_WlanOff, "sceNetAdhocMatchingStart2", "i", "iiiiiiiix"],
      [0x32b156b3, sceNetAdhocMatchingStop, "sceNetAdhocMatchingStop", "i", "i"],
      [0xf16eaf4f, sceNetAdhocMatchingStop, "sceNetAdhocMatchingDelete", "i", "i"],
      [0x5e3d4b79, adhoc_WlanOff, "sceNetAdhocMatchingSelectTarget", "i", "ixix"],
      [0xea3c6108, adhoc_WlanOff, "sceNetAdhocMatchingCancelTarget", "i", "ix"],
      [0x8f58bedf, adhoc_WlanOff, "sceNetAdhocMatchingCancelTargetWithOpt", "i", "ixix"],
      [0xb5d96c2a, adhoc_WlanOff, "sceNetAdhocMatchingGetHelloOpt", "i", "ixx"],
      [0xb58e61b7, adhoc_WlanOff, "sceNetAdhocMatchingSetHelloOpt", "i", "iix"],
      [0xc58bcd9e, adhoc_WlanOff, "sceNetAdhocMatchingGetMembers", "i", "ixx"],
      [0xf79472d7, adhoc_WlanOff, "sceNetAdhocMatchingSendData", "i", "ixix"],
      [0xec19337d, adhoc_WlanOff, "sceNetAdhocMatchingAbortSendData", "i", "ix"],
      [0x40f8f435, adhoc_WlanOff, "sceNetAdhocMatchingGetPoolMaxAlloc", "i", ""],
      [0x9c5cfb7d, adhoc_WlanOff, "sceNetAdhocMatchingGetPoolStat", "i", "x"],
      // Of PPSSPP: the loop of the thread.
      [0x756e6f00, __NetMatchingCallbacks, "__NetMatchingCallbacks", "v", ""],
    ])
  }

  function __NetAdhocMatchingInit() {
    netAdhocMatchingInited = false
  }

  function __NetAdhocMatchingShutdown() {
    NetAdhocMatching_Term()
  }
