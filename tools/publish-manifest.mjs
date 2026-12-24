#!/usr/bin/env node
/**
 * Scripting 云端固定 manifest.json 构建与发布工具（零第三方依赖，Node >= 20）
 *
 * 本地生成（不需要任何 Token）：
 *   node 发布到清单.mjs --build manifest.starter.json --out manifest.json
 *
 * 发布到 GitHub 仓库（把 manifest.json 写入仓库，得到永久固定的 raw 地址）：
 *   先在终端设置环境变量（Token 只存在环境变量里，绝不写进任何文件）：
 *     PowerShell: $env:SCRIPTING_MANIFEST_GITHUB_TOKEN = "ghp_你的Token"
 *     bash/zsh:   export SCRIPTING_MANIFEST_GITHUB_TOKEN="ghp_你的Token"
 *   再执行：
 *     node 发布到清单.mjs --build manifest.starter.json --publish --owner 你的GitHub用户名 --repo scripting-manifest --branch main
 *
 * 自检（不访问网络）：node 发布到清单.mjs --self-test
 */
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'

const SCRIPT_NAME = 'Scripting推送桥-清单发布器'
const SCRIPT_VERSION = '1.0.0'

function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0
}

export function validateManifestInput(raw) {
  const list = Array.isArray(raw) ? raw : raw && Array.isArray(raw.items) ? raw.items : null
  if (!list) throw new Error('输入必须是 items 数组，或包含 items 数组的对象')

  const seen = new Set()
  const out = []
  for (let i = 0; i < list.length; i++) {
    const item = list[i]
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error(`第 ${i + 1} 项不是对象`)
    }
    const name = isNonEmptyString(item.name) ? item.name.trim() : ''
    if (!name) throw new Error(`第 ${i + 1} 项缺少 name`)
    if (name.includes('/') || name.includes('\\') || name.includes('..') || /[\u0000-\u001f]/.test(name)) {
      throw new Error(`第 ${i + 1} 项 name 含非法路径或控制字符: ${name}`)
    }
    const kind = item.kind === undefined ? 'script' : item.kind
    if (kind !== 'script' && kind !== 'skill') {
      throw new Error(`「${name}」的 kind 只能是 "script" 或 "skill"，当前为 ${JSON.stringify(kind)}`)
    }
    const version = isNonEmptyString(item.version) ? item.version.trim() : ''
    if (!version || version.length > 40 || /[\s"\\/]/.test(version)) {
      throw new Error(`「${name}」缺少合法版本号 version（如 "1.2.3"）`)
    }
    // 与 bridge.mjs 和插件中心 hubCore.ts 保持一致：每条目一个 packageUrl（兼容输入写 url 或 urls[0]）
    const candidateUrl = item.packageUrl || item.url || (Array.isArray(item.urls) ? item.urls[0] : '')
    if (!isNonEmptyString(candidateUrl)) {
      throw new Error(`「${name}」必须提供 packageUrl（https:// 直链）`)
    }
    const url = candidateUrl.trim()
    if (!/^https:\/\//i.test(url)) {
      throw new Error(`「${name}」的下载链接必须使用 https://（iOS ATS 默认拦截 http 明文下载）: ${url}`)
    }
    let parsed
    try {
      parsed = new URL(url)
    } catch {
      throw new Error(`「${name}」存在无法解析的 URL: ${url}`)
    }
    if (parsed.username || parsed.password) {
      throw new Error(`「${name}」的 URL 禁止内嵌账号密码: ${url}`)
    }
    const rawSummary = item.summary !== undefined ? item.summary : (item.description !== undefined ? item.description : item.notes)
    let summary = ''
    if (rawSummary !== undefined) {
      if (typeof rawSummary !== 'string') throw new Error(`「${name}」的 summary/notes 必须是字符串`)
      summary = rawSummary.trim().slice(0, 200)
    }
    const key = `${kind}:${name}`
    if (seen.has(key)) {
      throw new Error(`清单中存在重名同类型条目「${kind}:${name}」，请先合并或改名`)
    }
    seen.add(key)
    // 输出字段与 bridge.mjs normalizeManifestItems 及插件中心 parseItem 完全一致
    out.push({ name, kind, version, packageUrl: url, summary })
  }

  out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  return out
}

export function buildManifestDocument(rawItems, now = new Date()) {
  const items = validateManifestInput(rawItems)
  const iso = now.toISOString()
  return {
    schemaVersion: 1,
    updatedAt: iso,
    generatedAt: iso,
    generator: `${SCRIPT_NAME} v${SCRIPT_VERSION}`,
    items,
  }
}

function githubHeaders(token) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'scripting-manifest-publisher',
  }
}

export function rawManifestUrl(owner, repo, branch, filePath = 'manifest.json') {
  return `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${filePath}`
}

export async function publishToGitHub({ manifestDoc, owner, repo, branch, token, fetchImpl = fetch }) {
  if (!isNonEmptyString(token)) {
    throw new Error('缺少 GitHub Token：请通过环境变量 SCRIPTING_MANIFEST_GITHUB_TOKEN 提供，不要写进配置文件')
  }
  if (!isNonEmptyString(owner) || !isNonEmptyString(repo)) {
    throw new Error('请通过 --owner 与 --repo 指定目标 GitHub 用户名/组织名和仓库名')
  }
  const cleanBranch = isNonEmptyString(branch) ? branch.trim() : 'main'
  const cleanOwner = owner.trim()
  const cleanRepo = repo.trim()
  for (const seg of [cleanOwner, cleanRepo, cleanBranch]) {
    if (!/^[A-Za-z0-9_.-]+$/.test(seg) || seg.startsWith('.')) {
      throw new Error(`GitHub owner/repo/branch 含非法字符: ${seg}`)
    }
  }
  const filePath = 'manifest.json'
  const apiUrl = `https://api.github.com/repos/${cleanOwner}/${cleanRepo}/contents/${filePath}`
  const pretty = JSON.stringify(manifestDoc, null, 2) + '\n'
  const contentB64 = Buffer.from(pretty, 'utf8').toString('base64')
  const headers = githubHeaders(token)

  let existingSha = null
  const getRes = await fetchImpl(`${apiUrl}?ref=${encodeURIComponent(cleanBranch)}`, {
    method: 'GET',
    headers,
  })
  if (getRes.status === 200) {
    const data = await getRes.json()
    if (data && typeof data.sha === 'string' && data.sha) existingSha = data.sha
  } else if (getRes.status === 404) {
    existingSha = null
  } else if (getRes.status === 401 || getRes.status === 403) {
    throw new Error(`GitHub 鉴权/权限失败（HTTP ${getRes.status}）：请确认 Token 有效且对 ${cleanOwner}/${cleanRepo} 有 Contents 读写权限`)
  } else {
    const text = await getRes.text()
    throw new Error(`读取远端 manifest.json 失败（HTTP ${getRes.status}）：${text.slice(0, 200)}`)
  }

  const body = {
    message: `chore(manifest): update Scripting packages (${manifestDoc.items.length} items)`,
    content: contentB64,
    branch: cleanBranch,
  }
  if (existingSha) body.sha = existingSha

  const putRes = await fetchImpl(apiUrl, {
    method: 'PUT',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (putRes.status !== 200 && putRes.status !== 201) {
    const text = await putRes.text()
    throw new Error(`写入 GitHub manifest.json 失败（HTTP ${putRes.status}）：${text.slice(0, 200)}`)
  }

  return {
    rawUrl: rawManifestUrl(cleanOwner, cleanRepo, cleanBranch, filePath),
    action: existingSha ? 'updated' : 'created',
    itemCount: manifestDoc.items.length,
  }
}

function parseArgs(argv) {
  const opts = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--build') opts.input = argv[++i]
    else if (a === '--out') opts.out = argv[++i]
    else if (a === '--owner') opts.owner = argv[++i]
    else if (a === '--repo') opts.repo = argv[++i]
    else if (a === '--branch') opts.branch = argv[++i]
    else if (a === '--publish') opts.publish = true
    else if (a === '--self-test') opts.selfTest = true
    else if (a === '--help' || a === '-h') opts.help = true
    else throw new Error(`未知参数: ${a}`)
  }
  return opts
}

async function selfTest() {
  const fixedNow = new Date('2026-12-24T04:00:00.000Z')
  const good = {
    items: [
      { name: '插件中心', kind: 'script', version: '1.0.0', packageUrl: 'https://aka.doubaocdn.com/s/rnbqguj6gJ', summary: '手机常驻更新中心' },
      { name: 'DeepSeek用量', kind: 'script', version: '1.2.3', notes: '女仆鲸鱼娘', urls: ['https://aka.doubaocdn.com/s/zAUBYUzc1f'] },
      { name: '示例技能', kind: 'skill', version: '1.0.1', url: 'https://aka.doubaocdn.com/s/example-skill.zip' },
    ],
  }
  const doc = buildManifestDocument(good, fixedNow)
  assert.equal(doc.schemaVersion, 1)
  assert.equal(doc.items.length, 3)
  assert.deepEqual(doc.items.map(x => x.name), ['DeepSeek用量', '插件中心', '示例技能'])
  assert.equal(doc.items[0].packageUrl, 'https://aka.doubaocdn.com/s/zAUBYUzc1f')
  assert.equal(doc.items[0].summary, '女仆鲸鱼娘')
  assert.equal(doc.updatedAt, '2026-12-24T04:00:00.000Z')

  const badCases = [
    [{ name: '坏http', version: '1.0.0', urls: ['http://example.com/a.zip'] }, 'http'],
    [{ name: '../穿越', version: '1.0.0', urls: ['https://example.com/a.zip'] }, '非法路径'],
    [{ name: '无链接', version: '1.0.0', urls: [] }, 'packageUrl'],
    [{ name: '错类型', kind: 'plugin', version: '1.0.0', urls: ['https://example.com/a.zip'] }, 'kind'],
    [{ name: '缺链接', version: '1.0.0' }, 'packageUrl'],
  ]
  for (const [item, needle] of badCases) {
    assert.throws(() => buildManifestDocument([item], fixedNow), err => err.message.includes(needle))
  }
  assert.throws(() => buildManifestDocument([good.items[0], good.items[0]], fixedNow), /重名/)

  // Mock GitHub fetch: create new (GET 404 -> PUT 201)
  const calls = []
  const mockFetchNew = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : null })
    if (init.method === 'GET') return { status: 404, json: async () => ({}), text: async () => 'Not Found' }
    return { status: 201, json: async () => ({}), text: async () => '' }
  }
  const rNew = await publishToGitHub({
    manifestDoc: doc, owner: 'tester', repo: 'scripting-manifest', branch: 'main',
    token: 'ghp_test_token_value', fetchImpl: mockFetchNew,
  })
  assert.equal(rNew.action, 'created')
  assert.equal(rNew.rawUrl, 'https://raw.githubusercontent.com/tester/scripting-manifest/main/manifest.json')
  assert.equal(calls.length, 2)
  assert.equal(calls[0].headers.Authorization, 'Bearer ghp_test_token_value')
  assert.equal(calls[1].body.sha, undefined)
  assert.equal(calls[1].body.branch, 'main')
  assert.equal(JSON.parse(Buffer.from(calls[1].body.content, 'base64').toString('utf8')).items.length, 3)

  // Mock GitHub fetch: update existing (GET 200 sha -> PUT with sha)
  calls.length = 0
  const mockFetchUpdate = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : null })
    if (init.method === 'GET') return { status: 200, json: async () => ({ sha: 'commitsha123' }), text: async () => '' }
    return { status: 200, json: async () => ({}), text: async () => '' }
  }
  const rUpd = await publishToGitHub({
    manifestDoc: doc, owner: 'tester', repo: 'scripting-manifest', branch: 'main',
    token: 'ghp_test_token_value', fetchImpl: mockFetchUpdate,
  })
  assert.equal(rUpd.action, 'updated')
  assert.equal(calls[1].body.sha, 'commitsha123')

  // Auth failure surfaces clear Chinese message
  const mockFetch401 = async () => ({ status: 401, json: async () => ({}), text: async () => 'Bad credentials' })
  await assert.rejects(
    publishToGitHub({ manifestDoc: doc, owner: 'tester', repo: 'scripting-manifest', branch: 'main', token: 'bad', fetchImpl: mockFetch401 }),
    /鉴权\/权限失败/
  )
  await assert.rejects(
    publishToGitHub({ manifestDoc: doc, owner: 'tester', repo: 'scripting-manifest', branch: 'main', token: '', fetchImpl: mockFetch401 }),
    /SCRIPTING_MANIFEST_GITHUB_TOKEN/
  )

  return { assertions: 34, ok: true }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.selfTest) {
    const r = await selfTest()
    console.log(`SELF-TEST PASSED (${r.assertions} assertions)`)
    return
  }
  if (opts.help || !opts.input) {
    console.log(`Scripting 清单生成与发布工具 v${SCRIPT_VERSION}`)
    console.log('本地生成: node 发布到清单.mjs --build manifest.starter.json --out manifest.json')
    console.log('发布到 GitHub: 先设环境变量 SCRIPTING_MANIFEST_GITHUB_TOKEN，再运行:')
    console.log('  node 发布到清单.mjs --build manifest.starter.json --publish --owner <用户名> --repo <仓库名> [--branch main]')
    return
  }
  const raw = JSON.parse(fs.readFileSync(path.resolve(opts.input), 'utf8'))
  const doc = buildManifestDocument(raw)
  const pretty = JSON.stringify(doc, null, 2) + '\n'
  const outPath = path.resolve(opts.out || 'manifest.json')
  fs.writeFileSync(outPath, pretty, 'utf8')
  console.log(`已生成 ${outPath}（共 ${doc.items.length} 项）`)

  if (opts.publish) {
    const token = process.env.SCRIPTING_MANIFEST_GITHUB_TOKEN || ''
    const res = await publishToGitHub({
      manifestDoc: doc,
      owner: opts.owner,
      repo: opts.repo,
      branch: opts.branch || 'main',
      token,
    })
    console.log(`GitHub 发布成功（${res.action}，${res.itemCount} 项）`)
    console.log(`固定 manifest 地址（填入插件中心或桥配置的 manifestUrl）：`)
    console.log(res.rawUrl)
    console.log('提示：GitHub raw 默认分支 CDN 缓存可能需要 1~5 分钟刷新，刚改完请稍等再拉取验证。')
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(err => {
    console.error(`[错误] ${err && err.message ? err.message : String(err)}`)
    process.exitCode = 1
  })
}
