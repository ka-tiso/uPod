// src/shims/network.js
// Stands in for @capacitor/network.
//
// Sync only runs on an unmetered connection (UNMETERED in
// src/sync/useAutoSync.js), because on the phone a 2 GB restore over
// mobile data would be somebody's month. A desktop has no metered
// connection to speak of, so it reports wifi whenever the machine is
// online — which is what makes auto-sync actually run here.
//
// navigator.onLine is the honest source for "online": Electron keeps it
// in step with the OS, and the online/offline events fire with it.
import { createEmitter } from "./emitter";

const status = () => ({
  connected: typeof navigator === "undefined" ? true : navigator.onLine !== false,
  // "wifi" rather than "ethernet" deliberately: both are unmetered, but
  // the app only tests membership of UNMETERED, and wifi is the value
  // its phone-side logic and its copy are written around.
  connectionType: typeof navigator === "undefined" || navigator.onLine !== false ? "wifi" : "none",
});

const bus = createEmitter();

if (typeof window !== "undefined") {
  const announce = () => bus.emit("networkStatusChange", status());
  window.addEventListener("online", announce);
  window.addEventListener("offline", announce);
}

export const Network = {
  getStatus: async () => status(),
  addListener: (event, handler) => bus.addListener(event, handler),
  removeAllListeners: bus.removeAllListeners,
};

export default Network;
