#!/usr/bin/env node
/**
 * hankookilbo-interactives 의 공용 파일을 hankookilbo-interactives-polish 로 복사한다.
 * 플러그인은 자기 폴더만 설치되므로 두 플러그인이 같은 파일을 하나씩 가진다 (symlink 는 Windows 에서 깨진다).
 * 고칠 때는 hankookilbo-interactives 쪽을 고치고 이 스크립트를 돌린다.
 *
 *   node scripts/sync-interactives.mjs [--check]     --check: 복사하지 않고 같은지만 본다
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const PLUGINS = resolve(dirname(fileURLToPath(import.meta.url)), '../plugins')
const skillOf = name => join(PLUGINS, name, 'skills', name)
const [FROM, TO] = [skillOf('hankookilbo-interactives'), skillOf('hankookilbo-interactives-polish')]
const SHARED = [
  ...['browser', 'html', 'images', 'pack', 'page_info', 'qa_browser', 'self_check', 'serve'].map(name => `scripts/${name}.js`),
  ...['byline-and-share', 'common-area', 'legacy', 'structure', 'template-overview', 'theming'].map(name => `references/${name}.md`),
  'assets/template/index.html',
]

const isSame = file => existsSync(join(TO, file)) && readFileSync(join(FROM, file)).equals(readFileSync(join(TO, file)))
const changed = SHARED.filter(file => !isSame(file))
if (process.argv.includes('--check')) {
  if (changed.length) console.error(`두 플러그인의 공용 파일이 다릅니다: ${changed.join(', ')}\nnode scripts/sync-interactives.mjs 를 돌리세요.`)
  process.exit(changed.length ? 1 : 0)
}
for (const file of changed) {
  mkdirSync(dirname(join(TO, file)), { recursive: true })
  copyFileSync(join(FROM, file), join(TO, file))
}
console.log(changed.length ? `복사함: ${changed.join(', ')}` : '이미 같습니다.')
