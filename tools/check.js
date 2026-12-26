#!/usr/bin/env node
// Checks that the port is plain ES5, syntax and library, and that its names are
// right. It is the checker of the user's Doom port, adapted.
//
// Usage: node tools/check.js [--file section]... [--load]
//   --file  only the problems of that section (its name, without .js)
//
//  1. Parses PlayStationPortable.js as ES5 (acorn, ecmaVersion 5). It must be
//     comments, "use strict" and one function that is called, nothing else
//     ("WRAPPER"). Parses too the script that the page loads (the minified one)
//     and the script inside PlayStationPortable.htm.
//  2. Reports the names declared more than once at the top level of the function,
//     and those that nobody declares.
//  3. Reports code that runs while the file loads (outside of the function
//     declarations) and uses a variable that is declared further down. (A function
//     can be used before its declaration, from any section.)
//  4. Reports any use of the storage of the browser: the port must not remember
//     anything between visits.
//  5. Reports the parts of the library that came after ES5 (Math.imul,
//     Object.assign, [].fill, "".includes, a Promise's then, regular expression
//     flags other than g, i and m...), which the syntax check does not see. What
//     the port uses only when the browser has it is written as a property in quotes
//     (Math["imul"]) and is in OPTIONAL, with the way that there is without it. The
//     methods that typed arrays only got in ES2015 (slice, indexOf...) can not be
//     told from those of arrays by name: --es5 of the other tools runs the emulator
//     without them.
//  6. With --load: runs the script that the page loads, and PlayStationPortable.js,
//     where there is only the library of ES5 (es5only.js). They must give the page
//     the six functions of embed.js and nothing else ("LEAK").
//
// The code that the emulator makes while it runs (the JIT, the vertex decoder) is
// checked by headless.js --es5 and runtests.js --es5.
//
// It needs acorn: npm install in tools/.
"use strict"
var acorn = require("acorn")
var fs = require("fs")
var path = require("path")
var vm = require("vm")
var source = require("./source.js")

var ROOT = path.join(__dirname, "..")
var NAME = "PlayStationPortable.js"
var PAGE = "PlayStationPortable.htm"
var EXPORTS = [
  "embedPlayStationPortable",
  "requestEmulatorFullscreenPlayStationPortable",
  "downloadSavegamePlayStationPortable",
  "uploadSavegamePlayStationPortable",
  "toggleSoundPlayStationPortable",
  "togglePausePlayStationPortable",
]

function setOf(words) {
  var set = Object.create(null)
  words.split(" ").forEach(function (word) {
    set[word] = true
  })
  return set
}

// The names of the browser that the port uses.
var BUILTINS = setOf(
  "undefined NaN Infinity Object Function Array String Number Boolean Math Date RegExp Error " +
    "TypeError RangeError SyntaxError JSON parseInt parseFloat isNaN isFinite encodeURIComponent " +
    "decodeURIComponent escape unescape eval arguments Int8Array Uint8Array Uint8ClampedArray " +
    "Int16Array Uint16Array Int32Array Uint32Array Float32Array Float64Array ArrayBuffer DataView " +
    "window document navigator console setTimeout clearTimeout setInterval clearInterval " +
    "performance requestAnimationFrame cancelAnimationFrame URL Blob File FileReader Image atob btoa"
)
var STORAGE = setOf("localStorage sessionStorage indexedDB cookie openDatabase")
// What ES5.1 has: the static members of its objects. The others came later.
var ES5_STATICS = {
  Object: setOf(
    "prototype create defineProperty defineProperties getPrototypeOf getOwnPropertyDescriptor " +
      "getOwnPropertyNames keys freeze isFrozen seal isSealed preventExtensions isExtensible"
  ),
  Array: setOf("prototype isArray"),
  String: setOf("prototype fromCharCode"),
  Number: setOf(
    "prototype MAX_VALUE MIN_VALUE NaN NEGATIVE_INFINITY POSITIVE_INFINITY"
  ),
  Math: setOf(
    "E LN10 LN2 LOG2E LOG10E PI SQRT1_2 SQRT2 abs acos asin atan atan2 ceil cos exp floor log " +
      "max min pow random round sin sqrt tan"
  ),
  Date: setOf("prototype now parse UTC"),
  JSON: setOf("parse stringify"),
  Function: setOf("prototype"),
  RegExp: setOf("prototype"),
}
var NEW_GLOBALS = setOf(
  "Map Set WeakMap WeakSet Promise Symbol Reflect Proxy globalThis BigInt BigInt64Array " +
    "BigUint64Array Atomics SharedArrayBuffer WeakRef FinalizationRegistry AggregateError Iterator " +
    "queueMicrotask structuredClone Intl WebAssembly TextDecoder TextEncoder fetch Worker " +
    "AudioWorkletNode VideoDecoder EncodedVideoChunk"
)
// Methods that no object of ES5 has.
var NEW_METHODS = setOf(
  "fill find findIndex findLast findLastIndex copyWithin includes entries values flat flatMap at " +
    "startsWith endsWith repeat padStart padEnd codePointAt normalize trimStart trimEnd trimLeft " +
    "trimRight matchAll replaceAll then catch finally toSorted toReversed toSpliced with"
)
// Methods of the port itself with one of those names.
var OWN_METHODS = setOf("this.find fs.find this.fill")
// What is used only when the browser has it, as a property in quotes:
//   imul clz32 fround  common.js has its own
//   fill               common.js, fillArray: a loop
//   then               the answer of a function of the browser that may give a
//                      Promise (play, resume, requestFullscreen, WebCodecs)
var OPTIONAL = setOf("imul clz32 fround fill then")
// The function of the page that answers a Promise of the browser, where there is one.
var PAGE_PROMISES = "requestWakeLock"

var only = []
var doLoad = false
var problems = 0
var i
for (i = 2; i < process.argv.length; i++) {
  if (process.argv[i] === "--file") {
    only.push(process.argv[i + 1].replace(/\.js$/, ""))
    i = i + 1
  } else if (process.argv[i] === "--load") {
    doLoad = true
  } else {
    // eslint-disable-next-line
    console.log("unknown option " + process.argv[i])
    process.exit(1)
  }
}

function problem(text) {
  problems = problems + 1
  // eslint-disable-next-line
  console.log(text)
}

function problemAt(line, kind, text) {
  if (!only.length || only.indexOf(source.sectionOf(line)) >= 0) {
    problem(kind + " at " + source.locate(line) + ": " + text)
  }
}

function parse(code, name, line0) {
  try {
    return acorn.parse(code, {
      ecmaVersion: 5,
      sourceType: "script",
      locations: true,
    })
  } catch (e) {
    problem(
      "SYNTAX (ES5) " +
        (name === NAME
          ? source.locate(e.loc.line)
          : name + ":" + (line0 + e.loc.line) + ":" + e.loc.column) +
        ": " +
        e.message
    )
    return null
  }
}

// Calls visit for each node inside of this one.
function children(node, visit) {
  var k
  var v
  var j
  for (k in node) {
    v = node[k]
    if (k === "loc" || !v) {
      continue
    }
    if (Array.isArray(v)) {
      for (j = 0; j < v.length; j++) {
        if (v[j] && typeof v[j].type === "string") {
          visit(v[j], k)
        }
      }
    } else if (typeof v.type === "string") {
      visit(v, k)
    }
  }
}

// ---------------------------------------------------------------- the function
// "use strict", then ";(function () { ... })()". Without a semicolon of its own,
// "use strict" ends at the ";" that starts the line of the function.
function codeOf(ast) {
  var b = ast.body
  var call =
    b.length === 2 && b[1].type === "ExpressionStatement" ? b[1].expression : null
  if (
    call &&
    b[0].type === "ExpressionStatement" &&
    b[0].expression.value === "use strict" &&
    call.type === "CallExpression" &&
    call.arguments.length === 0 &&
    call.callee.type === "FunctionExpression" &&
    call.callee.params.length === 0
  ) {
    return call.callee.body
  }
  problem(
    "WRAPPER " +
      NAME +
      ' must be "use strict" and then ;(function () { ... })(), nothing else'
  )
  return ast
}

// ---------------------------------------------------------------- names
var declared = Object.create(null) // name -> { line, isFunction }

function declare(node, isFunction) {
  var before = declared[node.name]
  var line = node.loc.start.line
  if (before) {
    problemAt(
      line,
      "DUPLICATE",
      node.name + ", already declared at " + source.locate(before.line)
    )
    return
  }
  declared[node.name] = { line: line, isFunction: isFunction }
}

function declareAll(node) {
  if (node.type === "FunctionDeclaration") {
    declare(node.id, true)
    return
  }
  if (node.type === "FunctionExpression") {
    return
  }
  if (node.type === "VariableDeclarator") {
    declare(node.id, false)
  }
  children(node, declareAll)
}

function scopeOf(fn) {
  var names = Object.create(null)
  names["arguments"] = true
  fn.params.forEach(function (p) {
    names[p.name] = true
  })
  if (fn.type === "FunctionExpression" && fn.id) {
    names[fn.id.name] = true
  }
  function collect(node) {
    if (node.type === "FunctionDeclaration") {
      names[node.id.name] = true
      return
    }
    if (node.type === "FunctionExpression") {
      return
    }
    if (node.type === "VariableDeclarator") {
      names[node.id.name] = true
    }
    children(node, collect)
  }
  children(fn.body, collect)
  return names
}

function checkName(node, scopes, loadTime) {
  var name = node.name
  var line = node.loc.start.line
  var i2
  var d
  for (i2 = scopes.length - 1; i2 >= 0; i2--) {
    if (scopes[i2][name]) {
      return
    }
  }
  d = declared[name]
  if (!d) {
    if (!BUILTINS[name] && !NEW_GLOBALS[name] && !STORAGE[name]) {
      problemAt(line, "UNDECLARED", name)
    }
    return
  }
  if (loadTime && d.line > line && !d.isFunction) {
    problemAt(
      line,
      "USED TOO EARLY",
      name + ", while the file loads: it is declared at " + source.locate(d.line)
    )
  }
}

function checkNames(node, scopes, loadTime) {
  children(node, function (n, key) {
    var scope
    if (n.type === "FunctionDeclaration" || n.type === "FunctionExpression") {
      // A function given to another one or called right away runs at load time;
      // one that is kept in a variable or an object does not.
      checkNames(
        n.body,
        scopes.concat([scopeOf(n)]),
        loadTime && node.type === "CallExpression"
      )
      return
    }
    if (n.type === "CatchClause") {
      scope = Object.create(null)
      scope[n.param.name] = true
      checkNames(n.body, scopes.concat([scope]), loadTime)
      return
    }
    if (n.type === "Identifier") {
      if (
        (node.type === "MemberExpression" && key === "property" && !node.computed) ||
        (node.type === "Property" && key === "key") ||
        key === "label"
      ) {
        return
      }
      checkName(n, scopes, loadTime)
      return
    }
    checkNames(n, scopes, loadTime)
  })
}

// ---------------------------------------------------------------- ES5 library
// Calls report(line, kind, text) for each use of what came later, or of storage.
// promises: the function where a Promise can be answered.
function checkLibrary(ast, report, promises) {
  function member(node, line, fname) {
    var obj = node.object
    var name = node.property.name
    var from = obj.type === "Identifier" ? obj.name : obj.type
    if (obj.type === "ThisExpression") {
      from = "this"
    }
    if (node.computed) {
      if (node.property.type !== "Literal") {
        return
      }
      name = String(node.property.value)
      if (OPTIONAL[name]) {
        return
      }
    }
    if (STORAGE[name]) {
      report(line, "STORAGE", name)
    } else if (ES5_STATICS[from]) {
      if (!ES5_STATICS[from][name]) {
        report(line, "NOT ES5", from + "." + name)
      }
    } else if (
      (NEW_METHODS[name] || name === "keys") &&
      node.called &&
      !OWN_METHODS[from + "." + name] &&
      !(fname === promises && (name === "then" || name === "catch"))
    ) {
      report(line, "NOT ES5", "." + name + "()")
    }
  }

  function visit(node, parent, key, fname) {
    var line = node.loc.start.line
    if (node.type === "FunctionDeclaration") {
      fname = node.id.name
    }
    if (node.type === "CallExpression") {
      node.callee.called = true
    }
    if (node.type === "MemberExpression") {
      member(node, line, fname)
    } else if (node.type === "Identifier") {
      if (
        !(parent.type === "MemberExpression" && key === "property") &&
        !(parent.type === "Property" && key === "key")
      ) {
        if (NEW_GLOBALS[node.name]) {
          report(line, "NOT ES5", node.name)
        } else if (STORAGE[node.name] && node.name !== "cookie") {
          report(line, "STORAGE", node.name)
        }
      }
    } else if (node.type === "Literal" && node.regex) {
      if (/[^gim]/.test(node.regex.flags)) {
        report(line, "NOT ES5", "flags of /" + node.regex.pattern + "/")
      }
    }
    children(node, function (n, k) {
      visit(n, node, k, fname)
    })
  }
  visit(ast, null, "", "")
}

// ---------------------------------------------------------------- run
// Runs a script as the page does, with the library of ES5 only.
function load(name) {
  var context = {
    console: console,
    performance: {
      now: function () {
        return Date.now()
      },
    },
    setTimeout: setTimeout,
    clearTimeout: clearTimeout,
  }
  var before
  var added
  var line
  context.window = context
  context.location = { protocol: "file:", host: "" }
  vm.createContext(context)
  vm.runInContext(require("./es5only.js").source, context)
  before = Object.getOwnPropertyNames(context)
  try {
    vm.runInContext(fs.readFileSync(path.join(ROOT, name), "utf8"), context, {
      filename: name,
    })
  } catch (e) {
    // the first line of the stack is "name:line"
    line = Number((/:(\d+)/.exec(String(e.stack).split("\n")[0]) || [])[1])
    problem(
      "LOAD ERROR at " +
        (name === NAME && line ? source.locate(line) : name) +
        ": " +
        e
    )
    return
  }
  added = Object.getOwnPropertyNames(context).filter(function (n) {
    return before.indexOf(n) < 0
  })
  if (added.slice().sort().join() !== EXPORTS.slice().sort().join()) {
    problem(
      "LEAK " + name + " gives the page " + added.join(", ") + ", not only the six"
    )
    return
  }
  // eslint-disable-next-line
  console.log(
    "load: " + name + " runs with ES5 only, and gives the page its six functions"
  )
}

function main() {
  var ast = parse(source.read(), NAME, 0)
  var html = fs.readFileSync(path.join(ROOT, PAGE), "utf8")
  var loaded = /<script src="([^"]+)"/.exec(html)[1]
  var body
  if (ast) {
    body = codeOf(ast)
    children(body, declareAll)
    checkNames(body, [], true)
    checkLibrary(ast, problemAt, null)
  }
  if (!only.length) {
    parse(fs.readFileSync(path.join(ROOT, loaded), "utf8"), loaded, 0)
    html.replace(/<script>([\s\S]*?)<\/script>/g, function (_all, code, at) {
      var line0 = html.slice(0, at).split("\n").length - 1
      var page = parse(code, PAGE, line0)
      if (page) {
        checkLibrary(
          page,
          function (line, kind, text) {
            problem(kind + " at " + PAGE + ":" + (line0 + line) + ": " + text)
          },
          PAGE_PROMISES
        )
      }
    })
  }
  if (doLoad) {
    load(NAME)
    if (loaded !== NAME) {
      load(loaded)
    }
  }
  // eslint-disable-next-line
  console.log(problems ? problems + " problems" : "no problems")
  process.exit(problems ? 1 : 0)
}

main()
