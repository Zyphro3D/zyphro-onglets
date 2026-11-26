// zyphro-onglets : mêmes onglets Claude Code sur tous les postes reliés à un
// même serveur Remote. Tourne côté serveur (extensionKind workspace).
// - Note les conversations ouvertes dans un fichier à elle (globalStorage,
//   donc sur le serveur, commun à tous les postes).
// - Au démarrage, rouvre celles qui manquent. Ne ferme jamais un onglet.
// Lecture seule de ~/.claude/projects ; aucun accès réseau ; aucune dépendance.
'use strict'
const vscode = require('vscode')
const fs = require('fs')
const path = require('path')
const os = require('os')
const crypto = require('crypto')

const CLAUDE_VIEW = 'claudeVSCodePanel'
const UNTITLED = new Set(['Claude Code', 'Untitled', ''])
const TAIL = 512 * 1024 // les titres sont répétés dans le fichier : la fin suffit en général
const MAX_AGE_DAYS = 14
const START_DELAY_MS = 4000 // laisse l'extension Claude restaurer ses propres onglets

let log
let stateFile
let restoring = true
const titleCache = new Map() // fichier -> { mtimeMs, title, sessionId }

const isClaudeTab = tab =>
  tab.input instanceof vscode.TabInputWebview && tab.input.viewType.includes(CLAUDE_VIEW)

const openTitles = () =>
  vscode.window.tabGroups.all
    .flatMap(g => g.tabs)
    .filter(isClaudeTab)
    .map(t => t.label.trim())

// Dernier titre d'une session (renommage prioritaire sur le titre automatique).
const readTitle = file => {
  const st = fs.statSync(file)
  const hit = titleCache.get(file)
  if (hit && hit.mtimeMs === st.mtimeMs) return hit
  const scan = text => {
    let custom, ai, sessionId
    for (const line of text.split('\n')) {
      if (!line.includes('-title"')) continue
      try {
        const d = JSON.parse(line)
        if (d.type === 'custom-title') custom = d.customTitle
        else if (d.type === 'ai-title') ai = d.aiTitle
        sessionId = d.sessionId || sessionId
      } catch { /* ligne coupée par la lecture de la fin : ignorée */ }
    }
    return { title: custom || ai, sessionId }
  }
  const fd = fs.openSync(file, 'r')
  try {
    const len = Math.min(st.size, TAIL)
    const buf = Buffer.alloc(len)
    fs.readSync(fd, buf, 0, len, st.size - len)
    let found = scan(buf.toString('utf8'))
    if (!found.title && st.size > TAIL) {
      fs.readSync(fd, buf, 0, len, 0) // sinon le début, jamais le fichier entier
      found = scan(buf.toString('utf8'))
    }
    const entry = { mtimeMs: st.mtimeMs, title: found.title, sessionId: found.sessionId || path.basename(file, '.jsonl') }
    titleCache.set(file, entry)
    return entry
  } finally {
    fs.closeSync(fd)
  }
}

// Titre -> sessionId, la plus récente gagnant en cas de doublon.
const indexByTitle = () => {
  const root = path.join(os.homedir(), '.claude', 'projects')
  const limit = Date.now() - MAX_AGE_DAYS * 86400000
  const index = new Map()
  let dirs = []
  try { dirs = fs.readdirSync(root) } catch { return index }
  for (const dir of dirs) {
    let files = []
    try { files = fs.readdirSync(path.join(root, dir)) } catch { continue }
    for (const name of files) {
      if (!name.endsWith('.jsonl')) continue
      const file = path.join(root, dir, name)
      try {
        const st = fs.statSync(file)
        if (st.mtimeMs < limit) continue
        const { title, sessionId } = readTitle(file)
        if (!title) continue
        const prev = index.get(title)
        if (prev && prev.mtimeMs >= st.mtimeMs) { log.appendLine(`Titre en double, gardé le plus récent : ${title}`); continue }
        index.set(title, { sessionId, mtimeMs: st.mtimeMs })
      } catch (err) { log.appendLine(`Lecture impossible : ${file} (${err.message})`) }
    }
  }
  return index
}

const readState = () => {
  try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')) } catch { return { sessions: [] } }
}

// Écriture atomique : fichier temporaire puis renommage.
const writeState = sessions => {
  const tmp = `${stateFile}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify({ updated: new Date().toISOString(), sessions }, null, 1))
  fs.renameSync(tmp, stateFile)
}

const record = () => {
  if (restoring) return
  const index = indexByTitle()
  const sessions = []
  for (const title of openTitles()) {
    if (UNTITLED.has(title)) continue
    const hit = index.get(title)
    if (hit) sessions.push({ sessionId: hit.sessionId, title })
    else log.appendLine(`Onglet sans conversation trouvée : ${title}`)
  }
  writeState(sessions)
}

const restore = async () => {
  const open = new Set(openTitles())
  const missing = readState().sessions.filter(s => !open.has(s.title))
  for (const s of missing) {
    if (!/^[0-9a-f-]{36}$/i.test(s.sessionId)) continue
    try {
      await vscode.commands.executeCommand('claude-vscode.editor.open', s.sessionId)
      log.appendLine(`Rouverte : ${s.title}`)
    } catch (err) {
      log.appendLine(`Échec à l'ouverture de ${s.title} : ${err.message}`)
    }
  }
  return missing.length
}

let timer
const debounced = () => { clearTimeout(timer); timer = setTimeout(() => { try { record() } catch (e) { log.appendLine(e.message) } }, 1500) }

function activate(context) {
  log = vscode.window.createOutputChannel('Onglets Claude')
  context.subscriptions.push(log)
  const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '(aucun dossier)'
  const key = crypto.createHash('sha256').update(folder).digest('hex').slice(0, 16)
  fs.mkdirSync(context.globalStorageUri.fsPath, { recursive: true })
  stateFile = path.join(context.globalStorageUri.fsPath, `onglets-${key}.json`)

  context.subscriptions.push(
    vscode.window.tabGroups.onDidChangeTabs(debounced),
    vscode.commands.registerCommand('zyphroOnglets.sync', async () => {
      restoring = true
      const n = await restore()
      restoring = false
      record()
      vscode.window.showInformationMessage(n ? `${n} conversation(s) rouverte(s).` : 'Onglets déjà à jour.')
    }),
  )

  setTimeout(async () => {
    try { await restore() } catch (e) { log.appendLine(e.message) }
    restoring = false
    debounced()
  }, START_DELAY_MS)
}

function deactivate() { clearTimeout(timer) }

module.exports = { activate, deactivate, _indexByTitle: l => { log = l; return indexByTitle() } }
