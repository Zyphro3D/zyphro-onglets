// Test hors VS Code : l'index titre -> session trouve la conversation en cours.
const Module = require('module')
const load = Module._load
Module._load = (r, ...a) => (r === 'vscode' ? {} : load(r, ...a))
const { _indexByTitle } = require('./extension.js')
const t0 = Date.now()
const index = _indexByTitle({ appendLine: () => {} })
const hit = index.get('Panneau VS Code cockpit-ia')
console.log(`${index.size} titres en ${Date.now() - t0} ms ; cible : ${hit ? hit.sessionId : 'absente'}`)
process.exit(hit ? 0 : 1)
