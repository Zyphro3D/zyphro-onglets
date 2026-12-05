"""Essai réel de claude-garde : imite l'extension (protocole stream-json) et la tue en pleine réponse."""
import json, os, signal, subprocess, sys, time, select, glob

GARDE = os.path.expanduser('~/dev/zyphro-onglets/garde/claude-garde')
BIN = glob.glob(os.path.expanduser('~/.vscode-server/extensions/anthropic.claude-code-*/resources/native-binary/claude'))[-1]
TRAVAIL = sys.argv[1]
scenario = sys.argv[2]
env = {k: v for k, v in os.environ.items() if not k.startswith(('CLAUDE', 'VSCODE'))}
BASE = ['--output-format', 'stream-json', '--input-format', 'stream-json', '--verbose', '--model', 'haiku',
        '--permission-prompt-tool', 'stdio']


class Ext:
    def __init__(self, extra):
        self.p = subprocess.Popen([GARDE, BIN, *BASE, *extra], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                  cwd=TRAVAIL, env=env, start_new_session=True)
        self.buf = b''

    def send(self, m):
        self.p.stdin.write((json.dumps(m) + '\n').encode()); self.p.stdin.flush()

    def lire(self, cond, delai):
        fin = time.time() + delai
        while time.time() < fin:
            if b'\n' in self.buf:
                ligne, self.buf = self.buf.split(b'\n', 1)
                try:
                    m = json.loads(ligne)
                except ValueError:
                    continue
                if cond(m):
                    return m
                continue
            r, _, _ = select.select([self.p.stdout], [], [], 0.5)
            if r:
                d = os.read(self.p.stdout.fileno(), 1 << 20)
                if not d:
                    return None
                self.buf += d
        return None

    def tuer(self):
        os.killpg(self.p.pid, signal.SIGKILL); self.p.wait()


def init(e, rid):
    e.send({'type': 'control_request', 'request_id': rid, 'request': {'subtype': 'initialize'}})
    return e.lire(lambda m: m.get('type') == 'control_response', 60)


def dire(e, texte):
    e.send({'type': 'user', 'message': {'role': 'user', 'content': texte}, 'parent_tool_use_id': None, 'session_id': ''})


marque = os.path.join(TRAVAIL, f'marque-{scenario}.txt')
attente = 40 if scenario == 'recharge' else 12
consigne = (f'Run exactly this bash command with the Bash tool, nothing else: sleep {attente}; echo FINI > {marque}  '
            'Then reply with the single word: termine')
extra = ['--allowedTools', 'Bash'] if scenario in ('detache', 'rattache', 'recharge') else ['--permission-mode', 'default']
e = Ext(extra)
r = init(e, 'init-1'); print('init 1 :', 'ok' if r else 'RIEN')
dire(e, consigne)
sid = e.lire(lambda m: m.get('type') == 'system' and m.get('subtype') == 'init', 60)['session_id']
print('session', sid)
if scenario == 'permission':
    req = e.lire(lambda m: m.get('type') == 'control_request', 90)
    print('demande reçue :', req and req['request'].get('subtype'))
else:
    e.lire(lambda m: m.get('type') == 'assistant' and any(c.get('type') == 'tool_use' for c in m['message']['content']), 90)
    print('outil Bash lancé')
if scenario == 'recharge':
    # Fenêtre rechargée : l'ancien lanceur ferme son entrée mais reste en vie, et Claude
    # n'écrit rien pendant la commande. Le nouveau VS Code doit être servi en moins de 60 s.
    e.p.stdin.close(); print('entrée de l\'ancien VS Code fermée', time.strftime('%T'))
    time.sleep(3)
    debut = time.time()
    e2 = Ext(['--resume', sid] + extra)
    r = init(e2, 'init-2')
    print('init 2 :', r and r['response'].get('request_id'), f'en {time.time() - debut:.1f} s')
    res = e2.lire(lambda m: m.get('type') == 'result', 120)
    print('résultat reçu après retour :', res and res.get('result'))
    e2.tuer(); e.tuer()  # le gardien de test finit seul (GARDE_REPOS)
    sys.exit(0)
e.tuer(); print('VS Code tué', time.strftime('%T'))

if scenario == 'detache':
    for _ in range(60):
        if os.path.exists(marque): break
        time.sleep(1)
    print('marque écrite sans VS Code :', os.path.exists(marque), time.strftime('%T'))
    time.sleep(12)
    print('gardien encore là :', os.path.exists(os.path.expanduser(f'~/.cache/claude-garde/{sid}.sock')))
else:
    time.sleep(3)
    e2 = Ext(['--resume', sid] + extra)
    r = init(e2, 'init-2'); print('init 2 (rejouée) :', r and r['response'].get('request_id'))
    if scenario == 'permission':
        req = e2.lire(lambda m: m.get('type') == 'control_request', 10)
        print('demande reposée :', req and req['request'].get('subtype'))
        e2.send({'type': 'control_response', 'response': {'subtype': 'success', 'request_id': req['request_id'],
                 'response': {'behavior': 'allow', 'updatedInput': req['request']['input']}}})
    res = e2.lire(lambda m: m.get('type') == 'result', 120)
    print('résultat reçu après retour :', res and res.get('result'))
    print('marque :', os.path.exists(marque))
    e2.p.stdin.close()
    print('code de sortie après fermeture :', e2.p.wait(timeout=30))
