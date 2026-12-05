"use client";

import { useEffect, useRef } from "react";

const MIN_MS = 2600;
const MAX_MS = 7000;

// Main cities and smaller towns, in the splash map's own coordinates.
const MAJOR_CITIES: Array<[number, number]> = [
    [230.4, 281.4],
    [287.2, 147.4],
    [141.2, 101.6],
    [204.7, 17.3],
    [79.8, 167.8],
  ];
const TOWNS: Array<[number, number]> = [
    [258.6, 194.0],
    [273.6, 200.6],
    [261.8, 221.8],
    [239.3, 110.5],
    [221.5, 303.4],
    [187.9, 279.5],
    [118.7, 244.5],
    [104.8, 335.3],
    [84.8, 39.6],
    [210.8, 152.8],
    [299.3, 179.4],
    [209.7, 293.7],
    [212.9, 272.2],
    [206.5, 108.9],
    [320.0, 178.2],
    [116.2, 120.5],
    [96.6, 78.1],
    [172.6, 142.1],
    [218.6, 157.1],
    [82.3, 256.0],
    [154.0, 264.1],
    [220.8, 48.5],
  ];

const LOGO_PATH =
  "M51.5 20.9 L51.1 21.2 L51.0 21.6 L51.0 153.0 L51.1 153.1 L51.1 157.6 L51.0 158.0 L51.1 158.1 L51.1 158.6 L51.5 159.0 L52.9 158.9 L54.9 158.0 L56.2 157.8 L57.5 157.1 L59.2 156.8 L60.5 156.1 L62.1 155.8 L63.5 155.1 L65.1 154.8 L67.2 153.9 L68.5 153.6 L69.8 153.0 L71.1 152.8 L72.8 152.0 L74.0 151.8 L76.1 150.9 L77.1 150.8 L78.8 150.0 L80.0 149.8 L81.4 149.1 L83.0 148.8 L84.4 148.1 L86.0 147.8 L87.4 147.1 L89.0 146.8 L91.5 145.8 L92.4 145.6 L93.6 145.0 L95.0 144.8 L96.6 144.0 L97.5 143.9 L99.6 143.0 L101.0 142.8 L102.2 142.1 L103.5 141.9 L105.6 141.0 L106.6 140.9 L108.6 140.0 L110.4 139.6 L110.6 139.4 L111.6 139.0 L112.8 138.9 L114.2 138.1 L115.8 137.9 L117.6 137.0 L118.8 136.9 L119.5 136.6 L120.0 136.2 L122.1 135.8 L123.6 135.0 L125.0 134.9 L125.8 134.6 L126.1 134.6 L126.2 134.8 L125.2 135.9 L123.8 136.9 L122.2 137.6 L121.2 138.4 L118.5 139.9 L114.6 142.4 L110.5 144.8 L109.5 145.5 L108.6 145.9 L104.8 148.4 L100.6 150.8 L99.6 151.5 L98.1 152.2 L94.5 154.6 L93.6 155.0 L91.9 156.2 L90.6 156.9 L89.0 158.0 L88.4 158.2 L86.6 159.5 L85.0 160.4 L84.2 161.0 L82.6 161.9 L78.9 164.4 L77.6 165.0 L75.5 166.5 L74.2 167.1 L70.1 169.9 L69.5 170.1 L67.2 171.8 L66.6 172.0 L64.4 173.6 L63.4 174.1 L61.9 175.2 L60.5 176.0 L59.0 177.1 L58.6 177.2 L56.1 179.0 L54.0 180.2 L53.2 180.9 L52.1 181.5 L51.6 182.0 L51.2 182.9 L51.2 191.6 L51.1 191.8 L51.1 217.5 L51.0 217.6 L51.0 219.9 L51.1 220.0 L51.1 245.8 L51.2 245.9 L51.2 255.5 L51.4 255.9 L51.9 256.4 L52.2 256.4 L52.4 256.5 L60.1 256.5 L60.2 256.4 L84.4 256.4 L84.5 256.2 L112.6 256.2 L112.8 256.1 L115.4 256.1 L115.5 256.0 L119.0 255.9 L119.1 255.8 L119.9 255.8 L120.0 255.6 L122.2 255.4 L122.4 255.2 L125.1 255.1 L125.2 255.0 L126.2 255.0 L126.4 254.9 L127.6 254.8 L128.6 254.4 L131.2 254.0 L132.8 253.5 L135.2 253.0 L137.4 252.1 L138.1 252.0 L139.5 251.4 L141.6 250.8 L143.5 249.9 L144.4 249.2 L145.4 248.9 L146.2 248.2 L149.5 246.6 L151.6 245.0 L152.0 244.9 L153.2 244.0 L155.4 242.2 L157.1 241.1 L160.4 238.1 L162.4 236.5 L167.6 230.6 L169.0 228.5 L170.6 226.5 L171.0 225.6 L171.9 224.4 L172.4 223.2 L173.6 221.2 L173.9 220.5 L174.6 219.2 L174.9 218.5 L175.6 217.2 L176.1 215.9 L176.6 215.0 L177.0 213.4 L177.9 211.2 L178.1 209.9 L178.9 207.6 L179.1 205.9 L179.9 203.6 L180.0 201.5 L180.1 201.4 L180.1 200.8 L180.2 200.6 L180.2 200.1 L180.4 200.0 L180.4 199.5 L180.8 198.1 L180.8 197.2 L180.9 197.1 L180.9 192.8 L181.0 192.6 L181.0 191.2 L180.9 191.1 L180.8 187.1 L180.6 187.0 L180.5 185.0 L180.4 184.9 L180.1 182.5 L180.0 182.4 L179.9 179.5 L179.1 177.2 L178.6 174.5 L177.8 171.9 L177.4 171.2 L177.4 171.0 L177.0 170.4 L176.9 169.8 L176.1 168.2 L175.6 166.8 L175.1 165.9 L174.9 165.0 L174.1 163.6 L174.1 163.4 L173.4 161.8 L172.1 159.9 L171.9 159.2 L171.0 158.1 L170.4 156.9 L168.9 155.0 L167.8 153.2 L164.9 149.9 L159.0 144.2 L155.5 141.5 L152.8 139.9 L151.8 139.1 L146.0 135.9 L142.6 134.6 L141.4 134.0 L136.4 132.6 L133.2 132.4 L132.9 132.2 L132.5 131.9 L132.5 131.5 L133.2 130.8 L134.4 130.1 L138.5 127.2 L141.0 124.9 L142.8 123.5 L145.0 121.4 L148.9 117.1 L150.4 115.1 L151.1 113.9 L151.8 113.2 L152.9 111.1 L154.8 108.2 L155.1 107.2 L155.9 106.0 L156.2 104.9 L156.9 103.9 L157.1 103.0 L157.6 102.1 L158.0 101.0 L158.0 100.6 L158.8 99.0 L158.8 98.6 L159.6 96.2 L160.1 93.5 L160.8 92.0 L160.9 90.5 L161.0 90.4 L161.0 89.4 L161.1 89.2 L161.2 88.1 L161.6 87.1 L161.8 85.8 L161.9 85.6 L161.9 74.0 L161.8 73.9 L161.8 73.0 L161.1 70.9 L161.0 69.2 L160.9 69.1 L160.9 68.0 L160.0 65.1 L159.8 63.0 L158.8 60.4 L158.8 60.0 L158.2 59.0 L157.8 57.1 L154.6 50.6 L154.0 49.9 L153.5 48.8 L152.4 47.1 L151.9 46.1 L150.1 44.0 L148.8 41.9 L145.6 38.2 L144.4 37.0 L142.4 35.5 L141.1 34.2 L137.9 31.5 L136.6 30.8 L136.2 30.4 L135.0 29.8 L134.2 29.1 L132.0 27.9 L131.0 27.1 L130.1 26.9 L128.8 26.1 L127.5 25.8 L126.8 25.2 L125.5 24.9 L124.2 24.2 L122.6 23.9 L120.8 23.1 L119.0 22.9 L117.1 22.1 L113.6 21.9 L113.5 21.8 L112.9 21.8 L112.8 21.6 L110.9 21.4 L110.1 21.1 L108.6 21.1 L108.5 21.0 L104.5 21.0 L104.4 20.9 L102.0 20.9 L101.9 20.8 L51.9 20.8Z";

export function Splash() {
  const rootRef = useRef<HTMLDivElement>(null);
  const ranRef = useRef(false);

  useEffect(() => {
    if (ranRef.current) return;
    ranRef.current = true;

    // Only show the splash on the first mount per session.
    // Next.js re-renders the root layout on internal navigation, which
    // remounts this component. Without this check, the animation would
    // replay every time the user changes pages.
    if (typeof window !== "undefined") {
      if (sessionStorage.getItem("beta-splash-shown") === "1") {
        const el = document.getElementById("beta-splash");
        if (el) el.style.display = "none";
        return;
      }
      sessionStorage.setItem("beta-splash-shown", "1");
    }

    // ---- build the blinking dots along the roads ----

    const NS = "http://www.w3.org/2000/svg";
    const T = 1.2;
    const RS = 0.7;
    const CX = 185.1;
    const CY = 187.1;
    const g = document.getElementById("beta-splash-dots");
    if (!g) return;

    function addDot(x: number, y: number, r: number, city: boolean) {
      const a = (Math.atan2(y - CY, x - CX) * 180) / Math.PI;
      const frac = (((a % 360) + 360) % 360) / 360;
      const c = document.createElementNS(NS, "circle");
      c.setAttribute("cx", x.toFixed(1));
      c.setAttribute("cy", y.toFixed(1));
      c.setAttribute("r", String(r));
      c.setAttribute("class", "dot" + (city ? " city" : ""));
      (c as SVGCircleElement).style.animationDelay = (RS + frac * T).toFixed(3) + "s";
      g!.appendChild(c);
    }

    // dots along every road: arteries densest, tributaries sparser
    document.querySelectorAll("#beta-splash-roads .road").forEach((p) => {
      const path = p as SVGPathElement;
      const minor = path.classList.contains("minor");
      const step = minor ? 20 : path.classList.contains("sec") ? 16 : 13;
      const L = path.getTotalLength();
      for (let d = 0; d <= L; d += step) {
        const pt = path.getPointAtLength(d);
        addDot(pt.x, pt.y, minor ? 1.5 : 1.9, false);
      }
    });
    TOWNS.forEach(([x, y]) => addDot(x, y, 2.8, true));
    MAJOR_CITIES.forEach(([x, y]) => addDot(x, y, 4, true));

    const timers: ReturnType<typeof setTimeout>[] = [];
    const eta = document.getElementById("beta-splash-eta");
    if (eta) {
      const steps = ["5 min", "4 min", "3 min", "2 min", "1 min", "Arriving"];
      steps.forEach((t, i) => {
        timers.push(
          setTimeout(() => {
            eta.textContent = t;
          }, 900 + i * 300)
        );
      });
    }

    const splash = document.getElementById("beta-splash");
    const start = Date.now();
    let loaded = document.readyState === "complete";
    let closed = false;

    function close() {
      if (closed || !splash) return;
      closed = true;
      splash.classList.add("done");
      setTimeout(() => {
        if (splash) splash.style.display = "none";
      }, 420);
    }

    function check() {
      if (loaded && Date.now() - start >= MIN_MS) close();
    }

    const capTimer = setTimeout(close, MAX_MS);
    const interval = setInterval(check, 100);
    const onLoad = () => {
      loaded = true;
      check();
    };
    window.addEventListener("load", onLoad);
    if (loaded) check();

    return () => {
      clearInterval(interval);
      clearTimeout(capTimer);
      timers.forEach(clearTimeout);
      window.removeEventListener("load", onLoad);
    };
  }, []);

  return (
    <>
      <style>{SPLASH_CSS}</style>
      <div ref={rootRef} id="beta-splash" role="status" aria-label="Loading B-ETA">
        <div className="stage">
          <svg viewBox="0 0 370 380" aria-hidden="true">
            <defs>
              <clipPath id="beta-splash-bw">
                <path d="M355.8 182.9 L305.3 211.3 L273.2 240.0 L261.3 265.7 L250.6 280.1 L231.2 283.2 L224.9 301.6 L221.3 313.6 L198.5 322.6 L169.4 320.7 L152.4 309.9 L137.3 305.3 L119.9 314.1 L111.2 332.6 L94.3 344.2 L76.5 361.4 L50.9 365.3 L42.9 351.8 L46.2 328.3 L25.1 291.7 L15.4 286.0 L15.4 173.6 L50.6 172.2 L51.7 35.1 L78.2 33.8 L133.2 20.4 L146.9 36.2 L169.6 21.1 L180.5 21.0 L200.6 12.4 L207.0 15.3 L220.7 46.0 L227.9 52.9 L239.2 75.2 L279.6 117.5 L294.8 121.6 L294.9 135.2 L305.4 159.6 L333.0 165.5 Z" />
              </clipPath>
            </defs>

            <path className="country" pathLength={1} d="M355.8 182.9 L305.3 211.3 L273.2 240.0 L261.3 265.7 L250.6 280.1 L231.2 283.2 L224.9 301.6 L221.3 313.6 L198.5 322.6 L169.4 320.7 L152.4 309.9 L137.3 305.3 L119.9 314.1 L111.2 332.6 L94.3 344.2 L76.5 361.4 L50.9 365.3 L42.9 351.8 L46.2 328.3 L25.1 291.7 L15.4 286.0 L15.4 173.6 L50.6 172.2 L51.7 35.1 L78.2 33.8 L133.2 20.4 L146.9 36.2 L169.6 21.1 L180.5 21.0 L200.6 12.4 L207.0 15.3 L220.7 46.0 L227.9 52.9 L239.2 75.2 L279.6 117.5 L294.8 121.6 L294.9 135.2 L305.4 159.6 L333.0 165.5 Z" />

            <g clipPath="url(#beta-splash-bw)">
                <path className="water" d="M85.2 38.9 C87.8 40.5 95.0 45.0 101.2 48.5 C107.5 52.0 115.5 55.6 122.6 60.0 C129.8 64.5 138.7 69.7 144.1 75.4 C149.4 81.2 154.2 88.9 154.8 94.7 C155.4 100.5 152.4 107.9 147.6 110.1 C142.9 112.3 132.7 110.7 126.2 108.2 C119.7 105.6 113.1 100.2 108.4 94.7 C103.6 89.2 100.6 81.9 97.7 75.4 C94.7 69.0 92.6 62.3 90.5 56.2 C88.4 50.1 86.1 41.8 85.2 38.9" />
                <ellipse className="water" cx="213.6" cy="126.3" rx="17.8" ry="8.5" transform="rotate(-8 213.6 126.3)" />
                <ellipse className="water" cx="233.3" cy="123.6" rx="10.7" ry="7.7" transform="rotate(10 233.3 123.6)" />
                <ellipse className="water" cx="188.7" cy="113.9" rx="7.1" ry="4.6" transform="rotate(0 188.7 113.9)" />
              <g transform="translate(185.1 187.1)">
                <circle className="ring-r" r="50" />
                <circle className="ring-r" r="100" />
                <circle className="ring-r" r="150" />
                <circle className="ring-r" r="200" />
                <g className="sweep">
                  <path d="M0 0 L260 0 A260 260 0 0 0 183.8 -183.8 Z" fill="rgba(255,107,0,.05)" />
                  <path d="M0 0 L260 0 A260 260 0 0 0 240.2 -99.5 Z" fill="rgba(255,107,0,.08)" />
                  <path d="M0 0 L260 0 A260 260 0 0 0 257.5 -36 Z" fill="rgba(255,107,0,.14)" />
                  <line x1="0" y1="0" x2="260" y2="0" stroke="rgba(255,107,0,.8)" strokeWidth="1.5" />
                </g>
              </g>
            </g>

            <g id="beta-splash-roads" clipPath="url(#beta-splash-bw)">
              <path className="road" pathLength={1} style={{ animationDelay: "0.25s" }} d="M219.7 317.2 C220.0 314.9 220.4 307.4 221.5 303.4 C222.6 299.3 224.6 296.6 226.1 293.0 C227.6 289.3 229.7 283.3 230.4 281.4" />
              <path className="road" pathLength={1} style={{ animationDelay: "0.28s" }} d="M230.4 281.4 C231.5 278.9 233.7 272.4 236.8 266.0 C240.0 259.6 245.2 250.3 249.3 242.9 C253.5 235.5 257.8 228.8 261.8 221.8 C265.9 214.7 270.6 208.0 273.6 200.6 C276.6 193.2 277.4 186.3 279.7 177.5 C281.9 168.6 285.9 152.4 287.2 147.4" />
              <path className="road" pathLength={1} style={{ animationDelay: "0.31s" }} d="M287.2 147.4 C284.7 144.6 277.9 135.2 272.5 130.1 C267.1 125.1 260.2 120.3 254.7 117.0 C249.2 113.8 247.4 111.8 239.3 110.5 C231.3 109.1 216.4 110.2 206.5 108.9 C196.6 107.7 190.6 104.4 179.7 103.2 C168.9 102.0 147.6 101.9 141.2 101.6" />
              <path className="road" pathLength={1} style={{ animationDelay: "0.34s" }} d="M141.2 101.6 C138.4 104.2 128.6 113.9 124.4 117.0 C120.3 120.2 120.7 116.5 116.2 120.5 C111.8 124.5 103.7 133.0 97.7 140.9 C91.6 148.8 87.5 161.8 79.8 167.8 C72.1 173.9 60.8 173.6 51.3 177.5 C41.7 181.3 29.0 188.4 22.7 190.9 C16.5 193.5 15.3 192.6 13.8 192.9" />
              <path className="road" pathLength={1} style={{ animationDelay: "0.37s" }} d="M239.3 110.5 C238.3 105.9 236.1 93.5 233.3 83.1 C230.5 72.8 225.8 57.5 222.6 48.5 C219.3 39.5 216.3 34.9 213.6 29.2 C211.0 23.6 208.0 17.1 206.9 14.6" />
              <path className="road" pathLength={1} style={{ animationDelay: "0.40s" }} d="M116.2 120.5 C114.3 116.8 108.1 105.6 104.8 98.5 C101.5 91.5 98.4 85.2 96.6 78.1 C94.8 71.1 96.0 62.6 94.1 56.2 C92.1 49.8 86.7 43.4 84.8 39.6 C82.9 35.9 83.0 34.8 82.7 33.9" />
              <path className="road" pathLength={1} style={{ animationDelay: "0.43s" }} d="M273.6 200.6 C271.1 199.5 263.8 197.2 258.6 194.0 C253.4 190.8 248.9 187.5 242.2 181.3 C235.5 175.2 230.2 163.6 218.6 157.1 C207.0 150.5 183.5 148.3 172.6 142.1 C161.7 135.8 158.2 126.5 153.0 119.7 C147.7 113.0 143.2 104.6 141.2 101.6" />
              <path className="road" pathLength={1} style={{ animationDelay: "0.46s" }} d="M79.8 167.8 C82.8 174.9 91.2 197.4 97.7 210.2 C104.1 223.0 109.3 235.5 118.7 244.5 C128.1 253.4 142.5 258.3 154.0 264.1 C165.6 269.9 178.7 274.6 187.9 279.5 C197.2 284.4 204.1 289.8 209.7 293.7 C215.3 297.7 219.5 301.8 221.5 303.4" />
              <path className="road sec" pathLength={1} style={{ animationDelay: "0.55s" }} d="M287.2 147.4 C283.5 147.8 272.6 148.0 265.4 149.4 C258.2 150.7 251.8 154.2 244.0 155.5 C236.2 156.8 222.9 156.8 218.6 157.1" />
              <path className="road sec" pathLength={1} style={{ animationDelay: "0.58s" }} d="M273.6 200.6 C276.1 199.0 284.3 194.5 288.6 190.9 C292.9 187.4 299.0 183.2 299.3 179.4 C299.6 175.5 292.7 171.4 290.4 167.8 C288.1 164.3 285.9 161.6 285.4 158.2 C284.8 154.8 286.9 149.2 287.2 147.4" />
              <path className="road sec" pathLength={1} style={{ animationDelay: "0.61s" }} d="M299.3 179.4 C302.8 179.2 314.1 177.5 320.0 178.2 C325.9 179.0 329.8 182.5 335.0 184.0 C340.2 185.5 348.4 186.6 351.1 187.1" />
              <path className="road sec" pathLength={1} style={{ animationDelay: "0.64s" }} d="M261.8 221.8 C265.4 220.1 276.1 216.3 283.2 212.1 C290.4 208.0 298.5 202.4 304.7 196.7 C310.8 191.1 317.4 181.3 320.0 178.2" />
              <path className="road sec" pathLength={1} style={{ animationDelay: "0.67s" }} d="M230.4 281.4 C227.5 279.9 220.8 275.7 212.9 272.2 C205.1 268.7 192.4 263.2 183.3 260.2 C174.2 257.3 169.1 257.1 158.3 254.5 C147.6 251.8 125.3 246.1 118.7 244.5" />
              <path className="road sec" pathLength={1} style={{ animationDelay: "0.70s" }} d="M154.0 264.1 C151.0 270.8 144.1 292.7 135.8 304.5 C127.6 316.4 115.9 327.0 104.8 335.3 C93.7 343.7 79.8 351.7 69.1 354.6 C58.4 357.5 45.3 353.0 40.6 352.6" />
              <path className="road sec" pathLength={1} style={{ animationDelay: "0.73s" }} d="M206.5 108.9 C204.4 111.7 199.7 120.0 194.0 125.5 C188.4 131.0 176.2 139.3 172.6 142.1" />
              <path className="road sec" pathLength={1} style={{ animationDelay: "0.76s" }} d="M118.7 244.5 C112.6 246.4 90.0 249.5 82.3 256.0 C74.6 262.5 77.5 274.3 72.7 283.3 C67.8 292.4 56.3 305.8 53.0 310.3" />
              <path className="road minor" pathLength={1} style={{ animationDelay: "0.80s" }} d="M218.6 157.1 L210.8 152.8" />
              <path className="road minor" pathLength={1} style={{ animationDelay: "0.83s" }} d="M287.2 147.4 C288.3 145.4 291.6 139.4 293.9 135.1 C296.3 130.8 299.9 123.9 301.1 121.6" />
              <path className="road minor" pathLength={1} style={{ animationDelay: "0.86s" }} d="M261.8 221.8 C260.0 221.2 254.1 220.0 251.1 218.7 C248.1 217.4 245.2 214.8 244.0 214.0" />
              <path className="road minor" pathLength={1} style={{ animationDelay: "0.89s" }} d="M230.4 281.4 L238.6 271.0" />
              <path className="road minor" pathLength={1} style={{ animationDelay: "0.92s" }} d="M230.4 281.4 C230.1 282.8 228.3 287.0 228.6 289.9 C228.9 292.8 231.6 297.3 232.2 298.8" />
              <path className="road minor" pathLength={1} style={{ animationDelay: "0.95s" }} d="M209.7 293.7 C211.3 292.7 215.5 289.3 219.0 287.2 C222.4 285.1 228.5 282.4 230.4 281.4" />
              <path className="road minor" pathLength={1} style={{ animationDelay: "0.98s" }} d="M96.6 78.1 C95.3 76.4 91.2 71.7 88.7 67.8 C86.2 63.8 82.8 56.5 81.6 54.3" />
              <path className="road minor" pathLength={1} style={{ animationDelay: "1.01s" }} d="M206.9 14.6 C204.7 15.1 198.2 16.7 194.0 17.7 C189.8 18.7 183.6 20.3 181.5 20.8" />
              <path className="road minor" pathLength={1} style={{ animationDelay: "1.04s" }} d="M141.2 101.6 C142.3 100.3 144.8 96.4 147.6 93.9 C150.5 91.5 156.5 88.2 158.3 87.0" />
              <path className="road minor" pathLength={1} style={{ animationDelay: "1.07s" }} d="M210.8 152.8 C208.6 154.1 204.0 161.9 197.6 160.1 C191.2 158.4 176.8 145.1 172.6 142.1" />
              <path className="road minor" pathLength={1} style={{ animationDelay: "1.10s" }} d="M79.8 167.8 C76.2 165.6 65.5 157.6 58.4 154.4 C51.3 151.2 40.6 149.6 37.0 148.6" />
              <path className="road minor" pathLength={1} style={{ animationDelay: "1.13s" }} d="M187.9 279.5 C185.4 281.7 176.9 288.5 172.6 293.0 C168.3 297.5 163.7 304.2 161.9 306.4" />
              <path className="road minor" pathLength={1} style={{ animationDelay: "1.16s" }} d="M285.4 158.2 C283.2 159.2 277.0 158.0 272.5 164.0 C268.1 170.0 260.9 189.0 258.6 194.0" />
              <path className="road minor" pathLength={1} style={{ animationDelay: "1.19s" }} d="M239.3 110.5 C241.3 108.8 246.8 103.1 251.1 100.5 C255.5 97.8 263.0 95.7 265.4 94.7" />
              <path className="road minor" pathLength={1} style={{ animationDelay: "1.22s" }} d="M154.0 264.1 C157.1 262.8 167.7 257.0 172.6 256.4 C177.5 255.8 181.5 259.6 183.3 260.2" />
            </g>
            <g id="beta-splash-dots" clipPath="url(#beta-splash-bw)" />
          </svg>

          {/* The B-ETA logo, traced from icon.png as one vector path. It lands on the map and fades into the wordmark. */}
          <div className="logo">
            <svg viewBox="49 19 133 239" role="img" aria-label="B-ETA logo">
              <path fill="#FF6B00" fillRule="evenodd" d={LOGO_PATH} />
            </svg>
          </div>
        </div>

        <div className="word" aria-label="B-ETA">
          <span>B</span>
          <span>-</span>
          <span>E</span>
          <span>T</span>
          <span>A</span>
        </div>
        <div className="tag">Live buses &middot; Real ETAs</div>

        <div className="route" aria-hidden="true">
          <svg viewBox="0 0 360 80">
            <path id="beta-splash-route" className="track" d="M20 55 C70 55 90 20 140 20 S220 58 270 48 S320 28 340 28" />
            <path className="trail" pathLength={1} d="M20 55 C70 55 90 20 140 20 S220 58 270 48 S320 28 340 28" />
            <circle className="stop" cx="20" cy="55" r="6" style={{ animationDelay: "1.0s" }} />
            <circle className="stop" cx="140" cy="20" r="6" style={{ animationDelay: "1.45s" }} />
            <circle className="stop" cx="270" cy="48" r="6" style={{ animationDelay: "1.95s" }} />
            <circle className="stop" cx="340" cy="28" r="6" style={{ animationDelay: "2.5s" }} />
            <g>
              <rect x="-10" y="-13" width="16" height="3" rx="1.2" fill="#FF6B00" />
              <rect x="-23" y="-10" width="46" height="18" rx="5" fill="#FF6B00" />
              <rect x="-19" y="-7" width="31" height="7" rx="1.5" fill="#0A0A0A" />
              <rect x="-9" y="-7" width="1.2" height="7" fill="#FF6B00" />
              <rect x="1" y="-7" width="1.2" height="7" fill="#FF6B00" />
              <path d="M14 -7 H19 Q22 -5 22.5 0 H14 Z" fill="#0A0A0A" />
              <rect x="-16" y="3" width="11" height="4" rx="1" fill="none" stroke="#0A0A0A" strokeOpacity=".55" strokeWidth="1" />
              <rect x="20.5" y="3" width="2.5" height="2.5" rx=".8" fill="#fff" />
              <circle cx="-12" cy="8.5" r="3.4" fill="#0A0A0A" stroke="#FF6B00" strokeWidth="1.6" />
              <circle cx="12" cy="8.5" r="3.4" fill="#0A0A0A" stroke="#FF6B00" strokeWidth="1.6" />
              <animateMotion dur="1.6s" begin="1.0s" fill="freeze" calcMode="spline" keyTimes="0;1" keySplines=".45 .1 .35 1">
                <mpath href="#beta-splash-route" />
              </animateMotion>
            </g>
          </svg>
        </div>

        <div className="eta">
          <i />
          <span>Next coach</span>
          <b id="beta-splash-eta">5 min</b>
        </div>
      </div>
    </>
  );
}

const SPLASH_CSS = `
#beta-splash {
  --bg:#0A0A0A; --accent:#FF6B00; --text:#F5F5F7; --muted:#8E8E93; --T:1.2s;
  position:fixed; inset:0; z-index:9999;
  display:flex; flex-direction:column; align-items:center; justify-content:center;
  padding:env(safe-area-inset-top) 20px env(safe-area-inset-bottom);
  background:radial-gradient(110% 70% at 50% 35%, #1c0d03 0%, #0A0A0A 60%);
  color:var(--text);
  font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
  transition:opacity .4s ease;
  overflow:hidden;
}
#beta-splash * { box-sizing:border-box; margin:0; }
#beta-splash.done { opacity:0; pointer-events:none; }
#beta-splash .stage {position:relative; width:min(360px,88vw); max-height:44vh; aspect-ratio:370/380; animation:betaSplashFadeIn .5s .05s both;}
#beta-splash .stage > svg {width:100%; height:100%; overflow:visible;}
#beta-splash .country {fill:rgba(255,107,0,.07); stroke:rgba(255,107,0,.85); stroke-width:1.8; stroke-linejoin:round;
             stroke-dasharray:1; stroke-dashoffset:1; animation:betaSplashDraw .7s ease-out .05s forwards, betaSplashFillIn .5s .45s both;}
@keyframes betaSplashFillIn {from{fill:rgba(255,107,0,0)} to{fill:rgba(255,107,0,.09)}}
#beta-splash .ring-r {fill:none; stroke:rgba(255,107,0,.12); stroke-width:1; animation:betaSplashFadeIn .4s .5s both;}
#beta-splash .road {fill:none; stroke:rgba(255,107,0,.55); stroke-width:1.7; stroke-linecap:round; stroke-linejoin:round;
          stroke-dasharray:1; stroke-dashoffset:1; animation:betaSplashDraw .9s cubic-bezier(.4,.1,.3,1) forwards;}
#beta-splash .road.sec {stroke:rgba(255,107,0,.36); stroke-width:1.15;}
#beta-splash .road.minor {stroke:rgba(255,107,0,.24); stroke-width:.8;}
#beta-splash .water {fill:rgba(255,107,0,.10); stroke:rgba(255,107,0,.22); stroke-width:.6; opacity:0; animation:betaSplashFadeIn .6s .5s forwards;}
#beta-splash .sweep {transform-origin:0 0; animation:betaSplashSpin var(--T) linear .7s infinite; opacity:0; animation-name:betaSplashSpin,betaSplashFadeIn; animation-duration:var(--T),.3s; animation-delay:.7s,.65s; animation-iteration-count:infinite,1; animation-timing-function:linear,ease; animation-fill-mode:none,forwards;}
@keyframes betaSplashSpin {to{transform:rotate(360deg)}}
#beta-splash .dot {fill:var(--accent); opacity:0; transform-box:fill-box; transform-origin:center; animation:betaSplashBlip var(--T) linear infinite;}
#beta-splash .dot.city {filter:drop-shadow(0 0 4px rgba(255,107,0,.9));}
@keyframes betaSplashBlip {0%{opacity:1; transform:scale(2.6)} 10%{opacity:1; transform:scale(1)} 100%{opacity:.14; transform:scale(1)}}
#beta-splash .logo {position:absolute; left:50%; top:50%; width:25%; transform:translate(-50%,-50%); animation:betaSplashLogo 2.2s cubic-bezier(.3,.7,.3,1) .1s both;}
#beta-splash .logo svg {width:100%; display:block; overflow:visible; filter:drop-shadow(0 6px 28px rgba(255,107,0,.3));}
@keyframes betaSplashLogo {0%   { opacity:0; transform:translate(-50%,-50%) scale(.6); filter:blur(0); }
    14%  { opacity:1; transform:translate(-50%,-50%) scale(1); filter:blur(0); }
    74%  { opacity:1; transform:translate(-50%,-50%) scale(1); filter:blur(0); }
    100% { opacity:0; transform:translate(-50%,-50%) scale(1.25); filter:blur(6px); }}
@keyframes betaSplashBeat {0%,100%{transform:scale(1)} 50%{transform:scale(1.18)}}
#beta-splash .word {margin-top:14px; font-size:32px; font-weight:800; letter-spacing:.14em; display:flex; gap:.04em;}
#beta-splash .word span {opacity:0; transform:translateY(14px); animation:betaSplashRise .5s cubic-bezier(.2,.9,.3,1) both;}
#beta-splash .word span:nth-child(1) {animation-delay:1.75s}
#beta-splash .word span:nth-child(2) {animation-delay:1.79s;color:var(--accent)}
#beta-splash .word span:nth-child(3) {animation-delay:1.83s}
#beta-splash .word span:nth-child(4) {animation-delay:1.87s}
#beta-splash .word span:nth-child(5) {animation-delay:1.91s}
#beta-splash .tag {margin-top:6px; font-size:12px; letter-spacing:.22em; text-transform:uppercase; color:var(--muted); animation:betaSplashFadeIn .4s 2.15s both;}
#beta-splash .route {margin-top:20px; width:min(340px,86vw); animation:betaSplashFadeIn .3s .7s both;}
#beta-splash .route svg {width:100%; height:auto; overflow:visible;}
#beta-splash .track {fill:none; stroke:rgba(255,255,255,.12); stroke-width:3; stroke-linecap:round;}
#beta-splash .trail {fill:none; stroke:var(--accent); stroke-width:3; stroke-linecap:round; stroke-dasharray:1; stroke-dashoffset:1; animation:betaSplashDraw 1.6s cubic-bezier(.45,.1,.35,1) 1.0s forwards;}
#beta-splash .stop {fill:#0A0A0A; stroke:var(--accent); stroke-width:3; transform-box:fill-box; transform-origin:center; transform:scale(0); animation:betaSplashPop .25s cubic-bezier(.2,.9,.3,1.4) both;}
#beta-splash .eta {margin-top:16px; display:inline-flex; align-items:center; gap:10px; padding:8px 16px; border-radius:999px;
         background:rgba(255,107,0,.16); border:1px solid rgba(255,107,0,.35); font-size:14px; font-weight:600;
         animation:betaSplashFadeIn .3s .9s both; font-variant-numeric:tabular-nums;}
#beta-splash .eta i {width:8px; height:8px; border-radius:50%; background:var(--accent); animation:betaSplashBeat 1.2s ease-in-out infinite;}
#beta-splash .eta b {color:var(--accent); min-width:4.6ch; display:inline-block;}
@keyframes betaSplashFadeIn {from{opacity:0} to{opacity:1}}
@keyframes betaSplashRise {to{opacity:1; transform:none}}
@keyframes betaSplashDraw {to{stroke-dashoffset:0}}
@keyframes betaSplashPop {to{transform:scale(1)}}
@media (prefers-reduced-motion:reduce) { #beta-splash *, #beta-splash *::before {animation-duration:.01ms !important; animation-delay:0s !important; animation-iteration-count:1 !important;} #beta-splash .country, #beta-splash .road, #beta-splash .trail {stroke-dashoffset:0;} #beta-splash .logo {opacity:0;} #beta-splash .dot {opacity:.5;} }
`;
