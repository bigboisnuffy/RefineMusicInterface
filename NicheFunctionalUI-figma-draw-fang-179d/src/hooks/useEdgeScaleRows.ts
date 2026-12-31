import { useEffect, type RefObject } from "react";

type RowState = { s: number; o: number; origin: string; wc: boolean };

const clamp01 = (v: number) => (v <= 0 ? 0 : v >= 1 ? 1 : v);
const smooth = (t: number) => t * t * (3 - 2 * t);

/**
 * "Shrink at the fold" for rows inside a vertical scroll container.
 *
 * A row that only partially fits at the top or bottom edge is scaled to the
 * exact slice that is on screen and faded with how much of it is visible, so
 * the next row grows up out of the fold instead of being hard-cut by it.
 * Values are interpolated with rAF so layout changes (opening the controls,
 * resizing the window) animate instead of snapping.
 *
 * The hook also keeps the host chart area tall enough for one full row plus a
 * peek of the next one, measured from the rows' natural (untransformed) height.
 */
export function useEdgeScaleRows(
  scrollerRef: RefObject<HTMLElement | null>,
  active: boolean,
  rowSelector = ".chart-row",
) {
  useEffect(() => {
    if (!active) return;
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const host = scroller.closest<HTMLElement>(".centre-body");

    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    const states = new WeakMap<HTMLElement, RowState>();
    let raf = 0;
    let last = 0;
    let lastMin = 0;
    let lastScrollTop = -1;
    let watched = new Set<HTMLElement>();

    const rows = () => Array.from(scroller.querySelectorAll<HTMLElement>(rowSelector));

    const apply = (row: HTMLElement, st: RowState) => {
      const s = clamp01(st.s);
      const o = clamp01(st.o);
      const identity = s >= 0.9995 && o >= 0.9995;
      const transform = s >= 0.9995 ? "" : `scale(${s.toFixed(4)})`;
      const opacity = o >= 0.9995 ? "" : o.toFixed(3);
      const origin = identity ? "" : st.origin;
      const wc = st.wc && !identity ? "transform, opacity" : "";
      if (row.style.transform !== transform) row.style.transform = transform;
      if (row.style.opacity !== opacity) row.style.opacity = opacity;
      if (row.style.transformOrigin !== origin) row.style.transformOrigin = origin;
      if (row.style.willChange !== wc) row.style.willChange = wc;
      const edge = identity ? "" : st.origin === "center top" ? "in" : "out";
      if ((row.dataset.edge || "") !== edge) {
        if (edge) row.dataset.edge = edge;
        else delete row.dataset.edge;
      }
    };

    const updateMinHeight = (list: HTMLElement[]) => {
      if (!host) return;
      let rowH = 0;
      for (const r of list) rowH = Math.max(rowH, r.offsetHeight);
      if (rowH <= 0) return;
      const cs = getComputedStyle(scroller);
      const topPad = parseFloat(cs.paddingTop) || 0;
      const gap = list[0] ? parseFloat(getComputedStyle(list[0]).marginBottom) || 0 : 0;
      // One full row plus a readable slice of the next one.
      const peek = Math.min(44, Math.max(32, rowH * 0.28));
      const want = Math.ceil(topPad + rowH + gap + peek);
      if (want !== lastMin) {
        lastMin = want;
        host.style.setProperty("--chart-min", `${want}px`);
      }
    };

    const frame = (now: number) => {
      raf = 0;
      const dt = last ? Math.min(64, Math.max(1, now - last)) : 16;
      last = now;
      const scrollTop = scroller.scrollTop;
      const scrollMoved = lastScrollTop >= 0 && Math.abs(scrollTop - lastScrollTop) > 0.5;
      lastScrollTop = scrollTop;
      // While the user scrolls, the rows must hug the fold frame-for-frame or
      // the shrinking row lags behind and gets clipped. Layout changes (controls
      // toggling, resizing, new rows) ease in smoothly instead.
      const k = reduce.matches || scrollMoved ? 1 : 1 - Math.exp(-dt / 70);

      const list = rows();
      updateMinHeight(list);
      const vTop = scrollTop;
      const vBot = vTop + scroller.clientHeight;
      let busy = false;

      for (const row of list) {
        const top = row.offsetTop;
        const h = row.offsetHeight;
        if (h <= 0) continue;
        const bottom = top + h;
        const above = vTop - top; // clipped by the top edge
        const below = bottom - vBot; // clipped by the bottom edge

        let targetS = 1;
        let targetO = 1;
        let origin = "center";
        let wc = false;
        if (above > 0.5 && below > 0.5) {
          // Taller than the viewport: keep natural while scrolling through it.
        } else if (above > 0.5) {
          const visible = h - above;
          origin = "center bottom";
          if (visible <= 0.5) {
            targetS = 0;
            targetO = 0;
          } else {
            targetS = clamp01(visible / h);
            targetO = 0.2 + 0.8 * smooth(targetS);
            wc = true;
          }
        } else if (below > 0.5) {
          const visible = h - below;
          origin = "center top";
          if (visible <= 0.5) {
            targetS = 0;
            targetO = 0;
          } else {
            targetS = clamp01(visible / h);
            targetO = 0.2 + 0.8 * smooth(targetS);
            wc = true;
          }
        }
        if (targetS >= 0.9995) {
          targetS = 1;
          targetO = 1;
        }

        let cur = states.get(row);
        if (!cur) {
          cur = { s: targetS, o: targetO, origin, wc };
          states.set(row, cur);
          apply(row, cur);
          continue;
        }
        cur.origin = origin;
        cur.wc = wc;
        const ds = targetS - cur.s;
        const dO = targetO - cur.o;
        if (Math.abs(ds) > 0.0008 || Math.abs(dO) > 0.002) {
          cur.s += ds * k;
          cur.o += dO * k;
          if (Math.abs(targetS - cur.s) < 0.0008) cur.s = targetS;
          if (Math.abs(targetO - cur.o) < 0.002) cur.o = targetO;
          if (cur.s !== targetS || cur.o !== targetO) busy = true;
        } else {
          cur.s = targetS;
          cur.o = targetO;
        }
        apply(row, cur);
      }

      if (busy) raf = requestAnimationFrame(frame);
      else last = 0;
    };

    const kick = () => {
      if (!raf) raf = requestAnimationFrame(frame);
    };

    const observeRows = () => {
      const current = new Set(rows());
      for (const r of watched) if (!current.has(r)) ro.unobserve(r);
      for (const r of current) if (!watched.has(r)) ro.observe(r);
      watched = current;
    };

    const ro = new ResizeObserver(() => {
      observeRows();
      // ResizeObserver runs before paint but rAF callbacks scheduled here wait a
      // frame; step synchronously so a shrinking chart never flashes an
      // unscaled, hard-clipped row for one frame.
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      last = 0;
      frame(performance.now());
    });
    const mo = new MutationObserver(() => {
      observeRows();
      kick();
    });

    observeRows();
    ro.observe(scroller);
    mo.observe(scroller, { childList: true, subtree: true });
    scroller.addEventListener("scroll", kick, { passive: true });
    window.addEventListener("resize", kick);
    reduce.addEventListener?.("change", kick);
    kick();

    return () => {
      if (raf) cancelAnimationFrame(raf);
      ro.disconnect();
      mo.disconnect();
      scroller.removeEventListener("scroll", kick);
      window.removeEventListener("resize", kick);
      reduce.removeEventListener?.("change", kick);
      host?.style.removeProperty("--chart-min");
      for (const row of rows()) {
        row.style.transform = "";
        row.style.opacity = "";
        row.style.transformOrigin = "";
        row.style.willChange = "";
        delete row.dataset.edge;
      }
    };
  }, [scrollerRef, active, rowSelector]);
}
