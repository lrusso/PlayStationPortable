  // JS only: what the page uses. It gets six functions, and nothing else:
  // embedPlayStationPortable, requestEmulatorFullscreenPlayStationPortable,
  // downloadSavegamePlayStationPortable, uploadSavegamePlayStationPortable,
  // toggleSoundPlayStationPortable and togglePausePlayStationPortable.
  //
  // PPSSPP's settings screens do not exist here: every setting is an option of
  // embedPlayStationPortable, and has a default (config.js).
  var EMBED_LANGUAGES = [
    "japanese", "english", "french", "spanish", "german", "italian", "dutch",
    "portuguese", "russian", "korean", "chinese traditional",
    "chinese simplified",
  ]

  // [option, setting of g_Config, kind, what it can be]
  //   list    one of these; the setting takes its place in the list
  //   number  a whole number between two
  //   text    a string of up to so many characters
  var embed_options = [
    ["renderer", "sRenderer", "text", ["auto", "webgl2", "webgl1"]],
    ["internalResolution", "iInternalResolution", "number", [1, 8]],
    ["textureFiltering", "iTexFiltering", "list", [null, "auto", "nearest", "linear", "best"]],
    ["anisotropicFiltering", "iAnisotropyLevel", "number", [0, 4]],
    ["screenFilter", "iDisplayFilter", "list", [null, "linear", "nearest"]],
    ["screenStretch", "bDisplayStretch", "boolean"],
    ["frameSkip", "iFrameSkip", "number", [0, 8]],
    ["autoFrameSkip", "bAutoFrameSkip", "boolean"],
    ["skipBufferEffects", "bSkipBufferEffects", "boolean"],
    ["hardwareTransform", "bHardwareTransform", "boolean"],
    ["soundEnabled", "bEnableSound", "boolean"],
    ["soundVolume", "iGameVolume", "number", [0, 100]],
    ["reverbVolume", "iReverbVolume", "number", [0, 100]],
    ["cpuCore", "iCpuCore", "list", ["interpreter", "jit"]],
    ["cpuSpeed", "iLockedCPUSpeed", "number", [0, 1000]],
    ["fastMemory", "bFastMemory", "boolean"],
    ["pspModel", "iPSPModel", "list", ["fat", "slim"]],
    ["language", "iLanguage", "list", EMBED_LANGUAGES],
    ["nickname", "sNickName", "string", 31],
    ["confirmButton", "iButtonPreference", "list", ["circle", "cross"]],
    ["dateFormat", "iDateFormat", "list", ["yyyymmdd", "mmddyyyy", "ddmmyyyy"]],
    ["timeFormat", "iTimeFormat", "list", ["24h", "12h"]],
    ["timeZone", "iTimeZoneOffset", "number", [-720, 840]],
    ["daylightSavings", "bDayLightSavings", "boolean"],
  ]

  var FRAME_MS = 1001 / 60 // 59.94 Hz
  var SAVEGAME_NAME = "PlayStationPortable.zip"

  var embed_started = false // embedPlayStationPortable was called
  var embed_running = false // the game booted, and did not end
  var embed_paused = false // by the page
  var embed_unfocused = false
  var embed_container = null
  var embed_messagebox = null
  var embed_callback = null
  var embed_lastTime = 0
  var embed_owed = 0 // real milliseconds not emulated yet

  function embed_isWhole(v, min, max) {
    return (
      typeof v === "number" && v >= min && v <= max && Math.floor(v) === v
    )
  }

  // The value for the setting of an option, or an Error saying what it takes.
  function embed_validate(option, value) {
    var name = option[0]
    var kind = option[2]
    var allowed = option[3]
    var names
    var i

    if (kind === "boolean") {
      if (value !== true && value !== false) {
        throw new Error("Error. '" + name + "' must be true or false.")
      }
      return value
    }
    if (kind === "number") {
      if (!embed_isWhole(value, allowed[0], allowed[1])) {
        throw new Error(
          "Error. '" + name + "' must be a whole number from " + allowed[0] +
            " to " + allowed[1] + "."
        )
      }
      return value
    }
    if (kind === "string") {
      if (typeof value !== "string" || !value || value.length > allowed) {
        throw new Error(
          "Error. '" + name + "' must be a string of 1 to " + allowed +
            " characters."
        )
      }
      return value
    }
    names = []
    for (i = 0; i < allowed.length; i++) {
      if (allowed[i] !== null) {
        if (value === allowed[i]) {
          return kind === "list" ? i : value
        }
        names.push("'" + allowed[i] + "'")
      }
    }
    throw new Error(
      "Error. '" + name + "' must be one of: " + names.join(", ") + "."
    )
  }

  // Starts a game in an element of the page. Every option but container and
  // gameFile has a default; see the README for the list. A wrong option throws
  // an Error before anything starts. It can be called once in a page.
  function embedPlayStationPortable(config) {
    var element
    var wrapper
    var canvas
    var settings = []
    var keys = {}
    var known = {
      container: true,
      gameFile: true,
      savegameFile: true,
      fonts: true,
      logLevel: true,
      cbStarted: true,
    }
    var name
    var i

    if (typeof config !== "object" || config === null) {
      throw new Error("Error. A configuration is required.")
    }
    if (embed_started) {
      throw new Error("Error. The emulator is already running in this page.")
    }
    if (!config.container || typeof config.container !== "string") {
      throw new Error(
        "Error. 'container' is required and must be a string (element ID)."
      )
    }
    element = document.getElementById(config.container)
    if (!element) {
      throw new Error(
        "Error. 'container' element with ID '" + config.container +
          "' does not exist."
      )
    }
    if (!(config.gameFile instanceof ArrayBuffer)) {
      throw new Error("Error. 'gameFile' must be an ArrayBuffer.")
    }
    if (
      config.savegameFile !== undefined &&
      !(config.savegameFile instanceof ArrayBuffer)
    ) {
      throw new Error("Error. 'savegameFile' must be an ArrayBuffer.")
    }
    if (config.fonts !== undefined) {
      if (typeof config.fonts !== "object" || config.fonts === null) {
        throw new Error("Error. 'fonts' must be an object, name: ArrayBuffer.")
      }
      for (name in config.fonts) {
        if (
          config.fonts.hasOwnProperty(name) &&
          !(config.fonts[name] instanceof ArrayBuffer)
        ) {
          throw new Error("Error. The font '" + name + "' must be an ArrayBuffer.")
        }
      }
    }
    if (config.logLevel !== undefined && !embed_isWhole(config.logLevel, 0, 5)) {
      throw new Error("Error. 'logLevel' must be a whole number from 0 to 5.")
    }
    if (config.cbStarted !== undefined && typeof config.cbStarted !== "function") {
      throw new Error("Error. 'cbStarted' must be a function.")
    }
    for (i = 0; i < embed_options.length; i++) {
      name = embed_options[i][0]
      known[name] = true
      if (config[name] !== undefined) {
        settings.push([
          embed_options[i][1],
          embed_validate(embed_options[i], config[name]),
        ])
      }
    }
    for (i = 0; i < input_options.length; i++) {
      name = input_options[i][0]
      known[name] = true
      if (config[name] !== undefined) {
        if (typeof config[name] !== "string" || !config[name]) {
          throw new Error(
            "Error. '" + name + "' must be the code of a key " +
              "(KeyboardEvent.code), like 'ArrowUp' or 'KeyZ'."
          )
        }
        keys[name] = config[name]
      }
    }
    for (name in config) {
      if (config.hasOwnProperty(name) && !known.hasOwnProperty(name)) {
        throw new Error("Error. Unknown option '" + name + "'.")
      }
    }

    // The configuration is right: start.
    embed_started = true
    embed_container = config.container
    embed_callback = config.cbStarted || null
    g_logLevel = config.logLevel || LOG_NONE
    for (i = 0; i < settings.length; i++) {
      g_Config[settings[i][0]] = settings[i][1]
    }
    if (config.fonts) {
      g_Config.fonts = config.fonts
    }

    wrapper = document.createElement("div")
    wrapper.style.position = "relative"
    wrapper.style.width = "100%"
    wrapper.style.height = "100%"
    wrapper.style.overflow = "hidden"
    wrapper.style.background = "#000"

    canvas = document.createElement("canvas")
    canvas.width = 480
    canvas.height = 272
    canvas.style.display = "block"
    canvas.style.width = "100%"
    canvas.style.height = "100%"
    wrapper.appendChild(canvas)

    embed_messagebox = document.createElement("div")
    embed_messagebox.style.display = "none"
    embed_messagebox.style.position = "absolute"
    embed_messagebox.style.left = "50%"
    embed_messagebox.style.top = "50%"
    embed_messagebox.style.webkitTransform = "translate(-50%, -50%)"
    embed_messagebox.style.transform = "translate(-50%, -50%)"
    embed_messagebox.style.maxWidth = "80%"
    embed_messagebox.style.maxHeight = "80%"
    embed_messagebox.style.overflow = "auto"
    embed_messagebox.style.padding = "16px 24px"
    embed_messagebox.style.background = "rgba(0, 0, 0, 0.9)"
    embed_messagebox.style.border = "2px solid #888"
    embed_messagebox.style.color = "#ccc"
    embed_messagebox.style.font = "14px Arial, sans-serif"
    embed_messagebox.style.zIndex = "10"
    wrapper.appendChild(embed_messagebox)
    element.appendChild(wrapper)

    if (!GLContext_Init(canvas)) {
      embed_fail("This browser has no WebGL, or it is turned off.")
      return
    }

    try {
      WebAudio_Init()
      WebAudio_SetEnabled(g_Config.bEnableSound)
      PSP_Init({
        name: "",
        data: config.gameFile,
        headless: false,
        warning: function (text) {
          embed_showNotice(text, 15000)
        },
      })
      if (config.savegameFile) {
        Memstick_Import(new Uint8Array(config.savegameFile))
      }
    } catch (e) {
      embed_fail(e.message)
      return
    }

    Input_Init(keys)
    window.addEventListener("blur", embed_onBlur)
    window.addEventListener("focus", embed_onFocus)
    document.addEventListener("visibilitychange", embed_onVisibility)
    wrapper.addEventListener("mousedown", WebAudio_Resume)
    wrapper.addEventListener("touchend", WebAudio_Resume)

    embed_running = true
    embed_lastTime = 0
    window.requestAnimationFrame(embed_frame)
  }

  // Calls cbStarted once. An error in it is thrown apart: it is of the page.
  function embed_notifyStarted() {
    var callback = embed_callback
    embed_callback = null
    if (callback) {
      try {
        callback()
      } catch (e) {
        window.setTimeout(function () {
          throw e
        }, 0)
      }
    }
  }

  function embed_showMessage(text) {
    embed_messagebox.textContent = text
    embed_messagebox.style.display = "block"
  }

  // A message that goes away, while the game goes on.
  function embed_showNotice(text, ms) {
    embed_showMessage(text)
    window.setTimeout(function () {
      if (embed_running && embed_messagebox.textContent === text) {
        embed_messagebox.style.display = "none"
      }
    }, ms)
  }

  // The game can not go on: says why. The page hides its own waiting picture
  // through cbStarted, also here.
  function embed_fail(text) {
    embed_running = false
    WebAudio_SetEnabled(false)
    embed_showMessage(text)
    embed_notifyStarted()
  }

  function embed_isStopped() {
    return embed_paused || embed_unfocused || document.hidden === true
  }

  // The loop: 59.94 emulated frames a second whatever the screen has. When the
  // computer can not keep up the game slows down: it never runs after more than
  // three frames, or it would never catch up.
  function embed_frame(time) {
    var elapsed
    var n = 0

    if (!embed_running) {
      return
    }
    window.requestAnimationFrame(embed_frame)
    if (embed_isStopped()) {
      embed_lastTime = 0
      return
    }
    elapsed = embed_lastTime ? time - embed_lastTime : FRAME_MS
    embed_lastTime = time
    embed_owed = Math.min(embed_owed + elapsed, FRAME_MS * 3)

    try {
      // A frame that is nearly due runs now, so that a 60 Hz screen shows one
      // new picture each time.
      while (embed_owed >= FRAME_MS * 0.9 && n < 3) {
        if (!Core_RunFrame()) {
          // It waits for the browser (Core_Block), or it ended.
          break
        }
        embed_owed -= FRAME_MS
        n++
      }
    } catch (e) {
      ERROR_LOG("CPU", "%s", e.stack || e)
      embed_fail("The emulator stopped: " + e.message)
      return
    }

    if (embed_callback && n) {
      embed_notifyStarted()
    }
    if (coreState === CORE_POWERDOWN) {
      embed_running = false
      WebAudio_SetEnabled(false)
      embed_showMessage("The game has ended.")
    } else if (coreState === CORE_RUNTIME_ERROR) {
      embed_fail("The game crashed (" + core_errorText + ").")
    }
  }

  function embed_updateSound() {
    WebAudio_SetEnabled(g_Config.bEnableSound && !embed_isStopped())
  }

  function embed_onBlur() {
    embed_unfocused = true
    Input_ReleaseAll()
    embed_updateSound()
  }

  function embed_onFocus() {
    embed_unfocused = false
    embed_updateSound()
  }

  function embed_onVisibility() {
    embed_updateSound()
  }

  // Shows the element of the game on the whole screen. Browsers only allow it
  // from a click or a key of the user.
  function requestEmulatorFullscreenPlayStationPortable() {
    var element
    var request
    var result
    if (
      !embed_started ||
      (navigator.userActivation && !navigator.userActivation.isActive)
    ) {
      return
    }
    element = document.getElementById(embed_container)
    if (
      !element ||
      document.fullscreenElement ||
      document.webkitFullscreenElement
    ) {
      return
    }
    request =
      element.requestFullscreen ||
      element.webkitRequestFullscreen ||
      element.mozRequestFullScreen ||
      element.msRequestFullscreen
    try {
      result = request && request.call(element)
      // Newer browsers answer with a Promise: a refusal is not an error.
      if (result && typeof result["then"] === "function") {
        result["then"](null, function () {
          // the game stays in the page
        })
      }
    } catch (e) {
      // an older browser that refuses by throwing
    }
  }

  // Downloads the saves of the memory stick, all in one ZIP file. With nothing
  // saved yet it does nothing. Nothing is kept between visits: this file is the
  // only copy, so it can also be had after the game ended or crashed.
  function downloadSavegamePlayStationPortable() {
    var url
    var link
    if (!embed_started || !Memstick_HasSaves()) {
      return
    }
    url = window.URL.createObjectURL(
      new Blob([Memstick_Export()], { type: "application/zip" })
    )
    link = document.createElement("a")
    link.href = url
    link.download = SAVEGAME_NAME
    link.style.display = "none"
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    window.setTimeout(function () {
      window.URL.revokeObjectURL(url)
    }, 1000)
  }

  // Asks the user for that ZIP file and puts its saves in the memory stick. The
  // game sees them the next time it reads the memory stick. A file that is not
  // one shows a message, and the game goes on.
  function uploadSavegamePlayStationPortable() {
    var input
    if (!embed_running) {
      return
    }
    input = document.createElement("input")
    input.type = "file"
    input.accept = ".zip,application/zip"
    input.style.display = "none"
    input.addEventListener("change", function () {
      var reader = new FileReader()
      if (input.parentNode) {
        input.parentNode.removeChild(input)
      }
      if (!input.files[0]) {
        return
      }
      reader.addEventListener("load", function () {
        try {
          Memstick_Import(new Uint8Array(reader.result))
        } catch (e) {
          embed_showNotice(e.message, 4000)
        }
      })
      reader.readAsArrayBuffer(input.files[0])
    })
    document.body.appendChild(input)
    input.click()
  }

  function toggleSoundPlayStationPortable() {
    if (embed_running) {
      g_Config.bEnableSound = !g_Config.bEnableSound
      WebAudio_Resume()
      embed_updateSound()
    }
  }

  function togglePausePlayStationPortable() {
    if (embed_running) {
      embed_paused = !embed_paused
      embed_updateSound()
    }
  }

  if (globals.window) {
    globals.window["embedPlayStationPortable"] = embedPlayStationPortable
    globals.window["requestEmulatorFullscreenPlayStationPortable"] =
      requestEmulatorFullscreenPlayStationPortable
    globals.window["downloadSavegamePlayStationPortable"] =
      downloadSavegamePlayStationPortable
    globals.window["uploadSavegamePlayStationPortable"] =
      uploadSavegamePlayStationPortable
    globals.window["toggleSoundPlayStationPortable"] =
      toggleSoundPlayStationPortable
    globals.window["togglePausePlayStationPortable"] =
      togglePausePlayStationPortable
  }
