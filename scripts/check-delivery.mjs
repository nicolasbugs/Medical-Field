import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const catalogUrl = new URL('../docs/DIAGRAMS/USE-CASE.md', import.meta.url)
const hookMode = process.argv.includes('--hook')
const problems = []

const diffCheck = spawnSync('git', ['diff', '--check', 'HEAD', '--'], {
  cwd: root,
  encoding: 'utf8',
  timeout: 5000,
})
if (diffCheck.error || diffCheck.status === null || diffCheck.status >= 128) {
  problems.push('Não foi possível verificar o diff com Git.')
} else if (diffCheck.status !== 0) {
  problems.push('Revise o resultado de git diff --check HEAD.')
}

try {
  const catalog = readFileSync(catalogUrl, 'utf8')
  const indexedIds = [...catalog.matchAll(/^\|[ \t]*(?:`(UC-\d{2,})`|(UC-\d{2,}))[ \t]*\|/gm)]
    .map((match) => match[1] ?? match[2])
  const headings = [...catalog.matchAll(/^## (UC-\d{2,}) · .+$/gm)]
  const sectionIds = headings.map((heading) => heading[1])

  for (const id of new Set([...indexedIds, ...sectionIds])) {
    if (indexedIds.filter((entry) => entry === id).length !== 1 ||
        sectionIds.filter((entry) => entry === id).length !== 1) {
      problems.push(`${id} deve aparecer uma vez no índice e uma vez no título de seção.`)
    }
  }

  const sections = catalog.split(/^## /m)
  for (const section of sections) {
    const id = section.match(/^(UC-\d{2,}) · /)?.[1]
    if (id && !section.match(/^```mermaid\s*$/m)) {
      problems.push(`${id} precisa de um bloco Mermaid.`)
    }
  }
} catch {
  problems.push('Não foi possível ler docs/DIAGRAMS/USE-CASE.md.')
}

if (hookMode) {
  const output = problems.length ? { systemMessage: problems.join(' ') } : {}
  console.log(JSON.stringify(output))
} else if (problems.length) {
  console.error(problems.join('\n'))
  process.exitCode = 1
} else {
  console.log('Diff e catálogo verificados.')
}
