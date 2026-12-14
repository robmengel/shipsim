// Entry point: shows mode-selection landing page (unless deep-linked) and boots Game into #app.

import { Game } from './app/Game';
import { getSavedUsername, hasDirectLaunchParams, showLandingPage } from './ui/LandingPage';

const container = document.getElementById('app');
if (!container) throw new Error('#app not found');

async function boot(root: HTMLElement): Promise<void> {
  if (hasDirectLaunchParams()) {
    const params = new URLSearchParams(window.location.search);
    const rawMp = params.get('server') ?? params.get('mp') ?? params.get('multiplayer');
    const isMpUrl = rawMp !== null && rawMp !== '' && rawMp !== '0' && rawMp !== 'false';
    if (isMpUrl && !getSavedUsername()) {
      const urlServerParam = rawMp === '1' || rawMp === 'true' ? undefined : rawMp;
      const opts = await showLandingPage(root, urlServerParam);
      const nextQuery =
        opts.mode === 'online' && opts.serverUrl
          ? `?server=${encodeURIComponent(opts.serverUrl)}`
          : '?solo=1';
      window.history.replaceState(null, '', `${window.location.pathname}${nextQuery}`);
      await new Game(root, opts).start();
      return;
    }
    await new Game(root).start();
    return;
  }

  const opts = await showLandingPage(root);
  const nextQuery =
    opts.mode === 'online' && opts.serverUrl
      ? `?server=${encodeURIComponent(opts.serverUrl)}`
      : '?solo=1';
  window.history.replaceState(null, '', `${window.location.pathname}${nextQuery}`);
  await new Game(root, opts).start();
}

boot(container).catch((err: unknown) => {
  console.error(err);
  container.innerHTML = `<pre style="color:#f88;padding:20px">Failed to start: ${String(err)}</pre>`;
});
