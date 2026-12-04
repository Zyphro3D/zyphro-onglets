# zyphro-onglets

Extension VS Code pour qui ouvre le même serveur en Remote depuis plusieurs postes : les onglets de conversation Claude Code ouverts sur un poste sont rouverts sur l'autre au démarrage.

- S'installe une fois, sur le serveur Remote ; elle tourne côté serveur.
- Note les conversations ouvertes (titre → identifiant, lus dans `~/.claude/projects`, en lecture seule) dans un fichier à elle.
- Au démarrage d'un poste, rouvre celles qui manquent. Ne ferme jamais un onglet.
- **Conversations qui continuent sans VS Code** (0.2) : « Onglets Claude : nouvelle conversation » ouvre un onglet terminal sur une conversation qui tourne dans tmux, sur le serveur. Fermer l'onglet ou VS Code ne l'arrête pas ; au démarrage, les onglets sont rattachés dans l'ordre où on les avait rangés (une conversation finie n'est pas recréée). « Ouvrir une conversation en cours » rattache une conversation lancée ailleurs. Lanceur : réglage `zyphroOnglets.cctVue` (défaut `~/.local/bin/cct-vue`).
- **Gardien `garde/claude-garde`** : garde le panneau Claude normal de VS Code et fait survivre ses conversations à la fermeture de VS Code. Il s'utilise par le réglage machine de l'extension Claude Code, `"claudeCode.claudeProcessWrapper": "~/.local/bin/claude-garde"` (chemin absolu, dans `~/.vscode-server/data/Machine/settings.json`), puis « Developer: Reload Window ». Claude tourne détaché ; VS Code fermé, la réponse continue, y compris les commandes en tâche de fond ; rouvrir la conversation rebranche le panneau sur le Claude en cours (initialisation rejouée, demandes d'autorisation reposées). Sans VS Code, Claude s'arrête proprement après 10 min sans sortie ni commande en cours (`GARDE_REPOS`, en secondes). Journal : `~/.cache/claude-garde/journal.log`. Pour revenir en arrière : retirer le réglage.
- Commande « Onglets Claude : synchroniser maintenant » ; journal dans le canal de sortie « Onglets Claude ».
- Aucun accès réseau, aucune dépendance.

Tests : `node test.js` (index des titres), `node test-vues.js` (conversations tmux, avec `TMUX_TMPDIR` jetable et un faux `claude`).

Essais du gardien (lancent un vrai Claude, modèle haiku) : `python3 garde/essai_garde.py DOSSIER detache|rattache|permission` et `GARDE_REPOS=15 python3 garde/essai_fond.py DOSSIER`.

Construction : `python3 build.py`, puis installation du `.vsix` sur le serveur.

Licence : PolyForm Noncommercial 1.0.0.
