"""Build a single-file copy of the hub for backups (Drive, D:\\Claude_Project, versions/).
Inlines CSS + JS + apps.json; links/icons point at the live site so it also works from a file.
Usage: python3 tools/build-single.py <repo-dir> <hub-url e.g. https://sanyam1986s-hub.github.io/-1/> <out-file>"""
import json, re, sys, os
root, hub, out = sys.argv[1], sys.argv[2].rstrip('/') + '/', sys.argv[3]
site = hub.rsplit('/', 2)[0] + '/'   # site root that holds every app
rd = lambda f: open(os.path.join(root, f), encoding='utf-8').read()
html = rd('index.html')
apps = json.loads(rd('apps.json'))

for a in apps['apps']:
    a['icon'] = hub + a['icon']
    if a.get('url'): a['url'] = site + a['url'][3:]
    if a.get('version'): a['version']['url'] = site + a['version']['url'][3:]
data = json.dumps(apps, ensure_ascii=False).replace('</', '<\\/')
css = rd('css/hub.css')
html = re.sub(r'<link rel="stylesheet" href="css/hub.css\?v=[^"]+">', lambda m: '<style>\n' + css + '\n</style>', html)
html = re.sub(r'<script src="js/version-core.js\?v=[^"]+"></script>', lambda m: '<script>\n' + rd('js/version-core.js') + '\n</script>', html)
html = re.sub(r'<script src="js/hub.js\?v=[^"]+"></script>', lambda m: '<script>window.BOBO_APPS=' + data + ';</script>\n<script>\n' + rd('js/hub.js') + '\n</script>', html)
html = re.sub(r'<script src="js/fx.js\?v=[^"]+"></script>', lambda m: '<script>\n' + rd('js/fx.js') + '\n</script>', html)
html = re.sub(r'(href|src)="(icons/|help.html|manifest.webmanifest)', lambda m: m.group(1) + '="' + hub + m.group(2), html)
open(out, 'w', encoding='utf-8').write(html)
print('wrote', out, len(html), 'bytes')
