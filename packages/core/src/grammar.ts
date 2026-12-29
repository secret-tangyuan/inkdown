import { isDigitChar, normalizeLexeme } from './lex.js';

/**
 * 符号文法：一眼看过去，前面的符号还能接什么。
 *
 * 切分搜索要的是**局部**信号：切到第 k 个符号时，
 * 前面那一串是不是已经走偏了。
 * 求值层的解析器只给"整串成不成立"，
 * 它一错就整行作废 —— 而切分搜索要能一处错、其余照常。
 *
 * 所以这里按**符号**扫，不走词素：
 * 相邻的两个数字在词素层会并成一个数（"1","2" 是 12），
 * 按符号扫才知道它们是两个符号。
 *
 * 判据与 `parse.ts` 的递归下降对得上（`grammar.test.ts` 里逐条对拍），
 * 但只看形状、不算值 —— 它是搜索的向导，不是求值的依据。
 */

/** 下一个符号该是什么。 */
export type GrammarExpect = 'operand' | 'operator' | 'lparen';

/** 一个括号层：这一层里已经攒下了什么。 */
interface Level {
  /** 括号种类：普通分组，还是函数调用的括号 */
  kind: 'group' | 'func';
  /** 这一层已经完成的操作数个数 */
  ops: number;
  /** 最后一个操作数是什么 */
  last: 'none' | 'number' | 'variable' | 'expr';
  /** 有没有出现过二元运算符 */
  binop: boolean;
  /** 前面是不是挂着一元正负号 */
  unary: boolean;
}

/** 扫描到一半的状态。 */
export interface GrammarState {
  /** 下一个符号该是什么 */
  expect: GrammarExpect;
  /** 括号栈 */
  levels: Level[];
  /** 一行里见过关系号没有（一行只能有一个） */
  relation: boolean;
  /** 上一个符号是不是数字（小数点要接在数字后面） */
  inNumber: boolean;
  /** 刚吃过 '<' 或 '>'，后面跟的 '=' 并进同一个关系号 */
  pendingEq: boolean;
  /** 正在收的字母（标识符还没收完） */
  identifier: string;
  /** 这个标识符是从哪个位置上开始收的 */
  identifierAt: 'operand' | 'operator';
}

/** 已知函数名。求值层认这些，后面接括号。 */
const FUNCTIONS = ['sqrt', 'sin', 'cos', 'tan', 'log', 'ln', 'abs'];

/** 关系号。 */
const RELATIONS = new Set(['=', '≠', '<', '>', '≤', '≥']);

/** 初始状态：一行还没开始，等着第一个操作数。 */
export function initialGrammar(): GrammarState {
  return {
    expect: 'operand',
    levels: [newLevel()],
    relation: false,
    inNumber: false,
    pendingEq: false,
    identifier: '',
    identifierAt: 'operand',
  };
}

function newLevel(): Level {
  return { kind: 'group', ops: 0, last: 'none', binop: false, unary: false };
}

/**
 * 吃进一个符号，返回新的状态。
 *
 * 返回 null 表示这一步走不通 —— 这个符号放在这里不对。
 */
export function stepGrammar(state: GrammarState, symbol: string): GrammarState | null {
  const s: GrammarState = {
    ...state,
    levels: state.levels.map((l) => ({ ...l })),
  };
  const sym = normalizeLexeme(symbol);
  if (!sym) return s;

  const isLetter = /^[a-zA-Z]$/.test(sym);

  // 标识符还没收完：先把它收完，再处理这个符号
  if (s.identifier) {
    if (isLetter) {
      const next = s.identifier + sym;
      // 多字母的标识符只能是函数名（sqrt、sin……），
      // 收着收着发现不是任何函数名的开头，就走不通了
      if (next.length > 1 && !FUNCTIONS.some((f) => f.startsWith(next))) return null;
      s.identifier = next;
      return s;
    }
    const finished = finishIdentifier(s);
    if (!finished) return null;
  }

  const top = s.levels[s.levels.length - 1]!;

  // 数字
  if (isDigitChar(sym[0] ?? '')) {
    // lparen：函数名后面没写括号，直接跟参数（sin 30°）
    if (s.expect === 'operand' || s.expect === 'lparen') {
      completeOperand(top, 'number');
      s.expect = 'operator';
      s.inNumber = true;
      return s;
    }
    // 同一个数的后一位：词素层会把它并进前一个数
    if (s.expect === 'operator' && s.inNumber) return s;
    return null;
  }

  // 小数点
  if (sym === '.') {
    if (s.expect === 'operand' || s.expect === 'lparen') {
      completeOperand(top, 'number');
      s.expect = 'operator';
      s.inNumber = true;
      return s;
    }
    if (s.expect === 'operator' && s.inNumber) {
      s.inNumber = true;
      return s;
    }
    return null;
  }

  // 字母：变量、函数名，或者隐式相乘
  if (isLetter) {
    if (s.expect === 'operand' || s.expect === 'lparen') {
      s.identifier = sym;
      s.identifierAt = 'operand';
      return s;
    }
    if (s.expect === 'operator') {
      // 隐式相乘：2x。再来一个字母就不是变量了（"2xy" 求值层不认）
      s.identifier = sym;
      s.identifierAt = 'operator';
      return s;
    }
    return null;
  }

  // 圆周率 π：一个操作数；紧跟在数后面是隐式相乘（2π）
  if (sym === 'π') {
    if (s.expect === 'operand' || s.expect === 'lparen') {
      completeOperand(top, 'expr');
      s.expect = 'operator';
      s.inNumber = false;
      return s;
    }
    if (s.expect === 'operator') {
      completeOperand(top, 'expr');
      return s;
    }
    return null;
  }

  // 度号：跟在操作数后面（30°），不改变"该接运算符了"
  if (sym === '°') {
    if (s.expect !== 'operator') return null;
    s.inNumber = false;
    return s;
  }

  // 函数名（整体一个符号，如词表里的 \sin）：后面跟括号，也可以不写括号
  if (FUNCTIONS.includes(sym)) {
    if (s.expect !== 'operand' && s.expect !== 'lparen') return null;
    s.expect = 'lparen';
    return s;
  }
  // 结构占位：分式与根号在文法里是一个操作数
  if (isStructureToken(sym)) {
    if (s.expect === 'operand' || s.expect === 'lparen') {
      completeOperand(top, 'expr');
      s.expect = 'operator';
      s.inNumber = false;
      return s;
    }
    if (s.expect === 'operator') {
      // 隐式相乘：2√3
      completeOperand(top, 'expr');
      return s;
    }
    return null;
  }
  // 别的多字母标识符求值层不认
  if (/^[a-zA-Z]{2,}$/.test(sym)) return null;

  // 括号
  if (sym === '(') {
    if (s.expect === 'lparen') {
      // 函数调用的括号
      s.levels.push({ ...newLevel(), kind: 'func' });
      s.expect = 'operand';
      return s;
    }
    if (s.expect === 'operand') {
      s.levels.push(newLevel());
      s.expect = 'operand';
      return s;
    }
    if (s.expect === 'operator') {
      // 隐式相乘：2(x+1)。但只在前头是数或字母时行 ——
      // "-(2)" 里的括号不是相乘
      if (top.last !== 'number' && top.last !== 'variable') return null;
      s.levels.push(newLevel());
      s.expect = 'operand';
      return s;
    }
    return null;
  }

  if (sym === ')') {
    if (s.levels.length <= 1) return null;
    const popped = s.levels.pop()!;
    const outer = s.levels[s.levels.length - 1]!;
    // 空括号是非法的
    if (popped.last === 'none') return null;
    // 函数调用的结果不是裸操作数
    const kind = popped.kind === 'func' ? 'expr' : popped.last;
    completeOperand(outer, kind);
    s.expect = 'operator';
    s.inNumber = false;
    return s;
  }

  // 运算符
  if (sym === '+' || sym === '-' || sym === '×' || sym === '/' || sym === '^') {
    if (s.expect === 'operator') {
      s.expect = 'operand';
      s.inNumber = false;
      top.binop = true;
      return s;
    }
    // 一元正负号
    if (s.expect === 'operand' && (sym === '+' || sym === '-')) {
      top.unary = true;
      return s;
    }
    return null;
  }

  // 关系号
  if (RELATIONS.has(sym)) {
    if (s.expect !== 'operator') return null;
    if (s.relation) return null;
    s.relation = true;
    s.expect = 'operand';
    s.inNumber = false;
    top.binop = true;
    if (sym === '<' || sym === '>') s.pendingEq = true;
    return s;
  }

  // 逗号：候选值 "x = 2, 3"，或者函数参数 "sin(x, y)"
  if (sym === ',') {
    const inFunc = s.levels.some((l) => l.kind === 'func');
    if (!s.relation && !inFunc) return null;
    if (s.expect !== 'operator') return null;
    s.expect = 'operand';
    s.inNumber = false;
    return s;
  }

  return null;
}

/**
 * 标识符收完了。
 *
 * 单个字母是变量；已知的函数名后面要跟括号；
 * 别的多字母标识符求值层不认。
 */
function finishIdentifier(s: GrammarState): boolean {
  const name = s.identifier;
  s.identifier = '';
  if (name.length === 1) {
    const top = s.levels[s.levels.length - 1]!;
    if (s.identifierAt === 'operand') {
      completeOperand(top, 'variable');
      s.expect = 'operator';
    } else {
      // 隐式相乘
      completeOperand(top, 'expr');
    }
    return true;
  }
  if (FUNCTIONS.includes(name) && s.identifierAt === 'operand') {
    s.expect = 'lparen';
    return true;
  }
  return false;
}

/**
 * 记下一个完成的操作数。
 *
 * 一元正负号会把操作数变成"整个表达式" ——
 * "-2" 后面不能再跟括号相乘（"-2(3)" 求值层不认）。
 */
function completeOperand(
  level: Level,
  kind: 'number' | 'variable' | 'expr',
): void {
  level.ops += 1;
  const effective = level.unary ? 'expr' : kind;
  level.last = level.ops === 1 && !level.binop ? effective : 'expr';
  level.unary = false;
}

/**
 * 文法的软代价。
 *
 * `stepGrammar` 只说"走不走得通"：走不通就整串作废。
 * 切分搜索要的是"有多不该" —— 走不通的一步该罚多少，
 * 走通了但可疑的一步该罚多少。
 *
 * 三档：
 * - 合法：0；
 * - 可疑（隐式相乘、一元正负号）：小罚；
 * - 走不通：大罚，但状态照旧留着 —— 搜索还要往下走，
 *   后面若能拐回来，总比整条路直接丢掉强。
 */

/** 合法但可疑的小罚。 */
export const GRAMMAR_SUSPICIOUS = 0.4;
/** 走不通的大罚。 */
export const GRAMMAR_ILLEGAL = 8;

/** 一步的结果：状态与代价。 */
export interface GrammarStep {
  state: GrammarState;
  cost: number;
}

/**
 * 吃进一个符号，返回新的状态与代价。
 *
 * 代价是相对这一行的：整行加起来才是这一条读法的文法分。
 */
export function grammarCost(state: GrammarState, symbol: string): GrammarStep {
  const sym = normalizeLexeme(symbol);
  const next = stepGrammar(state, symbol);
  if (!next) {
    return { state, cost: GRAMMAR_ILLEGAL };
  }
  // 可疑：这一步虽然走得通，但走法有点勉强
  const isLetter = /^[a-zA-Z]$/.test(sym);
  if ((isLetter || sym === 'π') && state.expect === 'operator') {
    // 隐式相乘：2x、2π。求值层不认 "2xy"，写法也少见
    return { state: next, cost: GRAMMAR_SUSPICIOUS };
  }
  // 一元正负号：合法的，但整行以它开头多半是没写完。
  //
  // 判据是"这一步是不是被当成一元号吃的"（文法里 unary 标记只在一元时置位），
  // 不是"走这步之前在等什么"：
  // 前头是变量时（"x + 1"），标识符还没收完，
  // 那时的 expect 仍是 operand —— 拿它当一元号的判据，
  // 二元加号也会被当成"整行没写完"扣分，
  // 求解器就会宁可读成 "x ≠ 1" 也不读成 "x + 1"。
  const top = next.levels[next.levels.length - 1]!;
  if ((sym === '+' || sym === '-') && top.unary) {
    return { state: next, cost: GRAMMAR_SUSPICIOUS * 0.5 };
  }
  return { state: next, cost: 0 };
}

/**
 * 结构的占位：分式与根号在文法里是**一个操作数**。
 *
 * 结构内部（分子分母、被开方式）各有自己的文法，
 * 那是求解器递归下去解的 —— 到了这一层，结构就是一个操作数。
 *
 * 为什么不走符号表的其余部分：结构不是词表里的符号
 * （分数线与根号钩根本不是类别），硬塞成一个普通符号会跟
 * `\sqrt` 这种函数名混淆。单独的记号更清楚。
 */
export type StructureKind = 'fraction' | 'root' | 'sup' | 'sub';

/** 结构在文法里的记号。 */
export const STRUCTURE_TOKENS: Record<StructureKind, string> = {
  fraction: '\\frac',
  root: '\\radical',
  sup: '\\sup',
  sub: '\\sub',
};

/** 这个记号是不是结构。 */
export function isStructureToken(symbol: string): boolean {
  return symbol === '\\frac' || symbol === '\\radical'
    || symbol === '\\sup' || symbol === '\\sub';
}

export function grammarCostStructure(state: GrammarState, kind: StructureKind): GrammarStep {
  const token = STRUCTURE_TOKENS[kind];
  const next = stepGrammar(state, token);
  if (!next) return { state, cost: GRAMMAR_ILLEGAL };
  // 隐式相乘：2√3。求值层不认这种写法，但不该判死
  const cost = state.expect === 'operator' ? GRAMMAR_SUSPICIOUS : 0;
  return { state: next, cost };
}

/** 扫一遍整串符号。 */
export type SymbolScanState = 'ok' | 'open' | 'invalid';

/** 扫一遍的结果。 */
export interface SymbolScan {
  /** 整串的状态：完整合法 / 还能接下去 / 走偏了 */
  state: SymbolScanState;
  /** 走偏在第几个符号（-1 表示没走偏） */
  errorIndex: number;
}

/**
 * 扫一遍符号串。
 *
 * `ok` 是完整且合法；`open` 是还没写完（"1 +"），还能接下去；
 * `invalid` 是走偏了（"1 + )"）。
 */
export function scanSymbols(symbols: readonly string[]): SymbolScan {
  let state = initialGrammar();
  for (let i = 0; i < symbols.length; i++) {
    const next = stepGrammar(state, symbols[i]!);
    if (!next) return { state: 'invalid', errorIndex: i };
    state = next;
  }
  // 标识符还开着：收尾看看它是不是个合法的词
  if (state.identifier && !finishIdentifier(state)) {
    return { state: 'invalid', errorIndex: symbols.length - 1 };
  }
  if (state.levels.length > 1) return { state: 'open', errorIndex: -1 };
  if (state.expect === 'operator') return { state: 'ok', errorIndex: -1 };
  return { state: 'open', errorIndex: -1 };
}
