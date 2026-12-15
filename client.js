/**
 * Browser half of the @aurora0/dsh-atelier bundle. The Host serves this file as
 * `/plugins/@aurora0/dsh-atelier/client.js` and the page registers it as one lazy module
 * factory; the registration id equals the package name so the boot graph row and
 * this factory line up.
 *
 * One row carries the bundle's three client features in separate sections:
 *
 *   - motion — the session screen: streamed prose and reasoning appear in
 *     paced batches, the growing transcript slides instead of jumping, and
 *     reasoning renders in a bounded, scrollable viewport.
 *   - aside  — Atelier's replacement presentation for the official right-Sidebar
 *     chat: an extension type over the shipped `subagentchat` kind, its body,
 *     live title, embedded conversation and drop target, plus a session-menu
 *     entry and New-session capsule. Earlier Atelier sidebar addresses remain
 *     readable as legacy tabs.
 *   - theme  — the light/dark appearance switch on the sidebar account row.
 *
 * The bundle's fourth feature, the brand splash, is not in this file: it is
 * injected by the Host half (`index.js` and `browser/`) before the workspace
 * mounts, so no client module owns it.
 *
 * The three sections share one factory scope and no mutable state. Constants,
 * dictionaries, effect labels and DOM attribute prefixes carry their own section
 * name, so nothing is redeclared or overwritten, and `apply` starts each section
 * inside its own try/catch: a section that throws is logged and the other two
 * keep running.
 */

window.__ModuleLoader__.load({
  id: '@aurora0/dsh-atelier',
  factory(require) {
    const React = require('react');
    const primitives = require('@deepseek-ai/dsh-client-ui-primitives');

    const h = React.createElement;

    const PLUGIN_ID = '@aurora0/dsh-atelier';
    const THEME_HALO_CLASS = 'atelier-theme-halo';
    const isThemeHalo = (node) => node.nodeType === Node.ELEMENT_NODE && node.classList.contains(THEME_HALO_CLASS);
    /** Row name: the patch row's id and the prefix of this file's effect labels. */
    const ROW_NAME = 'atelier';

    /** Client feature switches, all on by default. */
    const FEATURE_DEFAULTS = Object.freeze({ motion: true, aside: true, theme: true });

    /**
     * Resolve the feature switches from whatever configuration the Client root
     * exposes.
     *
     * The installed client-side documentation declares no configuration channel
     * on the page context: a row's config is read and written by the Host half
     * (`ctx.fiber.entry` beside `ctx.get('configEditor')`), and neither reaches
     * the browser. So the probe stays tolerant — it reads a config object when the
     * context happens to expose one (`ctx.config`, or a `'config'` service) and
     * otherwise keeps every feature on. A missing or unreadable config degrades to
     * "all on" instead of switching a feature off by accident.
     *
     * @param ctx - the Client root context handed to `apply`.
     * @returns one boolean per client feature.
     */
    function readFeatureSwitches(ctx) {
      let config;
      try {
        if (ctx !== null && typeof ctx === 'object') {
          if (ctx.config !== null && typeof ctx.config === 'object') config = ctx.config;
          else if (typeof ctx.get === 'function') {
            const found = ctx.get('config');
            if (found !== null && typeof found === 'object') config = found;
          }
        }
      } catch (_unreadableConfig) {
        config = undefined;
      }
      const wanted = config === undefined || config.features === null || typeof config.features !== 'object'
        ? undefined
        : config.features;
      const pick = (name) =>
        (wanted !== undefined && typeof wanted[name] === 'boolean' ? wanted[name] : FEATURE_DEFAULTS[name]);
      return { motion: pick('motion'), aside: pick('aside'), theme: pick('theme') };
    }

    /* ---------------------------------------------------------------------- *
     * Section 1: motion — streaming follow and the bounded reasoning viewport.
     * ---------------------------------------------------------------------- */

    /** Sizes and timings the two behaviours rely on. */
    const VIEWPORT_MAX_HEIGHT = 'min(240px, 35vh)';
    const FADE_SIZE = '20px';
    const FOLLOW_MOTION_MS = 160;
    const DISCLOSURE_MOTION_MS = 240;
    const MOTION_EASING = 'cubic-bezier(0.4, 0, 0.2, 1)';
    const FOLLOW_TOLERANCE_PX = 4;
    // Exponential time constant for the tail-motion ease: ~95% of a burst's
    // compensation drains within 135ms, matching the hand-tuned 140ms curve it
    // replaces.
    const TAIL_EASE_TAU_MS = 45;
    // Below this remaining offset the compensation reads as settled and the
    // frame loop stops.
    const TAIL_EASE_FLOOR_PX = 0.05;
    const HOLD_TAIL_MS = 60;
    const GESTURE_COOLDOWN_MS = 150;
    const UNFOLD_WAIT_MS = 600;
    const STRUCTURAL_GROWTH_PX = 800;
    const ATTACH_SETTLE_MS = 300;
    const READ_INTENT_MS = 600;
    const FOLLOW_SPRING_FREQUENCY = 24;
    const FOLLOW_BURST_FREQUENCY = 17.5;
    const FOLLOW_BURST_THRESHOLD_PX = 28;
    const FOLLOW_BURST_RANGE_PX = 72;
    const ROW_REVEAL_MS = 160;
    const ROW_REVEAL_BUBBLE_MS = 200;
    const ROW_REVEAL_SUB_MS = 140;
    const ROW_REVEAL_TAIL_MS = 160;
    const ROW_REVEAL_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';
    const BLOCK_REVEAL_MS = 150;
    const BLOCK_FENCE_REVEAL_MS = 180;

    /** Position after one critically damped motion, preserving its entry velocity. */
    const springRemaining = (position, velocity, elapsed, frequency) => {
      const decay = Math.exp(-frequency * elapsed);
      return (position + (velocity + frequency * position) * elapsed) * decay;
    };

    const springVelocity = (position, velocity, elapsed, frequency) => {
      const decay = Math.exp(-frequency * elapsed);
      return (velocity - frequency * (velocity + frequency * position) * elapsed) * decay;
    };
    const SCROLL_KEYS = new Set([
      'ArrowUp',
      'ArrowDown',
      'PageUp',
      'PageDown',
      'Home',
      'End',
      ' '
    ]);

    /** Reasoning viewport: a bounded scroll surface around the official body. */
    const MOTION_CSS = `
[data-session-motion-viewport] {
  max-height: ${VIEWPORT_MAX_HEIGHT};
  overflow-y: auto;
  overflow-x: clip;
  overscroll-behavior-y: contain;
  scrollbar-gutter: stable;
  margin-left: -12px;
  padding-left: 11px;
  border-left: 1px solid var(--dsw-alias-border-l2);
}
[data-session-motion-viewport-content] { overflow: clip; }
[data-session-motion-viewport][data-session-motion-fade-top] {
  -webkit-mask-image: linear-gradient(to bottom, transparent 0, #000 ${FADE_SIZE} 100%);
  mask-image: linear-gradient(to bottom, transparent 0, #000 ${FADE_SIZE} 100%);
}
[data-session-motion-viewport][data-session-motion-fade-bottom] {
  -webkit-mask-image: linear-gradient(to bottom, #000 0 calc(100% - ${FADE_SIZE}), transparent 100%);
  mask-image: linear-gradient(to bottom, #000 0 calc(100% - ${FADE_SIZE}), transparent 100%);
}
[data-session-motion-viewport][data-session-motion-fade-top][data-session-motion-fade-bottom] {
  -webkit-mask-image: linear-gradient(to bottom, transparent 0, #000 ${FADE_SIZE} calc(100% - ${FADE_SIZE}), transparent 100%);
  mask-image: linear-gradient(to bottom, transparent 0, #000 ${FADE_SIZE} calc(100% - ${FADE_SIZE}), transparent 100%);
}
/* Promote the host slot outlet from display:contents to a flex column so transform springs apply cleanly without breaking flow gaps or wide tables. */
[data-session-motion-tracking] > [data-slot="conversation.chat.flow"] {
  display: flex !important;
  flex-direction: column;
  min-width: 0;
  margin-top: 0 !important;
}
[data-session-motion-animating] {
  will-change: transform;
}
[data-session-motion-folding] {
  will-change: height;
}
[data-session-motion-floor]::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: var(--atelier-floor-height, 20px);
  pointer-events: none;
  z-index: 1;
  background: linear-gradient(to bottom, transparent 0, var(--dsw-alias-bg-base, Canvas) 4px);
}
[data-session-motion-tracking] [data-chat-running][data-session-motion-animating] {
  isolation: isolate;
  z-index: 2;
}
[data-session-motion-tracking] [data-chat-running][data-session-motion-animating]::before {
  content: '';
  position: absolute;
  left: -8px;
  right: -8px;
  /* The status row is pinned while the flow surface slides, so content can sit
     below its box. The guard reaches the composer edge (or the content's own
     emergent bottom) and leaves only a 4px soft edge above the row. */
  top: -4px;
  bottom: var(--atelier-tail-guard, -4px);
  pointer-events: none;
  background: linear-gradient(to bottom, color-mix(in srgb, var(--dsw-alias-bg-base, Canvas) 0%, transparent) 0px, var(--dsw-alias-bg-base, Canvas) 4px);
  z-index: -1;
}
[data-session-motion-md-seat] {
  display: contents;
}
[data-session-motion-streaming-tail] > :is(p, h1, h2, h3, h4, h5, h6, blockquote):last-child {
  -webkit-mask-image: linear-gradient(to bottom, #000 0 calc(100% - 8px), rgba(0, 0, 0, 0.72) 100%);
  mask-image: linear-gradient(to bottom, #000 0 calc(100% - 8px), rgba(0, 0, 0, 0.72) 100%);
}
@media (prefers-reduced-motion: reduce) {
  [data-session-motion-viewport] { scroll-behavior: auto; }
  [data-session-motion-animating] { will-change: auto; }
  [data-session-motion-folding] { will-change: auto; }
  [data-session-motion-streaming-tail] > :is(p, h1, h2, h3, h4, h5, h6, blockquote):last-child { -webkit-mask-image: none; mask-image: none; }
}
`;

    const COMMIT_MS = 1000 / 60;
    const MAX_BACKLOG_MS = 350;
    const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;

    // Find a whole grapheme at the release boundary without enumerating all
    // clusters in the text or exposing partial Unicode sequences.
    function createPacer(initialText, initialTime) {
      let target = initialText;
      let shown = initialText;
      let lastArrival = initialTime;
      let lastCommit = initialTime;
      let pendingSince = null;
      let rate = 140;
      // The tick loop runs on every frame while a batch drains; segmenting the
      // whole text each tick is avoidable work on exactly the frames the tail
      // motion needs. Cache the Segments for the current target.
      let segments = null;
      let segmentsFor = null;
      const segmentsOf = (text) => {
        if (segmentsFor !== text) {
          segments = segmenter.segment(text);
          segmentsFor = text;
        }
        return segments;
      };
      const flush = (now) => {
        shown = target;
        pendingSince = null;
        lastCommit = now;
        return shown;
      };
      return {
        receive(text, now, enabled) {
          const previous = target;
          target = text;
          if (!enabled || segmenter === null || !previous || !target.startsWith(previous)) {
            lastArrival = now;
            rate = 140;
            return flush(now);
          }
          if (text === previous) return shown;
          const elapsed = Math.max(COMMIT_MS, now - lastArrival);
          rate += (Math.min(900, (text.length - previous.length) * 1000 / elapsed) - rate) * Math.min(1, elapsed / 800);
          lastArrival = now;
          pendingSince ??= now;
          return shown;
        },
        tick(now) {
          if (pendingSince === null) return shown;
          const age = now - pendingSince;
          if (age >= MAX_BACKLOG_MS) return flush(now);
          const elapsed = now - lastCommit;
          if (elapsed < COMMIT_MS) return shown;
          const remaining = target.length - shown.length;
          const speed = Math.max(24, rate, remaining * 1000 / (MAX_BACKLOG_MS - age));
          const step = Math.min(remaining, Math.max(1, Math.ceil(speed * Math.min(2 * COMMIT_MS, elapsed) / 1000)));
          if (step === remaining) return flush(now);
          const end = segmentsOf(target).containing(shown.length + step - 1);
          shown = target.slice(0, end.index + end.segment.length);
          lastCommit = now;
          if (shown.length === target.length) pendingSince = null;
          return shown;
        },
        flush,
        deadline(now) { return Math.max(0, pendingSince + MAX_BACKLOG_MS - now); },
        pending() { return shown.length < target.length; }
      };
    }

    function usePacedText(text, streaming) {
      const pacer = React.useRef(null);
      if (pacer.current === null) pacer.current = createPacer(text, performance.now());
      const [shown, setShown] = React.useState(text);
      const lastInput = React.useRef(text);
      const media = React.useMemo(() => typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null, []);
      const enabled = streaming && !media?.matches && document.visibilityState !== 'hidden';

      React.useLayoutEffect(() => {
        const controller = pacer.current;
        const now = () => performance.now();
        lastInput.current = text;
        setShown(controller.receive(text, now(), enabled));
        if (!enabled || !controller.pending()) return undefined;
        let frame = 0;
        let deadline = 0;
        const stop = () => {
          cancelAnimationFrame(frame);
          clearTimeout(deadline);
        };
        const flush = () => {
          stop();
          setShown(controller.flush(now()));
        };
        const tick = () => {
          if (document.visibilityState === 'hidden' || media?.matches) {
            flush();
            return;
          }
          setShown(controller.tick(now()));
          if (controller.pending()) frame = requestAnimationFrame(tick);
          else clearTimeout(deadline);
        };
        // The timer is a backstop for a throttled frame loop. The controller
        // retains the initial deadline across arrivals and effect restarts.
        frame = requestAnimationFrame(tick);
        deadline = setTimeout(flush, controller.deadline(now()));
        document.addEventListener('visibilitychange', flush);
        media?.addEventListener('change', flush);
        return () => {
          stop();
          document.removeEventListener('visibilitychange', flush);
          media?.removeEventListener('change', flush);
        };
      }, [text, enabled, media]);

      // Finalization and non-append updates are visible in the same render.
      return enabled && lastInput.current && text.startsWith(lastInput.current) && text.startsWith(shown) ? shown : text;
    }

    /**
     * Pace the assistant prose with the same pacer the reasoning viewport uses.
     *
     * The host declares no slot around the assistant body — reasoning.body is
     * the only prose seat — and AssistantMarkdown renders text blocks straight
     * through the shared MarkdownText primitive. The page module system hands
     * every consumer one exports object and the host bundle resolves
     * `primitives.MarkdownText` at each call site, so the memo wrapper's inner
     * component is the single shared choke point; its `type` field stays plain
     * and writable even though the export itself is a getter.
     *
     * Scope follows the call site's prop shape, which is stable for one
     * message: string text that streams without the `compact` reasoning
     * variant and carries the assistant-only `textInteractionSource` prop is
     * paced. Reasoning keeps its viewport-level pacing — a second layer here
     * would double the hold-back — and plan previews, document streaming,
     * dialogs and every settled block pass through untouched.
     *
     * The cleanup restores the original inner component only while this patch
     * is still the installed one, so a disable or hot replacement returns the
     * page to native rendering and a newer wrapper is never orphaned by an
     * older uninstall. Fibers mounted under the wrapper keep the function
     * they captured; its `active` flag turns them into pass-throughs.
     *
     * @returns an effect cleanup, or undefined when the export is not the
     * expected memo wrapper — an upstream change leaves the page native.
     */
    function installPacedAssistantMarkdown() {
      const memoized = primitives.MarkdownText;
      if (memoized === null || typeof memoized !== 'object'
        || memoized.$$typeof !== Symbol.for('react.memo')
        || typeof memoized.type !== 'function') {
        return undefined;
      }
      const native = memoized.type;
      let active = true;

      const animateMarkdownBlock = (el, isFence) => {
        if (typeof el.animate !== 'function') return;
        try {
          el.animate(
            [{ opacity: 0 }, { opacity: 1 }],
            {
              duration: isFence ? BLOCK_FENCE_REVEAL_MS : BLOCK_REVEAL_MS,
              easing: ROW_REVEAL_EASING,
              fill: 'backwards'
            }
          );
        } catch {
          /* Ignore detached or unsupported animation hosts. */
        }
      };

      // The body component owns the pacer's hooks; routing stays in the
      // wrapper so an instance never changes its hook count.
      function PacedBody(props) {
        const streaming = props.streaming === true;
        const paced = usePacedText(props.text, streaming);
        const seatRef = React.useRef(null);
        const seenBlocks = React.useRef(new WeakSet());
        const initializedRef = React.useRef(false);
        const mountedAtRef = React.useRef(null);
        if (mountedAtRef.current === null) mountedAtRef.current = performance.now();

        React.useLayoutEffect(() => {
          const seat = seatRef.current;
          if (seat === null) return;
          const root = seat.firstElementChild;
          if (root === null) return;

          if (!active || !streaming || prefersReducedMotion() || document.visibilityState === 'hidden') {
            root.removeAttribute('data-session-motion-streaming-tail');
            for (const child of root.children) seenBlocks.current.add(child);
            for (const item of root.querySelectorAll('ul > li, ol > li, tbody > tr')) seenBlocks.current.add(item);
            initializedRef.current = true;
            return;
          }

          root.setAttribute('data-session-motion-streaming-tail', '');

          // First mount inside an already-settled or historical block does not animate
          // existing elements, unless the block itself just mounted empty/tiny as a live turn.
          const isInitialMount = !initializedRef.current;
          initializedRef.current = true;
          const allowFirstReveal = isInitialMount && (performance.now() - mountedAtRef.current < 120) && root.children.length <= 2;

          for (const child of root.children) {
            if (!seenBlocks.current.has(child)) {
              seenBlocks.current.add(child);
              if (!isInitialMount || allowFirstReveal) {
                const isFence = child.tagName === 'PRE' || child.querySelector(':scope > pre') !== null;
                animateMarkdownBlock(child, isFence);
              }
            }
            if (child.tagName === 'UL' || child.tagName === 'OL' || child.tagName === 'TABLE') {
              const items = child.querySelectorAll(':scope > li, :scope > tbody > tr');
              for (const item of items) {
                if (seenBlocks.current.has(item)) continue;
                seenBlocks.current.add(item);
                if (!isInitialMount || allowFirstReveal) {
                  animateMarkdownBlock(item, false);
                }
              }
            }
          }
        }, [paced, streaming]);

        const content = h(native, active ? { ...props, text: paced } : props);
        if (!active) return content;
        return h('span', { ref: seatRef, 'data-session-motion-md-seat': '' }, content);
      }

      function PacedMarkdownText(props) {
        if (typeof props.text !== 'string'
          || props.variant === 'compact'
          || !('textInteractionSource' in props)) {
          return h(native, props);
        }
        return h(PacedBody, props);
      }

      memoized.type = PacedMarkdownText;
      return () => {
        active = false;
        if (memoized.type === PacedMarkdownText) memoized.type = native;
      };
    }

    const AT_REST = { top: false, bottom: false };

    function prefersReducedMotion() {
      return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    }

    /**
     * Gesture-owned layout motion (a disclosure open, a reader's scroll) owns the
     * frame; the streaming slide stays out of it until the deadline.
     */
    let motionHoldUntil = 0;
    const holdMotion = (ms) => {
      motionHoldUntil = performance.now() + ms;
    };
    const motionHeld = () => performance.now() < motionHoldUntil;

    /**
     * While a reader-initiated open animates, the transcript stays on its follow
     * floor. The official reading policy restores the position it saved before the
     * growth burst, which lands mid-animation as a backward jump.
     */
    let floorPinnedUntil = 0;
    const pinFloorFor = (ms) => {
      floorPinnedUntil = performance.now() + ms;
    };
    const releaseFloorPin = () => {
      floorPinnedUntil = 0;
    };
    const floorPinned = () => performance.now() < floorPinnedUntil;

    function ReasoningViewport(props) {
      const running = props.running === true;
      const text = usePacedText(typeof props.text === 'string' ? props.text : '', running);
      const renderFactorySlot = props.renderFactorySlot;
      const bodyRef = React.useRef(null);
      const contentRef = React.useRef(null);
      const tailMotion = React.useRef(null);
      const followingRef = React.useRef(running);
      const [edges, setEdges] = React.useState(AT_REST);

      const syncEdges = React.useCallback(() => {
        const el = bodyRef.current;
        if (el === null) return;
        const top = el.scrollTop > 1;
        const bottom = el.scrollHeight - el.scrollTop - el.clientHeight > 2;
        setEdges((current) => (current.top === top && current.bottom === bottom ? current : { top, bottom }));
      }, []);

      const stopTailMotion = React.useCallback(() => {
        const state = tailMotion.current;
        if (state === null) return;
        tailMotion.current = null;
        if (state.frame !== 0) cancelAnimationFrame(state.frame);
        const content = contentRef.current;
        if (content !== null) content.style.translate = '';
      }, []);

      // One persistent frame loop eases the accumulated compensation to rest.
      // Code lines land as whole rows and bursts, so a per-commit animation
      // restart truncated each burst at the old viewport-third cap and churned
      // an animation object on every paced commit; carrying the distance as
      // pending state lets chained bursts keep their full compensation.
      const tickTailMotion = React.useCallback(() => {
        const state = tailMotion.current;
        if (state === null) return;
        const content = contentRef.current;
        if (content === null) {
          tailMotion.current = null;
          return;
        }
        const now = performance.now();
        // A clamped frame gap keeps a suspended tab from draining the whole
        // compensation in one step when frames resume.
        const elapsed = Math.min(200, Math.max(0, now - state.last));
        state.last = now;
        state.pending *= Math.exp(-elapsed / TAIL_EASE_TAU_MS);
        if (state.pending < TAIL_EASE_FLOOR_PX) {
          tailMotion.current = null;
          content.style.translate = '';
          return;
        }
        content.style.translate = '0 ' + state.pending.toFixed(3) + 'px';
        state.frame = requestAnimationFrame(tickTailMotion);
      }, []);

      const pinToBottom = React.useCallback((animate = false) => {
        const el = bodyRef.current;
        if (el === null) return;
        const selection = el.ownerDocument.getSelection();
        if (selection && !selection.isCollapsed && el.contains(selection.anchorNode)) {
          stopTailMotion();
          syncEdges();
          return;
        }
        const before = el.scrollTop;
        el.scrollTop = el.scrollHeight;
        const distance = el.scrollTop - before;
        const content = contentRef.current;
        if (animate && content && distance > 0 && !prefersReducedMotion() && !document.hidden) {
          const state = tailMotion.current;
          // The budget bounds how far the tail may hang below the fold while a
          // burst eases; half the viewport covers multi-line releases without
          // the fold ever losing sight of the text.
          const budget = Math.max(el.clientHeight / 2, 96);
          const pending = Math.min((state === null ? 0 : state.pending) + distance, budget);
          if (state !== null && state.frame !== 0) cancelAnimationFrame(state.frame);
          tailMotion.current = { pending, last: performance.now(), frame: 0 };
          // Writing the translate in the commit's own layout pass keeps the
          // burst visually continuous from the frame it lands in.
          content.style.translate = '0 ' + pending.toFixed(3) + 'px';
          tailMotion.current.frame = requestAnimationFrame(tickTailMotion);
        }
        syncEdges();
      }, [stopTailMotion, syncEdges, tickTailMotion]);

      /**
       * Only an input can move the body on the reader's behalf. A reflow (window
       * or sidebar column resize) moves it too, and must not read as the reader
       * leaving the tail. The sentinel is negative infinity: zero would read as
       * an interaction at page start and mute a fresh mount's first 600ms of
       * smoothing.
       */
      const readerIntentRef = React.useRef(Number.NEGATIVE_INFINITY);
      const noteReader = React.useCallback(() => {
        readerIntentRef.current = performance.now();
        stopTailMotion();
      }, [stopTailMotion]);
      const readerDriven = React.useCallback(
        () => performance.now() - readerIntentRef.current < READ_INTENT_MS,
        []
      );

      React.useEffect(() => {
        if (running) followingRef.current = true;
      }, [running]);

      React.useLayoutEffect(() => {
        if (!running) stopTailMotion();
        if (followingRef.current) pinToBottom(running && !readerDriven());
        else syncEdges();
      }, [text, running, pinToBottom, readerDriven, stopTailMotion, syncEdges]);
      React.useEffect(() => stopTailMotion, [stopTailMotion]);

      React.useEffect(() => {
        const el = bodyRef.current;
        if (el === null || typeof ResizeObserver !== 'function') return undefined;
        const observer = new ResizeObserver(() => {
          if (followingRef.current) pinToBottom();
          else syncEdges();
        });
        observer.observe(el);
        if (el.firstElementChild !== null) observer.observe(el.firstElementChild);
        return () => observer.disconnect();
      }, [pinToBottom, syncEdges]);

      const onScroll = React.useCallback(() => {
        const el = bodyRef.current;
        if (el === null) return;
        const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight <= FOLLOW_TOLERANCE_PX;
        if (atBottom) {
          followingRef.current = true;
          el.removeAttribute('data-session-motion-read');
          syncEdges();
          return;
        }
        if (!readerDriven()) {
          // A reflow moved the body away from the tail: the reader is still
          // following it, so put it back instead of reading this as a scroll.
          if (followingRef.current) pinToBottom();
          else syncEdges();
          return;
        }
        followingRef.current = false;
        el.setAttribute('data-session-motion-read', '');
        syncEdges();
      }, [pinToBottom, readerDriven, syncEdges]);

      const onWheel = React.useCallback((event) => {
        noteReader();
        if (event.deltaY < 0) followingRef.current = false;
      }, [noteReader]);
      const onTouchStart = React.useCallback(() => {
        noteReader();
        followingRef.current = false;
      }, [noteReader]);
      const onKeyDown = React.useCallback((event) => {
        if (!SCROLL_KEYS.has(event.key)) return;
        noteReader();
        followingRef.current = false;
      }, [noteReader]);

      if (typeof renderFactorySlot !== 'function') return null;

      return React.createElement(
        'div',
        {
          'data-session-motion-viewport': '',
          'data-session-motion-fade-top': edges.top ? '' : undefined,
          'data-session-motion-fade-bottom': edges.bottom ? '' : undefined,
          ref: bodyRef,
          onScroll,
          onWheel,
          onTouchStart,
          onPointerDown: noteReader,
          onKeyDown
        },
        React.createElement(
          'div',
          { 'data-session-motion-viewport-content': '' },
          React.createElement('div', { ref: contentRef },
            renderFactorySlot('conversation.chat.reasoning.content', { text, running })
          )
        )
      );
    }

    /**
     * Streaming reasoning rows open themselves and fold back when the block
     * settles. A reader's own toggle animates in both directions. Users keep the
     * last word: a row they toggled is never changed by this controller again,
     * and a row they close always closes.
     */
    function installReasoningDisclosure() {
      const touched = new WeakSet();
      const openedByPlugin = new WeakSet();
      /** Rows whose collapse animation this plugin owns until its toggle lands. */
      const folding = new Map();
      let autoClicking = false;
      let scheduled = false;
      let frame = 0;

      const isVisible = (el) => el.isConnected && el.getClientRects().length > 0 && el.closest('[hidden]') === null;

      const clickRow = (row) => {
        autoClicking = true;
        try {
          row.click();
        } catch {
          /* A detached row needs no action. */
        } finally {
          autoClicking = false;
        }
      };

      const disclosureRow = (el) => el.querySelector('[data-disclosure-header] > [data-disclosure-row]');

      /** The collapsed row keeps only its header, so that height is the fold target. */
      const headerHeight = (el) => {
        const header = el.querySelector('[data-disclosure-header]');
        return header === null ? 0 : header.getBoundingClientRect().height;
      };

      const clearFoldStyles = (el) => {
        el.style.height = '';
        el.style.overflow = '';
        el.removeAttribute('data-session-motion-folding');
      };

      const finishFold = (el, entry) => {
        if (folding.get(el) !== entry) return;
        folding.delete(el);
        if (entry.stopWait !== null) entry.stopWait();
        const row = disclosureRow(el);
        const expanded = el.hasAttribute('data-expanded');
        const settled = el.getAttribute('data-state') !== 'running';
        const keepOpen = entry.expectSettled && (!expanded || !settled);
        if (!keepOpen && expanded && el.isConnected && row !== null) clickRow(row);
        clearFoldStyles(el);
      };

      /** Drop whatever the entry still owns: a running animation or a pending commit wait. */
      const releaseEntry = (entry) => {
        if (entry.stopWait !== null) {
          entry.stopWait();
          entry.stopWait = null;
        }
        if (entry.anim !== null) {
          try {
            entry.anim.cancel();
          } catch {
            /* Already finished. */
          }
          entry.anim = null;
        }
      };

      const cancelFold = (el) => {
        const entry = folding.get(el);
        if (entry === undefined) return;
        folding.delete(el);
        releaseEntry(entry);
        clearFoldStyles(el);
      };

      /**
       * Shrink the row to its header first, then commit the native toggle. The
       * official disclosure unmounts its body on collapse, so animating after the
       * toggle would collapse an empty box instead of the visible content.
       */
      const foldRow = (el, row, expectSettled) => {
        if (el.closest('[data-chat-motion="collapse"], [data-chat-motion="reveal"]') !== null) {
          clickRow(row);
          return;
        }
        const start = el.getBoundingClientRect().height;
        const target = headerHeight(el);
        if (prefersReducedMotion() || !(start - target > 1.5)) {
          clickRow(row);
          return;
        }
        cancelFold(el);
        el.setAttribute('data-session-motion-folding', '');
        el.style.height = start + 'px';
        el.style.overflow = 'hidden';
        let anim;
        try {
          anim = el.animate(
            [{ height: start + 'px' }, { height: target + 'px' }],
            { duration: DISCLOSURE_MOTION_MS, easing: MOTION_EASING }
          );
        } catch {
          clearFoldStyles(el);
          clickRow(row);
          return;
        }
        const entry = { anim, expectSettled, stopWait: null };
        folding.set(el, entry);
        anim.onfinish = () => finishFold(el, entry);
        anim.oncancel = () => {
          if (folding.get(el) === entry) {
            folding.delete(el);
            clearFoldStyles(el);
          }
        };
      };

      const finishUnfold = (el, entry) => {
        if (folding.get(el) !== entry) return;
        folding.delete(el);
        if (entry.stopWait !== null) entry.stopWait();
        clearFoldStyles(el);
      };

      /**
       * The official toggle commits on its own tick, so the mounted height is not
       * readable at click time. Holding the box at its header height keeps the body
       * clipped until that write lands, then the same height eases open.
       */
      const unfoldRow = (el, row) => {
        /* A running block keeps growing underneath the animation; commit natively. */
        if (prefersReducedMotion() || el.getAttribute('data-state') === 'running') {
          clickRow(row);
          return;
        }
        cancelFold(el);
        const start = el.getBoundingClientRect().height;
        el.setAttribute('data-session-motion-folding', '');
        el.style.height = start + 'px';
        el.style.overflow = 'hidden';
        const entry = { anim: null, expectSettled: false, stopWait: null };
        folding.set(el, entry);
        const grow = () => {
          if (folding.get(el) !== entry || !el.hasAttribute('data-expanded')) return;
          if (entry.stopWait !== null) entry.stopWait();
          /* Read the committed height off the box itself, then pin it back before paint. */
          el.style.height = '';
          const end = el.getBoundingClientRect().height;
          el.style.height = start + 'px';
          if (!(end - start > 1.5)) {
            finishUnfold(el, entry);
            return;
          }
          holdMotion(DISCLOSURE_MOTION_MS + FOLLOW_MOTION_MS);
          const port = el.closest('[data-conversation-scroll]');
          if (port !== null && Math.abs(port.scrollTop - (port.scrollHeight - port.clientHeight)) <= FOLLOW_TOLERANCE_PX) {
            pinFloorFor(DISCLOSURE_MOTION_MS + FOLLOW_MOTION_MS + HOLD_TAIL_MS);
          }
          let anim;
          try {
            anim = el.animate(
              [{ height: start + 'px' }, { height: end + 'px' }],
              { duration: DISCLOSURE_MOTION_MS, easing: MOTION_EASING }
            );
          } catch {
            finishUnfold(el, entry);
            return;
          }
          entry.anim = anim;
          anim.onfinish = () => finishUnfold(el, entry);
          anim.oncancel = () => {
            if (folding.get(el) === entry) {
              folding.delete(el);
              clearFoldStyles(el);
            }
          };
        };
        const observer = new MutationObserver(grow);
        observer.observe(el, { attributes: true, attributeFilter: ['data-expanded'] });
        const timer = setTimeout(() => {
          if (entry.anim === null) cancelFold(el);
        }, UNFOLD_WAIT_MS);
        entry.stopWait = () => {
          observer.disconnect();
          clearTimeout(timer);
          entry.stopWait = null;
        };
        clickRow(row);
        grow();
      };

      const scan = () => {
        scheduled = false;
        for (const el of document.querySelectorAll('[data-variant="think"]')) {
          if (touched.has(el) || folding.has(el)) continue;
          const running = el.getAttribute('data-state') === 'running';
          const expanded = el.hasAttribute('data-expanded');
          // Stable and user-owned rows do not need a synchronous layout read.
          if (running === expanded || (!running && !openedByPlugin.has(el)) || !isVisible(el)) continue;
          const row = disclosureRow(el);
          if (row === null) continue;
          if (running) {
            openedByPlugin.add(el);
            if (!prefersReducedMotion() && el.closest('[data-chat-motion="collapse"], [data-chat-motion="reveal"]') === null) {
              const start = el.getBoundingClientRect().height;
              cancelFold(el);
              el.setAttribute('data-session-motion-folding', '');
              el.style.height = start + 'px';
              el.style.overflow = 'hidden';
              const entry = { anim: null, expectSettled: false, stopWait: null };
              folding.set(el, entry);
              const growOpen = () => {
                if (folding.get(el) !== entry || !el.hasAttribute('data-expanded')) return;
                if (entry.stopWait !== null) entry.stopWait();
                el.style.height = '';
                const end = el.getBoundingClientRect().height;
                el.style.height = start + 'px';
                if (!(end - start > 1.5)) {
                  finishUnfold(el, entry);
                  return;
                }
                let anim;
                try {
                  anim = el.animate(
                    [{ height: start + 'px' }, { height: end + 'px' }],
                    { duration: DISCLOSURE_MOTION_MS, easing: MOTION_EASING }
                  );
                } catch {
                  finishUnfold(el, entry);
                  return;
                }
                entry.anim = anim;
                anim.onfinish = () => finishUnfold(el, entry);
                anim.oncancel = () => {
                  if (folding.get(el) === entry) {
                    folding.delete(el);
                    clearFoldStyles(el);
                  }
                };
              };
              const waitObs = new MutationObserver(growOpen);
              waitObs.observe(el, { attributes: true, attributeFilter: ['data-expanded'] });
              const timer = setTimeout(() => {
                if (entry.anim === null) cancelFold(el);
              }, UNFOLD_WAIT_MS);
              entry.stopWait = () => {
                waitObs.disconnect();
                clearTimeout(timer);
                entry.stopWait = null;
              };
              clickRow(row);
              growOpen();
            } else {
              clickRow(row);
            }
            continue;
          }
          if (el.querySelector('[data-session-motion-read]') !== null) continue;
          foldRow(el, row, true);
        }
      };

      const schedule = () => {
        if (scheduled) return;
        scheduled = true;
        frame = requestAnimationFrame(scan);
      };

      const onUserToggle = (event) => {
        if (autoClicking) return;
        const target = event.target;
        const el = target && typeof target.closest === 'function' ? target.closest('[data-variant="think"]') : null;
        if (el === null) return;
        touched.add(el);
        if (folding.has(el)) {
          cancelFold(el);
          return;
        }
        const row = disclosureRow(el);
        if (row === null || !row.contains(target)) return;
        event.stopPropagation();
        event.preventDefault();
        if (el.hasAttribute('data-expanded')) foldRow(el, row, false);
        else unfoldRow(el, row);
      };
      const onUserKey = (event) => {
        if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') onUserToggle(event);
      };

      const observer = new MutationObserver((records) => {
        for (const record of records) {
          if (record.type === 'attributes' || Array.from(record.addedNodes).some(node => !isThemeHalo(node))) {
            schedule();
            return;
          }
        }
      });
      observer.observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['data-state', 'data-expanded', 'aria-expanded', 'hidden']
      });
      document.addEventListener('click', onUserToggle, true);
      document.addEventListener('keydown', onUserKey, true);
      schedule();

      return () => {
        observer.disconnect();
        document.removeEventListener('click', onUserToggle, true);
        document.removeEventListener('keydown', onUserKey, true);
        if (frame !== 0) cancelAnimationFrame(frame);
        for (const el of Array.from(folding.keys())) cancelFold(el);
      };
    }

    /**
     * Every other disclosure on the session screen — a tool call's detail, a
     * command card's terminal output, the turn-process group — commits its
     * toggle on a later tick and mounts or drops its body on that commit. The
     * reasoning controller owns `[data-variant="think"]` alone; this one sizes
     * the shared disclosure boxes so opening and closing ease like a reasoning
     * block instead of landing in one frame.
     *
     * A reader's toggle is held while the box is sized. Closing shrinks to the
     * header first and then commits, because the official disclosure unmounts
     * its body on collapse; opening pins the collapsed height, lets the commit
     * land, then eases to the height it measured. The official toggle often
     * commits outside the original dispatch, so a MutationObserver waits for the
     * state to land; the re-issued click itself waits one tick, because a
     * `click()` nested in a click dispatch is ignored by the browser.
     *
     * Rows the host is already moving (the official flow-motion batch, a
     * reduced-motion reader) are left alone.
     */
    function installDisclosureMotion() {
      /** Boxes this controller is sizing, keyed by the element whose height it holds. */
      const folding = new Map();
      /** Set while this controller re-issues a toggle, so the synthetic click passes through. */
      let autoToggling = false;

      const clearStyles = (box) => {
        box.style.height = '';
        box.style.overflow = '';
        box.removeAttribute('data-session-motion-folding');
      };

      /** Drop everything a fold entry still owns: its animation and its commit wait. */
      const release = (entry) => {
        if (entry.stopWait !== null) {
          entry.stopWait();
          entry.stopWait = null;
        }
        if (entry.anim !== null) {
          try {
            entry.anim.cancel();
          } catch {
            /* Already finished. */
          }
          entry.anim = null;
        }
      };

      const finish = (box, entry) => {
        if (folding.get(box) !== entry) return;
        folding.delete(box);
        release(entry);
        clearStyles(box);
      };

      const cancel = (box) => {
        const entry = folding.get(box);
        if (entry === undefined) return;
        folding.delete(box);
        release(entry);
        clearStyles(box);
      };

      /**
       * Map a click (or key) target to the box that grows and shrinks: the
       * generic disclosure around its header, the card around a command row, or
       * the turn-process group around its body. The reasoning block keeps its
       * own controller, and a click inside an open process body belongs to the
       * row under it, not to the group.
       */
      const disclosureOf = (node) => {
        if (!(node instanceof Element)) return null;
        const bash = node.closest('[data-variant="bash"][data-expandable]');
        if (bash !== null) {
          const box = bash.parentElement;
          if (box !== null) return { box, toggle: bash, header: null, body: null };
        }
        const row = node.closest('[data-disclosure-row]');
        if (row !== null) {
          const header = row.closest('[data-disclosure-header]');
          const box = header === null ? null : header.parentElement;
          if (box !== null && box.closest('[data-variant="think"]') === null) {
            return { box, toggle: row, header, body: null };
          }
        }
        const step = node.closest('[data-step-process]');
        if (step !== null) {
          const body = step.querySelector('[data-step-process-body]');
          const toggle = node.closest('button');
          if (body !== null && toggle !== null && !body.contains(node)) {
            return { box: step, toggle, header: toggle, body };
          }
        }
        return null;
      };

      const isExpanded = (target) => {
        if (target.body !== null) return !target.body.hasAttribute('hidden');
        if (target.box.hasAttribute('data-open') || target.box.hasAttribute('data-expanded')) return true;
        return target.toggle.getAttribute('aria-expanded') === 'true';
      };

      const headerHeight = (target) => {
        const header = target.header === null ? target.toggle : target.header;
        return header.getBoundingClientRect().height;
      };

      /** Leave the toggle to the host when the host is already animating it. */
      const motionAllowed = (box) =>
        box.isConnected &&
        box.getClientRects().length > 0 &&
        !prefersReducedMotion() &&
        box.closest('[data-chat-motion="collapse"], [data-chat-motion="reveal"]') === null;

      /** A reader sitting on the floor keeps it while the box changes height. */
      const keepFloor = (box) => {
        const port = box.closest('[data-conversation-scroll]');
        if (port === null) return;
        const floor = port.scrollHeight - port.clientHeight;
        if (Math.abs(port.scrollTop - floor) > FOLLOW_TOLERANCE_PX) return;
        holdMotion(DISCLOSURE_MOTION_MS + FOLLOW_MOTION_MS);
        pinFloorFor(DISCLOSURE_MOTION_MS + FOLLOW_MOTION_MS + HOLD_TAIL_MS);
      };

      /** The toggle commits on its own tick; a nested `click()` would be ignored. */
      const reissueToggle = (toggle) => {
        setTimeout(() => {
          autoToggling = true;
          try {
            toggle.click();
          } catch {
            /* A detached toggle needs no action. */
          } finally {
            autoToggling = false;
          }
        }, 0);
      };

      const disarm = (entry) => {
        if (entry.stopWait === null) return;
        const stop = entry.stopWait;
        entry.stopWait = null;
        stop();
      };

      /**
       * `fill: forwards` keeps the last frame painted while the official state
       * lands; the animation lives until this fold's `finish()` cancels it, so
       * the base height can never flash the other end in between.
       */
      const animateHeight = (box, entry, from, to, landed) => {
        let anim;
        try {
          anim = box.animate(
            [{ height: from + 'px' }, { height: to + 'px' }],
            { duration: DISCLOSURE_MOTION_MS, easing: MOTION_EASING, fill: 'forwards' }
          );
        } catch {
          landed();
          return;
        }
        entry.anim = anim;
        anim.onfinish = () => {
          /* Write the same frame onto the box before `finish()` cancels the animation. */
          box.style.height = to + 'px';
          landed();
        };
        anim.oncancel = () => {
          if (folding.get(box) !== entry) return;
          entry.anim = null;
          finish(box, entry);
        };
      };

      /** Wait for the official state to land, then hand the box back to layout. */
      const awaitCommit = (box, entry, predicate, landed) => {
        let done = false;
        const land = () => {
          if (done || folding.get(box) !== entry || !predicate()) return;
          done = true;
          disarm(entry);
          landed();
        };
        const observer = new MutationObserver(land);
        observer.observe(box, {
          subtree: true,
          childList: true,
          attributes: true,
          attributeFilter: ['data-open', 'data-expanded', 'aria-expanded', 'hidden']
        });
        const timer = setTimeout(() => {
          if (done) return;
          done = true;
          disarm(entry);
          landed();
        }, UNFOLD_WAIT_MS);
        entry.stopWait = () => {
          observer.disconnect();
          clearTimeout(timer);
        };
      };

      const open = (target) => {
        const box = target.box;
        const from = box.getBoundingClientRect().height;
        const entry = { anim: null, stopWait: null };
        folding.set(box, entry);
        box.setAttribute('data-session-motion-folding', '');
        box.style.height = from + 'px';
        box.style.overflow = 'hidden';
        keepFloor(box);
        let grown = false;
        const grow = () => {
          if (grown || folding.get(box) !== entry || !isExpanded(target)) return;
          grown = true;
          disarm(entry);
          /* Read the committed height off the box itself, then pin it back before paint. */
          box.style.height = '';
          const to = box.getBoundingClientRect().height;
          box.style.height = from + 'px';
          if (!(to - from > 1.5)) {
            finish(box, entry);
            return;
          }
          animateHeight(box, entry, from, to, () => finish(box, entry));
        };
        const observer = new MutationObserver(grow);
        observer.observe(box, {
          subtree: true,
          childList: true,
          attributes: true,
          attributeFilter: ['data-open', 'data-expanded', 'aria-expanded', 'hidden']
        });
        const timer = setTimeout(() => {
          if (grown || folding.get(box) !== entry) return;
          grown = true;
          disarm(entry);
          finish(box, entry);
        }, UNFOLD_WAIT_MS);
        entry.stopWait = () => {
          observer.disconnect();
          clearTimeout(timer);
        };
        reissueToggle(target.toggle);
      };

      const close = (target) => {
        const box = target.box;
        const from = box.getBoundingClientRect().height;
        const to = headerHeight(target);
        if (!(from - to > 1.5)) {
          reissueToggle(target.toggle);
          return;
        }
        const entry = { anim: null, stopWait: null };
        folding.set(box, entry);
        box.setAttribute('data-session-motion-folding', '');
        box.style.height = from + 'px';
        box.style.overflow = 'hidden';
        keepFloor(box);
        animateHeight(box, entry, from, to, () => {
          if (folding.get(box) !== entry) return;
          awaitCommit(box, entry, () => !isExpanded(target), () => finish(box, entry));
          reissueToggle(target.toggle);
        });
      };

      const beginToggle = (event) => {
        const target = disclosureOf(event.target);
        if (target === null) return;
        if (event.type === 'keydown' && target.toggle !== event.target) return;
        /* A button or link inside the header keeps its own click. */
        const control = typeof event.target.closest === 'function'
          ? event.target.closest('button, a, input, select, textarea')
          : null;
        if (control !== null && control !== target.toggle) return;
        if (!motionAllowed(target.box)) return;
        event.preventDefault();
        event.stopPropagation();
        if (folding.has(target.box)) {
          cancel(target.box);
          return;
        }
        if (isExpanded(target)) close(target);
        else open(target);
      };

      const onClick = (event) => {
        if (autoToggling) return;
        beginToggle(event);
      };
      const onKeyDown = (event) => {
        if (autoToggling || event.repeat) return;
        if (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'Spacebar') return;
        beginToggle(event);
      };

      document.addEventListener('click', onClick, true);
      document.addEventListener('keydown', onKeyDown, true);
      return () => {
        document.removeEventListener('click', onClick, true);
        document.removeEventListener('keydown', onKeyDown, true);
        for (const box of Array.from(folding.keys())) cancel(box);
      };
    }

    /**
     * The transcript pins itself to the floor immediately on every growth batch.
     * Compensating that batch's height delta on the transcript column turns each
     * step into a short eased slide without touching the official scroll write.
     */
    function installTranscriptMotion() {
      const records = new Map();
      let disposed = false;
      let scanScheduled = false;
      let scanFrame = 0;

      /* Attached before the reader reaches the floor so the first stream is covered too. */
      const isTranscriptColumn = (column) =>
        column.isConnected &&
        column.closest('[data-step-process-body]') === null &&
        column.nextElementSibling !== null &&
        column.nextElementSibling.hasAttribute('data-chat-turn-spacer');

      const scrollportOf = (column) => {
        const scroll = column.parentElement;
        if (scroll === null) return null;
        return scroll.closest('[data-conversation-scroll]') ?? scroll;
      };

      /**
       * The slide rides the flow box, not the column: a shifted box inside the
       * scrollport enlarges its scroll height, and the next follow write would
       * overshoot by that much. Clipping the column keeps the geometry intact.
       */
      const surfaceOf = (column) => column.querySelector(':scope > [data-slot="conversation.chat.flow"]');

      /*
       * Read bottom padding from the column's immediate scroll wrapper (.scroll in
       * ChatView.module.css) when present, falling back to the outer scrollport.
       * In shared-scroller mode [data-conversation-scroll] has 0px bottom padding
       * while .scroll holds the 16px gutter directly above the composer mask.
       */
      const clipColumn = (column, scrollport) => {
        const wrapper = column.parentElement;
        const gutter = Math.max(
          wrapper === null ? 0 : Number.parseFloat(getComputedStyle(wrapper).paddingBottom) || 0,
          Number.parseFloat(getComputedStyle(scrollport).paddingBottom) || 0
        );
        column.style.overflowY = 'clip';
        column.style.overflowX = 'visible';
        if (getComputedStyle(column).position === 'static') {
          column.style.position = 'relative';
          column.setAttribute('data-session-motion-positioned', '');
        }
        if (gutter > 0) {
          /* Reach the clip edge to the scroll wrapper's floor so emerging rows are not cut early. */
          column.style.paddingBottom = gutter + 'px';
          column.style.marginBottom = -gutter + 'px';
        }
        return gutter;
      };

      const unclipColumn = (column) => {
        column.style.overflowY = '';
        column.style.overflowX = '';
        if (column.hasAttribute('data-session-motion-positioned')) {
          column.style.position = '';
          column.removeAttribute('data-session-motion-positioned');
        }
        column.style.paddingBottom = '';
        column.removeAttribute('data-session-motion-floor');
        column.style.removeProperty('--atelier-floor-height');
        column.style.marginBottom = '';
      };

      const springSample = (state, now) => {
        if (state === null) return { position: 0, velocity: 0 };
        const elapsed = Math.max(0, (now - state.startedAt) / 1000);
        return {
          position: springRemaining(state.position, state.velocity, elapsed, state.frequency),
          velocity: springVelocity(state.position, state.velocity, elapsed, state.frequency)
        };
      };

      const springSettled = (sample) => Math.abs(sample.position) <= 0.35 && Math.abs(sample.velocity) <= 4;

      /**
       * Measure an element's layout top relative to the scrollport content box
       * (independent of scrollTop and active CSS transforms).
       */
      const layoutTopInSurface = (record, el) => {
        const sRect = record.surface.getBoundingClientRect();
        const eRect = el.getBoundingClientRect();
        const eShift = el === record.tailRow ? record.tailPos : 0;
        return (eRect.top - eShift) - sRect.top;
      };

      const effectiveFrequency = (delta) => {
        if (delta <= FOLLOW_BURST_THRESHOLD_PX) return FOLLOW_SPRING_FREQUENCY;
        const t = Math.min(1, (delta - FOLLOW_BURST_THRESHOLD_PX) / FOLLOW_BURST_RANGE_PX);
        return FOLLOW_SPRING_FREQUENCY - (FOLLOW_SPRING_FREQUENCY - FOLLOW_BURST_FREQUENCY) * t;
      };

      const revealedRows = new WeakSet();
      const pendingRows = new Map();
      const observedSubFlows = new Map();

      const isRevealCandidate = (node) =>
        node instanceof Element &&
        !node.hasAttribute('data-chat-running') &&
        !node.hasAttribute('data-chat-motion') &&
        (node.hasAttribute('data-chat-flow-key') ||
          node.hasAttribute('data-submission-echo') ||
          node.hasAttribute('data-pending-steering') ||
          node.hasAttribute('data-chat-group-key') ||
          node.hasAttribute('data-chat-call-id'));

      const isVisibleRow = (el) =>
        el.isConnected &&
        !el.hasAttribute('hidden') &&
        el.closest('[hidden]') === null &&
        el.offsetHeight > 0;

      /* A row that is laid out but hidden (holding/turn-tail handoff) cannot own
         the guard; it would take the opaque backdrop down with it. */
      const isRowVisible = (row) => {
        if (!row.isConnected || row.hasAttribute('hidden') || row.closest('[hidden]') !== null) return false;
        if (row.hasAttribute('data-holding')) return false;
        if (row.offsetHeight === 0) return false;
        const style = getComputedStyle(row);
        return style.visibility !== 'hidden' && style.display !== 'none' && style.opacity !== '0';
      };

      /* Rows admitted after the running status (steering echoes) stay visible,
         so the guard must stop at the first one that is actually on screen. */
      const nextVisibleRow = (row) => {
        let next = row.nextElementSibling;
        while (next !== null) {
          if (!next.hasAttribute('data-chat-running') && isRowVisible(next)) return next;
          next = next.nextElementSibling;
        }
        return null;
      };

      const isTailAddition = (el) => {
        let next = el.nextElementSibling;
        while (next !== null) {
          if (
            !next.hasAttribute('hidden') &&
            next.offsetHeight > 0 &&
            !next.hasAttribute('data-chat-running') &&
            !next.hasAttribute('data-pending-steering') &&
            !next.hasAttribute('data-submission-echo') &&
            next.getAttribute('data-chat-flow-kind') !== 'turn-tail' &&
            next.getAttribute('data-chat-flow-kind') !== 'turn-process' &&
            !pendingRows.has(next)
          ) {
            return false;
          }
          next = next.nextElementSibling;
        }
        return true;
      };

      const revealConfigFor = (el) => {
        const kind = el.getAttribute('data-chat-flow-kind');
        if (el.hasAttribute('data-submission-echo') || el.hasAttribute('data-pending-steering') || kind === 'user' || kind === 'steering') {
          return {
            keyframes: [
              { opacity: 0, transform: 'translateY(10px) scale(0.985)' },
              { opacity: 1, transform: 'translateY(0) scale(1)' }
            ],
            duration: ROW_REVEAL_BUBBLE_MS,
            delay: 0,
            origin: 'bottom right'
          };
        }
        if (kind === 'turn-tail') {
          return {
            keyframes: [{ opacity: 0 }, { opacity: 1 }],
            duration: ROW_REVEAL_TAIL_MS,
            delay: 0,
            origin: ''
          };
        }
        if (kind === 'assistant-step' && el.getAttribute('data-chat-group-part') !== 'reasoning') {
          return {
            keyframes: [{ opacity: 0 }, { opacity: 1 }],
            duration: ROW_REVEAL_SUB_MS,
            delay: 0,
            origin: ''
          };
        }
        return {
          keyframes: [{ opacity: 0 }, { opacity: 1 }],
          duration: ROW_REVEAL_MS,
          delay: 0,
          origin: ''
        };
      };

      const playRowReveal = (el) => {
        if (revealedRows.has(el)) return;
        revealedRows.add(el);
        pendingRows.delete(el);
        if (prefersReducedMotion() || motionHeld() || document.visibilityState === 'hidden') return;
        if (el.closest('[data-chat-motion="collapse"], [data-chat-motion="reveal"]') !== null) return;
        if (typeof el.animate !== 'function') return;
        const spec = revealConfigFor(el);
        const prevOrigin = el.style.transformOrigin;
        if (spec.origin) el.style.transformOrigin = spec.origin;
        try {
          const anim = el.animate(spec.keyframes, {
            duration: spec.duration,
            delay: spec.delay,
            easing: ROW_REVEAL_EASING,
            fill: 'none'
          });
          if (spec.origin) {
            const restore = () => {
              if (el.isConnected) el.style.transformOrigin = prevOrigin;
            };
            anim.onfinish = restore;
            anim.oncancel = restore;
          }
        } catch {
          if (spec.origin) el.style.transformOrigin = prevOrigin;
        }
      };

      const pendingRowObserver = typeof ResizeObserver === 'function'
        ? new ResizeObserver((entries) => {
            if (disposed) return;
            const now = performance.now();
            for (const entry of entries) {
              const el = entry.target;
              const info = pendingRows.get(el);
              if (info === undefined) {
                pendingRowObserver.unobserve(el);
                continue;
              }
              if (now - info.addedAt > 2000) {
                pendingRows.delete(el);
                revealedRows.add(el);
                pendingRowObserver.unobserve(el);
                continue;
              }
              if (isVisibleRow(el)) {
                pendingRowObserver.unobserve(el);
                playRowReveal(el);
              }
            }
          })
        : null;

      const handleAddedRow = (el, inProcessGroup) => {
        if (revealedRows.has(el) || !isRevealCandidate(el)) return;
        if (!inProcessGroup && !isTailAddition(el)) {
          revealedRows.add(el);
          return;
        }
        if (isVisibleRow(el)) {
          playRowReveal(el);
          return;
        }
        if (pendingRowObserver !== null && !pendingRows.has(el)) {
          pendingRows.set(el, { addedAt: performance.now(), inProcessGroup });
          pendingRowObserver.observe(el);
        }
      };

      const seedExistingRows = (container) => {
        for (const child of container.children) {
          if (isRevealCandidate(child)) revealedRows.add(child);
        }
      };

      /* The column's 16px bottom padding is part of its clipped border box, so a
         mask on that box spends most of its gradient on empty padding. This floor
         guard is anchored to the actual clip edge and hides exactly that strip. */
      const setFloor = (record, active) => {
        if (active === record.floorActive) return;
        record.floorActive = active;
        if (active) {
          record.column.setAttribute('data-session-motion-floor', '');
          record.column.style.setProperty('--atelier-floor-height', (Math.max(record.gutter, 16) + 4).toFixed(2) + 'px');
        } else {
          record.column.removeAttribute('data-session-motion-floor');
          record.column.style.removeProperty('--atelier-floor-height');
        }
      };

      const clearTailRow = (record) => {
        const row = record.tailRow;
        record.tailMotion = null;
        record.tailPos = 0;
        record.tailRow = null;
        record.lastTailTop = null;
        if (row === null) return;
        row.style.transform = '';
        row.style.removeProperty('--atelier-tail-guard');
        row.removeAttribute('data-session-motion-animating');
      };

      const clearGrowthMotion = (record) => {
        if (record.motionFrame !== 0) cancelAnimationFrame(record.motionFrame);
        record.motionFrame = 0;
        record.motion = null;
        record.surfacePos = 0;
        record.surface.style.transform = '';
        record.surface.removeAttribute('data-session-motion-animating');
        setFloor(record, false);
        clearTailRow(record);
      };

      const applyMotionFrame = (record, now) => {
        let active = false;

        if (record.motion !== null) {
          const s = springSample(record.motion, now);
          if (springSettled(s)) {
            record.motion = null;
            record.surfacePos = 0;
            record.surface.style.transform = '';
            record.surface.removeAttribute('data-session-motion-animating');
            setFloor(record, false);
          } else {
            record.surfacePos = s.position;
            record.surface.style.transform = 'translateY(' + s.position.toFixed(3) + 'px)';
            if (!record.surface.hasAttribute('data-session-motion-animating')) {
              record.surface.setAttribute('data-session-motion-animating', '');
            }
            active = true;
          }
        }

        const tailRow = record.tailRow;
        const tailVisible = tailRow !== null && isRowVisible(tailRow);
        if (tailRow !== null && !tailRow.isConnected) {
          clearTailRow(record);
        } else if (tailRow !== null && !tailVisible) {
          record.tailMotion = null;
          record.tailPos = 0;
          tailRow.style.transform = '';
          tailRow.style.removeProperty('--atelier-tail-guard');
          tailRow.removeAttribute('data-session-motion-animating');
        } else if (tailRow !== null) {
          let tailPos = 0;
          if (record.tailMotion !== null) {
            const t = springSample(record.tailMotion, now);
            if (springSettled(t)) {
              record.tailMotion = null;
            } else {
              tailPos = t.position;
              active = true;
            }
          }
          // Counter-translate by -surfacePos whenever the surface itself slides, plus any
          // short-conversation shift carried on tailMotion, in the exact same rAF tick.
          const totalTail = tailPos - record.surfacePos;
          record.tailPos = totalTail;
          if (Math.abs(totalTail) <= 0.35 && record.motion === null && record.tailMotion === null) {
            clearTailRow(record);
          } else {
            tailRow.style.transform = 'translateY(' + totalTail.toFixed(3) + 'px)';
            // Cover the emergent content, but stop at a following row that is
            // actually on screen; a pending row below the clip cannot be covered.
            const rowRect = tailRow.getBoundingClientRect();
            const clipExtent = Math.max(0, record.column.getBoundingClientRect().bottom - rowRect.bottom);
            const following = nextVisibleRow(tailRow);
            let extent = -totalTail + 2;
            if (following !== null) {
              extent = Math.min(extent, following.getBoundingClientRect().top - rowRect.bottom - 2);
            } else {
              extent = Math.max(record.gutter, extent);
            }
            extent = Math.max(0, Math.min(extent, clipExtent));
            tailRow.style.setProperty('--atelier-tail-guard', (-extent).toFixed(2) + 'px');
            if (!tailRow.hasAttribute('data-session-motion-animating')) {
              tailRow.setAttribute('data-session-motion-animating', '');
            }
            active = true;
          }
        }

        setFloor(record, active && !tailVisible);
        return active;
      };

      const tickMotion = (record) => {
        record.motionFrame = 0;
        if (disposed || !record.column.isConnected) {
          clearGrowthMotion(record);
          return;
        }
        const keepRunning = applyMotionFrame(record, performance.now());
        if (keepRunning) {
          record.motionFrame = requestAnimationFrame(() => tickMotion(record));
        }
      };

      const scheduleMotionFrame = (record) => {
        applyMotionFrame(record, performance.now());
        if ((record.motion !== null || record.tailMotion !== null) && record.motionFrame === 0) {
          record.motionFrame = requestAnimationFrame(() => tickMotion(record));
        }
      };

      const pushSurfaceSpring = (record, delta, now) => {
        if (delta <= 0 || delta > STRUCTURAL_GROWTH_PX) return;
        const current = springSample(record.motion, now);
        const position = current.position + delta;
        if (!Number.isFinite(position) || position <= 0.5) return;
        record.motion = {
          position,
          velocity: current.velocity,
          frequency: effectiveFrequency(delta),
          startedAt: now
        };
      };

      const pushTailSpring = (record, row, delta, now) => {
        if (row === null || Math.abs(delta) <= 0.5 || Math.abs(delta) > STRUCTURAL_GROWTH_PX) return;
        if (record.tailRow !== row) {
          clearTailRow(record);
          record.tailRow = row;
        }
        const current = springSample(record.tailMotion, now);
        const position = current.position + delta;
        if (!Number.isFinite(position) || Math.abs(position) <= 0.5) return;
        record.tailMotion = {
          position,
          velocity: current.velocity,
          frequency: effectiveFrequency(Math.abs(delta)),
          startedAt: now
        };
      };

      const clearMotion = (record) => {
        clearGrowthMotion(record);
      };

      const measure = (record) => {
        const column = record.column;
        const scrollport = scrollportOf(column);
        if (scrollport === null || !column.isConnected) return;
        const now = performance.now();
        const floor = scrollport.scrollHeight - scrollport.clientHeight;
        const prevFloor = record.lastFloor;
        const floorDelta = floor - prevFloor;
        const height = column.offsetHeight;
        const growth = height - record.lastHeight;
        const clientHeight = scrollport.clientHeight;

        const runningRow = record.surface.querySelector('[data-chat-running]');
        const prevTailRow = record.tailRow;
        const prevTailTop = record.lastTailTop;
        const currTailTop = runningRow !== null ? layoutTopInSurface(record, runningRow) : null;

        record.lastFloor = floor;
        record.lastHeight = height;
        record.lastTailTop = currTailTop;

        if (runningRow === null) {
          clearTailRow(record);
        } else if (prevTailRow !== null && prevTailRow !== runningRow) {
          clearTailRow(record);
        }

        if (clientHeight !== record.lastClientHeight) {
          record.lastClientHeight = clientHeight;
          return;
        }
        if (now - record.attachedAt < ATTACH_SETTLE_MS) {
          seedExistingRows(record.surface);
          return;
        }
        const currentlyAtFloor = Math.abs(floor - scrollport.scrollTop) <= FOLLOW_TOLERANCE_PX;
        if (column.closest('[data-chat-following-tail]') === null) {
          record.wasAtFloor = false;
          return;
        }
        /* DSH owns layout movement while its own fold batch disables anchoring. */
        if (scrollport.style.overflowAnchor === 'none') {
          record.wasAtFloor = false;
          return;
        }
        if (growth <= 0) {
          record.wasAtFloor = currentlyAtFloor;
          return;
        }
        /* Structural swaps (session switch / history paging) pass without row reveal or spring. */
        if (growth > STRUCTURAL_GROWTH_PX) {
          seedExistingRows(record.surface);
          record.wasAtFloor = currentlyAtFloor;
          return;
        }
        if (prefersReducedMotion() || motionHeld()) {
          record.wasAtFloor = currentlyAtFloor;
          return;
        }

        const grewAtFloor = record.wasAtFloor;
        record.wasAtFloor = currentlyAtFloor;

        /*
         * Unified long / short / threshold-crossing follow:
         * - When scrollable range grew (floorDelta > 0): push floorDelta onto surface
         *   (capped by growth), and keep runningRow anchored via -surfacePos.
         * - For any un-scrolled shift of runningRow (short conversation where floor === 0,
         *   or the un-scrolled portion when crossing from floor === 0 to floor > 0):
         *   feed the exact shift into tailMotion so runningRow glides down smoothly instead
         *   of snapping or restarting per-chunk CSS animations.
         */
        const delta = floorDelta > 0 && (grewAtFloor || currentlyAtFloor)
          ? Math.min(floorDelta, growth)
          : 0;
        if (delta > 0) {
          pushSurfaceSpring(record, delta, now);
          if (runningRow !== null) record.tailRow = runningRow;
        }

        if (runningRow !== null && prevTailTop !== null && currTailTop !== null) {
          const layoutShift = currTailTop - prevTailTop;
          const unScrolledShift = layoutShift - delta;
          if (floor <= 0 && layoutShift > 0.5) {
            pushTailSpring(record, runningRow, -layoutShift, now);
          } else if (prevFloor <= 0 && floor > 0 && unScrolledShift > 0.5) {
            pushTailSpring(record, runningRow, -unScrolledShift, now);
          }
        }

        if (record.motion !== null || record.tailMotion !== null) {
          scheduleMotionFrame(record);
        }
      };

      /** Hold the tail on its floor while a reader-initiated open owns the layout. */
      const pinFloor = (record) => {
        if (!floorPinned()) return;
        const port = record.scrollport;
        const floor = port.scrollHeight - port.clientHeight;
        if (Math.abs(floor - port.scrollTop) > 1) port.scrollTop = floor;
      };

      const attachSubFlows = () => {
        if (disposed) return;
        for (const el of document.querySelectorAll('[data-step-process-content], [data-subcalls]')) {
          if (observedSubFlows.has(el) || !el.isConnected) continue;
          seedExistingRows(el);
          const subAttachedAt = performance.now();
          const subObserver = new MutationObserver((mutations) => {
            if (disposed || performance.now() - subAttachedAt < 120) {
              seedExistingRows(el);
              return;
            }
            for (const m of mutations) {
              if (m.type !== 'childList' || m.addedNodes.length === 0) continue;
              const added = [];
              for (const node of m.addedNodes) {
                if (isRevealCandidate(node)) added.push(node);
              }
              if (added.length >= 4) {
                for (const node of added) revealedRows.add(node);
                continue;
              }
              for (const node of added) handleAddedRow(node, true);
            }
          });
          subObserver.observe(el, { childList: true });
          observedSubFlows.set(el, subObserver);
        }
        for (const [el, obs] of Array.from(observedSubFlows.entries())) {
          if (!el.isConnected) {
            obs.disconnect();
            observedSubFlows.delete(el);
          }
        }
      };

      const attach = (column) => {
        if (records.has(column)) return;
        const scrollport = scrollportOf(column);
        if (scrollport === null) return;
        const surface = surfaceOf(column) ?? column;
        const clipped = surface !== column;
        const gutter = clipped ? clipColumn(column, scrollport) : 0;
        if (getComputedStyle(column).position === 'static') {
          column.style.position = 'relative';
          column.setAttribute('data-session-motion-positioned', '');
        }
        seedExistingRows(surface);
        const initialRunning = surface.querySelector('[data-chat-running]');
        const record = {
          column,
          surface,
          scrollport,
          clipped,
          gutter,
          lastFloor: scrollport.scrollHeight - scrollport.clientHeight,
          lastHeight: column.offsetHeight,
          lastClientHeight: scrollport.clientHeight,
          attachedAt: performance.now(),
          observer: null,
          rowObserver: null,
          onScroll: null,
          motion: null,
          surfacePos: 0,
          tailRow: initialRunning,
          tailMotion: null,
          tailPos: 0,
          lastTailTop: null,
          floorActive: false,
          motionFrame: 0,
          wasAtFloor: Math.abs(scrollport.scrollHeight - scrollport.clientHeight - scrollport.scrollTop) <= FOLLOW_TOLERANCE_PX
        };
        if (initialRunning !== null) {
          record.lastTailTop = layoutTopInSurface(record, initialRunning);
        }
        records.set(column, record);
        column.setAttribute('data-session-motion-tracking', '');
        record.observer = new ResizeObserver(() => {
          if (!disposed) measure(record);
        });
        record.observer.observe(column);
        record.rowObserver = new MutationObserver((mutations) => {
          if (disposed) return;
          if (performance.now() - record.attachedAt < ATTACH_SETTLE_MS) {
            seedExistingRows(surface);
            return;
          }
          if (scrollport.style.overflowAnchor === 'none') {
            seedExistingRows(surface);
            return;
          }
          for (const m of mutations) {
            if (m.type !== 'childList' || m.addedNodes.length === 0) continue;
            const added = [];
            for (const node of m.addedNodes) {
              if (isRevealCandidate(node)) added.push(node);
            }
            if (added.length >= 4) {
              for (const node of added) revealedRows.add(node);
              continue;
            }
            for (const node of added) handleAddedRow(node, false);
          }
        });
        record.rowObserver.observe(surface, { childList: true });
        record.onScroll = () => {
          pinFloor(record);
          const port = record.scrollport;
          record.wasAtFloor = Math.abs(port.scrollHeight - port.clientHeight - port.scrollTop) <= FOLLOW_TOLERANCE_PX;
        };
        scrollport.addEventListener('scroll', record.onScroll, { passive: true });
      };

      const detach = (record) => {
        records.delete(record.column);
        if (record.observer !== null) record.observer.disconnect();
        if (record.rowObserver !== null) record.rowObserver.disconnect();
        if (record.onScroll !== null) record.scrollport.removeEventListener('scroll', record.onScroll);
        record.column.removeAttribute('data-session-motion-tracking');
        clearMotion(record);
        if (record.clipped) {
          unclipColumn(record.column);
        } else if (record.column.hasAttribute('data-session-motion-positioned')) {
          record.column.style.position = '';
          record.column.removeAttribute('data-session-motion-positioned');
        }
      };

      const scan = () => {
        scanScheduled = false;
        if (disposed) return;
        for (const column of document.querySelectorAll('[data-chat-flow]')) {
          if (isTranscriptColumn(column)) attach(column);
        }
        for (const record of Array.from(records.values())) {
          if (!record.column.isConnected) detach(record);
        }
        attachSubFlows();
      };

      const scheduleScan = () => {
        if (scanScheduled) return;
        scanScheduled = true;
        scanFrame = requestAnimationFrame(scan);
      };

      const interrupt = () => {
        releaseFloorPin();
        holdMotion(GESTURE_COOLDOWN_MS);
        for (const record of records.values()) clearMotion(record);
      };
      const onWheel = () => interrupt();
      const onTouchStart = () => interrupt();
      const onPointerDown = () => interrupt();
      const onKeyDown = (event) => {
        if (SCROLL_KEYS.has(event.key)) interrupt();
      };

      document.addEventListener('wheel', onWheel, { capture: true, passive: true });
      document.addEventListener('touchstart', onTouchStart, { capture: true, passive: true });
      document.addEventListener('pointerdown', onPointerDown, { capture: true, passive: true });
      document.addEventListener('keydown', onKeyDown, true);

      const observer = new MutationObserver((records_) => {
        for (const record of records_) {
          if (record.type === 'childList' && record.addedNodes.length > 0) {
            scheduleScan();
            return;
          }
        }
      });
      observer.observe(document.body, { subtree: true, childList: true });
      scan();

      return () => {
        disposed = true;
        observer.disconnect();
        document.removeEventListener('wheel', onWheel, { capture: true });
        document.removeEventListener('touchstart', onTouchStart, { capture: true });
        document.removeEventListener('pointerdown', onPointerDown, { capture: true });
        document.removeEventListener('keydown', onKeyDown, true);
        if (scanFrame !== 0) cancelAnimationFrame(scanFrame);
        if (pendingRowObserver !== null) pendingRowObserver.disconnect();
        pendingRows.clear();
        for (const obs of observedSubFlows.values()) obs.disconnect();
        observedSubFlows.clear();
        for (const record of Array.from(records.values())) detach(record);
        records.clear();
      };
    }

    /**
     * Motion: the reasoning viewport slot, the streaming follow and the
     * disclosure animation. Gated on `slots` alone, so it activates wherever
     * the Conversation slot host exists, even if nothing else here does.
     *
     * @param ctx - Client root; the body runs on the context `ctx.inject` hands it.
     */
    function applyMotion(ctx) {
      ctx.inject(['slots'], (scoped) => {
        scoped.effect(() => {
          const style = document.createElement('style');
          style.dataset.plugin = PLUGIN_ID;
          style.textContent = MOTION_CSS;
          document.head.append(style);
          return () => style.remove();
        }, 'atelier motion: global styles');

        scoped.slots.inject('conversation.chat.reasoning.body', () =>
          scoped.slots.register(
            { name: 'conversation.chat.reasoning.body', priority: 50 },
            ReasoningViewport
          )
        );

        // The assistant body has no host slot of its own: the paced reveal wraps
        // the shared MarkdownText primitive instead (installPacedAssistantMarkdown).
        scoped.effect(installPacedAssistantMarkdown, 'atelier motion: paced assistant markdown');

        scoped.effect(installReasoningDisclosure, 'atelier motion: reasoning disclosure');
        scoped.effect(installDisclosureMotion, 'atelier motion: disclosure motion');
        scoped.effect(installTranscriptMotion, 'atelier motion: transcript motion');
      });
    }

    /* ---------------------------------------------------------------------- *
     * Section 2: aside — Atelier's presentation over the shipped sidebar chat.
     *
     * The official subagent package owns the durable `subagentchat` resource
     * and retains its Session reference, for both root Sessions dragged into
     * the right Sidebar and subagent conversations. Atelier registers an
     * extension tab type for that kind, so it draws the active body, title and
     * guide entry; the official builtin definition stays registered and resumes
     * when this bundle stops. Atelier's active body hosts its own embedded
     * conversation presentation through the shared Conversation factory, and
     * shadows the official `subagent.session-drop` overlay with its own tinted
     * landing surfaces and drop card, measured on the official pane rectangles.
     *
     * The old `sessionaside` address is read-only compatibility for tabs saved
     * by earlier Atelier releases. Nothing new is opened through it.
     * ---------------------------------------------------------------------- */

    /** Official Sidebar chat implementation and resource identity. */
    const OFFICIAL_CHAT_TYPE_ID = '@deepseek-ai/dsh-client-ui-subagent';
    const OFFICIAL_CHAT_KIND = 'subagentchat';
    const OFFICIAL_CHAT_ADDRESS_PREFIX = 'dsh-resource://subagentchat/session/';
    /** Atelier's own child seat inside the active body; it uses the shared Conversation factory. */
    const REPLACEMENT_CONVERSATION_SLOT = 'atelier.sidebarChat.conversation';
    /** Separate Conversation seat for the body shadowing the official type id. */
    const OFFICIAL_BODY_CONVERSATION_SLOT = 'atelier.sidebarChat.officialBody.conversation';
    const OFFICIAL_SESSION_DRAG_TYPE = 'application/x-dsh-session';
    const OFFICIAL_DROP_ZONE_ID = 'subagent.session-drop';
    /** Atelier's replacements occupy official cells at a stronger shadow priority (lowest renders). */
    const OFFICIAL_REPLACEMENT_PRIORITY = -10;

    /** Atelier's active implementation identity for the official kind. */
    const TAB_TYPE_ID = 'dsh-atelier/session';
    /** Legacy Atelier kind and address, retained for layouts saved before this replacement. */
    const LEGACY_TAB_TYPE_ID = 'dsh-atelier/session-legacy';
    const LEGACY_TAB_KIND = 'sessionaside';
    const LEGACY_RESOURCE_PROTOCOL = 'sessionaside';
    const LEGACY_ADDRESS_PREFIX = `dsh-resource://${LEGACY_RESOURCE_PROTOCOL}/session/`;
    const LEGACY_CONVERSATION_SLOT = 'sessionaside.conversation';
    const ASIDE_LOCALE_NS = 'sessionAside';
    const RETAIN_SOURCE = 'sessionAside';

    /** A session catalog row carries its identity in `data-row-key`. */
    const ROW_KEY_PREFIX = 'session:';
    const ROW_SELECTOR = '[data-row-key^="session:"]';
    /** Retention source the Conversation filling the main column counts under. */
    const MAIN_VIEW_SOURCE = 'mainView';

    /** Whether one catalog row (or retain-info snapshot) is the session the main column draws. */
    const mainViewSelector = (holder) => ((holder?.retainedBy?.[MAIN_VIEW_SOURCE] ?? 0) > 0);

    const ASIDE_ZH = {
      'menu.openAside': '在侧边栏打开',
      'drop.label': '在侧边栏打开',
      'newSession.label': '新建会话',
      'newSession.description': '在当前工作区开启一个新会话',
      'tab.titleFallback': '会话'
    };
    const ASIDE_EN = {
      'menu.openAside': 'Open in sidebar',
      'drop.label': 'Open in sidebar',
      'newSession.label': 'New session',
      'newSession.description': 'Start a new session in this workspace',
      'tab.titleFallback': 'Session'
    };

    const ASIDE_CSS = `
[data-session-aside-tab] {
  display: flex;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
}
[data-session-aside-dropzone] {
  --aside-guide-accent: var(--dsw-alias-state-business-primary);
  position: fixed;
  z-index: 2147483000;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  border: 1.5px dashed var(--aside-guide-accent);
  border-radius: 12px;
  background: color-mix(in oklab, var(--aside-guide-accent) 12%, color-mix(in oklab, var(--dsw-alias-bg-base) 72%, transparent));
  pointer-events: auto;
  transition: background-color 120ms ease, border-color 120ms ease;
}
[data-session-aside-dropzone][data-quiet]:not([data-over]) {
  border-color: transparent;
  background: transparent;
}
[data-session-aside-dropzone][data-quiet]:not([data-over]) [data-session-aside-dropcard] {
  visibility: hidden;
}
[data-session-aside-dropzone][data-over] {
  border-style: solid;
  border-width: 2px;
  background: color-mix(in oklab, var(--aside-guide-accent) 18%, color-mix(in oklab, var(--dsw-alias-bg-base) 76%, transparent));
}
[data-session-aside-dropzone][data-floating] {
  border: 0;
  border-radius: 0;
  background: none;
}
[data-session-aside-dropzone][data-floating]::before {
  content: '';
  position: absolute;
  inset: 0;
  border: 1.5px dashed var(--aside-guide-accent);
  border-left-width: 0;
  border-radius: 0 12px 12px 0;
  background: color-mix(in oklab, var(--aside-guide-accent) 12%, color-mix(in oklab, var(--dsw-alias-bg-base) 72%, transparent));
  -webkit-mask-image: linear-gradient(to right, rgb(0 0 0 / 0) 0%, rgb(0 0 0 / 0.35) 12%, rgb(0 0 0 / 1) 38%);
  mask-image: linear-gradient(to right, rgb(0 0 0 / 0) 0%, rgb(0 0 0 / 0.35) 12%, rgb(0 0 0 / 1) 38%);
  pointer-events: none;
  transition: background-color 120ms ease, border-color 120ms ease;
}
[data-session-aside-dropzone][data-floating][data-over]::before {
  border-style: solid;
  border-width: 2px;
  border-left-width: 0;
  background: color-mix(in oklab, var(--aside-guide-accent) 18%, color-mix(in oklab, var(--dsw-alias-bg-base) 76%, transparent));
}
[data-session-aside-dropcard] {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  padding: 14px 18px;
  border: 1px solid color-mix(in oklab, var(--aside-guide-accent) 32%, transparent);
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-1);
  box-shadow: 0 4px 14px rgb(0 0 0 / 0.12);
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 20px;
  text-align: center;
  transition: border-color 120ms ease, color 120ms ease;
}
[data-session-aside-dropzone][data-over] [data-session-aside-dropcard] {
  border-color: color-mix(in oklab, var(--aside-guide-accent) 60%, transparent);
}
[data-session-aside-dropzone-glyph] {
  display: flex;
  color: var(--aside-guide-accent);
}
[data-session-aside-dropzone-label] {
  font-weight: 500;
}
@media (prefers-reduced-motion: reduce) {
  [data-session-aside-dropzone],
  [data-session-aside-dropcard],
  [data-session-aside-dropzone][data-floating]::before { transition: none; }
}
`;

    /** Static artwork for the replacement drop surface: one panel docking beside another. */
    const DROP_GLYPH =
      '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<rect x="2.75" y="5.5" width="18.5" height="13" rx="3" stroke="currentColor" stroke-width="1.5"/>' +
      '<path d="M13.75 6.25v11.5" stroke="currentColor" stroke-width="1.5"/>' +
      '<rect x="15.25" y="7.75" width="4" height="8.5" rx="1.75" fill="currentColor"/>' +
      '</svg>';

    /** Guide capsule order: after the shipped files (10), terminal (20) and browser (30) entries. */
    const GUIDE_ENTRY_ORDER = 40;

    /** Original drop-surface fit rules: a narrow edge guide, else a measurable dock. */
    const COLLAPSED_DROP_WIDTH = 'min(340px, 32vw)';
    const VISIBLE_PANEL_MIN_HEIGHT = 120;
    const MEASURABLE_DOCK_MIN_WIDTH = 140;
    const MEASURABLE_DOCK_MIN_HEIGHT = 160;

    /** Canonical official address for one root Session opened in the right Sidebar. */
    function sidebarChatAddress(sessionId) {
      return `${OFFICIAL_CHAT_ADDRESS_PREFIX}${encodeURIComponent(sessionId)}`;
    }

    /**
     * Parse one official Sidebar chat address. The query-bearing form is a
     * durable subagent address, owned and resolved by the official resource
     * provider; Atelier only needs its identity for title and routing checks.
     */
    function parseOfficialSidebarChatAddress(value) {
      let url;
      try {
        url = new URL(value);
      } catch (_invalidUrl) {
        return undefined;
      }
      if (url.protocol !== 'dsh-resource:' || url.hostname.toLowerCase() !== 'subagentchat') return undefined;
      const parts = url.pathname.split('/').filter(Boolean);
      if (parts.length !== 2 || parts[0] !== 'session') return undefined;
      let sessionId;
      try {
        sessionId = decodeURIComponent(parts[1]);
      } catch (_invalidEncoding) {
        return undefined;
      }
      if (url.search === '') return { sessionId };
      const parentSessionId = url.searchParams.get('parent');
      const mode = url.searchParams.get('mode');
      if (parentSessionId === null || parentSessionId === ''
        || (mode !== 'one-shot' && mode !== 'continuable' && mode !== 'unknown')) return undefined;
      return { sessionId, parentSessionId, mode };
    }

    /** Legacy Atelier resource address parser, used only to revive old saved tabs. */
    function parseLegacySidebarChatAddress(value) {
      let url;
      try {
        url = new URL(value);
      } catch (_invalidUrl) {
        return undefined;
      }
      if (url.protocol !== 'dsh-resource:' || url.hostname.toLowerCase() !== LEGACY_RESOURCE_PROTOCOL) return undefined;
      const parts = url.pathname.split('/').filter(Boolean);
      if (parts.length !== 2 || parts[0] !== 'session') return undefined;
      try {
        return decodeURIComponent(parts[1]);
      } catch (_invalidEncoding) {
        return undefined;
      }
    }

    /** Session id of the session the main column is drawing right now, when the catalog knows it. */
    function isSessionOnScreen(sessions, sessionId) {
      return mainViewSelector(sessions.list.getSnapshot().byId[sessionId]);
    }

    /** Session id a row element stands for. */
    function rowSessionId(row) {
      const key = row.getAttribute('data-row-key');
      return key === null ? undefined : key.slice(ROW_KEY_PREFIX.length) || undefined;
    }

    function waitForAbort(signal) {
      if (signal.aborted) return Promise.resolve();
      return new Promise((resolve) => {
        signal.addEventListener('abort', () => { resolve(); }, { once: true });
      });
    }

    /** Legacy resource owner, retained so tabs saved by earlier releases keep their Session reference. */
    function legacySidebarChatResourceProvider(sessions) {
      return {
        protocol: LEGACY_RESOURCE_PROTOCOL,
        async *open(resourceAddress, { signal }) {
          const sessionId = parseLegacySidebarChatAddress(resourceAddress);
          if (sessionId === undefined) {
            throw new Error(`${PLUGIN_ID}: invalid resource address "${resourceAddress}"`);
          }
          if (signal.aborted) return;
          const reference = sessions.retain(sessionId, { source: RETAIN_SOURCE, signal });
          try {
            yield { ok: true, value: { sessionId, reference } };
            await waitForAbort(signal);
          } finally {
            reference.release();
          }
        }
      };
    }

    /**
     * Open one Session using the official resource owner and tab kind. A root
     * Session carries no query; subagent addresses are opened by the official UI.
     */
    function openSessionAside(ctx, sessionId) {
      try {
        ctx.sidebarRight.openResource(sidebarChatAddress(sessionId), { kind: OFFICIAL_CHAT_KIND });
      } catch (error) {
        console.warn(`${PLUGIN_ID}: cannot open a session in the sidebar`, error);
      }
    }

    /** Fixed Chat selection used by an embedded Conversation occurrence. */
    function FixedChatConversationView(props) {
      return h(React.Fragment, null, props.renderSlot('conversation.session', { view: 'chat' }));
    }

    /**
     * Render the shared Conversation content for one explicitly provided
     * Session in Atelier's own body. It keeps the official contract, including
     * promoting a blank Workspace to the main Session for subagent tabs.
     */
    function SidebarChatConversation({
      sessionId, useSession, useConversation, useSessions, renderFactorySlot, openWorkspace
    }) {
      const session = useSession((value) => value);
      const conversation = useConversation((value) => value);
      const active = conversation.activeTargets.size > 0
        || (!session.blank && !session.awaitingFirstTurn)
        || session.running;
      const shellPhase = active ? 'active' : session.promptAttempted ? 'engaging' : 'blank';
      const summaryBlank = useSessions((state) => state.byId[sessionId]?.blank);
      const settling = shellPhase === 'blank' && session.openState === 'loading' && summaryBlank !== true;
      const hero = shellPhase === 'blank' && (session.openState === 'open' || summaryBlank === true);
      const phase = settling ? 'settling' : hero ? 'hero' : 'active';
      return renderFactorySlot('conversation.content', {
        variant: 'embedded',
        phase,
        hero,
        onWorkspaceSelected: openWorkspace
      }, { slots: { views: FixedChatConversationView } });
    }

    /** Shared body for the official kind and its legacy address; the resource supplies the retained reference. */
    function SidebarChatBody({
      useResource, useTabInfo, SessionProvider, renderSlot, seedAside, conversationSlot, parseAddress, marker
    }) {
      const { tab } = useTabInfo();
      const target = parseAddress(tab.contentId);
      const resource = useResource(tab.contentId);
      React.useLayoutEffect(() => {
        if (target !== undefined) return;
        seedAside(tab.actions);
      }, []);
      if (target === undefined) return null;
      return h('div', { 'data-session-aside-tab': '', [marker]: '' },
        resource.value === undefined
          ? null
          : h(SessionProvider, { session: resource.value.reference }, renderSlot(conversationSlot, {})));
    }

    /** Atelier's active official-kind body. */
    function SidebarChatTab(props) {
      return h(SidebarChatBody, {
        ...props,
        parseAddress: parseOfficialSidebarChatAddress,
        marker: 'data-session-aside-official'
      });
    }

    /** Legacy body: only an old saved address or seeding placeholder reaches it. */
    function LegacySidebarChatTab(props) {
      return h(SidebarChatBody, {
        ...props,
        parseAddress: parseLegacySidebarChatAddress,
        marker: 'data-session-aside-legacy',
        conversationSlot: LEGACY_CONVERSATION_SLOT
      });
    }

    /** Shared title precedence; only the official kind has subagent labels and a New-session fallback. */
    function SidebarChatTitleBody({ useTabInfo, useSessions, t, parseAddress, preferSubagentLabel }) {
      const { tab } = useTabInfo();
      const target = parseAddress(tab.contentId);
      const sessionId = typeof target === 'string' ? target : target?.sessionId;
      const summary = useSessions((state) => (sessionId === undefined ? undefined : state.byId[sessionId]));
      if (sessionId === undefined) return t('tab.titleFallback');
      if (preferSubagentLabel) {
        const label = summary?.projectionValues?.subagent?.label;
        if (typeof label === 'string' && label !== '') return label;
      }
      if (typeof summary?.displayTitle === 'string' && summary.displayTitle !== '') return summary.displayTitle;
      if (!preferSubagentLabel) return sessionId;
      return summary === undefined ? sessionId : t('newSession.label');
    }

    /** Live chip text for both a root Session and a subagent, following the official title precedence. */
    function SidebarChatTitle(props) {
      return h(SidebarChatTitleBody, { ...props, parseAddress: parseOfficialSidebarChatAddress, preferSubagentLabel: true });
    }

    /** Legacy live chip text for an Atelier address saved by an earlier release. */
    function LegacySidebarChatTitle(props) {
      return h(SidebarChatTitleBody, {
        ...props,
        parseAddress: parseLegacySidebarChatAddress,
        preferSubagentLabel: false
      });
    }

    /** One row in a Session's "..." menu; absent for the Session already on screen. */
    function OpenAsideMenuItem({ sessionId, useMenuOpenState, useSessionRetainInfo, openAsAside, t }) {
      const [, setMenuOpen] = useMenuOpenState();
      const onScreen = typeof useSessionRetainInfo === 'function'
        ? useSessionRetainInfo(sessionId, mainViewSelector)
        : undefined;
      if (onScreen === true) return null;
      return h(primitives.MenuItemButton, {
        icon: h(primitives.IconCompareSplitOutlineRegular, {}),
        onSelect: () => {
          setMenuOpen(false);
          openAsAside(sessionId);
        }
      }, t('menu.openAside'));
    }

    /**
     * Official dockkit places a host cell per tab (and a placeholder per empty
     * pane) inside the dock layout. Measure that container rather than the
     * first cell: a hidden tab or a narrow first pane must not mask the dock.
     */
    function measuredDockRect(panel) {
      const cell = panel.querySelector('[data-dockkit-host="dock"], [data-dockkit-empty]');
      return cell?.parentElement?.getBoundingClientRect() ?? panel.getBoundingClientRect();
    }

    /**
     * Measure every place the dragged Session can land in the on-screen
     * Session's right Sidebar: each measurable open pane, the measured dock, or
     * the original narrow guide at the right edge. A hidden panel keeps its last
     * open rectangle, so only the measured floor and an open panel may size a target.
     */
    function dropTargets(doc, onScreen) {
      const visible = [...doc.querySelectorAll('[data-sidebar-right-session]')]
        .map((panel) => ({ panel, rect: panel.getBoundingClientRect() }))
        .filter(({ rect }) => rect.height > VISIBLE_PANEL_MIN_HEIGHT);
      const floor = visible[0]?.rect;
      const viewHeight = doc.defaultView?.innerHeight ?? doc.documentElement.clientHeight;
      const top = Math.round(floor?.top ?? 0);
      const bottom = floor === undefined ? 0 : Math.round(viewHeight - floor.bottom) || 0;
      const panel = visible.find(({ panel }) => panel.getAttribute('data-sidebar-right-session') === onScreen
        && panel.hasAttribute('data-sidebar-right-open'))?.panel;
      if (panel !== undefined) {
        const dockRect = measuredDockRect(panel);
        if (dockRect.width >= MEASURABLE_DOCK_MIN_WIDTH && dockRect.height >= MEASURABLE_DOCK_MIN_HEIGHT) {
          // The baseline gate applies to the whole dock. A real split partitions
          // that covered rectangle, including panes narrower than the gate.
          const panes = [...panel.querySelectorAll('[data-dockkit-pane]')]
            .map((pane) => ({ pane, rect: pane.getBoundingClientRect() }));
          if (panes.length > 1 && panes.every(({ rect }) => rect.width > 0 && rect.height > 0)) {
            return panes.map(({ pane, rect }) => ({
              paneId: pane.getAttribute('data-dockkit-pane'),
              style: {
                left: Math.round(rect.left),
                top: Math.round(rect.top),
                width: Math.round(rect.width),
                height: Math.round(rect.height)
              }
            }));
          }
          // One pane, or a split with an unmeasurable member: keep the whole
          // measured dock as one target so no part of it is left uncovered.
          return [{
            floating: false,
            style: { left: Math.round(dockRect.left), top, width: Math.round(dockRect.width), bottom }
          }];
        }
      }
      return [{ floating: true, style: { top, right: 0, bottom, width: COLLAPSED_DROP_WIDTH } }];
    }

    /**
     * Track Session rows dragged from the left list while another Session is on
     * screen. The row publishes the official `application/x-dsh-session` MIME;
     * this store feeds Atelier's replacement overlay.
     */
    function trackSessionDrags(doc, mounted) {
      let current;
      const listeners = new Set();
      const publish = (next) => {
        if (next === current) return;
        current = next;
        for (const listener of listeners) listener();
      };
      // The row's React handler has set the drag data by the time dragstart bubbles here.
      const start = (event) => {
        const id = event.dataTransfer?.getData(OFFICIAL_SESSION_DRAG_TYPE);
        const onScreen = mounted();
        if (id === undefined || id === '' || onScreen === undefined || onScreen === id) {
          publish(undefined);
          return;
        }
        publish({ sessionId: id, targets: dropTargets(doc, onScreen) });
      };
      const end = () => { publish(undefined); };
      // A source row unmounted mid-drag fires dragend on a detached node; the first
      // button-free mouse move after the drag clears the zone instead.
      const move = (event) => { if (event.buttons === 0) end(); };
      doc.addEventListener('dragstart', start);
      doc.addEventListener('dragend', end);
      doc.addEventListener('drop', end);
      doc.addEventListener('mousemove', move);
      return {
        source: {
          getSnapshot: () => current,
          subscribe: (listener) => {
            listeners.add(listener);
            return () => { listeners.delete(listener); };
          }
        },
        dispose: () => {
          doc.removeEventListener('dragstart', start);
          doc.removeEventListener('dragend', end);
          doc.removeEventListener('drop', end);
          doc.removeEventListener('mousemove', move);
        }
      };
    }

    /**
     * Atelier's own Session drop target: one tinted landing surface per
     * rectangle. Several targets stay quiet until pointed at, so the solid
     * card names only the pane a release will fill.
     */
    function SessionDropOverlay({ useSessionDrag, openAside, t, useDocumentPortal }) {
      const Portal = useDocumentPortal();
      const drag = useSessionDrag((value) => value);
      if (drag === undefined) return null;
      const quiet = drag.targets.length > 1;
      const accept = (event, pointed) => {
        event.preventDefault();
        event.stopPropagation();
        if (event.dataTransfer != null) event.dataTransfer.dropEffect = 'move';
        if (pointed) event.currentTarget.setAttribute('data-over', '');
      };
      const clear = (event) => { event.currentTarget.removeAttribute('data-over'); };
      return h(Portal, null, drag.targets.map((target) => h('div', {
        key: `${drag.sessionId}:${target.paneId ?? ''}`,
        'data-session-aside-dropzone': '',
        'data-quiet': quiet || undefined,
        'data-floating': target.floating || undefined,
        style: target.style,
        onDragEnter: (event) => accept(event, true),
        onDragOver: (event) => accept(event, true),
        onDragLeave: (event) => {
          const next = event.relatedTarget;
          if (!(next instanceof Node) || !event.currentTarget.contains(next)) clear(event);
        },
        onDrop: (event) => {
          accept(event, false);
          clear(event);
          openAside(drag.sessionId, target.paneId);
        }
      }, h('div', { 'data-session-aside-dropcard': '' },
        h('span', {
          'data-session-aside-dropzone-glyph': '',
          dangerouslySetInnerHTML: { __html: DROP_GLYPH }
        }),
        h('span', { 'data-session-aside-dropzone-label': '' }, t('drop.label'))))));
    }

    /**
     * The Workspace a new aside Session belongs to: the on-screen Session's
     * first, then the right Sidebar's when the main column shows none.
     */
    function asideWorkspaceId(ctx) {
      const byId = ctx.sessions.list.getSnapshot().byId;
      const onScreen = Object.values(byId).find((session) => mainViewSelector(session));
      const aside = ctx.sidebarRight.mounted.getSnapshot();
      const cwd = onScreen !== undefined ? onScreen.cwd : byId[aside]?.cwd;
      if (typeof cwd !== 'string') return undefined;
      const items = ctx.workspaces.list.getSnapshot().items;
      const workspace = items.find((item) => item.path === cwd);
      return workspace === undefined ? undefined : workspace.workspaceId;
    }

    /**
     * Start the Session the guide capsule asks for: reuse the Workspace's blank,
     * then replace the seeding page with the official Sidebar chat address.
     */
    function seedAsideSession(ctx, actions) {
      const workspaceId = asideWorkspaceId(ctx);
      if (workspaceId === undefined) {
        console.warn(`${PLUGIN_ID}: cannot resolve a workspace for a sidebar session`);
        return;
      }
      ctx.uiWorkspace.connectWorkspace(workspaceId).then(
        (sessionId) => {
          actions.openResource(sidebarChatAddress(sessionId), { replaceTab: true });
          try {
            actions.close();
          } catch (error) {
            console.warn(`${PLUGIN_ID}: cannot close the seeding page`, error);
          }
        },
        (error) => { console.warn(`${PLUGIN_ID}: cannot start a session in the sidebar`, error); }
      );
    }

    /** Install the CSS shared by the active and legacy tab bodies. */
    function installAsideStyle() {
      const style = document.createElement('style');
      style.dataset.plugin = PLUGIN_ID;
      style.dataset.atelierAside = '';
      style.textContent = ASIDE_CSS;
      document.head.append(style);
      return () => { style.remove(); };
    }

    /**
     * Register Atelier's implementation for the official Sidebar chat. The
     * extension type wins the kind and contributes the guide; its body and
     * title use Atelier's ids. Atelier also shadows the official type id's
     * body/title cells and the official Conversation and drop cells at a lower
     * slot priority, so the shipped occupants themselves are inactive.
     */
    function registerOfficialSidebarChat(ctx, t) {
      ctx.effect(() => ctx.sidebarRightTabs.register({
        id: TAB_TYPE_ID,
        kind: OFFICIAL_CHAT_KIND,
        patterns: [`${OFFICIAL_CHAT_ADDRESS_PREFIX}**`],
        priority: 'extension',
        canOpen: (address) => parseOfficialSidebarChatAddress(address) !== undefined,
        title: (address) => {
          const target = parseOfficialSidebarChatAddress(address);
          if (target === undefined) return t('tab.titleFallback');
          const summary = ctx.sessions.list.getSnapshot().byId[target.sessionId];
          const label = summary?.projectionValues?.subagent?.label;
          if (typeof label === 'string' && label !== '') return label;
          if (typeof summary?.displayTitle === 'string' && summary.displayTitle !== '') return summary.displayTitle;
          return summary === undefined ? target.sessionId : t('newSession.label');
        },
        guide: [{
          id: 'new',
          order: GUIDE_ENTRY_ORDER,
          title: () => t('newSession.label'),
          description: () => t('newSession.description'),
          icon: primitives.IconNewChatOutlineRegular
        }]
      }), 'atelier aside: official tab takeover');

      const chatInjected = {
        openWorkspace: (workspaceId, adopt) => ctx.uiWorkspace.openWorkspace(workspaceId, adopt)
      };
      ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
        name: 'sidebar.right.pane.tab',
        key: TAB_TYPE_ID,
        inject: () => ({
          seedAside: (actions) => { seedAsideSession(ctx, actions); },
          conversationSlot: REPLACEMENT_CONVERSATION_SLOT
        }),
        children: {
          [REPLACEMENT_CONVERSATION_SLOT]: { kind: 'single', scope: 'session', inject: chatInjected }
        }
      }, SidebarChatTab)), 'atelier aside: official tab body');

      // The registry's extension type wins the kind, but the official type's
      // own body key remains occupied until Atelier shadows that same cell.
      ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
        name: 'sidebar.right.pane.tab',
        key: OFFICIAL_CHAT_TYPE_ID,
        priority: OFFICIAL_REPLACEMENT_PRIORITY,
        inject: () => ({
          seedAside: (actions) => { seedAsideSession(ctx, actions); },
          conversationSlot: OFFICIAL_BODY_CONVERSATION_SLOT
        }),
        children: {
          [OFFICIAL_BODY_CONVERSATION_SLOT]: { kind: 'single', scope: 'session', inject: chatInjected }
        }
      }, SidebarChatTab)), 'atelier aside: shipped tab body takeover');

      ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
        name: 'sidebar.right.pane.tab.title',
        key: TAB_TYPE_ID
      }, SidebarChatTitle)), 'atelier aside: official tab title');

      ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
        name: 'sidebar.right.pane.tab.title',
        key: OFFICIAL_CHAT_TYPE_ID,
        priority: OFFICIAL_REPLACEMENT_PRIORITY
      }, SidebarChatTitle)), 'atelier aside: shipped tab title takeover');

      ctx.effect(() => ctx.slots.inject(REPLACEMENT_CONVERSATION_SLOT, () => ctx.slots.register({
        name: REPLACEMENT_CONVERSATION_SLOT
      }, SidebarChatConversation)), 'atelier aside: official conversation');

      ctx.effect(() => ctx.slots.inject(OFFICIAL_BODY_CONVERSATION_SLOT, () => ctx.slots.register({
        name: OFFICIAL_BODY_CONVERSATION_SLOT
      }, SidebarChatConversation)), 'atelier aside: shipped tab body conversation');

      // Take over the official body's single Conversation cell as well, so a
      // dormant official body can never bring its shipped presentation back.
      ctx.effect(() => ctx.slots.inject('sidebar.chat.conversation', () => ctx.slots.register({
        name: 'sidebar.chat.conversation',
        priority: OFFICIAL_REPLACEMENT_PRIORITY
      }, SidebarChatConversation)), 'atelier aside: shipped conversation takeover');

      ctx.effect(() => {
        const drags = trackSessionDrags(document, () => ctx.sidebarRight.mounted.getSnapshot());
        const dispose = ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: OFFICIAL_DROP_ZONE_ID,
          priority: OFFICIAL_REPLACEMENT_PRIORITY,
          locale: ASIDE_LOCALE_NS,
          inject: () => ({
            hooks: { sessionDrag: drags.source },
            openAside: (sessionId, paneId) => {
              // The on-screen Session can leave between dragstart and drop.
              if (ctx.sidebarRight.mounted.getSnapshot() === undefined) return;
              ctx.sidebarRight.openResource(sidebarChatAddress(sessionId), paneId === undefined
                ? { kind: OFFICIAL_CHAT_KIND, destination: 'sidebar' }
                : { kind: OFFICIAL_CHAT_KIND, paneId });
            }
          })
        }, SessionDropOverlay));
        return () => {
          dispose();
          drags.dispose();
        };
      }, 'atelier aside: official drop target');

      ctx.effect(() => ctx.slots.inject('sidebar.workspaces.session.menu.item', () => ctx.slots.register({
        name: 'sidebar.workspaces.session.menu.item',
        id: 'open-aside',
        order: 350,
        locale: ASIDE_LOCALE_NS,
        inject: () => ({ openAsAside: (sessionId) => openSessionAside(ctx, sessionId) })
      }, OpenAsideMenuItem)), 'atelier aside: session menu entry');
    }

    /**
     * Keep tabs saved by earlier Atelier releases readable. This registers no
     * guide and no menu entry; new Sessions never receive these identities.
     */
    function registerLegacySidebarChat(ctx, t) {
      ctx.effect(() => ctx.resources.register(legacySidebarChatResourceProvider(ctx.sessions)),
        'atelier aside: legacy resources');
      ctx.effect(() => ctx.sidebarRightTabs.register({
        id: LEGACY_TAB_TYPE_ID,
        kind: LEGACY_TAB_KIND,
        patterns: [`${LEGACY_ADDRESS_PREFIX}**`],
        priority: 'extension',
        canOpen: (address) => parseLegacySidebarChatAddress(address) !== undefined,
        title: (address) => {
          const sessionId = parseLegacySidebarChatAddress(address);
          if (sessionId === undefined) return t('tab.titleFallback');
          const summary = ctx.sessions.list.getSnapshot().byId[sessionId];
          const displayTitle = summary?.displayTitle;
          return typeof displayTitle === 'string' && displayTitle !== '' ? displayTitle : sessionId;
        }
      }), 'atelier aside: legacy tab type');

      ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
        name: 'sidebar.right.pane.tab',
        key: LEGACY_TAB_TYPE_ID,
        children: { [LEGACY_CONVERSATION_SLOT]: { kind: 'single', scope: 'session' } },
        inject: () => ({
          seedAside: (actions) => { seedAsideSession(ctx, actions); }
        })
      }, LegacySidebarChatTab)), 'atelier aside: legacy tab body');

      ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
        name: 'sidebar.right.pane.tab.title',
        key: LEGACY_TAB_TYPE_ID
      }, LegacySidebarChatTitle)), 'atelier aside: legacy tab title');

      ctx.effect(() => ctx.slots.inject(LEGACY_CONVERSATION_SLOT, () => ctx.slots.register({
        name: LEGACY_CONVERSATION_SLOT
      }, SidebarChatConversation)), 'atelier aside: legacy conversation');
    }

    /**
     * The official Sidebar chat is the required carrier. Nothing in aside is
     * registered until its builtin type is present, so an older host never gets
     * a takeover without the resource owner behind it.
     */
    function installAsideOverOfficialChat(scope, t) {
      let installed = false;
      let stopWaiting;
      const install = () => {
        if (installed) return;
        const official = scope.sidebarRightTabs.get?.(OFFICIAL_CHAT_KIND);
        if (official?.id !== OFFICIAL_CHAT_TYPE_ID) return;
        installed = true;
        if (typeof stopWaiting === 'function') stopWaiting();
        stopWaiting = undefined;
        registerOfficialSidebarChat(scope, t);
        try {
          registerLegacySidebarChat(scope, t);
        } catch (error) {
          console.warn(`${PLUGIN_ID}: cannot keep legacy sidebar tabs`, error);
        }
      };
      install();
      if (!installed && typeof scope.sidebarRightTabs.subscribe === 'function') {
        stopWaiting = scope.sidebarRightTabs.subscribe(install);
        scope.effect(() => () => {
          if (typeof stopWaiting === 'function') stopWaiting();
          stopWaiting = undefined;
        }, 'atelier aside: waiting for official Sidebar chat');
      }
    }

    /**
     * Aside: Atelier's replacement implementation over the official Sidebar
     * chat. Its outer dependencies stay limited to services the menu, style and
     * registry probe read; the takeover waits for the official type's presence.
     *
     * @param ctx - the Client root context.
     */
    function applyAside(ctx) {
      ctx.inject(['sessions', 'slots', 'locale', 'sidebarRight'], (scoped) => {
        scoped.effect(() => scoped.locale.register(ASIDE_LOCALE_NS, { zh: ASIDE_ZH, en: ASIDE_EN }),
          'atelier aside: dictionaries');
        scoped.effect(() => installAsideStyle(), 'atelier aside: styles');
        const t = scoped.locale.bind(ASIDE_LOCALE_NS);
        scoped.inject(['resources', 'sidebarRightTabs', 'uiWorkspace', 'workspaces'], (scope) => {
          installAsideOverOfficialChat(scope, t);
        });
      });
    }

    /* ---------------------------------------------------------------------- *
     * Section 3: theme — the light/dark appearance switch at the sidebar foot.
     * ---------------------------------------------------------------------- */

    const THEME_LOCALE_NS = 'themeToggle';
    const THEME_STYLE_MARK = 'data-atelier-theme-toggle';
    const THEME_VT_ATTR = 'data-atelier-theme-vt';
    const THEME_WIPE_MS = 520;
    const THEME_WIPE_EASING = 'cubic-bezier(0.4, 0, 0.2, 1)';
    const THEME_HALO_MS = 500;
    const THEME_HALO_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';
    const THEME_RAY_EASE_OUT = 'cubic-bezier(0.34, 1.56, 0.64, 1)';

    const THEME_ZH = {
      'toggle.toDark': '切换到深色外观',
      'toggle.toLight': '切换到浅色外观'
    };
    const THEME_EN = {
      'toggle.toDark': 'Switch to dark appearance',
      'toggle.toLight': 'Switch to light appearance'
    };

    /* Equal-topology 4-cubic paths so the solar disc and lunar crescent morph cleanly. */
    const THEME_SUN_BODY_PATH = 'M10.6 6.99C6.77 8.07 5.51 12.87 8.32 15.68C11.13 18.49 15.93 17.23 17.01 13.4C17.51 11.59 17.01 9.65 15.68 8.32C14.35 6.99 12.41 6.49 10.6 6.99Z';
    const THEME_MOON_BODY_PATH = 'M9.8 3.6C3.47 5.37 1.39 13.31 6.04 17.96C10.69 22.61 18.63 20.53 20.4 14.2C17.41 15.04 14.2 14.2 12 12C9.8 9.8 8.96 6.59 9.8 3.6Z';

    const THEME_GLYPH_SVG =
      '<span class="atelier-theme-toggle__glyph" aria-hidden="true">' +
      '<svg class="atelier-theme-toggle__svg" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<g class="atelier-theme-toggle__rays">' +
      '<g class="atelier-theme-toggle__rays-cardinal">' +
      '<path pathLength="1" d="M12 4.8V2.6"/>' +
      '<path pathLength="1" d="M12 19.2V21.4"/>' +
      '<path pathLength="1" d="M4.8 12H2.6"/>' +
      '<path pathLength="1" d="M19.2 12H21.4"/>' +
      '</g>' +
      '<g class="atelier-theme-toggle__rays-diagonal">' +
      '<path pathLength="1" d="M6.91 6.91L5.35 5.35"/>' +
      '<path pathLength="1" d="M17.09 17.09L18.65 18.65"/>' +
      '<path pathLength="1" d="M6.91 17.09L5.35 18.65"/>' +
      '<path pathLength="1" d="M17.09 6.91L18.65 5.35"/>' +
      '</g>' +
      '</g>' +
      '<path class="atelier-theme-toggle__body" d="' + THEME_SUN_BODY_PATH + '"/>' +
      '<path class="atelier-theme-toggle__spark" d="M17.6 4.4L18.18 5.92L19.7 6.5L18.18 7.08L17.6 8.6L17.02 7.08L15.5 6.5L17.02 5.92Z" fill="currentColor" stroke="none"/>' +
      '</svg>' +
      '</span>';

    /*
     * Sizes and radii follow the sidebar's own icon button: 28px with 8px
     * corners on the expanded column, 36px with 12px corners on the rail. The
     * overlay sits on the account row's right edge; its right inset is measured
     * at runtime so trailing status indicators stay visible.
     */
    const THEME_CSS = `
.atelier-theme-toggle {
  position: absolute;
  z-index: 1;
  top: 50%;
  right: 6px;
  transform: translateY(-50%);
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  margin: 0;
  padding: 0;
  border: none;
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
}
.atelier-theme-toggle__glyph {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
}
.atelier-theme-toggle svg { display: block; width: 16px; height: 16px; overflow: visible; }
@media (hover: hover) {
  .atelier-theme-toggle:hover { background-color: var(--dsw-alias-interactive-bg-hover); }
}
.atelier-theme-toggle:focus-visible {
  outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: -2px;
}
.atelier-theme-toggle__rays,
.atelier-theme-toggle__body,
.atelier-theme-toggle__spark {
  transform-box: view-box;
}
.atelier-theme-toggle__rays,
.atelier-theme-toggle__body {
  transform-origin: 12px 12px;
}
.atelier-theme-toggle__spark {
  transform-origin: 17.6px 6.5px;
}
.atelier-theme-toggle__rays path {
  stroke-dasharray: 1 1;
  stroke-dashoffset: 0;
}
.atelier-theme-toggle[data-scheme='light'] .atelier-theme-toggle__rays {
  opacity: 1;
}
.atelier-theme-toggle[data-scheme='light'] .atelier-theme-toggle__rays path {
  stroke-dashoffset: 0;
}
.atelier-theme-toggle[data-scheme='light'] .atelier-theme-toggle__spark {
  opacity: 0;
  transform: scale(0);
}
.atelier-theme-toggle[data-scheme='dark'] .atelier-theme-toggle__rays {
  opacity: 0;
}
.atelier-theme-toggle[data-scheme='dark'] .atelier-theme-toggle__rays path {
  stroke-dashoffset: 1;
}
.atelier-theme-toggle[data-scheme='dark'] .atelier-theme-toggle__spark {
  opacity: 0.92;
  transform: scale(1);
}
.atelier-theme-toggle[data-placement='rail'] {
  position: static;
  transform: none;
  width: 36px;
  height: 36px;
  margin: 0 0 8px;
  border-radius: var(--dsw-radius-md);
  color: var(--dsw-alias-label-primary);
}
.atelier-theme-toggle[data-placement='rail'] .atelier-theme-toggle__glyph,
.atelier-theme-toggle[data-placement='rail'] svg { width: 18px; height: 18px; }
.atelier-theme-halo {
  position: fixed;
  width: 64px;
  height: 64px;
  margin-left: -32px;
  margin-top: -32px;
  border-radius: 9999px;
  box-sizing: border-box;
  border: 1.5px solid color-mix(in oklab, var(--dsw-alias-label-primary) 34%, transparent);
  box-shadow: 0 0 12px 0 color-mix(in oklab, var(--dsw-alias-brand-primary, var(--dsw-alias-label-primary)) 22%, transparent);
  pointer-events: none;
  z-index: 2147483000;
}
html[${THEME_VT_ATTR}]::view-transition-group(root) {
  z-index: 1;
}
html[${THEME_VT_ATTR}]::view-transition-old(root),
html[${THEME_VT_ATTR}]::view-transition-new(root) {
  animation: none;
  mix-blend-mode: normal;
}
html[${THEME_VT_ATTR}]::view-transition-old(root) {
  z-index: 1;
}
html[${THEME_VT_ATTR}]::view-transition-new(root) {
  z-index: 2;
}
html[${THEME_VT_ATTR}] .atelier-theme-toggle__glyph {
  view-transition-name: atelier-theme-icon;
}
html[${THEME_VT_ATTR}]::view-transition-group(atelier-theme-icon) {
  animation-duration: 0ms;
  z-index: 3;
}
html[${THEME_VT_ATTR}]::view-transition-old(atelier-theme-icon) {
  display: none;
}
html[${THEME_VT_ATTR}]::view-transition-new(atelier-theme-icon) {
  animation: none;
  mix-blend-mode: normal;
}
html[${THEME_VT_ATTR}] .atelier-theme-halo {
  view-transition-name: atelier-theme-halo;
}
html[${THEME_VT_ATTR}]::view-transition-group(atelier-theme-halo) {
  animation-duration: 0ms;
  z-index: 3;
}
html[${THEME_VT_ATTR}]::view-transition-old(atelier-theme-halo) {
  display: none;
}
html[${THEME_VT_ATTR}]::view-transition-new(atelier-theme-halo) {
  animation: none;
  mix-blend-mode: normal;
}
`;

    /**
     * Theme: mount the appearance switch on the sidebar account row (or under the
     * foot on the rail) and keep its glyph and label in step with the scheme.
     * Gated on `theme` and `locale`.
     *
     * @param ctx - the Client root context.
     */
    function applyTheme(ctx) {
      ctx.inject(['theme', 'locale'], (scoped) => {
        const theme = scoped.theme;

        let snapshot = theme.getTheme();
        scoped.effect(() => scoped.on('theme/change', (next) => {
          snapshot = next;
          paint();
        }), 'atelier theme: theme changes');

        scoped.effect(() => scoped.locale.register(THEME_LOCALE_NS, { zh: THEME_ZH, en: THEME_EN }), 'atelier theme: dictionaries');

        const t = scoped.locale.bind(THEME_LOCALE_NS);

        scoped.effect(() => {
          if (document.querySelector('style[' + THEME_STYLE_MARK + ']') !== null) return;
          const style = document.createElement('style');
          style.setAttribute(THEME_STYLE_MARK, '');
          style.textContent = THEME_CSS;
          document.head.appendChild(style);
          return () => style.remove();
        }, 'atelier theme: styles');

        let button = null;
        let bodyPath = null;
        let raysGroup = null;
        let cardinalPaths = [];
        let diagonalPaths = [];
        let sparkPath = null;
        let anchor = null;
        let row = null;
        let trigger = null;
        let observed = null;
        let frame = 0;
        let activeTransition = null;
        let activeAnims = [];
        let activeHalo = null;
        let transitionToken = 0;
        let unsubscribeLocale = () => {};

        function cancelActiveEffects() {
          for (const anim of activeAnims) {
            try {
              anim.cancel();
            } catch {
              /* Already finished or detached. */
            }
          }
          activeAnims = [];
          if (activeHalo !== null) {
            activeHalo.remove();
            activeHalo = null;
          }
        }

        function trackAnim(el, keyframes, options) {
          if (el === null || typeof el.animate !== 'function') return null;
          try {
            const anim = el.animate(keyframes, options);
            activeAnims.push(anim);
            return anim;
          } catch {
            return null;
          }
        }

        function playIconMorph(toDark) {
          if (bodyPath === null || raysGroup === null || sparkPath === null) return;
          if (toDark) {
            trackAnim(
              bodyPath,
              [
                { d: 'path("' + THEME_SUN_BODY_PATH + '")', transform: 'rotate(0deg) scale(1)', offset: 0 },
                { d: 'path("' + THEME_SUN_BODY_PATH + '")', transform: 'rotate(-8deg) scale(0.92)', offset: 0.12 },
                { d: 'path("' + THEME_MOON_BODY_PATH + '")', transform: 'rotate(-16deg) scale(1.04)', offset: 0.72 },
                { d: 'path("' + THEME_MOON_BODY_PATH + '")', transform: 'rotate(0deg) scale(1)', offset: 1 }
              ],
              { duration: THEME_WIPE_MS, easing: THEME_WIPE_EASING, fill: 'none' }
            );
            trackAnim(
              raysGroup,
              [{ transform: 'rotate(0deg)', opacity: 1 }, { transform: 'rotate(-36deg)', opacity: 0 }],
              { duration: 240, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'both' }
            );
            for (const path of diagonalPaths) {
              trackAnim(path, [{ strokeDashoffset: 0 }, { strokeDashoffset: 1 }], {
                duration: 210,
                easing: 'cubic-bezier(0.4, 0, 1, 1)',
                fill: 'both'
              });
            }
            for (const path of cardinalPaths) {
              trackAnim(path, [{ strokeDashoffset: 0 }, { strokeDashoffset: 1 }], {
                duration: 210,
                delay: 35,
                easing: 'cubic-bezier(0.4, 0, 1, 1)',
                fill: 'both'
              });
            }
            trackAnim(
              sparkPath,
              [
                { opacity: 0, transform: 'scale(0) rotate(-45deg)' },
                { opacity: 0.92, transform: 'scale(1.16) rotate(8deg)', offset: 0.75 },
                { opacity: 0.92, transform: 'scale(1) rotate(0deg)', offset: 1 }
              ],
              { duration: 280, delay: 240, easing: THEME_RAY_EASE_OUT, fill: 'backwards' }
            );
            return;
          }

          trackAnim(
            sparkPath,
            [{ opacity: 0.92, transform: 'scale(1) rotate(0deg)' }, { opacity: 0, transform: 'scale(0) rotate(35deg)' }],
            { duration: 150, easing: 'ease-in', fill: 'both' }
          );
          trackAnim(
            bodyPath,
            [
              { d: 'path("' + THEME_MOON_BODY_PATH + '")', transform: 'rotate(0deg) scale(1)', offset: 0 },
              { d: 'path("' + THEME_SUN_BODY_PATH + '")', transform: 'rotate(24deg) scale(1.06)', offset: 0.65 },
              { d: 'path("' + THEME_SUN_BODY_PATH + '")', transform: 'rotate(0deg) scale(1)', offset: 1 }
            ],
            { duration: 480, easing: THEME_WIPE_EASING, fill: 'none' }
          );
          trackAnim(
            raysGroup,
            [{ transform: 'rotate(-36deg)', opacity: 0 }, { transform: 'rotate(0deg)', opacity: 1 }],
            { duration: 380, delay: 140, easing: THEME_WIPE_EASING, fill: 'backwards' }
          );
          for (const path of cardinalPaths) {
            trackAnim(path, [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], {
              duration: 300,
              delay: 160,
              easing: THEME_RAY_EASE_OUT,
              fill: 'backwards'
            });
          }
          for (const path of diagonalPaths) {
            trackAnim(path, [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], {
              duration: 300,
              delay: 215,
              easing: THEME_RAY_EASE_OUT,
              fill: 'backwards'
            });
          }
        }

        function spawnHalo(x, y, retainForTransition = false) {
          const halo = document.createElement('span');
          halo.className = THEME_HALO_CLASS;
          halo.setAttribute('aria-hidden', 'true');
          halo.style.left = x + 'px';
          halo.style.top = y + 'px';
          document.body.appendChild(halo);
          activeHalo = halo;
          const anim = trackAnim(
            halo,
            [
              { transform: 'scale(0.36)', opacity: 0.9, offset: 0 },
              { transform: 'scale(0.88)', opacity: 0.45, offset: 0.45 },
              { transform: 'scale(1.18)', opacity: 0, offset: 1 }
            ],
            { duration: THEME_HALO_MS, easing: THEME_HALO_EASING, fill: 'both' }
          );
          if (anim !== null) {
            const removeHalo = () => {
              if (activeHalo === halo) activeHalo = null;
              halo.remove();
            };
            // An active view transition still references this named element.
            // Keep the finished (transparent) layer until the circular wipe ends.
            if (!retainForTransition) anim.onfinish = removeHalo;
            anim.oncancel = removeHalo;
          } else {
            activeHalo = null;
            halo.remove();
          }
        }

        function toggleThemeWithMotion() {
          const current = theme.getTheme();
          const nextId = current.active.colorScheme === 'dark' ? 'light' : 'dark';
          const toDark = nextId === 'dark';
          const token = ++transitionToken;

          if (activeTransition !== null) {
            try {
              activeTransition.skipTransition();
            } catch {
              /* Already finished or skipped. */
            }
            activeTransition = null;
          }
          cancelActiveEffects();
          document.documentElement.removeAttribute(THEME_VT_ATTR);

          if (prefersReducedMotion() || document.visibilityState === 'hidden') {
            theme.setTheme(nextId);
            return;
          }

          const viewport = window.visualViewport;
          const width = Math.max(window.innerWidth, (viewport?.offsetLeft ?? 0) + (viewport?.width ?? 0));
          const height = Math.max(window.innerHeight, (viewport?.offsetTop ?? 0) + (viewport?.height ?? 0));
          const iconRect = button?.querySelector('.atelier-theme-toggle__svg')?.getBoundingClientRect();
          const rect = iconRect?.width > 0 && iconRect.height > 0 ? iconRect : button?.getBoundingClientRect();
          const x = rect?.width > 0 ? rect.left + rect.width / 2 : width / 2;
          const y = rect?.height > 0 ? rect.top + rect.height / 2 : height / 2;
          // The capture can have fractional CSS dimensions. Round outward and
          // leave a pixel for the antialiased clip edge at the farthest corner.
          const endRadius = Math.ceil(Math.hypot(Math.max(x, width - x), Math.max(y, height - y))) + 1;

          if (typeof document.startViewTransition !== 'function') {
            theme.setTheme(nextId);
            playIconMorph(toDark);
            spawnHalo(x, y);
            return;
          }

          document.documentElement.setAttribute(THEME_VT_ATTR, '');

          let transition;
          try {
            transition = document.startViewTransition(() => {
              theme.setTheme(nextId);
              if (token !== transitionToken || activeTransition !== transition) return;
              playIconMorph(toDark);
              spawnHalo(x, y, true);
            });
          } catch {
            document.documentElement.removeAttribute(THEME_VT_ATTR);
            cancelActiveEffects();
            theme.setTheme(nextId);
            return;
          }

          activeTransition = transition;
          transition.ready.then(() => {
            if (token !== transitionToken || activeTransition !== transition) return;
            try {
              // Chromium's animated px radius can stop short during compositing
              // and jump at handoff. Use the equivalent % of the capture box's
              // normalized diagonal to keep the same geometry and easing.
              const image = getComputedStyle(document.documentElement, '::view-transition-new(root)');
              const imageWidth = parseFloat(image.width) || width;
              const imageHeight = parseFloat(image.height) || height;
              const radiusPercent = 100 * endRadius * Math.SQRT2 / Math.hypot(imageWidth, imageHeight);
              // Chromium rasterizes the View Transition clip origin in device
              // pixels; percentage positions keep the icon-aligned CSS point
              // relative to the captured image at every device scale.
              const centerXPercent = 100 * x / imageWidth;
              const centerYPercent = 100 * y / imageHeight;
              const circle = (radius) => 'circle(' + radius + '% at ' + centerXPercent + '% ' + centerYPercent + '%)';
              const wipe = document.documentElement.animate(
                { clipPath: [circle(0), circle(radiusPercent)] },
                {
                  duration: THEME_WIPE_MS,
                  easing: THEME_WIPE_EASING,
                  pseudoElement: '::view-transition-new(root)',
                  fill: 'both'
                }
              );
              activeAnims.push(wipe);
            } catch {
              /* Pseudo-element animation unsupported; leave native completion. */
            }
          }).catch(() => {});

          transition.finished.finally(() => {
            if (token !== transitionToken) return;
            if (activeTransition === transition) activeTransition = null;
            document.documentElement.removeAttribute(THEME_VT_ATTR);
            cancelActiveEffects();
          });
        }

        /** Repaint the glyph and accessible label for the current scheme. */
        function paint() {
          if (button === null) return;
          const dark = snapshot.active.colorScheme === 'dark';
          const label = t(dark ? 'toggle.toLight' : 'toggle.toDark');
          button.dataset.scheme = dark ? 'dark' : 'light';
          button.setAttribute('aria-label', label);
          button.title = label;
          if (bodyPath !== null) {
            bodyPath.setAttribute('d', dark ? THEME_MOON_BODY_PATH : THEME_SUN_BODY_PATH);
          }
        }

        /** Keep clear of trailing row controls (connection and update status). */
        function place() {
          if (button === null || row === null) return;
          const rowRect = row.getBoundingClientRect();
          let edge = rowRect.right;
          for (const child of row.children) {
            if (child === button || child === anchor || child.contains(trigger)) continue;
            const rect = child.getBoundingClientRect();
            if (rect.width > 0 && rect.right > edge - 64) edge = Math.min(edge, rect.left);
          }
          button.style.right = Math.max(6, rowRect.right - edge + 6) + 'px';
        }

        /** Move the control onto the account row, or under the foot on the rail. */
        function ensure() {
          frame = 0;
          const nextAnchor = document.querySelector('[data-slot="sidebar.settings"]');
          /*
           * The seat's row button opens a popup: a settings dialog in older
           * builds, the account menu in the current one. Match the popup marker
           * instead of one value, and fall back to the row's first button so a
           * later control change cannot silence the mount again.
           */
          const nextTrigger = nextAnchor === null ? null
            : (nextAnchor.querySelector('button[aria-haspopup]') ?? nextAnchor.querySelector('button'));
          if (nextAnchor === null || nextTrigger === null) return;
          let nextRow = nextTrigger;
          while (nextRow.parentElement !== null && nextRow.parentElement !== nextAnchor) nextRow = nextRow.parentElement;
          if (nextRow === nextAnchor) return;

          const wide = nextRow.getBoundingClientRect().width > 80;
          const foot = nextAnchor.parentElement === null ? null : nextAnchor.parentElement.parentElement;
          const host = wide ? nextRow : foot;
          if (host === null) return;

          const changed = anchor !== nextAnchor || row !== nextRow || trigger !== nextTrigger;
          anchor = nextAnchor;
          row = nextRow;
          trigger = nextTrigger;

          if (button === null) {
            button = document.createElement('button');
            button.type = 'button';
            button.className = 'atelier-theme-toggle';
            button.innerHTML = THEME_GLYPH_SVG;
            bodyPath = button.querySelector('.atelier-theme-toggle__body');
            raysGroup = button.querySelector('.atelier-theme-toggle__rays');
            cardinalPaths = Array.from(button.querySelectorAll('.atelier-theme-toggle__rays-cardinal path'));
            diagonalPaths = Array.from(button.querySelectorAll('.atelier-theme-toggle__rays-diagonal path'));
            sparkPath = button.querySelector('.atelier-theme-toggle__spark');
            button.addEventListener('click', toggleThemeWithMotion);
          }

          button.dataset.placement = wide ? 'row' : 'rail';
          if (button.parentElement !== host) host.appendChild(button);
          const pad = wide ? '36px' : '';
          if (trigger.style.paddingRight !== pad) trigger.style.paddingRight = pad;

          if (wide) place();
          if (changed || observed !== nextRow) {
            if (observed !== null) resize.unobserve(observed);
            observed = nextRow;
            resize.observe(nextRow);
          }
          paint();
        }

        const schedule = () => {
          if (frame !== 0) return;
          frame = window.requestAnimationFrame(ensure);
        };

        const resize = new ResizeObserver(schedule);
        const mutations = new MutationObserver((records) => {
          if (records.some(record => [...record.addedNodes, ...record.removedNodes].some(node => !isThemeHalo(node)))) schedule();
        });

        scoped.effect(() => {
          mutations.observe(document.documentElement, { childList: true, subtree: true });
          schedule();
          unsubscribeLocale = scoped.locale.subscribe(paint);
          return () => {
            ++transitionToken;
            if (activeTransition !== null) {
              try {
                activeTransition.skipTransition();
              } catch {
                /* Already finished or skipped. */
              }
              activeTransition = null;
            }
            cancelActiveEffects();
            document.documentElement.removeAttribute(THEME_VT_ATTR);
            mutations.disconnect();
            resize.disconnect();
            unsubscribeLocale();
            if (frame !== 0) window.cancelAnimationFrame(frame);
            frame = 0;
            if (trigger !== null) trigger.style.paddingRight = '';
            if (button !== null) button.remove();
            button = null;
            bodyPath = null;
            raysGroup = null;
            cardinalPaths = [];
            diagonalPaths = [];
            sparkPath = null;
            anchor = null;
            row = null;
            trigger = null;
            observed = null;
          };
        }, 'atelier theme: sidebar control');
      });
    }

    /**
     * Start one feature section, isolating its startup failure: a section that
     * throws is logged under this bundle's name and the others still start.
     *
     * @param ctx - the Client root context.
     * @param label - section name used in the log line.
     * @param enabled - the section's switch from `readFeatureSwitches`.
     * @param start - the section's own apply function.
     */
    function startSection(ctx, label, enabled, start) {
      if (!enabled) return;
      try {
        start(ctx);
      } catch (error) {
        console.error(`${PLUGIN_ID}: the ${label} feature failed to start`, error);
      }
    }

    return {
      name: ROW_NAME,
      /**
       * No hard dependency: the bundle activates at once, and every section gates
       * itself with its own `ctx.inject` list, so a missing service costs that one
       * feature instead of the whole bundle.
       */
      inject: [],
      apply(ctx) {
        const features = readFeatureSwitches(ctx);
        startSection(ctx, 'motion', features.motion, applyMotion);
        startSection(ctx, 'aside', features.aside, applyAside);
        startSection(ctx, 'theme', features.theme, applyTheme);
      }
    };
  }
});
