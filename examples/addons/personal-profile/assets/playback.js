"use strict";
(() => {
  const page = document.querySelector(".profile-public[data-profile-slug]");
  if (!page) return;
  const prefix = "personal-profile:" + page.dataset.profileSlug + ":";
  function preference(key, value) {
    try {
      if (value === undefined) return localStorage.getItem(prefix + key);
      localStorage.setItem(prefix + key, value);
    } catch {
      // Playback also works with site storage disabled.
    }
  }
  const players = [];
  const music = page.querySelector("[data-music]");
  const audio = music?.querySelector("audio");
  let active;
  let musicPending = music?.dataset.autoplay === "true" && preference("music") !== "off";
  function silenceOthers(current) {
    for (const item of players) {
      if (item !== current && item.playing) {
        item.player.pauseVideo();
        item.playing = false;
      }
    }
    active = current;
  }
  let interrupted = false;
  function pauseMusic() {
    musicPending = false;
    if (audio && !audio.paused) {
      interrupted = true;
      audio.pause();
    }
  }
  /* From Uiverse.io by Vosoone - https://uiverse.io/Vosoone/orange-dog-20
     MIT License, Copyright (c) Vosoone (Vosoone) */
  if (music) {
    const tracks = [...music.querySelectorAll("[data-track]")];
    const trackCount = tracks.length || 1;
    const playlist = music.querySelector("#profile-playlist");
    const playlistToggle = music.querySelector("[data-toggle-playlist]");
    const error = music.querySelector("[data-track-error]");
    const card = music.querySelector(".profile-player");
    const title = card.querySelector("[data-song-title]");
    const toggle = card.querySelector("[data-toggle-music]");
    const elapsed = card.querySelector("[data-elapsed]");
    const remaining = card.querySelector("[data-remaining]");
    const seek = card.querySelector("[data-seek]");
    const sound = card.querySelector("[data-volume-toggle]");
    const panel = card.querySelector("#profile-volume");
    const volume = panel.querySelector("input");
    const mute = panel.querySelector("button");
    const resize = music.querySelector("[data-resize-player]");
    const hide = music.querySelector("[data-hide-player]");
    const shortcuts = page.querySelector(".profile-music-shortcuts");
    const background = shortcuts.querySelector("[data-background-toggle]");
    const show = shortcuts.querySelector("[data-show-player]");
    let index = 0;

    function layout(mode) {
      const mini = mode === "mini";
      music.dataset.player = mode;
      music.hidden = mode === "hidden";
      shortcuts.hidden = !music.hidden;
      music.classList.toggle("is-mini", mini);
      resize.setAttribute("aria-label", mini ? resize.dataset.expand : resize.dataset.minimize);
      resize.firstElementChild.className = mini ? "fas fa-expand" : "fas fa-compress";
      if (mini) {
        panel.hidden = true;
        sound.setAttribute("aria-expanded", "false");
        if (playlist) {
          playlist.hidden = true;
          playlistToggle.setAttribute("aria-expanded", "false");
        }
      }
    }
    resize.addEventListener("click", () => layout(music.classList.contains("is-mini") ? "full" : "mini"));
    hide.addEventListener("click", () => {
      layout("hidden");
      background.focus({ preventScroll: true });
    });
    show.addEventListener("click", () => {
      layout("mini");
      toggle.focus();
    });
    function clock(seconds) {
      return Math.floor(seconds / 60) + ":" + String(Math.floor(seconds % 60)).padStart(2, "0");
    }
    function updateTime() {
      const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
      const current = Math.min(audio.currentTime, duration);
      elapsed.textContent = clock(current);
      remaining.textContent = duration ? clock(Math.ceil(duration - current)) : "–:––";
      seek.disabled = !duration;
      seek.max = duration;
      seek.value = current;
      seek.setAttribute("aria-valuetext", elapsed.textContent);
      seek.parentElement.style.setProperty("--played", (duration ? current / duration : 0) * 100 + "%");
    }
    function updateVolume() {
      const silent = audio.muted || audio.volume === 0;
      volume.value = silent ? 0 : Math.round(audio.volume * 100);
      mute.setAttribute("aria-label", silent ? mute.dataset.unmute : mute.dataset.mute);
      mute.firstElementChild.className = silent ? "fas fa-volume-xmark" : "fas fa-volume-high";
    }
    function setPlaying(playing) {
      card.classList.toggle("is-playing", playing);
      const label = playing ? toggle.dataset.pause : toggle.dataset.play;
      toggle.setAttribute("aria-label", label);
      background.setAttribute("aria-label", label);
      background.firstElementChild.className = playing ? "fas fa-pause" : "fas fa-play";
    }
    async function play(next = index) {
      musicPending = false;
      error.hidden = true;
      if (next !== index) {
        tracks[index].setAttribute("aria-pressed", "false");
        index = next;
        const track = tracks[index];
        track.setAttribute("aria-pressed", "true");
        title.textContent = title.title = track.textContent;
        audio.setAttribute("aria-label", title.textContent);
        audio.src = track.dataset.track;
      } else if (audio.error) audio.load();
      try {
        await audio.play();
      } catch (reason) {
        if (reason.name === "AbortError") return;
        setPlaying(false);
        error.hidden = reason.name === "NotAllowedError";
      }
    }
    function skip(offset) {
      if (trackCount === 1) audio.currentTime = 0;
      play((index + offset + trackCount) % trackCount);
    }
    function togglePlayback() {
      if (audio.paused || audio.error) play();
      else audio.pause();
    }
    toggle.addEventListener("click", togglePlayback);
    background.addEventListener("click", togglePlayback);
    card.querySelector("[data-previous]").addEventListener("click", () => skip(-1));
    card.querySelector("[data-next]").addEventListener("click", () => skip(1));
    seek.addEventListener("input", () => {
      audio.currentTime = seek.valueAsNumber;
      updateTime();
    });
    sound.addEventListener("click", () => {
      panel.hidden = !panel.hidden;
      sound.setAttribute("aria-expanded", String(!panel.hidden));
    });
    volume.addEventListener("input", () => {
      audio.volume = volume.valueAsNumber / 100;
      audio.muted = volume.valueAsNumber === 0;
    });
    mute.addEventListener("click", () => {
      if (!audio.volume) {
        audio.volume = 1;
        audio.muted = false;
      } else audio.muted = !audio.muted;
    });
    if (playlist) {
      playlistToggle.hidden = false;
      playlistToggle.addEventListener("click", () => {
        playlist.hidden = !playlist.hidden;
        playlistToggle.setAttribute("aria-expanded", String(!playlist.hidden));
      });
      tracks.forEach((track, i) => track.addEventListener("click", () => play(i)));
    }
    for (const event of ["durationchange", "timeupdate", "emptied"]) audio.addEventListener(event, updateTime);
    audio.addEventListener("playing", () => {
      interrupted = false;
      setPlaying(true);
      error.hidden = true;
      preference("music", audio.muted || audio.volume === 0 ? "off" : "on");
      if (active && !active.player.isMuted()) silenceOthers(null);
    });
    audio.addEventListener("pause", () => {
      setPlaying(false);
      if (!interrupted && !audio.ended && audio.paused) preference("music", "off");
      interrupted = false;
    });
    audio.addEventListener("volumechange", () => {
      updateVolume();
      preference("music", audio.muted || audio.volume === 0 ? "off" : "on");
    });
    audio.addEventListener("error", () => {
      setPlaying(false);
      error.hidden = false;
    });
    audio.addEventListener("ended", () => {
      if (index + 1 < trackCount || music.dataset.loop === "true") play((index + 1) % trackCount);
    });
    error.hidden = !audio.error;
    updateTime();
    updateVolume();
    audio.hidden = true;
    card.hidden = false;
    resize.hidden = hide.hidden = false;
    layout(music.dataset.player);
    // Never restart a track or override a visitor's choice made while the page was loading.
    function startAfterLoad() {
      if (musicPending && audio.paused && preference("music") !== "off") play();
    }
    if (document.readyState === "complete") startAfterLoad();
    else window.addEventListener("load", startAfterLoad, { once: true });
  }

  const frames = [...page.querySelectorAll(".profile-video iframe[data-mode]")];
  if (!frames.length) return;
  function refresh(item) {
    const muted = item.player.isMuted() || item.player.getVolume() === 0;
    item.button.hidden = false;
    const label = muted ? item.button.dataset.on : item.button.dataset.off;
    if (item.button.textContent !== label) item.button.textContent = label;
    if (item.playing && !muted && item.muted !== false) pauseMusic();
    if (item.playing && item.muted !== undefined && item.muted !== muted) preference("sound", muted ? "off" : "on");
    item.muted = muted;
  }
  function autoplay() {
    if (document.hidden || active) return;
    const item = players.find(entry => entry.visible && entry.ready && !entry.started && entry.mode !== "manual");
    if (!item) return;
    active = item;
    item.started = true;
    item.automatic = true;
    item.sound =
      item.mode === "sound" &&
      preference("sound") !== "off" &&
      !musicPending &&
      (!audio || audio.paused || audio.muted);
    if (item.sound) item.player.unMute();
    else item.player.mute();
    item.player.playVideo();
  }
  function setup(frame) {
    const button = frame.closest(".card-body").querySelector("[data-video-sound]");
    const item = { mode: frame.dataset.mode, button };
    players.push(item);
    const events = {
      onReady({ target }) {
        item.player = target;
        item.ready = true;
        autoplay();
      },
      onAutoplayBlocked() {
        if (item.automatic && item.sound && active === item && item.visible && !document.hidden) {
          item.sound = false;
          item.player.mute();
          item.player.playVideo();
        } else {
          item.automatic = false;
          if (active === item) active = null;
        }
        button.hidden = false;
        button.textContent = button.dataset.on;
      },
      onStateChange({ data }) {
        const state = window.YT.PlayerState;
        if (data === state.PLAYING) {
          if (item.automatic && (!item.visible || active !== item || document.hidden)) {
            item.player.pauseVideo();
            return;
          }
          item.started = true;
          item.playing = true;
          silenceOthers(item);
          if (!item.player.isMuted() && item.player.getVolume()) pauseMusic();
          refresh(item);
        } else if (data === state.PAUSED || data === state.ENDED) {
          item.playing = false;
          button.textContent = button.dataset.on;
          item.automatic = false;
          if (active === item) active = null;
          if (data === state.ENDED) autoplay();
        }
      },
      onError() {
        item.started = true;
        item.playing = false;
        button.hidden = true;
        if (active === item) active = null;
        autoplay();
      }
    };
    button.addEventListener("click", () => {
      const enable = !item.playing || item.player.isMuted() || item.player.getVolume() === 0;
      item.automatic = false;
      preference("sound", enable ? "on" : "off");
      item.muted = !enable;
      button.textContent = enable ? button.dataset.off : button.dataset.on;
      if (enable) {
        pauseMusic();
        silenceOthers(item);
        if (item.player.getVolume() === 0) item.player.setVolume(50);
        item.player.unMute();
        if (!item.playing) item.player.playVideo();
      } else item.player.mute();
    });
    if (item.mode !== "manual" && "IntersectionObserver" in window) {
      const observer = new IntersectionObserver(
        ([entry]) => {
          item.visible = entry.isIntersecting && entry.intersectionRatio > 0.5;
          if (!item.visible && item.automatic && active === item) {
            active = null;
            item.player.pauseVideo();
          }
          autoplay();
        },
        { threshold: [0, 0.5, 0.501, 1] }
      );
      observer.observe(frame);
    }
    new window.YT.Player(frame, { host: "https://www.youtube-nocookie.com", events });
  }
  window.onYouTubeIframeAPIReady = () => {
    for (const frame of frames) setup(frame);
    document.addEventListener("visibilitychange", autoplay);
    // The IFrame API exposes mute state but no volume-change event.
    window.setInterval(() => {
      if (active?.playing && !document.hidden) refresh(active);
    }, 500);
  };
  if (window.YT?.Player) window.onYouTubeIframeAPIReady();
  else {
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    document.head.append(script);
  }
})();
