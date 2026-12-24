// Makes a frame read like a part of the page around it, without a scrollbar of its
// own. `room` is as tall as everything in the frame. The frame itself is as tall as
// the window, stays in view, and shows what belongs at that place. So Facebook loads
// more on the way down as it does in a window, and what it opens on top fits.
SCROLLUMA.createStream = (room, frame) => {
  const TOP = 56; // Facebook's top bar.
  const COVER_MS = 600; // Facebook makes room for a dialog first, and then shows it.
  let doc = null;
  let observer = null;
  let place = 0; // Where this put the page in the frame.
  let content = 0; // How tall it is.
  let held = null; // Where the page around it was when Facebook opened something on top.
  let heldAt = 0;
  let checking = null;

  const inside = () => doc.scrollingElement;
  // Not while the frame is on its way to another page.
  const isLive = () => Boolean(doc?.defaultView && doc.scrollingElement && room.isConnected);
  const frameHeight = () => Math.max(300, innerHeight - TOP);

  // What scrolls the page around the frame.
  function outside() {
    for (let box = room.getRootNode().host?.parentElement; box; box = box.parentElement) {
      if (box === document.body || box === document.documentElement) break;
      if (/auto|scroll/.test(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight + 1) return box;
    }
    return document.scrollingElement;
  }

  function setPlace(top) {
    inside().scrollTop = top;
    place = inside().scrollTop;
  }

  // Shows the part of the frame that belongs where the page is now.
  function follow() {
    if (held !== null || !isLive()) return;
    const { top, height } = room.getBoundingClientRect();
    const wanted = Math.min(Math.max(TOP - top, 0), Math.max(0, height - frame.clientHeight));
    // Sticky keeps the frame in view, unless something around it doesn't allow that.
    const shift = new DOMMatrix(getComputedStyle(frame).transform).m42;
    const missing = top + wanted - (frame.getBoundingClientRect().top - shift);
    const next = Math.abs(missing) > 1 ? missing : 0;
    if (Math.abs(next - shift) > 0.5) frame.style.transform = next ? `translateY(${next}px)` : "";
    if (Math.abs(inside().scrollTop - wanted) > 0.5) setPlace(wanted);
  }

  // Facebook, the keyboard or a search in the page can also scroll in the frame. Then
  // the page around it goes along.
  function lead() {
    if (held !== null || !isLive()) return;
    const moved = inside().scrollTop - place;
    if (Math.abs(moved) <= 1) return;
    place = inside().scrollTop;
    outside().scrollTop += moved;
    follow();
  }

  // Under a dialog Facebook takes the page out of the flow, so it has no height. So
  // does a page that is being replaced, but not for long.
  function isCovered() {
    const isTall = (height) => height > frame.clientHeight + 1;
    if (!isTall(content) || isTall(inside().scrollHeight)) return false;
    return held === null || Date.now() - heldAt < COVER_MS || Boolean(doc.querySelector('[role="dialog"]'));
  }

  function measure() {
    if (!isLive()) return;
    frame.style.height = `${frameHeight()}px`;
    if (isCovered()) {
      if (held === null) {
        held = outside().scrollTop;
        heldAt = Date.now();
        checking = setTimeout(measure, COVER_MS + 20);
      }
      return;
    }
    if (held !== null) {
      outside().scrollTop = held;
      held = null;
    }
    // The frame is at least as tall as the window, so this can't tell what is shorter.
    content = inside().scrollHeight;
    if (room.style.height !== `${content}px`) room.style.height = `${content}px`;
    follow();
  }

  document.addEventListener("scroll", follow, { capture: true, passive: true });
  addEventListener("resize", measure);

  return {
    measure,
    // Starts with a new document in the frame.
    attach(next) {
      observer?.disconnect();
      clearTimeout(checking);
      doc = next;
      place = content = 0;
      held = null;
      doc.addEventListener("scroll", lead, { passive: true });
      observer = new ResizeObserver(measure);
      observer.observe(doc.documentElement);
      if (doc.body) observer.observe(doc.body);
      measure();
    },
    end() {
      observer?.disconnect();
      clearTimeout(checking);
      document.removeEventListener("scroll", follow, { capture: true });
      removeEventListener("resize", measure);
      doc = null;
    },
  };
};
