/**
 * 无限画布的视口。
 *
 * 笔迹存的是世界坐标，画布只是世界的一扇窗：
 * 屏幕坐标 = 世界坐标 + 视口平移量。拖动工具改的就是这个平移量。
 */
import type { Box } from '@inkmath/ink';

export interface Viewport {
  x: number;
  y: number;
}

/** 屏幕坐标换算成世界坐标。 */
export function toWorld(screenX: number, screenY: number, view: Viewport): { x: number; y: number } {
  return { x: screenX - view.x, y: screenY - view.y };
}

/**
 * 让一个包围盒落在纸面中央，返回需要的视口平移量。
 *
 * 包围盒比纸面还高时只把顶边放进来：内容再长，开头也得看得见。
 */
export function centerOn(box: Box, width: number, height: number, margin = 24): Viewport {
  const x = width / 2 - (box.x + box.w / 2);
  const y = box.h + margin * 2 > height
    ? margin - box.y
    : height / 2 - (box.y + box.h / 2);
  return { x, y };
}
