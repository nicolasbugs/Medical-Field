import { spawnSync } from 'node:child_process'

function readGit(args, input) {
  const result = spawnSync('git', args, { input, maxBuffer: 64 * 1024 * 1024 })
  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error(result.stderr.toString('utf8').trim() || `Falha em git ${args[0]}.`)
  }
  return result.stdout
}

function checkStagedFiles() {
  const staged = readGit(['diff', '--cached', '--name-only', '--diff-filter=ACMRT', '-z', '--'])
  if (!staged.length) return

  const attributes = readGit(['check-attr', '--cached', '--stdin', '-z', 'text'], staged)
    .toString('utf8').split('\0')
  const decoder = new TextDecoder('utf-8', { fatal: true })

  for (let index = 0; index + 2 < attributes.length; index += 3) {
    const [path, , value] = attributes.slice(index, index + 3)
    if (value === 'unset') continue

    const bytes = readGit(['show', `:${path}`])
    try {
      if (bytes.includes(0)) throw new Error('Contém bytes nulos.')
      decoder.decode(bytes)
    } catch {
      console.error(`UTF-8 exigido para ${JSON.stringify(path)}. Salve o texto em UTF-8 sem bytes nulos e adicione o arquivo novamente.`)
      process.exitCode = 1
    }
  }
}

try {
  checkStagedFiles()
} catch (error) {
  console.error(`Não foi possível verificar o UTF-8 no staging. ${error.message}`)
  process.exitCode = 1
}
