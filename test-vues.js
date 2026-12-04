// Test hors VS Code des conversations tmux : API VS Code imitée, vrais tmux et cct-vue.
// Lancer avec TMUX_TMPDIR sur un dossier jetable et un faux « claude » en tête du PATH.
// Scénario : deux onglets ouverts, VS Code « fermé » (terminaux tués), une conversation
// finie entre-temps, VS Code « rouvert » : seule la vivante revient, à sa place.
'use strict'
const Module = require('module')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')

const VUE = process.env.CCT_VUE
const store = fs.mkdtempSync(path.join(process.env.TMUX_TMPDIR, 'store-'))
const tmux = (...a) => execFileSync('tmux', a, { encoding: 'utf8' })
const sleep = ms => new Promise(r => setTimeout(r, ms))

// --- imitation minimale de l'API vscode ---
class TabInputTerminal {}
class TabInputWebview {}
let tabs = []; let terminals = []; const commands = {}; let onTabs = () => {}
const vscode = {
  TabInputTerminal, TabInputWebview,
  TerminalLocation: { Editor: 2 },
  TerminalExitReason: { Shutdown: 1 },
  StatusBarAlignment: { Left: 1 },
  ThemeIcon: class { constructor(id) { this.id = id } },
  window: {
    tabGroups: { get all() { return [{ tabs }] }, onDidChangeTabs: f => { onTabs = f; return { dispose() {} } } },
    get terminals() { return terminals },
    createStatusBarItem: () => ({ show() {}, dispose() {} }),
    onDidCloseTerminal: () => ({ dispose() {} }),
    createOutputChannel: () => ({ appendLine: l => console.log('  [log]', l), dispose() {} }),
    createTerminal(o) {
      // Un vrai terminal : le lanceur tourne dans un tmux « extérieur » qui joue le rôle de VS Code.
      const id = `t${Math.random().toString(36).slice(2, 8)}`
      execFileSync('tmux', ['-L', 'vscode', '-f', '/dev/null', 'new-session', '-d', '-s', id, '-x', '100', '-y', '20', o.shellPath, ...o.shellArgs])
      const term = { name: o.name, creationOptions: o, id, show() {} }
      terminals.push(term)
      const tab = new TabInputTerminal()
      tabs.push({ label: o.name, input: tab })
      onTabs()
      return term
    },
    showInformationMessage: m => console.log('  [info]', m),
  },
  workspace: { workspaceFolders: [{ uri: { fsPath: os.homedir() } }], getConfiguration: () => ({ get: () => VUE }) },
  commands: {
    registerCommand: (n, f) => { commands[n] = f; return { dispose() {} } },
    executeCommand: async () => {},
  },
}
const load = Module._load
Module._load = (r, ...a) => (r === 'vscode' ? vscode : load(r, ...a))

const ctx = () => ({ subscriptions: [], globalStorageUri: { fsPath: store } })
const ecran = term => tmux('-L', 'vscode', 'capture-pane', '-p', '-t', term.id).split('\n').find(Boolean) || ''
const fermerVSCode = () => {
  try { execFileSync('tmux', ['-L', 'vscode', 'kill-server']) } catch { /* déjà fermé */ }
  tabs = []; terminals = []
}
const etat = () => JSON.parse(fs.readFileSync(fs.readdirSync(store).filter(f => f.endsWith('.json')).map(f => path.join(store, f))[0], 'utf8'))
let echecs = 0
const verifie = (ok, msg) => { console.log(`${ok ? 'OK  ' : 'ÉCHEC'} ${msg}`); if (!ok) echecs++ }

;(async () => {
  let ext = require('./extension.js')
  ext.activate(ctx())
  await sleep(4500) // restauration de démarrage (rien à rouvrir)

  // 1. Deux nouvelles conversations par la commande, avec un nom saisi.
  for (const nom of ['alpha', 'beta']) {
    vscode.window.showInputBox = async () => nom
    await commands['zyphroOnglets.nouvelle']()
  }
  await sleep(2500)
  verifie(ecran(terminals[0]).includes('--name alpha'), `onglet alpha affiche alpha (${ecran(terminals[0])})`)
  verifie(ecran(terminals[1]).includes('--name beta'), `onglet beta affiche beta (${ecran(terminals[1])})`)
  verifie(JSON.stringify(etat().vues) === '["alpha","beta"]', `ordre noté : ${JSON.stringify(etat().vues)}`)

  // 2. L'utilisateur range : beta avant alpha.
  tabs.reverse(); onTabs(); await sleep(2000)
  verifie(JSON.stringify(etat().vues) === '["beta","alpha"]', `nouvel ordre noté : ${JSON.stringify(etat().vues)}`)

  // 3. VS Code fermé : les conversations continuent.
  ext.deactivate(); fermerVSCode(); await sleep(1000)
  const vivantes = tmux('list-windows', '-t', '=claude', '-F', '#W').trim().split('\n')
  verifie(vivantes.includes('alpha') && vivantes.includes('beta'), `conversations vivantes après fermeture : ${vivantes}`)
  const vues = tmux('ls', '-F', '#S').trim().split('\n').filter(s => s.startsWith('vue-'))
  verifie(vues.length === 0, `aucune vue orpheline (${vues.length})`)

  // 4. Une conversation se termine pendant que VS Code est fermé.
  tmux('kill-window', '-t', '=claude:=alpha')

  // 5. Réouverture : beta revient, alpha (finie) non.
  delete require.cache[require.resolve('./extension.js')]
  ext = require('./extension.js')
  ext.activate(ctx())
  await sleep(6500)
  verifie(terminals.map(t => t.name).join() === 'beta', `rouverts : ${terminals.map(t => t.name).join() || '(aucun)'}`)
  verifie(terminals[0] && ecran(terminals[0]).includes('--name beta'), 'beta rattachée à sa conversation')
  verifie(JSON.stringify(etat().vues) === '["beta"]', `état après réouverture : ${JSON.stringify(etat().vues)}`)

  // 6. « Ouvrir une conversation en cours » propose ce qui tourne sans onglet.
  execFileSync(path.join(path.dirname(VUE), 'cct'), ['gamma'], { stdio: 'ignore' })
  let propose
  vscode.window.showQuickPick = async items => { propose = items.map(i => i.label); return items[0] }
  await commands['zyphroOnglets.ouvrir']()
  await sleep(1500)
  verifie(JSON.stringify(propose) === '["gamma"]', `proposées : ${JSON.stringify(propose)}`)
  verifie(terminals.map(t => t.name).join() === 'beta,gamma', `onglets : ${terminals.map(t => t.name).join()}`)

  ext.deactivate(); fermerVSCode()
  console.log(echecs ? `${echecs} échec(s)` : 'tout est bon')
  process.exit(echecs ? 1 : 0)
})()
