// Redraw everything after the show changed.
import { renderBusk } from './busk.js';
import { $, S } from './core.js';
import { renderCueTable, renderSceneTable } from './cues.js';
import { renderFx } from './fx.js';
import { renderRuntime, renderScenes } from './live.js';
import { renderPads } from './pads.js';
import { renderPatch, renderProfiles } from './patch.js';
import { renderControls } from './program.js';
import { renderScreens } from './screens.js';
import { renderGroups } from './selection.js';
import { renderSettings } from './setup.js';
import { renderLooks, renderSongs } from './songs.js';
import { renderLive, renderStages } from './stage2d.js';
import { renderTracks } from './tracks.js';
import { renderSetup3d } from './view3d.js';

// ----- render: everything -----------------------------------------------
// Each part and where it is shown. Parts on other tabs are redrawn when you open that tab, so a
// change to the show only redraws what you can see (much less work while busking or editing).
const PARTS = [
  [renderGroups, '#groupBar'],
  [renderScenes, '#liveScenes'],
  [renderCueTable, '#cueTable'],
  [renderSceneTable, '#sceneTable'],
  [renderPatch, '#addProfile'],
  [renderProfiles, '#profileList'],
  [renderSettings, '#setForm'],
  [renderSongs, '#songList'],
  [renderLooks, '#lookList'],
  [renderBusk, ['#liveBusk', '#songsBusk']],
  [renderPads, ['#livePads', '#songsPads']],
  [renderFx, '#fxList'],
  [renderTracks, '#tkSongs'],
  [renderSetup3d, '#modelList'],
  [renderScreens, '#screenList'],
  [renderControls, '#controls'],
];
const stale = new Set();
const shown = (sels) => [].concat(sels).some((sel) => {
  const el = $(sel);
  if (!el) return false;
  const tab = el.closest('.tab');
  return !tab || tab.classList.contains('on');
});

function renderAll() {
  if (!S.show) return;
  $('#showName').textContent = S.show.name || 'Sanctuary Lights';
  document.title = `${S.show.name || 'Sanctuary'} · Lights`;
  renderStages();
  for (const [fn, sels] of PARTS) {
    if (shown(sels)) {
      fn();
      stale.delete(fn);
    } else stale.add(fn);
  }
  renderRuntime();
  renderLive();
}

// After switching tabs: bring that tab's parts up to date
function renderTab() {
  if (!S.show) return;
  for (const [fn, sels] of PARTS) {
    if (stale.has(fn) && shown(sels)) {
      fn();
      stale.delete(fn);
    }
  }
  renderLive();
}

export { renderAll, renderTab };
