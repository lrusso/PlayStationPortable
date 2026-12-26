  // Core/KeyMap.cpp, Core/ControlMapper.cpp: the keys.
  //
  // JS: the keys come from embedPlayStationPortable (embed.js), by their place
  // on the keyboard (KeyboardEvent.code). Several options can have the same key,
  // which then does them all. Only the keyboard: PPSSPP's support for gamepads
  // and joysticks is left out. The analog stick below is that of the PSP.
  //
  // [option, bit of sceCtrl (0: the analog stick), default key, x, y]
  var input_options = [
    ["up", 0x0010, "ArrowUp"],
    ["down", 0x0040, "ArrowDown"],
    ["left", 0x0080, "ArrowLeft"],
    ["right", 0x0020, "ArrowRight"],
    ["cross", 0x4000, "KeyZ"],
    ["circle", 0x2000, "KeyX"],
    ["square", 0x8000, "KeyA"],
    ["triangle", 0x1000, "KeyS"],
    ["leftTrigger", 0x0100, "KeyQ"],
    ["rightTrigger", 0x0200, "KeyW"],
    ["start", 0x0008, "Space"],
    ["select", 0x0001, "KeyV"],
    ["analogUp", 0, "KeyI", 0, 1],
    ["analogDown", 0, "KeyK", 0, -1],
    ["analogLeft", 0, "KeyJ", -1, 0],
    ["analogRight", 0, "KeyL", 1, 0],
  ]

  var input_bindings = {} // code: [indexes of input_options]
  var input_held = {} // code: true
  var input_buttons = 0 // what the emulator was last told
  var input_x = 0
  var input_y = 0

  function Input_Init(keys) {
    var i
    var code
    input_bindings = {}
    input_held = {}
    for (i = 0; i < input_options.length; i++) {
      code = keys[input_options[i][0]] || input_options[i][2]
      if (!input_bindings.hasOwnProperty(code)) {
        input_bindings[code] = []
      }
      input_bindings[code].push(i)
    }
    window.addEventListener("keydown", input_onKeyDown)
    window.addEventListener("keyup", input_onKeyUp)
  }

  // Whether the key goes to something of the page where text is written.
  function input_isTyping(event) {
    var t = event.target
    return (
      !!t &&
      (t.tagName === "INPUT" ||
        t.tagName === "TEXTAREA" ||
        t.tagName === "SELECT" ||
        t.isContentEditable === true)
    )
  }

  function input_onKeyDown(event) {
    WebAudio_Resume()
    if (event.ctrlKey || event.metaKey || input_isTyping(event)) {
      return
    }
    // The on-screen keyboard of the PSP also takes this one.
    if (
      typeof __UtilityOskIsOpen === "function" &&
      __UtilityOskIsOpen() &&
      __UtilityOskKey(event.key)
    ) {
      event.preventDefault()
      return
    }
    if (input_bindings.hasOwnProperty(event.code)) {
      event.preventDefault()
      input_held[event.code] = true
      Input_Update()
    }
  }

  function input_onKeyUp(event) {
    if (input_held[event.code]) {
      event.preventDefault()
      delete input_held[event.code]
      Input_Update()
    }
  }

  // Nothing is held: the window lost the focus, and the keyup will not come.
  function Input_ReleaseAll() {
    input_held = {}
    Input_Update()
  }

  // Tells the emulator what is held. Called on every key.
  function Input_Update() {
    var buttons = 0
    var x = 0
    var y = 0
    var code
    var list
    var o
    var i

    for (code in input_held) {
      if (input_held.hasOwnProperty(code)) {
        list = input_bindings[code]
        for (i = 0; i < list.length; i++) {
          o = input_options[list[i]]
          buttons |= o[1]
          x += o[3] || 0
          y += o[4] || 0
        }
      }
    }

    x = Math.max(-1, Math.min(1, x))
    y = Math.max(-1, Math.min(1, y))
    if (buttons !== input_buttons) {
      __CtrlUpdateButtons(buttons & ~input_buttons, input_buttons & ~buttons)
      input_buttons = buttons
    }
    if (x !== input_x || y !== input_y) {
      __CtrlSetAnalogXY(0, x, y)
      input_x = x
      input_y = y
    }
  }
