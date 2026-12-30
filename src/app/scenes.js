/*
 * The big scenes: a village burning whoever it voted out, a night that bites or closes its mouth on
 * nothing, everybody standing there when it is over, and what they really were. Drawn by hand, frame by frame, like a print that will not
 * keep still. Loaded only once a game is on, and painted ahead while people are still talking.
 */

const INK = '#070304', BONE = '#eadfc4', BLOOD = '#b0101c', EMBER = '#ff6a1c'
const TAU = Math.PI * 2, { sin, cos, abs, min, max, floor, hypot, atan2 } = Math
const clamp = (x, a = 0, b = 1) => max(a, min(b, x)), mix = (a, b, k) => a + (b - a) * k
/** How far along something is between two moments, eased. */
const part = (t, from, to, ease = (k) => k) => ease(clamp((t - from) / (to - from)))
const soft = (k) => k * k * (3 - 2 * k), late = (k) => k * k * k, early = (k) => 1 - (1 - k) ** 3
const dice = (seed) => { let s = seed | 0; return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }
const hash = (x, y) => { let n = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263); n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296 }
const noise = (x, y = 0) => { const i = floor(x), j = floor(y), u = soft(x - i), v = soft(y - j); return mix(mix(hash(i, j), hash(i + 1, j), u), mix(hash(i, j + 1), hash(i + 1, j + 1), u), v) }
/** The pictures of the scene being painted. They weigh up to 120 MB, which a phone wants back as soon as the scene is over. */
let pictures = []
const paper = (w, h, draw) => { const c = document.createElement('canvas'); pictures.push(c); c.width = max(1, w | 0); c.height = max(1, h | 0); draw(c.getContext('2d'), c.width, c.height); return c }
/** Soft light, painted once for each colour and then only laid down. */
const lights = new Map()
const glow = (c, x, y, r, colour, a = 1) => {
  if (a <= 0.01) return
  let light = lights.get(colour)
  if (!light) { const own = pictures; pictures = []; light = paper(96, 96, (g) => { const k = g.createRadialGradient(48, 48, 0, 48, 48, 48); k.addColorStop(0, colour); k.addColorStop(1, `${colour}00`); g.fillStyle = k; g.fillRect(0, 0, 96, 96) }); lights.set(colour, light); pictures = own }
  const before = c.globalAlpha; c.globalAlpha = before * min(1, a); c.drawImage(light, x - r, y - r, 2 * r, 2 * r); c.globalAlpha = before
}
const poly = (c, pts) => { c.beginPath(); pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath() }

/** A tapering, ragged stroke along a bent line: limbs, branches, flames, fingers. */
function limb(c, pts, from, to, rough = 0.35, seed = 1, swell = 0) {
  const left = [], right = [], n = 5
  for (let i = 0; i < pts.length - 1; i++) {
    const [p0, p1, p2, p3] = [pts[max(0, i - 1)], pts[i], pts[i + 1], pts[min(pts.length - 1, i + 2)]]
    for (let j = 0; j <= n; j++) {
      if (j === n && i < pts.length - 2) continue
      const k = j / n, at = (a) => 0.5 * (2 * p1[a] + (p2[a] - p0[a]) * k + (2 * p0[a] - 5 * p1[a] + 4 * p2[a] - p3[a]) * k * k + (3 * p1[a] - p0[a] - 3 * p2[a] + p3[a]) * k * k * k)
      const way = (a) => 0.5 * (p2[a] - p0[a] + 2 * (2 * p0[a] - 5 * p1[a] + 4 * p2[a] - p3[a]) * k + 3 * (3 * p1[a] - p0[a] - 3 * p2[a] + p3[a]) * k * k)
      const dx = way(0), dy = way(1), l = hypot(dx, dy) || 1, along = (i + k) / (pts.length - 1), w = (mix(from, to, along) + sin(along * Math.PI) * swell) / 2, step = i * n + j
      const a = w * (1 + (hash(step, seed) - 0.5) * 2 * rough), b = w * (1 + (hash(step, seed + 57) - 0.5) * 2 * rough), x = at(0), y = at(1)
      left.push([x - (dy / l) * a, y + (dx / l) * a]); right.push([x + (dy / l) * b, y - (dx / l) * b])
    }
  }
  poly(c, [...left, ...right.reverse()]); c.fill()
}

/** A sky of thousands of strokes that turn around the moon. */
const skyOf = (w, h, colours, mx, my, seed, dense = 1) => paper(w * 1.1, h * 1.04, (c, W, H) => {
  const r = dice(seed), u = min(w, h)
  const g = c.createLinearGradient(0, 0, 0, H); colours.forEach((x, i) => g.addColorStop(i / (colours.length - 1), x[0])); c.fillStyle = g; c.fillRect(0, 0, W, H)
  c.lineCap = 'round'
  for (let i = 0, all = 3600 * dense; i < all; i++) {
    let x = r() * W, y = r() * H
    const band = colours[clamp(floor((y / H + (r() - 0.5) * 0.22) * colours.length), 0, colours.length - 1)]
    c.strokeStyle = band[floor(r() * band.length)]; c.lineWidth = u * (0.0015 + r() * 0.006); c.globalAlpha = 0.35 + r() * 0.5
    c.beginPath(); c.moveTo(x, y)
    for (let j = 0; j < 13; j++) {
      const dx = x - mx * 1.05, dy = y - my, d = hypot(dx, dy) / u, round = clamp(1.25 - d * 1.1), wave = 0.75 * sin((x / u) * 3.4 + (y / u) * 5) + (noise((x / u) * 4 + 9, (y / u) * 4) - 0.5) * 2.4
      const turn = atan2(dy, dx) + Math.PI / 2, a = atan2(mix(sin(wave), sin(turn), round), mix(cos(wave), cos(turn), round))
      x += cos(a) * u * 0.012; y += sin(a) * u * 0.012; c.lineTo(x, y)
    }
    c.stroke()
  }
})
/** The same sky, never quite still. It is painted at the size it is shown, so moving it is only copying. */
function drawSky(c, sky, w, h, t, sway = 1) {
  const n = 26, u = min(w, h), sh = Math.ceil(h / n), side = floor((sky.width - w) / 2)
  for (let i = 0; i < n; i++) { const y = i * sh, x = Math.round(side - (sin(i * 0.54 + t * 0.0016) * u * 0.02 + sin(i * 0.19 - t * 0.0009) * u * 0.014) * sway); c.drawImage(sky, clamp(x, 0, 2 * side), y, w, min(sh, h - y), 0, y, w, min(sh, h - y)) }
}

/** The moon, scarred and engraved. `shade` slides across it from the side, until only a ring is left. */
const moonOf = (r, tones, shade = 0) => paper(r * 2.4, r * 2.4, (c, W) => {
  const x = W / 2, d = dice(17); c.save(); c.beginPath(); c.arc(x, x, r, 0, TAU); c.clip()
  const g = c.createRadialGradient(x - r * 0.35, x - r * 0.4, r * 0.1, x, x, r * 1.05); tones.forEach((q, i) => g.addColorStop(i / (tones.length - 1), q)); c.fillStyle = g; c.fillRect(0, 0, W, W); c.lineCap = 'round'
  // Seas: patches of short strokes that follow the curve
  for (let i = 0; i < 620; i++) { const a = d() * TAU, q = Math.sqrt(d()) * r, px = x + cos(a) * q, py = x + sin(a) * q, sea = noise(px / r * 2.1 + 3, py / r * 2.1 + 8); if (sea < 0.5) continue; c.strokeStyle = INK; c.globalAlpha = 0.16 + (sea - 0.5) * 1.1; c.lineWidth = r * (0.008 + d() * 0.016); c.beginPath(); c.moveTo(px, py); c.quadraticCurveTo(px + r * 0.05, py + r * 0.02 * (py - x) / r, px + r * (0.08 + d() * 0.07), py + r * 0.05 * (px - x) / r); c.stroke() }
  for (let i = 0; i < 15; i++) { const a = d() * TAU, q = d() * r * 0.84, px = x + cos(a) * q, py = x + sin(a) * q, k = r * (0.03 + d() ** 2 * 0.13); c.globalAlpha = 0.6; c.strokeStyle = INK; for (let j = 0; j < 3; j++) { c.lineWidth = r * 0.012; c.beginPath(); c.arc(px, py, k * (1 - j * 0.2), 2.4 + j * 0.2, 5.6 - j * 0.3); c.stroke() } c.strokeStyle = tones[0]; c.beginPath(); c.arc(px, py, k * 1.04, -0.4, 1.9); c.stroke() }
  for (let i = 0; i < 70; i++) { const a = -0.5 + d() * 2.5, q = r * (0.8 + d() * 0.2); c.globalAlpha = 0.3; c.strokeStyle = INK; c.lineWidth = r * 0.013; c.beginPath(); c.arc(x, x, q, a, a + 0.12 + d() * 0.3); c.stroke() }
  c.globalAlpha = 1; if (shade > 0) { c.fillStyle = '#05060c'; c.beginPath(); c.arc(x + r * 2.05 * (1 - shade), x - r * 0.25 * (1 - shade), r * 0.955, 0, TAU); c.fill() }
  c.restore(); c.strokeStyle = shade > 0.98 ? tones[0] : INK; c.lineWidth = r * 0.03; c.beginPath(); c.arc(x, x, r, 0, TAU); c.stroke()
})
/** The moon. It is only a moon, until its skin tears and there is something underneath. The gaze runs from -1 to 1 each way. */
function moonEye(c, x, y, r, open, lookX, lookY, iris, small, disc) {
  c.save(); c.beginPath(); c.arc(x, y, r, 0, TAU); c.clip()
  c.lineCap = 'round'; c.drawImage(disc, x - disc.width / 2, y - disc.height / 2)
  if (open > 0.01) {
    c.translate(x, y); c.rotate(-0.13)
    const half = r * 0.9 * clamp(open * 1.8), gap = r * 0.47 * open ** 1.3, n = 30
    /** The torn edge, above or below, drawn back by so much. */
    const edge = (up, back) => Array.from({ length: n + 1 }, (_, k) => { const p = (k / n) * 2 - 1, high = (1 - p * p) ** 0.62; return [p * (half + back), up * (gap + back) * high * (up > 0 ? 0.8 : 1) + (hash(k, up + 71) - 0.5) * r * 0.075 * high * (0.4 + open)] }), hole = (back) => [...edge(-1, back), ...edge(1, back).reverse()]
    // It splits all the way across the face of the moon
    for (let k = 0; k < 30; k++) { const p = hash(k, 81) * 2 - 1, up = k % 2 ? 1 : -1, l = r * (0.18 + 0.75 * hash(k, 82) ** 2) * open; let a = up * (Math.PI / 2) - up * p * 0.9, px = p * half, py = up * gap * (1 - p * p) ** 0.62; const pts = [[px, py]]; for (let q = 0; q < 5; q++) { a += (hash(q, k + 90) - 0.5) * 1.2; px += cos(a) * l * 0.2; py += sin(a) * l * 0.2; pts.push([px, py]) } c.fillStyle = k % 3 ? '#2a0507' : '#7d0f14'; limb(c, pts, r * 0.036, 0.5, 0.35, k) }
    for (const [back, colour] of [[r * 0.085, '#2a0406'], [r * 0.055, '#8f1218'], [r * 0.026, '#d0453a'], [r * 0.008, '#4a070b'], [0, '#080203']]) { c.fillStyle = colour; poly(c, hole(back)); c.fill() }
    c.save(); poly(c, hole(-r * 0.012)); c.clip()
    // Wet, and too large for where it sits. It rolls down into view.
    const by = mix(r * 0.1, 0, open), ball = r * 0.7, b = c.createRadialGradient(-r * 0.12, by - r * 0.08, r * 0.04, 0, by, ball); [['#fffbe9', 0], ['#efe0bd', 0.34], ['#cf9b76', 0.62], ['#7a1c18', 0.86], ['#1c0405', 1]].forEach(([q, k]) => b.addColorStop(k, q)); c.fillStyle = b; c.beginPath(); c.arc(0, by, ball, 0, TAU); c.fill()
    const ix = lookX * r * 0.3, iy = mix(-r * 0.8, by + lookY * r * 0.15, soft(clamp(open * 1.5 - 0.5))), ir = r * 0.215
    for (let k = 0; k < 54; k++) { const a = hash(k, 101) * TAU, from = ball * 1.02, to = ir * (1.25 + 1.1 * hash(k, 102)); let px = cos(a) * from, py = by + sin(a) * from; const pts = [[px, py]]; for (let q = 1; q <= 4; q++) { const m = q / 4, w = (hash(q, k + 110) - 0.5) * r * 0.16 * (1 - m * 0.4); pts.push([mix(px, ix + cos(a) * to, m) - sin(a) * w, mix(py, iy + sin(a) * to, m) + cos(a) * w]) } c.fillStyle = k % 4 ? '#a3141a' : '#5a0a0e'; limb(c, pts, r * (0.012 + 0.018 * hash(k, 103)), 0.4, 0.3, k) }
    // A clouded iris around a pupil no bigger than a pinprick
    c.fillStyle = iris[2]; c.beginPath(); c.arc(ix, iy, ir * 1.1, 0, TAU); c.fill(); const v = c.createRadialGradient(ix, iy, ir * 0.1, ix, iy, ir); v.addColorStop(0, iris[1]); v.addColorStop(0.45, iris[0]); v.addColorStop(1, iris[2]); c.fillStyle = v; c.beginPath(); c.arc(ix, iy, ir, 0, TAU); c.fill()
    for (let k = 0; k < 64; k++) { const a = (k / 64) * TAU + hash(k, 121) * 0.1; c.fillStyle = k % 3 ? iris[2] : iris[1]; c.globalAlpha = 0.75; limb(c, [[ix + cos(a) * ir * 0.98, iy + sin(a) * ir * 0.98], [ix + cos(a + 0.08) * ir * 0.65, iy + sin(a + 0.08) * ir * 0.65], [ix + cos(a) * ir * (0.28 + 0.25 * hash(k, 122)), iy + sin(a) * ir * (0.28 + 0.25 * hash(k, 122))]], r * 0.012, 0.4, 0.2, k) }
    c.globalAlpha = 1; c.fillStyle = INK; poly(c, Array.from({ length: 18 }, (_, k) => { const a = (k / 18) * TAU, w = ir * 0.3 * small * (1 + (hash(k, 131) - 0.5) * 0.5); return [ix + cos(a) * w, iy + sin(a) * w] })); c.fill()
    c.fillStyle = 'rgb(255 253 240 / 0.95)'; c.beginPath(); c.ellipse(ix - ir * 0.42, iy - ir * 0.5, ir * 0.17, ir * 0.1, -0.6, 0, TAU); c.fill(); c.globalAlpha = 0.5; c.beginPath(); c.ellipse(r * 0.34, by + r * 0.17, r * 0.1, r * 0.022, -0.5, 0, TAU); c.fill(); c.globalAlpha = 1
    const shade = c.createLinearGradient(0, -gap, 0, gap); shade.addColorStop(0, 'rgb(10 1 2 / 0.92)'); shade.addColorStop(0.36, 'rgb(20 2 3 / 0.12)'); shade.addColorStop(0.8, 'transparent'); shade.addColorStop(1, 'rgb(60 4 6 / 0.55)'); c.fillStyle = shade; c.fillRect(-r, -r, 2 * r, 2 * r)
    c.restore()
    // Skin that has not let go yet
    for (let k = 0; k < 8; k++) { const p = [-0.78, -0.62, -0.5, 0.44, 0.57, 0.68, 0.8, -0.88][k], high = (1 - p * p) ** 0.62, thin = r * 0.03 * (1.2 - open * 0.75); c.fillStyle = k % 2 ? '#8f1218' : '#c07a5c'; limb(c, [[p * half, -gap * high * 1.05], [p * half + r * 0.02 * (hash(k, 141) - 0.5), 0], [p * half + r * 0.05 * (hash(k, 142) - 0.5), gap * high * 0.86]], thin * 1.9, thin * 1.9, 0.2, k, -thin * 1.5) }
  }
  c.restore()
}
/** What runs out of it, slowly, down the sky. */
function weep(c, x, y, r, t, from, amount) {
  if (amount <= 0) return
  for (let k = 0; k < 7; k++) { const p = [-0.52, -0.3, -0.12, 0.06, 0.24, 0.41, 0.6][k], l = r * (0.7 + 2.3 * hash(k, 151)) * part(t, from + hash(k, 152) * 500, from + 2600, soft), px = x + p * r * 0.95, py = y + r * (0.33 * (1 - p * p) - p * 0.13), wide = r * (0.028 + 0.035 * hash(k, 153)); if (l < 2) continue; c.globalAlpha = amount; c.fillStyle = k % 3 ? '#1a0304' : '#6a0b10'; limb(c, [[px, py], [px + r * 0.02 * sin(k * 3), py + l * 0.5], [px, py + l]], wide * 0.25, wide, 0.2, k); c.beginPath(); c.ellipse(px, py + l, wide * 0.72, wide * 1.15, 0, 0, TAU); c.fill() }
  c.globalAlpha = 1
}
/** An eye in the dark. */
function eye(c, x, y, r, open, tx, ty, colour = '#ffb52e') {
  if (open <= 0.02) return
  const a = atan2(ty - y, tx - x), gap = r * 0.52 * open
  glow(c, x, y, r * 2.6, colour, 0.28 * open)
  c.save(); c.beginPath(); c.moveTo(x - r, y + r * 0.12); c.quadraticCurveTo(x - r * 0.1, y - gap * 2, x + r, y - r * 0.12); c.quadraticCurveTo(x + r * 0.1, y + gap * 2, x - r, y + r * 0.12); c.closePath(); c.fillStyle = colour; c.fill(); c.clip()
  c.strokeStyle = '#8a2408'; c.lineWidth = max(0.6, r * 0.05); for (let i = 0; i < 12; i++) { const b = (i / 12) * TAU; c.beginPath(); c.moveTo(x + cos(b) * r * 0.25, y + sin(b) * r * 0.25); c.lineTo(x + cos(b) * r * 0.7, y + sin(b) * r * 0.7); c.stroke() }
  c.fillStyle = INK; c.beginPath(); c.ellipse(x + cos(a) * r * 0.22, y + sin(a) * r * 0.12, r * 0.13, r * 0.55, 0, 0, TAU); c.fill(); c.restore()
}

/** Dead trees whose twigs end in fingers. */
const treeOf = (w, h, side, seed) => paper(w, h, (c) => {
  const r = dice(seed), u = min(w * 1.7, h); c.fillStyle = INK
  const grow = (x, y, a, l, wide, deep) => {
    const pts = [[x, y]]; for (let i = 0; i < 4; i++) { a += (r() - 0.5) * 0.75 + side * 0.05; x += cos(a) * l * 0.25; y += sin(a) * l * 0.25; pts.push([x, y]) }
    limb(c, pts, wide, wide * 0.62, 0.3, floor(r() * 999))
    if (deep === 0) { for (let f = -2; f <= 2; f++) { const b = a + f * 0.38, k = l * (0.5 - abs(f) * 0.06); limb(c, [[x, y], [x + cos(b) * k * 0.5, y + sin(b) * k * 0.5], [x + cos(b + f * 0.25 + 0.3) * k, y + sin(b + f * 0.25 + 0.3) * k]], wide * 0.6, 0.6, 0.3, f + 9) } return }
    for (let i = 0, n = 2 + (r() > 0.45 ? 1 : 0); i < n; i++) grow(x, y, a + (r() - 0.5) * 1.7, l * (0.62 + r() * 0.2), wide * 0.6, deep - 1)
  }
  grow(side > 0 ? w * 0.1 : w * 0.9, h * 1.02, -Math.PI / 2 + side * 0.12, u * 0.36, u * 0.085, 4)
  c.globalCompositeOperation = 'source-atop'; c.lineCap = 'round'
  for (let i = 0; i < 900; i++) { const x = r() * w, y = r() * h; c.strokeStyle = r() > 0.5 ? '#3a1210' : '#1f0a0c'; c.lineWidth = 0.6 + r() * 1.6; c.beginPath(); c.moveTo(x, y); c.quadraticCurveTo(x + (r() - 0.5) * 12, y + 18, x + (r() - 0.5) * 18, y + 30 + r() * 26); c.stroke() }
})

/** Somebody from the village: a cloak, too long a neck, and something sharp. */
const TOOLS = ['fork', 'fork', 'scythe', 'fork', 'torch', 'fork', 'axe']
const mobOf = (seed) => {
  const r = dice(seed * 97 + 5), tool = TOOLS[seed % TOOLS.length], tip = [150 + r() * 16, 26 + r() * 20], lean = (r() - 0.5) * 22, top = 175 + r() * 40, eyes = []
  const shape = paper(230, 620, (c) => {
    c.fillStyle = c.strokeStyle = INK; c.lineCap = c.lineJoin = 'round'
    const pts = []; for (let i = 0; i <= 12; i++) pts.push([100 + lean * 0.4 - mix(20, 74, soft(i / 12)) + (r() - 0.5) * 9, top + 60 + i * 33]); for (let i = 12; i >= 0; i--) pts.push([100 + lean * 0.4 + mix(22, 72, soft(i / 12)) + (r() - 0.5) * 9, top + 60 + i * 33]); poly(c, pts); c.fill()
    limb(c, [[100, top + 80], [97 + lean * 0.6, top + 28], [100 + lean, top - 12]], 26, 13, 0.25, seed)
    const hx = 100 + lean, hy = top - 40, hr = 21 + r() * 6
    c.save(); c.translate(hx, hy); c.rotate((r() - 0.5) * 0.7); const head = []; for (let i = 0; i < 26; i++) { const a = (i / 26) * TAU, k = 1 + (r() - 0.5) * 0.18; head.push([cos(a) * hr * k, sin(a) * hr * 1.55 * k]) } poly(c, head); c.fill()
    if (seed % 3 === 0) { poly(c, [[-hr * 1.7, -hr * 0.7], [hr * 1.7, -hr * 0.9], [hr * 0.7, -hr * 1.1], [hr * 0.4 + lean, -hr * 3.4], [-hr * 0.8, -hr]]); c.fill() } else for (let i = 0; i < 9; i++) limb(c, [[(i - 4) * hr * 0.2, -hr * 1.2], [(i - 4) * hr * 0.34, -hr * 1.8], [(i - 4) * hr * 0.42 + (r() - 0.5) * 16, -hr * (2 + r() * 0.7)]], 5, 0.8, 0.2, i)
    c.restore(); eyes.push([hx - hr * 0.42, hy - hr * 0.1], [hx + hr * 0.42, hy - hr * 0.1])
    limb(c, [[108, top + 74], [150, top + 92], [mix(tip[0], 172, 0.42), mix(tip[1], 620, 0.36)]], 24, 9, 0.25, seed + 3)
    limb(c, [[178, 620], [mix(178, tip[0], 0.5) + (r() - 0.5) * 9, 330], [tip[0], tip[1] + 60]], 9, 7, 0.25, seed + 4)
    const [x, y] = tip
    if (tool === 'fork') { for (const s of [-1, 0, 1]) limb(c, [[x, y + 70], [x + s * 21, y + 52], [x + s * 23, y + 20], [x + s * 21 + (r() - 0.5) * 5, y - 22 - (s ? 0 : 10)]], 9, 1, 0.2, s + 7) }
    if (tool === 'scythe') limb(c, [[x + 4, y + 62], [x - 26, y + 6], [x - 70, y - 6], [x - 120, y + 34]], 24, 1, 0.12, 4)
    if (tool === 'axe') { poly(c, [[x - 4, y + 20], [x + 34, y + 2], [x + 42, y + 34], [x + 34, y + 66], [x - 4, y + 48]]); c.fill() }
    if (tool === 'torch') { poly(c, [[x - 14, y + 30], [x + 14, y + 30], [x + 9, y + 74], [x - 9, y + 74]]); c.fill() }
    c.globalCompositeOperation = 'source-atop'
    for (let i = 0; i < 90; i++) { const px = 30 + r() * 150, py = top + 40 + r() * 420; c.strokeStyle = r() > 0.4 ? '#34100f' : '#54190f'; c.lineWidth = 0.8 + r() * 1.6; c.beginPath(); c.moveTo(px, py); c.quadraticCurveTo(px + (px - 100) * 0.08, py + 30, px + (px - 100) * 0.2, py + 40 + r() * 60); c.stroke() }
  })
  return { shape, rim: paper(230, 620, (c) => { c.drawImage(shape, 0, 0); c.globalCompositeOperation = 'source-in'; c.fillStyle = EMBER; c.fillRect(0, 0, 230, 620) }), eyes, tip, tool }
}

/** Fire, in layers from old blood to white. */
const FIRE = [['#3d0508', 1.22, 1.1], ['#8f0f12', 1.05, 1], ['#dc3a10', 0.84, 0.84], ['#ff8d1e', 0.6, 0.66], ['#ffd257', 0.36, 0.46], ['#fff4c4', 0.17, 0.26]]
function fire(c, x, y, wide, tall, t, n, seed, layers = FIRE) {
  if (tall <= 1) return
  layers.forEach(([colour, w, h], layer) => {
    c.fillStyle = colour
    for (let i = 0; i < n; i++) {
      const place = (i + 0.5) / n - 0.5, id = i * 7 + layer * 31 + seed, up = tall * h * (1 - abs(place) * 1.1) * (0.45 + 0.85 * noise(t * 0.0042 + id, id * 0.37)), curl = wide * 0.16, ph = id * 1.7, pts = []
      for (let j = 0; j <= 5; j++) { const k = j / 5; pts.push([x + place * wide * w * (1 - k * 0.45) + sin(k * 4.2 - t * 0.0085 + ph) * curl * k + sin(k * 9 - t * 0.013 + ph) * curl * 0.3 * k, y - up * k]) }
      limb(c, pts, (wide * w * 1.9) / n, 0.5, 0.12, id, ((wide * w) / n) * 0.7)
    }
  })
}
/** A hand made of whatever is reaching. */
function claw(c, x, y, size, a, spread, colour, seed) {
  c.fillStyle = colour
  const at = (d, b) => [x + cos(a + b) * d, y + sin(a + b) * d]
  limb(c, [at(-size * 1.5, 0.12), at(-size * 0.6, -0.1), [x, y], at(size * 0.3, 0)], size * 0.2, size * 0.42, 0.25, seed)
  for (let f = 0; f < 5; f++) { const b = (f - 2) * 0.36 * spread, l = size * (f === 0 ? 0.72 : 1.05 - abs(f - 2.4) * 0.1); limb(c, [at(size * 0.16, b), at(l * 0.55, b * 1.35), at(l * 0.86, b * 1.15), at(l * 1.25, b * 0.72)], size * 0.17, 0.8, 0.22, seed + f) }
}

/** Whoever is tied to the stake. It has no face but the holes the fire makes. */
function condemned(c, x, base, H, t, heat, seed) {
  const pull = (k, s) => (noise(t * 0.006 + k, s) - 0.5) * 2 * (0.012 + heat * 0.05) * H
  const beat = floor(t / 85), hip = [x + pull(1, 1), base - H * 0.42], belly = [x + pull(2, 1) * 1.6, base - H * 0.55], chest = [x + pull(3, 1) * 1.2, base - H * 0.7], neck = [x + pull(4, 1), base - H * 0.79], tilt = (noise(t * 0.004, 9) - 0.5) * (0.5 + heat * 1.3), head = [neck[0] + sin(tilt) * H * 0.07, neck[1] - H * 0.075]
  const draw = (grow) => {
    limb(c, [hip, belly, chest, neck], H * 0.075 + grow, H * 0.045 + grow, 0.18, beat, H * 0.05)
    limb(c, [[chest[0] - H * 0.085, chest[1]], chest, [chest[0] + H * 0.085, chest[1]]], H * 0.05 + grow, H * 0.05 + grow, 0.2, beat + 1)
    for (const s of [-1, 1]) {
      limb(c, [[chest[0] + s * H * 0.08, chest[1]], [x + s * H * (0.17 + heat * 0.02) + pull(5 + s, 2), base - H * 0.86], [x + s * H * 0.05 + pull(7 + s, 2) * 0.4, base - H * 1.02], [x + s * H * 0.018, base - H * 1.13]], H * 0.04 + grow, H * 0.022 + grow, 0.22, beat + 2 + s)
      for (let f = 0; f < 4; f++) limb(c, [[x + s * H * 0.018, base - H * 1.12], [x + s * H * (0.03 + f * 0.012), base - H * (1.17 - f * 0.008)], [x + s * H * (0.036 + f * 0.022) + pull(f, 11) * 0.5, base - H * (1.215 - f * 0.018)]], H * 0.013 + grow * 0.6, 0.7, 0.2, f)
      limb(c, [[hip[0] + s * H * 0.02, hip[1]], [x + s * H * 0.055 + pull(9 + s, 3), base - H * 0.23], [x + s * H * 0.02, base - H * 0.04], [x + s * H * 0.04, base]], H * 0.055 + grow, H * 0.026 + grow, 0.22, beat + 5 + s)
    }
    c.save(); c.translate(...head); c.rotate(tilt); const skull = []; for (let i = 0; i < 24; i++) { const a = (i / 24) * TAU, down = sin(a) > 0 ? 1 + heat * 0.42 : 1; skull.push([cos(a) * (H * 0.043 + grow / 2) * (1 - max(0, sin(a)) * 0.22) * (1 + (hash(i, beat) - 0.5) * 0.1), sin(a) * (H * 0.066 + grow / 2) * down]) } poly(c, skull); c.fill()
    for (let i = 0; i < 9; i++) limb(c, [[(i - 4) * H * 0.009, -H * 0.05], [(i - 4) * H * 0.014 + pull(i, 5) * 0.3, -H * 0.085], [(i - 4) * H * 0.018 + pull(i, 6), -H * (0.1 + 0.03 * hash(i, 3))]], H * 0.01 + grow * 0.5, 0.6, 0.2, i)
    c.restore()
  }
  c.fillStyle = EMBER; c.globalAlpha = 0.25 + heat * 0.75; draw(H * 0.018); c.globalAlpha = 1; c.fillStyle = INK; draw(0)
  c.lineCap = 'round'
  for (let i = 0; i < 9; i++) { const y = mix(chest[1] + H * 0.02, belly[1] + H * 0.03, i / 8), s = i % 2 ? 1 : -1, cx = mix(chest[0], belly[0], i / 8); c.strokeStyle = i % 3 ? '#4a1410' : '#7a2010'; c.lineWidth = H * 0.006; c.beginPath(); c.moveTo(cx, y); c.quadraticCurveTo(cx + s * H * 0.03, y - H * 0.012, cx + s * H * 0.044, y + H * 0.014); c.stroke() }
  if (heat > 0.05) {
    c.globalCompositeOperation = 'lighter'
    for (let i = 0; i < 34; i++) { const k = hash(i, 21), y = base - H * k * 0.95, lit = noise(t * 0.006 + i * 3.1, i) * heat; c.strokeStyle = i % 3 ? '#ff5a12' : '#ffc04a'; c.globalAlpha = lit; c.lineWidth = H * 0.005; const px = x + (hash(i, 22) - 0.5) * H * 0.09; c.beginPath(); c.moveTo(px, y); c.lineTo(px + (hash(i, 23) - 0.5) * H * 0.03, y - H * 0.02); c.lineTo(px + (hash(i, 24) - 0.5) * H * 0.04, y - H * 0.038); c.stroke() }
    c.globalAlpha = 1; c.globalCompositeOperation = 'source-over'
    c.save(); c.translate(...head); c.rotate(tilt)
    for (const s of [-1, 1]) { glow(c, s * H * 0.018, -H * 0.012, H * 0.035, '#ffcf5a', heat); c.fillStyle = '#fff1bd'; c.beginPath(); c.ellipse(s * H * 0.018, -H * 0.012, H * 0.0095, H * 0.013 * heat, s * 0.3, 0, TAU); c.fill() }
    glow(c, 0, H * 0.045, H * 0.055, '#ff7a1e', heat); c.fillStyle = '#ffdf86'; c.beginPath(); c.ellipse(0, H * 0.045, H * 0.014, H * 0.034 * heat, 0, 0, TAU); c.fill(); c.restore()
  }
  c.strokeStyle = '#b9925a'; c.lineWidth = H * 0.013
  for (const [y, w] of [[1.1, 0.045], [1.075, 0.047], [0.5, 0.075], [0.475, 0.078], [0.12, 0.06], [0.095, 0.06]]) { c.beginPath(); c.moveTo(x - H * w, base - H * y); c.quadraticCurveTo(x, base - H * (y - 0.016), x + H * w, base - H * (y + 0.004)); c.stroke() }
}

/* What the smoke turns into: outlines on a square from -1 to 1, cut out again where there is a hole. */
const MASKS = {
  beast: { solid: [[-0.58, -1.05], [-0.3, -0.56], [0, -0.66], [0.3, -0.56], [0.58, -1.05], [0.74, -0.36], [1.05, 0.02], [0.8, 0.06], [0.95, 0.4], [0.66, 0.34], [0.64, 0.68], [0.42, 0.56], [0.3, 1.02], [0, 1.12], [-0.3, 1.02], [-0.42, 0.56], [-0.64, 0.68], [-0.66, 0.34], [-0.95, 0.4], [-0.8, 0.06], [-1.05, 0.02], [-0.74, -0.36]], holes: [[[-0.62, -0.3], [-0.2, -0.1], [-0.3, -0.02], [-0.5, -0.06]], [[0.62, -0.3], [0.2, -0.1], [0.3, -0.02], [0.5, -0.06]], [[-0.4, 0.3], [-0.16, 0.2], [0, 0.26], [0.16, 0.2], [0.4, 0.3], [0.27, 0.88], [0, 0.98], [-0.27, 0.88]]] },
  mourner: { solid: Array.from({ length: 26 }, (_, i) => { const a = (i / 26) * TAU; return [cos(a) * 0.72 * (1 - max(0, sin(a)) * 0.24), sin(a) * 1.06] }), holes: [...[-1, 1].map((s) => Array.from({ length: 14 }, (_, i) => { const a = (i / 14) * TAU; return [s * 0.3 + cos(a) * 0.17, -0.2 + sin(a) * 0.13 + s * cos(a) * 0.05] })), Array.from({ length: 16 }, (_, i) => { const a = (i / 16) * TAU; return [cos(a) * 0.2, 0.52 + sin(a) * 0.32] })] },
}
const wisps = (kind) => {
  const r = dice(kind.length * 31), size = 220, c = paper(size, size, (c) => { const put = (pts) => poly(c, pts.map(([x, y]) => [(x / 1.2 + 1) * size / 2, (y / 1.2 + 1) * size / 2])); put(MASKS[kind].solid); c.fill(); c.globalCompositeOperation = 'destination-out'; MASKS[kind].holes.forEach((h) => { put(h); c.fill() }) })
  const data = c.getContext('2d').getImageData(0, 0, size, size).data, out = []
  while (out.length < 1050) { const x = r() * 2.4 - 1.2, y = r() * 2.4 - 1.2; if (data[(floor((y / 1.2 + 1) * size / 2) * size + floor((x / 1.2 + 1) * size / 2)) * 4 + 3] > 90) out.push({ x, y, a: atan2(y + 0.55, x * 0.8) + (r() - 0.5) * 0.6, l: 0.04 + r() * 0.085, w: 0.65 + r(), d: r(), tone: floor(r() * 5), sx: (r() - 0.5) * 0.5 }) }
  return out
}
function apparition(c, kind, list, x, y, size, form, t, tones, fromX, fromY, alpha, jaw = 0) {
  if (form <= 0) return
  const solid = soft(clamp(form * 2.2 - 1.05))
  if (solid > 0) {
    const ragged = (pts, seed, by) => pts.flatMap(([px, py], i) => { const [qx, qy] = pts[(i + 1) % pts.length]; return Array.from({ length: 5 }, (_, j) => { const k = j / 5, n = j ? (hash(i * 5 + j, seed + floor(t / 110)) - 0.35) * by : 0, ax = mix(px, qx, k), ay = mix(py, qy, k), l = hypot(ax, ay) || 1, open = ay > 0.45 ? jaw * 0.35 : 0; return [x + (ax + (ax / l) * n) * size, y + (ay + (ay / l) * n + open) * size] }) })
    c.globalAlpha = alpha * solid * 0.93; c.fillStyle = kind === 'beast' ? '#0b0304' : '#2c313d'; poly(c, ragged(MASKS[kind].solid, 3, 0.16)); c.fill()
    c.fillStyle = kind === 'beast' ? '#4a060a' : '#05060a'; MASKS[kind].holes.forEach((hole, i) => { if (kind === 'beast' && i < 2) return; const pts = hole.map(([px, py]) => [x + px * size, y + (py + (kind === 'beast' && py > 0.5 ? jaw * 0.35 : 0)) * size]); poly(c, pts); c.fill() })
    c.globalAlpha = 1
  }
  c.lineCap = 'round'
  for (let tone = 0; tone < 5; tone++) {
    c.strokeStyle = tones[tone]; c.globalAlpha = alpha * 0.75
    for (const w of [0.7, 1.35]) {
      c.lineWidth = size * 0.014 * w; c.beginPath()
      for (const p of list) {
        if (p.tone !== tone || (p.w > 1) !== (w > 1)) continue
        const k = soft(clamp(form * 1.7 - p.d * 0.7)); if (k <= 0) continue
        const wob = size * 0.02, open = p.y > 0.45 ? jaw * 0.35 : 0, px = mix(fromX + p.sx * size, x + p.x * size, k) + sin(t * 0.003 + p.d * 40) * wob + sin(k * Math.PI) * size * 0.5 * sin(p.d * 30), py = mix(fromY, y + (p.y + open) * size, k) + cos(t * 0.0027 + p.d * 50) * wob, a = p.a + sin(t * 0.002 + p.d * 9) * 0.25, l = p.l * size * (0.5 + k * 0.6)
        c.moveTo(px, py); c.quadraticCurveTo(px + cos(a) * l * 0.5 + wob, py + sin(a) * l * 0.5, px + cos(a) * l, py + sin(a) * l)
      }
      c.stroke()
    }
  }
  c.globalAlpha = alpha * clamp(form * 2 - 1)
  const at = (px, py) => [x + px * size, y + py * size]
  if (kind === 'beast') {
    for (const s of [-1, 1]) { glow(c, ...at(s * 0.4, -0.14), size * 0.42, '#ff3a14', 0.8); c.fillStyle = '#ffd35a'; poly(c, [at(s * 0.6, -0.27), at(s * 0.22, -0.1), at(s * 0.3, -0.04), at(s * 0.48, -0.08)]); c.fill(); c.fillStyle = INK; poly(c, [at(s * 0.4, -0.2), at(s * 0.37, -0.12), at(s * 0.4, -0.05), at(s * 0.43, -0.12)]); c.fill() }
    glow(c, ...at(0, 0.6), size * 0.45, '#c01410', 0.75)
    c.fillStyle = BONE; c.strokeStyle = INK; c.lineWidth = size * 0.01
    for (const [tx, w, l] of [[-0.28, 0.1, 0.36], [-0.13, 0.06, 0.16], [0, 0.05, 0.13], [0.13, 0.06, 0.16], [0.28, 0.1, 0.36]]) { poly(c, [at(tx - w / 2, 0.25), at(tx + w / 2, 0.25), at(tx * 0.92, 0.25 + l)]); c.fill(); c.stroke() }
    for (const [tx, w, l] of [[-0.21, 0.09, 0.27], [-0.08, 0.05, 0.13], [0.08, 0.05, 0.13], [0.21, 0.09, 0.27]]) { const yy = 0.92 + jaw * 0.35; poly(c, [at(tx - w / 2, yy), at(tx + w / 2, yy), at(tx * 1.05, yy - l)]); c.fill(); c.stroke() }
  } else {
    for (const s of [-1, 1]) for (let i = 0; i < 5; i++) { const run = (t * 0.00055 + hash(i, s + 4)) % 1; c.strokeStyle = i % 2 ? '#dfe6ee' : '#8fa0b5'; c.lineWidth = size * 0.016; c.beginPath(); const tx = s * 0.3 + (i - 2) * 0.045; c.moveTo(...at(tx, -0.08)); c.quadraticCurveTo(...at(tx + s * 0.05, 0.3), ...at(tx + s * 0.02, 0.1 + run * 1.3)); c.stroke() }
  }
  c.globalAlpha = 1
}

const shake = (t, hits, far) => hits.reduce(([x, y], at) => { const k = t >= at ? late(clamp(1 - (t - at) / 420)) : 0, b = floor(t / 34); return [x + (hash(b, 7) - 0.5) * 2 * far * k, y + (hash(b, 8) - 0.5) * 2 * far * k] }, [0, 0])

/** Flames painted ahead: sixteen pictures that follow one another. */
const flamesOf = (ahead, wide, tall, n, seed, layers) => {
  const all = [], W = wide * 1.8, H = tall * 1.3
  for (let i = 0; i < 16; i++) ahead(() => { all[i] = paper(W, H, (c) => fire(c, W / 2, H, wide, tall, i * 62, n, seed, layers)) })
  return (c, x, y, size, t, wider = 1) => { const pic = all[floor(t / 62) % 16]; if (pic && size > 0.02) c.drawImage(pic, x - (W * wider) / 2, y - H * size, W * wider, H * size) }
}

/** How long the app's own sky takes to turn. It lies behind the scene, which only has to get out of its way. */
const TURN = 2600
/** A scene that does not end in the app's sky has gone dark by then, and is lifted off the page in this time. */
const LIFT = 450
/** At this share of the turn the sky hides everything below it. The same moment is written out in app.css. */
const COVERED = 0.52
/** Work done at one go, in milliseconds. Little enough that the chat keeps moving. */
const HELPING = 6

const add = (parent, name) => { const node = document.createElement('div'); node.className = name; parent.append(node); return node }
const skyOfApp = (to) => {
  const sky = document.createElement('div'); sky.className = 'sky'; sky.dataset.to = to; sky.style.setProperty('--turn', `${TURN}ms`)
  sky.innerHTML = `<i class="glow"></i><i class="${to === 'night' ? 'stars' : 'dawn'}"></i><div class="orb"><i class="halo"></i><div class="disc"><i class="shade"></i></div></div>`
  return sky
}

/**
 * A scene made of canvases. The first is drawn anew for every picture, whatever else is laid over it only moves.
 * `make` is a generator: it paints in helpings, and gives back what draws the scene at a moment.
 */
function drawn(stage, w, h, scale, { to = null, sky: from = 0, covered = from + TURN * COVERED, length = from + TURN }, make) {
  const sky = to && skyOfApp(to); if (sky) stage.append(sky)
  const rig = add(stage, 'fill rig')
  const jobs = [], ahead = (work) => jobs.push(work)
  const place = (pic, parent = rig) => { pic.className = 'pic'; pic.style.width = `${pic.width / scale}px`; pic.style.height = `${pic.height / scale}px`; parent.append(pic); return pic }
  const put = (node, x, y, size = 1, turn = 0, a = 1) => { node.style.opacity = a; node.style.transform = `translate(${x / scale}px, ${y / scale}px) rotate(${turn}rad) scale(${size})` }
  const node = document.createElement('canvas'); node.width = w; node.height = h; node.className = 'fill print'; rig.append(node)
  const steps = make({ c: node.getContext('2d'), rig, node, place, put, ahead })
  add(stage, 'fill vignette'); add(stage, 'grain')
  let draw = null
  /** One helping. Says whether there is more to do. */
  const work = () => {
    for (const until = performance.now() + HELPING; performance.now() < until; ) {
      if (draw === null) { const { done, value } = steps.next(); if (done) draw = value } else if (jobs.length > 0) jobs.shift()()
      else return false
    }
    return true
  }
  return { length, work, draw: (t, turning) => { draw(t); for (const a of turning) a.currentTime = max(0, t - from) }, sky, covered }
}

function votedOut(stage, w, h, scale, { guilty, votes, living: left, dragged }) {
  const LIT = 2350, FORM = 3000, SAID = 4150, ASH = 4800, LONGER = dragged ? 2400 : 0, SWEEP = 5350 + LONGER, SKY = 5650 + LONGER
  // The cub does not go alone: something reaches out of the ashes, takes hold, tugs, lifts and is gone again.
  const REACH = 5450, GRIP = 6050, LIFTED = 6750, GONE = 7250, living = left + (dragged ? 1 : 0), taken = dragged ? max(0, floor(living / 2) - 1) : -1
  return drawn(stage, w, h, scale, { to: 'night', sky: SKY }, function* ({ c, rig, node, place, ahead, put }) {
    const u = min(w, h), tall = h > w * 1.2, base = floor(h * (tall ? 0.66 : 0.78)), H = min(h * 0.43, w * 0.72), cx = floor(w / 2), mx = cx + w * (tall ? 0.2 : 0.26), my = h * (tall ? 0.17 : 0.25), mr = u * (tall ? 0.17 : 0.16)
    const sky = skyOf(w, h, [['#12060a', '#2a0a12', '#050204', '#40101a'], ['#3a0b14', '#641020', '#1a0509', '#8a1a20'], ['#7a1418', '#b3301a', '#3b0a0f', '#d8551c'], ['#a3340f', '#e07a22', '#5a130c', '#f0a43a'], ['#5a160c', '#a5360f', '#2a0805', '#d8661c']], mx, my, 11)
    const IRIS = ['#d9cda6', '#fff3c9', '#4a0a0c'], SKIN = [BONE, '#d8bd88', '#8a5a34']
    yield
    const front = paper(w, h, (g) => {
      const r = dice(8), top = base - h * 0.04, line = (x) => top + h * 0.4 * (0.2 - 0.12 * sin((x / w) * Math.PI))
      const trees = [treeOf(w * 0.42, h * 0.92, 1, 21), treeOf(w * 0.42, h * 0.92, -1, 34)]; g.drawImage(trees[0], w * 0.01, h - trees[0].height); g.drawImage(trees[1], w * 0.99 - trees[1].width, h - trees[1].height)
      // The moon hangs in front of the branches, nearer than it should be.
      g.globalCompositeOperation = 'destination-out'; g.beginPath(); g.arc(floor(mx - mr * 1.2) + mr * 1.2, floor(my - mr * 1.2) + mr * 1.2, mr, 0, TAU); g.fill(); g.globalCompositeOperation = 'source-over'
      const pts = [[0, h]]; for (let i = 0; i <= 40; i++) pts.push([(i / 40) * w, line((i / 40) * w) + (r() - 0.5) * u * 0.014]); pts.push([w, h]); g.fillStyle = INK; poly(g, pts); g.fill(); g.save(); g.clip()
      for (let i = 0; i < 1300; i++) { const x = r() * w, y = top + r() * (h - top), n = 1 - abs(x / w - 0.5) * 1.8; g.strokeStyle = r() < n * 0.55 ? '#7a2410' : '#2a0d0d'; g.lineWidth = 0.7 + r() * 2; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + 14, y - 5 + r() * 6, x + 20 + r() * 44, y + (r() - 0.4) * 9); g.stroke() } g.restore()
      g.fillStyle = INK; limb(g, [[cx + H * 0.012, base + H * 0.12], [cx - H * 0.008, base - H * 0.5], [cx + H * 0.01, base - H * 1.3]], H * 0.07, H * 0.05, 0.22, 3); g.strokeStyle = '#6b2410'; g.lineWidth = H * 0.004; for (let i = 0; i < 26; i++) { const y = base - H * hash(i, 41) * 1.22, x = cx + (hash(i, 42) - 0.5) * H * 0.04; g.beginPath(); g.moveTo(x, y); g.lineTo(x + H * 0.004, y - H * (0.03 + 0.07 * hash(i, 43))); g.stroke() }
    })
    yield
    const pyre = paper(H * 1.1, H * 0.42, (g, W, HH) => { const r = dice(4); for (let i = 0; i < 26; i++) { const y = HH * (0.24 + (i / 26) * 0.68), l = W * (0.24 + (i / 26) * 0.22), a = (r() - 0.5) * 0.7, x = W / 2 + (r() - 0.5) * W * 0.26, dx = cos(a) * l, dy = sin(a) * l; g.fillStyle = INK; limb(g, [[x - dx, y - dy], [x, y + 3], [x + dx, y + dy]], H * 0.05, H * 0.04, 0.3, i); g.strokeStyle = i % 2 ? '#6b2a12' : '#3a150c'; g.lineWidth = H * 0.004; for (let j = 0; j < 5; j++) { const o = (r() - 0.5) * H * 0.03, k = r() * 0.5; g.beginPath(); g.moveTo(x - dx * (0.9 - k), y - dy * (0.9 - k) + o); g.lineTo(x + dx * (0.4 + k), y + dy * (0.4 + k) + o); g.stroke() } }
      for (const [bx, by, k] of [[0.2, 0.74, 1], [0.79, 0.7, 0.85], [0.4, 0.9, 0.9]]) { const R = H * 0.036 * k; g.save(); g.translate(W * bx, HH * by); g.rotate((bx - 0.5) * 0.9); g.fillStyle = '#c9b48c'; g.strokeStyle = INK; g.lineWidth = R * 0.14; g.beginPath(); g.ellipse(0, 0, R, R * 1.08, 0, 0, TAU); g.fill(); g.stroke(); g.fillRect(-R * 0.55, R * 0.7, R * 1.1, R * 0.62); g.fillStyle = INK; for (const q of [-1, 1]) { g.beginPath(); g.ellipse(q * R * 0.4, R * 0.02, R * 0.27, R * 0.34, q * 0.3, 0, TAU); g.fill() } poly(g, [[0, R * 0.35], [-R * 0.13, R * 0.62], [R * 0.13, R * 0.62]]); g.fill(); for (let q = -2; q <= 2; q++) g.fillRect(q * R * 0.2 - R * 0.03, R * 0.85, R * 0.06, R * 0.46); g.restore() } })
    yield
    // They stand taller towards the sides, so that the fire stays in sight between them.
    const mob = Array.from({ length: living }, (_, i) => {
      const x = (i + 0.5) / living, far = abs(x - 0.5) * 2, kind = mobOf([0, 1, 4, 3, 6, 2, 5, 11, 9][i]), hh = floor(h * (tall ? 0.36 + far * 0.1 : 0.5 + far * 0.2) * (0.95 + hash(i, 5) * 0.12)), ww = floor((hh * 230) / 620), k = hh / 620
      const body = (rim) => paper(ww, hh, (g) => { g.globalAlpha = rim; g.drawImage(kind.rim, ww * 0.022, -hh * 0.006, ww, hh); g.globalAlpha = 1; g.drawImage(kind.shape, 0, 0, ww, hh) })
      return { x: x * w, hh, ww, k, kind, dim: body(0.35), lit: body(1), at: 350 + ((i * 5) % living) * 170, flip: x > 0.5 ? -1 : 1, d: hash(i, 14) * 9, low: h * (tall ? 0.19 : 0.27) + (i % 2 ? 0 : h * 0.045), torch: kind.tool === 'torch' ? flamesOf(ahead, 44 * k, 130 * k, 3, i, FIRE.slice(1)) : null }
    })
    yield
    const back = flamesOf(ahead, H * 1.02, H * 1.2, 17, 3, FIRE.slice(0, 4)), near = flamesOf(ahead, H * 0.95, H * 0.7, 13, 40), thrown = flamesOf(ahead, u * 0.045, u * 0.11, 3, 1, FIRE.slice(1))
    yield
    const lids = [], skin = moonOf(mr, SKIN), picture = (open, x, y, small) => paper(mr * 2.4, mr * 2.4, (g, W) => { moonEye(g, W / 2, W / 2, mr, open, x, y, IRIS, small, skin); g.strokeStyle = INK; g.lineWidth = mr * 0.03; g.beginPath(); g.arc(W / 2, W / 2, mr, 0, TAU); g.stroke() })
    for (let i = 0; i <= 12; i++) ahead(() => { lids[i] = picture(i / 12, (tall ? -0.6 : -0.85), 0.9, 1) })
    // Then it trembles, first at whoever is down there, at last at whoever is watching
    for (let i = 0; i < 4; i++) ahead(() => { lids[13 + i] = picture(1, (i < 2 ? (tall ? -0.6 : -0.85) : -0.05) + (i % 2) * 0.1, (i < 2 ? 0.9 : 0.05) + (i % 2) * 0.1, i < 2 ? 1 : 0.6) })
    const moon = (open, late) => (open > 0.99 ? lids[13 + (late ? 2 : 0) + (hash(floor(late ? late / 75 : performance.now() / 75), 77) > 0.6 ? 1 : 0)] : lids[Math.round(open * 12)])
    yield
    // Ash and embers in front, where the flames meet the ground
    const ash = paper(H * 1.9, H * 0.3, (g, W, HH) => { const r = dice(12), pts = [[0, HH]]; for (let i = 0; i <= 34; i++) { const k = i / 34; pts.push([k * W, HH * (0.95 - 0.62 * sin(k * Math.PI) ** 0.7) - r() * HH * 0.16 * sin(k * Math.PI)]) } pts.push([W, HH]); g.fillStyle = INK; poly(g, pts); g.fill(); g.globalCompositeOperation = 'source-atop'; for (let i = 0; i < 170; i++) { const x = r() * W, y = HH * (0.35 + r() * 0.6); g.strokeStyle = ['#ff7a1e', '#b0300f', '#5a160c', '#5a160c'][floor(r() * 4)]; g.lineWidth = 0.8 + r() * 2; g.beginPath(); g.moveTo(x, y); g.lineTo(x + 6 + r() * 16, y - 2 + r() * 5); g.stroke() } })
    yield
    const heatLight = paper(w, h, (g) => glow(g, cx, base - H * 0.3, u * 1.1, '#ff5a14')), dark = '#04010366'
    // What the smoke turns into, picture by picture: gathering, waiting, and at last coming for whoever is watching
    const kind = guilty ? 'beast' : 'mourner', list = wisps(kind), tones = guilty ? ['#1a0508', '#3a0a10', '#0a0304', '#6a1216', '#a82a18'] : ['#2b2f3a', '#59606f', '#10131a', '#98a2b3', '#d5dbe4'], size = min(w * 0.42, h * 0.4) * 1.05, S = floor(size * 2.9), gather = [], wait = [], lunges = []
    const y0 = max(base - H * 1.12 - (tall ? h * 0.05 : 0), size * 1.1 + h * 0.01), spirit = (form, t, jaw) => paper(S, S, (g) => apparition(g, kind, list, S / 2, S * 0.43, size, form, t, tones, S / 2, S * 0.43 + (base - H * 0.6 - y0), 1, jaw))
    for (let i = 0; i < 16; i++) ahead(() => { gather[i] = spirit((i + 1) / 16, FORM + i * 72, 0) })
    for (let i = 0; i < 5; i++) ahead(() => { wait[i] = spirit(1, SAID + i * 130, guilty ? 0.5 : 0) })
    if (guilty) for (let i = 0; i < 6; i++) ahead(() => { lunges[i] = spirit(1, ASH + i * 150, 0.5 + (i / 5) * 1.5) })
    const figure = paper(H * 1.1, H * 1.45, () => {}), f = figure.getContext('2d')
    // The fire takes the whole screen, and what is left when it has gone by is the evening.
    const fh = h * 2.4; let wall = null
    ahead(() => {
      wall = place(paper(w * 1.24, fh, (g, W, HH) => {
        const r = dice(31), many = Math.round((W / h) * 13)
        FIRE.slice(0, 4).forEach(([colour], layer) => {
          const top = h * (0.5 + layer * 0.12), low = h * (1.86 - layer * 0.14), n = many - layer; g.fillStyle = colour
          const edge = (y) => Array.from({ length: 41 }, (_, q) => [(q / 40) * W, y + (r() - 0.5) * h * 0.06])
          poly(g, [...edge(top), ...edge(low).reverse()]); g.fill()
          for (let q = 0; q < n; q++) { const x = ((q + r()) / n) * W, wide = (W / n) * (1.2 + r() * 0.8), up = h * (0.22 + r() * 0.34), bend = (r() - 0.5) * wide * 1.6; limb(g, [[x, top + h * 0.12], [x + bend * 0.6, top - up * 0.45], [x - bend * 0.3, top - up * 0.8], [x + bend, top - up]], wide, 0.6, 0.08, q + layer * 40, wide * 0.3) }
          for (let q = 0; q < n; q++) { const x = ((q + r()) / n) * W, wide = (W / n) * (1 + r() * 0.8), down = h * (0.16 + r() * 0.38), bend = (r() - 0.5) * wide * 1.4; limb(g, [[x, low - h * 0.12], [x + bend * 0.5, low + down * 0.4], [x - bend * 0.3, low + down * 0.75], [x + bend * 0.6, low + down]], wide, 0.6, 0.08, q + layer * 50, wide * 0.2) }
        })
        // Flames within the fire, the brightest in the middle
        for (let q = 0; q < many * 13; q++) { const y = h * (0.75 + r() * 1.0), x = r() * W, heart = 1 - abs(y - h * 1.2) / (h * 0.55), long = h * (0.16 + r() * 0.3), wide = (W / many) * (0.35 + r() * 0.6), bend = (r() - 0.5) * wide * 2.4; g.fillStyle = r() < heart * 0.5 ? (r() < 0.35 ? '#fff4c4' : '#ffd257') : ['#dc3a10', '#ff8d1e', '#b3230f', '#f0641a'][floor(r() * 4)]; limb(g, [[x, y], [x + bend * 0.5, y - long * 0.35], [x - bend * 0.35, y - long * 0.7], [x + bend * 0.6, y - long]], wide * 0.25, 0.5, 0.08, q, wide) }
      }))
    })
    /** Somebody by the fire. `grab` is what has hold of the one it came for. */
    const person = (p, t, heat, grab) => {
      const up = part(t, p.at, p.at + 480, early); if (up <= 0) return
      const beat = sin(t * 0.0105 + p.d), wild = guilty || t < SAID ? 0.35 + 0.65 * part(t, 1500, 2100) + (guilty ? part(t, SAID, SAID + 200) * 0.7 : 0) : 0.35 * (1 - part(t, SAID, SAID + 500)), sad = guilty ? 0 : part(t, SAID + 250, SAID + 1250, soft)
      const held = grab && p === mob[taken] ? part(t, GRIP, GRIP + 80) : 0, scared = grab ? part(t, REACH, REACH + 250) : 0
      c.save(); c.translate(p.x, base + p.low + p.hh * 0.2 * sad + (1 - up) * p.hh * 1.2 - max(0, beat) * p.hh * 0.05 * wild * (1 - scared))
      // Held by the head, with the rest of it kicking below
      if (held > 0) { c.translate(grab.paw[0] - p.x, grab.paw[1] - (base + p.low) + p.hh * 0.05); c.rotate(sin(t * 0.021) * 0.16 * held + grab.swing); c.translate(0, p.hh * 0.83) }
      c.scale(p.flip, 1); c.rotate(held > 0 ? 0 : beat * 0.03 * wild * (1 - scared) + sad * 0.12 + scared * (0.09 + sin(t * 0.05 + p.d) * 0.012))
      const k = p.k, x = -p.ww / 2, y = -p.hh
      if (held > 0) { c.fillStyle = INK; for (const s of [-1, 1]) { const kick = sin(t * 0.03 + s * 1.4) * 26 * k; limb(c, [[s * 26 * k, -40 * k], [s * 30 * k + kick * 0.6, 34 * k], [s * 24 * k + kick * 1.6, 96 * k], [s * 24 * k + kick * 1.6 + 26 * k, 104 * k]], 30 * k, 11 * k, 0.2, s + 3) } for (let i = 0; i < 9; i++) limb(c, [[(i - 4) * 16 * k, -8 * k], [(i - 4) * 17 * k, 10 * k], [(i - 4) * 18 * k + kickOf(t, i) * k, (22 + 22 * hash(i, 4)) * k]], 22 * k, 0.8, 0.3, i) }
      if (heat < 1) c.drawImage(p.dim, x, y); if (heat > 0) { c.globalAlpha = heat; c.drawImage(p.lit, x, y); c.globalAlpha = 1 }
      const shut = (1 - sad) * (hash(floor(t / 130 + p.d * 7), 3) > 0.05 ? 1 : 0.1)
      for (const [ex, ey] of p.kind.eyes) { const a = x + ex * k, b = y + ey * k, wide = 1 + scared * 0.5; glow(c, a, b, 15 * k * wide, '#ff3b12', 0.9 * shut); c.fillStyle = '#ffd98a'; c.globalAlpha = shut; c.beginPath(); c.ellipse(a, b, 4.6 * k * wide, 2.7 * k * wide ** 2, 0.2, 0, TAU); c.fill(); c.globalAlpha = 1 }
      if (p.torch) { const a = x + p.kind.tip[0] * k, b = y + (p.kind.tip[1] + 34) * k; glow(c, a, b - 30 * k, 150 * k, '#ff7a1e', 0.55); p.torch(c, a, b, 1 - sad * 0.8, t + p.d * 99) }
      c.restore()
    }
    /** Where the arm is: out of the ashes and over, down on a head, two tugs, up, and back to where it came from. */
    const reachFor = (t) => {
      const p = mob[taken], head = [p.x, base + p.low - p.hh * 0.88], side = p.x < cx ? -1 : 1, root = [cx + side * H * 0.04, base + H * 0.16], top = [mix(p.x, cx, 0.7), max(h * 0.12, base - H * 0.18 - p.hh * 0.88)]
      const out = part(t, REACH, GRIP, soft), tug = sin(clamp((t - GRIP - 60) / 420) * TAU) ** 2 * H * 0.07, up = part(t, LIFTED - 250, LIFTED + 120, early), down = part(t, LIFTED + 170, GONE, late)
      const paw = [mix(mix(mix(cx, head[0], early(out)), top[0], up), cx, down), mix(mix(mix(base, head[1], out) - sin(out * Math.PI) * H * 0.75 - tug, top[1], up), base + H * 0.5, down)]
      const high = clamp((root[1] - paw[1]) / H)
      return { root, paw, elbow: [mix(root[0], paw[0], 0.3) - side * H * 0.16 * high, mix(root[1], paw[1], 0.62) - H * 0.3 * high * (1 - up * 0.6)], shut: part(t, GRIP - 90, GRIP), side, swing: -side * 0.5 * up * (1 - down) }
    }
    const show = (t) => {
      const y = mix(h * 1.02, -fh * 1.02, part(t, SWEEP, SWEEP + 1050)), past = y < -h * 0.7, clear = part(t, SWEEP + 500, SWEEP + 1050)
      if (wall) { wall.style.display = t > SWEEP && y > -fh ? '' : 'none'; put(wall, -w * 0.12 + sin(t * 0.012) * w * 0.015, y) }
      node.style.display = past ? 'none' : ''; rig.style.background = past ? 'none' : ''; for (const film of stage.querySelectorAll('.vignette, .grain')) film.style.opacity = 1 - clear
      if (past) return
      const low = dragged ? part(t, ASH + 350, REACH + 100, soft) : 0, blaze = part(t, LIT, LIT + 650, early) * (1 + 0.55 * part(t, ASH - 250, ASH + 350, soft)) * (1 - 0.8 * low) + (dragged ? 0.7 * part(t, GONE, GONE + 90) * (1 - part(t, GONE + 90, GONE + 700)) : 0), heat = part(t, LIT + 150, LIT + 900, soft) * (1 - 0.35 * low), gone = part(t, ASH, ASH + 950), seen = part(t, LIT + 250, LIT + 1000, soft)
      const [sx, sy] = shake(t, dragged ? [LIT, SAID, REACH, GRIP, GONE] : [LIT, SAID], u * 0.03); put(rig, sx, sy, 1.05 + t * 0.000013 + part(t, SAID, SAID + 200, early) * 0.03)
      drawSky(c, sky, w, h, t, 1 + heat); if (heat < 1) { c.globalAlpha = 1 - heat; c.fillStyle = dark; c.fillRect(0, 0, w, h); c.globalAlpha = 1 }
      const open = guilty ? seen : seen * (1 - part(t, SAID, SAID + 800, soft) * 0.6)
      glow(c, mx, my, mr * 2.4, '#c9a56a', 0.4 * (1 - seen)); glow(c, mx, my, mr * 3, '#c01418', 0.75 * seen); c.drawImage(moon(open, guilty && t > SAID + 150 ? t : 0), floor(mx - mr * 1.2), floor(my - mr * 1.2)); weep(c, mx, my, mr, t, LIT + 500, seen)
      if (heat > 0) { c.globalAlpha = heat * 0.55 * (0.85 + 0.15 * noise(t * 0.01)); c.drawImage(heatLight, 0, 0); c.globalAlpha = 1 }
      if (t >= FORM) {
        const form = part(t, FORM, FORM + 1150) * (dragged ? 1 - part(t, ASH, ASH + 750) : 1), lunge = dragged ? 0 : part(t, ASH + 150, ASH + 1100, late), pic = form <= 0 ? null : form < 1 ? gather[floor(form * 15.99)] : lunge > 0 && guilty ? lunges[floor(lunge * 5.99)] : guilty && t < SAID - 60 ? gather[15] : wait[floor(t / 130) % 5], k = (0.8 + form * 0.2 + lunge * (guilty ? 1.4 : 0.25))
        c.globalAlpha = 1 - 0; if (pic) c.drawImage(pic, cx - (S * k) / 2, mix(y0, h * 0.45, lunge) - S * 0.43 * k, S * k, S * k); c.globalAlpha = 1
      }
      c.drawImage(front, 0, 0)
      back(c, cx, base + H * 0.1, blaze, t)
      const fx = cx - floor(figure.width / 2), fy = floor(base - H * 1.4)
      if (gone < 1) { f.clearRect(0, 0, figure.width, figure.height); condemned(f, figure.width / 2, H * 1.4, H, t, heat, 1) }
      if (gone === 0) c.drawImage(figure, fx, fy)
      else if (gone < 1) { const n = 48, sh = figure.height / n; for (let i = 0; i < n; i++) { const k = clamp(gone * 2.1 - (i / n) * 1.1); if (k >= 1) continue; c.globalAlpha = 1 - k; c.drawImage(figure, 0, i * sh, figure.width, sh + 1, fx + (noise(i * 0.7, t / 90) - 0.5) * H * 0.9 * k, fy + i * sh - k * H * 0.35 * hash(i, 3), figure.width, sh + 1) } c.globalAlpha = 1 }
      const grab = dragged && t > REACH ? reachFor(t) : null
      if (grab) { c.save(); c.beginPath(); c.rect(0, 0, w, base + H * 0.14); c.clip(); if (t < GONE + 450) furred(c, [grab.root, grab.elbow, grab.paw], H, t); if (t >= LIFTED - 250) { person(mob[taken], t, heat, grab); pawOf(c, grab, H, t) } c.restore() }
      c.drawImage(pyre, cx - floor(pyre.width / 2), floor(base - H * 0.16)); near(c, cx, base + H * 0.2, blaze, t + 300)
      c.globalAlpha = part(t, LIT, LIT + 300); if (t > LIT) c.drawImage(ash, cx - floor(ash.width / 2), floor(base + H * 0.02)); c.globalAlpha = 1
      const reach = part(t, SAID - 500, SAID + 300, soft) * (1 - part(t, ASH + 500, ASH + 900)); if (reach > 0) for (let i = 0; i < 7; i++) { const q = i % 2 ? 1 : -1, k = (i + 1) / 7, yy = base - H * (0.12 + 0.62 * k) * reach + sin(t * 0.006 + i) * H * 0.02, xx = cx + q * H * (0.42 - 0.26 * k) + cos(t * 0.005 + i) * H * 0.02, a = -Math.PI / 2 - q * (0.5 + k * 0.5); claw(c, xx, yy, H * 0.135, a, 1.05 + 0.25 * sin(t * 0.007 + i * 2), i % 3 ? '#f0641a' : '#ffb33c', i + 9) }
      for (let i = 0; i < 3; i++) { const k = part(t, LIT - 620 + i * 90, LIT + i * 90); if (k <= 0 || k >= 1) continue; const q = i === 1 ? 1 : -1, x = mix(cx + q * w * 0.46, cx + q * H * 0.12, k), y = mix(h * 0.9, base, k) - sin(k * Math.PI) * h * 0.5; glow(c, x, y, u * 0.09, '#ff7a1e', 0.6); c.save(); c.translate(x, y); c.rotate(t * 0.014 * q); c.fillStyle = INK; limb(c, [[0, 0], [0, u * 0.09], [0, u * 0.17]], u * 0.016, u * 0.012, 0.2, i); thrown(c, 0, u * 0.01, 1, t); c.restore() }
      for (const p of mob) if (!grab || p !== mob[taken] || t < LIFTED - 250) person(p, t, heat, grab)
      if (grab && t < LIFTED - 250) pawOf(c, grab, H, t)
      if (dragged && t > GONE) for (let i = 0; i < 46; i++) { const k = part(t, GONE, GONE + 500 + 500 * hash(i, 61)), a = -Math.PI * (0.08 + 0.84 * hash(i, 62)), far = H * (0.4 + 1.1 * hash(i, 63)) * early(k), r = u * 0.012 * (1 - k); if (k < 1) { c.fillStyle = i % 3 ? '#ff7a1e' : '#ffd98a'; c.fillRect(cx + cos(a) * far, base + sin(a) * far + H * 0.7 * k * k, r, r * 1.8) } }
      const live = heat; if (live > 0) for (let i = 0; i < 80; i++) { const k = (t * 0.00042 * (0.6 + hash(i, 1)) + hash(i, 2)) % 1, x = cx + (hash(i, 3) - 0.5) * H * 1.3 * (1 + k * 1.4) + sin(k * 9 + i) * u * 0.035, y = base - k * h * (0.75 + hash(i, 5) * 0.4), r = u * (0.004 + hash(i, 4) * 0.008) * (1 - k * 0.5); c.globalAlpha = live * (1 - k); c.fillStyle = i % 3 ? '#ff7a1e' : '#ffd98a'; c.fillRect(x, y, r * 0.7, r * 1.6) } c.globalAlpha = 1
      const cuts = 1 - part(t, SAID - 300, SAID - 100); if (cuts > 0) { c.globalAlpha = cuts; const gap = u * 0.032, x0 = cx - ((votes - 1) * gap) / 2, top = h * 0.08; for (let i = 0; i < votes; i++) { const k = part(t, 750 + i * 210, 830 + i * 210), five = i === 4; if (k <= 0) continue; const from = five ? [x0 - gap * 0.6, top + u * 0.075] : [x0 + (i > 4 ? i - 0.3 : i) * gap, top], to = five ? [x0 + gap * 3.6, top + u * 0.012] : [from[0] - u * 0.008, top + u * 0.09], end = [mix(from[0], to[0], k), mix(from[1], to[1], k)]; for (const [colour, wide] of [[INK, 0.026], [BLOOD, 0.015]]) { c.fillStyle = colour; limb(c, [from, [mix(from[0], end[0], 0.5) + u * 0.004, mix(from[1], end[1], 0.5)], end], u * wide, u * wide * 0.35, 0.3, i) } } c.globalAlpha = 1 }
      const veil = 1 - part(t, 0, 420, soft); if (veil > 0) { c.fillStyle = `rgb(4 1 2 / ${veil})`; c.fillRect(0, 0, w, h) }
    }
    return show
  })
}

/** Rags in the wind. */
const kickOf = (t, i) => sin(t * 0.018 + i) * 9
/** An arm too long for what it belongs to, and nothing on it but fur. */
function furred(c, pts, H, t) {
  const [a, b, d] = pts, at = (k) => [0, 1].map((i) => (1 - k) ** 2 * a[i] + 2 * k * (1 - k) * b[i] + k * k * d[i]), line = Array.from({ length: 7 }, (_, i) => at(i / 6)), beat = floor(t / 90)
  for (const [grow, colour] of [[H * 0.022, '#a5360f'], [0, INK]]) {
    c.fillStyle = colour; limb(c, line, H * 0.2 + grow, H * 0.12 + grow, 0.2, beat, H * 0.03)
    for (let i = 0; i < 44; i++) { const k = (i + 0.5) / 44, [x, y] = at(k), [nx, ny] = at(min(1, k + 0.02)), way = atan2(ny - y, nx - x), s = i % 2 ? 1 : -1, wide = H * mix(0.1, 0.062, k), l = H * (0.05 + 0.06 * hash(i, 71)), px = x + cos(way + s * Math.PI / 2) * wide * 0.8, py = y + sin(way + s * Math.PI / 2) * wide * 0.8, q = way + Math.PI - s * (0.75 + 0.15 * sin(t * 0.01 + i)); limb(c, [[px, py], [px + cos(q) * l * 0.5, py + sin(q) * l * 0.5], [px + cos(q + s * 0.3) * l, py + sin(q + s * 0.3) * l]], H * 0.036 + grow, 0.6 + grow * 0.5, 0.2, i) }
  }
  c.lineCap = 'round'; for (let i = 0; i < 40; i++) { const [x, y] = at(hash(i, 72)), o = (hash(i, 73) - 0.5) * H * 0.11; c.strokeStyle = i % 3 ? '#3a150c' : '#7a2a10'; c.lineWidth = H * 0.005; c.beginPath(); c.moveTo(x + o, y); c.lineTo(x + o + H * 0.012, y + H * 0.04); c.stroke() }
}
/** Its paw, coming down on a head. `shut` closes the fingers. */
function pawOf(c, { paw: [x, y], shut, side }, H, t) {
  const S = H * 0.17, beat = floor(t / 90), down = Math.PI / 2
  for (const [grow, colour] of [[H * 0.02, '#a5360f'], [0, INK]]) {
    c.fillStyle = colour; c.beginPath(); c.ellipse(x, y - S * 0.35, S * 0.62 + grow / 2, S * 0.5 + grow / 2, 0, 0, TAU); c.fill()
    for (let i = 0; i < 9; i++) { const a = -Math.PI * (i + 0.5) / 9; limb(c, [[x + cos(a) * S * 0.45, y - S * 0.4 + sin(a) * S * 0.35], [x + cos(a) * S * 0.7, y - S * 0.4 + sin(a) * S * 0.62], [x + cos(a + 0.2) * S * 0.95, y - S * 0.4 + sin(a + 0.2) * S * 0.8]], S * 0.2 + grow, 0.6 + grow * 0.5, 0.2, i) }
    for (let f = 0; f < 5; f++) {
      const q = (f - 2) / 2, a = down - q * mix(1.25, 0.72, shut) - side * 0.1, l = S * (1.15 - abs(q) * 0.2), from = [x + q * S * 0.5, y - S * 0.2], knee = [from[0] + cos(a) * l * 0.55 + q * S * 0.14, from[1] + sin(a) * l * 0.5], tip = [knee[0] + cos(a) * l * 0.5 - q * S * 0.75 * shut, knee[1] + sin(a) * l * 0.55]
      c.fillStyle = colour; limb(c, [from, knee, tip], S * 0.3 + grow, S * 0.2 + grow, 0.18, beat + f)
      if (!grow) { c.fillStyle = BONE; limb(c, [[tip[0], tip[1] - S * 0.05], [tip[0] - q * S * 0.08, tip[1] + S * 0.2], [tip[0] - q * S * 0.3, tip[1] + S * 0.42]], S * 0.13, 0.5, 0.1, f) }
    }
  }
}

/* 2. The night: the dark itself has a mouth. Until it closes, nobody can tell whether it will get its teeth into anyone. */
const jawOf = (w, h, upper, seed) => paper(w * 1.16, h * 0.92, (c, W, H) => {
  const r = dice(seed), u = min(w, h), edge = (x) => { const k = x / W - 0.5; return H * (0.6 - 0.75 * k * k * (upper ? 1 : 0.8)) }, flip = (y) => (upper ? y : H - y)
  const pts = [[0, flip(0)]]; for (let i = 0; i <= 60; i++) { const x = (i / 60) * W; pts.push([x, flip(edge(x) + (r() - 0.5) * u * 0.02)]) } pts.push([W, flip(0)]); c.fillStyle = INK; poly(c, pts); c.fill()
  c.globalCompositeOperation = 'source-atop'; c.lineCap = 'round'
  for (let i = 0; i < 2600; i++) { const x = r() * W, y = r() * edge(x), near = y / edge(x), k = x / W - 0.5; c.strokeStyle = near > 0.86 ? ['#7a0f16', '#a31a1e', '#3d060a'][floor(r() * 3)] : ['#1d1218', '#34222a', '#0f080b', '#4a323a'][floor(r() * 4)]; c.lineWidth = u * (0.0012 + r() * 0.004); const l = u * (0.03 + r() * 0.07); c.globalAlpha = 0.85; c.beginPath(); c.moveTo(x, flip(y)); c.quadraticCurveTo(x + k * l, flip(y + l * 0.5), x + k * l * 2.2 + (r() - 0.5) * l * 0.4, flip(y + l)); c.stroke() }
  c.globalAlpha = 1; c.globalCompositeOperation = 'source-over'
  for (let back = 1; back >= 0; back--) for (let i = 0, n = 13; i < n; i++) {
    const x = ((i + 0.5 + (r() - 0.5) * 0.35 + back * 0.5) / n) * W, k = abs(x / W - 0.5), fang = abs(k - 0.17) < 0.045 && !back, l = H * (fang ? 0.4 : (0.13 + r() * 0.13) * (back ? 0.7 : 1)), wide = (W / n) * (fang ? 0.92 : 0.7 + r() * 0.2), y = edge(x) - H * 0.03, bend = (0.5 - x / W) * wide * 0.8, tip = [x + bend, y + l]
    const g = c.createLinearGradient(0, flip(y), 0, flip(y + l)); (back ? ['#4a1512', '#8a6a48', '#b59a6c'] : ['#7a2018', '#d2b88a', '#f4ead0']).forEach((q, j) => g.addColorStop([0, 0.32, 1][j], q))
    c.fillStyle = g; c.strokeStyle = INK; c.lineWidth = u * 0.006; c.beginPath(); c.moveTo(x - wide / 2, flip(y)); c.quadraticCurveTo(x - wide * 0.34 + bend * 0.3, flip(y + l * 0.6), tip[0], flip(tip[1])); c.quadraticCurveTo(x + wide * 0.42 + bend * 0.3, flip(y + l * 0.55), x + wide / 2, flip(y)); c.closePath(); c.fill(); c.stroke()
    c.save(); c.clip(); for (let j = 0; j < 16; j++) { const q = r(), px = x + (r() - 0.5) * wide; c.strokeStyle = r() > 0.4 ? 'rgb(60 24 14 / 0.55)' : 'rgb(130 20 20 / 0.6)'; c.lineWidth = u * 0.0022; c.beginPath(); c.moveTo(px, flip(y)); c.quadraticCurveTo(mix(px, tip[0], 0.4) + 2, flip(y + l * 0.35), mix(px, tip[0], 0.3 + q * 0.6), flip(y + l * (0.3 + q * 0.6))); c.stroke() } c.restore()
  }
})
function hunted(stage, w, h, scale, { spared: isSpared }) {
  const length = isSpared ? 8050 : 6480
  const EYES = 900, MOON = 1750, RISE = 2050, SNAP = 3650, FREE = 4300, DAWN = isSpared ? 4760 : 3930, SKY = length - TURN
  return drawn(stage, w, h, scale, { to: 'day', sky: SKY }, function* ({ c, rig, node, place, put, ahead }) {
    const u = min(w, h), tall = h > w * 1.2, cx = floor(w / 2), mx = cx - w * (tall ? 0.16 : 0.17), my = h * (tall ? 0.2 : 0.25), mr = u * (tall ? 0.18 : 0.17), base = h * (tall ? 0.69 : 0.74), H = min(h * 0.19, w * 0.34)
    const IRIS = ['#e0b44c', '#fff0b8', '#3a1206'], SKIN = ['#f4f1e4', '#b9c3c8', '#4c5d74']
    const sky = skyOf(w, h, [['#04050c', '#0b1020', '#182238', '#020308'], ['#0a1122', '#1c2a44', '#050812', '#34486a'], ['#101a30', '#2b3d5c', '#070b16', '#56708f'], ['#1a2338', '#3d5270', '#0a0f1a', '#7d93a6']], mx, my, 77)
    const land = (tones, seed, lamps) => paper(w, h, (g, W, HH) => {
      const r = dice(seed); g.lineCap = 'round'
      for (let layer = 0; layer < 3; layer++) {
        const top = [0.52, 0.62, 0.74][layer] * HH * (base / (h * 0.74)), line = (x) => top + sin((x / W) * (5 + layer * 2.3) + layer * 2) * HH * 0.045 + (noise((x / W) * 9 + layer * 7) - 0.5) * HH * 0.08 * (layer === 2 ? 0.25 : 1), pts = [[0, HH]]
        for (let i = 0; i <= 80; i++) pts.push([(i / 80) * W, line((i / 80) * W)]); pts.push([W, HH])
        g.fillStyle = tones[layer][0]; if (layer < 2) for (let i = 0; i < (tall ? 7 : 13); i++) { const x = r() * W, y = line(x) + HH * 0.02, s = HH * (0.05 + r() * 0.06) * (layer ? 1.25 : 0.8) * (tall ? 0.62 : 1), a = (r() - 0.5) * 0.42; g.save(); g.translate(x, y); g.rotate(a); g.fillStyle = tones[layer][0]; poly(g, [[-s * 0.42, 0], [-s * 0.5, -s], [-s * 0.7, -s * 0.94], [-s * 0.08, -s * (1.9 + r() * 0.7)], [s * 0.62, -s * 1.02], [s * 0.42, -s * 1.03], [s * 0.4, 0]]); g.fill(); g.strokeStyle = tones[layer][2]; g.lineWidth = s * 0.018; for (let j = 0; j < 22; j++) { const px = (r() - 0.5) * s * 0.8, py = -r() * s; g.beginPath(); g.moveTo(px, py); g.lineTo(px + s * 0.04, py - s * 0.16); g.stroke() } if (lamps) { g.fillStyle = r() > 0.55 ? '#e0a23a' : '#05060a'; g.fillRect(-s * 0.14, -s * 0.74, s * 0.24, s * 0.3); g.fillStyle = tones[layer][0]; g.fillRect(-s * 0.035, -s * 0.76, s * 0.035, s * 0.34) } g.restore() }
        g.fillStyle = tones[layer][0]; poly(g, pts); g.fill()
        g.save(); poly(g, pts); g.clip(); for (let i = 0; i < 1000; i++) { const x = r() * W, y = line(x) + r() * HH * 0.4, l = u * (0.02 + r() * 0.05); g.strokeStyle = tones[layer][1 + floor(r() * (tones[layer].length - 1))]; g.lineWidth = u * (0.001 + r() * 0.0035); g.globalAlpha = 0.8; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + l * 0.5, y - l * 0.25, x + l, y + (r() - 0.35) * l * 0.4); g.stroke() } g.restore()
      }
      const trees = [treeOf(w * 0.4, h * 0.95, 1, 63), treeOf(w * 0.4, h * 0.95, -1, 88)]; g.drawImage(trees[0], -w * 0.02, h - trees[0].height); g.drawImage(trees[1], w * 1.02 - trees[1].width, h - trees[1].height)
    })
    const lantern = (g, x, y, a, lit) => { g.save(); g.translate(x, y); g.rotate(a); const s = H * 0.11; g.strokeStyle = INK; g.lineWidth = s * 0.16; g.beginPath(); g.arc(0, s * 0.35, s * 0.4, Math.PI, 0); g.stroke(); g.fillStyle = lit ? '#ffcf6a' : '#8f826a'; g.fillRect(-s * 0.5, s * 0.45, s, s * 1.2); g.strokeRect(-s * 0.5, s * 0.45, s, s * 1.2); g.beginPath(); g.moveTo(0, s * 0.45); g.lineTo(0, s * 1.65); g.stroke(); g.fillStyle = INK; g.fillRect(-s * 0.62, s * 1.6, s * 1.24, s * 0.22); poly(g, [[-s * 0.66, s * 0.5], [0, s * 0.1], [s * 0.66, s * 0.5]]); g.fill(); g.restore() }
    yield
    const night = land([['#0d1424', '#1c2942', '#33486a', '#070b14'], ['#070b16', '#141e32', '#22304c', '#03050a'], ['#030408', '#0f1626', '#1b2538', '#000']], 5, true)
    yield
    const lids = [], skin = moonOf(mr, SKIN), picture = (open, x, y, small) => paper(mr * 2.4, mr * 2.4, (g, W) => { moonEye(g, W / 2, W / 2, mr, open, x, y, IRIS, small, skin); g.strokeStyle = INK; g.lineWidth = mr * 0.03; g.beginPath(); g.arc(W / 2, W / 2, mr, 0, TAU); g.stroke() })
    for (let i = 0; i <= 12; i++) ahead(() => { lids[i] = picture(i / 12, 0.8, 0.9, 1) })
    // Then it trembles, first at whoever is down there
    for (let i = 0; i < 2; i++) ahead(() => { lids[13 + i] = picture(1, 0.8 + i * 0.1, 0.9 - i * 0.1, 0.8) })
    const moon = (open, late) => (open > 0.99 ? lids[13 + (late ? 2 : 0) + (hash(floor(late ? late / 75 : performance.now() / 75), 77) > 0.6 ? 1 : 0)] : lids[Math.round(open * 12)])
    yield
    const r = dice(19), eyes = Array.from({ length: tall ? 34 : 50 }, () => { const big = r() < 0.2; return { x: r() * w, y: h * (0.3 + r() * 0.66), r: u * (big ? 0.03 + r() * 0.025 : 0.009 + r() * 0.015), at: EYES + r() * 1300, d: r() * 9, tone: r() > 0.3 ? '#ffb52e' : '#ff5a2a' } }).filter((e) => hypot(e.x - cx, e.y - (base - H * 0.5)) > H * 0.9)
    for (const e of eyes) ahead(() => { e.pic = paper(e.r * 5.4, e.r * 5.4, (g, W) => eye(g, W / 2, W / 2, e.r, 1, W / 2 + cx - e.x, W / 2 + base - H * 0.5 - e.y, e.tone)) })
    const haze = '#78080e'
    yield
    // The two jaws are laid over the picture, and only move.
    const low = place(jawOf(w, h, false, 29)), top = place(jawOf(w, h, true, 13)), side = -(low.width - w) / 2, J = low.height
    yield
    const walker = (t, afraid, lift = 0, shine = 1) => {
      const walks = t < EYES + 350, step = walks ? t * 0.009 : 0, x = cx + (walks ? (t - EYES - 350) * 0.00005 * w : 0) + (noise(t * 0.03, 3) - 0.5) * H * 0.04 * afraid, sw = walks ? sin(step) : 0.35, beat = floor(t / 100), hand = [x + H * mix(0.27 + 0.02 * sin(t * 0.004), 0.16, lift), base - H * mix(0.5 + afraid * 0.22, 1.42, lift)]
      glow(c, hand[0], hand[1] + H * 0.12, H * (2 + 0.2 * noise(t * 0.02)), '#ffb347', 0.62 * shine); c.fillStyle = INK
      for (const q of [-1, 1]) limb(c, [[x, base - H * 0.45], [x + q * sw * H * 0.12, base - H * 0.22], [x + q * sw * H * 0.2, base + H * 0.02]], H * 0.1, H * 0.05, 0.2, beat + q)
      limb(c, [[x, base - H * 0.36], [x - H * 0.02, base - H * 0.6], [x + H * 0.01, base - H * 0.82]], H * 0.3, H * 0.13, 0.2, beat); for (let i = 0; i < 7; i++) limb(c, [[x + (i - 3) * H * 0.045, base - H * 0.42], [x + (i - 3) * H * 0.06 - H * 0.02, base - H * 0.24 + hash(i, 2) * H * 0.07]], H * 0.06, 1, 0.3, i)
      limb(c, [[x + H * 0.05, base - H * 0.74], [x + H * mix(0.17, 0.21, lift), base - H * mix(0.56, 1.02, lift)], hand], H * 0.075, H * 0.035, 0.2, beat + 4); limb(c, [[x - H * 0.05, base - H * 0.74], [x - H * 0.15, base - H * (0.55 + 0.2 * afraid)], [x - H * (0.12 - 0.08 * afraid), base - H * (0.38 + 0.5 * afraid)]], H * 0.075, H * 0.03, 0.2, beat + 5)
      c.save(); c.translate(x + H * 0.015, base - H * 0.95); c.rotate(-0.3 * afraid); c.beginPath(); c.ellipse(0, 0, H * 0.085, H * 0.125, 0, 0, TAU); c.fill(); for (let i = 0; i < 7; i++) limb(c, [[(i - 3) * H * 0.02, -H * 0.09], [(i - 3) * H * 0.03, -H * 0.15], [(i - 3) * H * 0.036, -H * (0.17 + 0.05 * afraid)]], H * 0.024, 0.6, 0.2, i); if (afraid > 0.3) { c.fillStyle = BONE; for (const q of [-1, 1]) { c.beginPath(); c.arc(q * H * 0.032, -H * 0.02, H * 0.021 * afraid, 0, TAU); c.fill() } c.beginPath(); c.ellipse(0, H * 0.06, H * 0.019, H * 0.036 * afraid, 0, 0, TAU); c.fill() } c.restore()
      lantern(c, hand[0], hand[1], sin(t * 0.006) * 0.2 + (noise(t * 0.02, 6) - 0.5) * 0.4 * afraid, true); return hand
    }
    // Light with an edge to it: rays cut like everything else, sharp at both ends
    const flash = isSpared && paper(u * 1.9, u * 1.9, (g, W) => {
      const q = dice(9), m = W / 2; glow(g, m, m, m, '#e0862a', 1); glow(g, m, m, m * 0.75, '#ffb347', 1)
      for (let i = 0; i < 300; i++) { const a = (i / 300) * TAU + q() * 0.05, near = i % 3 === 0, from = m * (0.04 + q() * 0.1 + (near ? 0 : q() * 0.3)), to = from + m * (0.2 + q() ** 1.6 * 0.72); g.fillStyle = ['#fff4c4', '#ffd98a', '#ffc24a', '#d9701e', '#8a3410'][floor(q() * 5)]; const at = (d, b) => [m + cos(a + b) * d, m + sin(a + b) * d]; limb(g, [at(from, 0), at(mix(from, to, 0.35), 0.01), at(mix(from, to, 0.7), -0.01), at(to, 0)], 0.6, 0.4, 0.2, i, u * (0.008 + q() * 0.026)) }
      glow(g, m, m, m * 0.42, '#fff4c4', 1); glow(g, m, m, m * 0.24, '#fffdf2', 1)
    })
    yield
    const paint = (t, afraid, seen, rise, wake, lift, lit = 0, wide = 1) => {
      drawSky(c, sky, w, h, t, 0.8 + rise * 0.8); glow(c, mx, my, mr * 2.4, '#aeb6b4', 0.45 * (1 - seen)); glow(c, mx, my, mr * 3, '#8f1018', 0.75 * seen); c.drawImage(moon(seen), floor(mx - mr * 1.2), floor(my - mr * 1.2)); weep(c, mx, my, mr, t, MOON + 300, seen)
      if (rise > 0) { c.globalAlpha = 0.34 * rise * wake; c.fillStyle = haze; c.fillRect(0, 0, w, h); c.globalAlpha = 1 }
      c.drawImage(night, 0, 0)
      for (const e of eyes) { const open = part(t, e.at, e.at + 150, early) * ((t * 0.0011 + e.d) % 3 < 0.09 ? 0.05 : 1) * (wake < 1 ? part(wake * 9, e.d - 1.6, e.d) : 1); if (open > 0.03 && e.pic) { const W = e.pic.width; c.drawImage(e.pic, e.x - W / 2, e.y - (W * open) / 2, W, W * open) } }
      if (lit > 0) { c.globalAlpha = lit; c.save(); c.translate(cx + H * 0.16, base - H * 1.32); c.rotate(t * 0.00035); c.scale(wide, wide); c.drawImage(flash, -flash.width / 2, -flash.height / 2); c.restore(); c.globalAlpha = 1 }
      return walker(t, afraid, lift)
    }
    // Once the light is brightest, the village moves behind the app's sky, which then rises over it as it does over the chat.
    const back = isSpared && document.createElement('canvas'), b = back && back.getContext('2d'); if (back) { back.width = w; back.height = h; back.className = 'fill print'; stage.insertBefore(back, stage.querySelector('.sky')) }
    /** The teeth come down, and stop. */
    const hold = (t) => {
      const lift = part(t, SNAP - 200, SNAP - 30, early), wake = 1 - part(t, SNAP + 200, FREE + 250), free = part(t, FREE, FREE + 480, early), strain = part(t, SNAP, SNAP + 120) * (1 - part(t, FREE - 40, FREE)), sunk = (t - SKY) / TURN
      const zoom = 1 + min(t, DAWN) * 0.00002 + 0.24, oy = base - H * 0.4, seen = 1 - part(t, SNAP + 250, FREE + 100, soft), afraid = 1 - part(t, FREE - 100, FREE + 400), turn = (hash(floor(t / 40), 5) - 0.5) * strain
      const dim = part(t, DAWN - 60, DAWN + 1300, soft), lit = part(t, SNAP - 90, SNAP + 60, early) * (1 - dim), wide = 0.35 + 0.65 * part(t, SNAP - 90, SNAP + 110, early) + 0.03 * sin(t * 0.03) * (1 - free) + 0.05 * strain * sin(t * 0.05) + free * 0.9 - dim * 0.7
      node.style.transform = `scale(${zoom})`; back.style.transform = `translateY(${(oy / h - 0.6) * 2}%) scale(${zoom * 1.02})`; back.style.transformOrigin = node.style.transformOrigin = `50% ${(oy / h) * 100}%`; low.style.display = top.style.display = free < 1 ? '' : 'none'; rig.style.background = t < DAWN ? '' : 'none'
      if (t < DAWN) paint(t, afraid, seen, 1, wake, lift, lit, wide)
      else {
        c.clearRect(0, 0, w, h)
        if (sunk < 0.5) { drawSky(b, sky, w, h, t, 0.8 + 0.8 * (1 - dim)); b.drawImage(night, 0, 0) }
        if (lit > 0.004) { b.globalAlpha = lit; b.save(); b.translate(cx + H * 0.16, base - H * 1.32); b.rotate(t * 0.00035); b.scale(wide, wide); b.drawImage(flash, -flash.width / 2, -flash.height / 2); b.restore(); b.globalAlpha = 1 }
        // Gone before there is a moon to be seen
        const there = 1 - part(t, DAWN + 120, DAWN + 900, soft); node.style.opacity = there; if (there > 0) walker(t, 0, lift)
      }
      back.style.display = t >= DAWN && sunk < 0.52 ? '' : 'none'
      const far = mix(-0.265 + 0.012 * strain * sin(t * 0.05), -1.08, free); put(low, side + turn * u * 0.012, h - J - h * far); put(top, side - turn * u * 0.012, h * far)
      return part(t, DAWN + 200, SKY + TURN * 0.4, soft)
    }
    const show = (t) => {
      const rise = part(t, RISE, SNAP - 330, soft), snap = part(t, SNAP - 110, SNAP, late), shutNow = t >= SNAP, dawn = part(t, DAWN, DAWN + 850, soft)
      const [sx, sy] = shake(t, [MOON], u * 0.012), [kx, ky] = shake(t, isSpared ? [SNAP, FREE] : [SNAP], u * (isSpared ? 0.03 : 0.05)); put(rig, sx + kx, sy + ky, 1.02)
      let away = dawn
      low.style.display = top.style.display = rise > 0 && dawn < 1 ? '' : 'none'; node.style.display = isSpared || t < DAWN ? '' : 'none'; rig.style.background = t < DAWN ? '' : 'none'
      if (back) { back.style.display = 'none'; node.style.opacity = 1 }
      if (isSpared && t >= SNAP - 200) away = hold(t)
      else if (!shutNow) {
        const afraid = part(t, EYES + 250, MOON + 300, soft), seen = part(t, MOON, MOON + 700, soft), breath = sin(t * 0.007) * 0.012 * rise, zoom = 1 + t * 0.00002 + rise * 0.24
        node.style.transformOrigin = `50% ${((base - H * 0.4) / h) * 100}%`; node.style.transform = `scale(${zoom})`
        paint(t, afraid, seen, rise, 1, 0)
        if (rise > 0.6 && snap < 0.6) { c.strokeStyle = 'rgb(234 223 196 / 0.5)'; for (let i = 0; i < 9; i++) { const x = cx + (hash(i, 31) - 0.5) * w * 0.7; c.lineWidth = u * 0.0025 * (1 + hash(i, 32)); c.beginPath(); c.moveTo(x, 0); c.quadraticCurveTo(x + sin(t * 0.003 + i) * u * 0.02, h * 0.5, x + u * 0.01, h); c.stroke() } }
        const far = mix(mix(-0.98, -0.33, rise) + breath, -0.02, snap); put(low, side, h - J - h * far + h * 0.06 * (1 - snap)); put(top, side, h * far - h * 0.04 * (1 - snap))
      } else {
        // It bites, and when the mouth opens again the night is over.
        const far = mix(-0.02, -1.08, dawn); put(low, side, h - J - h * far); put(top, side, h * far)
        if (t < DAWN) { c.fillStyle = INK; c.fillRect(0, 0, w, h) }
      }
      for (const film of stage.querySelectorAll('.vignette, .grain')) film.style.opacity = 1 - away
      const veil = 1 - part(t, 0, 450, soft); if (veil > 0) { c.fillStyle = `rgb(3 2 4 / ${veil})`; c.fillRect(0, 0, w, h) }
    }
    return show
  })
}

/* 3. It is over. Everybody who ever sat in the group stands there, all with the same eyes, and nothing in it depends on who won. */
function gathered(stage, w, h, scale, { seats }) {
  const DIES = 2000, OPEN = 2500, TILT = 3150, SHUT = 4900, DARK = 5150
  return drawn(stage, w, h, scale, { covered: DARK, length: DARK + LIFT }, function* ({ c, rig, put, ahead }) {
    const u = min(w, h), tall = h > w * 1.2, cx = floor(w / 2), mr = u * (tall ? 0.36 : 0.33), mx = cx, my = h * (tall ? 0.36 : 0.4), base = h * (tall ? 0.7 : 0.74)
    const sky = skyOf(w, h, [['#0a0508', '#1a0a10', '#030204', '#2a1016'], ['#1a0a10', '#34121a', '#08040a', '#4a1a1c'], ['#34121a', '#5a1c1a', '#14070c', '#7a2a1a'], ['#4a160f', '#7a2a14', '#1c0808', '#a3401c']], mx, my, 53)
    yield
    const moon = moonOf(mr, ['#eadfc4', '#c9ab7c', '#6b3a28'])
    yield
    const front = paper(w, h, (g) => {
      const r = dice(23), line = (x) => base + h * 0.02 * sin((x / w) * 7) + h * 0.03 * abs(x / w - 0.5)
      const trees = [treeOf(w * 0.36, h * 0.9, 1, 45), treeOf(w * 0.36, h * 0.9, -1, 71)]; g.drawImage(trees[0], -w * 0.03, h - trees[0].height); g.drawImage(trees[1], w * 1.03 - trees[1].width, h - trees[1].height)
      const pts = [[0, h]]; for (let i = 0; i <= 40; i++) pts.push([(i / 40) * w, line((i / 40) * w) + (r() - 0.5) * u * 0.012]); pts.push([w, h]); g.fillStyle = INK; poly(g, pts); g.fill(); g.save(); g.clip(); g.lineCap = 'round'
      for (let i = 0; i < 1100; i++) { const x = r() * w, y = base + r() * (h - base); g.strokeStyle = r() < 0.3 ? '#54190f' : '#240c0c'; g.lineWidth = 0.7 + r() * 2; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + 14, y - 5 + r() * 6, x + 20 + r() * 40, y + (r() - 0.4) * 9); g.stroke() } g.restore()
    })
    yield
    const flames = flamesOf(ahead, u * 0.34, u * 0.42, 11, 6, FIRE.slice(0, 5)), rows = tall ? 2 : 1, per = Math.ceil(seats / rows), people = []
    for (let i = 0; i < seats; i++) {
      const row = floor(i / per), inRow = row === rows - 1 ? seats - per * row : per, kind = mobOf([0, 1, 4, 3, 6, 2, 5, 11, 9, 7][i % 10]), hh = floor(h * (tall ? 0.38 : 0.6) * (0.94 + hash(i, 5) * 0.12)), ww = floor((hh * 230) / 620), k = hh / 620
      people.push({ x: ((i % per) + 0.5) / inRow * w * 0.88 + w * 0.06, low: h * (tall ? (row ? 0.32 : 0.14) : 0.3) + (i % 2 ? h * 0.02 : 0), hh, ww, k, kind, row, at: 350 + (i % per) * 120 + row * 260, flip: (i % per) + 0.5 > inRow / 2 ? -1 : 1, d: hash(i, 14) * 9, body: paper(ww, hh, (g) => { g.globalAlpha = 0.6; g.drawImage(kind.rim, ww * 0.016, -hh * 0.005, ww, hh); g.globalAlpha = 1; g.drawImage(kind.shape, 0, 0, ww, hh) }) })
      yield
    }
    return (t) => {
      const [sx, sy] = shake(t, [OPEN], u * 0.018); put(rig, sx, sy, 1.02 + t * 0.000012)
      const embers = part(t, DIES, DIES + 600, soft), night = part(t, DIES, OPEN, soft) * 0.55 + part(t, TILT + 700, SHUT - 200, soft) * 0.45, fireUp = 0.85 * (1 - embers) + 0.12
      drawSky(c, sky, w, h, t, 0.8); glow(c, mx, my, mr * 1.9, '#c9764a', 0.5); c.drawImage(moon, floor(mx - moon.width / 2), floor(my - moon.height / 2)); c.drawImage(front, 0, 0)
      glow(c, cx, base, u * 0.75, '#ff5a14', 0.75 * fireUp * (0.85 + 0.15 * noise(t * 0.01))); flames(c, cx, base + u * 0.05, fireUp, t, 0.6 + 0.4 * fireUp)
      for (let i = 0; i < 40; i++) { const k = (t * 0.0003 * (0.6 + hash(i, 1)) + hash(i, 2)) % 1, r = u * 0.006 * (1 - k); c.globalAlpha = (1 - k) * (1 - night); c.fillStyle = i % 3 ? '#ff7a1e' : '#ffd98a'; c.fillRect(cx + (hash(i, 3) - 0.5) * u * 0.5 * (1 + k) + sin(k * 8 + i) * u * 0.03, base - k * h * 0.6, r, r * 1.6) } c.globalAlpha = 1
      // The light goes, and what is left of them is the eyes.
      const place = (p) => { const up = part(t, p.at, p.at + 700, soft), tilt = part(t, TILT, TILT + 550, soft) * 0.13; c.translate(p.x, base + p.low + (1 - up) * p.hh * 1.1 + sin(t * 0.0016 + p.d) * p.hh * 0.004); c.rotate(tilt); c.scale(p.flip, 1) }
      for (const row of [0, 1]) {
        for (const p of people) if (p.row === row) { c.save(); place(p); c.drawImage(p.body, -p.ww / 2, -p.hh); c.restore() }
        if (row === 0 && rows > 1) { c.globalAlpha = 0.35; c.fillStyle = INK; c.fillRect(0, 0, w, h); c.globalAlpha = 1 }
      }
      if (night > 0) { c.globalAlpha = night; c.fillStyle = INK; c.fillRect(0, 0, w, h); c.globalAlpha = 1 }
      const blink = 1 - part(t, 4050, 4110) * (1 - part(t, 4150, 4230)), open = part(t, OPEN, OPEN + 90) * blink * (1 - part(t, SHUT, SHUT + 90))
      if (open > 0) for (const p of people) { c.save(); place(p); for (const [ex, ey] of p.kind.eyes) { const a = -p.ww / 2 + ex * p.k, b = -p.hh + ey * p.k; glow(c, a, b, 30 * p.k, '#ff3b12', 0.95 * open); c.fillStyle = '#ffd98a'; c.beginPath(); c.ellipse(a, b, 6.4 * p.k, 4.4 * p.k * open, 0, 0, TAU); c.fill() } c.restore() }
      const veil = max(1 - part(t, 0, 420, soft), part(t, SHUT + 60, DARK)); if (veil > 0) { c.globalAlpha = veil; c.fillStyle = INK; c.fillRect(0, 0, w, h); c.globalAlpha = 1 }
    }
  })
}

/* 4. What they were. Each shadow is one line from the left foot to the right one, so that any of them can turn into any other. */
const both = (half) => [...half, ...half.slice(0, -1).reverse().map(([x, y]) => [-x, y])]
const FORMS = {
  villager: both([[-0.62, 0], [-0.6, 0.35], [-0.44, 0.56], [-0.16, 0.66], [-0.14, 0.78], [-0.28, 0.95], [-0.31, 1.2], [-0.2, 1.42], [0, 1.5]]),
  wolf: both([[-0.8, 0], [-0.78, 0.55], [-0.95, 0.85], [-1.02, 1.3], [-1.12, 1.62], [-0.97, 1.45], [-0.95, 1.8], [-0.86, 1.46], [-0.76, 1.72], [-0.76, 1.36], [-0.72, 1.02], [-0.55, 1.12], [-0.4, 1.22], [-0.5, 1.5], [-0.62, 1.58], [-0.5, 1.72], [-0.52, 1.95], [-0.6, 2.42], [-0.3, 2.08], [-0.12, 2.16], [0, 2.08]]),
  cub: both([[-0.55, 0], [-0.52, 0.35], [-0.38, 0.6], [-0.24, 0.68], [-0.46, 0.8], [-0.56, 0.86], [-0.44, 0.98], [-0.46, 1.18], [-0.72, 1.72], [-0.28, 1.36], [-0.12, 1.42], [0, 1.36]]),
  seer: both([[-0.92, 0], [-0.72, 0.3], [-0.6, 0.72], [-0.5, 0.95], [-0.42, 1.3], [-0.32, 1.62], [-0.12, 1.9], [0, 2.12]]),
  bodyguard: both([[-0.9, 0], [-0.92, 0.5], [-0.95, 0.95], [-0.8, 1.12], [-0.42, 1.14], [-0.22, 1.16], [-0.36, 1.26], [-0.38, 1.55], [-0.3, 1.78], [-0.1, 1.86], [-0.07, 2.12], [0, 2.18]]),
  jester: both([[-0.6, 0], [-0.7, 0.3], [-0.42, 0.55], [-0.58, 0.68], [-0.16, 0.7], [-0.15, 0.78], [-0.3, 0.94], [-0.32, 1.2], [-0.52, 1.42], [-0.86, 1.26], [-0.98, 1.08], [-0.94, 1.5], [-0.62, 1.82], [-0.24, 1.62], [-0.08, 1.9], [0, 2.2]]),
}
/** The same number of points on every outline, evenly spaced along it. */
const evenly = (pts, n = 150) => {
  const far = [0]; for (let i = 1; i < pts.length; i++) far.push(far[i - 1] + hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
  let at = 0; return Array.from({ length: n }, (_, i) => { const want = (i / (n - 1)) * far.at(-1); while (at < pts.length - 2 && far[at + 1] < want) at++; const k = clamp((want - far[at]) / (far[at + 1] - far[at])); return [mix(pts[at][0], pts[at + 1][0], k), mix(pts[at][1], pts[at + 1][1], k)] })
}
/** The light behind each of them, once it is known what they are. */
const LIGHT = { wolf: '#e01a18', cub: '#d8451c', seer: '#8f7ae0', bodyguard: '#3d9ac0', jester: '#e08a1c', villager: '#a5602a' }
function unmasked(stage, w, h, scale, { forms, turns, seats }) {
  const last = max(...turns), DARK = last + 2100
  return drawn(stage, w, h, scale, { covered: DARK, length: DARK + LIFT }, function* ({ c, rig, put }) {
    const u = min(w, h), outlines = Object.fromEntries(Object.entries(FORMS).map(([form, pts]) => [form, evenly(pts)]))
    const wall = paper(w, h, (g) => {
      const r = dice(91); g.fillStyle = '#1c0a0c'; g.fillRect(0, 0, w, h); g.lineCap = 'round'
      const board = max(40, u * 0.11); for (let i = 0; i * board < w; i++) { g.fillStyle = ['#2a0f0f', '#240c0e', '#301210'][floor(r() * 3)]; g.fillRect(i * board + 1.5, 0, board - 3, h) }
      for (let i = 0; i < 2600; i++) { const x = r() * w, y = r() * h, l = u * (0.03 + r() * 0.12); g.strokeStyle = ['#120506', '#4a1c14', '#3a1510', '#5a2618'][floor(r() * 4)]; g.globalAlpha = 0.7; g.lineWidth = 0.6 + r() * 1.8; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + (r() - 0.5) * 5, y + l / 2, x + (r() - 0.5) * 3, y + l); g.stroke() }
    })
    yield
    const people = seats.map((seat, i) => ({ x: seat.x * scale, y: seat.y * scale, s: seat.size * scale, form: forms[i], at: turns[i], d: hash(i, 14) * 9 }))
    /** What is only there once it has turned: eyes, teeth, a shield. Drawn in units of the shadow, upwards. */
    const marks = { villager: () => {}, wolf: (p, a) => fangs(p, a, 1.72, 1), cub: (p, a) => fangs(p, a, 1.06, 0.8),
      seer: (p, a, t) => { const at = [p.x, p.y - 1.22 * p.s]; c.globalAlpha = a; c.lineCap = 'round'; for (let i = 0; i < 18; i++) { const b = (i / 18) * TAU + t * 0.0003, k = i % 2 ? 0.92 : 0.7; c.strokeStyle = i % 2 ? '#f4e7b8' : '#a99aea'; c.lineWidth = p.s * 0.024; c.beginPath(); c.moveTo(at[0] + cos(b) * p.s * 0.46, at[1] + sin(b) * p.s * 0.34); c.lineTo(at[0] + cos(b) * p.s * k * a, at[1] + sin(b) * p.s * k * 0.8 * a); c.stroke() } eye(c, ...at, p.s * 0.36, a, at[0] + sin(t * 0.002) * p.s, at[1] + p.s * 2, '#f4e7b8') },
      bodyguard: (p, a) => { const X = (x) => p.x + x * p.s, Y = (y) => p.y - y * p.s; c.globalAlpha = a; c.fillStyle = '#9fc9d6'; for (const s of [-1, 1]) { c.beginPath(); c.ellipse(X(s * 0.14), Y(1.5), p.s * 0.075, p.s * 0.03, 0, 0, TAU); c.fill() } c.strokeStyle = '#9fc9d6'; c.lineWidth = p.s * 0.04; c.lineJoin = 'round'; poly(c, [[X(-0.4), Y(1.0)], [X(0), Y(1.08)], [X(0.4), Y(1.0)], [X(0.37), Y(0.5)], [X(0), Y(0.12)], [X(-0.37), Y(0.5)]]); c.stroke(); c.beginPath(); c.moveTo(X(0), Y(0.98)); c.lineTo(X(0), Y(0.26)); c.moveTo(X(-0.28), Y(0.72)); c.lineTo(X(0.28), Y(0.72)); c.stroke() },
      jester: (p, a) => { const X = (x) => p.x + x * p.s, Y = (y) => p.y - y * p.s; c.globalAlpha = a; c.fillStyle = '#ffd257'; for (const [x, y] of [[-0.97, 1.06], [0.97, 1.06], [0, 2.22]]) { glow(c, X(x), Y(y), p.s * 0.24, '#ffb52e', 0.6 * a); c.beginPath(); c.arc(X(x), Y(y), p.s * 0.09, 0, TAU); c.fill() } for (const s of [-1, 1]) { poly(c, [[X(s * 0.05), Y(1.12)], [X(s * 0.13), Y(1.24)], [X(s * 0.22), Y(1.12)], [X(s * 0.13), Y(1.07)]]); c.fill() } c.strokeStyle = '#ffd257'; c.lineWidth = p.s * 0.035; c.lineCap = 'round'; c.beginPath(); c.moveTo(X(-0.2), Y(1)); c.quadraticCurveTo(X(0), Y(0.76), X(0.2), Y(1)); c.stroke() } }
    const fangs = (p, a, y, k) => { const X = (x) => p.x + x * p.s * k, Y = (d) => p.y - (y + d * k) * p.s; c.globalAlpha = a; for (const s of [-1, 1]) { glow(c, X(s * 0.22), Y(0.03), p.s * 0.3 * k, '#ff3a14', 0.9 * a); c.fillStyle = '#ffd35a'; poly(c, [[X(s * 0.38), Y(0.13)], [X(s * 0.1), Y(0)], [X(s * 0.17), Y(-0.05)], [X(s * 0.3), Y(-0.02)]]); c.fill() } c.fillStyle = '#7d0f14'; poly(c, [[X(-0.27), Y(-0.17)], [X(0), Y(-0.23)], [X(0.27), Y(-0.17)], [X(0.17), Y(-0.44)], [X(0), Y(-0.5)], [X(-0.17), Y(-0.44)]]); c.fill(); c.fillStyle = BONE; for (const [x, l] of [[-0.19, 0.17], [-0.07, 0.09], [0.07, 0.09], [0.19, 0.17]]) { poly(c, [[X(x - 0.05), Y(-0.19)], [X(x + 0.05), Y(-0.19)], [X(x), Y(-0.19 - l)]]); c.fill() } }
    return (t) => {
      const beat = floor(t / 95), [sx, sy] = shake(t, people.filter((p) => p.form === 'wolf').map((p) => p.at + 260), u * 0.02); put(rig, sx, sy, 1.01)
      c.drawImage(wall, 0, 0)
      for (const p of people) { const on = part(t, 150 + p.d * 30, 600 + p.d * 30, soft), k = part(t, p.at, p.at + 420, soft), flicker = 0.8 + 0.2 * noise(t * 0.009 + p.d * 7), y = p.y - p.s * 1.0; glow(c, p.x, y, p.s * 2.3, LIGHT.villager, on * flicker * (1 - k * 0.8)); if (k > 0) glow(c, p.x, y, p.s * (2.3 + (p.form === 'villager' ? 0 : 0.7 * sin(min(1, part(t, p.at, p.at + 700)) * Math.PI))), LIGHT[p.form], k * flicker * (p.form === 'villager' ? 0.7 : 1)) }
      for (const p of people) {
        const on = part(t, 200 + p.d * 30, 650 + p.d * 30, soft); if (on <= 0) continue
        // It swells before it settles, and never holds quite still
        const raw = part(t, p.at, p.at + 520), k = p.form === 'villager' ? 0 : soft(raw), swell = 1 + sin(raw * Math.PI) * (p.form === 'villager' ? 0.05 : 0.16), sway = sin(t * 0.0021 + p.d) * 0.03, from = outlines.villager, to = outlines[p.form]
        c.globalAlpha = on * 0.94; c.fillStyle = '#080204'
        poly(c, from.map(([x, y], i) => { const rough = 1 + (hash(i, beat + 9) - 0.5) * (0.035 + 0.12 * sin(raw * Math.PI)), X = mix(x, to[i][0], k) * rough, Y = mix(y, to[i][1], k); return [p.x + (X + sway * Y) * p.s * swell, p.y - Y * p.s * swell] })); c.fill()
        const shown = part(t, p.at + 300, p.at + 560, early); if (shown > 0) marks[p.form](p, shown, t)
        c.globalAlpha = 1
      }
      const veil = 1 - part(t, 0, 350, soft); if (veil > 0) { c.globalAlpha = veil; c.fillStyle = INK; c.fillRect(0, 0, w, h); c.globalAlpha = 1 }
    }
  })
}

const SCENES = { vote: votedOut, night: hunted, end: gathered, truth: unmasked }
/** The start of a scene that has been seen before is left out: the torches fly at once, and the eyes are open already. */
const CUT = { vote: 1700, night: 1500 }
/** Canvases this wide are sharp enough for a picture that never rests, and small enough for a phone. */
const WIDEST = 960

/** Paints a scene for a space of `width` by `height`, bit by bit. It can be played once it is ready. */
export function paint(scene, width, height, onReady = () => {}) {
  const stage = document.createElement('div'); stage.className = 'stage'; stage.style.height = `${height}px`
  const scale = min(devicePixelRatio, 1.5, WIDEST / max(width, height))
  const made = SCENES[scene.kind](stage, floor(width * scale), floor(height * scale), scale, scene)
  const own = []
  let isReady = false, later = 0, frame = 0
  const go = () => { pictures = own; if (made.work()) later = setTimeout(go, 16); else { isReady = true; onReady() } }
  later = setTimeout(go, 16)
  const stop = () => { cancelAnimationFrame(frame); stage.remove() }
  return {
    width, height,
    get isReady() { return isReady },
    play(host, { again, rate, onCovered, onEnd, onTurn }) {
      host.append(stage)
      const turning = (made.sky?.getAnimations({ subtree: true }) ?? []); turning.forEach((a) => a.pause())
      let t = again ? CUT[scene.kind] : 0, last = null, isCovered = false, turned = 0
      const turns = [...(scene.turns ?? [])].sort((a, b) => a - b)
      const next = (now) => {
        // A page that was away, or a slow device, goes on where it was.
        t += last === null ? 0 : min(now - last, 100) * rate; last = now
        made.draw(min(t, made.length - 1), turning)
        while (turned < turns.length && t >= turns[turned]) onTurn(++turned)
        if (!isCovered && t >= made.covered) { isCovered = true; onCovered() }
        if (t >= made.length) onEnd(); else frame = requestAnimationFrame(next)
      }
      frame = requestAnimationFrame(next)
    },
    stop,
    release() { stop(); clearTimeout(later); isReady = false; for (const picture of own) picture.width = 0 },
  }
}
