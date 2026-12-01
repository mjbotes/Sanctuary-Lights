'use strict';
// The USB-DMX interfaces in the show's settings: settings.usb = [{ port, universe }], one universe per
// interface ('' port = found automatically). Older show files had one interface (enttecPort /
// enttecUniverse); they become the first in the list. Those two fields stay in step with it.

const MAX = 8;

function cleanUsb(settings) {
  let list = Array.isArray(settings.usb) ? settings.usb : [{ port: settings.enttecPort || '', universe: settings.enttecUniverse || 1 }];
  list = list.slice(0, MAX).map((u) => ({
    port: String((u && u.port) || '').trim().slice(0, 200),
    universe: Math.max(1, Math.min(63999, Math.floor(Number(u && u.universe) || 1))),
  }));
  if (!list.length) list = [{ port: '', universe: 1 }];
  settings.usb = list;
  settings.enttecPort = list[0].port;
  settings.enttecUniverse = list[0].universe;
  return list;
}

module.exports = { cleanUsb, MAX_USB: MAX };
