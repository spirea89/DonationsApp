import { readFile } from 'node:fs/promises';
export async function renderPage() {
  const [template, css, app, logo, localStore] = await Promise.all([
    readFile('src/index.html', 'utf8'), readFile('src/styles.css', 'utf8'), readFile('src/app.js', 'utf8'),
    readFile('src/assets/zina-logo.png'), readFile('src/local-store.js', 'utf8')
  ]);
  return template.replace('__STYLES__', () => css).replace('__APP__', () => app)
    .replace('__LOCAL_STORE__', () => localStore.replace(/^export /gm, ''))
    .replace('__ZINA_LOGO__', () => 'data:image/png;base64,' + logo.toString('base64'));
}
