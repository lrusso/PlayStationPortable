  // Common/: logging, integers and small containers.

  // Math.imul and friends are ES2015: they are used when the browser has them,
  // and these take their place when it does not.
  var imul =
    Math["imul"] ||
    function (a, b) {
      var ah = (a >>> 16) & 0xffff
      var al = a & 0xffff
      var bh = (b >>> 16) & 0xffff
      var bl = b & 0xffff
      return (al * bl + (((ah * bl + al * bh) << 16) >>> 0)) | 0
    }

  var clz32 =
    Math["clz32"] ||
    function (x) {
      x = x >>> 0
      return x === 0 ? 32 : 31 - Math.floor(Math.log(x + 0.5) * Math.LOG2E)
    }

  var i_f32 = new Float32Array(2)
  var i_u32 = new Uint32Array(i_f32.buffer)
  var i_s32 = new Int32Array(i_f32.buffer)

  var fround =
    Math["fround"] ||
    function (x) {
      i_f32[0] = x
      return i_f32[0]
    }

  function floatFromBits(u) {
    i_u32[0] = u
    return i_f32[0]
  }

  function bitsFromFloat(f) {
    i_f32[0] = f
    return i_u32[0]
  }

  // 64-bit integers are Numbers (exact up to 2^53: ticks, microseconds, file
  // offsets). They are split in two words where the PSP sees them.
  function u64(lo, hi) {
    return (hi >>> 0) * 4294967296 + (lo >>> 0)
  }

  function s64(lo, hi) {
    return (hi | 0) * 4294967296 + (lo >>> 0)
  }

  function lo32(n) {
    return n - Math.floor(n / 4294967296) * 4294967296
  }

  function hi32(n) {
    return Math.floor(n / 4294967296) >>> 0
  }

  function hex8(n) {
    return ("00000000" + (n >>> 0).toString(16)).slice(-8)
  }

  function alignUp(v, a) {
    return Math.ceil(v / a) * a
  }

  function fillArray(a, v, start, end) {
    var i
    start = start === undefined ? 0 : start
    end = end === undefined ? a.length : end
    // ES2015, and much faster on big arrays: used when the browser has it
    if (end - start > 16 && a["fill"]) {
      return a["fill"](v, start, end)
    }
    for (i = start; i < end; i++) {
      a[i] = v
    }
    return a
  }

  // Common/StringUtils.h. The case of the letters outside ASCII counts, as in
  // strcasecmp.
  function toLowerASCII(s) {
    return s.replace(/[A-Z]+/g, function (t) {
      return t.toLowerCase()
    })
  }

  function startsWith(s, what) {
    return s.substr(0, what.length) === what
  }

  function endsWith(s, what) {
    return s.length >= what.length && s.substr(s.length - what.length) === what
  }

  function equalsNoCase(s, what) {
    return s.length === what.length && toLowerASCII(s) === toLowerASCII(what)
  }

  function startsWithNoCase(s, what) {
    return equalsNoCase(s.substr(0, what.length), what)
  }

  function endsWithNoCase(s, what) {
    return (
      s.length >= what.length &&
      equalsNoCase(s.substr(s.length - what.length), what)
    )
  }

  // Logging, by level: ERROR_LOG("sceKernel", "text %08x", n). The channel is
  // the name of the Log enum of PPSSPP. Nothing is written unless the page asks
  // for it (logLevel of embedPlayStationPortable, 0 by default).
  var LOG_NONE = 0
  var LOG_ERROR = 1
  var LOG_WARNING = 2
  var LOG_INFO = 3
  var LOG_DEBUG = 4
  var LOG_VERBOSE = 5
  var g_logLevel = LOG_NONE
  var g_logSink = null

  function formatString(fmt, args, first) {
    var n = first
    return String(fmt).replace(
      /%([-+ 0#]*)(\d*)(?:\.(\d+))?(?:ll|l|h|z)?([dixXusfcpg%])/g,
      function (all, flags, width, prec, conv) {
        var v
        var s
        if (conv === "%") {
          return "%"
        }
        v = args[n++]
        if (conv === "d" || conv === "i") {
          s = String(Math.floor(Number(v)))
        } else if (conv === "u") {
          s = String(v < 0 ? v >>> 0 : v)
        } else if (conv === "x" || conv === "X" || conv === "p") {
          s = (v < 0 ? v >>> 0 : Number(v)).toString(16)
          s = conv === "X" ? s.toUpperCase() : s
        } else if (conv === "f" || conv === "g") {
          s = Number(v).toFixed(prec === undefined ? 6 : Number(prec))
        } else if (conv === "c") {
          s = typeof v === "number" ? String.fromCharCode(v) : String(v)
        } else {
          s = String(v)
        }
        while (s.length < Number(width || 0)) {
          if (flags.indexOf("-") >= 0) {
            s = s + " "
          } else {
            s = (flags.indexOf("0") >= 0 ? "0" : " ") + s
          }
        }
        return s
      }
    )
  }

  function writeLog(level, channel, args) {
    var text = channel + ": " + formatString(args[1], args, 2)
    if (g_logSink) {
      g_logSink(level, text)
    } else if (typeof console !== "undefined") {
      // eslint-disable-next-line
      console.log("EWIDV".charAt(level - 1) + " " + text)
    }
  }

  function ERROR_LOG(channel) {
    if (g_logLevel >= LOG_ERROR) {
      writeLog(LOG_ERROR, channel, arguments)
    }
  }

  function WARN_LOG(channel) {
    if (g_logLevel >= LOG_WARNING) {
      writeLog(LOG_WARNING, channel, arguments)
    }
  }

  function INFO_LOG(channel) {
    if (g_logLevel >= LOG_INFO) {
      writeLog(LOG_INFO, channel, arguments)
    }
  }

  function DEBUG_LOG(channel) {
    if (g_logLevel >= LOG_DEBUG) {
      writeLog(LOG_DEBUG, channel, arguments)
    }
  }

  function VERBOSE_LOG(channel) {
    if (g_logLevel >= LOG_VERBOSE) {
      writeLog(LOG_VERBOSE, channel, arguments)
    }
  }
