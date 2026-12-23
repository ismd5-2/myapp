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
    if (audio && !audio.paused) {
      interrupted = true;
      audio.pause();
    }
  }
  if (music) {
    const tracks = [...music.querySelectorAll("[data-track]")];
    const start = music.querySelector("[data-start-music]");
    const error = music.querySelector("[data-track-error]");
    let index = 0;
    async function play(next = index) {
      error.hidden = true;
      if (next !== index) {
        tracks[index].setAttribute("aria-pressed", "false");
        index = next;
        const track = tracks[index];
        track.setAttribute("aria-pressed", "true");
        audio.setAttribute("aria-label", track.textContent);
        audio.src = track.dataset.track;
      }
      try {
        await audio.play();
      } catch (reason) {
        if (reason.name === "AbortError") return;
        start.hidden = false;
        error.hidden = reason.name === "NotAllowedError";
      }
    }
    start.addEventListener("click", () => play());
    tracks.forEach((track, i) => track.addEventListener("click", () => play(i)));
    audio.addEventListener("playing", () => {
      interrupted = false;
      start.hidden = true;
      error.hidden = true;
      preference("music", audio.muted || audio.volume === 0 ? "off" : "on");
      if (active && !active.player.isMuted()) silenceOthers(null);
    });
    audio.addEventListener("pause", () => {
      if (!interrupted && !audio.ended && audio.paused) preference("music", "off");
      interrupted = false;
    });
    audio.addEventListener("volumechange", () => preference("music", audio.muted || audio.volume === 0 ? "off" : "on"));
    audio.addEventListener("error", () => {
      error.hidden = false;
    });
    audio.addEventListener("ended", () => {
      if (index + 1 < tracks.length || music.dataset.loop === "true") play((index + 1) % tracks.length);
    });
    if (music.dataset.autoplay === "true" && preference("music") !== "off") play();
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
    item.sound = item.mode === "sound" && preference("sound") !== "off" && (!audio || audio.paused || audio.muted);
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
