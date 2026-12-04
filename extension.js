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
const { execFile } = require('child_process')

const CLAUDE_VIEW = 'claudeVSCodePanel'
const UNTITLED = new Set(['Claude Code', 'Untitled', ''])
const TAIL = 512 * 1024 // les titres sont répétés dans le fichier : la fin suffit en général
const MAX_AGE_DAYS = 14
const START_DELAY_MS = 4000 // laisse l'extension Claude restaurer ses propres onglets

// Conversations « tmux » : un onglet terminal VS Code affiche une conversation qui tourne
// dans tmux (lanceur cct-vue). Fermer l'onglet ou VS Code ne l'arrête pas.
const NOM_OK = /^[A-Za-z0-9_-]+$/
const vueCmd = () =>
  vscode.workspace.getConfiguration('zyphroOnglets').get('cctVue') ||
  path.join(os.homedir(), '.local', 'bin', 'cct-vue')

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

// Terminaux ouverts par cette extension, dans l'ordre des onglets.
const isVue = term => term.creationOptions?.shellPath === vueCmd() && NOM_OK.test(term.name)
const openVues = () => {
  const vues = new Set(vscode.window.terminals.filter(isVue).map(t => t.name))
  return vscode.window.tabGroups.all
    .flatMap(g => g.tabs)
    .filter(t => t.input instanceof vscode.TabInputTerminal && vues.has(t.label))
    .map(t => t.label)
}

// Conversations qui tournent dans tmux (session « claude » de cct), avec leur état.
const tmuxConvs = () => new Promise(resolve => {
  execFile('tmux', ['list-windows', '-t', '=claude', '-F', '#W\t#{@etat}'], { timeout: 5000 }, (err, out) => {
    if (err) return resolve([])
    resolve(out.split('\n').filter(Boolean).map(l => { const [nom, etat] = l.split('\t'); return { nom, etat } }))
  })
})

const ouvrirVue = (nom, extra = []) => {
  const term = vscode.window.createTerminal({
    name: nom,
    shellPath: vueCmd(),
    shellArgs: [nom, ...extra],
    location: vscode.TerminalLocation.Editor,
    iconPath: new vscode.ThemeIcon('comment-discussion'),
    isTransient: true, // VS Code ne la ranime pas lui-même : c'est restore() qui la rattache
  })
  term.show()
  return term
}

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

// Titre d'onglet -> session. L'extension Claude tronque les titres longs avec « … » :
// on cherche alors les titres qui commencent pareil, le plus récent gagnant.
const lookup = (index, label) => {
  const exact = index.get(label)
  if (exact) return exact
  if (!label.endsWith('…')) return undefined
  const prefix = label.slice(0, -1).trimEnd()
  let best
  for (const [title, hit] of index) {
    if (title.startsWith(prefix) && (!best || hit.mtimeMs > best.mtimeMs)) best = { ...hit, title }
  }
  return best
}

// Un onglet ouvert correspond-il à ce titre complet ?
const sameTab = (label, title) =>
  label === title || (label.endsWith('…') && title.startsWith(label.slice(0, -1).trimEnd()))

const readState = () => {
  try { return { sessions: [], vues: [], ...JSON.parse(fs.readFileSync(stateFile, 'utf8')) } } catch { return { sessions: [], vues: [] } }
}

// Écriture atomique : fichier temporaire puis renommage.
const writeState = (sessions, vues, seen) => {
  const tmp = `${stateFile}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify({ updated: new Date().toISOString(), folder: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath, sessions, vues, seen }, null, 1))
  fs.renameSync(tmp, stateFile)
}

const record = () => {
  if (restoring) return
  const index = indexByTitle()
  const sessions = []
  for (const title of openTitles()) {
    if (UNTITLED.has(title)) continue
    const hit = lookup(index, title)
    if (hit) sessions.push({ sessionId: hit.sessionId, title: hit.title ?? title })
    else log.appendLine(`Onglet sans conversation trouvée : ${title}`)
  }
  // Relevé de diagnostic : ce que VS Code montre comme onglets (type + titre).
  const seen = vscode.window.tabGroups.all.flatMap(g => g.tabs).map(t => ({
    label: t.label, kind: t.input?.constructor?.name, viewType: t.input?.viewType,
  }))
  writeState(sessions, openVues(), seen)
}

const restore = async () => {
  const open = openTitles()
  const missing = readState().sessions.filter(s => !open.some(label => sameTab(label, s.title)))
  for (const s of missing) {
    if (!/^[0-9a-f-]{36}$/i.test(s.sessionId)) continue
    try {
      await vscode.commands.executeCommand('claude-vscode.editor.open', s.sessionId)
      log.appendLine(`Rouverte : ${s.title}`)
    } catch (err) {
      log.appendLine(`Échec à l'ouverture de ${s.title} : ${err.message}`)
    }
  }
  // Conversations tmux, dans l'ordre noté. Une conversation finie (/exit) n'est pas recréée.
  const vivantes = new Set((await tmuxConvs()).map(c => c.nom))
  const ouvertes = new Set(openVues())
  let n = missing.length
  for (const nom of readState().vues) {
    if (ouvertes.has(nom) || !NOM_OK.test(nom)) continue
    if (!vivantes.has(nom)) { log.appendLine(`Conversation tmux finie, onglet non rouvert : ${nom}`); continue }
    ouvrirVue(nom)
    log.appendLine(`Rattachée : ${nom}`)
    n++
  }
  return n
}

let timer
const debounced = () => { clearTimeout(timer); timer = setTimeout(() => { try { record() } catch (e) { log.appendLine(e.message) } }, 1500) }

function activate(context) {
  log = vscode.window.createOutputChannel('Onglets Claude')
  context.subscriptions.push(log)
  // path.resolve retire la barre finale : « /home/x/ » et « /home/x » = même dossier.
  const raw = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath
  const folder = raw ? path.resolve(raw) : '(aucun dossier)'
  const key = crypto.createHash('sha256').update(folder).digest('hex').slice(0, 16)
  fs.mkdirSync(context.globalStorageUri.fsPath, { recursive: true })
  stateFile = path.join(context.globalStorageUri.fsPath, `onglets-${key}.json`)

  const dossier = raw ? ['--dir', raw] : []
  context.subscriptions.push(
    vscode.window.tabGroups.onDidChangeTabs(debounced),
    // VS Code qui s'arrête ferme ses terminaux : ne pas noter ces fermetures-là,
    // sinon la liste des onglets serait vidée juste avant la réouverture.
    vscode.window.onDidCloseTerminal(t => {
      if (t.exitStatus?.reason === vscode.TerminalExitReason?.Shutdown) { restoring = true; clearTimeout(timer) }
    }),
    vscode.commands.registerCommand('zyphroOnglets.nouvelle', async () => {
      const prises = new Set((await tmuxConvs()).map(c => c.nom))
      const nom = await vscode.window.showInputBox({
        title: 'Nouvelle conversation (continue quand VS Code est fermé)',
        prompt: 'Nom court : lettres, chiffres, - et _',
        validateInput: v => !NOM_OK.test(v) ? 'Lettres, chiffres, - et _ seulement' : prises.has(v) ? 'Ce nom tourne déjà : « Ouvrir une conversation »' : undefined,
      })
      if (nom) ouvrirVue(nom, dossier)
    }),
    vscode.commands.registerCommand('zyphroOnglets.ouvrir', async () => {
      const ouvertes = new Set(openVues())
      const convs = (await tmuxConvs()).filter(c => !ouvertes.has(c.nom))
      if (!convs.length) return vscode.window.showInformationMessage('Aucune autre conversation tmux en cours.')
      const etat = { fini: '● réponse prête', question: '● attend ta réponse' }
      const pick = await vscode.window.showQuickPick(
        convs.map(c => ({ label: c.nom, description: etat[c.etat] || '' })),
        { title: 'Ouvrir une conversation en cours' })
      if (pick) ouvrirVue(pick.label)
    }),
    vscode.commands.registerCommand('zyphroOnglets.sync', async () => {
      restoring = true
      const n = await restore()
      restoring = false
      record()
      vscode.window.showInformationMessage(n ? `${n} conversation(s) rouverte(s).` : 'Onglets déjà à jour.')
    }),
  )

  // Bouton dans la barre du bas : nouvelle conversation qui continue sans VS Code.
  const bouton = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100)
  bouton.text = '$(comment-discussion) Conversation tmux'
  bouton.tooltip = 'Nouvelle conversation Claude qui continue quand VS Code est fermé (Ctrl+Alt+N)'
  bouton.command = 'zyphroOnglets.nouvelle'
  bouton.show()
  context.subscriptions.push(bouton)

  setTimeout(async () => {
    try { await restore() } catch (e) { log.appendLine(e.message) }
    restoring = false
    debounced()
  }, START_DELAY_MS)
}

function deactivate() { clearTimeout(timer) }

module.exports = { activate, deactivate, _indexByTitle: l => { log = l; return indexByTitle() } }
