// Entry point: shows mode-selection landing page (unless deep-linked) and boots Game into #app.

import { Game } from './app/Game';
import { getSavedUsername, hasDirectLaunchParams, showLandingPage } from './ui/LandingPage';

const container = document.getElementById('app');
if (!container) throw new Error('#app not found');

function queryForLaunch(opts: Awaited<ReturnType<typeof showLandingPage>>): string {
  if (opts.mode === 'challenge' && opts.challengeSpec) {
    const base = `?challenge=${encodeURIComponent(opts.challengeSpec.id)}`;
    const params = new URLSearchParams(window.location.search);
    const rawTarget = params.get('target');
    return opts.challengeTarget && rawTarget ? `${base}&target=${encodeURIComponent(rawTarget)}` : base;
  }
  if (opts.mode !== 'online') return '?solo=1';
  if (opts.useAutoServer || !opts.serverUrl) return '?mp=1';
  return `?server=${encodeURIComponent(opts.serverUrl)}`;
}

async function boot(root: HTMLElement): Promise<void> {
  const params = new URLSearchParams(window.location.search);
  const rawChallengeId = params.get('challenge');
  if (rawChallengeId) {
    const opts = await showLandingPage(root, undefined, {
      challengeId: rawChallengeId,
      rawTarget: params.get('target'),
    });
    window.history.replaceState(null, '', `${window.location.pathname}${queryForLaunch(opts)}`);
    await new Game(root, opts).start();
    return;
  }

  if (hasDirectLaunchParams()) {
    const rawMp = params.get('server') ?? params.get('mp') ?? params.get('multiplayer');
    const isMpUrl = rawMp !== null && rawMp !== '' && rawMp !== '0' && rawMp !== 'false';
    if (isMpUrl && !getSavedUsername()) {
      const urlServerParam = rawMp === '1' || rawMp === 'true' ? undefined : rawMp;
      const opts = await showLandingPage(root, urlServerParam);
      window.history.replaceState(null, '', `${window.location.pathname}${queryForLaunch(opts)}`);
      await new Game(root, opts).start();
      return;
    }
    await new Game(root).start();
    return;
  }

  const opts = await showLandingPage(root);
  window.history.replaceState(null, '', `${window.location.pathname}${queryForLaunch(opts)}`);
  await new Game(root, opts).start();
}

boot(container).catch((err: unknown) => {
  console.error(err);
  container.innerHTML = `<pre style="color:#f88;padding:20px">Failed to start: ${String(err)}</pre>`;
});
