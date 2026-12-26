#!/usr/bin/env node
// Makes src/flash0fonts.js: the free fonts that PPSSPP ships to stand in for
// those of the firmware (assets/flash0/font), deflated and in base64.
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

var ROOT = path.join(__dirname, "..")
var folder =
  process.argv[2] || path.join(ROOT, "..", "ppsspp", "assets", "flash0", "font")
var out = path.join(ROOT, "src", "flash0fonts.js")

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

var text = [
  "  // assets/flash0/font of PPSSPP: free fonts in the place of those of the",
  "  // firmware (they are not Sony's). Made by tools/makefonts.js: change that, not",
  "  // this file. Each one: size, and the file deflated in base64.",
  "  //",
  "  // JS: jpn0.pgf and kr0.pgf are not here (4.7 MB deflated). Without them, sceFont",
  "  // goes on without those fonts, as in PPSSPP. The page can give them, or any",
  "  // other, in g_Config.fonts: { name: ArrayBuffer }.",
  "  var flash0_fontData = {",
]
names.forEach(function (name) {
  var data = fs.readFileSync(path.join(folder, name))
  var packed = zlib.deflateRawSync(data, { level: 9, memLevel: 9 })
  text.push(
    '    "' + name + '": [' + data.length + ', "' + packed.toString("base64") + '"],'
  )
})
text = text.concat([
  "  }",
  "  var flash0_fonts = null",
  "",
  "  function flash0_decodeBase64(s) {",
  '    var letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"',
  "    var values = new Uint8Array(128)",
  "    var length = Math.floor((s.replace(/=+$/, \"\").length * 3) / 4)",
  "    var out = new Uint8Array(length)",
  "    var bits = 0",
  "    var n = 0",
  "    var o = 0",
  "    var i",
  "    for (i = 0; i < 64; i++) {",
  "      values[letters.charCodeAt(i)] = i",
  "    }",
  "    for (i = 0; o < length; i++) {",
  "      bits = ((bits << 6) | values[s.charCodeAt(i)]) & 0xffffff",
  "      n += 6",
  "      if (n >= 8) {",
  "        n -= 8",
  "        out[o++] = bits >> n",
  "      }",
  "    }",
  "    return out",
  "  }",
  "",
  "  // { name: Uint8Array }, with those of the page in front of ours.",
  "  function flash0_GetFonts() {",
  "    var fonts = {}",
  "    var given = g_Config.fonts || {}",
  "    var name",
  "    if (!flash0_fonts) {",
  "      flash0_fonts = {}",
  "      for (name in flash0_fontData) {",
  "        if (flash0_fontData.hasOwnProperty(name)) {",
  "          flash0_fonts[name] = inflateRaw(",
  "            flash0_decodeBase64(flash0_fontData[name][1]),",
  "            flash0_fontData[name][0]",
  "          )",
  "        }",
  "      }",
  "      flash0_fontData = null",
  "    }",
  "    for (name in flash0_fonts) {",
  "      if (flash0_fonts.hasOwnProperty(name)) {",
  "        fonts[name] = flash0_fonts[name]",
  "      }",
  "    }",
  "    for (name in given) {",
  "      if (given.hasOwnProperty(name)) {",
  "        fonts[name.toLowerCase()] = new Uint8Array(given[name])",
  "      }",
  "    }",
  "    return fonts",
  "  }",
  "",
])
fs.writeFileSync(out, text.join("\n"))
// eslint-disable-next-line
console.log(names.length + " fonts, " + text.join("\n").length + " bytes")
