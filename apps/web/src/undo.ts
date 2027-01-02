/**
 * 撤销/重做的统一时间线。
 *
 * 笔迹、题区、改分行、注释、图象、几何都是纸面上的操作，
 * 按发生的先后排在同一条线上：撤销一次退回最近的那一步，不管它属于谁。
 * 采集层自己的撤销栈只负责恢复笔迹，什么时候算"一步"由界面这一层说了算。
 */
export interface TimelineEntry {
  /** 按钮提示用 */
  label: string;
  undo: () => void;
  redo: () => void;
  /** 撤销/重做后要不要重新识别（改过分行时为 true） */
  recognize?: boolean;
}

export class Timeline {
  private readonly past: TimelineEntry[] = [];
  private readonly future: TimelineEntry[] = [];

  constructor(private readonly limit = 200) {}

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  /** 记一步新操作；之前撤销掉的步骤就此作废 */
  push(entry: TimelineEntry): void {
    this.past.push(entry);
    if (this.past.length > this.limit) this.past.splice(0, this.past.length - this.limit);
    this.future.length = 0;
  }

  /** 取出最近一步放进重做栈；没有可撤销的返回 null（调用方负责执行 entry.undo()） */
  undo(): TimelineEntry | null {
    const entry = this.past.pop();
    if (!entry) return null;
    this.future.push(entry);
    return entry;
  }

  /** 从重做栈取回一步；没有返回 null（调用方负责执行 entry.redo()） */
  redo(): TimelineEntry | null {
    const entry = this.future.pop();
    if (!entry) return null;
    this.past.push(entry);
    return entry;
  }

  clear(): void {
    this.past.length = 0;
    this.future.length = 0;
  }
}
