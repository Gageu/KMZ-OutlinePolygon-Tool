import { createCanvas } from '@napi-rs/canvas';
import { PDFDocument } from 'pdf-lib';
import { burn } from '@kenjiuno/msgreader/lib/Burner.js';
import { mkdir, writeFile } from 'node:fs/promises';

// Printed line breaks and ink coordinates are deliberately absent from the MSG.
const samples = [
  {
    name: 'Morgan Reed',
    subject: 'Cedar Bend trail extension – public comment',
    lines: [
      'Dear project team,',
      '',
      'I walk the existing trail with my kids most mornings. We are glad to see the',
      'connection to the library in the latest drawing, but there are a few things I hope',
      'you will consider before settling on a route.',
      '',
      'Please keep the crossing at the north end of Alder Street.',
      'At the proposed crossing, a driver coming around the bend would have very',
      'little time to see a child on a bike. Could you show the sight distances for both',
      'locations on the next set of plans?',
      '',
      'The low spot behind the ball fields fills up with water every winter. In January',
      'the water was nearly up to the fence for a week. I would like to know where',
      'the runoff from the new pavement will go and whether the existing culvert',
      'has enough capacity to carry it.',
      '',
      'Will the path stay open while the bridge is being replaced?',
      'A detour along Pine Avenue would add almost a mile to our walk.',
      '',
      'Thank you for taking comments,',
      'Morgan Reed',
    ],
    ink: [
      [6, 6, '7 TR'],
      [11, 14, '12 SW'],
      [16, 17, '8 PM'],
    ],
  },
  {
    name: 'Sam Lee',
    subject: 'Comments on the Cedar Bend draft plan',
    lines: [
      'To the planning department,',
      '',
      'My home backs onto the old rail grade just east of the proposed trailhead.',
      'I attended the open house last week and have two follow-up questions.',
      '',
      'The drawing shows a row of fixtures along the edge of the parking lot. How',
      'late will those lights be on? Please use shields on the south side so the light',
      'does not shine directly into the bedrooms across the alley.',
      '',
      'Several neighbors have been caring for the mature trees near the entrance.',
      'Are the two big cottonwoods included in the tree inventory?',
      'If they have to come out, please show where new trees would be planted.',
      'It would be helpful to see the tree protection limits on the grading plan.',
      '',
      'I support the trail connection and look forward to using it.',
      '',
      'Regards,',
      'Sam Lee',
    ],
    ink: [
      [5, 7, '21 LD'],
      [10, 10, '4 ENV'],
      [11, 12, '5 LA'],
    ],
  },
  {
    name: 'Taylor Chen',
    subject: 'Trail access during construction',
    lines: [
      'Dear planning staff,',
      '',
      'Thank you for sharing the schedule at the community meeting. My family lives',
      'on the west side of the creek and we use the bridge to get to school every day.',
      '',
      'Will there be a temporary crossing for people walking to school?',
      'The only other route crosses the truck entrance to the industrial park.',
      '',
      'I have attached my remaining questions on the next page.',
      '',
      'When will construction start on the west bank? We need advance notice so',
      'that our school can arrange for a crossing guard during the closure.',
      '',
      'Could you also post signs at the library and the bus stop?',
      'Many of the families who use this route do not receive the newsletter.',
      '',
      'Thank you,',
      'Taylor Chen',
    ],
    ink: [
      [5, 6, '3 TR'],
      [10, 11, '15 PM'],
      [13, 13, '9 PR'],
    ],
  },
];
await mkdir('samples', { recursive: true });
for (const [i, sample] of samples.entries()) {
  const { name, subject, lines, ink } = sample;
  const base = 'samples/Comment-00' + (i + 1);
  const email = name.toLowerCase().replace(' ', '.') + '@example.org';
  const body = lines
    .join('\n')
    .split('\n\n')
    .map((p, j, a) => p.replaceAll('\n', j === a.length - 1 ? '\r\n' : ' '))
    .join('\r\n\r\n');
  const fields = {
    '0037': subject,
    '0C1A': name,
    '0C1F': email,
    1000: body,
    '007D': 'Date: Wed, 10 Jun 2026 09:17:00 -0700\r\nTo: Public Comments\r\n',
  };
  const entries = Object.entries(fields).map(([tag, value]) => {
    const data = Uint8Array.from(Buffer.from(value, 'utf16le'));
    return { name: '__substg1.0_' + tag + '001F', type: 2, length: data.length, binaryProvider: () => data };
  });
  await writeFile(
    base + '.msg',
    burn([{ name: 'Root Entry', type: 5, length: 0, children: entries.map((_, k) => k + 1) }, ...entries]),
  );
  const pdf = await PDFDocument.create();
  const pages = i === 2 ? [0, 10] : [0];
  for (const [index, offset] of pages.entries()) {
    const canvas = createCanvas(1530, 1980);
    const c = canvas.getContext('2d');
    c.scale(2.5, 2.5);
    c.fillStyle = '#fdfdfb';
    c.fillRect(0, 0, 612, 792);
    c.translate(i ? -3 : 4, i ? 5 : 0);
    c.rotate(i === 2 ? (index ? -0.033 : 0.027) : i ? -0.009 : 0.005);
    if (i === 2) {
      c.lineWidth = 2.3;
      c.beginPath();
      c.moveTo(17, 31);
      c.lineTo(36, 17);
      c.stroke();
    }
    c.fillStyle = i ? '#444' : '#222';
    if (!index) {
      c.font = 'bold 15px Calibri';
      c.fillText('Public Comments', 48, 54);
      c.fillRect(48, 60, 515, 1.6);
      ['From:', 'Sent:', 'To:', 'Subject:'].forEach((key, j) => {
        c.font = 'bold 11px Calibri';
        c.fillText(key, 48, 78 + 14 * j);
        c.font = '11px Calibri';
        c.fillText(
          [name + ' <' + email + '>', 'Wednesday, June 10, 2026 9:17 AM', 'Public Comments', subject][j],
          126,
          78 + 14 * j,
        );
      });
    }
    c.font = '12px Calibri';
    const origin = index ? 65 : 156;
    lines.slice(offset, pages[index + 1]).forEach((s, j) => c.fillText(s, 48, origin + j * 15));
    c.fillText(String(index + 1), 303, 751);
    c.lineCap = 'round';
    c.fillStyle = c.strokeStyle = i ? '#393939' : '#1a4192';
    ink.forEach(([a, b, label], j) => {
      if (a < offset || a >= pages[index + 1]) return;
      const x = 475 + j * 2,
        y = origin - 11 + (a - offset) * 15,
        h = (b - a + 1) * 15 - 2;
      c.lineWidth = 1.45;
      c.beginPath();
      c.moveTo(x, y);
      c.bezierCurveTo(x - 2, y + h * 0.34, x + 2, y + h * 0.78, x + 1, y + h);
      c.stroke();
      c.save();
      c.translate(x + 9, y + h / 2 + 7);
      c.rotate([-0.08, 0.04, -0.11][j]);
      c.font = 'bold 17px "Ink Free"';
      for (const [k, ch] of [...label].entries()) {
        c.fillText(ch, 0, Math.sin(k * 5 + j) * 1.5);
        c.translate(c.measureText(ch).width + 1.6, 0);
      }
      c.restore();
    });
    const page = pdf.addPage([612, 792]);
    page.drawImage(await pdf.embedJpg(canvas.toBuffer('image/jpeg', i ? 50 : 76)), {
      width: 612,
      height: 792,
    });
  }
  await writeFile(base + '.pdf', await pdf.save());
}
