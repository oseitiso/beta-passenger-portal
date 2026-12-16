$ErrorActionPreference = "Stop"
$root = "C:\dev\beta-passenger-portal"
$file = Join-Path $root "src\components\map\PassengerMap.tsx"
if (-not (Test-Path -LiteralPath $file)) { throw "Not found: $file" }

$bak = Join-Path $env:TEMP "PassengerMap.tsx.bak"
Copy-Item -LiteralPath $file $bak -Force
$utf8 = New-Object System.Text.UTF8Encoding($false)
$src = [System.IO.File]::ReadAllText($file, $utf8)
$crlf = $src.Contains("`r`n")
$s = $src -replace "`r`n", "`n"

if ($s.Contains("pickRotatedFit")) { throw "Already patched." }

# 1. import the plugin right after the leaflet import
$m = [regex]::Match($s, '(?m)^import\s+(?:\*\s+as\s+)?L\b[^;\n]*from\s+["'']leaflet["''];?[ \t]*$')
if (-not $m.Success) { throw "Could not find the leaflet import line. Nothing changed." }
$s = $s.Insert($m.Index + $m.Length, "`nimport `"leaflet-rotate`";")

# 2. replace BookedRouteFit with the rotated version
$fi = $s.IndexOf("function BookedRouteFit(")
$fe = $s.IndexOf("function MapResizeController(")
if ($fi -lt 0 -or $fe -lt 0 -or $fe -lt $fi) { throw "Could not locate BookedRouteFit. Nothing changed." }
$start = $fi
$ci = $s.LastIndexOf("/**", $fi)
if ($ci -ge 0 -and ($fi - $ci) -lt 600 -and $s.Substring($ci, $fi - $ci) -notmatch "\n\}\n") { $start = $ci }

$new = @'
type RotatableMap = L.Map & {
  setBearing?: (deg: number) => void;
  getBearing?: () => number;
};

/**
 * Rotate the map so the route runs up the screen (or across it on a wide
 * screen), whichever lets the whole route be shown at the larger zoom.
 * Uses the map's own projection, so it works for any rotation direction.
 */
function pickRotatedFit(map: L.Map, pts: [number, number][]): boolean {
  const m = map as RotatableMap;
  if (typeof m.setBearing !== "function" || pts.length < 2) return false;
  const size = map.getSize();
  const pad = 70;
  const availW = size.x - pad * 2;
  const availH = size.y - pad * 2;
  if (availW <= 0 || availH <= 0) return false;

  const rad = Math.PI / 180;
  const first = pts[0];
  const last = pts[pts.length - 1];
  const dLng = (last[1] - first[1]) * rad;
  const yy = Math.sin(dLng) * Math.cos(last[0] * rad);
  const xx =
    Math.cos(first[0] * rad) * Math.sin(last[0] * rad) -
    Math.sin(first[0] * rad) * Math.cos(last[0] * rad) * Math.cos(dLng);
  const route = ((Math.atan2(yy, xx) / rad) + 360) % 360;

  // Direction that should point up the screen: travel up, travel to the right, travel to the left.
  const ups = [route, route - 90, route + 90];
  const baseCenter = L.latLngBounds(pts).getCenter();
  let best: { z: number; bearing: number; center: L.LatLng } | null = null;

  for (const up of ups) {
    const bearing = (((-up) % 360) + 360) % 360;
    m.setBearing(bearing);
    for (let z = 14; z >= 2; z--) {
      map.setView(baseCenter, z, { animate: false });
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const p of pts) {
        const c = map.latLngToContainerPoint(p);
        if (c.x < minX) minX = c.x;
        if (c.y < minY) minY = c.y;
        if (c.x > maxX) maxX = c.x;
        if (c.y > maxY) maxY = c.y;
      }
      if (maxX - minX <= availW && maxY - minY <= availH) {
        const target = L.point(
          size.x / 2 + ((minX + maxX) / 2 - size.x / 2),
          size.y / 2 + ((minY + maxY) / 2 - size.y / 2)
        );
        const center = map.containerPointToLatLng(target);
        if (!best || z > best.z) best = { z, bearing, center };
        break;
      }
    }
  }

  if (!best) {
    m.setBearing(0);
    return false;
  }
  m.setBearing(best.bearing);
  map.setView(best.center, best.z, { animate: false });
  return true;
}

/** Small compass button, shown only while the map is rotated. Tap to turn north back up. */
function NorthButton() {
  const map = useMap();
  useEffect(() => {
    const m = map as RotatableMap;
    if (typeof m.setBearing !== "function" || typeof m.getBearing !== "function") return undefined;
    const ctl = new L.Control({ position: "topright" });
    let btn: HTMLButtonElement | null = null;
    const sync = () => {
      if (!btn) return;
      const b = m.getBearing ? m.getBearing() : 0;
      const off = Math.abs(((b + 180) % 360) - 180) < 1;
      btn.style.display = off ? "none" : "flex";
      const svg = btn.firstChild as HTMLElement | null;
      if (svg) svg.style.transform = "rotate(" + b + "deg)";
    };
    ctl.onAdd = () => {
      const el = L.DomUtil.create("button", "") as HTMLButtonElement;
      btn = el;
      el.type = "button";
      el.setAttribute("aria-label", "Turn map to north");
      el.style.cssText =
        "width:44px;height:44px;border-radius:12px;border:1px solid rgba(0,0,0,.2);background:#fff;" +
        "box-shadow:0 2px 8px rgba(0,0,0,.25);align-items:center;justify-content:center;cursor:pointer;padding:0;display:none";
      el.innerHTML =
        '<svg viewBox="0 0 24 24" width="26" height="26" style="transition:transform .2s">' +
        '<path d="M12 2 L17 13 L12 11 L7 13 Z" fill="#dc2626"/>' +
        '<path d="M12 22 L17 13 L12 11 L7 13 Z" fill="#6b7280"/></svg>';
      L.DomEvent.disableClickPropagation(el);
      L.DomEvent.on(el, "click", () => {
        if (m.setBearing) m.setBearing(0);
      });
      sync();
      return el;
    };
    ctl.addTo(map);
    map.on("rotate", sync);
    return () => {
      map.off("rotate", sync);
      ctl.remove();
    };
  }, [map]);
  return null;
}

/**
 * When a booking is accepted, show the passenger's route once: boarding stop
 * to drop-off stop (or bus to drop-off once on board). The map is turned so
 * the whole route fits on screen. It runs once per booking, so the passenger
 * can still pan and zoom freely afterwards. Without a booking the map is
 * turned back to north.
 */
function BookedRouteFit({ fitKey, points }: { fitKey: string | null; points: [number, number][] }) {
  const map = useMap();
  const pointsRef = useRef(points);
  pointsRef.current = points;
  const doneRef = useRef<string | null>(null);

  useEffect(() => {
    if (fitKey) return;
    const m = map as RotatableMap;
    if (m.getBearing && m.setBearing && Math.abs(m.getBearing()) > 0.5) m.setBearing(0);
    doneRef.current = null;
  }, [fitKey, map]);

  useEffect(() => {
    if (!fitKey || doneRef.current === fitKey) return undefined;
    const t = window.setTimeout(() => {
      const pts = pointsRef.current;
      if (pts.length === 0) return;
      doneRef.current = fitKey;
      map.invalidateSize({ animate: false });
      if (pts.length === 1) {
        map.flyTo(pts[0], 13, { duration: 1.2 });
      } else if (!pickRotatedFit(map, pts)) {
        map.fitBounds(L.latLngBounds(pts), { padding: [70, 70], maxZoom: 14, animate: true });
      }
    }, 500);
    return () => window.clearTimeout(t);
  }, [fitKey, map]);

  return null;
}

'@
$new = $new -replace "`r`n", "`n"
$s = $s.Substring(0, $start) + $new + $s.Substring($fe)

# 3. turn rotation on in MapContainer
$mc = [regex]::Matches($s, '<MapContainer\b')
if ($mc.Count -ne 1) { throw "Expected exactly one <MapContainer, found $($mc.Count). Nothing changed." }
$ins = "<MapContainer`n        {...({ rotate: true, bearing: 0, touchRotate: false, shiftKeyRotate: false, rotateControl: false } as object)}"
$s = $s.Substring(0, $mc[0].Index) + $ins + $s.Substring($mc[0].Index + $mc[0].Length)

# 4. add the north button next to BookedRouteFit
$bf = [regex]::Match($s, '(?m)^([ \t]*)<BookedRouteFit\b')
if ($bf.Success) {
  $s = $s.Insert($bf.Index, $bf.Groups[1].Value + "<NorthButton />`n")
} else {
  Write-Warning "Could not find <BookedRouteFit in JSX. Rotation works, but add <NorthButton /> inside the map yourself."
}

if ($crlf) { $s = $s -replace "`n", "`r`n" }
[System.IO.File]::WriteAllText($file, $s, $utf8)

# 5. types for the plugin
$td = Join-Path $root "src\types"
if (-not (Test-Path -LiteralPath $td)) { New-Item -ItemType Directory -Path $td | Out-Null }
[System.IO.File]::WriteAllText((Join-Path $td "leaflet-rotate.d.ts"), 'declare module "leaflet-rotate";' + "`n", $utf8)

Write-Host "Patched. Backup: $bak"
Set-Location $root
npm install leaflet-rotate
npx tsc --noEmit
Write-Host "tsc exit code: $LASTEXITCODE"
