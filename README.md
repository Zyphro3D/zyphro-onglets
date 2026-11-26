# zyphro-onglets

Extension VS Code pour qui ouvre le même serveur en Remote depuis plusieurs postes : les onglets de conversation Claude Code ouverts sur un poste sont rouverts sur l'autre au démarrage.

- S'installe une fois, sur le serveur Remote ; elle tourne côté serveur.
- Note les conversations ouvertes (titre → identifiant, lus dans `~/.claude/projects`, en lecture seule) dans un fichier à elle.
- Au démarrage d'un poste, rouvre celles qui manquent. Ne ferme jamais un onglet.
- Commande « Onglets Claude : synchroniser maintenant » ; journal dans le canal de sortie « Onglets Claude ».
- Aucun accès réseau, aucune dépendance.

Construction : `python3 build.py`, puis installation du `.vsix` sur le serveur.

Licence : PolyForm Noncommercial 1.0.0.
