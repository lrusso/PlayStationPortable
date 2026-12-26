#!/usr/bin/env node
// Makes the table of the section flash0fonts.js of PlayStationPortable.js: the free
// fonts that PPSSPP ships to stand in for those of the firmware (assets/flash0/font),
// deflated and in base64. Run tools/minify.js after it.
//
// jpn0.pgf and kr0.pgf stay out: 4.7 MB deflated. A page that wants them (or
// the real fonts of a PSP) gives them in the option "fonts".
//
// Usage: node tools/makefonts.js [FOLDER]
//   FOLDER  by default ../ppsspp/assets/flash0/font
"use strict"
var fs = require("fs")
var path = require("path")
var zlib = require("zlib")
var emulator = require("./source.js")

var ROOT = path.join(__dirname, "..")
var folder =
  process.argv[2] || path.join(ROOT, "..", "ppsspp", "assets", "flash0", "font")

function number(name) {
  return Number(name.replace(/\D/g, ""))
}

var names = fs
  .readdirSync(folder)
  .filter(function (name) {
    return /^ltn\d+\.pgf$/.test(name)
  })
  .sort(function (a, b) {
    return number(a) - number(b)
  })

var source = emulator.read()
var start = source.indexOf("  var flash0_fontData = {\n")
var end = source.indexOf("\n  }\n", start)
var rows = names.map(function (name) {
  var data = fs.readFileSync(path.join(folder, name))
  var packed = zlib.deflateRawSync(data, { level: 9, memLevel: 9 })
  return (
    JSON.stringify(name) +
    ": [" +
    data.length +
    ', "' +
    packed.toString("base64") +
    '"],'
  )
})
if (start < 0 || end < 0) {
  throw new Error("PlayStationPortable.js has no flash0_fontData")
}
start = source.indexOf("\n", start) + 1
emulator.write(source.slice(0, start) + rows.join("\n") + source.slice(end))
// eslint-disable-next-line
console.log(names.length + " fonts, " + source.length + " bytes")
