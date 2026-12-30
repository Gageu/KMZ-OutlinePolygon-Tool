// Labels and callouts drawn on one figure. A note stays on a spot: a place on the
// ground for the live map, or a share of the width and height of a picture. The
// text box sits at an offset from that spot, in inches on the sheet.
import { mx, my, longitude, latitude } from './cells.js';

export const noteSize = 11;
const maxWidth = 2.4; // inches
// `view` is the map as drawn: { centerX, centerY, worldPx }. Returns sheet units,
// or null when the layout no longer has a place for this note.
export function spotOf(note, job, view) {
  const { slot } = job.layout;
  if (note.on === 'ground') {
    if (!job.live || !view) return null;
    const [x, y, w, h] = slot;
    return [
      x + w / 2 + (mx(note.at[0]) - view.centerX) * view.worldPx,
      y + h / 2 + (my(note.at[1]) - view.centerY) * view.worldPx,
    ];
  }
  const box = job.pictureBox(note.on);
  return box ? [box[0] + note.at[0] * box[2], box[1] + note.at[1] * box[3]] : null;
}
const inside = ([x, y], [left, top, w, h]) => x >= left && x <= left + w && y >= top && y <= top + h;
// What a click on the sheet at these units would attach a note to.
export function anchorAt(point, job, view) {
  const { slot, boxes } = job.layout;
  const share = (on, box) => ({ on, at: [(point[0] - box[0]) / box[2], (point[1] - box[1]) / box[3]] });
  for (const el of [...job.t.elements].reverse()) {
    if (el.type !== 'image' || !el.field || !inside(point, boxes[el.id])) continue;
    const box = job.pictureBox('field:' + el.field);
    if (box && inside(point, box)) return share('field:' + el.field, box);
  }
  if (!slot || !inside(point, slot)) return null;
  if (job.live) {
    const [x, y, w, h] = slot;
    return {
      on: 'ground',
      at: [
        longitude(view.centerX + (point[0] - x - w / 2) / view.worldPx),
        latitude(view.centerY + (point[1] - y - h / 2) / view.worldPx),
      ],
    };
  }
  const box = job.pictureBox('image');
  return box && inside(point, box) ? share('image', box) : null;
}
// The part of the sheet a note belongs to, which it should not leave.
export function frameOf(note, job) {
  if (note.on === 'ground' || note.on === 'image') return job.layout.slot;
  const el = job.t.elements.find((e) => e.type === 'image' && 'field:' + e.field === note.on);
  return el ? job.layout.boxes[el.id] : null;
}

const measurer = () => (measurer.c ??= document.createElement('canvas').getContext('2d'));
function lines(c, text, width) {
  const out = [];
  for (const part of text.split('\n')) {
    let line = '';
    for (const word of part.split(' ')) {
      const next = line ? line + ' ' + word : word;
      if (line && c.measureText(next).width > width) {
        out.push(line);
        line = word;
      } else line = next;
    }
    out.push(line);
  }
  return out;
}
// The size and place of a note on the sheet, for drawing, dragging and checking.
export function placeNote(note, job, view) {
  const spot = spotOf(note, job, view);
  if (!spot) return null;
  const { upi } = job.layout;
  const end = [spot[0] + note.to[0] * upi, spot[1] + note.to[1] * upi];
  const px = ((note.size || noteSize) * upi) / 72;
  if (!note.text.trim()) return { spot, end, px, lines: [], box: [end[0], end[1], 0, 0], arrow: true };
  const c = measurer();
  c.font = `600 ${px}px "${job.t.font}", sans-serif`;
  const text = lines(c, note.text, maxWidth * upi);
  const w = Math.max(...text.map((l) => c.measureText(l).width)) + px;
  const h = text.length * px * 1.25 + px * 0.6;
  return {
    spot,
    end,
    px,
    lines: text,
    box: [end[0] - w / 2, end[1] - h / 2, w, h],
    // A label sits on its spot. Moved away from it, it points back.
    arrow: !inside(spot, [end[0] - w / 2 - 2, end[1] - h / 2 - 2, w + 4, h + 4]),
  };
}
export function outsideFrame(note, job, view) {
  const at = placeNote(note, job, view),
    frame = frameOf(note, job);
  if (!at || !frame) return false;
  const [x, y, w, h] = at.box;
  return !inside(at.spot, frame) || !inside([x, y], [frame[0] - 1, frame[1] - 1, frame[2] + 2, frame[3] + 2]) || x + w > frame[0] + frame[2] + 1 || y + h > frame[1] + frame[3] + 1;
}
// Where the leader leaves the text box, on the side that faces the spot.
function edge([x, y, w, h], [sx, sy]) {
  if (!w) return [x, y];
  const [cx, cy] = [x + w / 2, y + h / 2];
  const [dx, dy] = [sx - cx, sy - cy];
  const k = Math.min(w / 2 / Math.max(1e-6, Math.abs(dx)), h / 2 / Math.max(1e-6, Math.abs(dy)));
  return [cx + dx * k, cy + dy * k];
}
export function drawNotes(c, job, view) {
  const ink = '#17262b';
  for (const note of job.f.notes) {
    const at = placeNote(note, job, view);
    const frame = frameOf(note, job);
    if (!at || !frame) continue;
    c.save();
    c.beginPath();
    c.rect(...frame);
    c.clip();
    c.lineCap = c.lineJoin = 'round';
    if (at.arrow) {
      const [ax, ay] = edge(at.box, at.spot),
        [bx, by] = at.spot;
      const angle = Math.atan2(by - ay, bx - ax),
        head = at.px * 0.85;
      const line = (color, width) => {
        c.strokeStyle = c.fillStyle = color;
        c.lineWidth = width;
        c.beginPath();
        c.moveTo(ax, ay);
        c.lineTo(bx - Math.cos(angle) * head * 0.7, by - Math.sin(angle) * head * 0.7);
        c.stroke();
        c.beginPath();
        c.moveTo(bx, by);
        for (const turn of [2.7, -2.7]) c.lineTo(bx + Math.cos(angle + turn) * head, by + Math.sin(angle + turn) * head);
        c.closePath();
        c.stroke();
        c.fill();
      };
      line('#ffffff', at.px * 0.42);
      line(ink, at.px * 0.13);
    }
    if (at.lines.length) {
      const [x, y, w, h] = at.box;
      c.fillStyle = '#ffffff';
      c.fillRect(x, y, w, h);
      c.strokeStyle = ink;
      c.lineWidth = at.px * 0.08;
      c.strokeRect(x, y, w, h);
      c.fillStyle = ink;
      c.font = `600 ${at.px}px "${job.t.font}", sans-serif`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      at.lines.forEach((l, i) => c.fillText(l, x + w / 2, y + at.px * 0.3 + at.px * 1.25 * (i + 0.5)));
    }
    c.restore();
  }
}
// Room the automatic names on the live map should leave free, in map units.
export function noteBoxes(job, view) {
  const [x, y] = job.layout.slot;
  return job.f.notes
    .map((n) => (n.on === 'ground' ? placeNote(n, job, view) : null))
    .filter(Boolean)
    .map(({ box: [l, t, w, h] }) => [l - x - 3, t - y - 3, l - x + w + 3, t - y + h + 3]);
}
