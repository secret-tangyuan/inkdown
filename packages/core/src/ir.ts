/**
 * 统一中间表示（IR）。
 *
 * 识别层只负责把笔迹变成 IR 树，求解层负责解释 IR 树。
 * 几何与函数求解共用同一套入口，因此 IR 在此保持可扩展的代数形态。
 */

export type BinaryOp = 'add' | 'sub' | 'mul' | 'div' | 'pow';
export type UnaryOp = 'neg' | 'pos';

export const BINARY_SYMBOL: Record<BinaryOp, string> = {
  add: '+', sub: '-', mul: '×', div: '/', pow: '^',
};

export type Expr =
  | { kind: 'number'; value: number }
  | { kind: 'binary'; op: BinaryOp; left: Expr; right: Expr }
  | { kind: 'unary'; op: UnaryOp; operand: Expr }
  | { kind: 'variable'; name: string }
  | { kind: 'call'; name: string; args: Expr[] }
  /**
   * 等式：左边 = 右边。
   *
   * 写了等号不是非法输入，它是一种算式形态：
   * 两边都是数时是恒等式，有未知变量时是方程，一边是变量名时是赋值。
   */
  | { kind: 'equation'; left: Expr; right: Expr }
  /**
   * 分式：分子 / 分母。
   *
   * 分数线上的横杠不是运算符，它把上下两块绑成一个整体。
   * 化简时它也是系数的容器：5/6 x 就是一个分式。
   */
  | { kind: 'frac'; numerator: Expr; denominator: Expr };

export type ExprBuilder = Expr;

/** 求值上下文：变量与函数绑定。函数求解阶段由此扩展为符号环境。 */
export interface EvalContext {
  vars: Readonly<Record<string, number>>;
  fns: Readonly<Record<string, (...args: number[]) => number>>;
}

export const emptyContext: EvalContext = { vars: {}, fns: {} };
