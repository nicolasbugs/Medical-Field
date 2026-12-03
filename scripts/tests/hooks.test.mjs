import { spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { test } from 'node:test'

function fixture(context) {
  const root = mkdtempSync(join(tmpdir(), 'medical-field-hooks-'))
  context.after(() => rmSync(root, { recursive: true, force: true }))

  function git(...args) {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' })
    if (result.error) throw result.error
    return result
  }
  function gitOk(...args) {
    const result = git(...args)
    assert.equal(result.status, 0, result.stderr)
  }
  function write(path, data) {
    const target = join(root, path)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, data)
  }

  gitOk('init', '-q', '--initial-branch=main')
  gitOk('config', 'user.name', 'Fixture')
  gitOk('config', 'user.email', 'fixture@example.test')
  gitOk('config', 'commit.gpgsign', 'false')
  gitOk('config', 'core.hooksPath', '.githooks')
  const paths = ['.githooks/commit-msg', '.githooks/pre-commit', 'scripts/check-tests.mjs']
  if (existsSync(new URL('../check-utf8.mjs', import.meta.url))) paths.push('scripts/check-utf8.mjs')
  if (existsSync(new URL('../../.githooks/pre-push', import.meta.url))) paths.push('.githooks/pre-push')
  for (const path of paths) {
    const target = join(root, path)
    mkdirSync(dirname(target), { recursive: true })
    copyFileSync(new URL(`../../${path}`, import.meta.url), target)
    if (path.startsWith('.githooks/')) chmodSync(target, 0o755)
  }
  const identityHook = new URL('../../.githooks/prepare-commit-msg', import.meta.url)
  if (existsSync(identityHook)) {
    const target = join(root, '.githooks/prepare-commit-msg')
    copyFileSync(identityHook, target)
    chmodSync(target, 0o755)
  }
  write('.githooks/identity.conf', '[identity]\nname = Fixture\nemail = fixture@example.test\n')
  write('scripts/test-suites.json', '[]\n')
  gitOk('add', '--', '.githooks', 'scripts')
  gitOk('commit', '-qm', 'Add controls')
  return { root, git, gitOk, write }
}

test('commit hook checks subject and trailers', (context) => {
  const { git, gitOk } = fixture(context)
  const combined = git('commit', '--allow-empty', '-m', 'Add API AND UI')
  assert.notEqual(combined.status, 0)
  assert.match(combined.stderr, /Assunto com "and"/)
  const coAuthor = git('commit', '--allow-empty', '-m', 'Add API', '-m', 'co-authored-by: Example <person@example.test>')
  assert.notEqual(coAuthor.status, 0)
  assert.match(coAuthor.stderr, /Co-authored-by/)
  gitOk('commit', '--allow-empty', '-m', 'Handle commands', '-m', 'Notes and context.')
})

test('commit requires the designated author and committer', (context) => {
  const { git, gitOk } = fixture(context)
  const otherAuthor = git('commit', '--allow-empty', '--author=Codex <bot@example.test>', '-m', 'Change author')
  assert.notEqual(otherAuthor.status, 0)
  assert.match(otherAuthor.stderr, /Autor do commit/)

  const otherCommitter = git('-c', 'user.name=Codex', '-c', 'user.email=bot@example.test',
    'commit', '--allow-empty', '--author=Fixture <fixture@example.test>', '-m', 'Change committer')
  assert.notEqual(otherCommitter.status, 0)
  assert.match(otherCommitter.stderr, /Committer/)

  gitOk('commit', '--allow-empty', '-m', 'Keep user identity')
  const identity = git('log', '-1', '--format=%an <%ae>%n%cn <%ce>')
  assert.equal(identity.stdout.trim(), 'Fixture <fixture@example.test>\nFixture <fixture@example.test>')
})

test('prepare-commit-msg rejects branch names containing codex', (context) => {
  const { git, gitOk } = fixture(context)
  gitOk('switch', '-c', 'docs/field-guide')
  gitOk('commit', '--allow-empty', '-m', 'Update field guide')

  gitOk('switch', '-c', 'docs/guide-CoDeX-notes')
  const blocked = git('commit', '--allow-empty', '-m', 'Add field guide notes')
  assert.notEqual(blocked.status, 0, 'O commit em uma branch com codex deve falhar.')
  assert.match(blocked.stderr, /branch.*codex/i)

  gitOk('switch', '--detach')
  gitOk('commit', '--allow-empty', '-m', 'Verify detached commit')
})

test('pre-push rejects publishing branch names containing codex', (context) => {
  const { root, git, gitOk } = fixture(context)
  const remote = join(root, 'remote.git')
  const allowedRef = 'refs/heads/docs/field-guide'
  const blockedRef = 'refs/heads/docs/guide-CoDeX-notes'
  gitOk('init', '--bare', '-q', remote)
  gitOk('push', remote, `HEAD:${allowedRef}`)

  const blocked = git('push', remote, `HEAD:${blockedRef}`)
  assert.notEqual(blocked.status, 0, 'O push para uma branch com codex deve falhar.')
  assert.match(blocked.stderr, /branch.*codex/i)
  assert.notEqual(git('--git-dir', remote, 'show-ref', '--verify', blockedRef).status, 0)

  const commit = git('rev-parse', 'HEAD').stdout.trim()
  gitOk('--git-dir', remote, 'update-ref', blockedRef, commit)
  gitOk('push', remote, `:${blockedRef}`)
  assert.notEqual(git('--git-dir', remote, 'show-ref', '--verify', blockedRef).status, 0)

  gitOk('tag', 'guide-CoDeX-notes')
  gitOk('push', remote, 'refs/tags/guide-CoDeX-notes')
})

test('pre-commit validates the encoding of staged text files', (context) => {
  const { git, gitOk, write } = fixture(context)
  const path = 'docs/acentuação.md'
  const validText = 'Aferição e pressão.\n'
  for (const invalidText of [
    Buffer.from(validText, 'utf16le'),
    Buffer.from([0x41, 0x00, 0x42]),
    Buffer.from([0x63, 0x61, 0x66, 0xe9]),
  ]) {
    write(path, invalidText)
    gitOk('add', '--', path)
    write(path, validText)
    const result = git('commit', '-m', 'Add field notes')
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /UTF-8/)
    assert.ok(result.stderr.includes(path), result.stderr)
  }

  write('.gitattributes', '*.bin -text\n')
  write('sample.bin', Buffer.from([0x00, 0xff]))
  gitOk('add', '--', path, '.gitattributes', 'sample.bin')
  gitOk('commit', '-m', 'Add encoded fixture')
})

test('Codex rejects common Git verification bypasses', (context) => {
  const { root, gitOk } = fixture(context)
  const hook = new URL('../guard-git-verification.mjs', import.meta.url)
  function isBlocked(command) {
    const result = spawnSync(process.execPath, [fileURLToPath(hook)], {
      cwd: root, input: JSON.stringify({ tool_input: { command } }), encoding: 'utf8',
    })
    assert.equal(result.status, 0, result.stderr)
    const resultJson = JSON.parse(result.stdout)
    return resultJson.hookSpecificOutput?.permissionDecision === 'deny'
  }

  function check(command, blocked) {
    assert.equal(isBlocked(command), blocked, command)
  }
  for (const [command, blocked] of [
    ['git -C . commit --no-verify -m "test"', true],
    ['git push --no-verify origin HEAD', true],
    ['git commit -nm "test"', true],
    ['git -c "core.hooksPath=/dev/null" commit -m "test"', true],
    ['git config --local --unset core.hooksPath', true],
    ['git config --local --get core.hooksPath', false],
    ['git config --local core.hooksPath .githooks', false],
    ['git commit -m "Verify paths"', false],
    ['git push origin HEAD', false],
  ]) {
    check(command, blocked)
  }
  const quotedFlag = isBlocked('git push "--no-verify" origin HEAD')
  const singleQuotedFlag = isBlocked("git push '--no-verify' origin HEAD")
  gitOk('config', '--unset', 'core.hooksPath')
  const missingHooksPath = isBlocked('git push origin HEAD')
  assert.deepEqual({ quotedFlag, singleQuotedFlag, missingHooksPath }, {
    quotedFlag: true, singleQuotedFlag: true, missingHooksPath: true,
  })
  check('git commit -m "Verify paths"', true)
  check('git -c core.hooksPath=.githooks commit -m "Verify paths"', false)
  check('git -c core.hooksPath=.githooks push origin HEAD', false)
})

test('pre-commit requires tests, detects disabled tests, runs the suite and prevents removing it', (context) => {
  const { git, gitOk, write } = fixture(context)
  const suitePath = 'scripts/test-suites.json'
  const testPath = 'apps/field/value.test.mjs'
  write('apps/field/package.json', '{"scripts":{"test":"node --test"}}\n')
  write('apps/field/value.mjs', 'export const value = 1\n')
  gitOk('add', '--', 'apps/field')
  assert.match(git('commit', '-m', 'Add value').stderr, /Cadastre a suíte/)

  write(suitePath, '[{"directory":"apps/field","runner":"npm"}]\n')
  gitOk('add', '--', suitePath)
  assert.match(git('commit', '-m', 'Add value').stderr, /Inclua um teste/)

  const testHeader = "import { test } from 'node:test'\nimport assert from 'node:assert/strict'\nimport { value } from './value.mjs'\n"
  write(testPath, testHeader + "test.skip('value', () => assert.equal(value, 2))\n")
  gitOk('add', '--', testPath)
  assert.match(git('commit', '-m', 'Add value').stderr, /teste pulado/)
  write(testPath, testHeader + "test('value', () => assert.equal(value, 2))\n")
  gitOk('add', '--', testPath)
  assert.match(git('commit', '-m', 'Add value').stderr, /Falha na suíte/)

  write('apps/field/value.mjs', 'export const value = 2\n')
  assert.match(git('commit', '-m', 'Add value').stderr, /fora do índice/)
  gitOk('add', '--', 'apps/field/value.mjs')
  gitOk('commit', '-m', 'Add value')

  write('apps/field/package.json', '{"scripts":{"test":"echo green"}}\n')
  gitOk('add', '--', 'apps/field/package.json')
  assert.match(git('commit', '-m', 'Replace runner').stderr, /precisa executar a suíte completa/)
  write('apps/field/package.json', '{"scripts":{"test":"node --test"}}\n')
  gitOk('add', '--', 'apps/field/package.json')

  write(suitePath, '[]\n')
  gitOk('add', '--', suitePath)
  assert.match(git('commit', '-m', 'Remove test suite').stderr, /Cadastre a suíte/)
})
