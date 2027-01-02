/**
 * 贴在对象旁边的小按钮条。
 *
 * 选中注释、坐标轴模块、几何点或线段时，操作按钮浮在它旁边：
 * 画布上的东西没法聚焦，删掉/移动得有个看得见的入口。
 * 位置按 anchor 的世界坐标换算到屏幕，再夹进 layer 的可见范围里 ——
 * layer 是 overflow: hidden 的纸面，浮出去就被裁掉了。
 */
import type { Box } from '@inkdown/ink';

export interface ChipAction {
  id: string;
  label: string;
  danger?: boolean;
  onClick: () => void;
}

export interface ActionChip {
  /** anchor 是世界坐标的矩形；view 是画布的平移量（screen = world + view） */
  show(anchor: Box, actions: readonly ChipAction[], view: { x: number; y: number }): void;
  hide(): void;
  readonly visible: boolean;
}

export interface LayerRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** 浮层离 layer 边缘至少留这么多，别贴在裁切边上 */
const EDGE_MARGIN = 8;
/** 浮层与 anchor 之间的间距 */
const ANCHOR_GAP = 10;

/**
 * 算出浮层左上角该放哪（不碰 DOM，方便单测）。
 *
 * 优先放在 anchor 上方，放不下就放下方；最后两个方向都夹进
 * layer 的可见范围里。范围本身为负（浮层比 layer 还大）时取上/左边界。
 */
export function chipPosition(
  layer: LayerRect,
  size: { width: number; height: number },
  anchor: Box,
  view: { x: number; y: number },
): { left: number; top: number } {
  const ax = anchor.x + view.x;
  const ay = anchor.y + view.y;
  const minX = layer.left + EDGE_MARGIN;
  const maxX = layer.right - size.width - EDGE_MARGIN;
  const minY = layer.top + EDGE_MARGIN;
  const maxY = layer.bottom - size.height - EDGE_MARGIN;
  // max < min 时 Math.max(min, Math.min(max, v)) 正好落回 min（上/左边界）
  const clampAxis = (v: number, min: number, max: number): number => Math.max(min, Math.min(max, v));

  const left = clampAxis(ax + anchor.w / 2 - size.width / 2, minX, maxX);
  let top = ay - size.height - ANCHOR_GAP;
  if (top < minY) top = ay + anchor.h + ANCHOR_GAP;
  return { left, top: clampAxis(top, minY, maxY) };
}

/** 把浮层元素摆到 anchor 上方（放不下就放下方），并夹在 layer 的可见范围里（留 8px 边距）。 */
export function placeInLayer(
  layer: HTMLElement,
  el: HTMLElement,
  anchor: Box,
  view: { x: number; y: number },
): void {
  const rect = layer.getBoundingClientRect();
  const pos = chipPosition(
    { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
    { width: el.offsetWidth, height: el.offsetHeight },
    anchor,
    view,
  );
  el.style.left = `${pos.left}px`;
  el.style.top = `${pos.top}px`;
}

export function createActionChip(layer: HTMLElement): ActionChip {
  const el = document.createElement('div');
  el.className = 'action-chip';
  el.setAttribute('role', 'toolbar');
  el.hidden = true;
  layer.appendChild(el);

  const hide = (): void => {
    el.hidden = true;
    el.replaceChildren();
  };

  return {
    get visible(): boolean {
      return !el.hidden;
    },
    show(anchor, actions, view) {
      el.replaceChildren();
      for (const action of actions) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.dataset.action = action.id;
        btn.textContent = action.label;
        if (action.danger) btn.classList.add('danger');
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          hide();
          action.onClick();
        });
        el.appendChild(btn);
      }
      el.hidden = false;
      // 先显示再量：隐藏时 offsetWidth 是 0
      placeInLayer(layer, el, anchor, view);
    },
    hide,
  };
}
