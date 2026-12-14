// Entry point: boots the Game and attaches it to #app.

import { Game } from './app/Game';

const container = document.getElementById('app');
if (!container) throw new Error('#app not found');

new Game(container).start().catch((err: unknown) => {
  console.error(err);
  container.innerHTML = `<pre style="color:#f88;padding:20px">Failed to start: ${String(err)}</pre>`;
});
