// A page to listen to the sound effects. Build: npx esbuild tools/sfx-demo.ts --bundle --minify (see sfx-demo.html)
import { SFX, unlock, setVolume, setReverb } from '../src/sfx.ts';

type Row = { name: string; kind: string; what: string; play: () => void };
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
let filled = 0;
const ROWS: [string, Row[]][] = [
  ['Moving', [
    { name: 'Drive forward', kind: 'whirr', what: 'Each step forward. Held drive plays it every step, so the whirrs join up.', play: () => SFX.drive() },
    { name: 'Drive back', kind: 'whirr', what: 'Same motor, a shade lower.', play: () => SFX.drive(true) },
    { name: 'Held drive (4 steps)', kind: 'whirr', what: 'What holding Forward sounds like.', play: async () => { for (let i = 0; i < 4; i++) { SFX.drive(false, 150); await wait(150); } } },
    { name: 'Up a ramp', kind: 'whirr', what: 'The motor works harder going up, eases off coming down.', play: async () => { SFX.driveRamp(true); await wait(190); SFX.driveRamp(true); } },
    { name: 'Down a ramp', kind: 'whirr', what: '', play: async () => { SFX.driveRamp(false); await wait(190); SFX.driveRamp(false); } },
    { name: 'Turn left', kind: 'click + whirr', what: 'The side light ticks as it blinks, then a servo swings the bot round.', play: () => SFX.turn(true) },
    { name: 'Turn right', kind: 'click + whirr', what: 'The right-hand tick is a touch higher.', play: () => SFX.turn(false) },
  ]],
  ['Boxes', [
    { name: 'Blades reach out', kind: 'whoosh', what: 'The light blades slide out under the box.', play: () => SFX.reach() },
    { name: 'Lift the box', kind: 'bloop + click', what: 'A rising bloop as the box comes up, a tiny latch at the top.', play: () => SFX.pickup() },
    { name: 'Whole pick-up', kind: '', what: 'Reach, then lift, as timed in the game.', play: async () => { SFX.reach(); await wait(170); SFX.pickup(); } },
    { name: 'Put down', kind: 'thud', what: 'The box settles: a soft muffled thud.', play: () => SFX.putdown() },
    { name: 'Put down from higher', kind: 'thud', what: 'Lowered further (e.g. off a ramp onto the floor): a bit deeper.', play: () => SFX.putdown(2) },
    { name: 'Blades shrink back', kind: 'whoosh', what: 'After a put-down, quieter than the reach.', play: () => SFX.retract() },
    { name: 'Whole put-down', kind: '', what: 'Thud, then the blades go home.', play: async () => { SFX.putdown(); await wait(330); SFX.retract(); } },
    { name: 'Raise', kind: 'whirr', what: 'Forks up a level.', play: () => SFX.raise() },
    { name: 'Lower', kind: 'whirr', what: 'Forks down a level.', play: () => SFX.lower() },
  ]],
  ['Pads', [
    { name: 'Box lights up on its pad', kind: 'chime', what: 'A soft glassy note. Each pad filled goes one step up a pentatonic scale, so filling pads climbs a little tune. Click again to go up.', play: () => { SFX.padOn(filled); filled = (filled + 1) % 6; } },
    { name: '…with a flicker', kind: 'clicks + chime', what: 'For the 1-in-N boxes that flicker on: tiny electrical ticks first.', play: () => SFX.padOn(0, true) },
    { name: 'Box taken off its pad', kind: 'bloop', what: 'A small falling bloop as its glow fades.', play: () => SFX.padOff() },
  ]],
  ['Oops', [
    { name: 'Bump (refused move/turn)', kind: 'thud + bloop', what: 'A soft bonk, no buzzer.', play: () => SFX.bump() },
    { name: 'Judder (refused lift)', kind: 'bloops', what: 'Three little low taps as the forks judder.', play: () => SFX.judder() },
    { name: 'Head shake (refused put-down)', kind: 'bloops', what: 'A gentle "mm-mm".', play: () => SFX.shake() },
    { name: 'Undo', kind: 'reverse whoosh', what: 'A short backwards swish.', play: () => SFX.undo() },
  ]],
  ['Level', [
    { name: 'Level complete', kind: 'whoosh + chimes', what: 'Each box opens with a rising whoosh and a chime, one by one; then the bot spins (whirr) and a soft chord rings.', play: async () => { for (let i = 0; i < 3; i++) { SFX.burst(i); await wait(120); } await wait(350); SFX.win(); } },
    { name: 'Turn the view (Q/E)', kind: 'whoosh', what: 'A slow airy swoosh as the board swings round.', play: () => SFX.view() },
    { name: 'Button tap', kind: 'click', what: 'Menus, level select, Next.', play: () => SFX.ui() },
    { name: 'Reset (hold)', kind: 'whirr + whoosh', what: 'Hold this button: a whirr winds up over the 1.2 s hold. Let go early and it winds down.', play: () => {} },
  ]],
];

const scene = async (): Promise<void> => {
  // drive up to a box, pick it up, turn, drive, put it on its pad, back off, then the next box completes the level
  for (let i = 0; i < 2; i++) { SFX.drive(false, i ? 190 : 380); await wait(i ? 190 : 380); }
  await wait(120); SFX.reach(); await wait(170); SFX.pickup(); await wait(300);
  SFX.turn(true); await wait(400);
  for (let i = 0; i < 3; i++) { SFX.drive(false, i ? 190 : 380); await wait(i ? 190 : 380); }
  await wait(150); SFX.putdown(); await wait(170); SFX.padOn(0); await wait(160); SFX.retract(); await wait(350);
  SFX.drive(true); await wait(500);
  SFX.turn(false); await wait(400);
  SFX.drive(false); await wait(300); SFX.bump(); await wait(500);
  SFX.raise(); await wait(400); SFX.lower(); await wait(400);
  SFX.reach(); await wait(170); SFX.pickup(); await wait(300);
  SFX.turn(false); await wait(400); SFX.turn(false); await wait(400);
  SFX.putdown(); await wait(170); SFX.padOn(1); await wait(160); SFX.retract(); await wait(450);
  for (let i = 0; i < 2; i++) { SFX.burst(i); await wait(120); } await wait(350); SFX.win();
};

const main = document.getElementById('rows')!;
for (const [title, rows] of ROWS) {
  const h = document.createElement('h2'); h.textContent = title; main.append(h);
  for (const r of rows) {
    const d = document.createElement('div'); d.className = 'row';
    const b = document.createElement('button'); b.textContent = '▶ ' + r.name;
    const k = document.createElement('span'); k.className = 'kind'; k.textContent = r.kind;
    const p = document.createElement('p'); p.textContent = r.what;
    d.append(b, k, p); main.append(d);
    if (r.name.startsWith('Reset')) {
      let stop: (() => void) | null = null, t: ReturnType<typeof setTimeout> | undefined;
      b.addEventListener('pointerdown', () => { unlock(); stop = SFX.resetHold(); t = setTimeout(() => { stop = null; SFX.reset(); }, 1200); });
      for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(ev, () => { clearTimeout(t); if (stop) { stop(); stop = null; } });
    } else b.onclick = () => { unlock(); r.play(); };
  }
}
document.getElementById('scene')!.onclick = () => { unlock(); scene(); };
const vol = document.getElementById('vol') as HTMLInputElement;
vol.oninput = () => setVolume(+vol.value);
const rv = document.getElementById('verb') as HTMLInputElement;
rv.onchange = () => setReverb(rv.checked);
