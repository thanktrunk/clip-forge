// Scene runtime. The renderer injects window.CLIP / LANG / FORMAT / BASE, then calls
// window.render(t) once per frame. Everything is a pure function of t, so frames are deterministic.
(() => {
  const C = window.CLIP;
  const LANG = window.LANG || 'en';
  const FORMAT = window.FORMAT || 'vertical';
  const BASE = window.BASE || location.href;
  const SIZES = { vertical: [1080, 1920], square: [1080, 1080], landscape: [1920, 1080] };
  const [W, H] = SIZES[FORMAT];
  const B = 60 / C.bpm;

  const tr = v => (v && typeof v === 'object' && !Array.isArray(v) ? v[LANG] ?? v.en ?? Object.values(v)[0] : v) ?? '';
  const asset = p => new URL(String(p).replaceAll('{lang}', LANG), BASE).href;
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const prog = (t, a, b) => clamp((t - a) / (b - a));
  const easeOut = x => 1 - Math.pow(1 - x, 3);
  const easeInOut = x => (x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
  const back = x => { const c = 1.70158; return 1 + (c + 1) * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2); };
  const win = (t, a, b, d = .45) => Math.min(prog(t, a, a + d), 1 - prog(t, b - d, b));
  const el = (tag, cls, html, parent) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    if (parent) parent.append(e);
    return e;
  };
  const show = (e, o, tf = '') => { e.style.opacity = o; e.style.transform = tf; };

  // ── theme ────────────────────────────────────────────────────────────────
  const theme = {
    bg: '#EFE9DF', paper: '#F8F4EC', ink: '#1B1A18', muted: '#6F6A62', accent: '#DD6440', accent2: '#3F6B4A',
    blobs: ['#F2B38F', '#B9CDB2'], ...C.theme,
  };
  const fonts = { display: 'Newsreader', body: 'Be Vietnam Pro', mono: 'JetBrains Mono', ...theme.fonts };
  const specs = { display: 'ital,wght@0,400;1,400', body: 'wght@400;600;700', mono: 'wght@500', ...theme.fontSpecs };
  const rootStyle = document.documentElement.style;
  for (const k of ['bg', 'paper', 'ink', 'muted', 'accent', 'accent2']) rootStyle.setProperty('--' + k, theme[k]);
  const fallback = { display: 'serif', body: 'sans-serif', mono: 'monospace' };
  const fontLoads = Object.entries(fonts).map(([role, family]) => {
    rootStyle.setProperty('--font-' + role, `'${family}', ${fallback[role]}`);
    // One stylesheet per family: a bad weight spec only loses that family, not all of them.
    const link = el('link');
    link.rel = 'stylesheet';
    link.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family).replace(/%20/g, '+')}:${specs[role]}&display=block`;
    document.head.append(link);
    return new Promise(res => { link.onload = link.onerror = res; });
  });
  document.documentElement.lang = LANG;

  // ── timeline ─────────────────────────────────────────────────────────────
  let beat = 0;
  const scenes = C.scenes.map((s, i) => {
    const o = { ...s, i, id: s.id ?? `s${i}`, startBeat: beat, a: beat * B, b: (beat + s.beats) * B };
    beat += s.beats;
    return o;
  });
  const totalBeats = beat;
  scenes.forEach(s => {
    // A scene that follows the phone waits one beat for the phone to leave.
    s.delay = s.type !== 'device' && scenes[s.i - 1]?.type === 'device' ? B : 0;
  });

  const stage = el('div', `stage fmt-${FORMAT}`, null, document.body);
  stage.style.width = W + 'px';
  stage.style.height = H + 'px';

  const blobs = theme.blobs.slice(0, 2).map((color, k) => {
    const b = el('div', 'blob', null, stage);
    b.style.background = color;
    Object.assign(b.style, k === 0 ? { left: '-18cqmin', top: '-14cqmin' } : { right: '-20cqmin', bottom: '-11cqmin' });
    return b;
  });

  const updaters = [];
  const cues = { whoosh: [], pop: [], ding: [] };
  const images = [];
  let pending = [];  // frame decodes started by render(t); window.settle() waits for them before a screenshot
  window.settle = async () => { const p = pending; pending = []; await Promise.all(p); };

  // ── transitions ──────────────────────────────────────────────────────────
  // A scene's "transition" is how it enters; the scene before it leaves to match (a push, not a dip to black).
  // fade (default) keeps the original crossfade. Device scenes keep their own phone motion.
  const TRANSITIONS = ['fade', 'slide-left', 'slide-right', 'slide-up', 'slide-down', 'zoom', 'wipe'];
  const TD = .3;  // half the transition window, seconds
  const transitionOf = s => {
    if (!s || s.type === 'device' || s.i === 0 || scenes[s.i - 1]?.type === 'device') return 'fade';
    const k = s.transition ?? C.transition ?? 'fade';
    if (!TRANSITIONS.includes(k)) throw new Error(`Unknown transition "${k}" (scene ${s.i}). Use: ${TRANSITIONS.join(', ')}`);
    return k;
  };
  const sceneOpacity = (t, s, fade = .45) => {
    const a = s.a + s.delay;
    const tin = transitionOf(s), tout = transitionOf(scenes[s.i + 1]);
    const fin = s.i === 0 ? prog(t, a + .15, a + .75)
      : tin === 'fade' ? prog(t, a, a + fade) : tin === 'zoom' ? prog(t, a - TD, a + TD) : +(t >= a - TD);
    const fout = s.i === scenes.length - 1 ? 0
      : tout === 'fade' ? prog(t, s.b - fade, s.b) : tout === 'zoom' ? prog(t, s.b - TD, s.b + TD) : +(t >= s.b + TD);
    return Math.min(fin, 1 - fout);
  };
  const MOVES = {  // [x%, y%] a scene comes in from; it leaves toward the opposite side
    'slide-left': [100, 0], 'slide-right': [-100, 0], 'slide-up': [0, 100], 'slide-down': [0, -100],
  };
  function transitionUpdater(s) {
    const root = s.root;
    if (!root) return () => {};
    return t => {
      const a = s.a + s.delay;
      const tin = transitionOf(s), tout = transitionOf(scenes[s.i + 1]);
      const pin = easeInOut(prog(t, a - TD, a + TD)), pout = easeInOut(prog(t, s.b - TD, s.b + TD));
      let x = 0, y = 0, scale = 1, clip = '';
      if (MOVES[tin]) { x += MOVES[tin][0] * (1 - pin); y += MOVES[tin][1] * (1 - pin); }
      if (MOVES[tout]) { x -= MOVES[tout][0] * pout; y -= MOVES[tout][1] * pout; }
      if (tin === 'zoom') scale *= 1.25 - .25 * pin;
      if (tout === 'zoom') scale *= 1 - .15 * pout;
      if (tin === 'wipe' && pin < 1) clip = `inset(0 ${(1 - pin) * 100}% 0 0)`;
      root.style.transform = x || y || scale !== 1 ? `translate(${x}%, ${y}%) scale(${scale})` : '';
      root.style.clipPath = clip;
    };
  }

  // ── headline text animation ("textIn": rise | words | type) ───────────────
  const graphemes = str => (Intl.Segmenter ? [...new Intl.Segmenter(LANG, { granularity: 'grapheme' }).segment(str)].map(g => g.segment) : [...str]);
  function splitText(node, mode, out) {  // wrap words or characters in spans, keeping <br>/<em>
    for (const child of [...node.childNodes]) {
      if (child.nodeType === 1) { splitText(child, mode, out); continue; }
      if (child.nodeType !== 3 || !child.textContent) continue;
      const frag = document.createDocumentFragment();
      const parts = mode === 'words' ? child.textContent.split(/(\s+)/) : graphemes(child.textContent);
      for (const part of parts) {
        if (!part) continue;
        if (/^\s+$/.test(part)) { frag.append(part); continue; }
        const span = el('span', 'ti', part);
        span.style.display = 'inline-block';
        if (mode === 'type') span.style.whiteSpace = 'pre';
        frag.append(span);
        out.push(span);
      }
      child.replaceWith(frag);
    }
  }
  function textUpdater(s) {
    const mode = s.textIn ?? C.textIn ?? 'rise';
    if (mode === 'rise') return () => {};
    if (!['words', 'type'].includes(mode)) throw new Error(`Unknown textIn "${mode}" (scene ${s.i}). Use: rise, words, type`);
    const root = s.textRoot ?? s.root;
    if (!root) return () => {};
    const spans = [];
    root.querySelectorAll('.word, .headline, .hook .text, .quote .text').forEach(e => splitText(e, mode, spans));
    if (!spans.length) return () => {};
    const start = s.a + s.delay + .25;
    const room = s.beats * B * .45;  // finish within the first half of the scene
    const step = mode === 'words' ? Math.min(B / 2, room / spans.length) : Math.min(.045, room / spans.length);
    return t => spans.forEach((span, i) => {
      const p = mode === 'words' ? easeOut(prog(t, start + i * step, start + i * step + .35)) : +(t >= start + i * step);
      span.style.opacity = p;
      span.style.transform = mode === 'words' ? `translateY(${(1 - p) * .35}em)` : '';
    });
  }
  const rise = (t, s, dist = 5) => ((s.textIn ?? C.textIn ?? 'rise') === 'rise' ? 1 : .3) * (1 - easeOut(prog(t, s.a + s.delay, s.a + s.delay + .8))) * dist;

  function addPills(s, parent, relativeToPhone) {
    const pills = [].concat(s.pills ?? (s.pill ? [s.pill] : []));
    pills.forEach(p => {
      const e = el('div', `pill ${p.style === 'accent' ? 'accent' : ''}`, tr(p.text), parent);
      e.style.left = (p.x ?? (relativeToPhone ? .6 : .5)) * 100 + '%';
      const y = p.y ?? (relativeToPhone ? .6 : .75);
      // The square format crops the phone at ~60% of its height; keep pills inside the frame.
      e.style.top = (relativeToPhone && FORMAT === 'square' ? Math.min(y, .5) : y) * 100 + '%';
      const atBeat = s.startBeat + (p.at ?? 1);
      const endBeat = p.beats ? atBeat + p.beats : s.startBeat + s.beats;
      cues.pop.push(atBeat);
      if (p.ding) cues.ding.push(atBeat);
      updaters.push(t => {
        const a = atBeat * B;
        const k = back(prog(t, a, a + .5));
        show(e, win(t, a, endBeat * B, .3), `scale(${.6 + .4 * clamp(k, 0, 1.2)})`);
      });
    });
  }

  const sceneRoot = (s, cls) => (s.root = el('div', cls, null, stage));

  // Camera move for image and video scenes: "motion" zoom-in | zoom-out | pan-left | pan-right | pan-up | pan-down | none,
  // "strength" scales it (default 1; video scenes move half as much).
  const MOTIONS = ['zoom-in', 'zoom-out', 'pan-left', 'pan-right', 'pan-up', 'pan-down', 'none'];
  function motion(s, t, base) {
    const m = s.motion ?? 'zoom-in';
    if (!MOTIONS.includes(m)) throw new Error(`Unknown motion "${m}" (scene ${s.i}). Use: ${MOTIONS.join(', ')}`);
    const k = base * (s.strength ?? 1);
    const p = prog(t, s.a, s.b);  // linear, like a Ken Burns move
    if (m === 'none') return 'scale(1.02)';
    if (m === 'zoom-in') return `scale(${1.02 + k * p})`;
    if (m === 'zoom-out') return `scale(${1.02 + k * (1 - p)})`;
    const d = k * 50 * (2 * p - 1);  // percent, centred so both ends stay covered by the overscan
    const pan = { 'pan-left': [-d, 0], 'pan-right': [d, 0], 'pan-up': [0, -d], 'pan-down': [0, d] }[m];
    return `scale(${1.02 + k * 1.1}) translate(${pan[0]}%, ${pan[1]}%)`;
  }

  // ── scene builders ───────────────────────────────────────────────────────
  const builders = {
    title(s) {
      const sc = sceneRoot(s, 'scene title');
      const inner = el('div', 'inner', null, sc);
      el('div', 'word display', tr(s.title), inner);
      if (s.subtitle) el('div', 'sub', tr(s.subtitle), inner);
      return t => show(inner, sceneOpacity(t, s, .6), `translateY(${rise(t, s, 6) - prog(t, s.b - .6, s.b) * 4}cqmin) scale(${1 + (t - s.a) * .015})`);
    },

    hook(s) {
      const sc = sceneRoot(s, 'scene hook');
      const inner = el('div', 'inner', null, sc);
      el('div', 'text display', tr(s.text), inner);
      const spots = [[.08, .615], [.4, .7], [.14, .78], [.48, .865], [.28, .2], [.6, .12], [.05, .4]];
      const rot = [-6, 5, -3, 7, -4, 4, -5];
      const floaters = (s.floaters ?? []).map((f, i) => {
        const e = el('div', 'floater', `<div class="ic" style="background:${f.color ?? theme.accent}">${tr(f.letter) || ''}</div>${tr(f.label)} <b>${tr(f.value)}</b>`, sc);
        const [x, y] = [f.x ?? spots[i % spots.length][0], f.y ?? spots[i % spots.length][1]];
        Object.assign(e.style, { left: x * 100 + '%', top: y * 100 + '%' });
        const land = s.startBeat + 1 + i * .5;
        cues.pop.push(land);
        return { e, land, r: rot[i % rot.length] };
      });
      return t => {
        show(inner, sceneOpacity(t, s, .5), `translateY(${rise(t, s, 5)}cqmin)`);
        floaters.forEach(({ e, land, r }, i) => {
          const p = easeOut(prog(t, land * B, land * B + .6));
          const out = prog(t, s.b - B, s.b + .1);
          show(e, Math.min(p, 1 - out), `translateY(${(1 - p) * 11 + Math.sin(t * 1.4 + i) * 1 - out * 18}cqmin) rotate(${r}deg) scale(${.85 + .15 * p})`);
        });
      };
    },

    device(s) {
      const g = s.group;
      const slot = el('div', 'caption-slot', null, stage);
      const cap = el('div', 'caption', null, slot);
      if (s.kicker) el('div', 'kicker', tr(s.kicker), cap);
      if (s.caption) el('div', 'headline', tr(s.caption), cap);
      s.textRoot = cap;
      const holder = el('div', null, null, g.screen);
      Object.assign(holder.style, { position: 'absolute', inset: 0 });
      const img = el('img', 'shot', null, holder);
      img.dataset.label = String(s.image ?? 'no image').replaceAll('{lang}', LANG);
      if (s.image) { img.src = asset(s.image); images.push(img); } else img.replaceWith(el('div', 'shot placeholder', 'add an image'));
      holder.style.zIndex = s.i;
      addPills(s, g.phone, true);
      const first = g.scenes[0] === s;
      if (!first) cues.whoosh.push(s.startBeat - .6);
      return t => {
        const enter = first ? 1 : easeOut(prog(t, s.a - .15, s.a + .35));
        const visible = t >= s.a - .15 && t < s.b + .35;
        const shot = holder.firstChild;
        const max = Math.max(0, shot.offsetHeight + shot.offsetTop - g.screen.clientHeight);
        const scroll = s.scroll ? -easeInOut(prog(t, s.a + 1.2, s.b - .4)) * (s.scroll === 'auto' ? 1 : s.scroll) * max : 0;
        holder.style.opacity = visible ? enter : 0;
        holder.style.transform = `translateX(${(1 - enter) * 20}%) translateY(${scroll}px)`;
        const ci = easeOut(prog(t, s.a - .2, s.a + .35));
        const co = prog(t, s.b - .45, s.b - .2);
        show(cap, Math.min(ci, 1 - co), `translateY(${(1 - ci) * 4 - co * 3}cqmin)`);
      };
    },

    image(s) {
      const sc = sceneRoot(s, 'scene image');
      const img = el('img', 'bg', null, sc);
      img.src = asset(s.image);
      images.push(img);
      if (s.focus) {  // [x, y] 0–1: the part of the photo kept in frame when cropping (and where the zoom heads)
        const pos = `${s.focus[0] * 100}% ${s.focus[1] * 100}%`;
        Object.assign(img.style, { objectPosition: pos, transformOrigin: pos });
      }
      el('div', 'shade', null, sc);
      const box = el('div', 'caption-box', null, sc);
      if (s.kicker) el('div', 'kicker', tr(s.kicker), box);
      if (s.caption) el('div', 'headline', tr(s.caption), box);
      return t => {
        sc.style.opacity = sceneOpacity(t, s, .5);
        img.style.transform = motion(s, t, .08);
        show(box, easeOut(prog(t, s.a + .3, s.a + .9)), `translateY(${rise(t, s, 4)}cqmin)`);
      };
    },

    // Like image, but the background is a video clip. forge.mjs extracts its frames beforehand (VIDEO_FRAMES),
    // so each frame is just an <img> swap: still a pure function of t.
    video(s) {
      const sc = sceneRoot(s, 'scene image');
      const img = el('img', 'bg', null, sc);
      const vf = (window.VIDEO_FRAMES ?? {})[s.id];
      if (s.focus) {
        const pos = `${s.focus[0] * 100}% ${s.focus[1] * 100}%`;
        Object.assign(img.style, { objectPosition: pos, transformOrigin: pos });
      }
      if (s.kicker || s.caption) el('div', 'shade', null, sc);
      const box = el('div', 'caption-box', null, sc);
      if (s.kicker) el('div', 'kicker', tr(s.kicker), box);
      if (s.caption) el('div', 'headline', tr(s.caption), box);
      addPills(s, sc, false);
      if (vf) { img.src = vf.base + '0001.jpg'; images.push(img); } else { img.dataset.label = JSON.stringify(s.video); images.push(img); }
      return t => {
        const o = sceneOpacity(t, s, .5);
        sc.style.opacity = o;
        if (vf && o > 0) {
          const k = clamp(Math.floor((t - s.a) * vf.fps), 0, vf.count - 1) + 1;
          const src = vf.base + String(k).padStart(4, '0') + '.jpg';
          if (img.dataset.k !== String(k)) { img.dataset.k = k; img.src = src; pending.push(img.decode().catch(() => {})); }
        }
        img.style.transform = motion(s, t, .04);
        show(box, easeOut(prog(t, s.a + .3, s.a + .9)), `translateY(${rise(t, s, 4)}cqmin)`);
      };
    },

    bullets(s) {
      const sc = sceneRoot(s, 'scene bullets');
      const inner = el('div', 'inner', null, sc);
      if (s.kicker) el('div', 'kicker', tr(s.kicker), inner);
      if (s.title) el('div', 'headline', tr(s.title), inner);
      const ul = el('ul', null, null, inner);
      const items = (s.items ?? []).map((it, k) => {
        const li = el('li', null, `<span class="dot">${s.numbered ? k + 1 : ''}</span><span>${tr(it)}</span>`, ul);
        const at = s.startBeat + 1 + k * (s.stagger ?? 1);
        cues.pop.push(at);
        return { li, at };
      });
      return t => {
        show(inner, sceneOpacity(t, s), `translateY(${rise(t, s, 4)}cqmin)`);
        items.forEach(({ li, at }) => {
          const p = easeOut(prog(t, at * B, at * B + .4));
          show(li, p, `translateX(${(1 - p) * 6}cqmin)`);
        });
      };
    },

    stat(s) {
      const sc = sceneRoot(s, 'scene stat');
      const inner = el('div', 'inner', null, sc);
      const value = el('div', 'value', '', inner);
      if (s.label) el('div', 'label', tr(s.label), inner);
      const locale = s.locale ?? (LANG === 'vi' ? 'vi-VN' : 'en-US');
      const from = s.from ?? 0;
      const to = s.to ?? 0;
      cues.ding.push(s.startBeat + 2.5);
      return t => {
        const a = s.a + s.delay;
        const v = from + (to - from) * easeOut(prog(t, a + .3, a + .3 + 2 * B));
        value.textContent = `${tr(s.prefix)}${v.toLocaleString(locale, { minimumFractionDigits: s.decimals ?? 0, maximumFractionDigits: s.decimals ?? 0 })}${tr(s.suffix)}`;
        show(inner, sceneOpacity(t, s), `scale(${.94 + .06 * easeOut(prog(t, a, a + .6))})`);
      };
    },

    quote(s) {
      const sc = sceneRoot(s, 'scene quote');
      const inner = el('div', 'inner', null, sc);
      el('div', 'text', tr(s.text), inner);
      if (s.author) el('div', 'author', tr(s.author), inner);
      return t => show(inner, sceneOpacity(t, s, .6), `translateY(${rise(t, s, 4)}cqmin)`);
    },

    end(s) {
      const sc = sceneRoot(s, 'scene end');
      const inner = el('div', 'inner', null, sc);
      if (s.title) el('div', 'word display', tr(s.title), inner);
      if (s.tagline) el('div', 'sub', tr(s.tagline), inner);
      const cta = s.cta ? el('div', 'cta', tr(s.cta), inner) : null;
      if (s.chips?.length) {
        const chips = el('div', 'chips', null, inner);
        s.chips.forEach(c => el('div', 'chip', tr(c), chips));
      }
      if (s.small) el('div', 'small', tr(s.small), inner);
      const pulse = s.a + s.delay + 2 * B;
      if (cta) cues.ding.push(s.startBeat + (s.delay ? 1 : 0) + 2);
      return t => {
        const a = s.a + s.delay - (transitionOf(s) === 'fade' ? 0 : TD);  // with a move, appear while sliding in
        const p = easeOut(prog(t, a, a + .9));
        show(inner, Math.min(p, sceneOpacity(t, s)), `translateY(${(1 - p) * 5}cqmin) scale(${.96 + .04 * p})`);
        if (cta) cta.style.transform = `scale(${1 + Math.max(0, Math.sin((t - pulse) * Math.PI / B)) * .05 * prog(t, pulse, pulse + .25)})`;
      };
    },
  };

  // Consecutive device scenes share one phone that slides in once and out once.
  const groups = [];
  scenes.forEach(s => {
    if (s.type !== 'device') return;
    const g = groups.at(-1);
    if (g && g.last === s.i - 1) Object.assign(g, { last: s.i, b: s.b, endBeat: s.startBeat + s.beats }).scenes.push(s);
    else groups.push({ scenes: [s], last: s.i, a: s.a, b: s.b, startBeat: s.startBeat, endBeat: s.startBeat + s.beats });
    s.group = groups.at(-1);
  });
  groups.forEach(g => {
    const slot = el('div', 'phone-slot', null, stage);
    g.phone = el('div', 'phone', null, slot);
    el('div', 'island', null, g.phone);
    g.screen = el('div', 'screen', null, g.phone);
    cues.whoosh.push(g.startBeat - .5, g.endBeat - .5);
    updaters.push(t => {
      const pin = easeOut(prog(t, g.a - .5 * B, g.a + 1.5 * B));
      const pout = easeInOut(prog(t, g.b - .5 * B, g.b + B));
      show(g.phone, Math.min(pin, 1 - pout), `translateY(${(1 - pin) * 60 + pout * 25}cqh) scale(${.92 + .08 * pin - pout * .1})`);
    });
  });

  scenes.forEach(s => {
    const build = builders[s.type];
    if (!build) throw new Error(`Unknown scene type "${s.type}" (scene ${s.i}). Types: ${Object.keys(builders).join(', ')}`);
    updaters.push(build(s), transitionUpdater(s), textUpdater(s));
    if (!['device', 'title', 'hook'].includes(s.type) && s.i > 0) cues.whoosh.push(s.startBeat + s.delay / B - .6);
  });

  // ── music cues ───────────────────────────────────────────────────────────
  const firstMain = scenes.find(s => !['title', 'hook'].includes(s.type));
  const endScene = [...scenes].reverse().find(s => s.type === 'end');
  const drop = firstMain ? firstMain.startBeat : 0;
  const final = endScene ? endScene.startBeat + endScene.delay / B : Math.max(drop, totalBeats - 4);
  const brk = final - 2 > drop ? final - 2 : final;

  window.TIMELINE = {
    bpm: C.bpm,
    totalBeats,
    duration: totalBeats * B,
    drop, break: brk, final,
    cues: Object.fromEntries(Object.entries(cues).map(([k, v]) => [k, v.filter(x => x >= 0 && x < totalBeats).sort((a, b) => a - b)])),
    scenes: scenes.map(s => ({ id: s.id, type: s.type, startBeat: s.startBeat, beats: s.beats, delayBeats: s.delay / B })),
  };
  window.DURATION = totalBeats * B;

  window.render = t => {
    blobs.forEach((b, k) => {
      b.style.transform = k === 0
        ? `translate(${Math.sin(t * .5) * 5.5}cqmin, ${Math.cos(t * .4) * 4.6}cqmin)`
        : `translate(${Math.cos(t * .45) * 6.5}cqmin, ${Math.sin(t * .35) * 5.5}cqmin)`;
    });
    updaters.forEach(u => u(t));
  };

  const imageLoads = images.map(img => new Promise(res => {
    const done = () => {
      if (!img.naturalWidth) {
        const ph = el('div', img.className + ' placeholder', `missing:<br>${img.dataset.label || img.src.split('/').pop()}`);
        img.replaceWith(ph);
      }
      res();
    };
    if (img.complete) done(); else { img.onload = done; img.onerror = done; }
  }));

  window.READY = (async () => {
    await Promise.all([...fontLoads, ...imageLoads]);
    window.render(0);
    await Promise.all(Object.values(fonts).flatMap(f => [`400 1em '${f}'`, `600 1em '${f}'`, `italic 400 1em '${f}'`].map(q => document.fonts.load(q).catch(() => {}))));
    await document.fonts.ready;
    window.render(0);
    return true;
  })();
})();
