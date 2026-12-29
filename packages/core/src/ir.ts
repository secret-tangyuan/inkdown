/**
 * 统一中间表示（IR）。
 *
 * 识别层只负责把笔迹变成 IR 树，求解层负责解释 IR 树。
 * 几何与函数求解共用同一套入口，因此 IR 在此保持可扩展的代数形态。
 */

import type { Rational } from './algebra/rational.js';

export type BinaryOp = 'add' | 'sub' | 'mul' | 'div' | 'pow';
export type UnaryOp = 'neg' | 'pos';

/** 不等号。 */
export type InequalityOp = '<' | '<=' | '>' | '>=' | '!=';

export const BINARY_SYMBOL: Record<BinaryOp, string> = {
  add: '+', sub: '-', mul: '×', div: '/', pow: '^',
};

export type Expr =
  /** 数：value 是浮点值；循环小数另带精确分数 exact（0.3̇ 记作 1/3） */
  | { kind: 'number'; value: number; exact?: Rational }
  /** 常数：圆周率 π 与自然对数的底 e */
  | { kind: 'constant'; name: 'pi' | 'e' }
  /** 角度：30°。求值时换成弧度（30 × π / 180） */
  | { kind: 'degree'; operand: Expr }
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
  | { kind: 'frac'; numerator: Expr; denominator: Expr }
  /**
   * 根式：被开方式，次数省略时是平方根。
   */
  | { kind: 'root'; radicand: Expr; degree?: Expr }
  /**
   * 上下标：基座与角标。
   *
   * 上标当幂（x²），下标只当标记（a₁），不进数值计算。
   */
  | { kind: 'script'; base: Expr; mark: Expr; position: 'sup' | 'sub' }
  /**
   * 解集：左边是变量名，右边是若干候选值。
   *
   * 用户写 "x = 2, 3" 时说的是"x 可以是 2，也可以是 3" ——
   * 不是一条赋值，是一组候选。求值时逐个试，
   * 能算通的那个就是答案。
   *
   * 候选存的是表达式：解析层还不知道它们的值，
   * 要等代入上下文之后才能定下来。
   */
  | { kind: 'solutionSet'; variable: string; candidates: Expr[] }
  /**
   * 不等式：左边与右边之间的关系。
   *
   * "x ≠ 3"、"2x > 4" 说的不是"等于多少"，而是"在哪个范围里成立"。
   * 值的真假能直接判；解的范围要按边界算。
   */
  | { kind: 'inequality'; op: InequalityOp; left: Expr; right: Expr };

export type ExprBuilder = Expr;

/** 三角函数用的角度单位：弧度或角度。 */
export type TrigUnit = 'rad' | 'deg';

/** 求值上下文：变量与函数绑定。函数求解阶段由此扩展为符号环境。 */
export interface EvalContext {
  vars: Readonly<Record<string, number>>;
  fns: Readonly<Record<string, (...args: number[]) => number>>;
  /**
   * 三角函数按什么单位读：默认弧度。
   *
   * 角度制下 sin 30 就是 sin(30°)，12 个 30° 之外的大数照常按角度算；
   * 明写度号的 30° 不看这个开关，永远是角度。
   */
  trigUnit?: TrigUnit;
}

export const emptyContext: EvalContext = { vars: {}, fns: {} };
