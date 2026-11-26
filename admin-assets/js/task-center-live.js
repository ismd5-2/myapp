"use strict";
(() => {
  const socket = window.App?.socket;
  const subscribers = new Map();
  let nextSubscriber = 0;
  let attached = false;
  let watchRequested = false;
  let watchActive = false;
  let watchGeneration = 0;
  let retryTimer = null;
  let retryDelay = 10000;

  const publish = (method, ...args) => {
    for (const subscriber of subscribers.values()) {
      try {
        subscriber[method]?.(...args);
      } catch (_) {}
    }
  };
  const clearRetry = () => {
    clearTimeout(retryTimer);
    retryTimer = null;
  };
  function scheduleRetry() {
    if (retryTimer || !subscribers.size || document.hidden) return;
    const delay = retryDelay;
    retryDelay = Math.min(60000, retryDelay * 2);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      ensureWatch();
    }, delay);
  }
  function releaseWatch(notify = true) {
    clearRetry();
    watchGeneration++;
    const shouldUnwatch = watchRequested;
    watchRequested = false;
    watchActive = false;
    if (shouldUnwatch && socket) {
      try {
        socket.emit("task-center:watch", false);
      } catch (_) {}
    }
    if (notify && subscribers.size) publish("onState", "offline");
  }
  function ensureWatch() {
    if (!subscribers.size || document.hidden) return;
    if (!socket?.connected) {
      publish("onState", "offline");
      return;
    }
    if (watchRequested) return;
    clearRetry();
    watchRequested = true;
    watchActive = false;
    const generation = ++watchGeneration;
    publish("onState", "connecting");
    try {
      socket.emit("task-center:watch", true, result => {
        if (generation !== watchGeneration) return;
        if (!subscribers.size || document.hidden) {
          releaseWatch();
          return;
        }
        if (result?.error) {
          watchRequested = false;
          watchActive = false;
          publish("onState", "offline");
          scheduleRetry();
          return;
        }
        watchActive = true;
        retryDelay = 10000;
        clearRetry();
        publish("onState", "online");
        publish("onSnapshot", result || {});
      });
    } catch (_) {
      watchRequested = false;
      watchActive = false;
      publish("onState", "offline");
      scheduleRetry();
    }
  }
  const onConnect = () => {
    watchRequested = false;
    watchActive = false;
    watchGeneration++;
    retryDelay = 10000;
    ensureWatch();
  };
  const onDisconnect = () => {
    clearRetry();
    watchRequested = false;
    watchActive = false;
    watchGeneration++;
    publish("onState", "offline");
  };
  const onChanged = change => {
    if (!subscribers.size) return;
    publish("onChanged", change || {});
  };
  const onClosed = () => {
    clearRetry();
    watchRequested = false;
    watchActive = false;
    watchGeneration++;
    publish("onState", "offline");
  };
  const onVisibility = () => {
    if (document.hidden) releaseWatch();
    else ensureWatch();
  };
  function attach() {
    if (attached) return;
    attached = true;
    socket?.on("connect", onConnect);
    socket?.on("disconnect", onDisconnect);
    socket?.on("task-center:changed", onChanged);
    socket?.on("task-center:closed", onClosed);
    document.addEventListener("visibilitychange", onVisibility);
  }
  function detach() {
    if (!attached) return;
    releaseWatch(false);
    attached = false;
    socket?.off("connect", onConnect);
    socket?.off("disconnect", onDisconnect);
    socket?.off("task-center:changed", onChanged);
    socket?.off("task-center:closed", onClosed);
    document.removeEventListener("visibilitychange", onVisibility);
  }
  function acquire(callbacks = {}) {
    const id = ++nextSubscriber;
    subscribers.set(id, callbacks || {});
    attach();
    try {
      callbacks.onState?.(watchActive ? "online" : socket?.connected ? "connecting" : "offline");
    } catch (_) {}
    ensureWatch();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      subscribers.delete(id);
      if (subscribers.size) return;
      detach();
    };
  }
  window.TaskCenterLive = Object.freeze({ acquire });
})();
