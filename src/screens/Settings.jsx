// src/screens/Settings.jsx
import React, { useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { FolderOpen, Check, Type } from "lucide-react";
import { usePlayerState, usePlayerActions } from "../store/PlayerContext";
import { FONT_OPTIONS } from "../utils/fonts";
import FontPickerModal from "../components/FontPickerModal";
import NoteMark from "../components/NoteMark";
import { BUTTON_PACKS } from "../components/TransportButtons";
import { PlayGlyph } from "../components/TransportGlyphs";
import { getMusicFolderPath, setMusicFolderPath, MUSIC_FOLDER_ROOT } from "../audio/nativeFolder";
import { BACKGROUND_PLAYBACK_GUIDANCE } from "../utils/backgroundPlaybackWatchdog";
import { WHEEL_SENSITIVITIES } from "../classic/ClickWheel";
import { testWebBase } from "../agent/suggestions";
import { webUrl, webOverride, setWebOverride, WEB_URL_DEFAULT } from "../config/servers";
import { HAPTIC_STRENGTHS } from "../classic/haptics";

// Deliberately <span>s wearing the transport classes rather than real
// buttons: this preview lives *inside* the <button class="pack-row"> that
// selects the pack, and a button inside a button is invalid HTML. React
// said so in the console ("<button> cannot contain a nested <button>"),
// and the practical cost is a nested control that swallows its own taps
// instead of selecting the pack. They were already tabIndex={-1}, so
// nothing is lost by them not being buttons — they were never meant to be
// pressed.
function PackPreview({ pack }) {
  const { shuffle: ShuffleIcon, back: BackIcon, forward: ForwardIcon, repeat: RepeatIcon } = pack.icons;
  return (
    <div className={pack.cls} style={{ marginTop: 0 }} aria-hidden="true">
      <span className="tp-btn tp-side tp-outer"><RepeatIcon size={14} /></span>
      <span className="tp-btn tp-side"><BackIcon size={16} /></span>
      <span className="tp-btn tp-main"><PlayGlyph size={18} /></span>
      <span className="tp-btn tp-side"><ForwardIcon size={16} /></span>
      <span className="tp-btn tp-side tp-outer"><ShuffleIcon size={14} /></span>
    </div>
  );
}

const SERVER_INPUT_STYLE = {
  padding: "8px 10px",
  borderRadius: 8,
  border: "1px solid var(--border)",
  background: "var(--panel)",
  color: "var(--text)",
};

export default function Settings({ onOpenReviewTracks }) {
  const { theme, buttonPack, fontFamily, selectedFolderName, albums, library, libraryError, loadingLibrary, libraryProgress, checkingForNewMusic, newMusicFound, lyricsSweep, classicMode, classicWheelSensitivity, classicHapticStrength } =
    usePlayerState();
  const pendingReviewCount = library.filter((t) => t.possiblyNotMusic && !t.reviewStatus).length;
  const { setTheme, setButtonPack, pickFolder, pickNativeFolder, checkForNewMusic, runLyricsSweep, setClassicMode, setClassicWheelSensitivity, setClassicHapticStrength } = usePlayerActions();
  const inputRef = useRef(null);
  const [fontPickerOpen, setFontPickerOpen] = useState(false);
  const isNative = Capacitor.isNativePlatform();
  // The Server section. The address ships with the build (see
  // src/config/servers.js); this is the override, behind Advanced, for
  // serving the site from a laptop while working on it.
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [webBaseInput, setWebBaseInput] = useState(() => webOverride());
  const [webBaseResult, setWebBaseResult] = useState(null);
  const [webBaseBusy, setWebBaseBusy] = useState(false);
  const [webBaseSaved, setWebBaseSaved] = useState(false);

  const [folderPathInput, setFolderPathInput] = useState("");
  const [folderPathSaved, setFolderPathSaved] = useState(false);

  const currentFontLabel = FONT_OPTIONS.find((f) => f.id === fontFamily)?.label || "System Font";

  useEffect(() => {
    if (!isNative) return;
    getMusicFolderPath().then(setFolderPathInput);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Saves and immediately says whether the address actually answers.
  // Testing on save rather than offering a separate "test" button is
  // the difference between finding out now and finding out next time
  // the Agent quietly shows its built-in chips instead.
  async function saveServers() {
    setWebBaseBusy(true);
    setWebBaseResult(null);
    try {
      const saved = setWebOverride(webBaseInput) || WEB_URL_DEFAULT;
      setWebBaseInput(webOverride());
      // Fetches the site's suggestions file, so a wrong address says so
      // here rather than being discovered later as an Agent quietly
      // showing its built-in chips.
      setWebBaseResult(saved ? await testWebBase(saved) : { ok: false, message: "No address to test." });
      setWebBaseSaved(true);
      setTimeout(() => setWebBaseSaved(false), 2500);
    } finally {
      setWebBaseBusy(false);
    }
  }

  function handleFiles(e) {
    if (e.target.files && e.target.files.length > 0) {
      pickFolder(e.target.files);
    }
  }

  function chooseFolder() {
    if (isNative) {
      pickNativeFolder();
    } else {
      inputRef.current.click();
    }
  }

  async function saveFolderPathAndRescan() {
    const normalized = await setMusicFolderPath(folderPathInput);
    setFolderPathInput(normalized);
    setFolderPathSaved(true);
    setTimeout(() => setFolderPathSaved(false), 2000);
    pickNativeFolder();
  }

  return (
    <div className="settings-screen">
      <input
        ref={inputRef}
        type="file"
        webkitdirectory=""
        directory=""
        multiple
        style={{ display: "none" }}
        onChange={handleFiles}
      />

      <div>
        <div className="settings-group-title">Library</div>

        <div className="settings-row settings-row-tappable" onClick={chooseFolder}>
          <div>
            <div className="settings-row-label">Music folder</div>
            <div className="settings-row-sub">
              {selectedFolderName || "No folder selected yet"}
            </div>
            {libraryError && (
              <div className="settings-row-sub" style={{ color: "var(--accent, #e55)" }}>{libraryError}</div>
            )}
          </div>
          <button className="ghost-btn" onClick={(e) => { e.stopPropagation(); chooseFolder(); }}>
            <FolderOpen size={14} style={{ marginRight: 6 }} />
            Change
          </button>
        </div>

        {isNative && (
          <div className="settings-row" style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}>
            <div>
              <div className="settings-row-label">Folder path</div>
              <div className="settings-row-sub">
                Relative to your phone's shared storage — always kept under "{MUSIC_FOLDER_ROOT}".
              </div>
            </div>
            <input
              value={folderPathInput}
              onChange={(e) => setFolderPathInput(e.target.value)}
              placeholder={MUSIC_FOLDER_ROOT}
              style={{
                padding: "8px 10px",
                borderRadius: 8,
                border: "1px solid var(--border)",
                background: "var(--panel)",
                color: "var(--text)",
              }}
            />
            <button className="ghost-btn" onClick={saveFolderPathAndRescan}>
              {folderPathSaved ? "Saved — rescanning…" : "Save & rescan"}
            </button>
          </div>
        )}

        {isNative && (
          <div className="settings-row">
            <div>
              <div className="settings-row-label">Check for new music</div>
              <div className="settings-row-sub">
                {checkingForNewMusic
                  ? "Checking…"
                  : newMusicFound
                    ? "Changes found — see the prompt at the top of the screen."
                    : "Compares your folder against the saved library without re-reading tags, so it only takes a moment."}
              </div>
            </div>
            <button
              className="ghost-btn"
              onClick={() => checkForNewMusic({ silent: false })}
              disabled={checkingForNewMusic || loadingLibrary}
            >
              {checkingForNewMusic ? "Checking…" : "Check"}
            </button>
          </div>
        )}

        {isNative && (
          <div className="settings-row">
            <div>
              <div className="settings-row-label">Rescan library</div>
              <div className="settings-row-sub">
                {loadingLibrary
                  ? libraryProgress
                    ? `Scanning… ${libraryProgress.done}/${libraryProgress.total}`
                    : "Scanning…"
                  : "The library loads from a saved cache on launch — rescan after adding or removing tracks."}
              </div>
            </div>
            <button className="ghost-btn" onClick={pickNativeFolder} disabled={loadingLibrary}>
              {loadingLibrary ? "Scanning…" : "Rescan"}
            </button>
          </div>
        )}

        {isNative && (
          <div className="settings-row">
            <div>
              <div className="settings-row-label">Offline lyrics</div>
              <div className="settings-row-sub">
                {lyricsSweep?.running
                  ? lyricsSweep.throttled
                    ? `Paused — the lyrics service is rate-limiting us. ${lyricsSweep.done}/${lyricsSweep.pending} looked up so far.`
                    : `Looking up lyrics… ${lyricsSweep.done}/${lyricsSweep.pending}`
                  : lyricsSweep
                    ? `${lyricsSweep.found} of ${lyricsSweep.total} tracks have lyrics saved for offline karaoke.`
                    : "uPod looks lyrics up in the background and saves them, so Karaoke works with no connection."}
              </div>
            </div>
            <button className="ghost-btn" onClick={runLyricsSweep} disabled={lyricsSweep?.running}>
              {lyricsSweep?.running ? "Working…" : "Fetch now"}
            </button>
          </div>
        )}

        <div className="settings-row">
          <div>
            <div className="settings-row-label">Albums loaded</div>
            <div className="settings-row-sub">{library?.length || 0} tracks total</div>
          </div>
          <div className="settings-row-value">{albums?.length || 0}</div>
        </div>

        {isNative && (
          <div className="settings-row settings-row-tappable" onClick={onOpenReviewTracks}>
            <div>
              <div className="settings-row-label">Possibly not music</div>
              <div className="settings-row-sub">
                {pendingReviewCount > 0
                  ? `${pendingReviewCount} short, untagged file${pendingReviewCount === 1 ? "" : "s"} awaiting review`
                  : "Nothing awaiting review"}
              </div>
            </div>
            {pendingReviewCount > 0 && <div className="settings-row-value">{pendingReviewCount}</div>}
          </div>
        )}
      </div>

      {isNative && (
        <div>
          <div className="settings-group-title">Background Playback</div>
          <div className="settings-row" style={{ flexDirection: "column", alignItems: "stretch", gap: 6 }}>
            <div className="settings-row-label">If playback keeps stopping when the screen turns off</div>
            <div className="settings-row-sub">{BACKGROUND_PLAYBACK_GUIDANCE.primary}</div>
            <div className="settings-row-sub">{BACKGROUND_PLAYBACK_GUIDANCE.secondary}</div>
          </div>
        </div>
      )}

      {/* One Server section, because there is one pair of addresses and
          two boxes for them is how they end up disagreeing. Both ship
          with the build (src/config/servers.js), so nothing here needs
          filling in — what's left is an override for a self-hosted
          server or a laptop on the LAN, which is why it's behind
          Advanced rather than in anyone's way. */}
      <div>
        <div className="settings-group-title">Server</div>
        <div className="settings-row" style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}>
          <div>
            <div className="settings-row-label">Where uPod connects</div>
            <div className="settings-row-sub">
              The uPod website, {webUrl() || "— not set"} — opened by double-tapping the logo, and where the
              Agent reads this week's trending artists.
              {webOverride() ? " Overridden on this device." : ""}
            </div>
          </div>
          <button
            className="ghost-btn"
            style={{ alignSelf: "flex-start" }}
            onClick={() => setAdvancedOpen((open) => !open)}
            aria-expanded={advancedOpen}
          >
            {advancedOpen ? "Hide advanced" : "Advanced"}
          </button>

          {advancedOpen && (
            <>
              <div className="settings-row-sub">
                Leave it empty to use the address this build shipped with. Worth changing only to point at
                your own copy of the site.
              </div>
              <label className="settings-row-label" htmlFor="srv-web">Website</label>
              <input
                id="srv-web"
                value={webBaseInput}
                onChange={(e) => setWebBaseInput(e.target.value)}
                placeholder={WEB_URL_DEFAULT || "upod.example.com"}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                inputMode="url"
                style={SERVER_INPUT_STYLE}
              />
              {webBaseResult && (
                <div
                  className="settings-row-sub"
                  style={{ color: webBaseResult.ok ? "var(--accent-text, inherit)" : "#e5484d" }}
                >
                  {webBaseResult.message}
                </div>
              )}
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button className="ghost-btn" onClick={saveServers} disabled={webBaseBusy}>
                  {webBaseBusy ? "Checking…" : webBaseSaved ? "Saved" : "Save & test"}
                </button>
                {webBaseInput && (
                  <button
                    className="ghost-btn"
                    onClick={() => {
                      setWebBaseInput(setWebOverride(""));
                      setWebBaseResult({ ok: true, message: "Back to the address this build shipped with." });
                      setWebBaseSaved(false);
                    }}
                    disabled={webBaseBusy}
                  >
                    Reset
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      <div>
        <div className="settings-group-title">Appearance</div>

        <div className="settings-row">
          <div>
            <div className="settings-row-label">Theme</div>
            <div className="settings-row-sub">Liquid Glass or Matte Obsidian</div>
          </div>
          <div className="theme-switch">
            <button
              className={theme !== "obsidian" ? "active" : ""}
              onClick={() => setTheme("glass")}
            >
              Glass
            </button>
            <button
              className={theme === "obsidian" ? "active" : ""}
              onClick={() => setTheme("obsidian")}
            >
              Obsidian
            </button>
          </div>
        </div>

        <div className="settings-row settings-row-tappable" onClick={() => setFontPickerOpen(true)}>
          <div>
            <div className="settings-row-label">Typeface</div>
            <div className="settings-row-sub">{currentFontLabel}</div>
          </div>
          <button className="ghost-btn" onClick={(e) => { e.stopPropagation(); setFontPickerOpen(true); }}>
            <Type size={14} style={{ marginRight: 6 }} />
            Change
          </button>
        </div>
      </div>

      {/* The same two controls live in Classic mode's own Settings menu,
          where you can feel the wheel change under your thumb as you pick.
          They're here as well because that's where settings are looked
          for, and because the mode switch itself belongs next to them. */}
      <div>
        <div className="settings-group-title">Classic (iPod) mode</div>

        <div className="settings-row settings-row-tappable" onClick={() => setClassicMode(!classicMode)}>
          <div>
            <div className="settings-row-label">Classic skin</div>
            <div className="settings-row-sub">
              A click wheel over the same library, queue and playback.
            </div>
          </div>
          <button className="ghost-btn" onClick={(e) => { e.stopPropagation(); setClassicMode(!classicMode); }}>
            {classicMode ? "Turn off" : "Turn on"}
          </button>
        </div>

        <div className="settings-row">
          <div>
            <div className="settings-row-label">Wheel speed</div>
            <div className="settings-row-sub">How far a thumb travels for one row</div>
          </div>
          <div className="theme-switch">
            {WHEEL_SENSITIVITIES.map((w) => (
              <button
                key={w.id}
                className={classicWheelSensitivity === w.id ? "active" : ""}
                onClick={() => setClassicWheelSensitivity(w.id)}
              >
                {w.label}
              </button>
            ))}
          </div>
        </div>

        <div className="settings-row">
          <div>
            <div className="settings-row-label">Wheel haptics</div>
            <div className="settings-row-sub">The tick under each step</div>
          </div>
          <div className="theme-switch">
            {HAPTIC_STRENGTHS.map((h) => (
              <button
                key={h.id}
                className={classicHapticStrength === h.id ? "active" : ""}
                onClick={() => setClassicHapticStrength(h.id)}
              >
                {h.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div>
        <div className="settings-group-title">Transport Buttons</div>
        <div className="settings-row-sub" style={{ marginBottom: 12 }}>
          Shape and size change per pack. Color always follows your theme and
          the current album's accent — no pack has its own colors.
        </div>

        <div className="pack-list">
          {Object.entries(BUTTON_PACKS).map(([id, pack]) => (
            <button
              key={id}
              className={`pack-row ${buttonPack === id ? "pack-active" : ""}`}
              onClick={() => setButtonPack(id)}
            >
              <div className="pack-preview">
                <PackPreview pack={pack} />
              </div>
              <div className="pack-meta">
                <div className="pack-name">{pack.name}</div>
                <div className="pack-desc">{pack.desc}</div>
              </div>
              {buttonPack === id && <Check size={16} className="pack-check" />}
            </button>
          ))}
        </div>
      </div>

      <div>
        <div className="settings-group-title">About</div>
        <div className="settings-row">
          {/* Same mark and treatment as the sidebar's brand row and the
              launcher icon — About was the one place naming the app
              without showing it. Wrapped so .settings-row's
              space-between doesn't push the mark away from the text. */}
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <div className="brand-mark">
              <NoteMark size={18} style={{ color: "#fff" }} />
            </div>
            <div>
              <div className="settings-row-label">uPod</div>
              <div className="settings-row-sub">it's all about you!</div>
            </div>
          </div>
        </div>
      </div>

      {fontPickerOpen && <FontPickerModal onClose={() => setFontPickerOpen(false)} />}
    </div>
  );
}

