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
const make = (name, args) => {
  const out = join(dir, name);
  if (!existsSync(out)) run([...args, out]);
};
const tone = (d) => ['-f', 'lavfi', '-i', `sine=frequency=500:duration=${d}:sample_rate=48000`];
const scene = (d, size = '640x360') => ['-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=25:duration=${d}`];
// Photos
make('photo.jpg', ['-f', 'lavfi', '-i', 'color=c=0xC04040:size=1200x800', '-frames:v', '1']);
make('logo.png', ['-f', 'lavfi', '-i', 'color=c=0x00FF00:size=300x300', '-frames:v', '1', '-pix_fmt', 'rgba']);
make('photo.bmp', ['-f', 'lavfi', '-i', 'testsrc2=size=800x600', '-frames:v', '1']);
make('photo.tiff', ['-f', 'lavfi', '-i', 'testsrc2=size=800x600', '-frames:v', '1']);
make('anime.gif', ['-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=10:duration=2']);
// Vidéos
make('clip.mkv', [...scene(2), ...tone(2), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'ac3', '-shortest']);
make('clip.avi', [...scene(2), ...tone(2), '-c:v', 'mpeg4', '-c:a', 'libmp3lame', '-shortest']);
make('clip.wmv', [...scene(2), ...tone(2), '-c:v', 'wmv2', '-c:a', 'wmav2', '-shortest']);
make('clip.webm', [...scene(2), ...tone(2), '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-c:a', 'libopus', '-shortest']);
make('clip.mpg', [...scene(2), ...tone(2), '-c:v', 'mpeg2video', '-c:a', 'mp2', '-shortest']);
// Sons
make('son.wav', tone(2));
make('son.flac', tone(2));
make('son.ogg', [...tone(2), '-c:a', 'libopus']);
make('son.aiff', tone(2));
make('son.wma', [...tone(2), '-c:a', 'wmav2']);
make('son.m4a', [...tone(2), '-c:a', 'aac']);
// Voix simulée : 1 s de son, 2 s de silence, 1 s de son, 1 s de silence, 1 s de son
make('pauses.mp4', [
  ...scene(6, '720x1280'), '-f', 'lavfi', '-i', "aevalsrc='0.4*sin(2*PI*220*t)*(lt(t,1)+between(t,3,4)+gte(t,5))':d=6:s=48000",
  '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-g', '25', '-c:a', 'aac', '-shortest', '-movflags', '+faststart',
]);
// Percussions à 120 battements par minute
make('rythme.mp3', ['-f', 'lavfi', '-i', "aevalsrc='0.8*sin(2*PI*90*t)*exp(-18*mod(t,0.5))':d=12:s=44100", '-c:a', 'libmp3lame']);
console.log('Fixtures prêtes dans', dir);
