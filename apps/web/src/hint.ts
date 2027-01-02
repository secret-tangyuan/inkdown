/**
 * 模式提示条：当前模式怎么用，一句话放在顶栏下方。
 *
 * 模式（注释、函数图象、几何）的操作手势画在纸面上，没有常驻的按钮说明，
 * 用户进了模式不知道下一步做什么。提示条跟着模式与状态走，换状态就说下一句。
 * 只做展示，不拦指针事件。
 */
export interface ModeHint {
  set(text: string | null): void;
}

export function createModeHint(sheet: HTMLElement): ModeHint {
  const el = document.createElement('div');
  el.className = 'mode-hint';
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  el.hidden = true;
  sheet.appendChild(el);

  let current: string | null = null;
  return {
    set(text) {
      // 文字相同就不动 DOM：状态刷新很频繁，每次重写会让朗读器反复念
      if (text === current) return;
      current = text;
      if (text === null) {
        el.hidden = true;
        el.textContent = '';
        return;
      }
      el.textContent = text;
      el.hidden = false;
    },
  };
}
