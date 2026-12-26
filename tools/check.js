#!/usr/bin/env node
// Checks the port: every section is plain ES5 (syntax and library), no name is
// declared twice, and lists the names that nobody declares.
//
// Usage: node tools/check.js [--file section]... [--pending]
//   --file     only the problems of that section (its name, without .js)
//   --pending  also list the undeclared names (sections still to be written)
"use strict"
var acorn = require("acorn")
var builder = require("./build.js")

var only = []
var pending = false
var i
for (i = 2; i < process.argv.length; i++) {
  if (process.argv[i] === "--file") {
    only.push(process.argv[++i])
  } else if (process.argv[i] === "--pending") {
    pending = true
  }
}

var built = builder.build()
var problems = 0
var BROWSER =
  "window document navigator console setTimeout clearTimeout setInterval clearInterval performance requestAnimationFrame cancelAnimationFrame URL Blob File FileReader Uint8Array Int8Array Uint16Array Int16Array Uint32Array Int32Array Float32Array Float64Array Uint8ClampedArray ArrayBuffer DataView Math Object Array String Number Boolean Date RegExp Error TypeError RangeError SyntaxError JSON isNaN isFinite parseInt parseFloat encodeURIComponent decodeURIComponent escape unescape undefined NaN Infinity eval Function arguments Image atob btoa PSP_TEST_HOOK".split(
    " "
  )
// The parts of the library that came after ES5. Where the port uses one that
// only some browsers have, it takes it as a property (Math["imul"],
// window["VideoDecoder"]) and has another way without it.
var LATER_MEMBERS = {
  Math: "imul clz32 fround trunc sign cbrt log2 log10 hypot sinh cosh tanh expm1 log1p asinh acosh atanh",
  Object: "assign entries values is setPrototypeOf getOwnPropertySymbols fromEntries",
  Array: "from of",
  Number: "isInteger isSafeInteger isFinite isNaN EPSILON MAX_SAFE_INTEGER parseInt parseFloat",
  String: "fromCodePoint raw",
}
var LATER_METHODS =
  "includes startsWith endsWith padStart padEnd repeat codePointAt normalize findIndex copyWithin flat flatMap matchAll replaceAll trimStart trimEnd then finally".split(
    " "
  )
var LATER_GLOBALS =
  "Promise Map Set WeakMap WeakSet Symbol Proxy Reflect BigInt BigInt64Array BigUint64Array TextDecoder TextEncoder WebAssembly fetch AudioWorkletNode VideoDecoder EncodedVideoChunk SharedArrayBuffer Atomics Worker localStorage sessionStorage indexedDB".split(
    " "
  )

function report(line, text) {
  var where = builder.locate(built.map, line)
  var section = where.replace(/^src\/(.*)\.js:.*$/, "$1")
  if (only.length && only.indexOf(section) < 0) {
    return
  }
  problems++
  // eslint-disable-next-line
  console.log(where + ": " + text)
}

function parse() {
  try {
    return acorn.parse(built.text, { ecmaVersion: 5, locations: true })
  } catch (e) {
    report(e.loc.line, "not ES5: " + e.message)
    // eslint-disable-next-line
    console.log("(the rest is not checked until the file parses)")
    process.exit(1)
  }
}

function has(list, name) {
  return list.indexOf(name) >= 0
}

function declare(scope, node, kind) {
  var before = scope.names["$" + node.name]
  if (scope.top && before) {
    report(
      node.loc.start.line,
      kind +
        " " +
        node.name +
        " already declared in " +
        builder.locate(built.map, before)
    )
  }
  scope.names["$" + node.name] = node.loc.start.line
}

function children(node, visit) {
  Object.keys(node).forEach(function (k) {
    var v = node[k]
    if (Array.isArray(v)) {
      v.forEach(function (n) {
        if (n && n.type) {
          visit(n)
        }
      })
    } else if (v && v.type) {
      visit(v)
    }
  })
}

function hoist(node, scope) {
  if (node.type === "FunctionDeclaration") {
    declare(scope, node.id, "function")
    return
  }
  if (node.type === "FunctionExpression") {
    return
  }
  if (node.type === "VariableDeclarator") {
    declare(scope, node.id, "var")
  }
  if (node.type === "CatchClause") {
    scope.names["$" + node.param.name] = node.loc.start.line
  }
  children(node, function (n) {
    hoist(n, scope)
  })
}

var free = {}

function resolve(node, scope) {
  var s = scope
  while (s) {
    if (s.names["$" + node.name]) {
      return
    }
    s = s.parent
  }
  if (has(LATER_GLOBALS, node.name)) {
    report(node.loc.start.line, node.name + " came after ES5")
  } else if (!has(BROWSER, node.name)) {
    free[node.name] = free[node.name] || node.loc.start.line
  }
}

function walkFunction(node, parent, top) {
  var scope = { names: {}, parent: parent, top: top }
  scope.names.$arguments = 1
  if (node.type === "FunctionExpression" && node.id) {
    scope.names["$" + node.id.name] = 1
  }
  node.params.forEach(function (p) {
    scope.names["$" + p.name] = p.loc.start.line
  })
  hoist(node.body, scope)
  walk(node.body, scope)
}

function walk(node, scope) {
  if (node.type === "FunctionDeclaration" || node.type === "FunctionExpression") {
    walkFunction(node, scope, scope && scope.root)
    return
  }
  if (node.type === "Identifier") {
    resolve(node, scope)
    return
  }
  if (node.type === "MemberExpression") {
    walk(node.object, scope)
    if (node.computed) {
      walk(node.property, scope)
      return
    }
    if (
      node.object.type === "Identifier" &&
      LATER_MEMBERS.hasOwnProperty(node.object.name) &&
      has(LATER_MEMBERS[node.object.name].split(" "), node.property.name)
    ) {
      report(
        node.loc.start.line,
        node.object.name + "." + node.property.name + " came after ES5"
      )
    }
    return
  }
  if (node.type === "CallExpression" && node.callee.type === "MemberExpression") {
    if (
      !node.callee.computed &&
      has(LATER_METHODS, node.callee.property.name)
    ) {
      report(
        node.callee.property.loc.start.line,
        "." + node.callee.property.name + "() came after ES5"
      )
    }
  }
  if (node.type === "Property") {
    walk(node.value, scope)
    return
  }
  if (node.type === "LabeledStatement") {
    walk(node.body, scope)
    return
  }
  if (node.type === "BreakStatement" || node.type === "ContinueStatement") {
    return
  }
  children(node, function (n) {
    walk(n, scope)
  })
}

walk(parse(), { names: {}, parent: null, root: true })

if (pending) {
  Object.keys(free)
    .sort()
    .forEach(function (name) {
      var where = builder.locate(built.map, free[name])
      if (
        !only.length ||
        has(only, where.replace(/^src\/(.*)\.js:.*$/, "$1"))
      ) {
        // eslint-disable-next-line
        console.log("pending " + name + " (first used in " + where + ")")
      }
    })
}
// eslint-disable-next-line
console.log(
  problems + " problems, " + Object.keys(free).length + " undeclared names"
)
process.exit(problems ? 1 : 0)
