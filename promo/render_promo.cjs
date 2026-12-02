const { app, BrowserWindow } = require('electron');
const { spawn } = require('node:child_process');
const path = require('node:path');

const WIDTH = 1920;
const HEIGHT = 1080;
const FPS = 30;
const DURATION = 30;
const TOTAL_FRAMES = FPS * DURATION;

app.disableHardwareAcceleration();
app.commandLine.appendSwitch('high-dpi-support', '1');
app.commandLine.appendSwitch('force-device-scale-factor', '1');

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: WIDTH,
    height: HEIGHT,
    show: false,
    frame: false,
    enableLargerThanScreen: true,
    webPreferences: {
      offscreen: true,
      contextIsolation: false,
      nodeIntegration: false,
    },
  });

  win.setContentSize(WIDTH, HEIGHT);
  const stagePath = path.resolve(__dirname, 'stage.html');
  await win.loadFile(stagePath);

  // Wait briefly for icon images & fonts to settle
  await new Promise((r) => setTimeout(r, 500));

  const outMp4 = path.resolve(__dirname, '..', 'release', '聚屏_SyncView_宣传片_纯音效版.mp4');
  const bgmWav = path.resolve(__dirname, 'sfx_only.wav');

  const ff = spawn(
    'ffmpeg',
    [
      '-y',
      '-f', 'rawvideo',
      '-pix_fmt', 'bgra',
      '-s', `${WIDTH}x${HEIGHT}`,
      '-r', String(FPS),
      '-i', 'pipe:0',
      '-i', bgmWav,
      '-c:v', 'libx264',
      '-preset', 'medium',
      '-crf', '18',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-b:a', '192k',
      '-shortest',
      '-movflags', '+faststart',
      outMp4,
    ],
    { stdio: ['pipe', 'inherit', 'inherit'] }
  );

  for (let frame = 0; frame < TOTAL_FRAMES; frame++) {
    const t = frame / FPS;
    await win.webContents.executeJavaScript(`window.setTime(${t.toFixed(4)}); true;`);
    // Tiny pause so offscreen compositor paints the updated DOM/Canvas
    await new Promise((r) => setTimeout(r, 12));
    const rawImg = await win.webContents.capturePage({ x: 0, y: 0, width: WIDTH, height: HEIGHT });
    const sz = rawImg.getSize();
    const image = (sz.width !== WIDTH || sz.height !== HEIGHT)
      ? rawImg.resize({ width: WIDTH, height: HEIGHT })
      : rawImg;
    const bmp = image.toBitmap();

    const ok = ff.stdin.write(bmp);
    if (!ok) {
      await new Promise((r) => ff.stdin.once('drain', r));
    }
    if (frame % 90 === 0) {
      console.log(`Rendered ${frame}/${TOTAL_FRAMES} frames (${Math.round((frame / TOTAL_FRAMES) * 100)}%)`);
    }
  }

  ff.stdin.end();
  await new Promise((resolve, reject) => {
    ff.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}`))));
  });

  console.log('Promo video saved to:', outMp4);
  app.quit();
}).catch((err) => {
  console.error(err);
  process.exit(1);
});
