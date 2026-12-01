/**
 * 函数求解的 IR 契约。
 *
 * 变量、等式、定义域与作图请求都收敛在这里，求解层提供符号代数与数值求根。
 */

export type MathDomain = 'real' | 'integer' | 'natural';

export interface Variable {
  name: string;
  domain?: MathDomain;
}

export interface Equation {
  /** 形如 lhs = rhs */
  lhs: string;
  rhs: string;
}

export interface FunctionDef {
  name: string;
  params: Variable[];
  body: string;
}

export interface FunctionTask {
  kind: 'plot' | 'solve' | 'domain' | 'extrema';
  target?: string;
  equations?: Equation[];
  functions?: FunctionDef[];
}
