// src/sync/useAutoSync.js
// Keeps the account in step with this device without anyone pressing a
// button: a pass runs when the app opens, when it comes back to the
// front, when Wi-Fi connects, a little while after the library or the
// playlists change, and every half hour while the app is open. Only ever
// on Wi-Fi (or Ethernet) — never on mobile data.
//
// Mounted once, inside PlayerProvider (see App.jsx).

import { useEffect, useRef } from "react";
import { Capacitor } from "@capacitor/core";
import { App as CapacitorApp } from "@capacitor/app";
import { Network } from "@capacitor/network";
import { usePlayerState, usePlayerActions } from "../store/PlayerContext";
import { createDevice } from "./device.js";
import { syncStore, syncNow, setNetwork, ledgerKey } from "./syncStore.js";

const AFTER_CHANGE_MS = 2 * 60 * 1000;
const EVERY_MS = 30 * 60 * 1000;
const UNMETERED = new Set(["wifi", "ethernet"]);

export function useAutoSync() {
  const { library, playlists, libraryHydrating } = usePlayerState();
  const { ingestDownloadedFiles, replacePlaylists } = usePlayerActions();
  const ref = useRef({});
  ref.current = { library, playlists, ingestDownloadedFiles, replacePlaylists };

  const deviceRef = useRef(null);
  if (!deviceRef.current) {
    deviceRef.current = createDevice({
      getLibrary: () => ref.current.library || [],
      getPlaylists: () => ref.current.playlists || [],
      setPlaylists: (p) => ref.current.replacePlaylists(p),
      ingestDownloadedFiles: (paths) => ref.current.ingestDownloadedFiles(paths),
      ledgerKey,
    });
  }

  // Runs a pass if signed in and on Wi-Fi. `why` is only for the log.
  const kick = useRef(async () => {});
  kick.current = async (why) => {
    if (!Capacitor.isNativePlatform()) return;
    const { config } = syncStore.getSnapshot();
    if (!config.token || !config.server) return;
    const net = await Network.getStatus().catch(() => null);
    const type = net?.connected ? net.connectionType : "none";
    setNetwork(type);
    if (!UNMETERED.has(type)) return;
    console.info(`[sync] ${why}`);
    await syncNow(deviceRef.current);
  };

  // Not until the saved library has loaded: before that the device looks
  // empty, and an empty device has nothing useful to say to the server.
  const ready = libraryHydrating === false;

  // Launch, resume, Wi-Fi, and the half-hourly heartbeat.
  useEffect(() => {
    if (!ready) return undefined;
    kick.current("app opened");
    const subs = [];
    CapacitorApp.addListener("resume", () => kick.current("app resumed")).then((s) => subs.push(s)).catch(() => {});
    Network.addListener("networkStatusChange", (s) => {
      setNetwork(s.connected ? s.connectionType : "none");
      if (s.connected && UNMETERED.has(s.connectionType)) kick.current("Wi-Fi connected");
    }).then((s) => subs.push(s)).catch(() => {});
    const timer = setInterval(() => kick.current("half-hourly"), EVERY_MS);
    // Signing in should start the first pass straight away, not at the
    // next trigger.
    let wasSignedIn = Boolean(syncStore.getSnapshot().config.token);
    const unsub = syncStore.subscribe(() => {
      const now = Boolean(syncStore.getSnapshot().config.token);
      if (now && !wasSignedIn) kick.current("signed in");
      wasSignedIn = now;
    });
    return () => {
      clearInterval(timer);
      unsub();
      subs.forEach((s) => s.remove?.());
    };
  }, [ready]);

  // A while after the library or the playlists change. Debounced, so
  // building a playlist one song at a time is one pass, not twenty.
  const firstChange = useRef(true);
  useEffect(() => {
    if (!ready) return undefined;
    if (firstChange.current) { firstChange.current = false; return undefined; }
    const t = setTimeout(() => kick.current("library or playlists changed"), AFTER_CHANGE_MS);
    return () => clearTimeout(t);
  }, [ready, library, playlists]);

  return deviceRef.current;
}
