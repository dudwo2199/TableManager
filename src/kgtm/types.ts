/** 셀 값. 메모리에서도 파일과 같은 표기를 쓴다(`=` 시작은 수식, 글자 그대로 `=`/`'` 시작은 앞에 `'` 하나 더). */
export type KgtmCell =
  | null
  | number
  | string
  | boolean
  | { v: number; fmt: 'datetime' | 'duration' };

export interface KgtmColumn {
  width?: number;
  type?: 'image';
  imageDir?: string;
}

export interface KgtmSheet {
  name: string;
  columns: KgtmColumn[];
  frozen: { rows: number; cols: number };
  rows: KgtmCell[][];
}

export interface KgtmDoc {
  format: 'tablemanager-table';
  version: 1;
  sheets: KgtmSheet[];
}
