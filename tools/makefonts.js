#!/usr/bin/env node
// Makes the table of the section flash0fonts.js of PlayStationPortable.js: the free
// fonts that PPSSPP ships to stand in for those of the firmware (assets/flash0/font),
// deflated and in base64, and the font of its system dialogs. Run tools/minify.js
// after it.
//
// jpn0.pgf and kr0.pgf are most of the file: 4.7 MB deflated, 6.3 MB in base64.
// Without them the Japanese and Korean texts of the system would not be drawn, and
// the games that ask for the Japanese font for any text would get another one.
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

// ltn0 to ltn15, and then jpn0 and kr0.
function number(name) {
  var n = Number(name.replace(/\D/g, ""))
  return /^ltn/.test(name) ? n : 100 + name.charCodeAt(0)
}

var names = fs
  .readdirSync(folder)
  .filter(function (name) {
    return /^(ltn\d+|jpn0|kr0)\.pgf$/.test(name)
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
source = source.slice(0, start) + rows.join("\n") + source.slice(end)
source = source.replace(/( {2}var ppge_fontData =\s+)"[^"]*"/, function (_, head) {
  var file = path.join(folder, "..", "..", "Roboto_SemiCondensed-Regular.ttf")
  return head + JSON.stringify(fs.readFileSync(file).toString("base64"))
})
emulator.write(source)
// eslint-disable-next-line
console.log(names.length + " fonts, " + source.length + " bytes")
