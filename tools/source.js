// What the tools share: the text of PlayStationPortable.js, the section that a line
// is in, and the formatting.
//
//   var source = require("./source.js")
//   source.read()                the text of the file
//   source.read({ test: true })  the same with a hook that the file does not have:
//                                PSP_TEST_HOOK gets a function that evaluates code
//                                inside the emulator. It is at the end, so the
//                                lines are those of the file.
//   source.sectionOf(line)       the name of the section, without .js ("header"
//                                before the first one)
//   source.locate(line)          "PlayStationPortable.js:7690 (jit.js)"
//   source.write(text)           formats the text and writes it in the file
"use strict"
var childProcess = require("child_process")
var fs = require("fs")
var os = require("os")
var path = require("path")

var ROOT = path.join(__dirname, "..")
var NAME = "PlayStationPortable.js"
var FILE = path.join(ROOT, NAME)
var CLOSE = "\n})()\n"
var HOOK = "\n\n  PSP_TEST_HOOK(function (code) {\n    return eval(code)\n  })"
var lines = null

function read(options) {
  var text = fs.readFileSync(FILE, "utf8")
  lines = text.split("\n")
  if (!options || !options.test) {
    return text
  }
  if (text.slice(-CLOSE.length) !== CLOSE) {
    throw new Error(NAME + ' does not end with the line "})()" of its function')
  }
  return text.slice(0, -CLOSE.length) + HOOK + CLOSE
}

function sectionOf(line) {
  var i
  var m
  if (!lines) {
    read()
  }
  for (i = Math.min(line, lines.length) - 1; i >= 0; i--) {
    m = /^ {2}\/\/### (\S+)\.js #+$/.exec(lines[i])
    if (m) {
      return m[1]
    }
  }
  return "header"
}

function locate(line) {
  return NAME + ":" + line + " (" + sectionOf(line) + ".js)"
}

// tools/prettier.js formats every file of the folder it runs in.
function write(text) {
  var folder = fs.mkdtempSync(path.join(os.tmpdir(), "psp-format-"))
  var file = path.join(folder, NAME)
  var result
  try {
    fs.writeFileSync(file, text)
    result = childProcess.spawnSync(
      process.execPath,
      [path.join(__dirname, "prettier.js"), "fix"],
      { cwd: folder, encoding: "utf8" }
    )
    if (result.status !== 0 || /error/.test(result.stdout)) {
      throw new Error("Prettier: " + result.stdout + result.stderr)
    }
    fs.writeFileSync(FILE, fs.readFileSync(file, "utf8"))
    lines = null
  } finally {
    fs.rmSync(folder, { recursive: true, force: true })
  }
}

module.exports = { read: read, sectionOf: sectionOf, locate: locate, write: write }
