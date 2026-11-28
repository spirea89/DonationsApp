import { readFile } from 'node:fs/promises';
export async function renderPage(config = { storage: 'server', home: '/' }) {
  const [template, css, app, logo, store] = await Promise.all([
    readFile('src/index.html', 'utf8'), readFile('src/styles.css', 'utf8'), readFile('src/app.js', 'utf8'),
    readFile('src/assets/zina-logo.png'), readFile('src/github-store.js', 'utf8')
  ]);
  return template.replace('__STYLES__', () => css).replace('__APP__', () => app)
    .replace('__CONFIG__', () => 'window.ZINA_CONFIG = ' + JSON.stringify(config) + ';')
    .replace('__GITHUB_STORE__', () => config.storage === 'github' ? store.replace('export class ', 'class ') : '')
    .replace('__HOME_URL__', () => config.home)
    .replace('__ZINA_LOGO__', () => 'data:image/png;base64,' + logo.toString('base64'));
}
