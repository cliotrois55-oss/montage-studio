// Génère les vidéos de test (mire + bip) avec ffmpeg.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '../tests/fixtures');
mkdirSync(dir, { recursive: true });

const run = (args) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' });

const sample = join(dir, 'sample.mp4');
if (!existsSync(sample)) {
  run([
    '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30:duration=6',
    '-f', 'lavfi', '-i', 'sine=frequency=440:beep_factor=4:duration=6:sample_rate=48000',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-g', '30', '-profile:v', 'high',
    '-c:a', 'aac', '-b:a', '128k', '-shortest', '-movflags', '+faststart', sample,
  ]);
}

const short = join(dir, 'short.mp4');
if (!existsSync(short)) {
  run([
    '-f', 'lavfi', '-i', 'testsrc=size=720x1280:rate=30:duration=0.8',
    '-f', 'lavfi', '-i', 'sine=frequency=880:duration=0.8:sample_rate=48000',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-g', '15',
    '-c:a', 'aac', '-shortest', '-movflags', '+faststart', short,
  ]);
}
const hevc = join(dir, 'iphone-hevc.mov');
if (!existsSync(hevc)) {
  run([
    '-f', 'lavfi', '-i', 'testsrc2=size=720x1280:rate=30:duration=2',
    '-f', 'lavfi', '-i', 'sine=frequency=330:duration=2:sample_rate=48000',
    '-c:v', 'libx265', '-tag:v', 'hvc1', '-pix_fmt', 'yuv420p', '-x265-params', 'log-level=error',
    '-c:a', 'aac', '-shortest', hevc,
  ]);
}
const music = join(dir, 'musique.mp3');
if (!existsSync(music)) {
  // Morceau de 10 s, plus long que la vidéo de test (6 s), en stéréo 44,1 kHz
  run([
    '-f', 'lavfi', '-i', 'sine=frequency=660:duration=10:sample_rate=44100',
    '-ac', '2', '-c:a', 'libmp3lame', '-b:a', '128k', music,
  ]);
}
console.log('Fixtures prêtes dans', dir);
