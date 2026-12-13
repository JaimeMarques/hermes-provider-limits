// Hermes discovers one plain ESM file. Keep the hand-written SDK adapter and
// tests buildless; only replace the delimited, type-checked presentation code.
import { readFileSync, writeFileSync } from 'node:fs'
import ts from 'typescript'
const path = name => new URL('../' + name, import.meta.url)
const read = name => readFileSync(path(name), 'utf8').replaceAll('\r\n','\n')
const file = 'src/usage.tsx'
const program = ts.createProgram([file], {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true,
  jsx: ts.JsxEmit.ReactJSX, noEmitOnError: true, noUnusedLocals: true,
  newLine: ts.NewLineKind.LineFeed, types: ['react']
})
let js
const output = program.emit(undefined, (name, text) => { if (name.endsWith('usage.js')) js = text })
if (output.emitSkipped || !js) {
  console.error(ts.formatDiagnostics(output.diagnostics, {
    getCanonicalFileName: name => name, getCurrentDirectory: process.cwd, getNewLine: () => '\n'
  }))
  process.exit(1)
}
// The SDK adapter already imports these two symbols. Never add a second
// runtime, dynamic import, relative stylesheet or new host dependency.
const runtime = /^import \{ (?:jsx as _jsx, jsxs as _jsxs|jsxs as _jsxs, jsx as _jsx) \} from "react\/jsx-runtime";\n/
if (!runtime.test(js)) throw Error('Unexpected JSX runtime import')
js = js.replace(runtime, '').replace(/\b_jsx\(/g,'h(').replace(/\b_jsxs\(/g,'jsxs(')
js = js.replace(/^export function (UsageScreen|SessionLedger|GaugeMenu)\(/gm, 'function $1(')
if (/^(import|export) /m.test(js)) throw Error('Unexpected module dependency')
const start = '// BEGIN generated Usage UI — edit src/usage.tsx and src/usage.css; npm run build'
const end = '// END generated Usage UI'
const host = read('desktop/plugin.js')
if (host.split(start).length !== 2 || host.split(end).length !== 2) throw Error('Missing UI boundaries')
const css = read('src/usage.css')
const menu = read('src/menu.css')
if ([css,menu].some(style=>style.includes('`') || style.includes('${'))) throw Error('Unexpected CSS interpolation')
const result = host.slice(0, host.indexOf(start)) + `${start}\nconst usageCSS = \`\n${css}\`\nconst menuCSS = \`\n${menu}\`\n${js}${end}` + host.slice(host.indexOf(end) + end.length)
if (process.argv.includes('--check')) {
  if (host !== result) throw Error('Stale desktop/plugin.js; run npm run build')
} else if (result !== host) writeFileSync(path('desktop/plugin.js'), result)
