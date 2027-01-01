// 声音全部用公式生成，不用音频文件。generate 不依赖浏览器，可以直接测试。

/** 每种声音的长度（秒）。长度各不相同。 */
export const SOUNDS = { strike: 0.09, hit: 0.07, cushion: 0.18, drop: 0.42 };

const TAU = 2 * Math.PI;

/** 生成一种声音的波形，数值在 -1 到 1 之间。 */
export function generate(kind, rate) {
  const count = Math.round(SOUNDS[kind] * rate);
  let seed = 7, low = 0, deep = 0; // low、deep：越来越闷的噪声
  const noise = () => (seed = (seed * 16807) % 2147483647) / 1073741823.5 - 1;
  const tone = (t, hz, fade) => (t < 0 ? 0 : Math.sin(TAU * hz * t) * Math.exp(-t / fade));
  const burst = (t, fade) => (t < 0 ? 0 : Math.exp(-t / fade));
  const wave = {
    // 皮头碰球：闷而短
    strike: (t) => 0.6 * tone(t, 420, 0.014) + 0.3 * tone(t, 190, 0.025) + 0.5 * low * burst(t, 0.006),
    // 两球相碰：清脆
    hit: (t, n) => 0.45 * tone(t, 2350, 0.011) + 0.3 * tone(t, 3900, 0.007) + 0.2 * tone(t, 1150, 0.014) + 0.3 * n * burst(t, 0.002),
    // 库边：低沉
    cushion: (t) => 0.7 * tone(t, 95, 0.045) + 1.5 * deep * burst(t, 0.03),
    // 落袋：先碰袋口，再落到底，响两下
    drop: (t) => 0.5 * tone(t, 170, 0.04) + 1.2 * deep * burst(t, 0.03)
      + 0.6 * tone(t - 0.13, 110, 0.06) + 1.2 * deep * burst(t - 0.13, 0.05),
  }[kind];
  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const n = noise();
    low += 0.3 * (n - low);
    deep += 0.04 * (low - deep);
    const ending = Math.min(1, (count - 1 - i) / (0.005 * rate)); // 结尾收到 0，避免“啪”的一声
    out[i] = Math.max(-1, Math.min(1, wave(i / rate, n))) * ending;
  }
  return out;
}

const KEY = 'billiards-aim.muted'; // 只在静音时存在

export function loadMuted(storage) {
  try { return (storage ?? localStorage).getItem(KEY) === '1'; } catch { return false; }
}

export function saveMuted(muted, storage) {
  try {
    if (muted) (storage ?? localStorage).setItem(KEY, '1');
    else (storage ?? localStorage).removeItem(KEY);
  } catch { /* 存不了也能继续玩 */ }
}

/** 播放器。浏览器要求用户先点一下才能出声，所以每次点按都要调用 wake。 */
export function createSound() {
  let muted = loadMuted();
  let context = null;
  const buffers = {};

  return {
    get muted() { return muted; },

    setMuted(next) {
      muted = next;
      saveMuted(muted);
    },

    /** 创建或恢复声音。手机切到后台再回来，声音会被系统停掉。 */
    wake() {
      const Context = globalThis.AudioContext;
      if (muted || !Context) return;
      if (!context) {
        // ambient：iPhone 静音键有效，也不打断正在放的音乐。
        if ('audioSession' in navigator) navigator.audioSession.type = 'ambient';
        context = new Context();
        for (const kind of Object.keys(SOUNDS)) {
          const data = generate(kind, context.sampleRate);
          buffers[kind] = context.createBuffer(1, data.length, context.sampleRate);
          buffers[kind].copyToChannel(data, 0);
        }
      }
      if (context.state !== 'running') context.resume().catch(() => {}); // 恢复不了就等下一次点按
    },

    play(kind, strength) {
      if (muted || context?.state !== 'running') return;
      const source = context.createBufferSource();
      const volume = context.createGain();
      source.buffer = buffers[kind];
      volume.gain.value = 0.15 + 0.85 * Math.min(1, Math.max(0, strength));
      source.connect(volume).connect(context.destination);
      source.start();
    },
  };
}
