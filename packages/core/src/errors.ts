export type ErrorCode = 'syntax' | 'domain' | 'unknown-symbol' | 'empty' | 'equation';

export interface CoreError {
  code: ErrorCode;
  message: string;
  /** 出错的词素下标区间，便于界面定位到具体字符 */
  span?: [number, number];
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: CoreError };

export const ok = <T>(value: T): Result<T> => ({ ok: true, value });
export const err = <T>(error: CoreError): Result<T> => ({ ok: false, error });
