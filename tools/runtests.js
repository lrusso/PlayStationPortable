#!/usr/bin/env node
// Runs the programs of pspautotests that PPSSPP passes (tests_good of its
// test.py) in tools/headless.js, and prints how many pass, by area.
//
// Usage: node tools/runtests.js [options] [NAME]...
//   NAME          only the tests whose name begins so (cpu, threads/mbx...)
//   --tests DIR   the "tests" folder of pspautotests, with its .prx files
//                 (default ../ppsspp/pspautotests/tests)
//   --ppsspp DIR  the folder of PPSSPP, for its test.py and its fonts, which
//                 the font tests expect (default ../ppsspp)
//   --core NAME   "jit" (default) or "interpreter"
//   --jobs N      tests at the same time, 4 at most (default 2)
//   --seconds N   emulated seconds for each (default 60)
//   --wall N      real seconds for each (default 30)
//   --verbose     the first difference of each one that fails
//   --list        only the names
//   --es5         with the library of ES5 only, as headless.js --es5
//
// In Node nothing is drawn: a test with a picture (.expected.bmp or .png next
// to it) only has its text compared. They are counted as "text only".
"use strict"
var cp = require("child_process")
var fs = require("fs")
var path = require("path")

var repo = path.join(__dirname, "..")
var opts = {
  tests: path.join(repo, "../ppsspp/pspautotests/tests"),
  ppsspp: path.join(repo, "../ppsspp"),
  core: "jit",
  jobs: 2,
  seconds: 60,
  wall: 30,
}
var filters = []
var argv = process.argv.slice(2)
var i
for (i = 0; i < argv.length; i++) {
  if (["--verbose", "--list", "--es5"].indexOf(argv[i]) >= 0) {
    opts[argv[i].slice(2)] = true
  } else if (argv[i].slice(0, 2) === "--") {
    opts[argv[i].slice(2)] = argv[i + 1]
    i = i + 1
  } else {
    filters.push(argv[i])
  }
}

function readList() {
  var text = fs.readFileSync(path.join(opts.ppsspp, "test.py"), "utf8")
  var from = text.indexOf("\ntests_good = [")
  return text
    .slice(from, text.indexOf("\n]", from))
    .split("\n")
    .map(function (line) {
      var m = /^\s*"([^"]+)"/.exec(line)
      return m ? m[1] : ""
    })
    .filter(function (name) {
      return (
        name &&
        (!filters.length ||
          filters.some(function (f) {
            return name.slice(0, f.length) === f
          }))
      )
    })
}

// What a test needs besides, as test_flags of test.py.
function flagsOf(name) {
  if (name === "utility/savedata/nomemstick") {
    return ["--no-memstick"]
  }
  if (/^font/.test(name)) {
    return ["--fonts", path.join(opts.ppsspp, "assets/flash0/font")]
  }
  return []
}

function areaOf(name) {
  return name.split("/")[0]
}

var tests = readList()
var results = {}
var next = 0
var running = 0
var started = Date.now()

/* eslint-disable no-console */
function summary() {
  var areas = {}
  var total = { pass: 0, fail: 0, missing: 0, pictures: 0 }
  var failed = []
  tests.forEach(function (name) {
    var r = results[name]
    var a = (areas[areaOf(name)] = areas[areaOf(name)] || {
      pass: 0,
      fail: 0,
      missing: 0,
      pictures: 0,
    })
    a[r.verdict] = a[r.verdict] + 1
    total[r.verdict] = total[r.verdict] + 1
    if (r.picture && r.verdict === "pass") {
      a.pictures = a.pictures + 1
      total.pictures = total.pictures + 1
    }
    if (r.verdict !== "pass") {
      failed.push(name + (r.note ? "  (" + r.note + ")" : ""))
    }
  })
  function row(name, a) {
    console.log(
      (name + "            ").slice(0, 12) +
        ("     " + a.pass).slice(-5) +
        " of " +
        (a.pass + a.fail + a.missing) +
        (a.pictures ? ", " + a.pictures + " of them text only" : "") +
        (a.missing ? ", " + a.missing + " without a .prx" : "")
    )
  }
  console.log("")
  if (failed.length) {
    console.log("Not passed:\n  " + failed.join("\n  ") + "\n")
  }
  Object.keys(areas)
    .sort()
    .forEach(function (name) {
      row(name, areas[name])
    })
  row("TOTAL", total)
  console.log(((Date.now() - started) / 1000).toFixed(0) + " s, " + opts.core)
  process.exit(failed.length ? 1 : 0)
}

function done(name, verdict, note, out) {
  results[name].verdict = verdict
  results[name].note = note
  if (verdict !== "pass") {
    console.log("FAIL " + name + (note ? "  (" + note + ")" : ""))
    if (opts.verbose) {
      console.log(out.split("\n").slice(1).join("\n").replace(/\s+$/, ""))
    }
  } else if (opts.verbose) {
    console.log("pass " + name)
  }
}

function start(name) {
  var file = path.join(path.resolve(opts.tests), name + ".prx")
  var out = ""
  var child
  var timer
  results[name] = {
    picture: [".expected.bmp", ".expected.png"].some(function (e) {
      return fs.existsSync(file.replace(/\.prx$/, e))
    }),
  }
  if (!fs.existsSync(file)) {
    done(name, "missing", "no .prx", "")
    return
  }
  running = running + 1
  child = cp.spawn(
    process.execPath,
    [
      path.join(__dirname, "headless.js"),
      "--compare",
      "--root",
      path.dirname(path.resolve(opts.tests)),
      "--core",
      opts.core,
      "--seconds",
      String(opts.seconds),
      "--wall",
      String(opts.wall),
    ]
      .concat(flagsOf(name))
      .concat(opts.es5 ? ["--es5"] : [])
      .concat([file]),
    { stdio: ["ignore", "pipe", "pipe"] }
  )
  // The limit of headless.js can not stop a loop without end inside a slice.
  timer = setTimeout(
    function () {
      results[name].hung = true
      child.kill("SIGKILL")
    },
    (Number(opts.wall) + 15) * 1000
  )
  function add(data) {
    out = out + data
  }
  child.stdout.on("data", add)
  child.stderr.on("data", add)
  child.on("close", function (code) {
    var note = ""
    clearTimeout(timer)
    running = running - 1
    if (code === 0) {
      done(name, "pass", "", out)
    } else {
      if (results[name].hung) {
        note = "hung"
      } else if (/^NOT ES5/m.test(out)) {
        note = /^NOT ES5.*$/m.exec(out)[0].slice(0, 160)
      } else if (/did not finish/.test(out)) {
        note = "did not finish"
      } else if (/^\s*\w*Error/m.test(out)) {
        note = /^\s*(\w*Error.*)$/m.exec(out)[1].slice(0, 90)
      }
      done(name, "fail", note, out)
    }
    go()
  })
}

function go() {
  while (running < Math.min(4, Number(opts.jobs)) && next < tests.length) {
    next = next + 1
    start(tests[next - 1])
  }
  if (running === 0 && next >= tests.length) {
    summary()
  }
}

if (opts.list) {
  console.log(tests.join("\n"))
} else if (!tests.length) {
  console.log("No test begins so.")
  process.exit(1)
} else {
  go()
}
/* eslint-enable no-console */
