#!/usr/bin/env node
// Makes PlayStationPortable.js from src/, in the order of src/sections.json.
// A section whose file does not exist yet is left out. One that does not parse
// is replaced by its last good copy (tools/out/good), with a warning, so that
// several people can work on different sections at once.
//
// Usage: node tools/build.js [--out FILE]
"use strict"
var fs = require("fs")
var path = require("path")
var acorn = require("acorn")

var ROOT = path.join(__dirname, "..")

var GOOD = path.join(__dirname, "out", "good")

function readSection(name) {
  var file = path.join(ROOT, "src", name + ".js")
  var good = path.join(GOOD, name + ".js")
  var body
  var temp
  if (!fs.existsSync(file)) {
    return null
  }
  body = fs.readFileSync(file, "utf8")
  if (name === "header" || name === "footer") {
    return body
  }
  try {
    acorn.parse(body, { ecmaVersion: 5, allowReturnOutsideFunction: true })
  } catch (e) {
    // eslint-disable-next-line
    console.error(
      "WARNING: src/" + name + ".js:" + e.loc.line + " does not parse as ES5: " + e.message
    )
    return fs.existsSync(good) ? fs.readFileSync(good, "utf8") : ""
  }
  if (!fs.existsSync(good) || fs.readFileSync(good, "utf8") !== body) {
    fs.mkdirSync(GOOD, { recursive: true })
    temp = good + "." + process.pid
    fs.writeFileSync(temp, body)
    fs.renameSync(temp, good)
  }
  return body
}

function build() {
  var names = JSON.parse(
    fs.readFileSync(path.join(ROOT, "src", "sections.json"), "utf8")
  )
  var text = ""
  var map = []
  var line = 1
  names.forEach(function (name) {
    var body = readSection(name)
    if (body === null) {
      return
    }
    if (body && body.charAt(body.length - 1) !== "\n") {
      body += "\n"
    }
    if (name !== "header") {
      body =
        "\n  //### " +
        name +
        ".js " +
        new Array(Math.max(3, 66 - name.length)).join("#") +
        "\n\n" +
        body
    }
    map.push({ name: name, line: line, skip: name === "header" ? 0 : 3 })
    line += body.split("\n").length - 1
    text += body
  })
  return { text: text, map: map }
}

// The section and line in src/ of a line of the whole file.
function locate(map, line) {
  var i
  for (i = map.length - 1; i >= 0; i--) {
    if (line >= map[i].line) {
      return "src/" + map[i].name + ".js:" + (line - map[i].line + 1 - map[i].skip)
    }
  }
  return "?:" + line
}

module.exports = { build: build, locate: locate, ROOT: ROOT }

if (require.main === module) {
  var i = process.argv.indexOf("--out")
  var out = i > 0 ? process.argv[i + 1] : path.join(ROOT, "PlayStationPortable.js")
  fs.writeFileSync(out, build().text)
}
