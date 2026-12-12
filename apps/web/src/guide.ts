/**
 * 初次上手的引导。
 *
 * 一步一个说法：把要讲的那个地方点亮，其余压暗，
 * 底下写一句话，点「完成」去看下一个。
 *
 * 左上角留着退出 —— 引导是给人看的，不是用来困住人的。
 * 看过了就记下来，以后不再自己弹；顶栏的问号随时能再叫回来。
 */

export interface GuideStep {
  /** 要聚焦的元素（选择器） */
  target: string;
  title: string;
  body: string;
}

/** 引导的步骤。 */
export const GUIDE_STEPS: GuideStep[] = [
  {
    target: '#hint',
    title: '写下来',
    body: '在纸上写一个算式。写完停一秒，结果自己出来。',
  },
  {
    target: '#dock-pinned',
    title: '工具',
    body: '笔、橡皮、撤销钉在最左边。别的工具从工具柜里拿。',
  },
  {
    target: '#btn-toolbox',
    title: '工具柜',
    body: '工具栏默认只留钉着的几个。别的从这里拿：点一下图钉就钉上去。「框选」能框一道题，框外的等式给框里提供变量的值；「点选」能点一下规整后的符号改掉它。',
  },
  {
    target: '#btn-settings',
    title: '设置',
    body: '换识别模型、调笔的粗细都在这儿。',
  },
];

const KEY = 'inkdown.guide.v1';

/** 引导看过没有。 */
export function guideSeen(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

/** 记下引导看过了：以后不再自动弹，问号按钮还能再打开。 */
export function markGuideSeen(): void {
  try {
    localStorage.setItem(KEY, '1');
  } catch {
    // 隐私模式下写不了：这次会话里还会再弹一次
  }
}

export interface Guide {
  /** 从头开始讲一遍。 */
  open(): void;
  /** 收起来。 */
  close(): void;
  /** 现在是不是开着。 */
  isOpen(): boolean;
}

export function createGuide(root: HTMLElement, steps: GuideStep[] = GUIDE_STEPS): Guide {
  const layer = document.createElement('div');
  layer.className = 'guide';
  layer.hidden = true;

  // 被点亮的地方：其余部分靠这一圈很大的阴影压暗
  const hole = document.createElement('div');
  hole.className = 'guide-hole';

  // 左上角的退出
  const exit = document.createElement('button');
  exit.type = 'button';
  exit.className = 'guide-exit';
  exit.setAttribute('aria-label', '退出引导');
  exit.textContent = '×';

  const card = document.createElement('div');
  card.className = 'guide-card';
  const counter = document.createElement('div');
  counter.className = 'guide-counter';
  const title = document.createElement('h2');
  title.className = 'guide-title';
  const body = document.createElement('p');
  body.className = 'guide-body';
  const next = document.createElement('button');
  next.type = 'button';
  next.className = 'guide-next';
  next.textContent = '完成';
  card.append(counter, title, body, next);

  layer.append(hole, exit, card);
  root.appendChild(layer);

  let at = 0;
  let showing = false;

  /** 把说明文字摆到被点亮的地方旁边。 */
  function place(): void {
    const step = steps[at];
    if (!step) return;
    const target = step.target ? root.querySelector<HTMLElement>(step.target) : null;
    if (!target) {
      // 没有要对准的地方：卡片摆中间，不留亮洞
      hole.hidden = true;
      const cardRect = card.getBoundingClientRect();
      card.style.left = `${Math.max(12, (window.innerWidth - cardRect.width) / 2)}px`;
      card.style.top = `${Math.max(12, (window.innerHeight - cardRect.height) / 2)}px`;
      return;
    }
    hole.hidden = false;
    const rect = target.getBoundingClientRect();
    const pad = 6;
    const x = Math.max(0, rect.left - pad);
    const y = Math.max(0, rect.top - pad);
    const w = Math.min(window.innerWidth - x, rect.width + pad * 2);
    const h = Math.min(window.innerHeight - y, rect.height + pad * 2);
    hole.style.left = `${x}px`;
    hole.style.top = `${y}px`;
    hole.style.width = `${w}px`;
    hole.style.height = `${h}px`;

    // 放在被点亮的地方下面；下面放不下就翻到上面
    const cardRect = card.getBoundingClientRect();
    const below = y + h + 12;
    const top = below + cardRect.height > window.innerHeight - 12
      ? Math.max(12, y - cardRect.height - 12)
      : below;
    const left = Math.min(
      Math.max(12, x),
      Math.max(12, window.innerWidth - cardRect.width - 12),
    );
    card.style.left = `${left}px`;
    card.style.top = `${top}px`;
  }

  function show(): void {
    const step = steps[at];
    if (!step) return;
    counter.textContent = `第 ${at + 1} 步 / 共 ${steps.length} 步`;
    title.textContent = step.title;
    body.textContent = step.body;
    layer.hidden = false;
    showing = true;
    place();
  }

  function close(): void {
    layer.hidden = true;
    showing = false;
    markGuideSeen();
  }

  function advance(): void {
    if (at + 1 >= steps.length) {
      close();
      return;
    }
    at += 1;
    show();
  }

  next.addEventListener('click', advance);
  exit.addEventListener('click', close);
  layer.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close();
  });
  window.addEventListener('resize', () => { if (showing) place(); });
  window.addEventListener('orientationchange', () => { if (showing) place(); });

  return {
    open(): void {
      at = 0;
      show();
      // 聚焦到说明面板，键盘能直接操作
      next.focus();
    },
    close,
    isOpen: () => showing,
  };
}
