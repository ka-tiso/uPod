// src/components/MetadataEditModal.jsx
// Hand-editing a track's info. Never writes back to the original file on
// disk, same platform constraint every other in-app change (Studio
// render, track-order fix) already operates under — but it is persisted
// now, in the same store the cleaner writes to. It used to change
// state.library only, so an edit quietly evaporated on the next rescan or
// relaunch because the values lived nowhere.
import React, { useRef, useState } from "react";
import { X, ImagePlus, RotateCcw } from "lucide-react";
import { usePlayerActions, usePlayerState, trackCoverKey } from "../store/PlayerContext";
import NoteMark from "./NoteMark";
import useBackButtonClose from "../utils/useBackButtonClose";

export default function MetadataEditModal({ track, onClose }) {
  useBackButtonClose(onClose);
  const { declareTrackMetadata, setTrackCoverOverride, clearTrackCoverOverride } = usePlayerActions();
  const { library, coverOverrides } = usePlayerState();
  const coverInputRef = useRef(null);
  const [title, setTitle] = useState(track.title);
  const [artist, setArtist] = useState(track.artist);
  const [album, setAlbum] = useState(track.album);
  const [trackNum, setTrackNum] = useState(track.track ? String(track.track) : "");

  // Read live out of the library rather than off the prop: picking a
  // cover has to show up in this modal straight away, and the prop is the
  // row's snapshot from when it was tapped.
  const liveTrack = library.find((t) => t.id === track.id) || track;
  const hasOwnCover = Boolean(coverOverrides[trackCoverKey(track.id)]);

  // In-app only — like every other edit here, this never rewrites the
  // file's embedded ID3 picture. Setting one opts this single song out of
  // its album's shared cover; see resolveTrackCovers in PlayerContext.
  async function handleCoverFile(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!file) return;
    const buf = await file.arrayBuffer();
    setTrackCoverOverride(track.id, new Uint8Array(buf), file.type || "image/jpeg");
  }

  function handleSave() {
    declareTrackMetadata(track.id, {
      title: title.trim() || track.title,
      artist: artist.trim() || track.artist,
      album: album.trim() || track.album,
      track: trackNum === "" ? 0 : parseInt(trackNum, 10) || 0,
    });
    onClose();
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-sheet modal-sheet-solid" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3 className="modal-title">Edit track info</h3>
          <button className="modal-close-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="edit-form">
          <div className="edit-cover-row">
            <div
              className={`edit-cover ${liveTrack.cover ? "" : "cover-glass"}`}
              style={liveTrack.cover ? { background: `url(${liveTrack.cover}) center/cover` } : undefined}
            >
              {!liveTrack.cover && <NoteMark size={26} style={{ color: "var(--accent-text)" }} />}
            </div>
            <div className="edit-cover-actions">
              <input
                ref={coverInputRef}
                type="file"
                accept="image/*"
                style={{ display: "none" }}
                onChange={handleCoverFile}
              />
              <button className="pill-btn" onClick={() => coverInputRef.current.click()}>
                <ImagePlus size={13} /> {hasOwnCover ? "Change cover" : "Cover for this song"}
              </button>
              {hasOwnCover && (
                <button className="pill-btn" onClick={() => clearTrackCoverOverride(track.id)}>
                  <RotateCcw size={13} /> Use album cover
                </button>
              )}
              <span className="settings-row-sub">
                {hasOwnCover
                  ? "This song has its own cover."
                  : "Showing this album's cover art."}
              </span>
            </div>
          </div>

          <label className="edit-field">
            <span>Title</span>
            <input value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label className="edit-field">
            <span>Artist</span>
            <input value={artist} onChange={(e) => setArtist(e.target.value)} />
          </label>
          <label className="edit-field">
            <span>Album</span>
            <input value={album} onChange={(e) => setAlbum(e.target.value)} />
          </label>
          <label className="edit-field">
            <span>Track #</span>
            <input
              type="number"
              min="0"
              value={trackNum}
              onChange={(e) => setTrackNum(e.target.value)}
            />
          </label>

          <div className="edit-form-note">
            These edits apply in the app only — your original file on disk
            isn't touched. Changing the album name may move this track into
            a different album.
          </div>

          <button className="primary-btn" style={{ width: "100%" }} onClick={handleSave}>
            Save changes
          </button>
        </div>
      </div>
    </div>
  );
}
