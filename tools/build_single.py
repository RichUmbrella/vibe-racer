#!/usr/bin/env python3
"""Bundle Vibe Racer into one self-contained HTML file (no build tools or extra dependencies).

Walks the ES-module graph from src/main.js (three.js and its addons included), embeds every module's
source, and at load time turns each into a blob: URL wired up through an import map. style.css is inlined.

    python3 tools/build_single.py            -> dist/VibeRacer.html  (double-click to play)
    python3 tools/build_single.py --plain    -> dist/VibeRacer-full.html  (uncompressed models)
"""
import base64
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
ENTRY = ROOT / 'src' / 'main.js'
OUT = ROOT / 'dist' / 'VibeRacer.html'
BARE = {  # the import map index.html uses
    'three': ROOT / 'node_modules/three/build/three.module.js',
    'three/addons/': ROOT / 'node_modules/three/examples/jsm/',
}

# import/export statements only (line-anchored, so JSDoc examples in comments are left alone)
STMT = re.compile(r'''^(\s*(?:import|export)\b[^;'"]*?\bfrom\s*)(['"])([^'"]+)\2''', re.M)
SIDE = re.compile(r'''^(\s*import\s*)(['"])([^'"]+)\2''', re.M)


def resolve(spec, importer):
    if spec in BARE:
        return BARE[spec]
    if spec.startswith('three/addons/'):
        return BARE['three/addons/'] / spec[len('three/addons/'):]
    if spec.startswith(('./', '../')):
        return (importer.parent / spec).resolve()
    sys.exit(f'unsupported import "{spec}" in {importer}')


def key(path):
    return 'vr/' + path.relative_to(ROOT).as_posix()


def build():
    sources, queue = {}, [ENTRY.resolve()]
    while queue:
        path = queue.pop()
        k = key(path)
        if k in sources:
            continue
        if not path.is_file():
            sys.exit(f'missing module {path}')
        text = path.read_text(encoding='utf-8')

        def swap(m, path=path):
            dep = resolve(m.group(3), path)
            queue.append(dep)
            return f'{m.group(1)}{m.group(2)}{key(dep)}{m.group(2)}'

        sources[k] = SIDE.sub(swap, STMT.sub(swap, text))
        if path.name == 'DRACOLoader.js':  # it resolves its decoder files against import.meta.url, which a blob: URL can't be; assets.js serves them from memory
            sources[k] = sources[k].replace('import.meta.url', "'https://embedded.invalid/jsm/loaders/'")

    html = (ROOT / 'index.html').read_text(encoding='utf-8')
    css = (ROOT / 'style.css').read_text(encoding='utf-8')
    html = html.replace('<link rel="stylesheet" href="style.css">', f'<style>\n{css}\n</style>')
    html = re.sub(r'<script type="importmap">.*?</script>\s*', '', html, flags=re.S)
    payload = json.dumps(sources).replace('</', '<\\/')  # never close the <script> early
    b64 = lambda p: base64.b64encode(p.read_bytes()).decode('ascii')
    plain = '--plain' in sys.argv  # uncompressed models/*.glb instead of the Draco set: bigger file, for local play
    web = sorted((ROOT / 'models' / ('' if plain else 'web')).glob('*.glb'))  # exports from the Blender studio
    if not web:
        sys.exit('models/web/*.glb missing: export the models from the Blender studio first')
    models = json.dumps({p.stem: b64(p) for p in web})
    dlib = BARE['three/addons/'] / 'libs' / 'draco'
    draco = json.dumps({'wrapper': (dlib / 'draco_wasm_wrapper.js').read_text(encoding='utf-8'), 'wasm': b64(dlib / 'draco_decoder.wasm')}).replace('</', '<\\/')
    loader = f'''<script>
// Modules are embedded as text; each becomes a blob: URL and an import map points the rewritten specifiers at them.
globalThis.__vrModels = {models};
globalThis.__vrDraco = {draco};
(() => {{
  const src = {payload};
  const imports = {{}};
  for (const [k, code] of Object.entries(src)) imports[k] = URL.createObjectURL(new Blob([code], {{ type: 'text/javascript' }}));
  const map = document.createElement('script');
  map.type = 'importmap';
  map.textContent = JSON.stringify({{ imports }});
  document.currentScript.after(map);
  const main = document.createElement('script');
  main.type = 'module';
  main.textContent = 'import "{key(ENTRY.resolve())}";';
  map.after(main);
}})();
</script>'''
    entry_tag = '<script type="module" src="src/main.js"></script>'
    if entry_tag not in html:
        sys.exit('index.html no longer has the expected entry <script>; update build_single.py')
    html = html.replace(entry_tag, loader)
    out = OUT.with_name('VibeRacer-full.html') if plain else OUT
    out.parent.mkdir(exist_ok=True)
    out.write_text(html, encoding='utf-8')
    print(f'{out.relative_to(ROOT)}: {len(sources)} modules, {out.stat().st_size / 1e6:.2f} MB')


if __name__ == '__main__':
    build()
