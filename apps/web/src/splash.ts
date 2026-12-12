// 启动画面。
//
// 视频只有 5 秒，是一段引子，不是加载进度：
// 模型什么时候就绪由顶栏与画面上的那行字说（真实阶段与进度），
// 画面不假装自己在等模型 —— 之前那句"徽章成形时模型也就绪了"
// 说的其实是不存在的事，视频放完模型照样可能没起来。

/**
 * 最短显示时长。
 *
 * 只在视频根本播不起来时用（解码失败、格式不支持）：
 * 这时直接撤掉遮罩，不能让界面卡在动画上。
 */
const FALLBACK_HIDE_MS = 800;

/**
 * 播放启动画面。
 *
 * 遮罩一直挂到视频播完 —— 这是引子，不是进度条：
 * 模型什么时候就绪由那行状态文字说（真实阶段与进度）。
 * 视频起不来时才提前撤，不能让界面卡在动画上。
 */
export function playSplash(video: HTMLVideoElement): void {
  const splash = video.closest<HTMLElement>('.splash');
  let done = false;

  const hide = () => {
    if (done) return;
    done = true;
    if (!splash) return;
    splash.dataset.done = '1';
    window.setTimeout(() => splash.remove(), 500);
  };

  if (splash) {
    // 兜底：视频起不来时不能把界面一直挡着
    window.setTimeout(() => {
      if (video.readyState < 3) hide();
    }, FALLBACK_HIDE_MS);
    video.addEventListener('ended', hide);
    // 解码失败（文件损坏、格式不支持）时也不能挡住界面
    video.addEventListener('error', hide);
  }

  video.play().catch(() => {
    // 自动播放被拦下时直接跳过动画，不能挡住应用
    hide();
  });
}

/**
 * 启动画面撤掉之后叫我一声。
 *
 * 引导要压在画面上，不能让两个遮罩叠在一起 ——
 * 引导得等画面走了再出现。
 */
export function onSplashDone(cb: () => void): void {
  const splash = document.querySelector('.splash');
  if (!splash) {
    cb();
    return;
  }
  let done = false;
  const fire = (): void => {
    if (done) return;
    done = true;
    cb();
  };
  const observer = new MutationObserver(() => {
    if (document.querySelector('.splash')) return;
    observer.disconnect();
    fire();
  });
  observer.observe(document.body, { childList: true, subtree: true });
  // 画面赖着不走的时候也别把引导永远压着
  window.setTimeout(fire, 10_000);
}
