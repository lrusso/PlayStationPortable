#!/usr/bin/env node
// Runs the emulator in Node, without a screen or sound.
//
// Usage: node tools/headless.js [options] FILE...
//   FILE          a .prx, .elf, .pbp, .iso or .cso
//   --compare     FILE is a pspautotests program: compare its output with the
//                 .expected file next to it
//   --root DIR    the folder that the program sees as host0:/ and umd0:/
//   --seconds N   stop after N emulated seconds (default 10)
//   --wall N      stop after N real seconds (default 60)
//   --core NAME   "jit" (default) or "interpreter"
//   --log N       log level, 0 to 5 (default 0)
//   --fonts DIR   the fonts that there are here (jpn0.pgf, kr0.pgf...) go to
//                 flash0:/font, in front of those of the emulator
//   --no-memstick no memory stick in the slot
//   --eval CODE   run CODE inside the emulator at the end and print its value
//   --unimpl      list the system functions called that do not exist
//   --quiet       with --compare, only the verdicts
//   --es5         take away from the emulator the library that came after ES5
//                 (es5only.js), and check that the code that it makes (the JIT,
//                 the vertex decoder) is ES5 too. It needs acorn (npm install
//                 in tools/). Slower: there is no Math.imul
//
// It uses what core.js gives (see AGENTS.md, "The core"): PSP_Init, which
// boots, Core_RunFor, which runs some emulated microseconds, and coreState.
"use strict"
var fs = require("fs")
var path = require("path")
var vm = require("vm")
var source = require("./source.js")

var opts = { seconds: 10, wall: 60, core: "jit", log: 0, files: [] }
var argv = process.argv.slice(2)
var i
for (i = 0; i < argv.length; i++) {
  if (
    [
      "--root",
      "--seconds",
      "--wall",
      "--core",
      "--log",
      "--fonts",
      "--eval",
    ].indexOf(argv[i]) >= 0
  ) {
    opts[argv[i].slice(2)] = argv[i + 1]
    i = i + 1
  } else if (argv[i].slice(0, 2) === "--") {
    opts[argv[i].slice(2)] = true
  } else {
    opts.files.push(argv[i])
  }
}

// Goes in the place of Function in the emulator: check sees each function made
// from text.
function watchFunction(global, check) {
  var Original = global.Function
  function Watched() {
    var names = [].slice.call(arguments)
    var body = names.pop()
    check(names.join(","), body)
    return Original.apply(null, arguments)
  }
  Watched.prototype = Original.prototype
  global.Function = Watched
}

var made = 0
var notES5 = []

function onlyES5(context) {
  var acorn = require("acorn")
  vm.runInContext(require("./es5only.js").source, context)
  vm.runInContext("(" + watchFunction.toString() + ")", context)(
    vm.runInContext("this", context),
    function (names, body) {
      made = made + 1
      try {
        acorn.parse("(function (" + names + ") {" + body + "\n})", {
          ecmaVersion: 5,
        })
      } catch (e) {
        notES5.push(
          e.message + " in: " + body.slice(Math.max(0, e.pos - 60), e.pos + 40)
        )
      }
    }
  )
}

// A new copy of the emulator. Returns run(code), which evaluates code inside.
function load() {
  var run = null
  var context = vm.createContext({
    console: console,
    setTimeout: setTimeout,
    clearTimeout: clearTimeout,
    performance: performance,
    PSP_TEST_HOOK: function (r) {
      run = r
    },
  })
  context.window = undefined
  if (opts.es5) {
    onlyES5(context)
  }
  vm.runInContext(source.read({ test: true }), context, {
    filename: "PlayStationPortable.js",
  })
  return run
}

function where(e) {
  return String(e.stack).replace(
    /PlayStationPortable\.js:(\d+)/g,
    function (_all, line) {
      return source.locate(Number(line))
    }
  )
}

function runFile(file) {
  var emu = load()
  var data = fs.readFileSync(file)
  var output = []
  var start = Date.now()
  var us = 0
  var error = null
  var result = {}
  var api = emu(
    "({init:function(o){return PSP_Init(o)},run:function(n){Core_RunFor(n)}," +
      "state:function(){return coreState},config:g_Config," +
      "log:function(n){g_logLevel=n},jit:CPU_CORE_JIT,int:CPU_CORE_INTERPRETER," +
      "running:function(){return coreState===CORE_RUNNING_CPU||coreState===CORE_NEXTFRAME}})"
  )
  api.log(Number(opts.log))
  api.config.iCpuCore = opts.core === "interpreter" ? api.int : api.jit
  api.config.bMemStickInserted = !opts["no-memstick"]
  if (opts.fonts) {
    fs.readdirSync(opts.fonts).forEach(function (name) {
      if (/\.pgf$/i.test(name)) {
        api.config.fonts[name] = new Uint8Array(
          fs.readFileSync(path.join(opts.fonts, name))
        ).buffer
      }
    })
  }
  try {
    api.init({
      name: opts.root
        ? path.relative(path.resolve(opts.root), path.resolve(file))
        : path.basename(file),
      data: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
      headless: true,
      // the program writes here (stdout and emulator: devctl)
      output: function (text) {
        output.push(text)
      },
      // files of the computer seen by the program: returns a Uint8Array, the
      // names in a folder (those of folders end in "/"), or null
      hostFile: function (name) {
        var p = path.join(opts.root || path.dirname(file), name)
        if (!fs.existsSync(p)) {
          return null
        }
        if (fs.statSync(p).isDirectory()) {
          return emu("[]").concat(
            fs.readdirSync(p, { withFileTypes: true }).map(function (e) {
              return e.name + (e.isDirectory() ? "/" : "")
            })
          )
        }
        return new Uint8Array(fs.readFileSync(p))
      },
    })
    while (
      api.running() &&
      us < opts.seconds * 1e6 &&
      Date.now() - start < opts.wall * 1000
    ) {
      api.run(16683)
      us = us + 16683
    }
  } catch (e) {
    error = where(e)
  }
  result.output = output.join("")
  result.error = error
  result.seconds = us / 1e6
  result.wall = (Date.now() - start) / 1000
  result.finished = !api.running()
  if (opts.eval) {
    result.value = emu(opts.eval)
  }
  if (opts.unimpl) {
    result.unimpl = emu("hle_unimplemented")
  }
  return result
}

function lines(text) {
  return text.replace(/\r/g, "").replace(/\s+$/, "").split("\n")
}

function firstDifference(a, b) {
  var n = 0
  while (
    n < a.length &&
    n < b.length &&
    a[n].replace(/\s+$/, "") === b[n].replace(/\s+$/, "")
  ) {
    n = n + 1
  }
  return n === a.length && n === b.length ? -1 : n
}

var failed = 0
opts.files.forEach(function (file) {
  var r = runFile(file)
  var expected
  var got
  var want
  var n
  /* eslint-disable */
  if (opts.compare) {
    expected = file.replace(/\.(prx|elf|pbp|iso|cso)$/i, ".expected")
    // Without one there is only a picture, and the output must be empty.
    want = lines(fs.existsSync(expected) ? fs.readFileSync(expected, "utf8") : "")
    got = lines(r.output)
    n = firstDifference(got, want)
    if (n < 0 && !r.error) {
      console.log("PASS " + file)
    } else {
      failed++
      console.log("FAIL " + file + (r.finished ? "" : " (did not finish)"))
      if (!opts.quiet) {
        if (n >= 0) {
          console.log("  line " + (n + 1) + " of " + want.length)
          console.log("  - " + want[n])
          console.log("  + " + got[n])
        }
        if (r.error) {
          console.log("  " + r.error.split("\n").slice(0, 8).join("\n  "))
        }
      }
    }
  } else {
    console.log(r.output)
    if (r.error) {
      failed++
      console.log("ERROR " + r.error)
    }
    console.log(
      "-- " +
        r.seconds.toFixed(2) +
        " emulated s in " +
        r.wall.toFixed(2) +
        " s" +
        (r.finished ? ", finished" : ", still running")
    )
  }
  if (r.value !== undefined) {
    console.log("eval:", r.value)
  }
  if (r.unimpl) {
    console.log("unimplemented:", JSON.stringify(r.unimpl, null, 1))
  }
  /* eslint-enable */
})
/* eslint-disable no-console */
if (opts.es5) {
  console.log("code made while running: " + made + " functions")
  notES5.forEach(function (text) {
    console.log("NOT ES5 " + text)
  })
}
/* eslint-enable no-console */
// A pipe takes the output in parts: not before the last one.
process.stdout.write("", function () {
  process.exit(failed || notES5.length ? 1 : 0)
})
