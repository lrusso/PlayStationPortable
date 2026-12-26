// Writes in src/core.js the games of assets/compat.ini that need a
// compatibility flag, only for the flags that the sections read.
//
//   node tools/makecompat.js [--ppsspp DIR] [--check]
//
// --ppsspp DIR  the source of PPSSPP (../ppsspp)
// --check       writes nothing: fails if the lists are not up to date
//
// Run it when a section starts or stops reading a flag. The flags of the PS1
// emulator (POPS) and of the XMB (VSHM) of the PSP are left out with them.

var fs = require("fs")
var path = require("path")


var root = path.join(__dirname, "..")
var args = process.argv.slice(2)
var ppsspp = path.join(root, "..", "ppsspp")
var checkOnly = args.indexOf("--check") >= 0
if (args.indexOf("--ppsspp") >= 0) {
  ppsspp = args[args.indexOf("--ppsspp") + 1]
}

function fail(text) {
  console.log(text)
  process.exit(1)
}

// The flags there are, with their type.
function readFlags() {
  var text = fs.readFileSync(
    path.join(ppsspp, "Core", "Compatibility.h"),
    "utf8"
  )
  var body = /struct CompatFlags \{([\s\S]*?)\n\};/.exec(text)[1]
  var flags = {}
  body.replace(/^\s*(\w+)\s+(\w+);/gm, function (all, type, name) {
    flags[name] = type
  })
  return flags
}

// The flags that the sections read: g_CompatFlags.X, or through a variable
// with compat in its name.
function readUsed(flags) {
  var used = {}
  fs.readdirSync(path.join(root, "src")).forEach(function (file) {
    var text
    if (!/\.js$/.test(file)) {
      return
    }
    text = fs
      .readFileSync(path.join(root, "src", file), "utf8")
      .replace(/^\s*\/\/.*$/gm, "")
    text.replace(
      /\b(?:\w*[cC]ompat\w*)(?:\.flags)?\.([A-Z]\w*)/g,
      function (all, name) {
        if (!flags.hasOwnProperty(name)) {
          fail(file + ": PPSSPP has no compatibility flag " + name)
        }
        used[name] = true
      }
    )
  })
  return used
}

// { section: { game ID: value } }, the first one that there is of each. The
// names of the sections and the IDs are compared without their case.
function readIni() {
  var text = fs.readFileSync(
    path.join(ppsspp, "assets", "compat.ini"),
    "utf8"
  )
  var sections = {}
  var section = null
  text.split(/\r?\n/).forEach(function (line) {
    var m = /^\s*\[([^\]]+)\]/.exec(line)
    var id
    if (m) {
      id = m[1].toUpperCase()
      section = sections[id] = sections[id] || {}
      return
    }
    m = /^\s*([^#;=][^=]*?)\s*=\s*([^#]*?)\s*(#.*)?$/.exec(line)
    if (!m || !section) {
      return
    }
    id = m[1].toUpperCase()
    if (!/^(POPS|VSHM)/.test(id) && !section.hasOwnProperty(id)) {
      section[id] = m[2]
    }
  })
  return sections
}

function listOf(ids) {
  var lines = []
  var line = ""
  ids.forEach(function (id, i) {
    var word = id + (i < ids.length - 1 ? "," : "")
    if (line.length + word.length > 68) {
      lines.push(line)
      line = ""
    }
    line += word
  })
  lines.push(line)
  return lines
    .map(function (text) {
      return JSON.stringify(text)
    })
    .join(" +\n      ")
}

function replaceTable(source, name, rows) {
  var start = source.indexOf("  var " + name + " = {\n")
  var end = source.indexOf("\n  }\n", start)
  if (start < 0 || end < 0) {
    fail("src/core.js has no " + name)
  }
  start = source.indexOf("\n", start) + 1
  return source.slice(0, start) + rows + source.slice(end + 1)
}

function main() {
  var flags = readFlags()
  var used = readUsed(flags)
  var ini = readIni()
  var file = path.join(root, "src", "core.js")
  var source = fs.readFileSync(file, "utf8")
  var games = ""
  var values = ""
  var without = []
  var result
  Object.keys(used)
    .sort()
    .forEach(function (name) {
      var section = ini[name.toUpperCase()] || {}
      var ids = Object.keys(section)
      var number = flags[name] !== "bool"
      ids = ids.filter(function (id) {
        return number || /^(true|1)$/i.test(section[id])
      })
      if (!ids.length) {
        without.push(name)
        return
      }
      if (!number) {
        games += "    " + name + ":\n      " + listOf(ids) + ",\n"
        return
      }
      values += "    " + name + ": {\n"
      ids.forEach(function (id) {
        var value = Number(section[id])
        if (flags[name] !== "float" || isNaN(value)) {
          fail(name + ": " + id + " has a value that is not a number")
        }
        values += "      " + (/^[A-Z]\w*$/.test(id) ? id : JSON.stringify(id))
        values += ": " + value + ",\n"
      })
      values += "    },\n"
    })
  result = replaceTable(source, "compat_games", games)
  result = replaceTable(result, "compat_values", values)
  console.log(
    Object.keys(used).length +
      " flags are read. Without a PSP game in compat.ini: " +
      (without.join(", ") || "none")
  )
  if (result === source) {
    console.log("The lists of src/core.js are up to date")
  } else if (checkOnly) {
    fail("The lists of src/core.js are old: run node tools/makecompat.js")
  } else {
    fs.writeFileSync(file, result)
    console.log("Written in src/core.js")
  }
}

main()
