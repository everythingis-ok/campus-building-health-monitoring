const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const ts = require('typescript');
const project = path.resolve(__dirname, '..');
const source = path.join(project, 'entry/src/main/ets/service');
const out = path.join(project, 'tmp/typecheck');
fs.mkdirSync(out, { recursive: true });
for (const name of fs.readdirSync(source).filter(name => name.endsWith('.ets'))) {
  fs.writeFileSync(path.join(out, name.replace('.ets', '.ts')), fs.readFileSync(path.join(source, name)));
}
fs.writeFileSync(path.join(out, 'common.d.ts'), 'declare namespace common { interface UIAbilityContext {} } export default common;');
const sdk = process.env.BM_OHOS_API_DIR || path.join(os.homedir(), 'AppData/Local/OpenHarmony/Sdk/12/ets/api');
if (!fs.existsSync(path.join(sdk, '@ohos.net.http.d.ts'))) throw Error('Read tools/README.md for the SDK declaration download step.');
const files = fs.readdirSync(out).filter(name => name.endsWith('.ts')).map(name => path.join(out, name));
const options = {
  strict: true, noEmit: true, skipLibCheck: true, target: ts.ScriptTarget.ES2021, module: ts.ModuleKind.CommonJS,
  baseUrl: out,
  paths: {
    '@ohos.*': [path.join(sdk, '@ohos.*.d.ts')]
  }
};
const program = ts.createProgram(files, options);
const diagnostics = ts.getPreEmitDiagnostics(program);
if (diagnostics.length) {
  console.error(ts.formatDiagnosticsWithColorAndContext(diagnostics, {
    getCanonicalFileName: x => x, getCurrentDirectory: () => project, getNewLine: () => '\n'
  }));
  process.exitCode = 1;
} else console.log('PASS: service TypeScript check against configured SDK declarations (not ArkTS/ArkUI compilation)');
