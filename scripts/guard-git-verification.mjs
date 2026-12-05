import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const input = JSON.parse(readFileSync(0, 'utf8') || '{}')
const command = input.tool_input?.command ?? ''
const gitSegments = command.split(/[\r\n;&|]/).filter((part) => /\bgit(?:\.exe)?["']?\s+/i.test(part))

function bypassesVerification(part) {
  if (/\b(?:commit|merge|am|cherry-pick|push)\b[^\r\n]*\s(?:--no-verify|"--no-verify"|'--no-verify')(?=\s|$)/i.test(part)) return true
  if (/\bcommit\b[^\r\n]*\s-[a-z]*n[a-z]*(?=\s|$)/i.test(part)) return true

  const overrides = [...part.matchAll(/\bcore\.hookspath=([^\s"'\x60]+)/gi)]
  if (/\bcore\.hookspath=(?:["'\s]|$)/i.test(part) ||
      overrides.some((match) => match[1] !== '.githooks')) return true

  if (/\bgit(?:\.exe)?["']?\s+(?:-[cC]\s+\S+\s+)*(?:commit|merge|am|cherry-pick|push)\b/i.test(part) && !overrides.length) {
    const config = spawnSync('git', ['config', '--get', 'core.hooksPath'], { encoding: 'utf8' })
    if (config.status !== 0 || config.stdout.trim() !== '.githooks') return true
  }

  if (!/\bconfig\b[^\r\n]*\bcore\.hookspath\b/i.test(part)) return false
  const readOnly = /\bconfig\s+[^\r\n]*--(?:get(?:-all|-regexp)?|list)(?=\s|$)/i.test(part) ||
    /\bconfig\s+(?:get|list)\b/i.test(part)
  const enablesProjectHooks = /\bconfig\s+--local\s+core\.hookspath\s+["']?\.githooks["']?\s*$/i.test(part)
  return !(readOnly || enablesProjectHooks)
}

const output = gitSegments.some(bypassesVerification) ? {
  hookSpecificOutput: {
    hookEventName: 'PreToolUse',
    permissionDecision: 'deny',
    permissionDecisionReason: 'Mantenha os hooks do projeto ativos e corrija a causa da falha antes de repetir a operação Git.',
  },
} : {}
console.log(JSON.stringify(output))
