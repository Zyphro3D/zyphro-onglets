"""Cas réel : Claude lance une commande en tâche de fond, finit son tour, VS Code part, puis revient."""
import os, sys, time, json
sys.argv = [sys.argv[0], sys.argv[1], 'rattache']
exec(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'essai_garde.py')).read().split("marque = os.path.join")[0])
marque = os.path.join(TRAVAIL, 'marque-fond.txt')
e = Ext(['--allowedTools', 'Bash'])
print('init 1 :', 'ok' if init(e, 'init-1') else 'RIEN')
dire(e, f'Run this bash command IN THE BACKGROUND (run_in_background true): sleep 25; echo FINI > {marque}  '
        'Then reply only: lance. When you are notified it finished, reply only: termine')
sid = e.lire(lambda m: m.get('type') == 'system' and m.get('subtype') == 'init', 60)['session_id']
r = e.lire(lambda m: m.get('type') == 'result', 90); print('1er tour fini :', r and r.get('result'))
e.tuer(); print('VS Code tué', time.strftime('%T'))
for _ in range(60):
    if os.path.exists(marque): break
    time.sleep(1)
time.sleep(25)   # au-delà de GARDE_REPOS : l'ancien code aurait coupé
print('marque :', os.path.exists(marque), time.strftime('%T'))
e2 = Ext(['--resume', sid, '--allowedTools', 'Bash'])
r = init(e2, 'init-2'); print('init 2 :', r and r['response'].get('request_id'))
dire(e2, 'Reply only: present')
res = e2.lire(lambda m: m.get('type') == 'result', 90); print('réponse après retour :', res and res.get('result'))
e2.p.stdin.close(); print('code :', e2.p.wait(timeout=120))
