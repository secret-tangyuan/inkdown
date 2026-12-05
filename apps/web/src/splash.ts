// 启动画面。
//
// 视频只有 5 秒，作用是让"正在加载模型"这件事有画面可说：
// 纸飘进来、笔落下写出徽章，徽章成形时模型也就绪了。

/**
 * 最短显示时长。
 *
 * 只在视频根本播不起来时用（解码失败、格式不支持）：
 * 这时直接撤掉遮罩，不能让界面卡在动画上。
 */
const FALLBACK_HIDE_MS = 800;

export interface Splash {
  /** 应用与模型都就绪后调用，画面淡出 */
  finish(): void;
}

/**
 * 播放启动画面。
 *
 * 遮罩一直挂到视频播完 —— 动画本身就是加载提示，
 * 放一半就撤等于没说。视频起不来时才提前撤。
 */
export function playSplash(video: HTMLVideoElement): Splash {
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

  return { finish: hide };
}
