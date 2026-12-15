// src/components/Sidebar.jsx
import React, { useMemo, useState } from "react";
import { Disc3, Library, X, SlidersHorizontal, Wand2, Mic2, Settings as SettingsIcon, Sun, Moon, CircleDot, Bot } from "lucide-react";
import { usePlayerState, usePlayerActions, playlistCoverKey } from "../store/PlayerContext";
import NoteMark from "./NoteMark";
import { openWebApp, makeDoubleTap } from "../utils/openWebApp";

export default function Sidebar({ screen, setScreen, open, setOpen, onOpenPlaylist }) {
  const { theme, playlists, coverOverrides } = usePlayerState();
  const { setTheme, setClassicMode } = usePlayerActions();
  // Said under the brand after a double-tap that couldn't go anywhere.
  // A hidden gesture that silently does nothing is indistinguishable
  // from a hidden gesture that doesn't exist, so the one failure worth
  // having is the one that explains itself.
  const [webAppNote, setWebAppNote] = useState(null);

  // useMemo so the recogniser keeps its tap timestamp across renders —
  // rebuilt every render it would never see two taps in a row.
  const onBrandTap = useMemo(
    () =>
      makeDoubleTap(async () => {
        setWebAppNote(null);
        const { opened, reason } = await openWebApp();
        if (opened) {
          setOpen(false);
          return;
        }
        if (reason === "unconfigured") {
          // Nowhere to go yet. Sending them to the field that fixes it
          // is more use than telling them it isn't set.
          setWebAppNote("No web server set — opening Settings.");
          setTimeout(() => {
            setScreen("settings");
            setOpen(false);
            setWebAppNote(null);
          }, 900);
        } else {
          setWebAppNote("Couldn't open a browser from here.");
          setTimeout(() => setWebAppNote(null), 2600);
        }
      }),
    // setScreen and setOpen are stable state setters from the shell.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const nav = [
    { id: "nowplaying", label: "Now Playing", icon: Disc3 },
    { id: "library", label: "Library", icon: Library },
    // Sits directly under Library because that is what it feeds: the
    // whole screen exists to put something new in there.
    { id: "agent", label: "Agent", icon: Bot },
    { id: "studio", label: "Studio", icon: Wand2 },
    { id: "karaoke", label: "Karaoke", icon: Mic2 },
    { id: "eq", label: "Equalizer", icon: SlidersHorizontal },
    { id: "settings", label: "Settings", icon: SettingsIcon },
  ];

  function toggleTheme() {
    setTheme(theme === "obsidian" ? "glass" : "obsidian");
  }

  return (
    <>
      <div className={`scrim ${open ? "show" : ""}`} onClick={() => setOpen(false)} />
      <aside className={`sidebar ${open ? "open" : ""}`}>
        {/* Double-tap anywhere on the brand opens the uPod Web site —
            see utils/openWebApp.js for why it's a gesture and not a row.
            onPointerUp rather than onClick: it fires for both a mouse
            and a thumb, and doesn't wait on the WebView's own
            double-click synthesis, which drops often enough on touch to
            make the gesture feel broken. */}
        <div
          className="brand-row brand-row-tappable"
          onPointerUp={onBrandTap}
          title="Double-tap to open the uPod website"
        >
          <div className="brand-mark">
            <NoteMark size={18} style={{ color: "#fff" }} />
          </div>
          <div className="brand-text">
            <div className="brand-name">uPod</div>
            <div className="brand-tag">{webAppNote || "it's all about you!"}</div>
          </div>
          {/* Prominent close button, per design notes — not just tap-outside.
              Bare icon (no box) — styled in .sidebar-close. */}
          <button
            className="sidebar-close only-mobile"
            onPointerUp={(e) => e.stopPropagation()}
            onClick={() => setOpen(false)}
            aria-label="Close menu"
          >
            <X size={22} />
          </button>
        </div>

        <nav className="nav-list">
          {nav.map((n) => (
            <button
              key={n.id}
              className={`nav-item ${screen === n.id ? "active" : ""}`}
              onClick={() => { setScreen(n.id); setOpen(false); }}
            >
              <n.icon size={18} />
              <span>{n.label}</span>
            </button>
          ))}
        </nav>

        {playlists.length > 0 && (
          <>
            <div className="sidebar-section-label">Playlists</div>
            <nav className="nav-list nav-list-scroll">
              {playlists.map((p) => {
                const cover = coverOverrides[playlistCoverKey(p.id)];
                return (
                  <button
                    key={p.id}
                    className="nav-item nav-item-playlist"
                    onClick={() => { onOpenPlaylist(p); setOpen(false); }}
                  >
                    {cover ? (
                      <span className="nav-item-playlist-cover" style={{ background: `url(${cover}) center/cover` }} />
                    ) : (
                      <span className="nav-item-playlist-dot" />
                    )}
                    <span>{p.name}</span>
                  </button>
                );
              })}
            </nav>
          </>
        )}

        <div className="sidebar-footer">
          {/* The way into the Classic skin. It replaces the whole shell
              (sidebar included), so the way back out lives inside it —
              Settings > Leave Classic mode, or the chip top-right. */}
          <button
            className="theme-toggle"
            onClick={() => { setClassicMode(true); setOpen(false); }}
          >
            <CircleDot size={15} />
            <span>Classic (iPod) mode</span>
          </button>
          <button className="theme-toggle" onClick={toggleTheme}>
            {theme === "obsidian" ? <Sun size={15} /> : <Moon size={15} />}
            <span>{theme === "obsidian" ? "Switch to Liquid Glass" : "Switch to Matte Obsidian"}</span>
          </button>
        </div>
      </aside>
    </>
  );
}
