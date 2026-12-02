import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const pathScopes = ['apps/', 'services/']
const testInputs = [...pathScopes, 'scripts/check-tests.mjs', 'scripts/test-suites.json', 'package.json', 'package-lock.json', 'go.work', 'go.work.sum']
const modulePath = /^(apps|services)\/[\w-]+$/
const sourcePath = /\.(?:[cm]?[jt]sx?|go|py|sql|css|html|vue|svelte|dart)$/i
const testPath = /(?:^|\/)(?:__tests__|tests?|specs?)\/|(?:[.-](?:test|spec)\.[cm]?[jt]sx?|_test\.(?:go|py|dart)|(?:^|\/)test_[^/]+\.py)$/i
const disabledTest = /\b(?:it|test|describe|suite)\s*\.\s*(?:skip|only|todo)\b|\b(?:xit|xtest|xdescribe|fit|fdescribe)\s*\(|\b\w+\.Skip(?:f|Now)?\s*\(|\b(?:pytest\.mark\.(?:skip|skipif|xfail)|unittest\.(?:skip|skipIf|skipUnless|expectedFailure)|skipTest)\b/
const testCommands = {
  npm: 'npm --ignore-scripts test',
  go: 'go test -count=1 ./...',
  pytest: 'python -m pytest',
}
const allowedNpmTests = new Set(['node --test', 'vitest run'])
const testOverrides = new Set(['NODE_TEST_CONTEXT', 'NODE_OPTIONS', 'GOFLAGS', 'PYTEST_ADDOPTS'])
const suiteEnvironment = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !testOverrides.has(key.toUpperCase())),
)

function git(args) {
  const result = spawnSync('git', args, {
    cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
  })
  if (result.error || result.status !== 0) {
    throw new Error(`Git não conseguiu verificar o índice (${args[0]}).`)
  }
  return result.stdout
}

function loadSuites() {
  const suites = JSON.parse(readFileSync(new URL('./test-suites.json', import.meta.url), 'utf8'))
  if (!Array.isArray(suites)) throw new Error('test-suites.json deve conter uma lista.')
  const directories = new Set()
  for (const suite of suites) {
    if (!suite || typeof suite.directory !== 'string' || !modulePath.test(suite.directory) ||
        typeof suite.runner !== 'string' || !Object.hasOwn(testCommands, suite.runner) || directories.has(suite.directory)) {
      throw new Error('Cada suíte exige um módulo único e um runner npm, go ou pytest.')
    }
    directories.add(suite.directory)
  }
  return suites
}

function checkIndex(suites) {
  const changes = git(['diff', '--cached', '--no-renames', '--name-status', '-z', '--', ...pathScopes])
    .split('\0').filter(Boolean)
  const requiredModules = new Set()
  const changedTests = []

  const indexedModules = new Set(
    git(['ls-files', '--cached', '-z', '--', ...pathScopes]).split('\0')
      .filter((path) => sourcePath.test(path))
      .map((path) => path.split('/').slice(0, 2).join('/')),
  )
  for (const directory of indexedModules) {
    if (!suites.some((suite) => suite.directory === directory)) {
      throw new Error(`Cadastre a suíte completa de ${directory} em scripts/test-suites.json.`)
    }
  }

  for (let index = 0; index < changes.length; index += 2) {
    const [status, path] = [changes[index], changes[index + 1]]
    if (!sourcePath.test(path)) continue
    if (testPath.test(path) && status !== 'D') changedTests.push(path)
    else requiredModules.add(path.split('/').slice(0, 2).join('/'))
  }

  for (const directory of requiredModules) {
    if (!suites.some((suite) => suite.directory === directory)) {
      throw new Error(`Cadastre a suíte completa de ${directory} em scripts/test-suites.json.`)
    }
    if (!changedTests.some((path) => path.startsWith(`${directory}/`))) {
      throw new Error(`Inclua um teste com a mudança de código ou substituição de teste em ${directory}.`)
    }
  }

  if (changedTests.length) {
    const patch = git(['diff', '--cached', '--no-ext-diff', '--unified=0', '--', ...changedTests])
    const lines = patch.split('\n').filter((line) => line.startsWith('+') && !line.startsWith('+++'))
    if (lines.some((line) => disabledTest.test(line))) {
      throw new Error('O diff introduz teste pulado, focado ou marcado para falhar.')
    }
  }

  if (suites.length && (
    git(['diff', '--name-only', '-z', '--', ...testInputs]) ||
    git(['ls-files', '--others', '--exclude-standard', '-z', '--', ...testInputs])
  )) {
    throw new Error('Há entradas de teste fora do índice. A suíte precisa rodar sobre a versão preparada para o commit.')
  }
}

try {
  const suites = loadSuites()
  if (process.argv.includes('--staged')) checkIndex(suites)
  if (!suites.length) console.log('Nenhuma suíte do produto cadastrada ainda.')

  let failed = false
  for (const { directory, runner } of suites) {
    const directoryUrl = new URL(`../${directory}/`, import.meta.url)
    if (runner === 'npm') {
      const manifest = JSON.parse(readFileSync(new URL('package.json', directoryUrl), 'utf8'))
      if (!allowedNpmTests.has(manifest.scripts?.test)) {
        throw new Error(`O script test de ${directory} precisa executar a suíte completa (node --test ou vitest run).`)
      }
    }
    console.log(`Suíte completa em ${directory}`)
    const result = spawnSync(testCommands[runner], {
      cwd: fileURLToPath(directoryUrl),
      env: suiteEnvironment,
      shell: true,
      stdio: 'inherit',
    })
    if (result.error || result.status !== 0) {
      failed = true
      console.error(`Falha na suíte de ${directory}.`)
    }
  }
  if (failed) process.exitCode = 1
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
